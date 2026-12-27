package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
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
                finish(gen, errorJson("antigravity", false, "查询反重力额度超时"));
                tOut.join(300); tErr.join(300);
                return;
            }
            tOut.join(500); tErr.join(500);
            String out = new String(outBuf.toByteArray(), StandardCharsets.UTF_8).trim();
            String err = new String(errBuf.toByteArray(), StandardCharsets.UTF_8).trim();
            finish(gen, parseAntigravityOutput(p.exitValue(), out, err));
        } catch (Throwable t) {
            destroyQuietly(p);
            finish(gen, errorJson("antigravity", false, "无法查询反重力额度"));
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

    /** 解析 Antigravity `antigravity usage --json` 输出（兼容多种 JSON 字段与纯文本回退）。 */
    static String parseAntigravityOutput(int exitCode, String stdout, String stderr) {
        String combined = ((stdout == null ? "" : stdout) + "\n" + (stderr == null ? "" : stderr)).toLowerCase(Locale.US);
        if (exitCode != 0) {
            if (combined.contains("not logged") || combined.contains("login") || combined.contains("auth")
                    || combined.contains("unauthenticated") || combined.contains("401")) {
                return errorJson("antigravity", true, "请先登录反重力 Google 账号后再查询额度");
            }
            return errorJson("antigravity", false, "未能获取反重力额度，请确认网络和登录状态后重试");
        }
        String text = stdout == null ? "" : stdout.trim();
        if (text.isEmpty()) return errorJson("antigravity", false, "反重力未返回额度数据");
        try {
            JSONArray items = new JSONArray();
            String plan = "";
            String credits = "";
            if (text.startsWith("{")) {
                JSONObject root = new JSONObject(text);
                plan = firstNonEmpty(root, "plan", "planName", "plan_name", "tier", "subscription");
                credits = extractCredits(root);
                JSONArray list = firstArray(root, "models", "quotas", "items", "buckets", "usage");
                if (list != null) collectAgyItems(items, list);
                else if (root.has("remaining_percentage") || root.has("remaining_fraction")
                        || root.has("remainingFraction") || root.has("remainingPercent")) {
                    JSONObject single = buildAgyItem(root, "可用额度");
                    if (single != null) items.put(single);
                }
            } else if (text.startsWith("[")) {
                collectAgyItems(items, new JSONArray(text));
            }
            if (items.length() > 0 || !plan.isEmpty() || !credits.isEmpty()) {
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("engine", "antigravity");
                if (!plan.isEmpty()) out.put("plan", plan);
                if (!credits.isEmpty()) out.put("credits", credits);
                out.put("items", items);
                out.put("fetchedAt", System.currentTimeMillis());
                return out.toString();
            }
        } catch (Throwable ignored) {
            // Fall through to sanitized plain-text lines.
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
            return errorJson("antigravity", false, "解析反重力额度失败");
        }
    }

    private static void collectAgyItems(JSONArray out, JSONArray list) throws Exception {
        for (int i = 0; i < list.length() && out.length() < 12; i++) {
            JSONObject row = list.optJSONObject(i);
            if (row == null) continue;
            JSONObject item = buildAgyItem(row, "模型 " + (i + 1));
            if (item != null) out.put(item);
        }
    }

    private static JSONObject buildAgyItem(JSONObject row, String fallbackLabel) throws Exception {
        JSONObject q = row.optJSONObject("quotaInfo");
        if (q == null) q = row.optJSONObject("quota");
        if (q == null) q = row;
        int remaining = -1;
        if (q.has("remaining_percentage")) remaining = clampPercent(q.optDouble("remaining_percentage", -1));
        else if (q.has("remainingPercent")) remaining = clampPercent(q.optDouble("remainingPercent", -1));
        else if (q.has("remaining_fraction")) remaining = clampFraction(q.optDouble("remaining_fraction", -1));
        else if (q.has("remainingFraction")) remaining = clampFraction(q.optDouble("remainingFraction", -1));
        else if (q.has("usedPercent")) remaining = 100 - clampPercent(q.optDouble("usedPercent", -1));
        else if (q.has("used_percentage")) remaining = 100 - clampPercent(q.optDouble("used_percentage", -1));
        if (remaining < 0) return null;
        String label = firstNonEmpty(row, "label", "displayName", "display_name", "name", "model", "modelId", "id");
        if (label.isEmpty()) label = fallbackLabel;
        if (label.length() > 42) label = label.substring(0, 42) + "…";
        JSONObject item = new JSONObject();
        item.put("label", label);
        item.put("remaining", remaining);
        item.put("used", 100 - remaining);
        String resetStr = firstNonEmpty(q, "resetTime", "reset_time", "resetsAt", "resets_at");
        if (!resetStr.isEmpty()) {
            try {
                long sec = Long.parseLong(resetStr);
                if (sec > 1_000_000_000_000L) sec /= 1000L;
                item.put("resetAt", sec);
            } catch (NumberFormatException ignored) {
                if (resetStr.length() <= 40) item.put("resetText", resetStr);
            }
        }
        return item;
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

    private static String extractCredits(JSONObject root) {
        for (String k : new String[]{"remaining_credits", "available_credits", "available_prompt_credits", "available_flex_credits"}) {
            if (root.has(k) && !root.isNull(k)) {
                String v = String.valueOf(root.opt(k)).trim();
                if (!v.isEmpty() && !"null".equals(v)) return "剩余积分 " + v;
            }
        }
        return "";
    }

    private static String firstNonEmpty(JSONObject obj, String... keys) {
        if (obj == null) return "";
        for (String k : keys) {
            if (!obj.has(k) || obj.isNull(k)) continue;
            String v = String.valueOf(obj.opt(k)).trim();
            if (!v.isEmpty() && !"null".equals(v) && !v.contains("@")) return v;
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
