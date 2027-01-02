package com.codexmobile.terminalapp;

import android.app.ActivityOptions;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.util.Base64;
import android.view.Display;
import android.view.Surface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Fail-closed VirtualDisplay controller for MossTerm's Phase 3 virtual screen.
 * It only ever addresses a secondary display (displayId > 0).  All operations are
 * guarded by enabled + allowlist + blacklist + action/time budgets.
 */
public class VirtualScreenController {
    public enum State { IDLE, RUNNING, STOPPED, ERROR }

    public static final int MAX_ACTIONS = 200;
    public static final long SESSION_TTL_MS = 120_000L;
    public static final int MAX_AUDIT = 100;
    public static final String DEFAULT_PACKAGE = "com.codexmobile.terminalapp";
    private static final String[] SENSITIVE_PACKAGES = {
            "com.android.settings", "com.android.packageinstaller", "com.google.android.packageinstaller",
            "com.android.permissioncontroller", "com.google.android.permissioncontroller", "com.android.systemui"
    };
    private static final String[] SENSITIVE_WORDS = {
            "bank", "wallet", "payment", "alipay", "wechatpay", "unionpay", "银行", "钱包", "支付"
    };

    private final Context context;
    private final PrivilegeBroker privilege;
    String appPackage = DEFAULT_PACKAGE;

    // package-private state is intentionally readable by the JVM unit test in this package.
    boolean enabled = false;
    State state = State.IDLE;
    int displayId = -1;
    int width = 0, height = 0, dpi = 0;
    boolean trusted = false;
    String modeNote = "";
    int actionsUsed = 0;
    long startedAt = 0;
    String coreMode = "local";
    String inputBackend = "local";
    String orientation = "portrait";
    long frameSeq = 0;
    final List<String> allowlist = new ArrayList<>();
    final List<String> auditLog = new ArrayList<>();
    final List<String> pendingActions = new ArrayList<>();

    private DisplayManager displayManager;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private Process coreProcess;
    private String coreToken = "";
    private DisplayLink.Client displayClient;
    private int corePort = -1;

    public VirtualScreenController(Context context, PrivilegeBroker privilege) {
        this.context = context;
        this.privilege = privilege == null ? new PrivilegeBroker() : privilege;
        if (context != null) try { appPackage = context.getPackageName(); } catch (Throwable ignored) {}
    }
    public VirtualScreenController(PrivilegeBroker privilege) { this(null, privilege); }
    public PrivilegeBroker privilege() { return privilege; }

    private static String error(String message) {
        try { return new JSONObject().put("ok", false).put("error", message).toString(); }
        catch (Throwable ignored) { return "{\"ok\":false,\"error\":\"invalid\"}"; }
    }

    private static boolean optBool(JSONObject o, String key) {
        Object v = o == null ? null : o.opt(key);
        return v instanceof Boolean ? (Boolean) v : "true".equalsIgnoreCase(String.valueOf(v));
    }

    private static long optLong(JSONObject o, String key, long fallback) {
        Object v = o == null ? null : o.opt(key);
        if (v instanceof Number) return ((Number) v).longValue();
        try { return Long.parseLong(String.valueOf(v)); } catch (Throwable ignored) { return fallback; }
    }

    public static boolean isSensitivePackage(String pkg) {
        if (pkg == null) return true;
        String p = pkg.toLowerCase(Locale.ROOT);
        for (String exact : SENSITIVE_PACKAGES) if (p.equals(exact)) return true;
        for (String word : SENSITIVE_WORDS) if (p.contains(word)) return true;
        return false;
    }

    public boolean isPackageAllowed(String pkg) {
        if (pkg == null || pkg.trim().isEmpty() || isSensitivePackage(pkg)) return false;
        if (allowlist.isEmpty()) return appPackage.equals(pkg);
        return allowlist.contains(pkg);
    }

    public synchronized void setEnabled(boolean value) {
        enabled = value;
        if (!value && (state == State.RUNNING || state == State.ERROR)) stop();
    }

    public void setAllowlist(String csv) {
        allowlist.clear();
        if (csv == null) return;
        for (String s : csv.split(",")) {
            String p = s.trim();
            if (!p.isEmpty() && !isSensitivePackage(p) && p.length() <= 200 && !allowlist.contains(p)) allowlist.add(p);
        }
    }

    public synchronized String adbPair(String hostPort, String code) {
        String result = privilege.adbPair(hostPort, code);
        CodexShellXX.emit("vscreen", "state", stateJson());
        return result;
    }

    public synchronized String adbConnect(String hostPort) {
        String result = privilege.adbConnect(hostPort);
        CodexShellXX.emit("vscreen", "state", stateJson());
        return result;
    }

    /** PackageManager launcher list for the virtual-screen app picker (max 500, no sensitive). */
    public String listLaunchableApps() {
        JSONArray arr = new JSONArray();
        try {
            if (context == null) {
                JSONObject o = new JSONObject(); o.put("pkg", appPackage); o.put("label", "MossTerm");
                arr.put(o);
                return arr.toString();
            }
            Intent intent = new Intent(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);
            java.util.List<android.content.pm.ResolveInfo> list =
                    context.getPackageManager().queryIntentActivities(intent, 0);
            java.util.HashSet<String> seen = new java.util.HashSet<>();
            for (android.content.pm.ResolveInfo ri : list) {
                if (arr.length() >= 500) break;
                if (ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (isSensitivePackage(pkg) || !seen.add(pkg)) continue;
                String label = "";
                try { label = String.valueOf(ri.loadLabel(context.getPackageManager())); } catch (Throwable ignored) {}
                if (label == null || "null".equals(label) || label.trim().isEmpty()) label = pkg;
                JSONObject o = new JSONObject(); o.put("pkg", pkg); o.put("label", label.trim());
                arr.put(o);
            }
        } catch (Throwable ignored) {}
        return arr.toString();
    }

    private String guardRunning() {
        if (!enabled) return "虚拟屏未启用";
        if (state != State.RUNNING) return "虚拟屏未运行";
        if (displayId <= 0 || displayId == Display.DEFAULT_DISPLAY) return "拒绝操作主屏 displayId=" + displayId;
        if (startedAt > 0 && System.currentTimeMillis() - startedAt > SESSION_TTL_MS) {
            stop();
            return "虚拟屏会话超时";
        }
        return null;
    }

    private static int flag(String name) {
        try {
            return Class.forName("android.hardware.display.DisplayManager").getField(name).getInt(null);
        } catch (Throwable ignored) { return -1; }
    }

    /** Create the secondary display.  tryTrusted is best effort and always degrades safely. */
    public synchronized String start(int w, int h, int dpi, boolean tryTrusted) {
        if (!enabled) return error("虚拟屏未启用");
        if (state == State.RUNNING) return error("虚拟屏已在运行");
        if (w <= 0 || h <= 0 || w > 4096 || h > 4096 || dpi < 72 || dpi > 640) return error("虚拟屏尺寸无效");
        if (context == null) return error("无界面上下文");
        orientation = w > h ? "landscape" : "portrait";
        String coreFallback = "";
        privilege.probe();
        if (!"none".equals(privilege.getPreferred()) && "none".equals(privilege.getActive()))
            return error("请先连接并授权所选通道，或选择本机自测");
        if (!"none".equals(privilege.getActive())) {
            if (tryCoreStart(w, h, dpi, tryTrusted)) return stateJson();
            return error(modeNote.isEmpty() ? "虚拟屏服务启动失败" : modeNote);
        }
        try {
            coreMode = "local"; inputBackend = "local";
            displayManager = (DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE);
            if (displayManager == null) { state = State.ERROR; return error("DisplayManager 不可用"); }
            imageReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            Surface surface = imageReader.getSurface();
            int flags = DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY
                    | DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION;
            boolean useTrusted = false;
            String note = "非特权虚拟屏，可自测本应用界面";
            if (tryTrusted && Build.VERSION.SDK_INT >= 34) {
                int trustedFlag = flag("VIRTUAL_DISPLAY_FLAG_TRUSTED");
                int ownFocus = flag("VIRTUAL_DISPLAY_FLAG_OWN_FOCUS");
                int steal = Build.VERSION.SDK_INT >= 35 ? flag("VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED") : -1;
                if (trustedFlag > 0) {
                    try {
                        int tf = flags | trustedFlag;
                        if (ownFocus > 0) tf |= ownFocus;
                        if (steal > 0) tf |= steal;
                        virtualDisplay = displayManager.createVirtualDisplay(
                                "MossTerm VirtualScreen", w, h, dpi, surface, tf);
                        useTrusted = true;
                        note = "特权虚拟屏（trusted）";
                    } catch (SecurityException denied) {
                        useTrusted = false;
                        note = "非特权虚拟屏，可自测本应用界面（trusted 被系统拒绝）";
                    }
                }
            }
            if (virtualDisplay == null)
                virtualDisplay = displayManager.createVirtualDisplay(
                        "MossTerm VirtualScreen", w, h, dpi, surface, flags);
            int id = virtualDisplay.getDisplay().getDisplayId();
            if (id <= 0 || id == Display.DEFAULT_DISPLAY) {
                virtualDisplay.release(); virtualDisplay = null; imageReader.close(); imageReader = null;
                state = State.ERROR;
                return error("创建的虚拟屏 displayId 无效: " + id);
            }
            displayId = id; width = w; height = h; this.dpi = dpi;
            trusted = useTrusted; modeNote = coreFallback.isEmpty() ? note : coreFallback;
            actionsUsed = 0; startedAt = System.currentTimeMillis();
            state = State.RUNNING;
            audit("start " + w + "x" + h);
            String json = stateJson();
            CodexShellXX.emit("vscreen", "state", json);
            return json;
        } catch (Throwable t) {
            safeRelease();
            state = State.ERROR; modeNote = "创建虚拟屏失败";
            return error("创建虚拟屏失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
        }
    }

    private void killCore() {
        if (displayClient != null) { displayClient.close(); displayClient=null; }
        if (coreProcess != null) { try { coreProcess.destroyForcibly(); } catch (Throwable ignored) {} }
        coreProcess = null; corePort = -1; coreToken = "";
    }

    /** Explicit privileged sessions never silently become local previews. */
    private boolean tryCoreStart(int w, int h, int dpi, boolean tryTrusted) {
        try {
            if ("shizuku".equals(privilege.getActive())) {
                displayClient = DisplayLink.instance.newClient(context);
                displayClient.connect();
            } else {
                String[] cmd = privilege.launchCoreCommand(context.getApplicationInfo().sourceDir, appPackage);
                if (cmd == null) return false;
                coreProcess = new ProcessBuilder(cmd).redirectErrorStream(false).start();
                final BufferedReader br = new BufferedReader(new InputStreamReader(coreProcess.getInputStream(), StandardCharsets.UTF_8));
                final String[] holder = new String[1];
                Thread reader = new Thread(() -> { try { holder[0] = br.readLine(); } catch (Throwable ignored) {} }, "vscreen-core-handshake");
                reader.setDaemon(true); reader.start();
                reader.join(15000);
                MossVirtualScreenCore.Handshake hs = MossVirtualScreenCore.parseHandshake(holder[0]);
                if (hs == null) { killCore(); return false; }
                corePort = hs.port; coreToken = hs.token;
            }
            JSONObject body = new JSONObject();
            body.put("width", w).put("height", h).put("dpi", dpi)
                    .put("orientation", orientation).put("tryTrusted", tryTrusted);
            JSONObject res = coreRequest("POST", "/create", body.toString());
            if (!optBool(res, "ok")) throw new java.io.IOException(res.optString("error","无法创建虚拟屏"));
            int id = res.optInt("displayId", -1);
            if (id <= 0) { killCore(); return false; }
            displayId = id; width = w; height = h; this.dpi = dpi;
            trusted = optBool(res, "trusted");
            inputBackend = res.optString("inputBackend", "input_cmd");
            orientation = res.optString("orientation", orientation);
            // The creation response has no pixels. Always fetch the first frame.
            frameSeq = 0;
            coreMode = "core"; state = State.RUNNING; actionsUsed = 0; startedAt = System.currentTimeMillis();
            modeNote = displayClient == null ? "后台虚拟屏" : "Shizuku · 独立后台屏";
            audit("start core " + w + "x" + h);
            String json = stateJson();
            CodexShellXX.emit("vscreen", "state", json);
            return true;
        } catch (Throwable failure) {
            killCore();
            modeNote = "虚拟屏启动失败：" + (failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage());
            return false;
        }
    }

    private JSONObject coreRequest(String method, String path, String body) throws Exception {
        DisplayLink.Client client=displayClient;
        if (client!=null) return client.call(method,path,body);
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(
                "http://127.0.0.1:" + corePort + path).openConnection();
        try {
            c.setConnectTimeout(1500); c.setReadTimeout(5000);
            c.setRequestMethod(method);
            c.setRequestProperty("X-Moss-Token", coreToken);
            if ("POST".equals(method)) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                byte[] b = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                c.getOutputStream().write(b); c.getOutputStream().flush();
            }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (in != null) { byte[] buf = new byte[4096]; int n; while ((n = in.read(buf)) >= 0) out.write(buf, 0, n); in.close(); }
            JSONObject o = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            if (code == 401) return new JSONObject().put("ok", false).put("error", "core unauthorized");
            return o;
        } finally { c.disconnect(); }
    }

    private void safeRelease() {
        captureTicket = null;
        try { if (virtualDisplay != null) virtualDisplay.release(); } catch (Throwable ignored) {}
        try { if (imageReader != null) imageReader.close(); } catch (Throwable ignored) {}
        virtualDisplay = null; imageReader = null; displayId = -1;
    }

    /** Resize/rotate the live secondary display in place without restarting apps on it. */
    public synchronized String rotate(int w, int h) {
        String guard = guardRunning();
        if (guard != null) return error(guard);
        if (w <= 0 || h <= 0 || w > 4096 || h > 4096) return error("虚拟屏尺寸无效");
        String nextOrient = w > h ? "landscape" : "portrait";
        captureTicket = null;
        frameSeq = 0;
        if ("core".equals(coreMode)) {
            try {
                JSONObject body = new JSONObject();
                body.put("width", w).put("height", h).put("dpi", dpi > 0 ? dpi : 320).put("orientation", nextOrient);
                JSONObject res = coreRequest("POST", "/resize", body.toString());
                if (!optBool(res, "ok")) return error("切换横竖屏失败：" + res.optString("error", "core resize failed"));
                width = w; height = h; orientation = nextOrient;
            } catch (Throwable ex) {
                return error("切换横竖屏失败：" + ex.getClass().getSimpleName());
            }
        } else {
            try {
                if (virtualDisplay != null) {
                    ImageReader nextReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
                    ImageReader oldReader = imageReader;
                    virtualDisplay.resize(w, h, dpi > 0 ? dpi : 320);
                    virtualDisplay.setSurface(nextReader.getSurface());
                    imageReader = nextReader;
                    if (oldReader != null) try { oldReader.close(); } catch (Throwable ignored) {}
                }
                width = w; height = h; orientation = nextOrient;
            } catch (Throwable ex) {
                return error("切换横竖屏失败：" + ex.getClass().getSimpleName());
            }
        }
        audit("rotate " + w + "x" + h);
        String json = stateJson();
        CodexShellXX.emit("vscreen", "state", json);
        return json;
    }

    /** User stop: clear state and release resources. */
    public synchronized String stop() {
        closeCore();
        privilege.cancelActive();
        pendingActions.clear();
        safeRelease();
        state = State.IDLE;
        width = height = dpi = 0; trusted = false; modeNote = "";
        actionsUsed = 0; startedAt = 0;
        audit("stop");
        String json = stateJson();
        CodexShellXX.emit("vscreen", "state", json);
        return json;
    }

    /** One-click emergency stop: same cleanup plus clear the pending action path. */
    public synchronized String emergencyStop() {
        closeCore();
        privilege.cancelActive();
        pendingActions.clear();
        safeRelease();
        actionsUsed = 0; startedAt = 0;
        state = State.IDLE;
        width = height = dpi = 0; trusted = false; modeNote = "";
        audit("emergencyStop");
        String json = stateJson();
        CodexShellXX.emit("vscreen", "state", json);
        return json;
    }

    private void closeCore() {
        if ("core".equals(coreMode) && (corePort > 0 || displayClient != null)) {
            try { coreRequest("POST", "/close", "{}"); } catch (Throwable ignored) {}
        }
        killCore();
        coreMode = "local"; inputBackend = "local"; frameSeq = 0;
    }

    public synchronized String launch(String pkg) {
        String guard = guardRunning();
        if (guard != null) return error(guard);
        if (pkg == null || pkg.trim().isEmpty()) return error("包名无效");
        pkg = pkg.trim();
        if (isSensitivePackage(pkg)) { audit("launch_blocked " + pkg); return error("敏感包禁止启动"); }
        if (!isPackageAllowed(pkg)) { audit("launch_denied " + pkg); return error("包不在白名单中"); }
        if ("core".equals(coreMode)) {
            try {
                JSONObject body = new JSONObject(); body.put("pkg", pkg);
                JSONObject res = coreRequest("POST", "/launch", body.toString());
                audit("launch " + pkg);
                if (!optBool(res, "ok")) return error("启动失败：" + res.optString("error", "core launch failed"));
                return new JSONObject().put("ok", true).put("pkg", pkg).put("displayId", displayId).toString();
            } catch (Throwable t) { return error("启动失败：" + t.getClass().getSimpleName()); }
        }
        try {
            if (pkg.equals(appPackage)) {
                if (context == null) return error("无界面上下文");
                Intent intent = context.getPackageManager().getLaunchIntentForPackage(pkg);
                if (intent == null) return error("找不到启动页面");
                ActivityOptions options = ActivityOptions.makeBasic().setLaunchDisplayId(displayId);
                context.startActivity(intent, options.toBundle());
            } else {
                PrivilegeBroker.ExecResult r = privilege.exec(
                        new String[]{"am", "start", "--display", String.valueOf(displayId), "--user", "0", pkg}, 5000);
                if (!r.ok()) return error("启动失败：" + r.stderr.trim());
            }
            audit("launch " + pkg);
            return new JSONObject().put("ok", true).put("pkg", pkg).put("displayId", displayId).toString();
        } catch (Throwable t) {
            return error("启动失败：" + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()));
        }
    }

    private static final java.util.regex.Pattern SAFE_TEXT =
            java.util.regex.Pattern.compile("[A-Za-z0-9_./:@ -]{1,120}");

    /** Perform one input command with strict argument and budget validation. */
    public synchronized String action(String type, int x, int y, int x2, int y2, String text) {
        String guard = guardRunning();
        if (guard != null) return error(guard);
        if (actionsUsed >= MAX_ACTIONS) return error("操作次数已达上限 " + MAX_ACTIONS);
        String t = type == null ? "" : type.toLowerCase(Locale.ROOT);
        String[] argv;
        if ("tap".equals(t)) {
            if (!inside(x, y)) return error("坐标超出虚拟屏范围");
            argv = new String[]{"input", "-d", String.valueOf(displayId), "tap", String.valueOf(x), String.valueOf(y)};
        } else if ("swipe".equals(t)) {
            if (!inside(x, y) || !inside(x2, y2)) return error("坐标超出虚拟屏范围");
            argv = new String[]{"input", "-d", String.valueOf(displayId), "swipe",
                    String.valueOf(x), String.valueOf(y), String.valueOf(x2), String.valueOf(y2), "200"};
        } else if ("text".equals(t)) {
            if (text == null || !SAFE_TEXT.matcher(text).matches()) return error("文本只允许安全字符 [A-Za-z0-9_./:@ -]，最多 120 字");
            argv = new String[]{"input", "-d", String.valueOf(displayId), "text", text};
        } else if ("keyevent".equals(t)) {
            if (text == null || !text.matches("[0-9]{1,5}(,[0-9]{1,5})?|KEYCODE_[A-Z0-9_]+")) return error("keyevent 参数无效");
            argv = new String[]{"input", "-d", String.valueOf(displayId), "keyevent", text};
        } else return error("未知动作类型");
        actionsUsed++;
        if ("core".equals(coreMode)) {
            try {
                JSONObject body = new JSONObject();
                body.put("type", t).put("x", x).put("y", y).put("x2", x2).put("y2", y2).put("text", text == null ? "" : text);
                JSONObject res = coreRequest("POST", "/input", body.toString());
                inputBackend = res.optString("inputBackend", inputBackend);
                audit("action " + t + ("text".equals(t) || "keyevent".equals(t) ? " len=" + (text == null ? 0 : text.length()) : " " + x + "," + y));
                if (!optBool(res, "ok")) return error("输入失败：" + res.optString("error", "core input failed"));
                return res.toString();
            } catch (Throwable ex) { return error("输入失败：" + ex.getClass().getSimpleName()); }
        }
        PrivilegeBroker.ExecResult r = privilege.exec(argv, 5000);
        audit("action " + t + (("text".equals(t) || "keyevent".equals(t)) ? " len=" + (text == null ? 0 : text.length()) : " " + x + "," + y));
        if (!r.ok()) return error("输入失败：" + r.stderr.trim());
        return jsonOk(t);
    }

    private String jsonOk(String type) {
        try { return new JSONObject().put("ok", true).put("type", type).put("actionsUsed", actionsUsed).toString(); }
        catch (Throwable ignored) { return "{\"ok\":true}"; }
    }

    private boolean inside(int x, int y) { return x >= 0 && y >= 0 && x < width && y < height; }

    private void audit(String event) {
        try {
            JSONObject o = new JSONObject();
            o.put("time", System.currentTimeMillis()).put("event", event);
            auditLog.add(o.toString());
        } catch (Throwable ignored) { auditLog.add(event); }
        while (auditLog.size() > MAX_AUDIT) auditLog.remove(0);
    }

    /**
     * Capture is asynchronous: the result arrives as an explicit ("vscreen","frame",json) event.
     * A fully black frame is treated as FLAG_SECURE and never worked around.
     */
    private Object captureTicket;

    public synchronized String capture() {
        String guard = guardRunning();
        if (guard != null) return error(guard);
        if (captureTicket != null) return "{}";
        final Object ticket = new Object();
        captureTicket = ticket;
        final int wanted = displayId;
        final ImageReader reader = imageReader;
        final boolean core = "core".equals(coreMode);
        final long since = frameSeq > 0 ? frameSeq : -1;
        Thread t = new Thread(() -> {
            JSONObject result = new JSONObject();
            try {
                if (core) result = coreRequest("GET", "/frame?since=" + since, null);
                else readLocalFrame(reader, since, result);
            } catch (Throwable ex) {
                result = new JSONObject();
                String msg = ex.getMessage();
                String detail = (msg != null && !msg.trim().isEmpty())
                        ? msg.trim() : ("截取失败：" + ex.getClass().getSimpleName());
                try { result.put("ok", false).put("error", detail); }
                catch (Throwable ignored) {}
            } finally {
                finishCapture(ticket, wanted, result);
            }
        }, "vscreen-capture");
        t.setDaemon(true);
        try { t.start(); }
        catch (Throwable failure) { captureTicket = null; return error("无法启动副屏刷新"); }
        return "{\"status\":\"started\"}";
    }

    static boolean isFatalCaptureError(String err) {
        if (err == null || err.isEmpty()) return false;
        return err.contains("Shizuku 已断开") || err.contains("虚拟屏已结束")
                || err.contains("core unauthorized") || err.contains("ConnectException")
                || err.contains("SocketException") || err.contains("RemoteException");
    }

    // A late result cannot repaint or unlock a newer capture, even if Android
    // reuses a display ID after stop/start. Never hold the lock during I/O.
    private synchronized void finishCapture(Object ticket, int wanted, JSONObject result) {
        if (ticket != captureTicket) return;
        captureTicket = null;
        if (!enabled || state != State.RUNNING || wanted != displayId) return;
        try {
            if (!optBool(result, "ok")) {
                frameSeq = 0;
                String err = result.optString("error", "");
                if (isFatalCaptureError(err)) {
                    closeCore();
                    safeRelease();
                    state = State.ERROR;
                    width = height = dpi = 0;
                    trusted = false;
                    actionsUsed = 0;
                    startedAt = 0;
                    modeNote = "虚拟屏连接已断开：" + err;
                    audit("disconnected " + err);
                    CodexShellXX.emit("vscreen", "state", stateJson());
                    return;
                }
            } else if (!optBool(result, "unchanged")) {
                frameSeq = optLong(result, "frameSeq", 0);
            }
            result.put("displayId", wanted);
            CodexShellXX.emit("vscreen", "frame", result.toString());
        } catch (Throwable ignored) { frameSeq = 0; }
    }

    private void readLocalFrame(ImageReader reader, long since, JSONObject result) throws Exception {
        // ImageReader produces no new buffer for a still surface. Keep the
        // previous image instead of invoking a separate physical-display capture.
        try (Image image = reader == null ? null : reader.acquireLatestImage()) {
            if (image == null) {
                if (since > 0) result.put("ok", true).put("unchanged", true).put("frameSeq", since);
                else result.put("ok", false).put("error", "no frame");
            } else if (isAllBlack(image)) {
                result.put("ok", false).put("secureBlocked", true).put("error", "副屏画面全黑或受保护");
            } else {
                result.put("ok", true).put("base64", Base64.encodeToString(imageToPng(image), Base64.NO_WRAP))
                        .put("frameSeq", Math.max(0, since) + 1).put("secureBlocked", false);
            }
        }
    }

    private boolean isAllBlack(Image image) {
        try {
            Image.Plane p = image.getPlanes()[0];
            ByteBuffer buf = p.getBuffer();
            int step = Math.max(1, Math.min(p.getPixelStride() * 4, 977));
            int lit = 0, n = 0;
            for (int i = 0; i + 3 < buf.limit(); i += step) {
                int r = buf.get(i) & 0xff, g = buf.get(i + 1) & 0xff, b = buf.get(i + 2) & 0xff;
                if (r > 8 || g > 8 || b > 8) lit++;
                n++;
            }
            return n > 0 && lit == 0;
        } catch (Throwable ignored) { return false; }
    }

    private byte[] imageToPng(Image image) throws Exception {
        Image.Plane plane = image.getPlanes()[0];
        ByteBuffer buf = packedRgba(plane.getBuffer(), image.getWidth(), image.getHeight(),
                plane.getPixelStride(), plane.getRowStride());
        Bitmap bmp = Bitmap.createBitmap(image.getWidth(), image.getHeight(), Bitmap.Config.ARGB_8888);
        try {
            bmp.copyPixelsFromBuffer(buf);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (!bmp.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new java.io.IOException("PNG");
            return out.toByteArray();
        } finally { bmp.recycle(); }
    }

    static ByteBuffer packedRgba(ByteBuffer source, int width, int height, int pixelStride, int rowStride) {
        long row = (long) width * 4;
        if (width <= 0 || height <= 0 || pixelStride != 4 || rowStride < row ||
                (long) (height - 1) * rowStride + row > source.remaining())
            throw new IllegalArgumentException("invalid RGBA plane");
        ByteBuffer input = source.slice();
        if (row == rowStride) return input;
        ByteBuffer packed = ByteBuffer.allocate((int) row * height);
        for (int y = 0; y < height; y++) {
            int offset = y * rowStride;
            input.limit(offset + (int) row).position(offset);
            packed.put(input);
        }
        packed.flip();
        return packed;
    }

    public String stateJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("enabled", enabled);
            o.put("state", state == null ? "IDLE" : state.name());
            o.put("displayId", displayId);
            o.put("width", width);
            o.put("height", height);
            o.put("dpi", dpi);
            o.put("trusted", trusted);
            o.put("modeNote", modeNote == null ? "" : modeNote);
            try { o.put("privilege", new JSONObject(privilege.probeJson())); }
            catch (Throwable ignored) { o.put("privilege", privilege.probeJson()); }
            o.put("actionsUsed", actionsUsed);
            o.put("maxActions", MAX_ACTIONS);
            o.put("coreMode", coreMode);
            o.put("inputBackend", inputBackend);
            o.put("orientation", orientation);
            o.put("frameSeq", frameSeq);
            JSONArray al = new JSONArray();
            for (String s : allowlist) al.put(s);
            o.put("allowlist", al);
            JSONArray log = new JSONArray();
            for (String s : auditLog) log.put(s);
            o.put("auditLog", log);
        } catch (Throwable ignored) {}
        return o.toString();
    }
}
