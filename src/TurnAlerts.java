package com.codexmobile.terminalapp;

/**
 * 本机后台任务提醒的纯逻辑（JVM 可测，不直接使用 Android 类）。
 * Android 的通知权限、通知发布和状态回推由 CodexShellXX 的 Host 实现。
 *
 * 默认总关；仅在用户显式 set 后启用。提醒内容只有固定文案，不含消息、路径、密钥或命令。
 */
public final class TurnAlerts {

    public interface Host {
        /** 仅在明确启用时准备本模块的通知渠道。 */
        void prepare();
        /** 检查应用权限、系统开关和提醒类别。 */
        boolean allowed();
        /** 现在可以调用系统权限请求。 */
        boolean canRequest();
        void request();
        void show(int id, String text);
        void cancel(int id);
        void clear();
        void emitState(String json);
    }

    public interface Store {
        boolean getBool(String key, boolean def);
        void putBool(String key, boolean value);
    }

    public static final String K_ENABLED = "alerts_enabled";
    public static final String K_DONE = "alerts_done";
    public static final String K_ERROR = "alerts_error";
    public static final String K_PERMISSION = "alerts_permission";

    public static final int ID_DONE = 7101;
    public static final int ID_ERROR = 7102;
    public static final int ID_PERMISSION = 7103;

    private final Host host;
    private final Store store;
    private volatile boolean background = false;
    private boolean postedDone, postedError, postedPermission;

    public TurnAlerts(Host host, Store store) {
        this.host = host;
        this.store = store;
    }

    public synchronized boolean enabled() { return store.getBool(K_ENABLED, false); }
    public synchronized boolean done() { return store.getBool(K_DONE, false); }
    public synchronized boolean error() { return store.getBool(K_ERROR, false); }
    public synchronized boolean permission() { return store.getBool(K_PERMISSION, false); }

    public synchronized boolean allowed() {
        try { return host.allowed(); } catch (Throwable t) { return false; }
    }

    /** alertState() 的 JSON：{allowed,enabled,done,error,permission}。 */
    public synchronized String state() {
        return "{\"allowed\":" + allowed()
                + ",\"enabled\":" + enabled()
                + ",\"done\":" + done()
                + ",\"error\":" + error()
                + ",\"permission\":" + permission() + "}";
    }

    /** 设置四类开关。返回 ok / requested / unsupported。 */
    public synchronized String set(boolean enabled, boolean done, boolean error, boolean permission) {
        try {
            boolean was = enabled();
            store.putBool(K_ENABLED, enabled);
            store.putBool(K_DONE, done);
            store.putBool(K_ERROR, error);
            store.putBool(K_PERMISSION, permission);
            resetPosted();
            if (!enabled) {
                try { host.clear(); } catch (Throwable ignored) {}
                return "ok";
            }
            host.prepare();
            if (!allowed()) {
                // 仅在用户把总开关从关拨到开时发起系统权限请求。
                if (!was && host.canRequest()) { host.request(); return "requested"; }
                return "unsupported";
            }
            return "ok";
        } catch (Throwable t) {
            return "unsupported";
        }
    }

    /** 回到前台：没有后台位置，清除已发通知并允许下一轮再提醒。 */
    public synchronized void onResume() {
        boolean returning = background;
        background = false;
        resetPosted();
        try { host.clear(); } catch (Throwable ignored) {}
        if (returning && enabled()) onPermissionResult();
    }

    public synchronized void onPause() { background = true; }

    /** 系统权限请求有结果后调用：emit("alert","state",JSON)。 */
    public synchronized void onPermissionResult() {
        try { host.emitState(state()); } catch (Throwable ignored) {}
    }

    /** 本会话一轮正常完成（cancelled 不调用）。 */
    public synchronized void onDone() { clearPermissionAlert(); notifyOnce(ID_DONE, K_DONE); }
    /** 本会话失败（acp_error / start_error / runtime_error）。 */
    public synchronized void onError() { clearPermissionAlert(); notifyOnce(ID_ERROR, K_ERROR); }
    /** 本会话等待授权（acp_permission）。 */
    public synchronized void onPermissionPending() { notifyOnce(ID_PERMISSION, K_PERMISSION); }

    /** 授权已处理/超时/会话关闭：清除过期的“等待你的授权”提醒。 */
    public synchronized void onPermissionClear() { clearPermissionAlert(); }

    private void clearPermissionAlert() {
        postedPermission = false;
        try { host.cancel(ID_PERMISSION); } catch (Throwable ignored) {}
    }

    private void notifyOnce(int id, String key) {
        if (!background || !enabled() || !allowed() || !store.getBool(key, false)) return;
        if (id == ID_DONE) { if (postedDone) return; postedDone = true; }
        else if (id == ID_ERROR) { if (postedError) return; postedError = true; }
        else if (id == ID_PERMISSION) { if (postedPermission) return; postedPermission = true; }
        else return;
        try { host.show(id, textFor(id)); } catch (Throwable ignored) {}
    }

    private static String textFor(int id) {
        if (id == ID_DONE) return "任务已完成";
        if (id == ID_ERROR) return "任务失败";
        if (id == ID_PERMISSION) return "等待你的授权";
        return "任务提醒";
    }

    private void resetPosted() { postedDone = postedError = postedPermission = false; }
}
