package com.codexmobile.terminalapp;

/** TurnAlerts 的独立 JVM 测试：java -cp <classes> com.codexmobile.terminalapp.TurnAlertsTest */
public final class TurnAlertsTest {

    static final class H implements TurnAlerts.Host {
        boolean allowed = true;
        boolean canRequest = true;
        int requests, shows, clears, prepares;
        int cancels, lastCancel;
        int lastId;
        String lastText;
        String emitted;

        @Override public void prepare() { prepares++; }
        @Override public boolean allowed() { return allowed; }
        @Override public boolean canRequest() { return canRequest; }
        @Override public void request() { requests++; }
        @Override public void show(int id, String text) { shows++; lastId = id; lastText = text; }
        @Override public void cancel(int id) { cancels++; lastCancel = id; }
        @Override public void clear() { clears++; }
        @Override public void emitState(String json) { emitted = json; }
    }

    static final class S implements TurnAlerts.Store {
        final java.util.Map<String, Boolean> m = new java.util.HashMap<String, Boolean>();
        @Override public boolean getBool(String key, boolean def) { Boolean v = m.get(key); return v == null ? def : v; }
        @Override public void putBool(String key, boolean value) { m.put(key, value); }
    }

    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    public static void main(String[] args) {
        H h = new H(); S s = new S();
        TurnAlerts a = new TurnAlerts(h, s);

        check("{\"allowed\":true,\"enabled\":false,\"done\":false,\"error\":false,\"permission\":false}".equals(a.state()),
                "默认总关");

        check("ok".equals(a.set(false, true, true, true)), "总关时 set 返回 ok");
        a.onPause(); a.onDone();
        check(h.shows == 0, "总关时不通知");
        check(h.prepares==0 && h.requests==0, "查看选项、关闭提醒和后台事件均不创建通知渠道");

        check("ok".equals(a.set(true, true, true, true)), "开启且已授权返回 ok");
        check(h.prepares==1, "明确启用后才准备任务提醒渠道");
        a.onPause(); a.onDone();
        check(h.shows == 1 && h.lastText.equals("任务已完成"), "后台完成通知");
        a.onDone();
        check(h.shows == 1, "同一类通知不重复");
        a.onError();
        check(h.shows == 2 && h.lastText.equals("任务失败"), "后台失败通知");
        a.onPermissionPending();
        check(h.shows == 3 && h.lastText.equals("等待你的授权"), "后台待授权通知");
        h.clears = 0;
        a.onResume();
        check(h.clears == 1, "回到前台清除通知");
        check(h.shows == 3, "前台不通知");
        a.onPause(); a.onDone();
        check(h.shows == 4, "回前台后重置去重");
        a.onPermissionPending();
        check(h.shows == 5, "回前台后可再发待授权");
        int bc = h.cancels;
        a.onPermissionClear();
        check(h.cancels == bc + 1, "acp_permission_clear 清除待授权提醒");
        a.onPermissionPending();
        check(h.shows == 6, "清除后可重新提醒");
        a.onResume(); a.onPause();
        a.onPermissionPending();
        check(h.shows == 7, "新后台期可再提醒");
        a.onDone();
        check(h.shows == 8 && h.cancels > bc + 1, "完成后清除过期授权提醒");

        H h2 = new H(); h2.allowed = false;
        TurnAlerts a2 = new TurnAlerts(h2, new S());
        check("requested".equals(a2.set(true, true, true, true)), "未授权时请求权限");
        check(h2.requests == 1, "确实发起权限请求");
        check("unsupported".equals(a2.set(true, true, true, true)) && h2.requests == 1, "非关→开不重复请求权限");
        h2.allowed = true;
        a2.onPermissionResult();
        check(h2.emitted != null && h2.emitted.contains("\"allowed\":true"), "权限结果回推 state JSON");

        H h3 = new H(); h3.allowed = false; h3.canRequest = false;
        TurnAlerts a3 = new TurnAlerts(h3, new S());
        check("unsupported".equals(a3.set(true, true, true, true)), "不能请求权限时 unsupported");
        check(h3.prepares==1 && h3.requests==0, "系统负责弹窗时不等待应用授权回调");
        a3.onPause();h3.allowed=true;a3.onResume();
        check(h3.emitted!=null && h3.emitted.contains("\"allowed\":true"), "从系统设置返回主动刷新权限状态");

        H h4 = new H(); TurnAlerts a4 = new TurnAlerts(h4, new S());
        a4.set(true, false, true, false);
        a4.onPause(); a4.onDone();
        check(h4.shows == 0, "未开的类别不通知");
        a4.onError();
        check(h4.shows == 1, "只开 error 时只发 error");
        a4.set(false, true, true, true);
        check(h4.clears >= 1, "关掉总开关清除通知");
    }
}
