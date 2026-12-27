package com.codexmobile.terminalapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.text.InputType;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.method.LinkMovementMethod;
import android.text.style.ClickableSpan;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Antigravity 官方 CLI 的原生登录流程。
 *
 * 只启动 `antigravity login --no-browser`（或 --status）的隐藏子进程：
 * - 从 stdout/stderr 两路读经校验的 Google https 授权 URL（去重），原样给用户点击；
 * - 用户把授权码粘贴到原生输入框，原样写到该子进程 stdin（一次，只此一条）；
 * - 授权码不写日志、不进偏好、不传 JS、不进命令行参数；公开事件只有最终结果。
 */
public final class AntigravityLogin {

    public interface ProcessLauncher {
        Process start(boolean checkOnly) throws Exception;
    }

    public interface ResultSink {
        void emit(String json);
    }

    /** 某一次尝试专属的句柄：旧尝试的 UI 回调不会影响新尝试。 */
    public interface Prompt {
        void submitCode(String code);
        void cancel();
        boolean active();
    }

    public interface Ui {
        void showUrl(String url, Prompt prompt);
        void dismiss();
    }

    static final long LOGIN_TIMEOUT_MS = 15L * 60 * 1000;
    static final long CHECK_TIMEOUT_MS = 30L * 1000;

    private static final Pattern URL_RE = Pattern.compile("https?://[^\\s<>\"']+");

    private final ProcessLauncher launcher;
    private final ResultSink sink;
    private final Ui ui;
    private final long loginTimeoutMs;
    private final long checkTimeoutMs;
    private final Object lock = new Object();

    private volatile boolean busy;
    private volatile boolean done;
    private volatile boolean cancelled;
    private volatile Process proc;
    private volatile boolean dialogShown;
    /** 每次 start 递增：旧尝试的线程/超时/回调看到 generation 对不上就直接失效。 */
    private volatile int generation;
    private boolean checking;
    private boolean codeSubmitted;
    private int procGeneration = -1;
    private volatile Thread timeoutThread;

    public AntigravityLogin(ProcessLauncher launcher, ResultSink sink, Ui ui) {
        this(launcher, sink, ui, LOGIN_TIMEOUT_MS, CHECK_TIMEOUT_MS);
    }

    AntigravityLogin(ProcessLauncher launcher, ResultSink sink, Ui ui, long loginTimeoutMs, long checkTimeoutMs) {
        this.launcher = launcher;
        this.sink = sink;
        this.ui = ui;
        this.loginTimeoutMs = loginTimeoutMs;
        this.checkTimeoutMs = checkTimeoutMs;
    }

    /** 与 Codex.antigravityLogin(boolean) 的返回值一致：started | busy | unsupported。 */
    public String start(final boolean checkOnly) {
        final int gen;
        synchronized (lock) {
            if (busy) return "busy";
            gen = ++generation;
            checking = checkOnly;
            busy = true; done = false; cancelled = false; dialogShown = false; codeSubmitted = false;
        }
        try {
            scheduleTimeout(gen, checkOnly);
            Thread t = new Thread(() -> {
                if (checkOnly) runCheck(gen);
                else runLogin(gen);
            }, "antigravity-login");
            t.setDaemon(true);
            t.start();
            return "started";
        } catch (Throwable t) {
            finish(gen, false, checkOnly, false, "无法启动登录");
            return "unsupported";
        }
    }

    private void runCheck(final int gen) {
        Process p = null;
        try {
            p = launcher.start(true);
            synchronized (lock) {
                if (gen != generation || done || cancelled) { try { p.destroy(); } catch (Throwable ignored) {} return; }
                proc = p; procGeneration = gen;
            }
            final InputStream in = p.getInputStream();
            final InputStream er = p.getErrorStream();
            Thread td1 = drainAsync(in), td2 = drainAsync(er);
            boolean fin = p.waitFor(checkTimeoutMs, TimeUnit.MILLISECONDS);
            if (!fin) {
                try { p.destroy(); } catch (Throwable ignored) {}
                finish(gen, false, true, false, "检查登录状态超时");
                td1.join(500); td2.join(500);
                return;
            }
            td1.join(500); td2.join(500);
            finish(gen, p.exitValue() == 0, true, false, p.exitValue() == 0 ? null : "未登录或状态检查失败");
        } catch (Throwable t) {
            finish(gen, false, true, false, "无法检查登录状态");
        }
    }

    private void runLogin(final int gen) {
        try {
            final Process p = launcher.start(false);
            synchronized (lock) {
                if (gen != generation || done || cancelled) { try { p.destroy(); } catch (Throwable ignored) {} return; }
                proc = p; procGeneration = gen;
            }
            Thread out = pump(gen, p.getInputStream());
            Thread err = pump(gen, p.getErrorStream());
            out.start(); err.start();


            int code = p.waitFor();
            out.join(2000); err.join(2000);
            if (code == 0) finish(gen, true, false, false, null);
            else finish(gen, false, false, false, "登录未完成");
        } catch (Throwable t) {
            finish(gen, false, false, false, "无法启动 Antigravity 登录");
        }
    }

    /** 逐块读一个流（不要求换行）：跨块拼出的文本里找经校验的 URL，去重后展示。 */
    private Thread pump(final int gen, final InputStream in) {
        Thread t = new Thread(() -> {
            try {
                byte[] buf = new byte[4096];
                StringBuilder acc = new StringBuilder();
                int n;
                while ((n = in.read(buf)) > 0) {
                    acc.append(new String(buf, 0, n, StandardCharsets.UTF_8));
                    if (acc.length() > 32768) acc.delete(0, acc.length() - 16384);
                    String u = findAuthUrl(acc.toString(), false);
                    if (u != null) {
                        tryShow(gen, u);
                        acc.setLength(0);
                    }
                }
                String tail = findAuthUrl(acc.toString(), true);
                if (tail != null) tryShow(gen, tail);
            } catch (Throwable ignored) {}
        }, "antigravity-login-pump");
        t.setDaemon(true);
        return t;
    }

    private void tryShow(int gen, String url) {
        synchronized (lock) {
            if (gen != generation || done || dialogShown) return;
            dialogShown = true;
        }
        if (!isGoogleAuthUrl(url)) return;
        try { if (ui != null) ui.showUrl(url, promptFor(gen)); } catch (Throwable ignored) {}
    }

    private Prompt promptFor(final int gen) {
        return new Prompt() {
            @Override public void submitCode(String code) { AntigravityLogin.this.submitCode(gen, code); }
            @Override public void cancel() { AntigravityLogin.this.cancel(gen); }
            @Override public boolean active() { synchronized (lock) { return gen == generation && busy && !done; } }
        };
    }

    private Thread drainAsync(final InputStream in) {
        Thread t = new Thread(() -> {
            try { byte[] b = new byte[4096]; while (in.read(b) > 0) { /* discard */ } }
            catch (Throwable ignored) {}
        }, "antigravity-login-drain");
        t.setDaemon(true);
        t.start();
        return t;
    }

    // Start before launching the process so a hung launcher is also bounded.
    private void scheduleTimeout(final int gen, final boolean checkOnly) {
        Thread t = new Thread(() -> {
            try { Thread.sleep(checkOnly ? checkTimeoutMs : loginTimeoutMs); }
            catch (InterruptedException ignored) { return; }
            finish(gen, false, checkOnly, false, checkOnly ? "检查登录状态超时" : "登录超时");
        }, "antigravity-login-timeout");
        t.setDaemon(true);
        synchronized (lock) {
            if (gen != generation || done) return;
            timeoutThread = t;
            t.start();
        }
    }

    /** 用户在原生输入框提交授权码：只写到 CLI 的 stdin，且每次尝试只允许一次。 */
    void submitCode(int gen, String code) {
        if (code == null) return;
        String c = code.trim();
        if (!validCode(c)) return;
        final Process p;
        synchronized (lock) {
            if (gen != generation || done || codeSubmitted || procGeneration != gen || proc == null) return;
            codeSubmitted = true;
            p = proc;
        }
        try {
            OutputStream os = p.getOutputStream();
            os.write((c + "\n").getBytes(StandardCharsets.UTF_8));
            os.flush();
        } catch (Throwable t) {
            finish(gen, false, false, false, "无法提交授权码");
        }
    }

    static boolean validCode(String code) {
        return !code.isEmpty() && code.length() <= 4096 && code.indexOf('\r')<0 && code.indexOf('\n')<0;
    }

    public void cancel() { cancel(generation); }

    void cancel(int gen) {
        final boolean checkOnly;
        synchronized (lock) { checkOnly=checking; }
        finish(gen,false,checkOnly,true,null);
    }

    private void finish(int gen, boolean ok, boolean checkOnly, boolean wasCancelled, String error) {
        final Thread timer;
        final Process p;
        synchronized (lock) {
            if (gen != generation || done || !busy) return;
            done = true;
            cancelled = wasCancelled;
            timer = timeoutThread; timeoutThread = null;
            p = proc; proc = null; procGeneration = -1;
        }
        if (timer != null && timer != Thread.currentThread()) timer.interrupt();
        if (!ok && p != null) {
            try { p.destroy(); } catch (Throwable ignored) {}
            try { if (p.isAlive()) p.destroyForcibly(); } catch (Throwable ignored) {}
        }
        // Queue the old dialog's dismissal before another attempt can show a new one.
        try { if (ui != null && !checkOnly) ui.dismiss(); } catch (Throwable ignored) {}
        synchronized (lock) { busy=false; }
        try { if (sink != null) sink.emit(resultJson(ok, checkOnly, wasCancelled, error)); } catch (Throwable ignored) {}
    }

    static String resultJson(boolean ok, boolean checkOnly, boolean cancelled, String error) {
        StringBuilder sb = new StringBuilder("{\"ok\":").append(ok)
                .append(",\"checkOnly\":").append(checkOnly);
        if (cancelled) sb.append(",\"cancelled\":true");
        if (error != null && !error.isEmpty()) sb.append(",\"error\":").append(quote(error));
        return sb.append("}").toString();
    }

    private static String quote(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c == '\n') b.append("\\n");
            else if (c == '\r') b.append("\\r");
            else if (c == '\t') b.append("\\t");
            else if (c < 32) b.append(String.format(java.util.Locale.US, "\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    /** 从一段 CLI 输出中找出第一个经校验的 Google https 授权 URL（视为已到 EOF）。 */
    public static String findAuthUrl(String text) { return findAuthUrl(text, true); }

    /**
     * 同前，但只在 URL 末尾有分隔符（空白/< > " ' ) ]）或 eof=true 且到文本末尾时才接受，
     * 避免把跨块读取时截断的前半截 URL（它本身就是合法的 https 地址）当成完整地址。
     */
    public static String findAuthUrl(String text, boolean eof) {
        if (text == null) return null;
        Matcher m = URL_RE.matcher(text);
        while (m.find()) {
            int end = m.end();
            if (end < text.length()) {
                char c = text.charAt(end);
                if (!(Character.isWhitespace(c) || c == '<' || c == '>' || c == '"' || c == '\''
                        || c == ')' || c == ']')) continue;
            } else if (!eof) {
                break;
            }
            String u = m.group();
            while (u.endsWith(".") || u.endsWith(",") || u.endsWith(")")) u = u.substring(0, u.length() - 1);
            if (isGoogleAuthUrl(u)) return u;
        }
        return null;
    }

    /** 只接受 https、默认端口、无 userinfo、host 为 accounts.google.com、路径 /o/oauth2/ 的 URL。 */
    public static boolean isGoogleAuthUrl(String url) {
        if (url == null || url.length() > 4096) return false;
        try {
            URI u = new URI(url);
            if (!"https".equalsIgnoreCase(u.getScheme())) return false;
            if (u.getRawUserInfo() != null) return false;
            if (!"accounts.google.com".equalsIgnoreCase(u.getHost())) return false;
            int port = u.getPort();
            if (port != -1 && port != 443) return false;
            String path = u.getPath();
            if (path == null || !path.startsWith("/o/oauth2/")) return false;
            for (int i = 0; i < url.length(); i++) {
                char c = url.charAt(i);
                if (c <= ' ' || c == 127) return false;
            }
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /** 原生 AlertDialog 的默认界面：链接可点，授权码输入框私密（不保存/不自动填充/不联想）。 */
    public static final class ActivityUi implements Ui {
        private final Activity activity;
        private AlertDialog dialog;

        public ActivityUi(Activity activity) { this.activity = activity; }

        @Override public void showUrl(final String url, final Prompt prompt) {
            if (!isGoogleAuthUrl(url)) return;
            activity.runOnUiThread(() -> {
                try {
                    if (!prompt.active() || activity.isFinishing() || activity.isDestroyed() || (dialog != null && dialog.isShowing())) return;
                    LinearLayout box = new LinearLayout(activity);
                    box.setOrientation(LinearLayout.VERTICAL);
                    int pad = (int) (activity.getResources().getDisplayMetrics().density * 20);
                    box.setPadding(pad, pad, pad, 0);
                    TextView tv = new TextView(activity);
                    tv.setText("请完成 Google 登录（accounts.google.com），然后把授权码粘贴到下面。");
                    box.addView(tv);
                    TextView open = new TextView(activity);
                    SpannableString os = new SpannableString("在浏览器中打开 Google 登录");
                    os.setSpan(new ClickableSpan() {
                        @Override public void onClick(View w) { openAuth(url); }
                        @Override public void updateDrawState(TextPaint ds) {
                            super.updateDrawState(ds); ds.setColor(0xFF0B57D0); ds.setUnderlineText(true);
                        }
                    }, 0, os.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    open.setText(os);
                    open.setMovementMethod(LinkMovementMethod.getInstance());
                    open.setPadding(0, pad / 3, 0, pad / 3);
                    box.addView(open);
                    TextView copy = new TextView(activity);
                    SpannableString cs = new SpannableString("浏览器打不开？点此复制登录链接");
                    cs.setSpan(new ClickableSpan() {
                        @Override public void onClick(View w) { copyAuth(url); }
                        @Override public void updateDrawState(TextPaint ds) {
                            super.updateDrawState(ds); ds.setColor(0xFF0B57D0); ds.setUnderlineText(true);
                        }
                    }, 0, cs.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    copy.setText(cs);
                    copy.setMovementMethod(LinkMovementMethod.getInstance());
                    box.addView(copy);
                    final EditText input = new EditText(activity);
                    input.setHint("粘贴授权码（只提交给本地 Antigravity CLI）");
                    input.setSingleLine(true);
                    input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
                    input.setSaveEnabled(false);
                    input.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
                    try { input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO); } catch (Throwable ignored) {}
                    box.addView(input);
                    android.widget.ScrollView scroll = new android.widget.ScrollView(activity);
                    scroll.setFillViewport(true);
                    scroll.addView(box);
                    final AlertDialog d = new AlertDialog.Builder(activity)
                            .setTitle("登录 Antigravity")
                            .setView(scroll)
                            .setPositiveButton("提交", null)
                            .setNegativeButton("取消", (dd, w) -> prompt.cancel())
                            .setOnCancelListener(dd -> prompt.cancel())
                            .create();
                    d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                        String code = input.getText().toString().trim();
                        if (!validCode(code)) { input.setError("请粘贴单行授权码"); return; }
                        d.dismiss();
                        prompt.submitCode(code);
                    }));
                    d.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
                    d.setOnDismissListener(dd -> {input.setText(""); if (dialog == d) dialog = null;});
                    dialog = d;
                    d.show();
                } catch (Throwable ignored) { prompt.cancel(); }
            });
        }

        private void openAuth(String url) {
            if (!isGoogleAuthUrl(url)) return;
            try { activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (Throwable t) {
                try {
                    android.widget.Toast.makeText(activity,
                            "未找到可用浏览器。请复制登录链接，在浏览器里打开。",
                            android.widget.Toast.LENGTH_LONG).show();
                } catch (Throwable ignored) {}
            }
        }

        private void copyAuth(String url) {
            try {
                android.content.ClipboardManager cm =
                        (android.content.ClipboardManager) activity.getSystemService("clipboard");
                if (cm != null) cm.setPrimaryClip(android.content.ClipData.newPlainText("Google 登录链接", url));
                android.widget.Toast.makeText(activity, "已复制登录链接", android.widget.Toast.LENGTH_SHORT).show();
            } catch (Throwable ignored) {}
        }

        @Override public void dismiss() {
            activity.runOnUiThread(() -> {
                try { if (dialog != null && dialog.isShowing()) dialog.dismiss(); } catch (Throwable ignored) {}
            });
        }
    }
}
