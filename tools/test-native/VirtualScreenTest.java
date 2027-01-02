package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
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
            if ("adb".equals(first) && "get-state".equals(argv[argv.length-1])) return new PrivilegeBroker.ExecResult(0, adb?"device":"offline", "", false);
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
        check("none".equals(p.optString("active")) && !p.optBoolean("shizuku") && !p.optBoolean("adb") && all.calls.isEmpty(),
                "自动检测不请求 root，安装包与调试开关不表示已授权");
        b.setPreferred("root");
        check("root".equals(parse(b.probe()).optString("active")), "手动选择 root 后检查 UID");
        check("none".equals(parse(new PrivilegeBroker(new FakeRunner()).probe()).optString("active")),
                "三档都不可用时 active=none，不自动提权");

        PrivilegeBroker pref = new PrivilegeBroker(all);
        pref.adbConnect("127.0.0.1:5555");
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

    static String[] http(int port, String method, String path, String token, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
        c.setConnectTimeout(2000); c.setReadTimeout(3000); c.setRequestMethod(method);
        if (token != null) c.setRequestProperty("X-Moss-Token", token);
        if ("POST".equals(method)) {
            c.setDoOutput(true);
            c.getOutputStream().write((body == null ? "" : body).getBytes("UTF-8"));
            c.getOutputStream().flush();
        }
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in != null) { byte[] b = new byte[4096]; int n; while ((n = in.read(b)) >= 0) out.write(b, 0, n); in.close(); }
        c.disconnect();
        return new String[]{String.valueOf(code), out.toString("UTF-8")};
    }

    static void coreTests() throws Exception {
        String tok = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
        MossVirtualScreenCore.Handshake hs = MossVirtualScreenCore.parseHandshake(
                "MOSSTERM_VSCREEN_READY 43210 " + tok + " 12345");
        check(hs != null && hs.port == 43210 && tok.equals(hs.token) && hs.pid == 12345, "Core handshake 解析字段正确");
        check(MossVirtualScreenCore.parseHandshake("bad") == null &&
                MossVirtualScreenCore.parseHandshake("MOSSTERM_VSCREEN_READY xx " + tok + " 1") == null &&
                MossVirtualScreenCore.parseHandshake(null) == null, "Core handshake 拒绝非法行");

        MossVirtualScreenCore.CoreServer srv = MossVirtualScreenCore.bindForTest(7);
        try {
            String[] unauth = http(srv.port, "GET", "/status", null, null);
            check("401".equals(unauth[0]) && unauth[1].contains("unauthorized"), "Core 回环无 token 返回 401");
            String[] wrong = http(srv.port, "GET", "/status", "wrong", null);
            check("401".equals(wrong[0]), "Core 回环错误 token 返回 401");
            String[] ok = http(srv.port, "GET", "/status", srv.token, null);
            JSONObject st = parse(ok[1]);
            check("200".equals(ok[0]) && st.optBoolean("ok") && st.optBoolean("active") &&
                    st.optInt("displayId") == 7 && st.has("frameSeq"), "Core /status 返回 active/displayId/frameSeq");
            String[] resized = http(srv.port, "POST", "/resize", srv.token, "{\"width\":1280,\"height\":720,\"dpi\":320,\"orientation\":\"landscape\"}");
            JSONObject rst = parse(resized[1]);
            check("200".equals(resized[0]) && rst.optBoolean("ok") && rst.optInt("width") == 1280 &&
                    rst.optInt("height") == 720 && "landscape".equals(rst.optString("orientation")),
                    "Core /resize 支持运行中原地切换横竖屏尺寸");
            VirtualScreenController rc = new VirtualScreenController(new PrivilegeBroker(new FakeRunner()));
            fakeRunning(rc, 5);
            JSONObject rot = parse(rc.rotate(1280, 720));
            check(rot.optInt("width") == 1280 && rot.optInt("height") == 720 &&
                    "landscape".equals(rot.optString("orientation")) &&
                    rc.auditLog.get(rc.auditLog.size() - 1).contains("rotate 1280x720"),
                    "VirtualScreenController.rotate 更新尺寸方向并记录审计日志");
            String[] close = http(srv.port, "POST", "/close", srv.token, "{}");
            check("200".equals(close[0]) && parse(close[1]).optBoolean("ok"), "Core /close 返回 ok");
            Thread.sleep(200);
            check(!srv.running, "Core /close 后 loopback 服务器停止");
        } finally { srv.close(); }
    }

    static void privilegeUpgradeTests() throws Exception {
        FakeRunner r = new FakeRunner();
        PrivilegeBroker b = new PrivilegeBroker(r);
        check(!parse(b.adbPair("8.8.8.8:5555", "123456")).optBoolean("ok") &&
                r.calls.isEmpty(), "adbPair 拒绝公网 IP 且不执行命令");
        check(!parse(b.adbPair("127.0.0.1:5555", "12345")).optBoolean("ok") &&
                !parse(b.adbPair("127.0.0.1:5555", "abcdef")).optBoolean("ok"), "adbPair 拒绝非法 6 位配对码");
        JSONObject pair = parse(b.adbPair("127.0.0.1:5555", "123456"));
        check(pair.optBoolean("ok") && r.calls.get(r.calls.size()-1)[0].equals("adb") &&
                r.calls.get(r.calls.size()-1)[1].equals("pair"), "adbPair 允许 127.0.0.1 并走 adb pair");
        check(!parse(b.adbConnect("192.168.1.2:5555")).optBoolean("ok"), "adbConnect 拒绝公网 IP");
        r.adb=true;
        JSONObject conn = parse(b.adbConnect("127.0.0.1:5555"));
        check(conn.optBoolean("ok") && "127.0.0.1:5555".equals(conn.optString("adbTarget")) &&
                b.isAdbAvailable() && "127.0.0.1:5555".equals(b.getAdbTarget()) &&
                parse(b.probeJson()).optString("adbTarget").equals("127.0.0.1:5555"), "adbConnect 成功记录 adbTarget 并更新 adb");

        FakeRunner root = new FakeRunner(); root.root = true;
        PrivilegeBroker br = new PrivilegeBroker(root); br.setPreferred("root"); br.probe();
        String[] cr = br.launchCoreCommand("/data/app/x/base.apk", "com.example.app");
        check(cr != null && cr.length == 3 && "su".equals(cr[0]) && "-c".equals(cr[1]) &&
                cr[2].contains("app_process") && cr[2].contains("MossVirtualScreenCore") &&
                cr[2].contains("--launch") && cr[2].contains("--package 'com.example.app'"), "launchCoreCommand root 生成 su -c");
        FakeRunner sz = new FakeRunner(); sz.shizuku = true;
        PrivilegeBroker bs = new PrivilegeBroker(sz); bs.probe();
        String[] cs = bs.launchCoreCommand("/data/app/x/base.apk", "com.example.app");
        check(cs == null, "未授权的 Shizuku 不启动外部命令");
        PrivilegeBroker bad = new PrivilegeBroker(new FakeRunner());
        check(bad.launchCoreCommand("/data/app/x/base.apk", "com.example.app") == null, "active=none 的 launchCoreCommand 返回 null");
        FakeRunner ad = new FakeRunner(); ad.adb = true;
        PrivilegeBroker ba = new PrivilegeBroker(ad); ba.setPreferred("adb"); ba.probe(); ba.adbConnect("127.0.0.1:5555"); ba.probe();
        String[] ca = ba.launchCoreCommand("/data/app/x/base.apk", "com.example.app");
        check(ca != null && "adb".equals(ca[0]) && "-s".equals(ca[1]) && "127.0.0.1:5555".equals(ca[2]) &&
                "shell".equals(ca[3]) && ca[4].contains("MossVirtualScreenCore"), "launchCoreCommand adb 带 -s target shell");
        String[] quoted = br.launchCoreCommand("/data/app/it's.apk", "com.evil; rm -rf /");
        check(quoted != null && quoted[2].contains("'com.evil; rm -rf /'") &&
                quoted[2].contains("/data/app/it'\\''s.apk"), "launchCoreCommand 参数单引号转义");
    }

    static void controllerUpgradeTests() throws Exception {
        VirtualScreenController c = new VirtualScreenController(new PrivilegeBroker(new FakeRunner()));
        JSONObject st = parse(c.stateJson());
        check("local".equals(st.optString("coreMode")) && "local".equals(st.optString("inputBackend")) &&
                "portrait".equals(st.optString("orientation")) && st.optLong("frameSeq") == 0,
                "VirtualScreenController 默认 orientation/coreMode 字段");
        JSONArray apps = new JSONArray(c.listLaunchableApps());
        check(apps.length() == 1 && "com.codexmobile.terminalapp".equals(apps.optJSONObject(0).optString("pkg")) &&
                apps.optJSONObject(0).has("label"), "listLaunchableApps 无 context 返回本包默认数组");
        c.coreMode = "core"; c.orientation = "landscape"; c.frameSeq = 8;
        JSONObject changed = parse(c.stateJson());
        check("core".equals(changed.optString("coreMode")) && "landscape".equals(changed.optString("orientation")) &&
                changed.optLong("frameSeq") == 8, "stateJson 追加 coreMode/orientation/frameSeq");
        check(!MossVirtualScreenCore.CoreServer.isCommandOutputFailure(
                "Warning: Activity not started, its current task has been brought to the front"),
                "副屏应用已在前台的 am Warning 不误判为启动失败");
        check(!MossVirtualScreenCore.CoreServer.isCommandOutputFailure(
                "Warning: Activity not started, intent has been delivered to currently running top-most instance."),
                "副屏应用复用顶层实例的 am Warning 不误判为启动失败");
        check(MossVirtualScreenCore.CoreServer.isCommandOutputFailure("Error: Activity class does not exist."),
                "am Error 仍判定为启动失败");
        check(VirtualScreenController.isFatalCaptureError("Shizuku 已断开") &&
                VirtualScreenController.isFatalCaptureError("虚拟屏已结束") &&
                !VirtualScreenController.isFatalCaptureError("no frame"),
                "区分致命掉权断线与普通无帧状态");
    }

    static void strideTests() {
        java.nio.ByteBuffer plane = java.nio.ByteBuffer.wrap(new byte[]{
                99, 1,2,3,4, 55,55,55,55, 5,6,7,8
        });
        plane.position(1);
        java.nio.ByteBuffer pixels = VirtualScreenController.packedRgba(plane, 1, 2, 4, 8);
        check(pixels.remaining() == 8 && pixels.get(0) == 1 && pixels.get(4) == 5 &&
                pixels.get(7) == 8 && plane.position() == 1, "副屏按行移除填充，末行无需尾部填充");
        java.nio.ByteBuffer flat = VirtualScreenController.packedRgba(plane, 1, 3, 4, 4);
        check(flat.array() == plane.array() && flat.get(0) == 1, "连续像素共享输入缓冲区且保留起点");
        try {
            VirtualScreenController.packedRgba(plane, 1, 3, 4, 8);
            throw new AssertionError("truncated plane accepted");
        } catch (IllegalArgumentException expected) { check(true, "不显示截断的图像"); }
    }

    public static void main(String[] args) throws Exception {
        strideTests();
        probeTests();
        controllerTests();
        coreTests();
        privilegeUpgradeTests();
        controllerUpgradeTests();
        System.out.println("VirtualScreenTest ALL PASS");
    }
}
