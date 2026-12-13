package com.codexmobile.terminalapp;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Codex Mobile 的 Android 壳：WebView 负责 UI，Bridge 负责 proot 内的命令执行与
 * codex-acp 长连接。
 *
 * 两类通道：
 *  - exec(cmd)：一次性 shell，保留给终端；
 *  - acpStart/acpPrompt/acpStop/acpState：持久 codex-acp 进程，走 ACP JSON-RPC，
 *    用于真实对话的 agent_message_chunk / tool_call 流式更新。
 *
 * proot 运行时仍通过反射拿原 Antigravity App 的 LV1/l：
 *   AntigravityApplication.a() -> J1/a 字段 f -> LV1/l
 *   l.m(Map env, String cwd, List cmd) -> Process
 *
 * 已核对 classes.dex 中 LV1/l.m 的字节码（0x32caec）：
 *   new ProcessBuilder(List) -> directory(context.getFilesDir())
 *   -> environment().clear() + PATH/HOME/TMPDIR/PROOT_* -> start() -> return Process
 * 即：它就是普通的 ProcessBuilder.start()，不会等待进程结束、不会回收 stdin/stdout，
 * 因此对长驻进程同样成立。guestEnv 是通过 `/usr/bin/env K=V ...` 参数传入的，
 * 不受 ProcessBuilder.environment().clear() 影响。
 */
public class CodexShellXX extends Activity {

    static final String TAG = "CodexUI";
    static final String PREFS = "codexui";
    static final String ACP_ID = "acp";

    // ---- 跨 Activity 重建存活的状态（旋屏/回前台不杀 codex-acp）----
    static final Object ACP_LOCK = new Object();
    static AcpSession sAcp;
    static Object sRuntimeRepo;      // Y1/u: owns the proot RuntimeService
    static volatile Object sRuntimeRef; // V1/l: proot launcher
    static volatile CodexShellXX sUi;
    /** exec 的线程池跨 Activity 重建共享：否则旋屏时 shutdownNow 会中断
     *  正在 pump 常驻 node 桥 stdout 的线程。 */
    static ExecutorService sExecPool;

    WebView web;
    Handler ui = new Handler(Looper.getMainLooper());
    final Map<String, Process> running = new ConcurrentHashMap<>();
    Object runtime;                 // LV1/l 实例
    Method mLaunch;                 // m(Map,String,List)Process

    static synchronized ExecutorService execPool() {
        if (sExecPool == null || sExecPool.isShutdown()) sExecPool = Executors.newCachedThreadPool();
        return sExecPool;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        buildWebView();
        resolveRuntime();
        sUi = this;
        web.loadUrl("file:///android_asset/www/index.html");
        Log.i(TAG, "onCreate runtime=" + (runtime != null) + " launcher=" + (mLaunch != null));
    }

    void buildWebView() {
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setDatabaseEnabled(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        try { s.setAllowUniversalAccessFromFileURLs(true); } catch (Throwable ignored) {}
        try { s.setAllowFileAccessFromFileURLs(true); } catch (Throwable ignored) {}

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                    catch (Throwable ignored) {}
                    return true;
                }
                return false;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d(TAG, "console: " + m.message() + " @" + m.lineNumber());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Codex");

        FrameLayout root = new FrameLayout(this);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -1);
        root.addView(web, lp);
        setContentView(root);
    }

    int statusBarPx = -1;
    int getStatusBarHeight() {
        if (statusBarPx >= 0) return statusBarPx;
        int id = getResources().getIdentifier("status_bar_height", "dimen", "android");
        statusBarPx = id > 0 ? getResources().getDimensionPixelSize(id) : 0;
        return statusBarPx;
    }

    /** 反射找到原 App 的 proot 运行时。找不到也不影响 UI 起来。 */
    void resolveRuntime() {
        try {
            Object app = getApplication();
            Method a = app.getClass().getMethod("a");
            Object box = a.invoke(app);                 // J1/a
            Object candidate = null;

            // This APK keeps the proot runtime one level deeper than the old
            // handoff assumed: J1/a.e is the app repository (Y1/u), and its .e
            // is the LV1/l proot runtime. J1/a.f is a ViewModel with a same-named
            // m(...) method, so selecting f produces "Y1.u cannot be cast to File".
            try {
                Object repository = box.getClass().getField("e").get(box);
                sRuntimeRepo = repository;
                candidate = repository.getClass().getField("e").get(repository);
                candidate.getClass().getMethod("e").invoke(candidate);
            } catch (Throwable ignored) {
                candidate = null;
            }

            if (candidate == null) {
                candidate = box.getClass().getField("f").get(box);
            }
            runtime = candidate;
            sRuntimeRef = candidate;

            for (Method mm : runtime.getClass().getMethods()) {
                if (!mm.getName().equals("m")) continue;
                Class<?>[] p = mm.getParameterTypes();
                if (p.length == 3 && p[0] == Map.class && p[1] == String.class && p[2] == List.class) {
                    mLaunch = mm; break;
                }
            }
            Log.i(TAG, "runtime=" + (runtime != null) + " launcher=" + (mLaunch != null)
                    + " class=" + (runtime == null ? "null" : runtime.getClass().getName()));
        } catch (Throwable t) {
            Log.e(TAG, "resolveRuntime failed: " + t);
        }
    }

    // ------------------------------------------------------------------ 桥

    class Bridge {

        @JavascriptInterface
        public String info() {
            JSONObject o = new JSONObject();
            try {
                o.put("runtime", runtime != null);
                o.put("launcher", mLaunch != null);
                o.put("engine", engine());
                o.put("pkg", getPackageName());
                o.put("root", guestRoot());
                AcpSession s = sAcp;
                o.put("acp", s != null && s.ready);
                o.put("acpSupported", mLaunch != null);
                o.put("version", "0.3.3");
            } catch (Throwable ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public String getEngine() { return engine(); }

        @JavascriptInterface
        public boolean setEngine(String name) {
            if (!name.equals("codex") && !name.equals("antigravity") && !name.equals("both")) return false;
            try {
                File f = new File(hostRoot(), ".codex-mobile/engine");
                File p = f.getParentFile();
                if (p != null && !p.exists()) p.mkdirs();
                OutputStream os = new FileOutputStream(f);
                os.write(name.getBytes("UTF-8"));
                os.close();
                return true;
            } catch (Throwable t) {
                Log.e(TAG, "setEngine: " + t);
                return false;
            }
        }

        /** 启动持久 ACP 会话；可重复调用，内部幂等。 */
        @JavascriptInterface
        public String acpStart() {
            if (mLaunch == null || runtime == null) {
                emit(ACP_ID, "acp_error", "运行时未就绪：反射没找到 proot 启动器（runtime/launcher=false）。看 logcat -s CodexUI:V");
                return "unsupported";
            }
            AcpSession s = ensureAcp();
            if (s == null) return "unsupported";
            s.start();
            if (s.ready) return "ready";
            return "starting";
        }

        /** 发送一条用户消息；返回请求 id，或 "queued"（引擎尚未就绪时按序排队）。 */
        @JavascriptInterface
        public String acpPrompt(String text) {
            if (mLaunch == null || runtime == null) {
                emit(ACP_ID, "acp_error", "运行时未就绪：反射没找到 proot 启动器（runtime/launcher=false）");
                return "-1";
            }
            AcpSession s = ensureAcp();
            if (s == null) return "-1";
            return s.prompt(text);
        }

        /** 主动关闭 ACP 进程（新对话/退出时调用）。 */
        @JavascriptInterface
        public void acpStop() {
            AcpSession s;
            synchronized (ACP_LOCK) { s = sAcp; sAcp = null; }
            if (s != null) s.stop();
        }

        @JavascriptInterface
        public String acpState() {
            JSONObject o = new JSONObject();
            try {
                AcpSession s = sAcp;
                o.put("supported", mLaunch != null && runtime != null);
                o.put("ready", s != null && s.ready);
                o.put("starting", s != null && s.starting);
                o.put("closed", s == null || s.closed);
                o.put("sessionId", s == null ? "" : s.sessionId);
                o.put("queued", s == null ? 0 : s.queuedCount());
                o.put("lastError", s == null ? "" : s.lastError);
            } catch (Throwable ignored) {}
            return o.toString();
        }

        /** 异步跑一条 shell：立即返回 id，输出分批回推 */
        @JavascriptInterface
        public String exec(String cmd) {
            final String id = UUID.randomUUID().toString().substring(0, 8);
            execPool().execute(() -> {
                StringBuilder all = new StringBuilder();
                try {
                    List<String> argv = new ArrayList<>();
                    argv.add("/bin/bash");
                    argv.add("-lc");
                    argv.add(cmd);

                    Map<String, String> env = new HashMap<>();
                    env.put("HOME", "/root");
                    env.put("PATH", "/root/.codex-mobile/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
                    env.put("TERM", "xterm-256color");
                    env.put("LANG", "C.UTF-8");

                    Process p = launchProc(runtime, mLaunch, env, "/root", argv);
                    running.put(id, p);
                    emit(id, "start", cmd);

                    BufferedReader er = new BufferedReader(new InputStreamReader(p.getErrorStream(), StandardCharsets.UTF_8));
                    BufferedReader or = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
                    Thread te = pump(id, er);
                    te.start();
                    String line;
                    while ((line = or.readLine()) != null) {
                        emit(id, "out", line);
                    }
                    te.join();
                    int code = p.waitFor();
                    running.remove(id);
                    emit(id, "exit", String.valueOf(code));
                } catch (Throwable t) {
                    running.remove(id);
                    emit(id, "error", String.valueOf(t));
                    emit(id, "exit", "-1");
                }
            });
            return id;
        }

        Thread pump(String id, BufferedReader r) {
            Thread t = new Thread(() -> {
                try {
                    String line;
                    while ((line = r.readLine()) != null) emit(id, "err", line);
                } catch (Throwable ignored) {}
            });
            t.setDaemon(true);
            t.setName("exec-err-" + id);
            return t;
        }

        @JavascriptInterface
        public void kill(String id) {
            Process p = running.remove(id);
            if (p != null) { try { p.destroy(); } catch (Throwable ignored) {} }
        }

        @JavascriptInterface
        public String prefs(String key, String value) {
            SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
            if (value == null) return sp.getString(key, null);
            sp.edit().putString(key, value).apply();
            return value;
        }

        @JavascriptInterface
        public void log(String msg) { Log.d(TAG, msg); }
    }

    // ------------------------------------------------------------------ ACP

    static void ensureRuntime() throws Exception {
        if (sRuntimeRepo != null) {
            try {
                sRuntimeRepo.getClass().getMethod("a").invoke(sRuntimeRepo);
            } catch (Throwable t) {
                Log.w(TAG, "start RuntimeService: " + t);
            }
        }
        if (runtime() == null) return;
        Method ready = runtime().getClass().getMethod("e");
        for (int i = 0; i < 180; i++) {
            Object ok = ready.invoke(runtime());
            if (Boolean.TRUE.equals(ok)) return;
            Thread.sleep(1000);
        }
        throw new IllegalStateException("Ubuntu 运行时尚未安装或 native 二进制未解压");
    }

    static Object runtime() {
        return sRuntimeRef;
    }

    static Process launchProc(Object runtime, Method mLaunch, Map<String, String> env,
                              String cwd, List<String> argv) throws Exception {
        if (mLaunch != null && runtime != null) {
            try {
                return (Process) mLaunch.invoke(runtime, env, cwd, argv);
            } catch (InvocationTargetException ite) {
                Throwable c = ite.getCause();
                if (c instanceof Exception) throw (Exception) c;
                throw ite;
            }
        }
        ProcessBuilder pb = new ProcessBuilder(argv);
        pb.environment().putAll(env);
        pb.directory(new File(cwd));
        return pb.start();
    }

    AcpSession ensureAcp() {
        synchronized (ACP_LOCK) {
            // 上一次启动失败/被 stop 的实例已经 shutdown，丢弃后重建，保证可重试
            if (sAcp != null && sAcp.closed) sAcp = null;
            if (sAcp == null) sAcp = new AcpSession(getApplicationContext(), runtime, mLaunch);
            return sAcp;
        }
    }

    /**
     * 一个持久 codex-acp 子进程 + ACP JSON-RPC 行协议。
     *
     * 线程模型：
     *  - reader 线程独占 stdout，按 id 分发响应；agent 发来的请求在 reader 线程内应答。
     *  - 所有写操作经 ioLock 串行化（ACP 是按行解析的，半行写会破坏协议）。
     *  - 每个 prompt 一个等待任务，超时/断连都能被唤醒，不会永久占线程。
     */
    static final class AcpSession {

        static final String POLICY_ALWAYS = "allow_always";
        static final String POLICY_ONCE = "allow_once";
        static final String POLICY_REJECT = "reject";

        final Object lock = new Object();       // 生命周期状态
        final Object ioLock = new Object();     // stdin 写入
        final Map<Integer, Pending> pending = new ConcurrentHashMap<>();
        final List<String> queue = new ArrayList<>();
        final AtomicInteger nextId = new AtomicInteger(1);

        final Context appCtx;
        final Object runtime;
        final Method mLaunch;
        final ExecutorService exec = Executors.newCachedThreadPool();

        final long tInit;
        final long tNew;
        final long tPrompt;
        final String permPolicy;

        Process proc;
        BufferedWriter writer;
        BufferedReader reader;
        Thread readerThread;
        Thread errThread;

        volatile boolean starting = false;
        volatile boolean ready = false;
        volatile boolean closed = false;
        volatile String sessionId = "";
        volatile String lastError = "";

        static final class Pending {
            JSONObject response;
            boolean done;
            String failure;
        }

        AcpSession(Context ctx, Object runtime, Method mLaunch) {
            this.appCtx = ctx;
            this.runtime = runtime;
            this.mLaunch = mLaunch;
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            this.tInit = prefLong(sp, "acp_init_timeout_ms", 30L * 1000);
            this.tNew = prefLong(sp, "acp_new_timeout_ms", 60L * 1000);
            this.tPrompt = prefLong(sp, "acp_prompt_timeout_ms", 30L * 60 * 1000);
            String p = sp.getString("acp_permission_policy", POLICY_ALWAYS);
            this.permPolicy = (POLICY_ONCE.equals(p) || POLICY_REJECT.equals(p)) ? p : POLICY_ALWAYS;
            Log.i(TAG, "AcpSession init=" + tInit + " new=" + tNew + " prompt=" + tPrompt + " perm=" + permPolicy);
        }

        static long prefLong(SharedPreferences sp, String key, long def) {
            try {
                String v = sp.getString(key, null);
                if (v == null || v.trim().isEmpty()) return def;
                long n = Long.parseLong(v.trim());
                return n > 0 ? n : def;
            } catch (Throwable t) { return def; }
        }

        int queuedCount() { synchronized (lock) { return queue.size(); } }

        void start() {
            if (!beginStart()) {
                if (closed) { lastError = "会话已关闭，请先 acpStop 再 acpStart"; }
                return;
            }
            spawnBoot();
        }

        boolean beginStart() {
            synchronized (lock) {
                if (closed || starting || ready) return false;
                starting = true;
                return true;
            }
        }

        void spawnBoot() {
            emit(ACP_ID, "acp_status", "正在启动 Codex 引擎…");
            exec.execute(() -> {
                try {
                    boot();
                } catch (Throwable t) {
                    boolean wasClosed;
                    synchronized (lock) { starting = false; ready = false; wasClosed = closed; }
                    lastError = String.valueOf(t);
                    Log.e(TAG, "ACP start failed: " + t, t);
                    if (!wasClosed) emit(ACP_ID, "acp_error", "启动失败: " + t);
                    failAll("引擎启动失败: " + t);
                    closeQuietly();
                }
            });
        }

        void boot() throws Exception {
            Map<String, String> env = new HashMap<>();
            env.put("HOME", "/root");
            env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
            env.put("TERM", "xterm-256color");
            env.put("LANG", "C.UTF-8");

            List<String> argv = new ArrayList<>();
            argv.add("/bin/bash");
            argv.add("-lc");
            argv.add("exec agy acp --message-streaming --dangerously-skip-permissions");

            ensureRuntime();
            Process p = launchProc(runtime, mLaunch, env, "/root", argv);
            synchronized (lock) {
                if (closed) {
                    try { p.destroy(); } catch (Throwable ignored) {}
                    throw new IllegalStateException("会话已关闭");
                }
                proc = p;
                writer = new BufferedWriter(new OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8));
                reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
            }
            startReader();
            startErrReader();

            JSONObject init = request("initialize", initializeParams(), tInit);
            int protocol = init.optInt("protocolVersion", -1);
            if (protocol < 1) throw new IllegalStateException("ACP protocolVersion=" + protocol);

            JSONObject created = request("session/new", newSessionParams(), tNew);
            String sid = created.optString("sessionId", "");
            if (sid.isEmpty()) throw new IllegalStateException("session/new 未返回 sessionId");
            sessionId = sid;

            synchronized (lock) { starting = false; ready = true; }
            lastError = "";
            emit(ACP_ID, "acp_ready", init.toString());
            Log.i(TAG, "ACP ready session=" + sid);

            drainQueue();
        }

        /** 启动期间排队的 prompt，按 FIFO 全部发出（原实现只发第一条）。 */
        void drainQueue() {
            while (true) {
                String next;
                synchronized (lock) {
                    if (queue.isEmpty() || !ready || closed) return;
                    next = queue.remove(0);
                }
                sendPrompt(next);
            }
        }

        JSONObject initializeParams() throws Exception {
            JSONObject params = new JSONObject();
            params.put("protocolVersion", 1);

            JSONObject fs = new JSONObject();
            fs.put("readTextFile", false);
            fs.put("writeTextFile", false);
            JSONObject auth = new JSONObject();
            auth.put("terminal", false);
            JSONObject caps = new JSONObject();
            caps.put("fs", fs);
            caps.put("terminal", false);
            caps.put("auth", auth);
            params.put("clientCapabilities", caps);

            JSONObject info = new JSONObject();
            info.put("name", "Codex Mobile");
            info.put("version", "0.3.3");
            params.put("clientInfo", info);
            return params;
        }

        JSONObject newSessionParams() throws Exception {
            JSONObject params = new JSONObject();
            params.put("cwd", "/root");
            params.put("mcpServers", new JSONArray());
            return params;
        }

        JSONObject promptParams(String text) throws Exception {
            JSONObject params = new JSONObject();
            params.put("sessionId", sessionId);
            JSONArray prompt = new JSONArray();
            JSONObject block = new JSONObject();
            block.put("type", "text");
            block.put("text", text);
            prompt.put(block);
            params.put("prompt", prompt);
            return params;
        }

        void startReader() {
            readerThread = new Thread(() -> {
                try {
                    BufferedReader r;
                    synchronized (lock) { r = reader; }
                    if (r == null) return;
                    String line;
                    while ((line = r.readLine()) != null) {
                        if (line.isEmpty()) continue;
                        if (line.length() > 4 * 1024 * 1024) {
                            Log.w(TAG, "ACP oversize line dropped: " + line.length());
                            continue;
                        }
                        JSONObject msg;
                        try { msg = new JSONObject(line); }
                        catch (Throwable bad) { Log.w(TAG, "ACP non-JSON: " + line); continue; }
                        dispatch(msg);
                    }
                } catch (Throwable t) {
                    if (!closed) Log.w(TAG, "ACP reader stopped: " + t);
                } finally {
                    onReaderExit();
                }
            });
            readerThread.setDaemon(true);
            readerThread.setName("acp-reader");
            readerThread.start();
        }

        void startErrReader() {
            errThread = new Thread(() -> {
                try {
                    Process p;
                    synchronized (lock) { p = proc; }
                    if (p == null) return;
                    BufferedReader er = new BufferedReader(new InputStreamReader(p.getErrorStream(), StandardCharsets.UTF_8));
                    String line;
                    while ((line = er.readLine()) != null) Log.d(TAG, "acp stderr: " + line);
                } catch (Throwable ignored) {}
            });
            errThread.setDaemon(true);
            errThread.setName("acp-stderr");
            errThread.start();
        }

        void dispatch(JSONObject msg) {
            String method = msg.optString("method", "");
            boolean hasId = msg.has("id");
            if (!method.isEmpty()) {
                if (hasId) { handleAgentRequest(msg); return; }
                if ("session/update".equals(method)) {
                    JSONObject params = msg.optJSONObject("params");
                    if (params != null) emit(ACP_ID, "acp_update", params.toString());
                }
                return;
            }
            if (!hasId) return;
            int id;
            try { id = msg.getInt("id"); } catch (Throwable t) { return; }
            Pending p = pending.remove(id);
            if (p == null) return;
            synchronized (p) {
                p.response = msg;
                p.done = true;
                p.notifyAll();
            }
        }

        void onReaderExit() {
            boolean wasReady;
            synchronized (lock) { wasReady = ready; ready = false; starting = false; }
            if (!closed) {
                failAll("Codex 引擎连接已断开");
                if (wasReady) {
                    lastError = "引擎进程已退出";
                    emit(ACP_ID, "acp_error", "Codex 引擎进程已退出（看 logcat -s CodexUI:V 的 acp stderr）");
                }
            }
        }

        JSONObject request(String method, JSONObject params, long timeoutMs) throws Exception {
            int id = nextId.getAndIncrement();
            Pending p = new Pending();
            pending.put(id, p);
            JSONObject req = new JSONObject();
            req.put("jsonrpc", "2.0");
            req.put("id", id);
            req.put("method", method);
            req.put("params", params);
            try {
                writeLine(req.toString());
            } catch (Throwable t) {
                pending.remove(id);
                throw new IllegalStateException("写入 ACP 失败: " + t);
            }

            synchronized (p) {
                long deadline = System.currentTimeMillis() + timeoutMs;
                while (!p.done) {
                    long left = deadline - System.currentTimeMillis();
                    if (left <= 0) break;
                    try { p.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
                }
            }
            pending.remove(id);
            if (!p.done) throw new IllegalStateException("ACP 请求超时: " + method + " (" + timeoutMs + "ms)");
            if (p.failure != null) throw new IllegalStateException(p.failure);
            if (p.response.has("error")) {
                throw new IllegalStateException("ACP " + method + " 错误: " + errorText(p.response.opt("error")));
            }
            JSONObject result = p.response.optJSONObject("result");
            return result == null ? new JSONObject() : result;
        }

        void handleAgentRequest(JSONObject msg) {
            try {
                String method = msg.optString("method");
                JSONObject params = msg.optJSONObject("params");
                JSONObject response = new JSONObject();
                response.put("jsonrpc", "2.0");
                response.put("id", msg.get("id"));

                if ("session/request_permission".equals(method)) {
                    response.put("result", permissionOutcome(params));
                } else {
                    JSONObject err = new JSONObject();
                    err.put("code", -32601);
                    err.put("message", "Codex Mobile 不支持的 ACP 客户端方法: " + method);
                    response.put("error", err);
                }
                writeLine(response.toString());
            } catch (Throwable t) {
                Log.w(TAG, "handleAgentRequest: " + t);
            }
        }

        /**
         * 默认策略 allow_always：--sandbox=danger-full-access 下等价于全放行，
         * 属于危险默认，可用 prefs 键 acp_permission_policy=allow_once|reject 收紧。
         */
        JSONObject permissionOutcome(JSONObject params) throws Exception {
            String pick = null;
            String title = "";
            JSONArray options = params == null ? null : params.optJSONArray("options");
            JSONObject toolCall = params == null ? null : params.optJSONObject("toolCall");
            if (toolCall != null) title = toolCall.optString("title", "");

            if (!POLICY_REJECT.equals(permPolicy) && options != null) {
                String want = POLICY_ONCE.equals(permPolicy) ? "allow_once" : "allow_always";
                for (int i = 0; i < options.length(); i++) {
                    JSONObject option = options.optJSONObject(i);
                    if (option == null) continue;
                    if (want.equals(option.optString("kind", ""))) {
                        pick = option.optString("optionId", "");
                        if (!pick.isEmpty()) break;
                        pick = null;
                    }
                }
                // 策略对应的 kind 不存在时，退到任意 allow_*，避免把正常工具调用全部拒掉
                if (pick == null) {
                    for (int i = 0; i < options.length(); i++) {
                        JSONObject option = options.optJSONObject(i);
                        if (option == null) continue;
                        String kind = option.optString("kind", "");
                        if (kind.startsWith("allow_")) { pick = option.optString("optionId", ""); break; }
                    }
                }
            }

            JSONObject outcome = new JSONObject();
            if (pick != null && !pick.isEmpty()) {
                outcome.put("outcome", "selected");
                outcome.put("optionId", pick);
                Log.i(TAG, "ACP permission allow (" + permPolicy + "): " + title);
            } else {
                outcome.put("outcome", "cancelled");
                Log.i(TAG, "ACP permission denied (" + permPolicy + "): " + title);
            }
            JSONObject result = new JSONObject();
            result.put("outcome", outcome);
            return result;
        }

        String prompt(String text) {
            boolean needBoot = false;
            boolean queued = false;
            synchronized (lock) {
                if (closed) {
                    lastError = "会话已关闭";
                    return "-1";
                }
                if (!ready) {
                    queue.add(text);
                    queued = true;
                    if (!starting) { starting = true; needBoot = true; }
                    Log.i(TAG, "ACP prompt queued (" + queue.size() + ")");
                }
            }
            if (needBoot) spawnBoot();
            if (queued) return "queued";
            return sendPrompt(text);
        }

        String sendPrompt(final String text) {
            final int id = nextId.getAndIncrement();
            final Pending p = new Pending();
            pending.put(id, p);
            try {
                JSONObject req = new JSONObject();
                req.put("jsonrpc", "2.0");
                req.put("id", id);
                req.put("method", "session/prompt");
                req.put("params", promptParams(text));
                writeLine(req.toString());
            } catch (Throwable t) {
                pending.remove(id);
                emit(ACP_ID, "acp_error", "发送失败: " + t);
                return "-1";
            }

            exec.execute(() -> awaitPrompt(id, p));
            return String.valueOf(id);
        }

        void awaitPrompt(int id, Pending p) {
            synchronized (p) {
                long deadline = System.currentTimeMillis() + tPrompt;
                while (!p.done) {
                    long left = deadline - System.currentTimeMillis();
                    if (left <= 0) break;
                    try { p.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
                }
            }
            pending.remove(id);
            if (!p.done) {
                emit(ACP_ID, "acp_error", "Codex 响应超时（" + Math.max(1, tPrompt / 60000) + " 分钟），可发 acpStop 重置");
                return;
            }
            if (p.failure != null) { emit(ACP_ID, "acp_error", p.failure); return; }
            if (p.response != null && p.response.has("error")) {
                Object err = p.response.opt("error");
                String msg = errorText(err);
                String hint = authHint(msg, err);
                if (hint != null) emit(ACP_ID, "acp_auth", hint);
                else emit(ACP_ID, "acp_error", "Codex 错误: " + msg);
                return;
            }
            JSONObject result = p.response == null ? null : p.response.optJSONObject("result");
            emit(ACP_ID, "acp_done", result == null ? "{}" : result.toString());
        }

        static String errorText(Object err) {
            if (err == null) return "unknown";
            if (err instanceof JSONObject) {
                JSONObject o = (JSONObject) err;
                String m = o.optString("message", "");
                if (!m.isEmpty()) return m;
            }
            return String.valueOf(err);
        }

        /** 未登录 Codex 时给出可执行的指引，而不是一串 JSON。 */
        static String authHint(String msg, Object err) {
            String blob = (msg + " " + String.valueOf(err)).toLowerCase();
            boolean auth = blob.contains("auth") || blob.contains("login") || blob.contains("log in")
                    || blob.contains("401") || blob.contains("unauthorized") || blob.contains("not logged");
            if (!auth) return null;
            return "Codex 未登录。请在 App 的终端里执行：\n\ncodex login\n\n"
                    + "按提示完成设备码/浏览器授权，再回来说话。\n\n原始错误：" + msg;
        }

        void failAll(String reason) {
            for (Integer key : new ArrayList<>(pending.keySet())) {
                Pending p = pending.remove(key);
                if (p == null) continue;
                synchronized (p) { p.failure = reason; p.done = true; p.notifyAll(); }
            }
        }

        void writeLine(String line) throws Exception {
            synchronized (ioLock) {
                if (closed) throw new IllegalStateException("ACP 会话已关闭");
                if (writer == null) throw new IllegalStateException("ACP 未启动");
                writer.write(line);
                writer.write("\n");
                writer.flush();
            }
        }

        void stop() {
            closeQuietly();
            emit(ACP_ID, "acp_status", "Codex 引擎已停止");
        }

        void closeQuietly() {
            synchronized (lock) { closed = true; ready = false; starting = false; }
            synchronized (ioLock) {
                if (writer != null) { try { writer.close(); } catch (Throwable ignored) {} writer = null; }
            }
            synchronized (lock) {
                if (proc != null) { try { proc.destroy(); } catch (Throwable ignored) {} proc = null; }
            }
            failAll("Codex 引擎已停止");
            exec.shutdown();
        }
    }

    /** 事件回推：JS 侧挂 window.onNative(id, kind, text) */
    static void emit(String id, String kind, String text) {
        CodexShellXX uiRef = sUi;
        if (uiRef == null) {
            Log.d(TAG, "emit(drop, no ui): " + kind);
            return;
        }
        final String js = "window.onNative(" + JSONObject.quote(id) + ","
                + JSONObject.quote(kind) + "," + JSONObject.quote(text) + ")";
        uiRef.ui.post(() -> {
            WebView w = uiRef.web;
            if (w == null) return;
            try { w.evaluateJavascript(js, null); } catch (Throwable ignored) {}
        });
    }

    String engine() {
        try {
            File f = new File(hostRoot(), ".codex-mobile/engine");
            if (!f.exists()) return "codex";
            byte[] b = new byte[(int) f.length()];
            java.io.FileInputStream in = new java.io.FileInputStream(f);
            in.read(b); in.close();
            String s = new String(b, "UTF-8").trim();
            return s.isEmpty() ? "codex" : s;
        } catch (Throwable t) { return "codex"; }
    }

    /** App 私有目录（rootfs 所在） */
    String hostRoot() { return getFilesDir().getAbsolutePath(); }
    String guestRoot() { return "/root"; }

    // ------------------------------------------------------------------ 生命周期

    @Override
    public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack(); return true;
        }
        return super.onKeyDown(code, e);
    }

    @Override protected void onDestroy() {
        if (sUi == this) sUi = null;
        // 只有真正退出（返回键/划掉任务）才清理；旋屏等配置变更保留：
        //  - codex-acp 会话（含 sessionId），下次 acpStart 直接复用
        //  - exec 起的常驻进程（HTTP ACP 桥的 node），否则一转屏桥就没了
        if (isFinishing()) {
            synchronized (ACP_LOCK) {
                if (sAcp != null) { sAcp.stop(); sAcp = null; }
            }
            for (Process p : running.values()) { try { p.destroy(); } catch (Throwable ignored) {} }
            running.clear();
            synchronized (CodexShellXX.class) {
                if (sExecPool != null) { sExecPool.shutdownNow(); sExecPool = null; }
            }
        }
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
