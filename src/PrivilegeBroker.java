package com.codexmobile.terminalapp;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.TimeUnit;

/**
 * Three-tier privilege probe and argv-only command executor for Virtual Screen.
 *
 * The class deliberately does not use a third-party Shizuku jar.  It checks for the
 * Shizuku package/rish command and reports a tier; it never silently elevates.  A
 * CommandRunner can be injected so every probe path is testable without a device.
 */
public final class PrivilegeBroker {
    public interface CommandRunner {
        ExecResult run(String[] argv, long timeoutMs) throws Exception;
        default void cancelActive() { }
    }

    public static final class ExecResult {
        public final int exitCode;
        public final String stdout;
        public final String stderr;
        public final boolean timedOut;

        public ExecResult(int exitCode, String stdout, String stderr, boolean timedOut) {
            this.exitCode = exitCode;
            this.stdout = stdout == null ? "" : stdout;
            this.stderr = stderr == null ? "" : stderr;
            this.timedOut = timedOut;
        }
        public boolean ok() { return !timedOut && exitCode == 0; }
        public String toString() {
            return "ExecResult(exit=" + exitCode + ",timedOut=" + timedOut + ")";
        }
    }

    public static final String[] MODES = {"auto", "root", "shizuku", "adb", "none"};
    private final CommandRunner runner;
    private String preferred = "auto";
    private boolean root, shizuku, adb;
    private String active = "none";
    private String summary = "尚未探测";
    private String lastProbeJson = "{}";
    private String adbTarget = "";

    public PrivilegeBroker() { this(new ProcessRunner()); }
    public PrivilegeBroker(CommandRunner runner) {
        this.runner = runner == null ? new ProcessRunner() : runner;
    }

    public String getPreferred() { return preferred; }
    public String getActive() { return active; }
    public String getSummary() { return summary; }
    public boolean isRootAvailable() { return root; }
    public boolean isShizukuAvailable() { return shizuku; }
    public boolean isAdbAvailable() { return adb; }
    public String getAdbTarget() { return adbTarget; }

    public boolean setPreferred(String mode) {
        String m = mode == null ? "auto" : mode.trim().toLowerCase();
        for (String valid : MODES) if (valid.equals(m)) { preferred = m; return true; }
        return false;
    }

    /** Execute only an argv array; never accept a raw shell string. */
    public ExecResult exec(String[] argv, long timeoutMs) {
        if (argv == null || argv.length == 0 || argv[0] == null || argv[0].isEmpty())
            return new ExecResult(-1, "", "参数无效", false);
        try {
            return runner.run(argv.clone(), timeoutMs > 0 ? timeoutMs : 5000);
        } catch (Exception e) {
            return new ExecResult(-1, "", e.getMessage() == null ? e.toString() : e.getMessage(), false);
        }
    }

    /** Kill the active child started by the default runner (best effort). */
    public void cancelActive() { try { runner.cancelActive(); } catch (Throwable ignored) {} }

    /** Probe root -> shizuku -> adb and set active according to preference. */
    public String probe() {
        ExecResult id = exec(new String[]{"su", "-c", "id"}, 1500);
        root = id.ok() && id.stdout.contains("uid=0");

        ExecResult pm = exec(new String[]{"pm", "path", "moe.shizuku.privileged.api"}, 1500);
        ExecResult rish = exec(new String[]{"sh", "-c", "command -v rish"}, 1500);
        shizuku = (pm.ok() && pm.stdout.contains("package:")) ||
                (rish.ok() && !rish.stdout.trim().isEmpty());

        ExecResult adbSet = exec(new String[]{"settings", "get", "global", "adb_enabled"}, 1500);
        ExecResult adbd = exec(new String[]{"getprop", "init.svc.adbd"}, 1500);
        String adbValue = adbSet.stdout.trim();
        adb = "1".equals(adbValue) || adbValue.equalsIgnoreCase("true")
                || adbd.stdout.contains("running");

        String chosen;
        if (!"auto".equals(preferred)) {
            chosen = available(preferred) ? preferred : "none";
        } else {
            chosen = root ? "root" : shizuku ? "shizuku" : adb ? "adb" : "none";
        }
        active = chosen;
        summary = !"none".equals(chosen)
                ? "当前使用 " + chosen + " 权限"
                : "未发现可用权限（可选 Root / Shizuku / 无线 ADB）";

        try {
            JSONObject o = new JSONObject();
            o.put("preferred", preferred);
            o.put("active", active);
            o.put("root", root);
            o.put("shizuku", shizuku);
            o.put("adb", adb);
            o.put("adbTarget", adbTarget);
            o.put("summary", summary);
            lastProbeJson = o.toString();
        } catch (Throwable ignored) { lastProbeJson = "{}"; }
        return lastProbeJson;
    }

    public String probeJson() {
        try {
            JSONObject o = new JSONObject(lastProbeJson);
            o.put("adbTarget", adbTarget);
            return o.toString();
        } catch (Throwable ignored) { return lastProbeJson; }
    }

    private static boolean validLoopbackTarget(String hostPort) {
        if (hostPort == null || !hostPort.matches("^(127\\.0\\.0\\.1|localhost):[0-9]{2,5}$")) return false;
        try {
            int port = Integer.parseInt(hostPort.substring(hostPort.lastIndexOf(':') + 1));
            return port > 0 && port <= 65535;
        } catch (Exception ignored) { return false; }
    }

    private static String jsonResult(boolean ok, String extraName, String extraValue, String output, String error) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", ok);
            if (extraName != null) o.put(extraName, extraValue == null ? "" : extraValue);
            o.put("output", output == null ? "" : output);
            o.put("error", error == null ? "" : error);
            return o.toString();
        } catch (Throwable ignored) { return ok ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"failed\"}"; }
    }

    public String adbPair(String hostPort, String code) {
        if (!validLoopbackTarget(hostPort)) return jsonResult(false, null, "", "", "只允许 127.0.0.1 或 localhost 的无线 ADB 配对地址");
        if (code == null || !code.matches("^[0-9]{6}$")) return jsonResult(false, null, "", "", "配对码必须是 6 位数字");
        ExecResult r = exec(new String[]{"adb", "pair", hostPort, code}, 10000);
        return jsonResult(r.ok(), null, "", (r.stdout + (r.stderr.isEmpty() ? "" : r.stderr)).trim(),
                r.ok() ? "" : (r.stderr.isEmpty() ? "adb pair 失败" : r.stderr.trim()));
    }

    public String adbConnect(String hostPort) {
        if (!validLoopbackTarget(hostPort)) return jsonResult(false, "adbTarget", adbTarget, "", "只允许 127.0.0.1 或 localhost 的无线 ADB 地址");
        ExecResult r = exec(new String[]{"adb", "connect", hostPort}, 10000);
        String output = (r.stdout + (r.stderr.isEmpty() ? "" : r.stderr)).trim();
        if (r.ok()) { adbTarget = hostPort; adb = true; }
        return jsonResult(r.ok(), "adbTarget", adbTarget, output,
                r.ok() ? "" : (r.stderr.isEmpty() ? "adb connect 失败" : r.stderr.trim()));
    }

    private static String shellQuote(String s) {
        if (s == null) return "''";
        return "'" + s.replace("'", "'\\''") + "'";
    }

    /** Build the argv for the active privilege tier; all arguments are single-quote escaped. */
    public String[] launchCoreCommand(String apkPath, String pkg) {
        if (active == null || "none".equals(active)) return null;
        if (apkPath == null || apkPath.isEmpty() || pkg == null || pkg.isEmpty()) return null;
        String command = "exec /system/bin/app_process -Djava.class.path=" + shellQuote(apkPath)
                + " /system/bin com.codexmobile.terminalapp.MossVirtualScreenCore --launch --port 0 --package "
                + shellQuote(pkg);
        if ("root".equals(active)) return new String[]{"su", "-c", command};
        if ("shizuku".equals(active)) return new String[]{"rish", "-c", command};
        if ("adb".equals(active)) {
            if (adbTarget != null && !adbTarget.isEmpty())
                return new String[]{"adb", "-s", adbTarget, "shell", command};
            return new String[]{"adb", "shell", command};
        }
        return null;
    }

    private boolean available(String mode) {
        if ("root".equals(mode)) return root;
        if ("shizuku".equals(mode)) return shizuku;
        if ("adb".equals(mode)) return adb;
        return false;
    }

    /** Default process runner: separate stdout/stderr readers, hard timeout, force kill. */
    private static final class ProcessRunner implements CommandRunner {
        private volatile Process active;

        @Override public ExecResult run(String[] argv, long timeoutMs) throws Exception {
            Process p = new ProcessBuilder(argv).redirectErrorStream(false).start();
            active = p;
            final ByteArrayOutputStream out = new ByteArrayOutputStream(), err = new ByteArrayOutputStream();
            Thread ot = new Thread(() -> copy(p.getInputStream(), out));
            Thread et = new Thread(() -> copy(p.getErrorStream(), err));
            ot.setDaemon(true); et.setDaemon(true); ot.start(); et.start();
            boolean finished = p.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                p.destroyForcibly();
                try { p.waitFor(1000, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
            }
            active = null;
            return new ExecResult(finished ? p.exitValue() : -1,
                    out.toString("UTF-8"), err.toString("UTF-8"), !finished);
        }

        @Override public void cancelActive() {
            Process p = active;
            if (p != null) p.destroyForcibly();
        }

        private static void copy(InputStream in, ByteArrayOutputStream out) {
            try {
                byte[] buf = new byte[4096]; int n;
                while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            } catch (Exception ignored) {}
        }
    }
}
