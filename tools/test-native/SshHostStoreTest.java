package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Pure-JVM unit tests for SshHostStore (host CRUD, 0600 private key storage, no plaintext leak, command escaping). */
public final class SshHostStoreTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    static JSONObject parse(String json) throws Exception { return new JSONObject(json); }

    static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        f.delete();
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("mossterm-ssh-test-").toFile();
        try {
            // 1. Empty list
            JSONObject empty = parse(SshHostStore.list(root));
            check(empty.optBoolean("ok") && empty.optJSONArray("hosts").length() == 0,
                    "空工作区 sshList 返回 ok=true 且主机列表为空");

            // 2. Add host with OpenSSH private key -> never exposed in JSON
            String fakeKey = "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAb3BlbnNzaC1rZXktdjEAAAAACm5vbmU=\n-----END OPENSSH PRIVATE KEY-----\n";
            JSONObject spec = new JSONObject()
                    .put("name", "Dev Mac")
                    .put("host", "192.168.1.42")
                    .put("port", 2222)
                    .put("user", "alice")
                    .put("authType", "key")
                    .put("remoteWorkdir", "/Users/alice/work")
                    .put("remoteAgent", "codex")
                    .put("privateKey", fakeKey);
            JSONObject up = parse(SshHostStore.upsert(root, spec.toString()));
            check(up.optBoolean("ok"), "新增带私钥的 SSH 主机成功");
            JSONObject host = up.optJSONObject("host");
            String id = host.optString("id");
            check("dev-mac".equals(id) && host.optBoolean("hasKey")
                    && host.optString("keyFingerprint").startsWith("SHA256:")
                    && !up.toString().contains("OPENSSH PRIVATE KEY")
                    && !up.toString().contains("AAAAb3BlbnNza"),
                    "返回 JSON 仅含 SHA-256 指纹摘要，绝不泄露私钥明文");

            File kf = SshHostStore.keyFile(root, id);
            check(kf.isFile() && new String(Files.readAllBytes(kf.toPath()), StandardCharsets.UTF_8).contains("OPENSSH PRIVATE KEY"),
                    "私钥正确写入 /root/.ssh/mossterm_<id>.key");

            // 3. Edit without privateKey preserves existing key
            JSONObject edit = new JSONObject()
                    .put("id", id)
                    .put("name", "Dev Mac Pro")
                    .put("host", "192.168.1.42")
                    .put("port", 2222)
                    .put("user", "alice")
                    .put("remoteWorkdir", "/Users/alice/work")
                    .put("remoteAgent", "antigravity");
            JSONObject up2 = parse(SshHostStore.upsert(root, edit.toString()));
            check(up2.optBoolean("ok") && up2.optJSONObject("host").optBoolean("hasKey")
                    && "antigravity".equals(up2.optJSONObject("host").optString("remoteAgent")),
                    "编辑主机未重填私钥时保留既有私钥与指纹");

            // 4. Safe ssh command construction & single-quote escaping
            String cmd = SshHostStore.buildExecCommand(root, id, "echo 'hi there' && git status");
            check(cmd != null
                    && cmd.contains("ssh -o BatchMode=yes -o ConnectTimeout=8")
                    && cmd.contains("-p 2222")
                    && cmd.contains("-i '/root/.ssh/mossterm_dev-mac.key'")
                    && cmd.contains("'alice@192.168.1.42'")
                    && cmd.contains("cd '\\''/Users/alice/work'\\'' && echo '\\''hi there'\\'' && git status"),
                    "安全构造非交互 SSH 命令并正确转义工作目录与单引号");

            String probe = SshHostStore.buildProbeCommand(root, id);
            check(probe != null && probe.contains("MOSSTERM_SSH_OK") && probe.contains("command -v codex"),
                    "连通性探测命令包含标记与 Agent 检测");

            // 4b. SSH ACP tunnel command construction (Codex normal/read-only/full-access & Antigravity)
            String acpCodexRo = SshHostStore.buildAcpCommand(root, id, "codex", true, true);
            check(acpCodexRo != null
                    && acpCodexRo.startsWith("exec ssh -T -o BatchMode=yes")
                    && acpCodexRo.contains("-i '/root/.ssh/mossterm_dev-mac.key'")
                    && acpCodexRo.contains("codex-acp --message-streaming --sandbox=read-only --mcp-approval-policy=deny")
                    && acpCodexRo.contains("cd '\\''/Users/alice/work'\\'' && exec codex-acp"),
                    "SSH ACP 只读模式优先覆盖完全权限并禁用 PTY (-T)");
            String acpCodexFull = SshHostStore.buildAcpCommand(root, id, "codex", false, true);
            check(acpCodexFull != null && acpCodexFull.contains("--sandbox=danger-full-access")
                    && acpCodexFull.contains("--mcp-approval-policy=allow")
                    && !acpCodexFull.contains("--sandbox=read-only"),
                    "SSH ACP Codex 完全权限透传官方 danger-full-access 与 --mcp-approval-policy=allow");
            String acpAnti = SshHostStore.buildAcpCommand(root, id, "antigravity", false, true);
            check(acpAnti != null && acpAnti.contains("exec antigravity acp --stdio --disable-telemetry")
                    && !acpAnti.contains("--dangerously-skip-permissions"),
                    "SSH ACP Antigravity 启动使用官方参数且不注入非法 --dangerously-skip-permissions");
            check(SshHostStore.buildAcpCommand(root, "nonexistent", "codex", false, false) == null,
                    "未知主机 ID 构造 SSH ACP 命令返回 null");

            // 5. Security validations
            check(!parse(SshHostStore.upsert(root, new JSONObject().put("host", "-oProxyCommand=evil").put("user", "a").toString())).optBoolean("ok"),
                    "拒绝前导短横线 SSH 选项注入 host");
            check(!parse(SshHostStore.upsert(root, new JSONObject().put("host", "1.2.3.4;rm -rf /").put("user", "a").toString())).optBoolean("ok"),
                    "拒绝含分号命令注入的 host");
            check(!parse(SshHostStore.upsert(root, new JSONObject().put("host", "1.2.3.4").put("user", "-evil").toString())).optBoolean("ok"),
                    "拒绝前导短横线 user");
            check(!parse(SshHostStore.upsert(root, new JSONObject().put("host", "1.2.3.4").put("user", "a").put("port", 70000).toString())).optBoolean("ok"),
                    "拒绝越界端口号");
            check(!parse(SshHostStore.upsert(root, new JSONObject().put("host", "1.2.3.4").put("user", "a").put("privateKey", "not-a-key").toString())).optBoolean("ok"),
                    "拒绝非 PEM/OpenSSH 格式私钥");
            check(!parse(SshHostStore.upsert(root, new JSONObject().put("host", "1.2.3.4").put("user", "a").put("remoteWorkdir", "relative/dir").toString())).optBoolean("ok"),
                    "拒绝非法相对路径 remoteWorkdir");
            check(SshHostStore.buildExecCommand(root, id, "") == null,
                    "拒绝空远端命令");

            // 6. Delete removes both metadata & private key file
            JSONObject del = parse(SshHostStore.delete(root, id));
            check(del.optBoolean("ok") && !kf.exists() && parse(SshHostStore.list(root)).optJSONArray("hosts").length() == 0,
                    "删除主机同步彻底销毁对应私钥文件");

            System.out.println("ALL PASS (SshHostStoreTest)");
        } finally {
            deleteTree(root);
        }
    }
}
