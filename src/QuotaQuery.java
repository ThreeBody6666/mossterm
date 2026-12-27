package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * 查询 Codex 官方订阅额度（`codex app-server` 的 `account/rateLimits/read`）
 * 与 Antigravity 官方额度（`antigravity usage --json`）。
 *
 * 所有结果均做字段归一与脱敏（不输出邮箱、token、原始凭据或超长调试信息）。
 */
public final class QuotaQuery {

    public interface ProcessLauncher {
        Process start(String engine) throws Exception;
    }

    public interface ResultSink {
        void emit(String json);
    }

    static final long QUERY_TIMEOUT_MS = 25L * 1000;
    private static final int MAX_CAPTURE_BYTES = 256 * 1024;

    private final ProcessLauncher launcher;
    private final ResultSink sink;
    private final long timeoutMs;
    private final Object lock = new Object();

    private volatile boolean busy;
    private volatile boolean done;
    private volatile int generation;
    private volatile Process proc;
    private volatile Thread timeoutThread;

    public QuotaQuery(ProcessLauncher launcher, ResultSink sink) {
        this(launcher, sink, QUERY_TIMEOUT_MS);
    }

    QuotaQuery(ProcessLauncher launcher, ResultSink sink, long timeoutMs) {
        this.launcher = launcher;
        this.sink = sink;
        this.timeoutMs = timeoutMs;
    }

    public String start(final String rawEngine) {
        final String engine = "antigravity".equals(rawEngine) ? "antigravity"
                : "codex".equals(rawEngine) ? "codex" : "";
        if (engine.isEmpty()) return "unsupported";
        final int gen;
        synchronized (lock) {
            if (busy) return "busy";
            gen = ++generation;
            busy = true;
            done = false;
        }
        try {
            scheduleTimeout(gen, engine);
            Thread t = new Thread(() -> {
                if ("codex".equals(engine)) runCodex(gen);
                else runAntigravity(gen);
            }, "quota-query");
            t.setDaemon(true);
            t.start();
            return "started";
        } catch (Throwable t) {
            finish(gen, errorJson(engine, false, "无法启动额度查询"));
            return "unsupported";
        }
    }

    public void cancel() {
        final int gen;
        synchronized (lock) { gen = generation; }
        finish(gen, null);
    }

    private void runCodex(final int gen) {
        Process p = null;
        try {
            p = launcher.start("codex");
            synchronized (lock) {
                if (gen != generation || done) { destroyQuietly(p); return; }
                proc = p;
            }
            Thread errDrain = drainDiscard(p.getErrorStream());
            OutputStream os = p.getOutputStream();
            writeLine(os, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"MossTerm\",\"version\":\"0.7.0\"}}}");
            BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
            boolean sentRead = false;
            String line;
            while ((line = br.readLine()) != null) {
                synchronized (lock) { if (gen != generation || done) break; }
                String trimmed = line.trim();
                if (!trimmed.startsWith("{")) continue;
                JSONObject obj;
                try { obj = new JSONObject(trimmed); } catch (Throwable ignored) { continue; }
                int id = obj.optInt("id", -1);
                if (id == 1 && !sentRead) {
                    sentRead = true;
                    writeLine(os, "{\"jsonrpc\":\"2.0\",\"method\":\"initialized\"}");
                    writeLine(os, "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"account/rateLimits/read\",\"params\":{}}");
                } else if (id == 2) {
                    destroyQuietly(p);
                    errDrain.join(300);
                    finish(gen, parseCodexRpcResponse(obj));
                    return;
                }
            }
            destroyQuietly(p);
            errDrain.join(300);
            finish(gen, errorJson("codex", false, "未能获取 Codex 订阅额度，请确认已登录后重试"));
        } catch (Throwable t) {
            destroyQuietly(p);
            finish(gen, errorJson("codex", false, "无法查询 Codex 订阅额度"));
        }
    }

    private void runAntigravity(final int gen) {
        Process p = null;
        try {
            p = launcher.start("antigravity");
            synchronized (lock) {
                if (gen != generation || done) { destroyQuietly(p); return; }
                proc = p;
            }
            final ByteArrayOutputStream outBuf = new ByteArrayOutputStream();
            final ByteArrayOutputStream errBuf = new ByteArrayOutputStream();
            Thread tOut = captureStream(p.getInputStream(), outBuf);
            Thread tErr = captureStream(p.getErrorStream(), errBuf);
            boolean fin = p.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!fin) {
                destroyQuietly(p);
                finish(gen, errorJson("antigravity", false, "查询 Antigravity 额度超时"));
                tOut.join(300); tErr.join(300);
                return;
            }
            tOut.join(500); tErr.join(500);
            String out = new String(outBuf.toByteArray(), StandardCharsets.UTF_8).trim();
            String err = new String(errBuf.toByteArray(), StandardCharsets.UTF_8).trim();
            finish(gen, parseAntigravityOutput(p.exitValue(), out, err));
        } catch (Throwable t) {
            destroyQuietly(p);
            finish(gen, errorJson("antigravity", false, "无法查询 Antigravity 额度"));
        }
    }

    private void scheduleTimeout(final int gen, final String engine) {
        Thread t = new Thread(() -> {
            try { Thread.sleep(timeoutMs); }
            catch (InterruptedException ignored) { return; }
            finish(gen, errorJson(engine, false, "查询额度超时，请检查网络后重试"));
        }, "quota-query-timeout");
        t.setDaemon(true);
        synchronized (lock) {
            if (gen != generation || done) return;
            timeoutThread = t;
            t.start();
        }
    }

    private void finish(int gen, String payload) {
        final Thread timer;
        final Process p;
        synchronized (lock) {
            if (gen != generation || done || !busy) return;
            done = true;
            timer = timeoutThread; timeoutThread = null;
            p = proc; proc = null;
            busy = false;
        }
        if (timer != null && timer != Thread.currentThread()) timer.interrupt();
        destroyQuietly(p);
        if (payload != null && sink != null) {
            try { sink.emit(payload); } catch (Throwable ignored) {}
        }
    }

    private static void writeLine(OutputStream os, String s) throws Exception {
        os.write((s + "\n").getBytes(StandardCharsets.UTF_8));
        os.flush();
    }

    private static Thread drainDiscard(final InputStream in) {
        Thread t = new Thread(() -> {
            try { byte[] b = new byte[4096]; while (in.read(b) > 0) {} } catch (Throwable ignored) {}
        }, "quota-drain");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static Thread captureStream(final InputStream in, final ByteArrayOutputStream dst) {
        Thread t = new Thread(() -> {
            try {
                byte[] b = new byte[4096];
                int n, total = 0;
                while ((n = in.read(b)) > 0) {
                    if (total < MAX_CAPTURE_BYTES) {
                        int keep = Math.min(n, MAX_CAPTURE_BYTES - total);
                        dst.write(b, 0, keep);
                        total += keep;
                    }
                }
            } catch (Throwable ignored) {}
        }, "quota-capture");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static void destroyQuietly(Process p) {
        if (p == null) return;
        try { p.destroy(); } catch (Throwable ignored) {}
        try { if (p.isAlive()) p.destroyForcibly(); } catch (Throwable ignored) {}
    }

    /** 解析 Codex `account/rateLimits/read` JSON-RPC 响应。 */
    static String parseCodexRpcResponse(JSONObject rpc) {
        try {
            JSONObject err = rpc.optJSONObject("error");
            if (err != null) {
                String msg = err.optString("message", "");
                String low = msg.toLowerCase(Locale.US);
                if (low.contains("auth") || low.contains("login") || low.contains("401") || low.contains("unauthorized")) {
                    return errorJson("codex", true, "请先登录 Codex 官方账号后再查询订阅额度");
                }
                if (low.contains("api key") || low.contains("not supported")) {
                    return errorJson("codex", false, "当前为 API Key 模式，无 ChatGPT 订阅周期额度");
                }
                return errorJson("codex", false, "未能读取 Codex 订阅额度，请稍后重试");
            }
            JSONObject res = rpc.optJSONObject("result");
            if (res == null) return errorJson("codex", false, "Codex 未返回额度数据");
            JSONObject primarySnap = res.optJSONObject("rateLimits");
            JSONObject byId = res.optJSONObject("rateLimitsByLimitId");
            if (primarySnap == null && byId != null) {
                Iterator<String> it = byId.keys();
                if (it.hasNext()) primarySnap = byId.optJSONObject(it.next());
            }
            if (primarySnap == null) return errorJson("codex", false, "当前账号暂无订阅周期额度数据");

            String plan = formatPlan(primarySnap.optString("planType", ""));
            JSONArray items = new JSONArray();
            appendCodexSnapshot(items, primarySnap, "");
            if (byId != null) {
                Iterator<String> keys = byId.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    JSONObject snap = byId.optJSONObject(k);
                    if (snap == null) continue;
                    String limitName = snap.optString("limitName", "");
                    String limitId = snap.optString("limitId", k);
                    if ("codex".equalsIgnoreCase(limitId) && items.length() > 0) continue;
                    String prefix = !limitName.isEmpty() ? limitName : limitId;
                    appendCodexSnapshot(items, snap, prefix);
                }
            }
            String creditsText = formatCredits(primarySnap.optJSONObject("credits"));
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("engine", "codex");
            if (!plan.isEmpty()) out.put("plan", plan);
            if (!creditsText.isEmpty()) out.put("credits", creditsText);
            out.put("items", items);
            out.put("fetchedAt", System.currentTimeMillis());
            if (items.length() == 0 && creditsText.isEmpty()) {
                out.put("note", "已连接官方账号，暂无可展示的限额窗口");
            }
            return out.toString();
        } catch (Throwable t) {
            return errorJson("codex", false, "解析 Codex 额度数据失败");
        }
    }

    private static void appendCodexSnapshot(JSONArray items, JSONObject snap, String prefix) throws Exception {
        JSONObject p = snap.optJSONObject("primary");
        if (p != null && p.has("usedPercent")) {
            items.put(codexWindowItem(p, prefix, "主窗口"));
        }
        JSONObject s = snap.optJSONObject("secondary");
        if (s != null && s.has("usedPercent")) {
            items.put(codexWindowItem(s, prefix, "长周期"));
        }
    }

    private static JSONObject codexWindowItem(JSONObject win, String prefix, String fallback) throws Exception {
        int used = Math.max(0, Math.min(100, win.optInt("usedPercent", 0)));
        int remaining = 100 - used;
        long mins = win.optLong("windowDurationMins", 0);
        String label = formatWindowLabel(mins, fallback);
        if (prefix != null && !prefix.isEmpty()) label = prefix + " · " + label;
        JSONObject item = new JSONObject();
        item.put("label", label);
        item.put("used", used);
        item.put("remaining", remaining);
        long resetsAt = win.optLong("resetsAt", 0);
        if (resetsAt > 0) item.put("resetAt", resetsAt);
        return item;
    }

    static String formatWindowLabel(long mins, String fallback) {
        if (mins <= 0) return fallback;
        if (mins % 1440 == 0) return (mins / 1440) + " 天额度";
        if (mins % 60 == 0) return (mins / 60) + " 小时额度";
        return mins + " 分钟额度";
    }

    static String formatPlan(String raw) {
        if (raw == null || raw.isEmpty() || "unknown".equalsIgnoreCase(raw)) return "";
        String k = raw.toLowerCase(Locale.US);
        if ("plus".equals(k)) return "Plus";
        if ("pro".equals(k)) return "Pro";
        if ("team".equals(k)) return "Team";
        if ("business".equals(k) || k.contains("business")) return "Business";
        if ("enterprise".equals(k) || k.startsWith("ent")) return "Enterprise";
        if ("edu".equals(k) || k.startsWith("edu_")) return "Edu";
        if ("free".equals(k)) return "Free";
        if ("go".equals(k)) return "Go";
        return raw.length() > 24 ? raw.substring(0, 24) : raw;
    }

    private static String formatCredits(JSONObject c) {
        if (c == null) return "";
        if (c.optBoolean("unlimited", false)) return "积分无上限";
        if (!c.optBoolean("hasCredits", false)) return "";
        String bal = c.optString("balance", "");
        return bal.isEmpty() || "null".equals(bal) ? "有可用积分" : "积分余额 " + bal;
    }

    static final String AGY_EMPTY_NOTE = "已连接 Antigravity 账号，当前未返回细项配额（可在终端运行 antigravity usage 查看）";
    private static final String[] AGY_LABEL_KEYS = {"groupName", "display_label", "label", "displayName",
            "display_name", "name", "model", "modelId", "group", "id"};
    private static final String[] AGY_RESET_KEYS = {"quota_reset_time", "resetTime", "reset_time", "resetsAt", "resets_at"};
    private static final String[] AGY_PLAN_KEYS = {"plan", "planName", "plan_name", "plan_tier",
            "current_tier", "paid_tier", "tier", "subscription"};
    private static final String[] AGY_CREDIT_KEYS = {"remaining_credits", "available_credits",
            "available_prompt_credits", "available_flow_credits", "available_flex_credits", "flex_credit_quota"};

    /** 解析 Antigravity `antigravity usage --json` 输出（递归遍历任意嵌套 JSON，并保留纯文本回退）。 */
    static String parseAntigravityOutput(int exitCode, String stdout, String stderr) {
        String combined = ((stdout == null ? "" : stdout) + "\n" + (stderr == null ? "" : stderr)).toLowerCase(Locale.US);
        if (exitCode != 0) {
            if (combined.contains("not logged") || combined.contains("login") || combined.contains("auth")
                    || combined.contains("unauthenticated") || combined.contains("401")) {
                return errorJson("antigravity", true, "请先登录 Antigravity Google 账号后再查询额度");
            }
            return errorJson("antigravity", false, "未能获取 Antigravity 额度，请确认网络和登录状态后重试");
        }
        String text = stdout == null ? "" : stdout.trim();
        if (text.isEmpty()) return errorJson("antigravity", false, "Antigravity 未返回额度数据");
        if (text.startsWith("{") || text.startsWith("[")) {
            try {
                Object root = text.startsWith("{") ? new JSONObject(text) : new JSONArray(text);
                JSONArray items = new JSONArray();
                Set<String> seen = new HashSet<>();
                collectAgyRecursive(root, 0, "", items, seen);
                String plan = formatPlan(findAgyString(root, 0, AGY_PLAN_KEYS));
                String credits = extractCredits(root);
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("engine", "antigravity");
                if (!plan.isEmpty()) out.put("plan", plan);
                if (!credits.isEmpty()) out.put("credits", credits);
                out.put("items", items);
                if (items.length() == 0) out.put("note", AGY_EMPTY_NOTE);
                out.put("fetchedAt", System.currentTimeMillis());
                return out.toString();
            } catch (Throwable ignored) {
                // Malformed JSON falls through to sanitized plain-text lines.
            }
        }
        // 纯文本回退：过滤掉可能含邮箱/token 的行，仅保留简短额度摘要
        JSONArray lines = new JSONArray();
        for (String raw : text.split("\\r?\\n")) {
            String clean = raw.replaceAll("\\x1b\\[[\\d;?]*[a-zA-Z]", "").trim();
            if (clean.isEmpty() || clean.contains("@") || clean.toLowerCase(Locale.US).contains("token")
                    || clean.toLowerCase(Locale.US).contains("bearer")) continue;
            if (clean.length() > 100) clean = clean.substring(0, 100) + "…";
            lines.put(clean);
            if (lines.length() >= 8) break;
        }
        try {
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("engine", "antigravity");
            out.put("items", new JSONArray());
            out.put("lines", lines);
            out.put("fetchedAt", System.currentTimeMillis());
            return out.toString();
        } catch (Throwable t) {
            return errorJson("antigravity", false, "解析 Antigravity 额度失败");
        }
    }

    /** Depth-limited recursive walk: any nested node with a quota field becomes one item. */
    private static void collectAgyRecursive(Object node, int depth, String inheritedLabel,
                                             JSONArray out, Set<String> seen) throws Exception {
        if (node == null || depth > 8 || out.length() >= 12) return;
        if (node instanceof JSONObject) {
            JSONObject o = (JSONObject) node;
            String own = firstNonEmpty(o, AGY_LABEL_KEYS);
            String label = own.isEmpty() ? inheritedLabel : own;
            int remaining = agyRemaining(o);
            if (remaining >= 0) {
                if (label.isEmpty()) label = "额度 " + (out.length() + 1);
                if (label.length() > 42) label = label.substring(0, 42) + "…";
                if (seen.add(label)) addAgyItem(out, label, remaining, o);
            }
            Iterator<String> keys = o.keys();
            while (keys.hasNext() && out.length() < 12 && depth < 8) {
                Object value = o.opt(keys.next());
                if (value instanceof JSONObject || value instanceof JSONArray)
                    collectAgyRecursive(value, depth + 1, label, out, seen);
            }
        } else if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length() && depth <= 8 && out.length() < 12; i++) {
                Object value = arrayValueAt(arr, i);
                if (value instanceof JSONObject || value instanceof JSONArray)
                    collectAgyRecursive(value, depth + 1, inheritedLabel, out, seen);
            }
        }
    }

    private static int agyRemaining(JSONObject q) {
        if (q.has("remaining_percentage")) return clampPercent(q.optDouble("remaining_percentage", -1));
        if (q.has("remainingPercent")) return clampPercent(q.optDouble("remainingPercent", -1));
        if (q.has("remaining_fraction")) return clampFraction(q.optDouble("remaining_fraction", -1));
        if (q.has("remainingFraction")) return clampFraction(q.optDouble("remainingFraction", -1));
        if (q.has("used_percentage")) return 100 - clampPercent(q.optDouble("used_percentage", -1));
        if (q.has("usedPercent")) return 100 - clampPercent(q.optDouble("usedPercent", -1));
        if (q.has("min_remaining_quota_percent")) return clampPercent(q.optDouble("min_remaining_quota_percent", -1));
        if (q.has("percentFull")) return 100 - clampPercent(q.optDouble("percentFull", -1));
        return -1;
    }

    private static void addAgyItem(JSONArray out, String label, int remaining, JSONObject row) throws Exception {
        JSONObject item = new JSONObject();
        item.put("label", label);
        item.put("remaining", remaining);
        item.put("used", 100 - remaining);
        String resetStr = firstNonEmpty(row, AGY_RESET_KEYS);
        if (!resetStr.isEmpty()) {
            try {
                long sec = Long.parseLong(resetStr);
                if (sec > 1_000_000_000_000L) sec /= 1000L;
                item.put("resetAt", sec);
            } catch (NumberFormatException ignored) {
                if (resetStr.length() <= 40) item.put("resetText", resetStr);
            }
        }
        out.put(item);
    }

    private static String findAgyString(Object node, int depth, String[] keys) {
        if (node == null || depth > 8) return "";
        if (node instanceof JSONObject) {
            JSONObject o = (JSONObject) node;
            for (String k : keys) {
                if (o.has(k) && !o.isNull(k)) {
                    String s = safeValue(o.opt(k));
                    if (!s.isEmpty()) return s;
                }
            }
            Iterator<String> it = o.keys();
            while (it.hasNext()) {
                Object v = o.opt(it.next());
                if (v instanceof JSONObject || v instanceof JSONArray) {
                    String s = findAgyString(v, depth + 1, keys);
                    if (!s.isEmpty()) return s;
                }
            }
        } else if (node instanceof JSONArray) {
            JSONArray a = (JSONArray) node;
            for (int i = 0; i < a.length(); i++) {
                String s = findAgyString(arrayValueAt(a, i), depth + 1, keys);
                if (!s.isEmpty()) return s;
            }
        }
        return "";
    }

    private static Object arrayValueAt(JSONArray a, int i) {
        try { return a.getClass().getMethod("opt", int.class).invoke(a, i); }
        catch (Throwable ignored) { return a.optJSONObject(i); }
    }

    private static String safeValue(Object raw) {
        if (raw == null) return "";
        if (!(raw instanceof String) && !(raw instanceof Number) && !(raw instanceof Boolean)) return "";
        String s = String.valueOf(raw).trim();
        String low = s.toLowerCase(Locale.US);
        if (s.isEmpty() || "null".equals(low) || s.contains("@") || low.contains("token")
                || low.contains("bearer") || low.contains("secret")) return "";
        return s;
    }

    private static int clampPercent(double v) {
        if (Double.isNaN(v) || v < 0) return -1;
        if (v > 0 && v <= 1.0) return (int) Math.round(v * 100.0);
        return Math.max(0, Math.min(100, (int) Math.round(v)));
    }

    private static int clampFraction(double v) {
        if (Double.isNaN(v) || v < 0) return -1;
        return Math.max(0, Math.min(100, (int) Math.round(v * 100.0)));
    }

    private static String extractCredits(Object root) {
        String v = findAgyString(root, 0, AGY_CREDIT_KEYS);
        return v.isEmpty() ? "" : "剩余积分 " + v;
    }

    private static String firstNonEmpty(JSONObject obj, String... keys) {
        if (obj == null) return "";
        for (String k : keys) {
            if (!obj.has(k) || obj.isNull(k)) continue;
            String v = safeValue(obj.opt(k));
            if (!v.isEmpty()) return v;
        }
        return "";
    }

    private static JSONArray firstArray(JSONObject obj, String... keys) {
        for (String k : keys) {
            JSONArray a = obj.optJSONArray(k);
            if (a != null) return a;
        }
        return null;
    }

    static String errorJson(String engine, boolean auth, String error) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("engine", engine);
            if (auth) o.put("auth", true);
            o.put("error", error);
            return o.toString();
        } catch (Throwable t) {
            return "{\"ok\":false,\"engine\":\"" + engine + "\",\"error\":\"查询失败\"}";
        }
    }
}
