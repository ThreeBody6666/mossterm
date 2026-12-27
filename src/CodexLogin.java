package com.codexmobile.terminalapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Codex 官方 CLI 的 API Key 登录流程。
 *
 * 只在用户提交后启动 `codex login --with-api-key` 隐藏子进程：
 * - API Key 通过原生 FLAG_SECURE 对话框输入，直接写入子进程 stdin 并立即关闭 stdin；
 * - 密钥不写日志、不进偏好、不传 JS、不进命令行参数或终端输出；
 * - 公开回调事件只含结果状态与脱敏后的简短错误提示。
 */
public final class CodexLogin {

    public interface ProcessLauncher {
        Process start() throws Exception;
    }

    public interface ResultSink {
        void emit(String json);
    }

    public interface Prompt {
        void submitKey(String key);
        void cancel();
        boolean active();
    }

    public interface Ui {
        void showApiKeyDialog(Prompt prompt);
        void dismiss();
    }

    static final long LOGIN_TIMEOUT_MS = 30L * 1000;
    private static final int MAX_KEY_LEN = 4096;

    private final ProcessLauncher launcher;
    private final ResultSink sink;
    private final Ui ui;
    private final long timeoutMs;
    private final Object lock = new Object();

    private volatile boolean busy;
    private volatile boolean done;
    private volatile boolean submitted;
    private volatile int generation;
    private volatile Process proc;
    private int procGeneration = -1;
    private volatile Thread timeoutThread;

    public CodexLogin(ProcessLauncher launcher, ResultSink sink, Ui ui) {
        this(launcher, sink, ui, LOGIN_TIMEOUT_MS);
    }

    CodexLogin(ProcessLauncher launcher, ResultSink sink, Ui ui, long timeoutMs) {
        this.launcher = launcher;
        this.sink = sink;
        this.ui = ui;
        this.timeoutMs = timeoutMs;
    }

    /** 与 Codex.codexApiKeyLogin() 的返回值一致：started | busy | unsupported。 */
    public String startApiKey() {
        final int gen;
        synchronized (lock) {
            if (busy) return "busy";
            gen = ++generation;
            busy = true;
            done = false;
            submitted = false;
        }
        try {
            if (ui == null) {
                finish(gen, false, false, "无法打开 API Key 登录窗口");
                return "unsupported";
            }
            ui.showApiKeyDialog(promptFor(gen));
            return "started";
        } catch (Throwable t) {
            finish(gen, false, false, "无法打开 API Key 登录窗口");
            return "unsupported";
        }
    }

    private Prompt promptFor(final int gen) {
        return new Prompt() {
            @Override public void submitKey(String key) { CodexLogin.this.submitKey(gen, key); }
            @Override public void cancel() { CodexLogin.this.cancel(gen); }
            @Override public boolean active() { synchronized (lock) { return gen == generation && busy && !done; } }
        };
    }

    void submitKey(final int gen, final String rawKey) {
        final String key = rawKey == null ? "" : rawKey.trim();
        if (!validApiKey(key)) {
            finish(gen, false, false, "API Key 格式无效");
            return;
        }
        synchronized (lock) {
            if (gen != generation || done || !busy || submitted) return;
            submitted = true;
        }
        scheduleTimeout(gen);
        Thread t = new Thread(() -> runApiKey(gen, key), "codex-login");
        t.setDaemon(true);
        t.start();
    }

    private void runApiKey(final int gen, final String key) {
        final AtomicBoolean invalidKey = new AtomicBoolean();
        final AtomicBoolean missingKey = new AtomicBoolean();
        Process p = null;
        try {
            p = launcher.start();
            synchronized (lock) {
                if (gen != generation || done) {
                    try { p.destroy(); } catch (Throwable ignored) {}
                    return;
                }
                proc = p;
                procGeneration = gen;
            }
            Thread out = drainAndClassify(p.getInputStream(), invalidKey, missingKey);
            Thread err = drainAndClassify(p.getErrorStream(), invalidKey, missingKey);
            try (OutputStream os = p.getOutputStream()) {
                os.write((key + "\n").getBytes(StandardCharsets.UTF_8));
                os.flush();
            } catch (Throwable writeErr) {
                // Keep waiting briefly so CLI stderr/exit code can clarify failures.
            }
            boolean finished = p.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                try { p.destroy(); } catch (Throwable ignored) {}
                finish(gen, false, false, "API Key 登录超时");
                out.join(500);
                err.join(500);
                return;
            }
            out.join(500);
            err.join(500);
            if (p.exitValue() == 0) {
                finish(gen, true, false, null);
            } else if (missingKey.get()) {
                finish(gen, false, false, "未收到 API Key，请重新输入");
            } else if (invalidKey.get()) {
                finish(gen, false, false, "API Key 无效或未授权，请检查后重试");
            } else {
                finish(gen, false, false, "API Key 登录失败，请检查密钥或网络后重试");
            }
        } catch (Throwable t) {
            finish(gen, false, false, "无法启动 Codex 登录");
        }
    }

    private Thread drainAndClassify(final InputStream in,
                                    final AtomicBoolean invalidKey,
                                    final AtomicBoolean missingKey) {
        Thread t = new Thread(() -> {
            try {
                byte[] buf = new byte[4096];
                StringBuilder tail = new StringBuilder();
                int n;
                while ((n = in.read(buf)) > 0) {
                    String chunk = new String(buf, 0, n, StandardCharsets.UTF_8).toLowerCase(Locale.US);
                    if (tail.length() > 512) tail.delete(0, tail.length() - 256);
                    tail.append(chunk);
                    String window = tail.toString();
                    if (window.contains("no api key")) missingKey.set(true);
                    if (window.contains("invalid api key") || window.contains("incorrect api key")
                            || window.contains("unauthorized") || window.contains("401")) {
                        invalidKey.set(true);
                    }
                }
            } catch (Throwable ignored) {}
        }, "codex-login-drain");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private void scheduleTimeout(final int gen) {
        Thread t = new Thread(() -> {
            try { Thread.sleep(timeoutMs); }
            catch (InterruptedException ignored) { return; }
            finish(gen, false, false, "API Key 登录超时");
        }, "codex-login-timeout");
        t.setDaemon(true);
        synchronized (lock) {
            if (gen != generation || done) return;
            timeoutThread = t;
            t.start();
        }
    }

    public void cancel() { cancel(generation); }

    void cancel(int gen) {
        finish(gen, false, true, null);
    }

    private void finish(int gen, boolean ok, boolean wasCancelled, String error) {
        final Thread timer;
        final Process p;
        synchronized (lock) {
            if (gen != generation || done || !busy) return;
            done = true;
            timer = timeoutThread;
            timeoutThread = null;
            p = proc;
            proc = null;
            procGeneration = -1;
        }
        if (timer != null && timer != Thread.currentThread()) timer.interrupt();
        if (!ok && p != null) {
            try { p.destroy(); } catch (Throwable ignored) {}
            try { if (p.isAlive()) p.destroyForcibly(); } catch (Throwable ignored) {}
        }
        try { if (ui != null) ui.dismiss(); } catch (Throwable ignored) {}
        synchronized (lock) { busy = false; }
        try { if (sink != null) sink.emit(resultJson(ok, wasCancelled, error)); } catch (Throwable ignored) {}
    }

    static boolean validApiKey(String key) {
        if (key == null || key.isEmpty() || key.length() > MAX_KEY_LEN) return false;
        for (int i = 0; i < key.length(); i++) {
            char c = key.charAt(i);
            if (c < 0x21 || c > 0x7e) return false;
        }
        return true;
    }

    /** 只接受 https、默认端口、无 userinfo、host 为 auth.openai.com 的官方授权/设备码 URL。 */
    public static boolean isOpenAiAuthUrl(String url) {
        if (url == null || url.length() > 4096) return false;
        try {
            URI u = new URI(url);
            if (!"https".equalsIgnoreCase(u.getScheme())) return false;
            if (u.getRawUserInfo() != null) return false;
            if (!"auth.openai.com".equalsIgnoreCase(u.getHost())) return false;
            int port = u.getPort();
            if (port != -1 && port != 443) return false;
            String path = u.getPath();
            if (path == null || !(path.startsWith("/oauth/") || path.startsWith("/codex/") || path.startsWith("/deviceauth/"))) {
                return false;
            }
            for (int i = 0; i < url.length(); i++) {
                char c = url.charAt(i);
                if (c <= ' ' || c == 127) return false;
            }
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    static String resultJson(boolean ok, boolean cancelled, String error) {
        StringBuilder sb = new StringBuilder("{\"ok\":").append(ok)
                .append(",\"method\":\"api_key\"");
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
            else if (c < 32) b.append(String.format(Locale.US, "\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    /** 原生 FLAG_SECURE 对话框：密钥仅传入隐藏 CLI 子进程 stdin。 */
    public static final class ActivityUi implements Ui {
        private final Activity activity;
        private AlertDialog dialog;

        public ActivityUi(Activity activity) { this.activity = activity; }

        @Override public void showApiKeyDialog(final Prompt prompt) {
            activity.runOnUiThread(() -> {
                try {
                    if (!prompt.active() || activity.isFinishing() || activity.isDestroyed()
                            || (dialog != null && dialog.isShowing())) {
                        return;
                    }
                    int pad = Math.round(activity.getResources().getDisplayMetrics().density * 18);
                    LinearLayout entry = new LinearLayout(activity);
                    entry.setOrientation(LinearLayout.HORIZONTAL);
                    entry.setGravity(Gravity.CENTER_VERTICAL);
                    entry.setPadding(pad, 0, pad, 0);

                    final EditText field = new EditText(activity);
                    field.setSingleLine(true);
                    field.setHint("OpenAI API Key");
                    field.setTextDirection(View.TEXT_DIRECTION_LTR);
                    field.setInputType(InputType.TYPE_CLASS_TEXT
                            | InputType.TYPE_TEXT_VARIATION_PASSWORD
                            | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
                    field.setSaveEnabled(false);
                    field.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                            | EditorInfo.IME_FLAG_NO_EXTRACT_UI
                            | EditorInfo.IME_ACTION_DONE);
                    try { field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS); }
                    catch (Throwable ignored) {}
                    entry.addView(field, new LinearLayout.LayoutParams(0, -2, 1));

                    CheckBox reveal = new CheckBox(activity);
                    reveal.setText("显示");
                    reveal.setContentDescription("显示密钥");
                    reveal.setSaveEnabled(false);
                    reveal.setMinHeight(Math.round(activity.getResources().getDisplayMetrics().density * 48));
                    reveal.setOnCheckedChangeListener((button, visible) -> {
                        int end = field.getSelectionEnd();
                        field.setTransformationMethod(visible ? null : PasswordTransformationMethod.getInstance());
                        if (end >= 0 && end <= field.length()) field.setSelection(end);
                    });
                    entry.addView(reveal);

                    ScrollView scroll = new ScrollView(activity);
                    scroll.setFillViewport(true);
                    scroll.addView(entry);

                    final AlertDialog d = new AlertDialog.Builder(activity)
                            .setTitle("Codex API Key 登录")
                            .setMessage("将通过标准输入把密钥交给本机 codex login --with-api-key，不会出现在命令行、终端输出或网页记录中。\n\n注意：这会按 OpenAI API 计费，而非 ChatGPT 订阅额度。")
                            .setView(scroll)
                            .setPositiveButton("登录", null)
                            .setNegativeButton("取消", (dd, w) -> prompt.cancel())
                            .setOnCancelListener(dd -> prompt.cancel())
                            .create();
                    d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                        String key = field.getText().toString().trim();
                        if (!validApiKey(key)) {
                            field.setError("请输入有效的单行 API Key");
                            return;
                        }
                        d.dismiss();
                        prompt.submitKey(key);
                    }));
                    d.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    d.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
                    d.setOnDismissListener(dd -> { field.setText(""); if (dialog == d) dialog = null; });
                    dialog = d;
                    d.show();
                } catch (Throwable ignored) {
                    prompt.cancel();
                }
            });
        }

        @Override public void dismiss() {
            activity.runOnUiThread(() -> {
                try { if (dialog != null && dialog.isShowing()) dialog.dismiss(); } catch (Throwable ignored) {}
            });
        }
    }
}
