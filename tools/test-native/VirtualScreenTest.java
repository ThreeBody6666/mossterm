package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Pure JVM coverage for PrivilegeBroker probes and VirtualScreenController fail-closed guards. */
public final class VirtualScreenTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }
    static JSONObject parse(String s) throws Exception { return new JSONObject(s); }

    static class FakeRunner implements PrivilegeBroker.CommandRunner {
        final List<String[]> calls = new ArrayList<>();
        boolean root, shizuku, adb;
        boolean forceTimeout;
        int cancelCalls;

        @Override public void cancelActive() { cancelCalls++; }

        @Override public PrivilegeBroker.ExecResult run(String[] argv, long timeoutMs) {
            calls.add(argv.clone());
            String first = argv.length == 0 ? "" : argv[0];
            if (forceTimeout) return new PrivilegeBroker.ExecResult(-1, "", "timeout", true);
            if ("su".equals(first) && root) return new PrivilegeBroker.ExecResult(0, "uid=0(root) gid=0(root)", "", false);
            if ("su".equals(first)) return new PrivilegeBroker.ExecResult(1, "", "not found", false);
            if ("pm".equals(first) && argv.length > 1 && "path".equals(argv[1]) && shizuku)
                return new PrivilegeBroker.ExecResult(0, "package:/data/app/x/base.apk", "", false);
            if ("sh".equals(first) && shizuku) return new PrivilegeBroker.ExecResult(0, "/system/bin/rish", "", false);
            if ("settings".equals(first)) return new PrivilegeBroker.ExecResult(0, adb ? "1" : "0", "", false);
            if ("getprop".equals(first)) return new PrivilegeBroker.ExecResult(0, adb ? "running" : "stopped", "", false);
            if ("am".equals(first)) return new PrivilegeBroker.ExecResult(0, "Starting", "", false);
            if ("input".equals(first)) return new PrivilegeBroker.ExecResult(0, "", "", false);
            if ("screencap".equals(first)) return new PrivilegeBroker.ExecResult(1, "", "no frame", false);
            return new PrivilegeBroker.ExecResult(0, "", "", false);
        }
    }

    static void probeTests() throws Exception {
        FakeRunner all = new FakeRunner(); all.root = all.shizuku = all.adb = true;
        PrivilegeBroker b = new PrivilegeBroker(all);
        JSONObject p = parse(b.probe());
        check("root".equals(p.optString("active")) && p.optBoolean("root") && p.optBoolean("shizuku") && p.optBoolean("adb") &&
                "auto".equals(p.optString("preferred")) && !p.optString("summary").isEmpty(),
                "probe auto 按 root→shizuku→adb 优先级选 root");
        check(all.calls.stream().anyMatch(a -> a.length == 3 && "su".equals(a[0]) && "id".equals(a[2])),
                "probe root 使用 su -c id");

        FakeRunner sz = new FakeRunner(); sz.shizuku = true;
        check("shizuku".equals(parse(new PrivilegeBroker(sz).probe()).optString("active")), "root 无时选 shizuku");
        FakeRunner ad = new FakeRunner(); ad.adb = true;
        check("adb".equals(parse(new PrivilegeBroker(ad).probe()).optString("active")), "root/shizuku 无时选 adb");
        check("none".equals(parse(new PrivilegeBroker(new FakeRunner()).probe()).optString("active")),
                "三档都不可用时 active=none，不自动提权");

        PrivilegeBroker pref = new PrivilegeBroker(all);
        check(pref.setPreferred("adb") && "adb".equals(parse(pref.probe()).optString("active")), "setPreferred 显式选择 adb 时不选 root");
        check(pref.setPreferred("none") && "none".equals(parse(pref.probe()).optString("active")), "setPreferred none 关闭权限");
        check(!pref.setPreferred("bogus"), "setPreferred 拒绝未知模式");
        check("auto".equals(pref.setPreferred("auto") ? parse(pref.probe()).optString("preferred") : ""), "setPreferred 接受 auto");
        PrivilegeBroker failPref = new PrivilegeBroker(new FakeRunner());
        failPref.setPreferred("root");
        check("none".equals(parse(failPref.probe()).optString("active")),
                "显式 preferred 不可用时为 none，不偷偷退回其他档");

        PrivilegeBroker.ExecResult noargs = new PrivilegeBroker(new FakeRunner()).exec(new String[0], 100);
        check(!noargs.ok(), "exec 拒绝空 argv");
        FakeRunner t = new FakeRunner(); t.forceTimeout = true;
        PrivilegeBroker.ExecResult timeout = new PrivilegeBroker(t).exec(new String[]{"echo"}, 50);
        check(timeout.timedOut && !timeout.ok(), "exec 透传 timeout 结果");
        check(t.calls.get(0).length == 1 && "echo".equals(t.calls.get(0)[0]), "exec 仅接受 argv 数组");
    }

    static void fakeRunning(VirtualScreenController c, int id) {
        c.enabled = true; c.state = VirtualScreenController.State.RUNNING;
        c.displayId = id; c.width = 100; c.height = 100; c.dpi = 420;
        c.startedAt = System.currentTimeMillis();
    }

    static void controllerTests() throws Exception {
        FakeRunner runner = new FakeRunner();
        VirtualScreenController c = new VirtualScreenController(new PrivilegeBroker(runner));

        JSONObject st = parse(c.stateJson());
        check(!st.optBoolean("enabled") && "IDLE".equals(st.optString("state")) && st.optInt("maxActions") == 200,
                "VirtualScreenController 默认 enabled=false/IDLE/MAX_ACTIONS=200");
        check(st.has("privilege") && st.has("auditLog") && st.has("allowlist") && st.has("modeNote"),
                "stateJson 包含契约所需字段");

        check(!parse(c.start(100, 100, 420, false)).optBoolean("ok"), "未 enabled 拒绝 start");
        check(!parse(c.action("tap", 1, 1, 0, 0, "")).optBoolean("ok"), "未 enabled 拒绝 action");
        check(!parse(c.capture()).optBoolean("ok"), "未 enabled 拒绝 capture");

        fakeRunning(c, 0);
        JSONObject zero = parse(c.action("tap", 1, 1, 0, 0, ""));
        check(!zero.optBoolean("ok") && zero.optString("error").contains("主屏"), "displayId=0 的主屏被拒绝");
        fakeRunning(c, 5);

        check(!c.isPackageAllowed("com.android.settings") && !c.isPackageAllowed("com.example.mybank.app"),
                "敏感包黑名单：settings / bank 关键字被拦");
        JSONObject sens = parse(c.launch("com.android.settings"));
        check(!sens.optBoolean("ok") && sens.optString("error").contains("敏感包"), "launch 敏感包被拦截");
        check(!c.isPackageAllowed("com.example.other"), "空白名单默认只允许本应用包名");
        c.setAllowlist("com.example.ok, com.example.two");
        check(c.isPackageAllowed("com.example.ok") && c.isPackageAllowed("com.example.two") && !c.isPackageAllowed("com.example.other"),
                "白名单支持 CSV 并放行指定包");
        int before = runner.calls.size();
        JSONObject allow = parse(c.launch("com.example.ok"));
        check(allow.optBoolean("ok") && runner.calls.size() == before + 1 &&
                runner.calls.get(runner.calls.size()-1)[0].equals("am"), "白名单包走 am start --display 放行");

        c.setAllowlist("");
        c.enabled = true; c.state = VirtualScreenController.State.RUNNING; c.displayId = 5; c.actionsUsed = 0;
        for (int i = 0; i < VirtualScreenController.MAX_ACTIONS; i++) {
            JSONObject a = parse(c.action("tap", 1, 1, 0, 0, ""));
            if (!a.optBoolean("ok")) throw new AssertionError("第 " + i + " 步失败: " + a);
        }
        JSONObject over = parse(c.action("tap", 1, 1, 0, 0, ""));
        check(!over.optBoolean("ok") && over.optString("error").contains("上限") &&
                c.actionsUsed == VirtualScreenController.MAX_ACTIONS, "200 步预算用尽后拒绝");
        check(c.auditLog.size() == VirtualScreenController.MAX_AUDIT, "审计日志上限 100 条滚动裁剪");

        VirtualScreenController txt = new VirtualScreenController(new PrivilegeBroker(new FakeRunner()));
        fakeRunning(txt, 5); txt.actionsUsed = 0;
        int beforeText = txt.actionsUsed;
        JSONObject bad = parse(txt.action("text", 1, 1, 0, 0, "a; rm -rf /"));
        check(!bad.optBoolean("ok") && txt.actionsUsed == beforeText, "非法文本字符被拒绝且不占预算");
        check(!parse(txt.action("text", 1, 1, 0, 0, "hello world")).optBoolean("ok") == false, "安全文本允许");
        StringBuilder longText = new StringBuilder();
        for (int i = 0; i < 121; i++) longText.append('x');
        JSONObject big = parse(txt.action("text", 1, 1, 0, 0, longText.toString()));
        check(!big.optBoolean("ok"), "超过 120 字的文本被拒绝");

        FakeRunner emergencyRunner = new FakeRunner();
        VirtualScreenController e = new VirtualScreenController(new PrivilegeBroker(emergencyRunner));
        fakeRunning(e, 5); e.actionsUsed = 17;
        JSONObject stopped = parse(e.emergencyStop());
        check("IDLE".equals(stopped.optString("state")) && stopped.optInt("displayId") == -1,
                "emergencyStop 状态回 IDLE 并清 displayId");
        check(e.actionsUsed == 0 && e.state == VirtualScreenController.State.IDLE && e.displayId == -1 &&
                emergencyRunner.cancelCalls == 1,
                "emergencyStop 清空预算/释放状态");
        check(e.auditLog.get(e.auditLog.size()-1).contains("emergencyStop"), "emergencyStop 写入审计日志");
        check(!e.enabled || parse(e.stateJson()).optString("state").equals("IDLE"), "急停后 stateJson 一致");
    }

    public static void main(String[] args) throws Exception {
        probeTests();
        controllerTests();
        System.out.println("VirtualScreenTest ALL PASS");
    }
}
