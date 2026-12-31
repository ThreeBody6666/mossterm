package com.codexmobile.terminalapp;

import android.content.SharedPreferences;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import java.lang.reflect.Proxy;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import com.codexmobile.terminalapp.CodexShellXX.AcpSession;
import org.json.JSONArray;
import org.json.JSONObject;

/** 用内存中的仓库和安装任务覆盖首次安装、会话交替和后台服务引用计数。 */
public final class RuntimeTest {
    public static final class Launcher {
        volatile boolean ready;
        public boolean e() { return ready; }
    }
    public static final class Job {
        volatile boolean active;
        public boolean a() { return active; }
    }
    public static final class Flow {
        String value = "phase=INSTALLING";
        public String getValue() { return value; }
    }
    public static final class Repo {
        public volatile Job o;
        public final Flow g = new Flow();
        final Launcher launcher = new Launcher();
        int starts, acquired, released;
        boolean fail, missing, clearJob;
        public void c() {
            starts++;
            if (missing) return;
            o = new Job();
            if (fail) g.value = "phase=ERROR, error=空间不足";
            else launcher.ready = true;
            if (clearJob) o = null;
        }
        public void a() { acquired++; }
        public void i() { released++; }
    }

    static AcpSession session(Repo repo) {
        SharedPreferences prefs = (SharedPreferences) Proxy.newProxyInstance(
                RuntimeTest.class.getClassLoader(), new Class<?>[] {SharedPreferences.class},
                (proxy, method, args) -> args[1]);
        return new AcpSession(prefs, "test", repo, repo.launcher, null);
    }
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }
    static void expectFailure(AcpSession s, String reason) throws Exception {
        try { CodexShellXX.ensureRuntime(s); throw new AssertionError("应报告 " + reason); }
        catch (IllegalStateException e) { check(e.getMessage().contains(reason), reason); }
    }
    static Thread waiting(AcpSession s, AtomicReference<Throwable> error) throws Exception {
        Thread t = new Thread(() -> {
            try { CodexShellXX.ensureRuntime(s); }
            catch (Throwable e) { error.set(e); }
        });
        t.setDaemon(true);
        t.start();
        for (int i = 0; i < 200 && t.getState() != Thread.State.TIMED_WAITING; i++) Thread.sleep(10);
        check(t.getState() == Thread.State.TIMED_WAITING, "已有安装任务时等待");
        return t;
    }
    /** Hold the sender at two different points, without relying on thread timing or an Android device. */
    static class Gate extends AcpSession {
        final CountDownLatch reached = new CountDownLatch(1), resume = new CountDownLatch(1);
        final LinkedBlockingQueue<String> lines = new LinkedBlockingQueue<>(), events = new LinkedBlockingQueue<>();
        final boolean insideWrite;
        boolean atomicHandoff;
        Gate(boolean duringWrite) {
            super(null, "test", null, null, null);
            insideWrite = duringWrite;
            starting = true;
            sessionId = "test";
        }
        void hold() throws Exception {
            reached.countDown();
            if (!resume.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("test gate timed out");
        }
        @Override String sendPrompt(String text) {
            atomicHandoff = Thread.holdsLock(lock);
            return super.sendPrompt(text);
        }
        @Override JSONObject promptParams(String text) throws Exception {
            if (!insideWrite) hold();
            return super.promptParams(text);
        }
        @Override void writeLine(String line) throws Exception {
            line = line.replace("\\/", "/");
            if (insideWrite && line.contains("session/prompt")) hold();
            lines.add(line);
        }
        @Override void event(String kind, String data) { events.add(kind + " " + data); }
        void respond(int id, String reason) throws Exception {
            dispatch(new JSONObject().put("id",id).put("result",new JSONObject().put("stopReason",reason)));
        }
        String take(LinkedBlockingQueue<String> queue) throws Exception {
            String line = queue.poll(3, TimeUnit.SECONDS);
            if (line == null) throw new AssertionError("未收到测试回调");
            return line;
        }
    }
    static void handoff() throws Exception {
        Gate pair = new Gate(false);
        try {
            check("-1".equals(pair.promptFor("old-connection", "chat", "t1", "ignore")) && !pair.hasTurn(), "旧连接不能向新会话提交问题");
            check("queued".equals(pair.promptFor(pair.connectionId, "chat", "t1", "first")) && pair.hasTurn() && "chat".equals(pair.localId) &&
                    CodexShellXX.sessionState(pair,true).contains("chat") && "sent".equals(pair.cancel()) &&
                    !pair.hasTurn() && pair.take(pair.events).contains("cancelled"),"排队时停止不向引擎写入消息");
            check("-1".equals(pair.promptFor(pair.connectionId, "another", "t2", "ignore")) && !pair.hasTurn(), "不同本地会话不能复用同一条活动连接");
            check("-1".equals(pair.promptFor(pair.connectionId, "chat", "t1", "ignore")) && !pair.hasTurn(), "不再次提交已经停止的回合");
            pair.promptFor(pair.connectionId, "chat", "t2", "original"); pair.ready = true;
            check("-1".equals(pair.prompt("duplicate")) && pair.queuedCount() == 1 &&
                    "noop".equals(pair.setConfig("model", "test")),"就绪到接管排队消息期间拒绝插队和更改配置");
            pair.drainQueue();
            check(pair.reached.await(3,TimeUnit.SECONDS) && pair.atomicHandoff && pair.hasTurn() && pair.queuedCount() == 0,
                    "从队列交给发送线程期间始终有活动回合");
            check("sent".equals(pair.cancel()) && "sent".equals(pair.cancel()),"写入前允许停止，重复停止无副作用");
            pair.resume.countDown();
            check(pair.take(pair.events).contains("cancelled") && pair.lines.isEmpty() && !pair.hasTurn() && pair.pending.isEmpty(),
                    "写入前停止不发送原消息或多余的取消通知");
            int id = Integer.parseInt(pair.promptFor(pair.connectionId,"chat","t3","after"));
            check(pair.take(pair.lines).contains("after"), "本地撤回后仍能提交新问题");
            JSONObject content = new JSONObject().put("type","text").put("text","首段");
            JSONObject update = new JSONObject().put("sessionUpdate","agent_message_chunk").put("content",content)
                .put("_meta",new JSONObject().put("codex-acp-bridge/completed",true));
            JSONObject params = new JSONObject().put("sessionId","test").put("update",update);
            JSONObject msg = new JSONObject().put("method","session/update").put("params",params);
            pair.dispatch(msg);
            check(pair.take(pair.events).contains("mobileSequence") && params.getInt("mobileSequence")==1,
                    "流式正文附带回合和分块序号");
            update.put("sessionUpdate","tool_call"); content.put("text","工具正文");
            pair.dispatch(msg); pair.take(pair.events);
            update.put("sessionUpdate","agent_message_chunk"); content.put("text","续段");
            pair.dispatch(msg); pair.take(pair.events);
            check("首段\n\n续段".equals(pair.reply.toString()) && pair.replySequence==2,
                    "重载缓存保留段落边界且排除工具正文");
            check("{}".equals(pair.replyFor(pair.connectionId,"other","t3")) &&
                    "{}".equals(pair.replyFor(pair.connectionId,"chat","t2")) && "{}".equals(pair.replyFor("old","chat","t3")),
                    "只向同一连接、会话、回合提供回复");
            content.put("text", "🙂" + String.join("",java.util.Collections.nCopies(119999,"尾")));
            pair.dispatch(msg); pair.take(pair.events);
            check(pair.reply.length()==119999 && pair.replyClipped && pair.reply.charAt(0)=='尾',
                    "超长原生回复限制到 12 万字符且不截断表情");
            pair.respond(id,"end_turn");
            check(pair.take(pair.events).contains("end_turn") && !pair.hasTurn() &&
                    pair.replyFor(pair.connectionId,"chat","t3").contains("end_turn"), "新回合收到独立结果");
            pair.dispatch(msg);
            check(pair.events.isEmpty() && pair.replySequence==3, "回合结束后丢弃迟到的文字事件");
        } finally { pair.resume.countDown(); pair.stop(); }

        Gate writing = new Gate(true);
        try {
            writing.prompt("original"); writing.ready = true; writing.drainQueue();
            check(writing.reached.await(3,TimeUnit.SECONDS) && "sent".equals(writing.cancel()) && "sent".equals(writing.cancel()),
                    "正在写入时也能响应停止");
            int id = writing.activePromptId;
            writing.resume.countDown();
            String original = writing.take(writing.lines);
            check(original.contains("session/prompt") && original.contains("original") && writing.take(writing.lines).contains("session/cancel") &&
                    writing.hasTurn() && writing.events.isEmpty(), "取消在原消息完整写入后发出，等待引擎回答");
            writing.respond(id,"cancelled");
            check(writing.take(writing.events).contains("cancelled") && !writing.hasTurn() && writing.lines.isEmpty() &&
                    "unknown".equals(writing.auth), "只取消一次且不误报登录状态");
        } finally { writing.resume.countDown(); writing.stop(); }
    }
    static byte[] sampleZip(String... names) throws Exception {
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        try(ZipOutputStream archive=new ZipOutputStream(bytes)) {
            for(String name:names) {
                archive.putNextEntry(new ZipEntry(name));
                if(!name.endsWith("/"))archive.write(("内容 "+name+"\0字节").getBytes("UTF-8"));
                archive.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
    interface Attempt {void run() throws Exception;}
    static boolean refused(Attempt work) throws Exception {
        try {work.run();return false;} catch(IOException expected){return true;}
    }
    static void archiveTests(Path root) throws Exception {
        byte[] zip=sampleZip("src/","src/中文.txt","readme.md",".git/config",".env","node_modules/test.txt","key.jks");
        ProjectTransfer.Summary result=ProjectTransfer.unpack(new ByteArrayInputStream(zip),"本地项目");
        Path folder=root.resolve("本地项目"),doc=folder.resolve("src/中文.txt");
        check(result.files==2 && result.skipped==4 && Files.exists(doc) && !Files.exists(folder.resolve(".git")) && !Files.exists(folder.resolve("key.jks")),
                "导入 ZIP 保留中文目录与文件，过滤隐藏项、依赖和常见敏感文件");
        check(refused(()->ProjectTransfer.unpack(new ByteArrayInputStream(zip),"本地项目")) && Files.exists(doc),"同名 ZIP 项目不覆盖原目录");
        for(String name:new String[]{"../outside","src/../../outside","/absolute","C:/drive.txt","a\\b","folder//item","aa\u202e.txt"}) {
            if(!refused(()->ProjectTransfer.unpack(new ByteArrayInputStream(sampleZip("valid-file",name)),"不应出现")))throw new AssertionError(name);
        }
        check(!Files.exists(root.resolve("不应出现")) && !Files.exists(root.resolve("outside")) && root.toFile().list((d,n)->n.startsWith(".mobile-zip-")).length==0,
                "无效 ZIP 路径会取消整个导入，临时目录清理干净");
        check(refused(()->ProjectTransfer.unpack(new ByteArrayInputStream(Arrays.copyOf(zip,zip.length-22)),"截断")) &&
                refused(()->ProjectTransfer.unpack(new ByteArrayInputStream(sampleZip(".env")),"无文件")),"截断或没有可见文件的 ZIP 不发布空项目");
        Files.createSymbolicLink(folder.resolve("link"),doc);
        Files.createDirectory(folder.resolve("build"));Files.write(folder.resolve("build/tmp"),new byte[]{0,1});
        Files.write(folder.resolve("auth.json"),new byte[]{2,3});
        ProjectTransfer.Plan plan=new ProjectTransfer.Plan("import-test",result.path);
        check(plan.items.size()==2 && plan.skipped==3 && plan.describe().optJSONArray("entries").length()==2 && plan.items.get(1).name.equals("src/中文.txt"),
              "打包清单按路径排序，排除链接、构建目录和认证文件");
        check(refused(()->new ProjectTransfer.Plan("test","/root")) && refused(()->plan.select("0,0")) && refused(()->plan.select("-1")) && refused(()->plan.select("2")),
              "打包拒绝整个主目录、重复或不存在的文件编号");
        Path cache=Files.createDirectory(root.resolve("cache"));
        ByteArrayOutputStream data=new ByteArrayOutputStream();ProjectTransfer.publish(cache,plan.select("1"),true,()->data);
        ProjectTransfer.Summary roundtrip=ProjectTransfer.unpack(new ByteArrayInputStream(data.toByteArray()),"还原");
        check(roundtrip.files==1 && !Files.exists(root.resolve("还原/readme.md")) && Arrays.equals(Files.readAllBytes(doc),Files.readAllBytes(root.resolve("还原/src/中文.txt"))),
              "仅打包所选文件，ZIP 回读内容逐字节一致");
        ByteArrayOutputStream original=new ByteArrayOutputStream();
        ProjectTransfer.publish(cache,java.util.Collections.singletonList(ProjectTransfer.single(result.path+"/src/中文.txt")),false,()->original);
        check(Arrays.equals(Files.readAllBytes(doc),original.toByteArray()) && refused(()->ProjectTransfer.single(result.path+"/link")) &&
              refused(()->ProjectTransfer.single(result.path+"/auth.json")),"导出原文件保留二进制数据，拒绝符号链接和认证文件");
        java.util.List<ProjectTransfer.Item> selected=plan.select("0,1");
        for(ProjectTransfer.Item item:selected)item.verify();
        final boolean[] opened={false};
        check(refused(()->ProjectTransfer.publish(cache,selected,true,()->new java.io.OutputStream(){
            public void write(int value)throws IOException{throw new IOException("模拟保存目标空间不足");}
        })) && cache.toFile().list().length==0,"保存目标中途拒写会报告失败，清理暂存副本");
        Files.write(doc,new byte[]{7});
        check(refused(()->ProjectTransfer.publish(cache,selected,true,()->{opened[0]=true;return new ByteArrayOutputStream();})) &&
                !opened[0] && cache.toFile().list().length==0,"打包时后一个文件已变更，不写入部分有效的 ZIP，也不打开覆盖目标");
        check(refused(()->plan.items.get(1).verify()),"清单生成后文件改变，要求重新确认");
        Files.delete(doc);Files.createSymbolicLink(doc,folder.resolve("readme.md"));
        check(refused(()->ProjectTransfer.publish(cache,plan.select("1"),true,ByteArrayOutputStream::new)),"清单中的文件变成链接后停止导出");
    }
    static void removeFixture(Path path) throws Exception {
        try(java.util.stream.Stream<Path> paths=Files.walk(path)) {
            for(Path p:(Iterable<Path>)paths.sorted(java.util.Comparator.reverseOrder())::iterator)Files.deleteIfExists(p);
        }
    }
    static void channelTests() throws Exception {
        MobileChannel profile=new MobileChannel("fixture",""," https://service.example.invalid:8443/v1/// ","lab/model-2.1:latest","dummy-example");
        check(profile.name.equals("service.example.invalid") && profile.base.equals("https://service.example.invalid:8443/v1"),
                "自定义服务规范化地址，空名称使用主机名");
        for(String bad:new String[]{null,"", "http://service.invalid", "https://user:pass@service.invalid", "https://host:/v1",
                "https://host:0","https://host:90000/v1","https://host/v1?test", "https://host/v1#part",
                "https://host/v1/../v2","https://host/v1/models/","https://host/v1/responses","https://host\n/path"}) {
            try {MobileChannel.validateURL(bad);throw new AssertionError("应拒绝无效服务地址");}
            catch (IllegalArgumentException expected) { }
        }
        check(true,"拒绝 HTTP、含账号、参数、越界端口、路径歧义和错误接口的服务地址");
        check(!MobileChannel.validModel("") && !MobileChannel.validModel("two words") && !MobileChannel.validModel("name\nteam") &&
                !MobileChannel.validModel("test?param") && MobileChannel.validModel("group/model-v2:free"),"模型 ID 支持分组，拒绝空白及参数");
        MobileChannel draft=MobileChannel.draft(profile.base+"/", "", "responses");
        check(!draft.testsModel("test") && !draft.testsModel("models") && profile.testsModel("test") && !profile.testsModel("models"),
                "未选模型的草稿只测试目录，配置模型后可独立验证流式接口");
        try {
            new MobileChannel("saved", "test", profile.base, "", null);
            throw new AssertionError("不能保存空模型");
        } catch (IllegalArgumentException expected) { check(true, "保存渠道仍需有效的模型 ID"); }
        try {
            draft.withKey("fixture").start(session(new Repo()),new java.util.HashMap<>());
            throw new AssertionError("草稿不能启动模型会话");
        } catch (IOException expected) { check(true,"临时密钥用于连接检查，草稿不能启动会话"); }
        CodexShellXX.ChannelDraft key = new CodexShellXX.ChannelDraft(draft,"dummy-example");
        check("dummy-example".equals(key.keyFor(profile)) && key.keyFor(MobileChannel.draft(profile.base+"/other","","responses"))==null &&
                key.keyFor(MobileChannel.draft("https://different.invalid/v1","","responses"))==null &&
                key.keyFor(MobileChannel.draft(profile.base,"","chat"))==null,
                "草稿密钥限同一规范化服务地址与协议，可换模型，不能换路径、域名或协议");
        CodexShellXX.channelKeys.put(profile.id,"fixture");
        CodexShellXX.ChannelDraft copied = new CodexShellXX.ChannelDraft(profile,"fixture");
        check("fixture".equals(copied.keyFor(draft)),"已解锁渠道可复用密钥另存模型");
        CodexShellXX.channelKeys.remove(profile.id);
        check(copied.keyFor(draft)==null,"锁定原渠道后不能继续复用其密钥");
        JSONObject descriptor=profile.descriptor();
        check(!descriptor.toString().contains("dummy-example") && !descriptor.has("apiKey") && !descriptor.has("secret") &&
                descriptor.optString("id").equals("fixture") && descriptor.optString("model").equals(profile.model),"公开渠道描述不包含密钥");
        AcpSession s=session(new Repo());s.channel=profile;
        String state=CodexShellXX.sessionState(s,true);
        check(state.contains("fixture") && !state.contains("dummy-example") && !state.contains("service.example.invalid") &&
                s.setConfig("model","other").equals("noop"),"会话状态只暴露渠道 ID，自定义模型固定于该渠道");
        profile.start(s,new java.util.HashMap<>());
        s.activePromptId=42;s.busy=true;
        profile.report(41,"上一轮的迟到消息");
        s.discardUpdates=true;profile.report(42,"已取消的消息");s.discardUpdates=false;
        check(profile.error.isEmpty(),"旧回合或已取消回合的渠道错误不能覆盖当前回答");
        profile.report(42,"原因一");profile.report(42,"后续断流");
        check(profile.error.equals("原因一"),"同一轮渠道断流保留首个明确错误");
        CodexShellXX.sAcp=s;
        CodexShellXX.channelKeys.put(profile.id,"fixture");
        check(CodexShellXX.replaceKey("other","test")==null && CodexShellXX.sAcp==s,
                "解锁其他渠道不影响当前对话");
        try {
            CodexShellXX.replaceKey(profile.id,"second");
            throw new AssertionError("不应允许替换活动请求的密钥");
        } catch(IllegalStateException expected) {
            check(CodexShellXX.sAcp==s && "fixture".equals(copied.keyFor(draft)),"更换密钥前再次检查在途请求");
        }
        s.busy=false;
        check(CodexShellXX.replaceKey(profile.id,"second")==s && CodexShellXX.sAcp==null && copied.keyFor(draft)==null,
                "更换成功后卸下旧连接，旧临时密钥不再可用");
        CodexShellXX.channelKeys.clear();
        s.closeQuietly();
        check(profile.awaitTermination(3000),"空闲渠道和监听线程可完整关闭");
        check(MobileChannel.explain(302).contains("重定向") && MobileChannel.explain(401).contains("未授权") &&
                MobileChannel.explain(429).contains("限流"),"重定向、认证和限流显示不同提示");
        check(MobileChannel.explain(403).contains("403") && MobileChannel.explain(404).contains("模型") &&
                MobileChannel.explain(413).contains("上下文") && MobileChannel.explain(503).contains("503"),
                "区分权限、错误接口、过长消息和服务不可用");
        try {new MobileChannel("id","safe\u202ename","https://example.invalid","model",null);throw new AssertionError("名称含控制字符");}
        catch (IllegalArgumentException expected) {check(true,"渠道名拒绝方向控制字符");}
    }

    public static void main(String[] args) throws Exception {
        channelTests();
        String dot="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        byte[] png=CodexShellXX.decodeCard(dot);
        check(png!=null && java.util.Base64.getEncoder().encodeToString(png).equals(dot),"长图 PNG 解码后内容一致");
        java.nio.ByteBuffer.wrap(png).putInt(16,50000);
        check(CodexShellXX.decodeCard(java.util.Base64.getEncoder().encodeToString(png))==null &&
                CodexShellXX.decodeCard("not a png")==null && CodexShellXX.decodeCard(null)==null,"拒绝格式或尺寸错误的图片导出");
        handoff();
        modeTests();
        String project = "/root/项目 A/带 ' 引号的文件夹";
        check(CodexShellXX.validWorkspace(project) && CodexShellXX.validWorkspace("/root"), "支持普通项目和根目录");
        for (String invalid : new String[]{"/root/../other", "/root2/x", "/root/.hidden", "/root/", "/root/a//b", "/root/a\nb"}) {
            if (CodexShellXX.validWorkspace(invalid)) throw new AssertionError("不应接受此目录");
        }
        check(!CodexShellXX.validWorkspace(null), "拒绝越界、隐藏、空或含控制字符的目录");
        AcpSession workspace = session(new Repo());
        workspace.cwd = project;
        check(project.equals(workspace.newSessionParams().optString("cwd")) && project.equals(workspace.resumeParams("saved").optString("cwd")),
                "新建和恢复均传递原项目的完整工作目录");
        workspace.closeQuietly();
        Repo clean = new Repo();
        AcpSession first = session(clean);
        CodexShellXX.ensureRuntime(first);
        CodexShellXX.ensureRuntime(first);
        check(clean.starts == 1 && clean.launcher.ready, "首次安装一次，后续就绪时直接复用");
        first.acquireRuntimeService(); first.acquireRuntimeService();
        first.ready = true;
        first.onReaderExit(); first.closeQuietly();
        check(clean.acquired == 1 && clean.released == 1 && first.closed && !first.ready,
                "断线关闭并只释放一次前台服务");
        check(first.exec.isShutdown(), "释放执行线程池");
        Repo failure = new Repo(); failure.fail = true;
        AcpSession failed = session(failure);
        expectFailure(failed, "空间不足");
        check(failure.acquired == 0, "安装失败不获取前台服务");
        failed.closeQuietly();
        Repo noJob = new Repo(); noJob.missing = true;
        expectFailure(session(noJob), "未能启动 rootfs");
        Repo fast = new Repo(); fast.clearJob = true;
        CodexShellXX.ensureRuntime(session(fast));
        check(fast.launcher.ready, "已完成且任务已清除时仍识别为就绪");
        Repo active = new Repo(); active.o = new Job(); active.o.active = true;
        AcpSession old = session(active);
        AtomicReference<Throwable> error = new AtomicReference<>();
        Thread waiter = waiting(old, error);
        old.closeQuietly(); waiter.join(2500);
        check(!waiter.isAlive() && error.get() instanceof IllegalStateException && active.o.active && active.starts == 0,
                "新建会话只中止旧等待，不取消或重启安装");
        error.set(null);
        active.launcher.ready = true;
        waiter = waiting(session(active), error);
        active.o.active = false; waiter.join(2500);
        check(!waiter.isAlive() && error.get() == null && active.starts == 0,
                "即使 bash 提前出现也等解压结束再启动");
        AcpSession closed = session(new Repo()); closed.closeQuietly();
        expectFailure(closed, "会话已关闭");
        check(closed.queuedCount() == 0 && "-1".equals(closed.prompt("ignore")), "关闭后不再排队");
        AcpSession idle = session(new Repo());
        check("noop".equals(idle.cancel()), "没有进行中的回合时取消是 noop");
        check("unknown".equals(idle.auth) && !idle.busy, "初始登录状态 unknown 且不 busy");
        idle.closeQuietly();
        AcpSession ac = session(new Repo());
        ac.ready = true;
        JSONObject cancelledResult = new JSONObject();
        cancelledResult.put("stopReason", "cancelled");
        JSONObject cancelledResp = new JSONObject();
        cancelledResp.put("result", cancelledResult);
        AcpSession.Pending cp = new AcpSession.Pending();
        cp.response = cancelledResp; cp.done = true;
        ac.activePromptId = 901; ac.busy = true;
        ac.awaitPrompt(901, cp);
        check("unknown".equals(ac.auth), "取消完成不误报 logged_in");
        JSONObject endResult = new JSONObject();
        endResult.put("stopReason", "end_turn");
        JSONObject endResp = new JSONObject();
        endResp.put("result", endResult);
        AcpSession.Pending ep = new AcpSession.Pending();
        ep.response = endResp; ep.done = true;
        ac.activePromptId = 902; ac.busy = true;
        ac.awaitPrompt(902, ep);
        check("logged_in".equals(ac.auth), "正常完成标 logged_in");
        ac.closeQuietly();
        AcpSession ct = session(new Repo());
        ct.ready = true; ct.sessionId = "s"; ct.busy = true; ct.activePromptId = 903;
        AcpSession.Pending tp = new AcpSession.Pending();
        tp.written = true;
        ct.pending.put(903, tp);
        java.io.StringWriter swr = new java.io.StringWriter();
        ct.writer = new java.io.BufferedWriter(swr);
        check("sent".equals(ct.cancel()), "取消已发送");
        Thread.sleep(2600);
        check(ct.closed && !ct.busy, "取消无回应 2 秒后断开旧会话");
        check(!"logged_in".equals(ct.auth), "取消超时不误报登录");
        String notification = swr.toString().trim();
        check(notification.contains("session/cancel") || "session/cancel".equals(new JSONObject(notification).optString("method")),
                "确实发了 session/cancel 通知");
        class PermissionSession extends AcpSession {
            boolean visible;
            String request;
            PermissionSession() { super(null,"test",null,null,null); }
            @Override boolean permissionUiAvailable() { return visible; }
            @Override void event(String k, String t) { if ("acp_permission".equals(k)) request=t; }
        }
        PermissionSession ps = new PermissionSession();
        ps.ready = true; ps.sessionId = "sess1";
        java.io.StringWriter psw = new java.io.StringWriter();
        ps.writer = new java.io.BufferedWriter(psw);
        JSONObject pm = new JSONObject();
        pm.put("jsonrpc", "2.0"); pm.put("id", 7); pm.put("method", "session/request_permission");
        JSONObject pparams = new JSONObject();
        pparams.put("sessionId", "sess1");
        JSONObject tc = new JSONObject(); tc.put("title", "运行 ls"); tc.put("toolCallId", "tc1");
        pparams.put("toolCall", tc);
        JSONArray po = new JSONArray();
        JSONObject oa = new JSONObject(); oa.put("optionId", "a1"); oa.put("name", "允许一次"); oa.put("kind", "allow_once"); po.put(oa);
        JSONObject orj = new JSONObject(); orj.put("optionId", "r1"); orj.put("name", "拒绝"); orj.put("kind", "reject_once"); po.put(orj);
        pparams.put("options", po);
        pm.put("params", pparams);
        ps.handleAgentRequest(pm);
        check(psw.toString().contains("cancelled") && !psw.toString().contains("selected"), "无 UI 的权限请求自动拒绝");
        check(ps.perms.isEmpty(), "无 UI 时不留 pending 权限");
        AcpSession.PermReq pq = new AcpSession.PermReq();
        ps.busy = true; ps.activePromptId = 123;
        ps.pending.put(123, new AcpSession.Pending());
        ps.visible = true;
        ps.restricted=true;
        ps.handleAgentRequest(pm);
        check(ps.perms.isEmpty() && ps.request==null && ps.commandLine().contains("--sandbox=read-only"),"只读引擎即使有界面也不申请工具提权");
        ps.restricted=false;
        JSONArray always = new JSONArray().put(new JSONObject().put("optionId","persistent").put("kind","allow_always"));
        pparams.put("options",always);
        ps.handleAgentRequest(pm);
        check(ps.perms.isEmpty() && ps.request == null && !psw.toString().contains("persistent"), "只有长期允许选项时直接拒绝");
        always.put(oa).put(orj);
        tc.put("rawInput",new JSONObject().put("command",new JSONArray().put("echo").put("test")));
        ps.handleAgentRequest(pm);
        check(ps.perms.size() == 1 && ps.request != null && ps.request.contains("echo"), "原生解析单次请求并展示命令，等待前端选择");
        String pendingId = ps.perms.keySet().iterator().next();
        check(ps.answerPermission(pendingId,true) && psw.toString().contains("a1") && !psw.toString().contains("persistent"),
              "同时提供长期与单次选项时只允许本次");
        ps.handleAgentRequest(pm); pendingId = ps.perms.keySet().iterator().next();
        ps.visible = false;
        check(!ps.answerPermission(pendingId,true) && ps.perms.isEmpty(),"授权界面消失后拒绝迟到的选择");
        ps.visible = true;
        pq.promptId = 123; pq.expires = System.nanoTime() + 60_000_000_000L;
        pq.rpcId = 8; pq.requestId = "perm-t"; pq.allowOptionId = "a1"; pq.rejectOptionId = "r1";
        ps.perms.put("perm-t", pq);
        java.io.StringWriter psw2 = new java.io.StringWriter();
        ps.writer = new java.io.BufferedWriter(psw2);
        check(ps.answerPermission("perm-t", true), "acpPermission(true) 找到请求");
        check(psw2.toString().contains("a1") && psw2.toString().contains("selected"), "允许走 allow_once optionId");
        check(!ps.answerPermission("perm-t", true), "重复回答被拒");
        AcpSession.PermReq pq2 = new AcpSession.PermReq();
        pq2.promptId = 123; pq2.expires = System.nanoTime() + 60_000_000_000L;
        pq2.rpcId = 9; pq2.requestId = "perm-r"; pq2.allowOptionId = "a1"; pq2.rejectOptionId = "r1";
        ps.perms.put("perm-r", pq2);
        java.io.StringWriter psw3 = new java.io.StringWriter();
        ps.writer = new java.io.BufferedWriter(psw3);
        check(ps.answerPermission("perm-r", false), "acpPermission(false) 找到请求");
        check(psw3.toString().contains("r1"), "拒绝走 reject optionId");
        java.io.StringWriter psw4 = new java.io.StringWriter();
        ps.writer = new java.io.BufferedWriter(psw4);
        ps.handleAgentRequest(pm);
        pendingId = ps.perms.keySet().iterator().next();
        check(ps.request != null && ps.request.contains("\"options\"") && ps.request.contains("allow_always")
                && ps.request.contains("\"name\":\"拒绝\""), "acp_permission 附带官方完整 options（optionId/name/kind）");
        check(!ps.answerPermissionOption(pendingId, "unknown-option") && ps.perms.size() == 1,
                "未知 optionId 被拒绝且保留待授权请求");
        check(ps.answerPermissionOption(pendingId, "persistent") && psw4.toString().contains("\"optionId\":\"persistent\""),
                "acpPermissionOption 按官方 optionId 回答（本会话始终允许）");
        check(ps.perms.isEmpty(), "选择后移除待授权请求");
        // Verify clean bash -lc JSONArray command unwrapping and reject_always fallback (while still requiring allow_once)
        JSONObject pmUnwrap = new JSONObject()
                .put("id", 99)
                .put("method", "session/request_permission")
                .put("params", new JSONObject()
                        .put("sessionId", ps.sessionId)
                        .put("toolCall", new JSONObject()
                                .put("title", "Run shell")
                                .put("rawInput", new JSONObject()
                                        .put("command", new org.json.JSONArray().put("/bin/bash").put("-lc").put("npm test"))))
                        .put("options", new org.json.JSONArray()
                                .put(new JSONObject().put("optionId", "once-ok").put("name", "Allow once").put("kind", "allow_once"))
                                .put(new JSONObject().put("optionId", "only-reject").put("name", "Always deny").put("kind", "reject_always"))));
        ps.request = null;
        ps.handleAgentRequest(pmUnwrap);
        check(ps.perms.size() == 1 && ps.request != null && ps.request.contains("\"command\":\"npm test\""),
                "permission 请求将 bash -lc JSONArray 命令精简为可读命令");
        String unwrapId = ps.perms.keySet().iterator().next();
        check(ps.answerPermission(unwrapId, false) && psw4.toString().contains("\"optionId\":\"only-reject\""),
                "无 reject_once 时安全回退到 reject_always optionId");
        ps.perms.put("expired",pq);
        pq.expires = System.nanoTime() - 1;
        check(!ps.answerPermission("expired",true) && !psw3.toString().contains("a1"), "过期操作不能授权");
        ps.pending.remove(123); ps.perms.put("ended",pq2);
        check(!ps.answerPermission("ended",true) && !psw3.toString().contains("a1"), "回合已经收到结果时不接受迟来的授权");
        ps.perms.put("old",pq2); ps.activePromptId++;
        check(!ps.answerPermission("old",true) && !psw3.toString().contains("a1"), "旧回合授权不适用于新回合");
        check("-1".equals(ps.sendPrompt("重复点击")) && ps.activePromptId == 124, "忙时拒绝重复提交");
        ps.closeQuietly();
        check(ps.deadlines.isShutdown(), "关闭后释放权限与取消计时器");
        check("a.txt".equals(CodexShellXX.safeFileName("../../a.txt")), "safeFileName 只保留 basename");
        check("file".equals(CodexShellXX.safeFileName("..")), "safeFileName 把 .. 换成 file");
        java.io.File tdir = java.nio.file.Files.createTempDirectory("cmtest").toFile();
        new java.io.File(tdir, "a.txt").createNewFile();
        java.io.File f2 = CodexShellXX.uniqueFile(tdir, "a.txt");
        check("a (1).txt".equals(f2.getName()), "uniqueFile 重名递增");
        f2.createNewFile();
        check("a (2).txt".equals(CodexShellXX.uniqueFile(tdir, "a.txt").getName()), "uniqueFile 再次递增");
        check("image/png".equals(CodexShellXX.AcpSession.imageMime("A.PNG")), "imageMime 识别 png");
        String oldFilesDir = CodexShellXX.sFilesDir;
        java.io.File fakeRoot = java.nio.file.Files.createTempDirectory("cmimg").toFile();
        java.io.File grow = new java.io.File(new java.io.File(fakeRoot, "runtime/rootfs"), "root");
        grow.mkdirs();
        java.nio.file.Files.write(new java.io.File(grow, "a.png").toPath(),
                new byte[]{(byte)0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a});
        CodexShellXX.sFilesDir = fakeRoot.getAbsolutePath();
        AcpSession is = session(new Repo());
        JSONArray blocks = is.imagePromptBlocks("hi", "[\"/root/a.png\"]");
        check(blocks.length() == 2, "imagePromptBlocks 文本 + 图片两块");
        check("image/png".equals(blocks.optJSONObject(1).optString("mimeType")), "image block mimeType 正确");
        boolean rejected = false;
        try { is.imagePromptBlocks("hi", "[\"/root/missing.png\"]"); } catch (Exception e) { rejected = true; }
        check(rejected, "缺失图片拒绝且不发送");
        check(CodexShellXX.AcpSession.imageMimeFromHeader(new byte[]{1, 2, 3}) == null, "坏文件头被识别");
        java.nio.file.Files.createSymbolicLink(new java.io.File(grow, "link.png").toPath(),
                new java.io.File(grow, "a.png").toPath());
        check(CodexShellXX.pathHasSymlink("/root/link.png"), "pathHasSymlink 识别符号链接");
        check(!CodexShellXX.pathHasSymlink("/root/a.png"), "pathHasSymlink 正常路径通过");
        check(CodexShellXX.previewSample(1440,1080)==1 && CodexShellXX.previewSample(4000,3000)==4,
            "预览尺寸按比例缩至长边 1440 以内");
        check(CodexShellXX.previewSample(-1,12)==0 && CodexShellXX.previewSample(20000,20000)==0,
            "拒绝非法或超大图片尺寸");
        String longName = CodexShellXX.safeFileName(String.join("",java.util.Collections.nCopies(120,"表"))+".png");
        check(longName.endsWith(".png") && longName.getBytes("UTF-8").length<=238 &&
            !CodexShellXX.safeFileName(".a\u202E.txt").startsWith("."),"导入文件名按字节限制长度，保留后缀且不生成隐藏文件");
        String body="{\"text\":\"对话记录\"}";
        check(body.equals(CodexShellXX.readTranscript(new java.io.ByteArrayInputStream(body.getBytes("UTF-8")))),
            "回放文件按 UTF-8 完整读取");
        boolean tooLarge=false, malformed=false;
        try { CodexShellXX.readTranscript(new java.io.ByteArrayInputStream(new byte[1048577])); }
        catch (java.io.IOException expected) { tooLarge=true; }
        try { CodexShellXX.readTranscript(new java.io.ByteArrayInputStream(new byte[]{(byte) 0xff})); }
        catch (java.io.IOException expected) { malformed=true; }
        check(tooLarge && malformed,"回放入口拒绝超过 1 MiB 或编码错误的文档");
        archiveTests(grow.toPath());is.closeQuietly();
        CodexShellXX.sFilesDir = oldFilesDir;
        removeFixture(fakeRoot.toPath());removeFixture(tdir.toPath());
    }

    static void modeTests() throws Exception {
        AcpSession session = session(new Repo());
        JSONObject created = new JSONObject();
        JSONArray available = new JSONArray();
        available.put(new JSONObject().put("id", "read-only").put("name", "Read Only"));
        available.put(new JSONObject().put("id", "agent-full-access").put("name", "Full Access"));
        created.put("modes", new JSONObject().put("currentModeId", "read-only").put("availableModes", available));
        JSONObject init = new JSONObject();
        session.attachSessionInfo(init, created);
        check(init.optJSONObject("modes") != null
                && "read-only".equals(init.optJSONObject("modes").optString("currentModeId"))
                && init.optJSONObject("modes").optJSONArray("availableModes").length() == 2,
                "acp_ready 透传官方 modes（availableModes + currentModeId）");
        session.closeQuietly();

        class ModeSession extends AcpSession {
            final LinkedBlockingQueue<String> events = new LinkedBlockingQueue<>();
            final CountDownLatch requested = new CountDownLatch(1);
            String method;
            JSONObject params;
            boolean fail;
            ModeSession() { super(null, "test", null, null, null); }
            @Override JSONObject request(String method, JSONObject params, long timeoutMs) throws Exception {
                this.method = method; this.params = params; requested.countDown();
                if (fail) throw new IllegalStateException("mode rejected");
                return new JSONObject();
            }
            @Override void event(String kind, String data) { events.add(kind + " " + data); }
        }
        ModeSession ms = new ModeSession();
        ms.ready = true; ms.sessionId = "sess-mode";
        ms.readyInfo = new JSONObject().put("engine", "codex")
                .put("modes", new JSONObject().put("currentModeId", "read-only")
                        .put("availableModes", available)).toString();
        check("noop".equals(ms.setMode("not-advertised")) && ms.method == null, "拒绝未由官方下发的模式");
        check("sent".equals(ms.setMode("agent-full-access")), "acpSetMode 异步发送 session/set_mode");
        check(ms.requested.await(3, TimeUnit.SECONDS) && "session/set_mode".equals(ms.method)
                && "sess-mode".equals(ms.params.optString("sessionId"))
                && "agent-full-access".equals(ms.params.optString("modeId")),
                "session/set_mode 参数为 {sessionId, modeId}");
        String ev = ms.events.poll(3, TimeUnit.SECONDS);
        check(ev != null && ev.startsWith("acp_options ")
                && "agent-full-access".equals(new JSONObject(ev.substring(ev.indexOf(' ') + 1)).optJSONObject("modes").optString("currentModeId"))
                && "agent-full-access".equals(new JSONObject(ms.readyInfo).optJSONObject("modes").optString("currentModeId")),
                "session/set_mode 成功后回 acp_options 并更新 currentModeId");
        ModeSession bad = new ModeSession();
        bad.ready = true; bad.sessionId = "sess-mode"; bad.readyInfo = ms.readyInfo; bad.fail = true;
        check("sent".equals(bad.setMode("read-only")), "session/set_mode 失败也异步返回");
        String err = bad.events.poll(3, TimeUnit.SECONDS);
        check(err != null && err.startsWith("acp_config_error ") && err.contains("mode rejected"), "session/set_mode 失败回 acp_config_error");

        ModeSession update = new ModeSession();
        update.ready = true; update.sessionId = "sess-mode"; update.readyInfo = ms.readyInfo;
        JSONObject params = new JSONObject().put("sessionId", "sess-mode")
                .put("update", new JSONObject().put("sessionUpdate", "current_mode_update").put("currentModeId", "read-only"));
        update.dispatch(new JSONObject().put("jsonrpc", "2.0").put("method", "session/update").put("params", params));
        String up = update.events.poll(1, TimeUnit.SECONDS);
        check(up != null && up.startsWith("acp_update ") && up.contains("current_mode_update")
                && "read-only".equals(new JSONObject(update.readyInfo).optJSONObject("modes").optString("currentModeId")),
                "current_mode_update 在空闲时也透传并更新 readyInfo");
        ms.closeQuietly(); bad.closeQuietly(); update.closeQuietly();

        // Real codex-acp advertises review modes via configOptions (category="mode", id="mode", default="default").
        check(AcpSession.permittedConfig(new JSONObject().put("id", "mode").put("category", "mode"))
                && AcpSession.permittedConfig(new JSONObject().put("id", "approval_mode"))
                && !AcpSession.permittedConfig(new JSONObject().put("id", "arbitrary_shell")),
                "permittedConfig 放行官方 mode 配置项并继续拦截未知项");
        JSONArray modeChoices = new JSONArray()
                .put(new JSONObject().put("value", "read-only").put("name", "Read Only"))
                .put(new JSONObject().put("value", "default").put("name", "Default"))
                .put(new JSONObject().put("value", "agent-full-access").put("name", "Full Access"));
        JSONArray cfgOpts = new JSONArray()
                .put(new JSONObject().put("id", "mode").put("category", "mode").put("currentValue", "default").put("options", modeChoices));

        class ConfigModeSession extends AcpSession {
            final LinkedBlockingQueue<String> events = new LinkedBlockingQueue<>();
            final java.util.List<String> methods = java.util.Collections.synchronizedList(new java.util.ArrayList<>());
            JSONObject lastParams;
            boolean rejectConfigOption;
            ConfigModeSession() { super(null, "test", null, null, null); }
            @Override JSONObject request(String method, JSONObject params, long timeoutMs) throws Exception {
                methods.add(method); lastParams = params;
                if (rejectConfigOption && "session/set_config_option".equals(method)) {
                    throw new IllegalStateException("method not supported");
                }
                return new JSONObject();
            }
            @Override void event(String kind, String data) { events.add(kind + " " + data); }
        }
        ConfigModeSession cms = new ConfigModeSession();
        cms.ready = true; cms.sessionId = "sess-cfg-mode";
        cms.readyInfo = new JSONObject().put("engine", "codex")
                .put("configOptions", new JSONArray(cfgOpts.toString()))
                .put("modes", new JSONObject().put("currentModeId", "default").put("availableModes", available)).toString();
        check("noop".equals(cms.setConfig("mode", "unknown-mode")), "configOptions mode 拒绝未声明的值");
        check("sent".equals(cms.setConfig("mode", "read-only")), "setConfig 支持切换官方 configOptions mode");
        String cfgEv = cms.events.poll(3, TimeUnit.SECONDS);
        check(cfgEv != null && cfgEv.startsWith("acp_config ")
                && cms.methods.contains("session/set_config_option")
                && "mode".equals(cms.lastParams.optString("configId"))
                && "read-only".equals(cms.lastParams.optString("value"))
                && "read-only".equals(new JSONObject(cfgEv.substring(cfgEv.indexOf(' ') + 1))
                        .optJSONArray("configOptions").optJSONObject(0).optString("currentValue"))
                && "read-only".equals(new JSONObject(cms.readyInfo).optJSONObject("modes").optString("currentModeId")),
                "setConfig(mode) 成功后同步更新 configOptions.currentValue 与 modes.currentModeId");

        ConfigModeSession fallback = new ConfigModeSession();
        fallback.ready = true; fallback.sessionId = "sess-cfg-mode";
        fallback.readyInfo = cms.readyInfo;
        fallback.rejectConfigOption = true;
        check("sent".equals(fallback.setConfig("mode", "agent-full-access")), "set_config_option 不支持时自动回退 session/set_mode");
        String fbEv = fallback.events.poll(3, TimeUnit.SECONDS);
        check(fbEv != null && fbEv.startsWith("acp_config ")
                && fallback.methods.equals(Arrays.asList("session/set_config_option", "session/set_mode"))
                && "agent-full-access".equals(new JSONObject(fbEv.substring(fbEv.indexOf(' ') + 1))
                        .optJSONArray("configOptions").optJSONObject(0).optString("currentValue")),
                "回退 session/set_mode 后仍返回完整 configOptions 确认更改");
        cms.closeQuietly(); fallback.closeQuietly();

        SharedPreferences fullPrefs = (SharedPreferences) Proxy.newProxyInstance(
                RuntimeTest.class.getClassLoader(), new Class<?>[]{SharedPreferences.class}, (proxy, method, args) -> {
                    if ("getString".equals(method.getName()) && args != null && args.length >= 1) {
                        if ("permission.full_access".equals(args[0])) return "1";
                        return args.length > 1 ? args[1] : null;
                    }
                    return null;
                });
        AcpSession full = new AcpSession(fullPrefs, "test", null, null, null);
        full.engine = "codex";
        JSONObject np = full.newSessionParams();
        JSONObject codexMeta = np.optJSONObject("_meta") == null ? null : np.optJSONObject("_meta").optJSONObject("codex");
        check(codexMeta != null && "danger-full-access".equals(codexMeta.optString("sandbox"))
                && "never".equals(codexMeta.optString("approvalPolicy")),
                "完全权限通过官方 session/new _meta.codex 下发 danger-full-access + never");
        check(full.commandLine().contains("--sandbox=danger-full-access")
                && full.commandLine().contains("--mcp-approval-policy=allow")
                && full.commandLine().contains("approval_policy=\"never\""),
                "完全权限 Codex 启动透传官方 danger-full-access、approval_policy=never 与 MCP 授权");
        full.restricted = true;
        check(!full.newSessionParams().has("_meta") && full.commandLine().contains("--sandbox=read-only"),
                "只读分析覆盖完全权限");
        full.restricted = false;
        full.engine = "antigravity";
        check(!full.commandLine().contains("--dangerously-skip-permissions") && !full.newSessionParams().has("_meta"),
                "Antigravity 启动不注入非官方 --dangerously-skip-permissions 或 codex _meta");
        full.closeQuietly();
    }
}
