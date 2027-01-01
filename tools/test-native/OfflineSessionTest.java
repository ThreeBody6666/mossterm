package com.codexmobile.terminalapp;

import android.content.SharedPreferences;
import com.codexmobile.terminalapp.CodexShellXX.AcpSession;
import java.io.File;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CountDownLatch;
import org.json.JSONArray;
import org.json.JSONObject;

/** Run the app's Java transport against local ARM64 binaries. No Activity, device or account. */
public final class OfflineSessionTest {
    private static final File work = new File(System.getProperty("user.dir"));
    private static final SharedPreferences prefs = (SharedPreferences) Proxy.newProxyInstance(
        OfflineSessionTest.class.getClassLoader(), new Class<?>[]{SharedPreferences.class}, (obj, method, args) -> args[1]);

    public static final class Runtime {
        public Object o;
        public int references;
        String exitScript;
        public boolean e() { return true; }
        public void a() { references++; }
        public void i() { references--; }
        public Process m(Map<String,String> env, String dir, List<String> argv) throws Exception {
            if (exitScript != null) return new ProcessBuilder("/bin/bash", "-c", exitScript).start();
            boolean anti = argv.get(2).endsWith("exec /root/.codex-mobile/bin/antigravity acp --stdio --disable-telemetry");
            if (!(anti || argv.get(2).contains("exec /root/.codex-mobile/bin/codex-acp ")) || !dir.equals("/root")) throw new AssertionError("启动参数");
            if (anti) argv.set(2, argv.get(2) + " --cloud_code_endpoint=http://127.0.0.1:0");
            else argv.set(2, argv.get(2).replace("--sandbox=workspace-write", "--sandbox=read-only"));
            ProcessBuilder builder = guestShell(argv);
            if (env.containsKey("CM_SESSION_KEY")) builder.environment().put("CM_SESSION_KEY",env.get("CM_SESSION_KEY"));
            if (env.containsValue("fixture-value") || argv.toString().contains("fixture-value")) throw new AssertionError("Key 泄露到进程启动参数");
            return builder.start();
        }
    }
    static ProcessBuilder guestShell(List<String> argv) {
        // Emulate the bundled login profile replacing PATH. An absolute ACP path must
        // still be able to resolve its child "codex" through the app's own shell setup.
        argv.set(1, "-c");
        argv.set(2, argv.get(2).replace("/root/.codex-mobile/bin/", "\"$AGY_HOME/bin\"/")
                .replace("/root/.codex-mobile/bin:", "$AGY_HOME/bin:"));
        ProcessBuilder builder = new ProcessBuilder(argv).directory(work.getParentFile());
        builder.environment().put("PATH", "/usr/bin:/bin");
        return builder;
    }
    static class Session extends AcpSession {
        final LinkedBlockingQueue<String[]> events = new LinkedBlockingQueue<>();
        final StringBuilder answer = new StringBuilder();
        Session(Runtime rt) throws Exception {
            super(prefs, "offline", rt, rt, Runtime.class.getMethod("m",Map.class,String.class,List.class));
            cwd = work.getCanonicalPath();
        }
        @Override void event(String kind,String data) { events.add(new String[]{kind,data}); }
        JSONObject until(String goal) throws Exception {
            long deadline=System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
            while (System.nanoTime()<deadline) {
                String[] ev = events.poll(1,TimeUnit.SECONDS);
                if (ev == null) continue;
                if (ev[0].endsWith("error") || ev[0].equals("acp_auth")) throw new AssertionError(ev[0]+" "+ev[1]);
                if (ev[0].equals("acp_update")) {
                    JSONObject u = new JSONObject(ev[1]).optJSONObject("update");
                    if ("agent_message_chunk".equals(u.optString("sessionUpdate")))
                        answer.append(u.optJSONObject("content").optString("text"));
                }
                if (ev[0].equals(goal)) return new JSONObject(ev[1]);
            }
            throw new AssertionError("等待事件超时 " + goal);
        }
        String change(String name, JSONObject config) throws Exception {
            JSONObject option = option(name,config);
            JSONArray choices=option.optJSONArray("options");
            for (int i=0; i<choices.length(); i++) {
                String value=choices.optJSONObject(i).optString("value");
                if (value.equals(option.optString("currentValue"))) continue;
                if (!"sent".equals(setConfig(name,value))) throw new AssertionError(name);
                JSONObject result=until("acp_config");
                check(value.equals(option(name,result).optString("currentValue")),"切换 " + name);
                return value;
            }
            throw new AssertionError("无其他可选配置 " + name);
        }
        void chat(String question) throws Exception {
            answer.setLength(0); prompt(question);
            JSONObject result=until("acp_done");
            check("end_turn".equals(result.optString("stopReason")) && "收到".equals(answer.toString()),"分块回复完整且收到 end_turn");
        }
    }
    static class Channel extends MobileChannel {
        Channel() {this("responses");}
        Channel(String protocol) {
            super("local","本地模拟服务","https://example.invalid/v1","fixture-model-only","fixture-value",protocol);
        }
        @Override java.net.HttpURLConnection open(String suffix) throws Exception {
            return (java.net.HttpURLConnection)new java.net.URL("http://127.0.0.1:"+System.getenv("FIXTURE_PORT")+"/channel/"+suffix).openConnection();
        }
    }
    static JSONObject probe(String protocol, String action, String scenario) throws Exception {
        Channel probe = new Channel(protocol) {
            @Override java.net.HttpURLConnection open(String suffix) throws Exception {
                return (java.net.HttpURLConnection)new java.net.URL("http://127.0.0.1:"+System.getenv("FIXTURE_PORT")
                        +"/probe/"+scenario+"/"+suffix).openConnection();
            }
        };
        try {
            JSONObject result=probe.probe(action);
            if (result.toString().contains("fixture-value") || result.optLong("elapsedMs",-1)<0)
                throw new AssertionError("检测返回了密钥或缺少耗时");
            return result;
        } finally { probe.close(); }
    }
    static void probeTests() throws Exception {
        JSONObject catalog=probe("responses","models","ok");
        JSONArray models=catalog.getJSONArray("models");
        check(catalog.getBoolean("ok") && "catalog".equals(catalog.getString("scope")) && models.length()==300 &&
                catalog.getBoolean("found") && catalog.getBoolean("truncated") && "lab/model".equals(models.getString(0)) &&
                "test-0".equals(models.getString(1)), "模型目录去重、过滤非法 ID 和密钥回显，截断后仍识别当前模型");
        check(probe("chat","models","redirect").optString("error").contains("重定向"),"目录请求不跟随重定向");
        check(!probe("responses","models","invalid").getBoolean("ok"),"错误对象不能作为有效模型目录");
        for (String protocol : new String[]{"responses","chat"}) {
            JSONObject tested=probe(protocol,"test","ok");
            check(tested.getBoolean("ok") && "model".equals(tested.getString("scope")) && !tested.has("models"),
                    protocol+" 使用固定测试消息验证指定模型的流式回复");
            check(probe(protocol,"test","denied").optString("error").contains("未授权"),protocol+" 测试显示鉴权失败");
            check(!probe(protocol,"test","plain").getBoolean("ok"),protocol+" 测试拒绝非流式响应");
            check(!probe(protocol,"test","truncated").getBoolean("ok"),protocol+" 测试识别未完成的流");
        }
        check(!probe("responses","test","failed").getBoolean("ok"),"Responses 服务端失败事件不会被误报为连接成功");
    }
    static Channel directChannel(String protocol) {
        return new Channel(protocol) {
            @Override java.net.HttpURLConnection open(String suffix) throws Exception {
                return (java.net.HttpURLConnection)new java.net.URL("http://127.0.0.1:"+System.getenv("FIXTURE_PORT")
                        +"/direct/"+suffix).openConnection();
            }
        };
    }
    static void directRace() throws Exception {
        // Keep both requests alive deliberately. A ignores cancellation long enough to
        // flush a buffered delta and throw after B holds the same session's send lock.
        CountDownLatch aReady=new CountDownLatch(1), bReady=new CountDownLatch(1);
        CountDownLatch releaseA=new CountDownLatch(1), releaseB=new CountDownLatch(1);
        CountDownLatch settled=new CountDownLatch(1);
        Runtime rt=new Runtime();
        Session s=new Session(rt) {
            @Override void finishDirect(DirectChat.Call call,String failure) {
                boolean stale=directCall!=call;
                super.finishDirect(call,failure);
                if (stale) settled.countDown();
            }
        };
        try {
            s.channel=new Channel("responses") {
                @Override void streamText(String text,JSONArray turns,DirectChat.Call call,DirectChat.Sink sink) throws Exception {
                    if ("A".equals(text)) {
                        sink.append("A");
                        aReady.countDown();
                        if (!releaseA.await(5,TimeUnit.SECONDS)) throw new AssertionError("A wait");
                        sink.append("迟到的分块");
                        throw new ChatProtocol.Problem("迟到的失败");
                    }
                    bReady.countDown();
                    if (!releaseB.await(5,TimeUnit.SECONDS)) throw new AssertionError("B wait");
                    sink.append("B");
                }
            };
            s.engine="direct";
            s.start();s.until("acp_ready");
            String h=new JSONObject().put("channel",s.channel.id).put("model",s.channel.model)
                    .put("session",s.sessionId).put("local","race").put("turns",new JSONArray()).toString();
            s.directPrompt(s.connectionId,"race","a","A",h);
            if (!aReady.await(5,TimeUnit.SECONDS)) throw new AssertionError("A start");
            s.until("acp_update");
            DirectChat.Call old=s.directCall;
            s.cancel();s.until("acp_done");s.answer.setLength(0);
            s.directPrompt(s.connectionId,"race","b","B",h);
            if (!bReady.await(5,TimeUnit.SECONDS)) throw new AssertionError("B start");
            DirectChat.Call active=s.directCall;
            java.util.concurrent.ScheduledFuture<?> timeout=s.directTimeout;
            releaseA.countDown();
            if (!settled.await(5,TimeUnit.SECONDS)) throw new AssertionError("A completion");
            synchronized(s.lock) {
                s.finishDirect(old,"");
                check(active!=null && active!=old && active==s.directCall && timeout==s.directTimeout &&
                      !timeout.isCancelled() && s.busy && "b".equals(s.turnId) && s.reply.length()==0 &&
                      s.events.isEmpty() && s.lastError.isEmpty(),"A 取消后迟到的分块、异常、完成和 finally 不能释放 B 的锁或取消其超时");
            }
            releaseB.countDown();
            check("b".equals(s.until("acp_done").getString("mobileTurn")) && "B".contentEquals(s.answer) &&
                  timeout.isCancelled() && !s.busy && s.events.isEmpty() && rt.references==0,
                  "B 独立完成，只收到自己的回答并释放超时任务");
        } finally {releaseA.countDown();releaseB.countDown();s.stop();}
    }
    static void directTests() throws Exception {
        directRace();
        check(CodexShellXX.validEngine("direct","local",false) && !CodexShellXX.validEngine("direct","",false)
                && !CodexShellXX.validEngine("direct","local",true),"纯聊天只允许已选模型商的独立会话");
        for (String protocol : new String[]{"responses","chat"}) {
            Runtime rt = new Runtime();
            Session s = new Session(rt);
            try {
                s.channel = directChannel(protocol);
                s.engine = "direct";
                s.start();
                JSONObject ready = s.until("acp_ready");
                check("direct".equals(ready.getString("engine")) && s.ready && s.sessionId.startsWith("direct-")
                        && s.proc==null && rt.references==0 && s.channel.model.equals(
                        new JSONObject(CodexShellXX.sessionState(s,false)).getString("channelModel")),
                        protocol+" 纯聊天无需 Ubuntu、ACP 子进程或运行时服务");
                String connection=s.connectionId;
                JSONObject envelope=new JSONObject().put("channel",s.channel.id).put("model",s.channel.model)
                        .put("session",s.sessionId).put("local","chat").put("turns",new JSONArray());
                String empty=envelope.toString();
                check("-1".equals(s.promptFor(connection,"chat","t0","ignore")) &&
                        "-1".equals(s.promptImagesFor(connection,"chat","t0","ignore","[]")) &&
                        "-1".equals(s.directPrompt("old","chat","t0","ignore",empty)) && !s.busy,
                        protocol+" 拒绝旧连接、ACP 提交和附图");
                s.directPrompt(connection,"chat","t1","你好",empty);
                check("t1".equals(s.until("acp_done").optString("mobileTurn")) && "收到".contentEquals(s.answer)
                        && "收到".equals(new JSONObject(s.replyFor(connection,"chat","t1")).getString("text")),
                        protocol+" 只展示回答正文，按回合找回分块回复");
                check("-1".equals(s.directPrompt(connection,"chat","t1","ignore",empty)) &&
                        "-1".equals(s.directPrompt(connection,"other","t2","ignore",empty)),protocol+" 拦截重复提交或跨对话请求");
                s.answer.setLength(0);
                String context=envelope.put("turns",new JSONArray().put(new JSONObject().put("q","你好").put("a","收到"))).toString();
                s.directPrompt(connection,"chat","t2","继续",context);
                check("end_turn".equals(s.until("acp_done").optString("stopReason")) && "收到".contentEquals(s.answer),
                        protocol+" 第二轮携带上轮完整问答");
                for (String scenario : new String[]{"模型不符","额外字段","拒绝","断流"}) {
                    String history="模型不符".equals(scenario)?empty.replace("fixture-model-only","wrong"):
                            "额外字段".equals(scenario)?context.replace("\"q\":","\"tool\":true,\"q\":"):empty;
                    String turn="e"+s.nextId.get();
                    s.directPrompt(connection,"chat",turn,scenario,history);
                    String[] ev;
                    do { ev=s.events.poll(4,TimeUnit.SECONDS); } while(ev!=null && "acp_update".equals(ev[0]));
                    JSONObject saved=new JSONObject(s.replyFor(connection,"chat",turn));
                    check(ev!=null && "acp_error".equals(ev[0]) && !ev[1].contains("fixture-value") &&
                            "failed".equals(saved.optString("stopReason")) && ev[1].equals(saved.optString("error")) &&
                            !s.busy && s.ready && rt.references==0, protocol+" 纯聊天处理"+scenario+"且错误可恢复");
                }
                s.directPrompt(connection,"chat","t3","暂停",empty);
                s.until("acp_update");
                check("sent".equals(s.cancel()) && "cancelled".equals(s.until("acp_done").optString("stopReason"))
                        && !s.busy && s.ready,protocol+" 停止立即生效并保留会话");
                s.answer.setLength(0);
                s.directPrompt(connection,"chat","t4","新一轮",empty);
                s.until("acp_done");
                Thread.sleep(450);
                check(s.events.isEmpty() && "收到".contentEquals(s.answer) && !s.busy && s.ready && rt.references==0,
                        protocol+" 已取消请求的迟到数据不干扰新一轮");
            } finally {s.stop();}
        }
    }

    static JSONObject option(String name, JSONObject result) throws Exception {
        JSONArray all=result.optJSONArray("configOptions");
        for (int i=0; i<all.length(); i++) if (name.equals(all.optJSONObject(i).optString("id"))) return all.optJSONObject(i);
        throw new AssertionError(name);
    }
    static void check(boolean ok, String msg) {
        if (!ok) throw new AssertionError(msg);
        System.out.println("PASS  " + msg);
    }
    static void checkEngines(Runtime rt) throws Exception {
        check(CodexShellXX.validEngine("codex","custom",true) && CodexShellXX.validEngine("antigravity","",false)
                && !CodexShellXX.validEngine("unknown","",false) && !CodexShellXX.validEngine("antigravity","custom",false)
                && !CodexShellXX.validEngine("antigravity","",true),"只允许合法的引擎、渠道与只读权限组合");
        Session s = new Session(rt);
        try {
            check(s.commandLine().startsWith("exec /root/.codex-mobile/bin/codex-acp "),"默认对话固定使用 Codex 可执行文件");
            JSONObject oldModel=new JSONObject().put("modelId","old/id").put("name","旧模型");
            JSONArray old=s.readOptions(new JSONObject().put("models",new JSONObject().put("currentModelId","old/id")
                    .put("availableModels",new JSONArray().put(oldModel))));
            s.readyInfo=new JSONObject().put("configOptions",old).toString();
            check(s.legacyModel && s.configChoice("model","old/id")!=null && s.configChoice("model","absent")==null,
                    "兼容旧版模型目录，只接受已公布的模型 ID");
            JSONArray group=new JSONArray().put(new JSONObject().put("options",new JSONArray().put(new JSONObject().put("value","v"))));
            JSONArray opts=new JSONArray();
            for(String category:new String[]{"model","thought_level","mode","unrelated"}) {
                opts.put(new JSONObject().put("id","dynamic-"+category).put("category",category).put("options",group));
            }
            s.readyInfo=new JSONObject().put("configOptions",s.readOptions(new JSONObject().put("configOptions",opts))).toString();
            check(!s.legacyModel && s.configChoice("dynamic-model","v")!=null && s.configChoice("dynamic-thought_level","v")!=null
                    && s.configChoice("dynamic-mode","v")!=null,
                    "按类别识别已公布的分组模型、推理强度和运行模式");
            check(s.configChoice("dynamic-unrelated","v")==null && s.configChoice("dynamic-mode","other")==null
                    && s.configChoice("dynamic-model","other")==null && s.configChoice("dynamic-thought_level","other")==null,
                    "拒绝无关会话设置和引擎未公布的模式、模型与强度值");
        } finally { s.stop(); }
        if (!"1".equals(System.getenv("TEST_ANTIGRAVITY"))) {
            System.out.println("SKIP  未提供 antigravity 可执行文件");return;
        }
        for(String sid:new String[]{"","00000000-0000-0000-0000-000000000000"}) {
            Session anti=new Session(rt);
            anti.engine="antigravity";anti.resumeId=sid;
            String scenario=sid.isEmpty()?"新建":"恢复";
            try {
                anti.start();
                String[] ev;
                do {ev=anti.events.poll(25,TimeUnit.SECONDS);} while(ev!=null && ev[0].equals("acp_status"));
                if(ev==null || !ev[0].equals("acp_auth"))throw new AssertionError("反重力 " + scenario + " 未返回登录提示 " + (ev==null?"超时":ev[0]+" "+ev[1]));
                check(ev[1].contains("Antigravity") && ev[1].contains("Google") && !ev[1].contains("Codex") && anti.authDetail.toLowerCase().contains("authentication required"),
                      "真实 ARM64 反重力"+scenario+"会话返回独立 Google 登录提示");
                check("antigravity".equals(new JSONObject(CodexShellXX.sessionState(anti,true)).getString("engine")) && anti.closed
                        && !anti.ready && "logged_out".equals(anti.auth) && anti.sessionId.isEmpty() && rt.references==0,
                        "未登录时不建立"+scenario+"会话，不改用 Codex，释放运行时");
            } finally {anti.stop();}
        }
    }
    static void checkDirectory(File dir, boolean allowed, String label) throws Exception {
        List<String> argv = CodexShellXX.shellArgs("pwd -P",dir.getAbsolutePath());
        argv.set(1,"-c");
        Process proc = new ProcessBuilder(argv).directory(work.getParentFile()).start();
        int code = proc.waitFor();
        byte[] output = new byte[4096];
        int bytes = proc.getInputStream().read(output);
        check(allowed ? code == 0 && bytes > 0 && new String(output,0,bytes,StandardCharsets.UTF_8).trim().equals(dir.getAbsolutePath())
                      : code == 72 && bytes == -1, label);
    }
    static void checkStartupExit(String script, String kind, String expected) throws Exception {
        Runtime rt = new Runtime();
        rt.exitScript = script;
        Session session = new Session(rt);
        try {
            session.start();
            String[] event;
            do { event = session.events.poll(5, TimeUnit.SECONDS); }
            while (event != null && "acp_status".equals(event[0]));
            if (event == null) throw new AssertionError("启动进程已退出，仍在等待响应");
            String snapshot = CodexShellXX.sessionState(session, true);
            check(kind.equals(event[0]) && event[1].contains(expected) && !event[1].contains("private-data")
                    && !snapshot.contains("private-data") && session.closed && !session.starting
                    && session.pending.isEmpty() && rt.references == 0 && session.events.isEmpty(),
                    "启动退出后只报告一次，释放运行时并保留脱敏原因 " + expected);
            if ("acp_error".equals(kind)) {
                check(event[1].equals(new JSONObject(snapshot).optString("startupDiagnostic")),
                        "诊断摘要与连接提示一致");
            }
        } finally { session.stop(); }
    }
    /** Browser test transport. Only test-owned stdin/stdout are used, with no listening socket or terminal. */
    static String testChannelList() throws Exception {
        JSONArray list = new JSONArray();
        JSONObject descriptor = new Channel("responses").descriptor();
        descriptor.put("unlocked", CodexShellXX.channelKeys.containsKey("local"));
        list.put(descriptor);
        return list.toString();
    }

    static void browser(boolean cold) throws Exception {
        Runtime rt = new Runtime();
        Session s = new Session(rt);
        if (!CodexShellXX.channelKeys.isEmpty()) throw new AssertionError("新进程不应持有渠道密钥");
        if (!cold) {
            CodexShellXX.channelKeys.put("local", "fixture-value");
            s.beginStart();  // The test releases boot after the first click to exercise startup queuing.
        }
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        try {
            String line;
            while ((line = in.readLine()) != null) {
                JSONObject call = new JSONObject(line);
                String method = call.getString("method");
                Object result;
                switch (method) {
                    case "acpStart":
                        if (s.ready) s.event("acp_ready", s.readyInfo);
                        result = s.ready ? "ready" : "starting"; break;
                    case "acpState": result = CodexShellXX.sessionState(cold && !s.isDirect() ? null : s, true); break;
                    case "channelList": result = testChannelList(); break;
                    case "unlockChannel":
                        if (!cold || !"local".equals(call.getString("channelId")) || !CodexShellXX.channelKeys.isEmpty())
                            throw new AssertionError("意外的解锁操作");
                        CodexShellXX.replaceKey("local","fixture-value");
                        result = "started"; break;
                    case "openChannel": {
                        String cwd = call.getString("cwd"), sid = call.optString("sessionId", "");
                        String channelId = call.getString("channelId"), model = call.getString("model");
                        boolean restricted = call.optBoolean("restricted", false);
                        String engine = call.getString("engine");
                        if (!"local".equals(channelId) || !"direct".equals(engine) || restricted ||
                                !"fixture-model-only".equals(model) || cwd.isEmpty())
                            throw new AssertionError("纯聊天 openChannel 参数");
                        if (!CodexShellXX.channelKeys.containsKey(channelId)) { result = "locked"; break; }
                        s.stop();
                        s = new Session(rt);
                        s.cwd = cwd;
                        s.engine = engine;
                        s.channel = directChannel("responses");
                        s.resumeId = sid;
                        s.start();
                        if (!s.ready || s.proc != null || rt.references != 0)
                            throw new AssertionError("纯聊天会话不应启动进程或申请运行时");
                        result = "ready";
                        break;
                    }
                    case "directPrompt": result = s.directPrompt(call.getString("connection"), call.getString("local"),
                            call.getString("turn"), call.getString("text"), call.getString("history")); break;
                    case "acpPromptFor": result = s.promptFor(call.getString("connection"),call.getString("local"),call.getString("turn"),call.getString("text")); break;
                    case "acpPromptImages": result = s.promptImagesFor(call.getString("connection"),call.getString("local"),call.getString("turn"),call.getString("text"),call.getString("paths")); break;
                    case "acpReply": result = s.replyFor(call.getString("connection"),call.getString("local"),call.getString("turn")); break;
                    case "acpConfigure":
                        if (!s.connectionId.equals(call.getString("connection"))) throw new AssertionError("设置模型的连接不匹配");
                        result = s.setConfig(call.getString("name"),call.getString("value")); break;
                    case "acpCancel": result = s.cancel(); break;
                    case "boot": s.spawnBoot(); result = true; break;
                    case "poll":
                        JSONArray batch = new JSONArray();
                        String[] event;
                        while ((event = s.events.poll()) != null) batch.put(new JSONArray().put(event[0]).put(event[1]).put(s.connectionId));
                        result = batch; break;
                    default: throw new AssertionError("测试未授权的桥调用 " + method);
                }
                System.out.println(new JSONObject().put("value", result));
            }
        } finally { s.stop(); }
        if (rt.references != 0) throw new AssertionError("runtime references not released");
    }
    public static void main(String[] args) throws Exception {
        // This is an isolated fixture HOME created and destroyed by test-offline.py.
        CodexShellXX.sFilesDir = System.getenv("HOME");
        if (args.length == 1 && "--browser".equals(args[0])) { browser(false); return; }
        if (args.length == 1 && "--browser-cold".equals(args[0])) { browser(true); return; }
        probeTests();
        directTests();
        Process login = guestShell(CodexShellXX.shellArgs("codex login status", "/root")).redirectErrorStream(true).start();
        try (BufferedReader output = new BufferedReader(new InputStreamReader(login.getInputStream(), StandardCharsets.UTF_8))) {
            check(login.waitFor(10, TimeUnit.SECONDS) && output.lines().anyMatch(line -> line.contains("Not logged in")),
                    "登录脚本覆盖 PATH 后，根目录终端仍能运行随包 Codex 检查登录状态");
        } finally { login.destroy(); }
        checkStartupExit("read -r line\nexec 1>&-\nsleep 0.04\necho 'private-data codex: executable file not found in $PATH' >&2\nexit 1",
                "acp_error", "找不到 Codex 命令");
        checkStartupExit("echo 'private-data CANNOT LINK EXECUTABLE libproot.so: library libtalloc.so not found' >&2\nexit 127",
                "acp_error", "libtalloc.so");
        checkStartupExit("read -r line\necho '{\"id\":1,\"result\":{\"protocolVersion\":1}}'\nread -r line\necho 'private-data' >&2\nexit 7",
                "acp_error", "新建会话时连接中断（退出码 7）");
        checkStartupExit("read -r line\necho '{\"id\":1,\"error\":{\"code\":401,\"message\":\"login required\"}}'",
                "acp_auth", "未登录");
        File other = new File(work,"目录 ' 中文 $ 字符");
        Files.createDirectory(other.toPath());
        checkDirectory(other,true,"新建对话和终端可以切到含有中文、空格和引号的目录");
        Files.delete(other.toPath());
        checkDirectory(other,false,"目录被删除时不执行命令");
        Files.createSymbolicLink(other.toPath(), work.toPath());
        checkDirectory(other,false,"目录变为符号链接时不执行命令");
        Files.delete(other.toPath());
        Runtime rt=new Runtime();
        checkEngines(rt);
        Session first=new Session(rt);
        String model,effort,sid;
        try {
            first.start(); JSONObject info=first.until("acp_ready"); sid=first.sessionId;
            check(first.ready && !sid.isEmpty() && rt.references==1,"Java 完成 ACP 握手并建立会话");
            model=first.change("model",info);
            effort=first.change("reasoning_effort",new JSONObject(first.readyInfo));
            first.chat("第一轮测试");
            check(info.getJSONObject("agentCapabilities").getJSONObject("promptCapabilities").optBoolean("image"), "真实 ACP 握手声明图片能力");
            check("-1".equals(first.promptImagesFor(first.connectionId,"local-image","invalid-img","不要发送错误图片","[\"/root/missing.png\"]"))
                    && !first.hasTurn(),"图片无效时，图文请求整体拒绝且会话保持空闲");
            first.answer.setLength(0);
            String sent=first.promptImagesFor(first.connectionId,"local-image","valid-img","图片链路测试","[\"/root/sample.png\"]");
            check(!"-1".equals(sent) && "end_turn".equals(first.until("acp_done").optString("stopReason")) && "收到".equals(first.answer.toString()),
                  "Java 传输图文给真实 ACP 引擎并完成回复");
        } finally { first.stop(); }
        check(rt.references==0,"首次会话关闭并释放运行时");
        Session second=new Session(rt);
        try {
            second.resumeId=sid;
            second.start(); JSONObject info=second.until("acp_ready");
            check(sid.equals(second.sessionId) && model.equals(option("model",info).optString("currentValue")) &&
                effort.equals(option("reasoning_effort",info).optString("currentValue")),"跨进程续聊保留模型和推理强度");
            second.chat("第二轮测试");
            second.prompt("延迟测试");
            long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(15);
            while (!new File(work,"delayed").isFile() && System.nanoTime()<end) Thread.sleep(20);
            check(new File(work,"delayed").isFile() && "sent".equals(second.cancel()),"模型收到请求后发出 session/cancel");
            check("cancelled".equals(second.until("acp_done").optString("stopReason")) && second.ready,"引擎确认取消，会话继续可用");
            second.chat("停止之后测试");
        } finally { second.stop(); }
        check(rt.references==0,"最终运行时引用归零");
        Channel profile=new Channel();
        check(profile.listModels().getBoolean("found") && !profile.descriptor().toString().contains("fixture-value"),
            "独立渠道能手动获取模型列表，界面只拿到公开字段");
        Session routed=new Session(rt);routed.channel=profile;routed.restricted=true;
        try {
            routed.start();JSONObject info=routed.until("acp_ready");
            check(routed.commandLine().contains("--sandbox=read-only --mcp-approval-policy=deny") &&
                new JSONObject(CodexShellXX.sessionState(routed,true)).optBoolean("restricted"),"自定义渠道可以使用只读 ACP 权限并拒绝 MCP 额外授权");
            check("fixture-model-only".equals(info.getJSONObject("mobileChannel").optString("model")) &&
                "local".equals(new JSONObject(CodexShellXX.sessionState(routed,true)).optString("channel")),
                "自定义会话绑定原渠道并回报实际模型");
            routed.chat("独立渠道模拟请求");
            routed.prompt("模拟授权过期");
            String[] failure;
            do { failure=routed.events.poll(15,TimeUnit.SECONDS); } while(failure!=null && failure[0].equals("acp_update"));
            check(failure!=null && failure[0].equals("acp_error") && failure[1].contains("未授权") && !routed.hasTurn() && !failure[1].contains("fixture-value"),
                "自定义渠道的 HTTP 401 提示检查渠道授权，保留密钥隐私");
            routed.chat("渠道继续使用");
            check("unknown".equals(routed.auth),"独立渠道对话不改变默认登录状态");
        } finally {routed.stop();}
        check(rt.references==0 && routed.closed && profile.awaitTermination(3000),"关闭渠道后释放进程、连接监听和工作线程");
        Channel chat=new Channel("chat");
        Session converted=new Session(rt);converted.channel=chat;converted.restricted=true;
        try {
            converted.start();converted.until("acp_ready");
            converted.chat("聊天协议首轮");
            converted.chat("聊天协议工具测试");
            converted.answer.setLength(0);
            String images=converted.promptImagesFor(converted.connectionId,"fixture-image","converted-img","聊天协议图片","[\"/root/sample.png\"]");
            check(!"-1".equals(images) && "end_turn".equals(converted.until("acp_done").optString("stopReason")) && "收到".equals(converted.answer.toString()),
                "Chat Completions 原生链路可发送图片并接收回复");
            converted.prompt("聊天协议模拟断流");
            String[] fail;
            do {fail=converted.events.poll(15,TimeUnit.SECONDS);}while(fail!=null && fail[0].equals("acp_update"));
            check(fail!=null && fail[0].equals("acp_error") && fail[1].contains("未正常完成") && !converted.hasTurn(),
                "Chat Completions 工具参数未收完便断流，明确失败");
        } finally {converted.stop();}
        check(chat.awaitTermination(3000) && rt.references==0,"转换协议会话释放监听和运行时");
    }
}
