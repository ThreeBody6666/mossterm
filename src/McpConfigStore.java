package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 原生 MCP 服务器配置管理器（纯 MIT 原创，零第三方依赖）。
 *
 * 同时兼容两大引擎的官方配置：
 * - Codex:       /root/.codex/config.toml  ([mcp_servers.<name>])
 * - Antigravity: /root/.gemini/antigravity/mcp_config.json  (mcpServers.<name>)
 *
 * 安全设计：
 * 1. 对 Codex config.toml 做非破坏性按段编辑，完整保留无关配置与注释；
 * 2. env / headers 密钥在 list() 返回前端时一律脱敏，编辑支持 keepExisting 保原值；
 * 3. sync() 在原生层直接跨引擎同步完整配置，明文密钥不经过 WebView JS；
 * 4. 拒绝符号链接逃逸、非法服务器名与非本机明文 http:// 地址。
 */
public final class McpConfigStore {

    public static final String TARGET_CODEX = "codex";
    public static final String TARGET_ANTIGRAVITY = "antigravity";

    private static final int MAX_FILE_BYTES = 512 * 1024;
    private static final int MAX_SERVERS = 64;
    private static final int MAX_ARGS = 64;
    private static final int MAX_KV = 64;
    private static final Pattern NAME_RE = Pattern.compile("^[A-Za-z0-9._-]{1,64}$");
    private static final Pattern BARE_TOML_KEY_RE = Pattern.compile("^[A-Za-z0-9_-]+$");
    private static final Pattern KV_KEY_RE = Pattern.compile("^[A-Za-z0-9._-]{1,128}$");

    private McpConfigStore() {}

    static final class ServerSpec {
        String target;
        String name;
        String transport; // "stdio" | "http"
        boolean enabled = true;
        String command = "";
        List<String> args = new ArrayList<String>();
        String url = "";
        Map<String, String> env = new LinkedHashMap<String, String>();
        Map<String, String> headers = new LinkedHashMap<String, String>();
    }

    public static File codexConfigFile(File rootfsRoot) {
        return new File(new File(rootfsRoot, ".codex"), "config.toml");
    }

    public static File antigravityConfigFile(File rootfsRoot) {
        return new File(new File(new File(rootfsRoot, ".gemini"), "antigravity"), "mcp_config.json");
    }

    public static String list(File rootfsRoot) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            List<ServerSpec> all = new ArrayList<ServerSpec>();
            all.addAll(readCodexServers(codexConfigFile(rootfsRoot), rootfsRoot).values());
            all.addAll(readAntigravityServers(antigravityConfigFile(rootfsRoot), rootfsRoot).values());

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("codexPath", "/root/.codex/config.toml");
            out.put("antigravityPath", "/root/.gemini/antigravity/mcp_config.json");
            JSONArray arr = new JSONArray();
            for (ServerSpec s : all) arr.put(toMaskedJson(s));
            out.put("servers", arr);
            return out.toString();
        } catch (Throwable t) {
            return err(safeError(t, "读取 MCP 配置失败"));
        }
    }

    public static String upsert(File rootfsRoot, String rawTarget, String rawName, String specJson) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            String target = normalizeTarget(rawTarget);
            if (target == null) return err("不支持的引擎目标");
            String name = normalizeName(rawName);
            if (name == null) return err("服务器名称仅支持 1-64 位字母、数字、点、下划线和短横线");
            if (specJson == null || specJson.length() > 65536) return err("配置数据无效");

            JSONObject input = new JSONObject(specJson);
            Map<String, ServerSpec> existingMap = TARGET_CODEX.equals(target)
                    ? readCodexServers(codexConfigFile(rootfsRoot), rootfsRoot)
                    : readAntigravityServers(antigravityConfigFile(rootfsRoot), rootfsRoot);
            ServerSpec existing = existingMap.get(name);
            if (existing == null && existingMap.size() >= MAX_SERVERS) {
                return err("单个引擎最多配置 " + MAX_SERVERS + " 个 MCP 服务器");
            }

            ServerSpec spec = parseInputSpec(target, name, input, existing);
            if (TARGET_CODEX.equals(target)) {
                writeCodexServer(codexConfigFile(rootfsRoot), rootfsRoot, spec);
            } else {
                writeAntigravityServer(antigravityConfigFile(rootfsRoot), rootfsRoot, spec);
            }

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("server", toMaskedJson(spec));
            return out.toString();
        } catch (IllegalArgumentException e) {
            return err(e.getMessage());
        } catch (Throwable t) {
            return err(safeError(t, "保存 MCP 服务器失败"));
        }
    }

    public static String toggle(File rootfsRoot, String rawTarget, String rawName, boolean enabled) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            String target = normalizeTarget(rawTarget);
            if (target == null) return err("不支持的引擎目标");
            String name = normalizeName(rawName);
            if (name == null) return err("服务器名称无效");

            Map<String, ServerSpec> map = TARGET_CODEX.equals(target)
                    ? readCodexServers(codexConfigFile(rootfsRoot), rootfsRoot)
                    : readAntigravityServers(antigravityConfigFile(rootfsRoot), rootfsRoot);
            ServerSpec spec = map.get(name);
            if (spec == null) return err("未找到该 MCP 服务器");

            spec.enabled = enabled;
            if (TARGET_CODEX.equals(target)) {
                writeCodexServer(codexConfigFile(rootfsRoot), rootfsRoot, spec);
            } else {
                writeAntigravityServer(antigravityConfigFile(rootfsRoot), rootfsRoot, spec);
            }

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("server", toMaskedJson(spec));
            return out.toString();
        } catch (Throwable t) {
            return err(safeError(t, "切换 MCP 状态失败"));
        }
    }

    public static String delete(File rootfsRoot, String rawTarget, String rawName) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            String target = normalizeTarget(rawTarget);
            if (target == null) return err("不支持的引擎目标");
            String name = normalizeName(rawName);
            if (name == null) return err("服务器名称无效");

            boolean removed = TARGET_CODEX.equals(target)
                    ? deleteCodexServer(codexConfigFile(rootfsRoot), rootfsRoot, name)
                    : deleteAntigravityServer(antigravityConfigFile(rootfsRoot), rootfsRoot, name);
            if (!removed) return err("未找到该 MCP 服务器");

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("deleted", name);
            out.put("target", target);
            return out.toString();
        } catch (Throwable t) {
            return err(safeError(t, "删除 MCP 服务器失败"));
        }
    }

    public static String sync(File rootfsRoot, String rawFrom, String rawTo, String rawName) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            String from = normalizeTarget(rawFrom);
            String to = normalizeTarget(rawTo);
            if (from == null || to == null || from.equals(to)) return err("同步目标引擎无效");
            String name = normalizeName(rawName);
            if (name == null) return err("服务器名称无效");

            Map<String, ServerSpec> srcMap = TARGET_CODEX.equals(from)
                    ? readCodexServers(codexConfigFile(rootfsRoot), rootfsRoot)
                    : readAntigravityServers(antigravityConfigFile(rootfsRoot), rootfsRoot);
            ServerSpec src = srcMap.get(name);
            if (src == null) return err("源引擎中不存在该 MCP 服务器");

            ServerSpec copy = new ServerSpec();
            copy.target = to;
            copy.name = src.name;
            copy.transport = src.transport;
            copy.enabled = src.enabled;
            copy.command = src.command;
            copy.args = new ArrayList<String>(src.args);
            copy.url = src.url;
            copy.env = new LinkedHashMap<String, String>(src.env);
            copy.headers = new LinkedHashMap<String, String>(src.headers);

            if (TARGET_CODEX.equals(to)) {
                writeCodexServer(codexConfigFile(rootfsRoot), rootfsRoot, copy);
            } else {
                writeAntigravityServer(antigravityConfigFile(rootfsRoot), rootfsRoot, copy);
            }

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("server", toMaskedJson(copy));
            return out.toString();
        } catch (Throwable t) {
            return err(safeError(t, "同步 MCP 服务器失败"));
        }
    }

    /* ================= Validation & Masking ================= */

    static String normalizeTarget(String t) {
        if (t == null) return null;
        String s = t.trim().toLowerCase(Locale.ROOT);
        if (TARGET_CODEX.equals(s)) return TARGET_CODEX;
        if (TARGET_ANTIGRAVITY.equals(s)) return TARGET_ANTIGRAVITY;
        return null;
    }

    static String normalizeName(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (".".equals(s) || "..".equals(s) || !NAME_RE.matcher(s).matches()) return null;
        return s;
    }

    static boolean isSafeUrl(String raw) {
        if (raw == null) return false;
        String s = raw.trim();
        if (s.isEmpty() || s.length() > 1024 || hasControlChars(s)) return false;
        try {
            URI u = new URI(s);
            String scheme = u.getScheme();
            String host = u.getHost();
            if (scheme == null || host == null || host.isEmpty()) return false;
            String sl = scheme.toLowerCase(Locale.ROOT);
            String hl = host.toLowerCase(Locale.ROOT);
            if ("https".equals(sl)) return true;
            if ("http".equals(sl)) {
                return "127.0.0.1".equals(hl) || "localhost".equals(hl) || "::1".equals(hl) || "[::1]".equals(hl);
            }
            return false;
        } catch (Throwable ignored) {
            return false;
        }
    }

    static boolean hasControlChars(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7f) return true;
        }
        return false;
    }

    static String maskSecret(String value) {
        if (value == null || value.isEmpty()) return "";
        int len = value.length();
        if (len <= 6) return "••••";
        if (len <= 10) return value.substring(0, 2) + "•••" + value.substring(len - 2);
        return value.substring(0, 3) + "•••" + value.substring(len - 4);
    }

    private static ServerSpec parseInputSpec(String target, String name, JSONObject input, ServerSpec existing) {
        ServerSpec spec = new ServerSpec();
        spec.target = target;
        spec.name = name;
        String tr = input.optString("transport", "").trim().toLowerCase(Locale.ROOT);
        if (!"http".equals(tr) && !"stdio".equals(tr)) {
            tr = !input.optString("url", "").trim().isEmpty() ? "http" : "stdio";
        }
        spec.transport = tr;
        spec.enabled = input.has("enabled") ? input.optBoolean("enabled", true)
                : (existing == null || existing.enabled);

        if ("stdio".equals(tr)) {
            String cmd = input.optString("command", "").trim();
            if (cmd.isEmpty() || cmd.length() > 512 || hasControlChars(cmd)) {
                throw new IllegalArgumentException("STDIO 模式必须填写合法的执行命令");
            }
            spec.command = cmd;
            JSONArray args = input.optJSONArray("args");
            if (args != null) {
                if (args.length() > MAX_ARGS) throw new IllegalArgumentException("参数个数超过上限");
                for (int i = 0; i < args.length(); i++) {
                    String a = args.optString(i, "");
                    if (a.length() > 1024 || hasControlChars(a)) {
                        throw new IllegalArgumentException("命令参数包含非法控制字符或过长");
                    }
                    spec.args.add(a);
                }
            }
            spec.env = mergeSecretMap(input.optJSONObject("env"), input.optJSONArray("keepEnvKeys"),
                    existing != null ? existing.env : null, "环境变量");
        } else {
            String url = input.optString("url", "").trim();
            if (!isSafeUrl(url)) {
                throw new IllegalArgumentException("远端地址仅支持 https:// 或本机回环 http://127.0.0.1 / localhost");
            }
            spec.url = url;
            spec.headers = mergeSecretMap(input.optJSONObject("headers"), input.optJSONArray("keepHeaderKeys"),
                    existing != null ? existing.headers : null, "请求头");
        }
        return spec;
    }

    private static Map<String, String> mergeSecretMap(JSONObject submitted, JSONArray keepKeys,
                                                      Map<String, String> existing, String label) {
        Map<String, String> out = new LinkedHashMap<String, String>();
        Set<String> keep = new LinkedHashSet<String>();
        if (keepKeys != null) {
            for (int i = 0; i < keepKeys.length(); i++) {
                String k = keepKeys.optString(i, "").trim();
                if (!k.isEmpty()) keep.add(k);
            }
        }
        if (existing != null) {
            for (String k : keep) {
                if (existing.containsKey(k)) {
                    validateKvKey(k, label);
                    out.put(k, existing.get(k));
                }
            }
        }
        if (submitted != null) {
            Iterator<String> it = submitted.keys();
            while (it.hasNext()) {
                String k = it.next();
                validateKvKey(k, label);
                String v = submitted.optString(k, "");
                if (v.length() > 4096 || hasControlChars(v)) {
                    throw new IllegalArgumentException(label + "值包含非法字符或过长");
                }
                out.put(k, v);
                if (out.size() > MAX_KV) throw new IllegalArgumentException(label + "条目超过上限");
            }
        }
        return out;
    }

    private static void validateKvKey(String k, String label) {
        if (k == null || !KV_KEY_RE.matcher(k).matches()) {
            throw new IllegalArgumentException(label + "名称不合法：" + (k == null ? "" : k));
        }
    }

    private static JSONObject toMaskedJson(ServerSpec s) throws Exception {
        JSONObject o = new JSONObject();
        o.put("target", s.target);
        o.put("name", s.name);
        o.put("transport", s.transport);
        o.put("enabled", s.enabled);
        o.put("command", s.command);
        JSONArray args = new JSONArray();
        for (String a : s.args) args.put(a);
        o.put("args", args);
        o.put("url", s.url);
        o.put("envKeys", maskedPairs(s.env));
        o.put("headerKeys", maskedPairs(s.headers));
        return o;
    }

    private static JSONArray maskedPairs(Map<String, String> map) throws Exception {
        JSONArray arr = new JSONArray();
        for (Map.Entry<String, String> e : map.entrySet()) {
            JSONObject item = new JSONObject();
            item.put("key", e.getKey());
            item.put("masked", maskSecret(e.getValue()));
            item.put("hasValue", e.getValue() != null && !e.getValue().isEmpty());
            arr.put(item);
        }
        return arr;
    }

    /* ================= Codex TOML Parser & Non-Destructive Writer ================= */

    static Map<String, ServerSpec> readCodexServers(File file, File rootfsRoot) throws IOException {
        Map<String, ServerSpec> map = new LinkedHashMap<String, ServerSpec>();
        ensureNoSymlinkChain(rootfsRoot, file);
        if (!file.isFile()) return map;
        String text = readUtf8File(file);
        String[] lines = text.split("\\r?\\n", -1);

        String currentServer = null;
        String currentSub = null; // null | "env" | "http_headers" | "env_http_headers"

        for (String rawLine : lines) {
            String line = stripTomlComment(rawLine).trim();
            if (line.isEmpty()) continue;

            if (line.startsWith("[") && line.endsWith("]") && !line.startsWith("[[")) {
                String header = line.substring(1, line.length() - 1).trim();
                List<String> segs = splitTomlPath(header);
                if (segs != null && segs.size() >= 2 && "mcp_servers".equals(segs.get(0))) {
                    String name = normalizeName(segs.get(1));
                    if (name == null) { currentServer = null; currentSub = null; continue; }
                    ServerSpec spec = map.get(name);
                    if (spec == null) {
                        spec = new ServerSpec();
                        spec.target = TARGET_CODEX;
                        spec.name = name;
                        spec.transport = "stdio";
                        map.put(name, spec);
                    }
                    currentServer = name;
                    currentSub = segs.size() >= 3 ? segs.get(2) : null;
                } else {
                    currentServer = null;
                    currentSub = null;
                }
                continue;
            }

            if (currentServer == null) continue;
            int eq = findTomlAssign(line);
            if (eq <= 0) continue;
            String key = unquoteTomlKey(line.substring(0, eq).trim());
            String val = line.substring(eq + 1).trim();
            if (key == null || key.isEmpty()) continue;
            ServerSpec spec = map.get(currentServer);
            if (spec == null) continue;

            if ("env".equals(currentSub)) {
                String sv = parseTomlString(val);
                if (sv != null) spec.env.put(key, sv);
            } else if ("http_headers".equals(currentSub) || "headers".equals(currentSub)) {
                String sv = parseTomlString(val);
                if (sv != null) spec.headers.put(key, sv);
            } else if (currentSub == null) {
                if ("command".equals(key)) {
                    String sv = parseTomlString(val);
                    if (sv != null) { spec.command = sv; spec.transport = "stdio"; }
                } else if ("args".equals(key)) {
                    List<String> list = parseTomlStringArray(val);
                    if (list != null) spec.args = list;
                } else if ("url".equals(key)) {
                    String sv = parseTomlString(val);
                    if (sv != null) { spec.url = sv; spec.transport = "http"; }
                } else if ("enabled".equals(key)) {
                    if ("false".equals(val)) spec.enabled = false;
                    else if ("true".equals(val)) spec.enabled = true;
                } else if ("disabled".equals(key)) {
                    if ("true".equals(val)) spec.enabled = false;
                    else if ("false".equals(val)) spec.enabled = true;
                } else if ("env".equals(key) && val.startsWith("{")) {
                    parseTomlInlineTable(val, spec.env);
                } else if (("http_headers".equals(key) || "headers".equals(key)) && val.startsWith("{")) {
                    parseTomlInlineTable(val, spec.headers);
                }
            }
        }
        return map;
    }

    private static void writeCodexServer(File file, File rootfsRoot, ServerSpec spec) throws IOException {
        ensureNoSymlinkChain(rootfsRoot, file);
        String existing = file.isFile() ? readUtf8File(file) : "";
        String cleaned = removeCodexServerSections(existing, spec.name);
        String block = renderCodexServerBlock(spec);
        String next;
        if (cleaned.trim().isEmpty()) {
            next = block;
        } else {
            String trimmedEnd = cleaned.replaceAll("[\\r\\n]+$", "");
            next = trimmedEnd + "\n\n" + block;
        }
        writeUtf8Atomic(file, rootfsRoot, next);
    }

    private static boolean deleteCodexServer(File file, File rootfsRoot, String name) throws IOException {
        ensureNoSymlinkChain(rootfsRoot, file);
        if (!file.isFile()) return false;
        Map<String, ServerSpec> map = readCodexServers(file, rootfsRoot);
        if (!map.containsKey(name)) return false;
        String existing = readUtf8File(file);
        String cleaned = removeCodexServerSections(existing, name);
        writeUtf8Atomic(file, rootfsRoot, cleaned);
        return true;
    }

    private static String removeCodexServerSections(String content, String targetName) {
        if (content == null || content.isEmpty()) return "";
        String[] lines = content.split("\\r?\\n", -1);
        List<String> kept = new ArrayList<String>();
        boolean skipping = false;
        for (int i = 0; i < lines.length; i++) {
            String raw = lines[i];
            String trimmed = stripTomlComment(raw).trim();
            if (trimmed.startsWith("[") && trimmed.endsWith("]") && !trimmed.startsWith("[[")) {
                String header = trimmed.substring(1, trimmed.length() - 1).trim();
                List<String> segs = splitTomlPath(header);
                if (segs != null && segs.size() >= 2 && "mcp_servers".equals(segs.get(0))
                        && targetName.equals(segs.get(1))) {
                    skipping = true;
                    // Trim one redundant blank line right before removed section
                    if (!kept.isEmpty() && kept.get(kept.size() - 1).trim().isEmpty()) {
                        kept.remove(kept.size() - 1);
                    }
                    continue;
                }
                skipping = false;
            }
            if (!skipping) kept.add(raw);
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < kept.size(); i++) {
            if (i > 0) sb.append('\n');
            sb.append(kept.get(i));
        }
        String res = sb.toString().replaceAll("\\n{3,}", "\n\n").trim();
        return res.isEmpty() ? "" : res + "\n";
    }

    private static String renderCodexServerBlock(ServerSpec spec) {
        String key = formatTomlKey(spec.name);
        StringBuilder sb = new StringBuilder();
        sb.append("[mcp_servers.").append(key).append("]\n");
        if ("http".equals(spec.transport)) {
            sb.append("url = ").append(quoteTomlString(spec.url)).append('\n');
        } else {
            sb.append("command = ").append(quoteTomlString(spec.command)).append('\n');
            sb.append("args = [");
            for (int i = 0; i < spec.args.size(); i++) {
                if (i > 0) sb.append(", ");
                sb.append(quoteTomlString(spec.args.get(i)));
            }
            sb.append("]\n");
        }
        sb.append("enabled = ").append(spec.enabled ? "true" : "false").append('\n');
        if (!spec.env.isEmpty()) {
            sb.append("\n[mcp_servers.").append(key).append(".env]\n");
            for (Map.Entry<String, String> e : spec.env.entrySet()) {
                sb.append(formatTomlKey(e.getKey())).append(" = ").append(quoteTomlString(e.getValue())).append('\n');
            }
        }
        if (!spec.headers.isEmpty()) {
            sb.append("\n[mcp_servers.").append(key).append(".http_headers]\n");
            for (Map.Entry<String, String> e : spec.headers.entrySet()) {
                sb.append(formatTomlKey(e.getKey())).append(" = ").append(quoteTomlString(e.getValue())).append('\n');
            }
        }
        return sb.toString();
    }

    /* ================= Antigravity JSON Reader & Writer ================= */

    static Map<String, ServerSpec> readAntigravityServers(File file, File rootfsRoot) throws IOException {
        Map<String, ServerSpec> map = new LinkedHashMap<String, ServerSpec>();
        ensureNoSymlinkChain(rootfsRoot, file);
        if (!file.isFile()) return map;
        String text = readUtf8File(file).trim();
        if (text.isEmpty()) return map;
        try {
            JSONObject root = new JSONObject(text);
            JSONObject servers = root.optJSONObject("mcpServers");
            if (servers == null) return map;
            Iterator<String> it = servers.keys();
            while (it.hasNext()) {
                String rawName = it.next();
                String name = normalizeName(rawName);
                if (name == null) continue;
                JSONObject item = servers.optJSONObject(rawName);
                if (item == null) continue;
                ServerSpec spec = new ServerSpec();
                spec.target = TARGET_ANTIGRAVITY;
                spec.name = name;
                String url = item.optString("serverUrl", "");
                if (url.isEmpty()) url = item.optString("url", "");
                if (!url.isEmpty()) {
                    spec.transport = "http";
                    spec.url = url;
                } else {
                    spec.transport = "stdio";
                    spec.command = item.optString("command", "");
                    JSONArray args = item.optJSONArray("args");
                    if (args != null) {
                        for (int i = 0; i < args.length(); i++) {
                            spec.args.add(args.optString(i, ""));
                        }
                    }
                }
                if (item.has("disabled")) spec.enabled = !item.optBoolean("disabled", false);
                else if (item.has("enabled")) spec.enabled = item.optBoolean("enabled", true);
                else spec.enabled = true;

                readJsonStringMap(item.optJSONObject("env"), spec.env);
                readJsonStringMap(item.optJSONObject("headers"), spec.headers);
                map.put(name, spec);
            }
        } catch (Throwable t) {
            throw new IOException("Antigravity MCP 配置文件 JSON 解析失败", t);
        }
        return map;
    }

    private static void writeAntigravityServer(File file, File rootfsRoot, ServerSpec spec) throws IOException {
        ensureNoSymlinkChain(rootfsRoot, file);
        JSONObject root;
        if (file.isFile()) {
            String raw = readUtf8File(file).trim();
            try {
                root = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
            } catch (Throwable t) {
                throw new IOException("Antigravity MCP 配置文件 JSON 解析失败", t);
            }
        } else {
            root = new JSONObject();
        }
        try {
            JSONObject servers = root.optJSONObject("mcpServers");
            if (servers == null) {
                servers = new JSONObject();
                root.put("mcpServers", servers);
            }
            JSONObject entry = new JSONObject();
            if ("http".equals(spec.transport)) {
                entry.put("serverUrl", spec.url);
                if (!spec.headers.isEmpty()) entry.put("headers", toJsonMap(spec.headers));
            } else {
                entry.put("command", spec.command);
                JSONArray args = new JSONArray();
                for (String a : spec.args) args.put(a);
                entry.put("args", args);
                if (!spec.env.isEmpty()) entry.put("env", toJsonMap(spec.env));
            }
            if (!spec.enabled) entry.put("disabled", true);
            servers.put(spec.name, entry);
            writeUtf8Atomic(file, rootfsRoot, root.toString(2) + "\n");
        } catch (IOException e) {
            throw e;
        } catch (Throwable t) {
            throw new IOException("写入 Antigravity MCP 配置失败", t);
        }
    }

    private static boolean deleteAntigravityServer(File file, File rootfsRoot, String name) throws IOException {
        ensureNoSymlinkChain(rootfsRoot, file);
        if (!file.isFile()) return false;
        String raw = readUtf8File(file).trim();
        if (raw.isEmpty()) return false;
        try {
            JSONObject root = new JSONObject(raw);
            JSONObject servers = root.optJSONObject("mcpServers");
            if (servers == null || !servers.has(name)) return false;
            servers.remove(name);
            writeUtf8Atomic(file, rootfsRoot, root.toString(2) + "\n");
            return true;
        } catch (IOException e) {
            throw e;
        } catch (Throwable t) {
            throw new IOException("更新 Antigravity MCP 配置失败", t);
        }
    }

    private static void readJsonStringMap(JSONObject obj, Map<String, String> dst) {
        if (obj == null) return;
        Iterator<String> it = obj.keys();
        while (it.hasNext()) {
            String k = it.next();
            Object v = obj.opt(k);
            if (v != null && v != JSONObject.NULL) dst.put(k, String.valueOf(v));
        }
    }

    private static JSONObject toJsonMap(Map<String, String> src) throws Exception {
        JSONObject o = new JSONObject();
        for (Map.Entry<String, String> e : src.entrySet()) o.put(e.getKey(), e.getValue());
        return o;
    }

    /* ================= Minimal Safe TOML Utilities ================= */

    private static String stripTomlComment(String line) {
        boolean inDouble = false;
        boolean inSingle = false;
        boolean esc = false;
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (inDouble) {
                if (esc) { esc = false; continue; }
                if (c == '\\') { esc = true; continue; }
                if (c == '"') inDouble = false;
            } else if (inSingle) {
                if (c == '\'') inSingle = false;
            } else {
                if (c == '"') inDouble = true;
                else if (c == '\'') inSingle = true;
                else if (c == '#') return line.substring(0, i);
            }
        }
        return line;
    }

    private static List<String> splitTomlPath(String header) {
        List<String> out = new ArrayList<String>();
        StringBuilder cur = new StringBuilder();
        boolean inDouble = false, inSingle = false, esc = false, hadQuotes = false;
        for (int i = 0; i < header.length(); i++) {
            char c = header.charAt(i);
            if (inDouble) {
                if (esc) { cur.append(unescapeChar(c)); esc = false; continue; }
                if (c == '\\') { esc = true; continue; }
                if (c == '"') { inDouble = false; continue; }
                cur.append(c);
            } else if (inSingle) {
                if (c == '\'') { inSingle = false; continue; }
                cur.append(c);
            } else if (c == '"') {
                inDouble = true; hadQuotes = true;
            } else if (c == '\'') {
                inSingle = true; hadQuotes = true;
            } else if (c == '.') {
                String seg = hadQuotes ? cur.toString() : cur.toString().trim();
                if (seg.isEmpty()) return null;
                out.add(seg);
                cur.setLength(0);
                hadQuotes = false;
            } else {
                cur.append(c);
            }
        }
        if (inDouble || inSingle) return null;
        String last = hadQuotes ? cur.toString() : cur.toString().trim();
        if (last.isEmpty()) return null;
        out.add(last);
        return out;
    }

    private static int findTomlAssign(String line) {
        boolean inDouble = false, inSingle = false, esc = false;
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (inDouble) {
                if (esc) { esc = false; continue; }
                if (c == '\\') { esc = true; continue; }
                if (c == '"') inDouble = false;
            } else if (inSingle) {
                if (c == '\'') inSingle = false;
            } else if (c == '"') {
                inDouble = true;
            } else if (c == '\'') {
                inSingle = true;
            } else if (c == '=') {
                return i;
            }
        }
        return -1;
    }

    private static String unquoteTomlKey(String raw) {
        if (raw == null || raw.isEmpty()) return null;
        if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
            return parseTomlString(raw);
        }
        return raw;
    }

    private static String parseTomlString(String raw) {
        if (raw == null || raw.length() < 2) return null;
        char q = raw.charAt(0);
        if (q == '\'' && raw.charAt(raw.length() - 1) == '\'') {
            return raw.substring(1, raw.length() - 1);
        }
        if (q == '"' && raw.charAt(raw.length() - 1) == '"') {
            StringBuilder sb = new StringBuilder();
            boolean esc = false;
            for (int i = 1; i < raw.length() - 1; i++) {
                char c = raw.charAt(i);
                if (esc) { sb.append(unescapeChar(c)); esc = false; }
                else if (c == '\\') esc = true;
                else sb.append(c);
            }
            return sb.toString();
        }
        return null;
    }

    private static List<String> parseTomlStringArray(String raw) {
        if (raw == null || !raw.startsWith("[") || !raw.endsWith("]")) return null;
        String inner = raw.substring(1, raw.length() - 1).trim();
        List<String> out = new ArrayList<String>();
        if (inner.isEmpty()) return out;
        int i = 0, n = inner.length();
        while (i < n) {
            while (i < n && (inner.charAt(i) == ' ' || inner.charAt(i) == '\t' || inner.charAt(i) == ',')) i++;
            if (i >= n) break;
            char q = inner.charAt(i);
            if (q != '"' && q != '\'') return null;
            int start = i++;
            boolean esc = false;
            while (i < n) {
                char c = inner.charAt(i);
                if (q == '"' && esc) { esc = false; i++; continue; }
                if (q == '"' && c == '\\') { esc = true; i++; continue; }
                if (c == q) { i++; break; }
                i++;
            }
            String token = inner.substring(start, i);
            String parsed = parseTomlString(token);
            if (parsed == null) return null;
            out.add(parsed);
        }
        return out;
    }

    private static void parseTomlInlineTable(String raw, Map<String, String> dst) {
        if (raw == null || !raw.startsWith("{") || !raw.endsWith("}")) return;
        String inner = raw.substring(1, raw.length() - 1).trim();
        if (inner.isEmpty()) return;
        List<String> parts = splitTopLevelCommas(inner);
        for (String p : parts) {
            int eq = findTomlAssign(p);
            if (eq <= 0) continue;
            String k = unquoteTomlKey(p.substring(0, eq).trim());
            String v = parseTomlString(p.substring(eq + 1).trim());
            if (k != null && !k.isEmpty() && v != null) dst.put(k, v);
        }
    }

    private static List<String> splitTopLevelCommas(String s) {
        List<String> out = new ArrayList<String>();
        StringBuilder cur = new StringBuilder();
        boolean inDouble = false, inSingle = false, esc = false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (inDouble) {
                cur.append(c);
                if (esc) { esc = false; continue; }
                if (c == '\\') { esc = true; continue; }
                if (c == '"') inDouble = false;
            } else if (inSingle) {
                cur.append(c);
                if (c == '\'') inSingle = false;
            } else {
                if (c == '"') { inDouble = true; cur.append(c); }
                else if (c == '\'') { inSingle = true; cur.append(c); }
                else if (c == ',') { out.add(cur.toString().trim()); cur.setLength(0); }
                else cur.append(c);
            }
        }
        if (cur.length() > 0) out.add(cur.toString().trim());
        return out;
    }

    private static char unescapeChar(char c) {
        switch (c) {
            case 'n': return '\n';
            case 'r': return '\r';
            case 't': return '\t';
            case '\\': return '\\';
            case '"': return '"';
            default: return c;
        }
    }

    static String formatTomlKey(String k) {
        if (BARE_TOML_KEY_RE.matcher(k).matches()) return k;
        return quoteTomlString(k);
    }

    static String quoteTomlString(String s) {
        StringBuilder sb = new StringBuilder();
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\') sb.append("\\\\");
            else if (c == '"') sb.append("\\\"");
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c == '\t') sb.append("\\t");
            else sb.append(c);
        }
        sb.append('"');
        return sb.toString();
    }

    /* ================= Safe File I/O ================= */

    private static void ensureNoSymlinkChain(File rootfsRoot, File targetFile) throws IOException {
        if (Files.isSymbolicLink(rootfsRoot.toPath())) {
            throw new IOException("工作区根目录存在符号链接，已拒绝访问");
        }
        List<File> chain = new ArrayList<File>();
        File cur = targetFile;
        while (cur != null && !cur.equals(rootfsRoot)) {
            chain.add(cur);
            cur = cur.getParentFile();
        }
        if (cur == null) throw new IOException("配置路径超出工作区范围");
        for (int i = chain.size() - 1; i >= 0; i--) {
            File f = chain.get(i);
            if (Files.isSymbolicLink(f.toPath())) {
                throw new IOException("配置路径包含符号链接，已拒绝访问");
            }
        }
    }

    private static String readUtf8File(File f) throws IOException {
        long len = f.length();
        if (len > MAX_FILE_BYTES) throw new IOException("配置文件过大（超过 512 KiB）");
        ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(256, len));
        FileInputStream in = new FileInputStream(f);
        try {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) {
                if (out.size() + n > MAX_FILE_BYTES) throw new IOException("配置文件过大（超过 512 KiB）");
                out.write(buf, 0, n);
            }
        } finally {
            try { in.close(); } catch (Throwable ignored) {}
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void writeUtf8Atomic(File target, File rootfsRoot, String content) throws IOException {
        ensureNoSymlinkChain(rootfsRoot, target);
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("无法创建配置目录");
        }
        ensureNoSymlinkChain(rootfsRoot, target);
        File tmp = new File(parent, target.getName() + ".mossterm.tmp");
        if (Files.isSymbolicLink(tmp.toPath())) throw new IOException("临时文件异常");
        FileOutputStream fos = new FileOutputStream(tmp);
        try {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } finally {
            try { fos.close(); } catch (Throwable ignored) {}
        }
        try {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (Throwable ignored) {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String safeError(Throwable t, String fallback) {
        String msg = t == null ? null : t.getMessage();
        if (msg == null || msg.trim().isEmpty()) return fallback;
        msg = msg.replace('\n', ' ').replace('\r', ' ').trim();
        return msg.length() > 160 ? msg.substring(0, 160) : msg;
    }

    private static String err(String msg) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("error", msg == null ? "未知错误" : msg);
            return o.toString();
        } catch (Throwable ignored) {
            return "{\"ok\":false,\"error\":\"内部错误\"}";
        }
    }
}
