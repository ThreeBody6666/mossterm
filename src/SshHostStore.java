package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * 原生 SSH 远程主机管理与密钥安全存储（纯 MIT 原创，零第三方依赖）。
 *
 * 存储结构（位于 Ubuntu rootfs /root 内）：
 * - 主机档案：/root/.codex-mobile/ssh-hosts.json
 * - 私钥文件：/root/.ssh/mossterm_<id>.key（强制 0600 权限）
 *
 * 安全红线：
 * 1. 私钥仅写不回显，list() 仅返回 hasKey 与脱敏 SHA-256 指纹摘要；
 * 2. 严格校验 host/user/port/workdir，禁止前导 '-' 与 shell 注入字符；
 * 3. 拒绝符号链接逃逸，删除主机时同步清理私钥文件；
 * 4. 构造非交互 ssh 命令（BatchMode=yes, ConnectTimeout=8, StrictHostKeyChecking=accept-new）。
 */
public final class SshHostStore {

    private static final int MAX_HOSTS = 32;
    private static final int MAX_META_BYTES = 256 * 1024;
    private static final int MAX_KEY_BYTES = 32 * 1024;
    private static final int MAX_CMD_LEN = 4096;

    private static final Pattern ID_RE = Pattern.compile("^[a-z0-9][a-z0-9_-]{0,39}$");
    private static final Pattern HOST_RE = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}$");
    private static final Pattern USER_RE = Pattern.compile("^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$");

    private SshHostStore() {}

    static final class HostRecord {
        String id;
        String name;
        String host;
        int port = 22;
        String user;
        String authType = "key"; // "key" | "agent"
        String keyFingerprint = "";
        String remoteWorkdir = "~";
        String remoteAgent = "codex"; // "codex" | "antigravity" | "shell"
        long updatedAt;
    }

    public static File metaFile(File rootfsRoot) {
        return new File(new File(rootfsRoot, ".codex-mobile"), "ssh-hosts.json");
    }

    public static File sshDir(File rootfsRoot) {
        return new File(rootfsRoot, ".ssh");
    }

    public static File keyFile(File rootfsRoot, String id) {
        return new File(sshDir(rootfsRoot), "mossterm_" + id + ".key");
    }

    public static String list(File rootfsRoot) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            List<HostRecord> hosts = readHosts(rootfsRoot);
            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("configPath", "/root/.codex-mobile/ssh-hosts.json");
            JSONArray arr = new JSONArray();
            for (HostRecord h : hosts) arr.put(toPublicJson(rootfsRoot, h));
            out.put("hosts", arr);
            return out.toString();
        } catch (Throwable t) {
            return err(safeError(t, "读取 SSH 主机列表失败"));
        }
    }

    public static String upsert(File rootfsRoot, String specJson) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            if (specJson == null || specJson.length() > 65536) return err("SSH 主机配置无效");

            JSONObject in = new JSONObject(specJson);
            List<HostRecord> hosts = readHosts(rootfsRoot);

            String rawId = in.optString("id", "").trim().toLowerCase(Locale.ROOT);
            String id = rawId.isEmpty() ? generateId(in.optString("name", ""), hosts) : normalizeId(rawId);
            if (id == null) return err("主机标识格式无效");

            HostRecord existing = findById(hosts, id);
            if (existing == null && hosts.size() >= MAX_HOSTS) {
                return err("最多保存 " + MAX_HOSTS + " 台 SSH 远程主机");
            }

            String name = in.optString("name", "").trim();
            String host = in.optString("host", "").trim();
            String user = in.optString("user", "").trim();
            int port = in.optInt("port", 22);
            String authType = "agent".equalsIgnoreCase(in.optString("authType", "key").trim()) ? "agent" : "key";
            String workdir = normalizeWorkdir(in.optString("remoteWorkdir", "~"));
            String agent = normalizeAgent(in.optString("remoteAgent", "codex"));

            if (host.isEmpty() || !HOST_RE.matcher(host).matches() || host.contains("..")) {
                return err("主机地址格式无效（仅支持合法域名、IPv4 或 IPv6，不可含空格或前导短横线）");
            }
            if (user.isEmpty() || !USER_RE.matcher(user).matches()) {
                return err("用户名格式无效（仅支持字母、数字、点、下划线与短横线）");
            }
            if (port < 1 || port > 65535) {
                return err("SSH 端口必须在 1–65535 之间");
            }
            if (workdir == null) {
                return err("远端工作目录路径无效");
            }
            if (name.isEmpty()) name = user + "@" + host;
            if (name.length() > 64 || hasControlChars(name)) return err("主机备注名过长或包含非法字符");

            String privateKey = in.optString("privateKey", "");
            boolean clearKey = in.optBoolean("clearKey", false);
            File kf = keyFile(rootfsRoot, id);
            String fp = existing != null ? existing.keyFingerprint : "";

            if (clearKey) {
                deleteKeyQuietly(rootfsRoot, kf);
                fp = "";
            } else if (!privateKey.trim().isEmpty()) {
                String normalizedKey = validatePrivateKey(privateKey);
                writePrivateKey(rootfsRoot, kf, normalizedKey);
                fp = computeFingerprint(normalizedKey);
            } else if (existing != null && kf.isFile()) {
                if (fp.isEmpty()) fp = computeFingerprint(readUtf8File(kf, MAX_KEY_BYTES));
            }

            HostRecord rec = existing != null ? existing : new HostRecord();
            rec.id = id;
            rec.name = name;
            rec.host = host;
            rec.port = port;
            rec.user = user;
            rec.authType = authType;
            rec.keyFingerprint = fp;
            rec.remoteWorkdir = workdir;
            rec.remoteAgent = agent;
            rec.updatedAt = System.currentTimeMillis();

            if (existing == null) hosts.add(rec);
            writeHosts(rootfsRoot, hosts);

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("host", toPublicJson(rootfsRoot, rec));
            return out.toString();
        } catch (IllegalArgumentException e) {
            return err(e.getMessage());
        } catch (Throwable t) {
            return err(safeError(t, "保存 SSH 主机失败"));
        }
    }

    public static String delete(File rootfsRoot, String rawId) {
        try {
            if (rootfsRoot == null) return err("本机工作区尚未就绪");
            String id = normalizeId(rawId);
            if (id == null) return err("主机标识无效");

            List<HostRecord> hosts = readHosts(rootfsRoot);
            int idx = -1;
            for (int i = 0; i < hosts.size(); i++) {
                if (id.equals(hosts.get(i).id)) { idx = i; break; }
            }
            if (idx < 0) return err("未找到该 SSH 主机");

            hosts.remove(idx);
            writeHosts(rootfsRoot, hosts);
            deleteKeyQuietly(rootfsRoot, keyFile(rootfsRoot, id));

            JSONObject out = new JSONObject();
            out.put("ok", true);
            out.put("deleted", id);
            return out.toString();
        } catch (Throwable t) {
            return err(safeError(t, "删除 SSH 主机失败"));
        }
    }

    /**
     * 构造在 proot Ubuntu 中执行的非交互 SSH 命令（严格单引号转义，防命令注入）。
     */
    public static String buildExecCommand(File rootfsRoot, String rawId, String rawRemoteCmd) {
        try {
            if (rootfsRoot == null) return null;
            String id = normalizeId(rawId);
            if (id == null) return null;
            List<HostRecord> hosts = readHosts(rootfsRoot);
            HostRecord h = findById(hosts, id);
            if (h == null) return null;

            String remoteCmd = rawRemoteCmd == null ? "" : rawRemoteCmd.trim();
            if (remoteCmd.isEmpty() || remoteCmd.length() > MAX_CMD_LEN || remoteCmd.indexOf('\0') >= 0) {
                return null;
            }
            String wrappedRemote = remoteCmd;
            if (h.remoteWorkdir != null && !h.remoteWorkdir.isEmpty() && !"~".equals(h.remoteWorkdir)) {
                wrappedRemote = "cd " + shQuote(h.remoteWorkdir) + " && " + remoteCmd;
            }

            StringBuilder sb = new StringBuilder();
            sb.append("ssh -o BatchMode=yes -o ConnectTimeout=8 -o ServerAliveInterval=15");
            sb.append(" -o StrictHostKeyChecking=accept-new");
            sb.append(" -p ").append(h.port);
            File kf = keyFile(rootfsRoot, h.id);
            if ("key".equals(h.authType) && kf.isFile()) {
                sb.append(" -o IdentitiesOnly=yes -i ").append(shQuote("/root/.ssh/mossterm_" + h.id + ".key"));
            }
            sb.append(' ').append(shQuote(h.user + "@" + h.host));
            sb.append(' ').append(shQuote(wrappedRemote));
            return sb.toString();
        } catch (Throwable ignored) {
            return null;
        }
    }

    /**
     * 查找已保存的主机记录（只读，供原生桥构造远程 ACP 会话使用）。
     */
    static HostRecord findHost(File rootfsRoot, String rawId) {
        try {
            if (rootfsRoot == null) return null;
            String id = normalizeId(rawId);
            if (id == null) return null;
            return findById(readHosts(rootfsRoot), id);
        } catch (Throwable ignored) {
            return null;
        }
    }

    /**
     * 构造通过 SSH stdio 隧道直连远端电脑/服务器 Agent（codex-acp / antigravity acp）的命令。
     *
     * 特性：
     * - 使用 `ssh -T -o BatchMode=yes` 关闭伪终端避免 PTY 污染 ACP JSON-RPC 行协议；
     * - 注入远端常见 PATH（含 Homebrew / ~/.local/bin / ~/.codex-mobile/bin），解决非登录 shell 找不到 CLI；
     * - 严格单引号转义工作目录与远端命令，沿用 0600 私钥与安全选项。
     */
    public static String buildAcpCommand(File rootfsRoot, String rawId, String engineOverride,
                                         boolean restricted, boolean fullAccess) {
        try {
            HostRecord h = findHost(rootfsRoot, rawId);
            if (h == null) return null;
            String eng = (engineOverride != null && ("codex".equals(engineOverride) || "antigravity".equals(engineOverride)))
                    ? engineOverride
                    : ("antigravity".equals(h.remoteAgent) ? "antigravity" : "codex");

            String agentCmd;
            if ("antigravity".equals(eng)) {
                agentCmd = "exec antigravity acp --stdio --disable-telemetry"
                        + (fullAccess && !restricted ? " --dangerously-skip-permissions" : "");
            } else if (restricted) {
                agentCmd = "exec codex-acp --message-streaming --sandbox=read-only --mcp-approval-policy=deny";
            } else if (fullAccess) {
                agentCmd = "exec codex-acp --message-streaming --mcp-approval-policy=allow";
            } else {
                agentCmd = "exec codex-acp --message-streaming";
            }

            StringBuilder remote = new StringBuilder();
            remote.append("export PATH=\"$HOME/.local/bin:$HOME/.codex-mobile/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; ");
            if (h.remoteWorkdir != null && !h.remoteWorkdir.isEmpty() && !"~".equals(h.remoteWorkdir)) {
                if (h.remoteWorkdir.startsWith("~/")) {
                    String sub = h.remoteWorkdir.substring(2);
                    remote.append("cd \"$HOME\"/").append(shQuote(sub)).append(" && ");
                } else {
                    remote.append("cd ").append(shQuote(h.remoteWorkdir)).append(" && ");
                }
            }
            remote.append(agentCmd);

            StringBuilder sb = new StringBuilder();
            sb.append("exec ssh -T -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3");
            sb.append(" -o StrictHostKeyChecking=accept-new");
            sb.append(" -p ").append(h.port);
            File kf = keyFile(rootfsRoot, h.id);
            if ("key".equals(h.authType) && kf.isFile()) {
                sb.append(" -o IdentitiesOnly=yes -i ").append(shQuote("/root/.ssh/mossterm_" + h.id + ".key"));
            }
            sb.append(' ').append(shQuote(h.user + "@" + h.host));
            sb.append(' ').append(shQuote(remote.toString()));
            return sb.toString();
        } catch (Throwable ignored) {
            return null;
        }
    }

    /**
     * 构造连通性与远端 Agent 探测命令（安全只读，输出 OS 与可用 CLI）。
     */
    public static String buildProbeCommand(File rootfsRoot, String rawId) {
        return buildExecCommand(rootfsRoot, rawId,
                "printf 'MOSSTERM_SSH_OK\\n'; uname -srm; " +
                "command -v codex >/dev/null 2>&1 && echo 'AGENT:codex' || true; " +
                "command -v antigravity >/dev/null 2>&1 && echo 'AGENT:antigravity' || true");
    }

    /* ================= Validation & Helpers ================= */

    static String normalizeId(String raw) {
        if (raw == null) return null;
        String s = raw.trim().toLowerCase(Locale.ROOT);
        return ID_RE.matcher(s).matches() ? s : null;
    }

    private static String generateId(String name, List<HostRecord> existing) {
        String slug = name == null ? "" : name.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_-]+", "-").replaceAll("^-+|-+$", "");
        if (slug.length() > 24) slug = slug.substring(0, 24);
        String base = slug.isEmpty() ? "host-" + UUID.randomUUID().toString().substring(0, 8) : slug;
        if (ID_RE.matcher(base).matches() && findById(existing, base) == null) return base;
        for (int i = 2; i <= 99; i++) {
            String cand = (base.length() > 35 ? base.substring(0, 35) : base) + "-" + i;
            if (ID_RE.matcher(cand).matches() && findById(existing, cand) == null) return cand;
        }
        return "host-" + UUID.randomUUID().toString().substring(0, 8);
    }

    static String normalizeWorkdir(String raw) {
        if (raw == null) return "~";
        String s = raw.trim();
        if (s.isEmpty() || "~".equals(s)) return "~";
        if (s.length() > 256 || hasControlChars(s)) return null;
        if (!s.startsWith("/") && !s.startsWith("~/")) return null;
        return s;
    }

    static String normalizeAgent(String raw) {
        if (raw == null) return "codex";
        String s = raw.trim().toLowerCase(Locale.ROOT);
        if ("antigravity".equals(s) || "shell".equals(s)) return s;
        return "codex";
    }

    static String validatePrivateKey(String raw) {
        if (raw == null) throw new IllegalArgumentException("私钥为空");
        String norm = raw.replace("\r\n", "\n").replace('\r', '\n').trim();
        if (norm.length() > MAX_KEY_BYTES) throw new IllegalArgumentException("私钥内容过长");
        if (!norm.contains("-----BEGIN ") || !norm.contains("PRIVATE KEY-----") || !norm.contains("-----END ")) {
            throw new IllegalArgumentException("仅支持标准 PEM / OpenSSH 私钥格式（含 BEGIN/END PRIVATE KEY）");
        }
        return norm + "\n";
    }

    static String computeFingerprint(String keyText) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(keyText.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < dig.length; i++) {
                String h = Integer.toHexString(dig[i] & 0xff);
                if (h.length() == 1) hex.append('0');
                hex.append(h);
            }
            String full = hex.toString();
            return "SHA256:" + full.substring(0, 8) + "…" + full.substring(full.length() - 6);
        } catch (Throwable ignored) {
            return "已保存";
        }
    }

    static String shQuote(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    private static boolean hasControlChars(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7f) return true;
        }
        return false;
    }

    private static HostRecord findById(List<HostRecord> hosts, String id) {
        for (HostRecord h : hosts) if (id.equals(h.id)) return h;
        return null;
    }

    private static JSONObject toPublicJson(File rootfsRoot, HostRecord h) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", h.id);
        o.put("name", h.name);
        o.put("host", h.host);
        o.put("port", h.port);
        o.put("user", h.user);
        o.put("authType", h.authType);
        boolean hasKey = keyFile(rootfsRoot, h.id).isFile();
        o.put("hasKey", hasKey);
        o.put("keyFingerprint", hasKey ? (h.keyFingerprint.isEmpty() ? "已保存" : h.keyFingerprint) : "");
        o.put("remoteWorkdir", h.remoteWorkdir);
        o.put("remoteAgent", h.remoteAgent);
        o.put("updatedAt", h.updatedAt);
        return o;
    }

    /* ================= Safe Persistence ================= */

    private static List<HostRecord> readHosts(File rootfsRoot) throws IOException {
        List<HostRecord> list = new ArrayList<HostRecord>();
        File f = metaFile(rootfsRoot);
        ensureNoSymlinkChain(rootfsRoot, f);
        if (!f.isFile()) return list;
        String raw = readUtf8File(f, MAX_META_BYTES).trim();
        if (raw.isEmpty()) return list;
        try {
            JSONObject root = new JSONObject(raw);
            JSONArray arr = root.optJSONArray("hosts");
            if (arr == null) return list;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String id = normalizeId(o.optString("id", ""));
                String host = o.optString("host", "").trim();
                String user = o.optString("user", "").trim();
                if (id == null || host.isEmpty() || user.isEmpty()) continue;
                HostRecord h = new HostRecord();
                h.id = id;
                h.name = o.optString("name", user + "@" + host);
                h.host = host;
                int p = o.optInt("port", 22);
                h.port = (p >= 1 && p <= 65535) ? p : 22;
                h.user = user;
                h.authType = "agent".equals(o.optString("authType", "key")) ? "agent" : "key";
                h.keyFingerprint = o.optString("keyFingerprint", "");
                String wd = normalizeWorkdir(o.optString("remoteWorkdir", "~"));
                h.remoteWorkdir = wd == null ? "~" : wd;
                h.remoteAgent = normalizeAgent(o.optString("remoteAgent", "codex"));
                h.updatedAt = o.optLong("updatedAt", 0L);
                list.add(h);
            }
        } catch (Throwable t) {
            throw new IOException("SSH 主机配置文件格式错误", t);
        }
        return list;
    }

    private static void writeHosts(File rootfsRoot, List<HostRecord> hosts) throws IOException {
        File f = metaFile(rootfsRoot);
        ensureNoSymlinkChain(rootfsRoot, f);
        try {
            JSONObject root = new JSONObject();
            root.put("version", 1);
            JSONArray arr = new JSONArray();
            for (HostRecord h : hosts) {
                JSONObject o = new JSONObject();
                o.put("id", h.id);
                o.put("name", h.name);
                o.put("host", h.host);
                o.put("port", h.port);
                o.put("user", h.user);
                o.put("authType", h.authType);
                o.put("keyFingerprint", h.keyFingerprint);
                o.put("remoteWorkdir", h.remoteWorkdir);
                o.put("remoteAgent", h.remoteAgent);
                o.put("updatedAt", h.updatedAt);
                arr.put(o);
            }
            root.put("hosts", arr);
            writeUtf8Atomic(f, rootfsRoot, root.toString(2) + "\n", false);
        } catch (IOException e) {
            throw e;
        } catch (Throwable t) {
            throw new IOException("写入 SSH 主机配置失败", t);
        }
    }

    private static void writePrivateKey(File rootfsRoot, File kf, String content) throws IOException {
        ensureNoSymlinkChain(rootfsRoot, kf);
        File dir = kf.getParentFile();
        if (dir != null && !dir.exists() && !dir.mkdirs()) {
            throw new IOException("无法创建 .ssh 目录");
        }
        try {
            Set<PosixFilePermission> dirPerms = EnumSet.of(
                    PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE);
            Files.setPosixFilePermissions(dir.toPath(), dirPerms);
        } catch (Throwable ignored) {}
        writeUtf8Atomic(kf, rootfsRoot, content, true);
    }

    private static void deleteKeyQuietly(File rootfsRoot, File kf) {
        try {
            ensureNoSymlinkChain(rootfsRoot, kf);
            if (kf.isFile()) kf.delete();
        } catch (Throwable ignored) {}
    }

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
        if (cur == null) throw new IOException("SSH 配置路径超出工作区范围");
        for (int i = chain.size() - 1; i >= 0; i--) {
            if (Files.isSymbolicLink(chain.get(i).toPath())) {
                throw new IOException("SSH 配置路径包含符号链接，已拒绝访问");
            }
        }
    }

    private static String readUtf8File(File f, int maxBytes) throws IOException {
        long len = f.length();
        if (len > maxBytes) throw new IOException("文件过大");
        ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(256, len));
        FileInputStream in = new FileInputStream(f);
        try {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) {
                if (out.size() + n > maxBytes) throw new IOException("文件过大");
                out.write(buf, 0, n);
            }
        } finally {
            try { in.close(); } catch (Throwable ignored) {}
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void writeUtf8Atomic(File target, File rootfsRoot, String content, boolean ownerOnly) throws IOException {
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
        if (ownerOnly) applyOwnerOnlyPerms(tmp);
        try {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (Throwable ignored) {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
        if (ownerOnly) applyOwnerOnlyPerms(target);
    }

    private static void applyOwnerOnlyPerms(File f) {
        try {
            Set<PosixFilePermission> perms = EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
            Files.setPosixFilePermissions(f.toPath(), perms);
        } catch (Throwable ignored) {
            try {
                f.setReadable(false, false);
                f.setReadable(true, true);
                f.setWritable(false, false);
                f.setWritable(true, true);
                f.setExecutable(false, false);
            } catch (Throwable ignored2) {}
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
