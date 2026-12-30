package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Pure-JVM unit tests for McpConfigStore (Codex TOML + Antigravity JSON + masking + sync). */
public final class McpConfigStoreTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    static JSONObject parse(String json) throws Exception { return new JSONObject(json); }

    static File mkTempRoot() throws Exception {
        File dir = Files.createTempDirectory("mossterm-mcp-test-").toFile();
        dir.deleteOnExit();
        return dir;
    }

    static void writeText(File f, String content) throws Exception {
        File p = f.getParentFile();
        if (p != null && !p.exists()) p.mkdirs();
        FileOutputStream fos = new FileOutputStream(f);
        try { fos.write(content.getBytes(StandardCharsets.UTF_8)); } finally { fos.close(); }
    }

    static String readText(File f) throws Exception {
        return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
    }

    static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        f.delete();
    }

    public static void main(String[] args) throws Exception {
        File root = mkTempRoot();
        try {
            // 1. Empty root lists cleanly
            JSONObject empty = parse(McpConfigStore.list(root));
            check(empty.optBoolean("ok") && empty.optJSONArray("servers").length() == 0,
                    "空工作区 list 返回 ok=true 且列表为空");

            // 2. Non-destructive edit of Codex config.toml preserving unrelated keys & comments
            File codexToml = McpConfigStore.codexConfigFile(root);
            String initialToml = "# Top comment\nmodel = \"gpt-5-codex\"\napproval_policy = \"on-request\"\n\n" +
                    "[features]\nweb_search = true\n";
            writeText(codexToml, initialToml);

            JSONObject ctxSpec = new JSONObject();
            ctxSpec.put("transport", "stdio");
            ctxSpec.put("command", "npx");
            ctxSpec.put("args", new JSONArray().put("-y").put("@upstash/context7-mcp"));
            ctxSpec.put("env", new JSONObject().put("CONTEXT7_API_KEY", "ctx7sk-1234567890abcd"));
            JSONObject up1 = parse(McpConfigStore.upsert(root, "codex", "context7", ctxSpec.toString()));
            check(up1.optBoolean("ok"), "Codex 新增 stdio MCP 服务器成功");
            JSONObject srv1 = up1.optJSONObject("server");
            check("stdio".equals(srv1.optString("transport")) && srv1.optBoolean("enabled")
                    && "npx".equals(srv1.optString("command")), "返回规范化的 stdio 服务器字段");
            JSONArray envKeys = srv1.optJSONArray("envKeys");
            check(envKeys != null && envKeys.length() == 1
                    && "CONTEXT7_API_KEY".equals(envKeys.getJSONObject(0).optString("key"))
                    && !envKeys.getJSONObject(0).optString("masked").contains("1234567890")
                    && envKeys.getJSONObject(0).optString("masked").contains("•••"),
                    "list/upsert 返回的 env 密钥已脱敏");

            String savedToml = readText(codexToml);
            check(savedToml.contains("# Top comment") && savedToml.contains("model = \"gpt-5-codex\"")
                    && savedToml.contains("[features]") && savedToml.contains("web_search = true"),
                    "写入 MCP 后完整保留 config.toml 原有注释与无关配置段");
            check(savedToml.contains("[mcp_servers.context7]") && savedToml.contains("[mcp_servers.context7.env]"),
                    "TOML 按 Codex 官方 [mcp_servers.<name>] 规范写出");

            // 3. Edit preserving existing secret via keepEnvKeys
            JSONObject editSpec = new JSONObject();
            editSpec.put("transport", "stdio");
            editSpec.put("command", "npx");
            editSpec.put("args", new JSONArray().put("-y").put("@upstash/context7-mcp@latest"));
            editSpec.put("keepEnvKeys", new JSONArray().put("CONTEXT7_API_KEY"));
            editSpec.put("env", new JSONObject().put("EXTRA_FLAG", "1"));
            check(parse(McpConfigStore.upsert(root, "codex", "context7", editSpec.toString())).optBoolean("ok"),
                    "keepEnvKeys 编辑更新 args 并新增环境变量");
            String editedToml = readText(codexToml);
            check(editedToml.contains("ctx7sk-1234567890abcd") && editedToml.contains("EXTRA_FLAG = \"1\"")
                    && editedToml.contains("@upstash/context7-mcp@latest"),
                    "keepEnvKeys 保留磁盘原密钥且更新其他字段");

            // 4. Dotted server name quoting + HTTP transport + headers
            JSONObject httpSpec = new JSONObject();
            httpSpec.put("transport", "http");
            httpSpec.put("url", "https://mcp.example.com/sse");
            httpSpec.put("headers", new JSONObject().put("Authorization", "Bearer secret-token-9999"));
            check(parse(McpConfigStore.upsert(root, "codex", "corp.docs", httpSpec.toString())).optBoolean("ok"),
                    "含点号的服务器名写入 Codex HTTP MCP 成功");
            String dottedToml = readText(codexToml);
            check(dottedToml.contains("[mcp_servers.\"corp.docs\"]")
                    && dottedToml.contains("[mcp_servers.\"corp.docs\".http_headers]"),
                    "含点号服务器名按 TOML 引号规范输出");

            // 5. Toggle enabled=false and verify readback
            JSONObject tog = parse(McpConfigStore.toggle(root, "codex", "context7", false));
            check(tog.optBoolean("ok") && !tog.optJSONObject("server").optBoolean("enabled"),
                    "Codex toggle 停用成功");
            JSONObject listed = parse(McpConfigStore.list(root));
            check(listed.optJSONArray("servers").length() == 2, "list 返回全部 2 个 Codex 服务器");

            // 6. Sync Codex -> Antigravity preserves raw secret without JS exposure
            JSONObject synced = parse(McpConfigStore.sync(root, "codex", "antigravity", "context7"));
            check(synced.optBoolean("ok") && "antigravity".equals(synced.optJSONObject("server").optString("target")),
                    "跨引擎同步 Codex -> Antigravity 成功");
            File antiJson = McpConfigStore.antigravityConfigFile(root);
            String antiRaw = readText(antiJson);
            check(antiRaw.contains("ctx7sk-1234567890abcd") && antiRaw.contains("\"disabled\": true"),
                    "Antigravity JSON 保留完整原密钥与 disabled 状态");

            // Also sync HTTP server to Antigravity and verify serverUrl & headers
            check(parse(McpConfigStore.sync(root, "codex", "antigravity", "corp.docs")).optBoolean("ok"),
                    "HTTP MCP 服务器同步到 Antigravity 成功");
            JSONObject antiParsed = parse(readText(antiJson));
            JSONObject antiDocs = antiParsed.getJSONObject("mcpServers").getJSONObject("corp.docs");
            check("https://mcp.example.com/sse".equals(antiDocs.optString("serverUrl"))
                    && "Bearer secret-token-9999".equals(antiDocs.getJSONObject("headers").optString("Authorization")),
                    "Antigravity 远端服务器写出 serverUrl 与 headers");

            // 7. Antigravity toggle + reverse sync + delete
            check(parse(McpConfigStore.toggle(root, "antigravity", "context7", true)).optJSONObject("server").optBoolean("enabled"),
                    "Antigravity toggle 重新启用成功");
            check(parse(McpConfigStore.delete(root, "codex", "corp.docs")).optBoolean("ok"),
                    "删除 Codex MCP 服务器成功");
            String afterDelToml = readText(codexToml);
            check(!afterDelToml.contains("corp.docs") && afterDelToml.contains("[mcp_servers.context7]")
                    && afterDelToml.contains("model = \"gpt-5-codex\""),
                    "删除单个 TOML 服务器不影响其他服务器和顶层配置");
            check(parse(McpConfigStore.delete(root, "antigravity", "corp.docs")).optBoolean("ok"),
                    "删除 Antigravity MCP 服务器成功");

            // 8. Security validations
            check(!parse(McpConfigStore.upsert(root, "codex", "../evil", ctxSpec.toString())).optBoolean("ok"),
                    "拒绝路径穿越服务器名");
            check(!parse(McpConfigStore.upsert(root, "codex", "bad\nname", ctxSpec.toString())).optBoolean("ok"),
                    "拒绝换行注入服务器名");
            check(!parse(McpConfigStore.upsert(root, "unknown", "ok", ctxSpec.toString())).optBoolean("ok"),
                    "拒绝未知引擎目标");
            JSONObject plainHttp = new JSONObject().put("transport", "http").put("url", "http://evil.example.com/mcp");
            check(!parse(McpConfigStore.upsert(root, "codex", "plain", plainHttp.toString())).optBoolean("ok"),
                    "拒绝非本机明文 http:// MCP 地址");
            JSONObject localHttp = new JSONObject().put("transport", "http").put("url", "http://127.0.0.1:8787/mcp");
            check(parse(McpConfigStore.upsert(root, "codex", "local-mcp", localHttp.toString())).optBoolean("ok"),
                    "允许本机回环 http://127.0.0.1 MCP 地址");
            JSONObject badCmd = new JSONObject().put("transport", "stdio").put("command", "npx\nrm -rf /");
            check(!parse(McpConfigStore.upsert(root, "codex", "badcmd", badCmd.toString())).optBoolean("ok"),
                    "拒绝含换行控制字符的 command");
            check(!parse(McpConfigStore.sync(root, "codex", "codex", "context7")).optBoolean("ok"),
                    "拒绝同引擎自同步");
            check("••••".equals(McpConfigStore.maskSecret("123456"))
                    && "ctx•••abcd".equals(McpConfigStore.maskSecret("ctx7sk-1234567890abcd")),
                    "密钥脱敏规则准确");

            System.out.println("ALL PASS (McpConfigStoreTest)");
        } finally {
            deleteTree(root);
        }
    }
}
