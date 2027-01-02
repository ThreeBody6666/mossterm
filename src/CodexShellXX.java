package com.codexmobile.terminalapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.widget.EditText;
import android.text.InputType;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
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
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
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
 *   AntigravityApplication.a() -> J1/a.e -> Y1/u.e -> LV1/l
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
    static final String CHANNEL_PREFS = "codex_mobile_channels";
    static final Map<String, String> channelKeys = new ConcurrentHashMap<>();
    static final String ACP_ID = "acp";
    static final int REQ_IMPORT_FILES = 4101;
    static final int REQ_EXPORT_FILE = 4102;
    static final int REQ_VOICE_INPUT = 4103;
    static final int REQ_TRANSCRIPT = 4104;
    static final int REQ_PROJECT_ZIP = 4105;
    static final int REQ_NOTIFY = 4106;
    static final int MAX_TRANSCRIPT_BYTES = 1024 * 1024;
    static final int MAX_IMPORT_FILES = 9;
    static final long MAX_IMPORT_TOTAL_BYTES = 64L * 1024 * 1024;
    static final int MAX_SPEAK_CHARS = 20000;
    static final String ALERT_CHANNEL = "codex_turn_alerts";
    static final int CHROME_LIGHT = 0xFFFCFDFB;
    static final int CHROME_DARK = 0xFF121816;
    static final String PREFS_CHROME_MODE = "chrome_mode";
    static final String PREFS_CHROME_TOP = "chrome_top";
    static final String PREFS_CHROME_BOTTOM = "chrome_bottom";

    // ---- 跨 Activity 重建存活的状态（旋屏/回前台不杀 codex-acp）----
    static final Object ACP_LOCK = new Object();
    static volatile AcpSession sAcp;
    /** Live ACP sessions, keyed by connectionId. Always guarded by ACP_LOCK. */
    static final Map<String, AcpSession> sSessions = new LinkedHashMap<>();
    static final int MAX_SEATS = HiveCoordinator.MAX_SEATS;
    static final HiveCoordinator hive = new HiveCoordinator();
    static final Object INSTALL_LOCK = new Object();
    static final Object CODEX_HOST_LOCK = new Object();
    static volatile CodexShellXX sUi;
    static volatile String sFilesDir;
    static volatile android.content.res.AssetManager runtimeAssets;
    /** exec 的线程池跨 Activity 重建共享：否则旋屏时 shutdownNow 会中断
     *  正在 pump 常驻 node 桥 stdout 的线程。 */
    static ExecutorService sExecPool;

    WebView web;
    private Object pendingBack;
    private Runnable unregisterBack;
    private boolean pageBooted;
    private volatile String windowEdges = "[0,0,0,0]";
    Handler ui = new Handler(Looper.getMainLooper());
    private static final String HOME_URL = "file:///android_asset/www/index.html";
    final LaunchGate launch = new LaunchGate();
    private FrameLayout root;
    private android.widget.LinearLayout splash;
    private android.widget.TextView splashBrand;
    private android.widget.TextView splashText;
    private android.widget.Button retryWeb;
    private android.view.View spinner;
    private long createdAt, loadAt;
    private volatile long firstFrameMs = -1, webReadyMs = -1;
    private final Runnable mountWeb = this::startWeb;
    private final Runnable focusRecovery = this::recoverFocus;
    private final Runnable loadExpired = () -> {
        if (launch.loading() && web != null && webReadyMs < 0)
            failedPage("界面加载超时，请重试。");
    };
    final Map<String, Process> running = new ConcurrentHashMap<>();
    final Map<String, Boolean> launching = new ConcurrentHashMap<>();
    volatile String pendingImportCwd;
    volatile String pendingExportName;
    volatile byte[] pendingExportData;
    volatile List<ProjectTransfer.Item> pendingItems;
    volatile boolean pendingArchive;
    volatile String pendingProject,scanId;
    volatile boolean transferring;
    volatile ProjectTransfer.Plan exportPlan;
    volatile boolean pendingTranscript;
    volatile boolean pendingVoice;
    volatile String currentPreview;
    TextToSpeech tts;
    volatile boolean ttsReady = false;
    volatile String pendingSpeak;
    volatile String speechId;
    TurnAlerts alerts;
    AntigravityLogin antigravityLogin;
    VirtualScreenController vscreen;
    final java.util.concurrent.atomic.AtomicReference<ImageTask> imageJob = new java.util.concurrent.atomic.AtomicReference<>();
    final java.util.concurrent.atomic.AtomicBoolean vsStarting = new java.util.concurrent.atomic.AtomicBoolean();
    final DisplayLink.Result displayPermission = granted -> {
        if (sUi==this) emit("vscreen","permission",granted ? "granted" : "denied");
    };
    CodexLogin codexLogin;
    QuotaQuery quotaQuery;
    // Only the UI thread accesses the active dialog and unsaved credentials.
    ChannelRequest channelRequest;
    ChannelDraft channelDraft;
    volatile String chromeMode = "system";
    volatile int chromeTop = CHROME_LIGHT;
    volatile int chromeBottom = CHROME_LIGHT;
    Object runtime;                 // LV1/l 实例
    Object runtimeRepo;             // Y1/u，与此 Activity 的 launcher 成对解析
    Method mLaunch;                 // m(Map,String,List)Process
    String nativeAbi = "", libraryAbi = "", runtimeIssue = "";

    static synchronized ExecutorService execPool() {
        if (sExecPool == null || sExecPool.isShutdown()) sExecPool = Executors.newCachedThreadPool();
        return sExecPool;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createdAt = android.os.SystemClock.elapsedRealtime();
        runtimeAssets = getApplicationContext().getAssets();
        sFilesDir = getFilesDir().getAbsolutePath();
        sUi = this;
        root = new FrameLayout(this);
        configureWindow();
        setContentView(root);
        if (android.os.Build.VERSION.SDK_INT >= 33) unregisterBack = Api33.listen(this);
        loadChromeFromPrefs();
        showSplash(null);
        root.getViewTreeObserver().addOnPreDrawListener(new android.view.ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                root.getViewTreeObserver().removeOnPreDrawListener(this);
                root.post(() -> {
                    if (launch.destroyed) return;
                    firstFrameMs = android.os.SystemClock.elapsedRealtime() - createdAt;
                    launch.frame = true;
                    scheduleWeb();
                });
                return true;
            }
        });
        initAlerts();
    }

    /** Keep the main thread available for Android's first frame and permission window.
     * Only the main thread changes the gate, and each successful claim mounts one WebView. */
    static final class LaunchGate {
        boolean frame, resumed, focused, pending, mounted, destroyed;
        boolean waiting() { return frame && resumed && !mounted && !destroyed; }
        boolean eligible() { return waiting() && focused; }
        boolean loading() { return mounted && resumed && !destroyed; }
        boolean schedule() {
            if (pending || !eligible()) return false;
            pending = true;
            return true;
        }
        boolean claim(boolean activeWindow) {
            boolean accepted = pending && eligible() && activeWindow;
            pending = false;
            if (accepted) mounted = true;
            return accepted;
        }
    }

    void scheduleWeb() {
        ui.removeCallbacks(focusRecovery);
        if (!launch.eligible()) {
            ui.removeCallbacks(mountWeb);
            launch.pending = false;
            if (launch.waiting()) ui.postDelayed(focusRecovery, 2500);
        } else if (launch.schedule()) ui.postDelayed(mountWeb, 250);
    }

    // A system window can take focus between the callback and the delayed task. Do a single
    // foreground recheck, then leave a retry control instead of polling or spinning forever.
    void recoverFocus() {
        if (!launch.waiting() || sUi != this || isFinishing()) return;
        launch.focused = hasWindowFocus();
        if (launch.focused) scheduleWeb();
        else showSplash("正在等待窗口就绪，请先处理系统弹窗。");
    }

    void watchWebLoad() {
        ui.removeCallbacks(loadExpired);
        if (launch.loading() && web != null && webReadyMs < 0) ui.postDelayed(loadExpired, 20000);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        launch.focused = focused;
        if (focused && launch.waiting()) showSplash(null);
        scheduleWeb();
    }

    /** 居中渲染 MossTerm 绿色终端图标（与启动图标一致，纯 Canvas 抗锯齿绘制）。 */
    static final class SplashLogoView extends android.view.View {
        private final android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final android.graphics.RectF rect = new android.graphics.RectF();
        private final android.graphics.Path path = new android.graphics.Path();
        private boolean dark;

        SplashLogoView(android.content.Context ctx) { super(ctx); }
        void setDark(boolean d) { dark = d; invalidate(); }

        @Override protected void onDraw(android.graphics.Canvas c) {
            float w = getWidth(), h = getHeight(), s = Math.min(w, h);
            if (s <= 0) return;
            float ox = (w - s) * 0.5f, oy = (h - s) * 0.5f;
            if (dark) {
                paint.setStyle(android.graphics.Paint.Style.STROKE);
                paint.setStrokeWidth(s * 0.025f);
                paint.setColor(0x558ee7bd);
                rect.set(ox + s * 0.02f, oy + s * 0.02f, ox + s * 0.98f, oy + s * 0.98f);
                c.drawRoundRect(rect, s * 0.24f, s * 0.24f, paint);
            }
            paint.setStyle(android.graphics.Paint.Style.FILL);
            // 外壳
            paint.setColor(0xff0b3329);
            rect.set(ox + s * 0.04f, oy + s * 0.04f, ox + s * 0.96f, oy + s * 0.96f);
            c.drawRoundRect(rect, s * 0.23f, s * 0.23f, paint);
            // 薄荷绿边框
            paint.setColor(0xffa4efd1);
            rect.set(ox + s * 0.10f, oy + s * 0.10f, ox + s * 0.90f, oy + s * 0.90f);
            c.drawRoundRect(rect, s * 0.18f, s * 0.18f, paint);
            // 深绿屏幕区
            paint.setColor(0xff0b3329);
            rect.set(ox + s * 0.17f, oy + s * 0.17f, ox + s * 0.83f, oy + s * 0.70f);
            c.drawRoundRect(rect, s * 0.11f, s * 0.11f, paint);
            // 提示符 >_
            paint.setStyle(android.graphics.Paint.Style.STROKE);
            paint.setColor(0xffa4efd1);
            paint.setStrokeWidth(s * 0.072f);
            paint.setStrokeCap(android.graphics.Paint.Cap.ROUND);
            paint.setStrokeJoin(android.graphics.Paint.Join.ROUND);
            path.reset();
            path.moveTo(ox + s * 0.34f, oy + s * 0.34f);
            path.lineTo(ox + s * 0.48f, oy + s * 0.44f);
            path.lineTo(ox + s * 0.34f, oy + s * 0.54f);
            c.drawPath(path, paint);
            c.drawLine(ox + s * 0.54f, oy + s * 0.54f, ox + s * 0.69f, oy + s * 0.54f, paint);
            // 底部指示灯与槽口
            paint.setStyle(android.graphics.Paint.Style.FILL);
            paint.setColor(0xff0b3329);
            c.drawCircle(ox + s * 0.29f, oy + s * 0.80f, s * 0.056f, paint);
            paint.setColor(0xfff6b343);
            c.drawCircle(ox + s * 0.29f, oy + s * 0.80f, s * 0.036f, paint);
            paint.setColor(0xff0b3329);
            rect.set(ox + s * 0.56f, oy + s * 0.775f, ox + s * 0.75f, oy + s * 0.825f);
            c.drawRoundRect(rect, s * 0.025f, s * 0.025f, paint);
        }
    }

    /** 细胶囊呼吸进度条，不依赖系统丑陋转圈，隐藏时自动停帧零开销。 */
    static final class SplashProgressView extends android.view.View {
        private final android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final android.graphics.RectF rect = new android.graphics.RectF();
        private int trackColor = 0xffe1ebe6;
        private int barColor = 0xff0a6c54;

        SplashProgressView(android.content.Context ctx) { super(ctx); }
        void setColors(int track, int bar) { trackColor = track; barColor = bar; invalidate(); }

        @Override protected void onDraw(android.graphics.Canvas c) {
            float w = getWidth(), h = getHeight(), r = h * 0.5f;
            if (w <= 0 || h <= 0) return;
            paint.setStyle(android.graphics.Paint.Style.FILL);
            paint.setColor(trackColor);
            rect.set(0, 0, w, h);
            c.drawRoundRect(rect, r, r, paint);
            float t = ((android.os.SystemClock.uptimeMillis() % 1350L) / 1350f);
            float ease = (float) (0.5 - 0.5 * Math.cos(t * Math.PI * 2.0));
            float pillW = w * 0.36f;
            float left = (w - pillW) * ease;
            paint.setColor(barColor);
            rect.set(left, 0, left + pillW, h);
            c.drawRoundRect(rect, r, r, paint);
            if (getVisibility() == VISIBLE && isAttachedToWindow()) postInvalidateOnAnimation();
        }
    }

    private SplashLogoView splashLogo;
    private SplashProgressView splashBar;

    void showSplash(String error) {
        final float d = getResources().getDisplayMetrics().density;
        final boolean dark = isDarkColor(chromeTop);
        if (splash == null) {
            splash = new android.widget.LinearLayout(this);
            splash.setGravity(android.view.Gravity.CENTER);
            splash.setOrientation(android.widget.LinearLayout.VERTICAL);
            splash.setClickable(true);
            int hp = Math.round(32 * d);
            splash.setPadding(hp, hp, hp, hp);

            splashLogo = new SplashLogoView(this);
            android.widget.LinearLayout.LayoutParams logoLp = new android.widget.LinearLayout.LayoutParams(
                    Math.round(78 * d), Math.round(78 * d));
            logoLp.gravity = android.view.Gravity.CENTER_HORIZONTAL;
            splash.addView(splashLogo, logoLp);

            splashBrand = new android.widget.TextView(this);
            splashBrand.setText("MossTerm");
            splashBrand.setTextSize(26);
            splashBrand.setTypeface(null, android.graphics.Typeface.BOLD);
            splashBrand.setGravity(android.view.Gravity.CENTER);
            splashBrand.setLetterSpacing(-0.02f);
            android.widget.LinearLayout.LayoutParams brandLp = new android.widget.LinearLayout.LayoutParams(-2, -2);
            brandLp.gravity = android.view.Gravity.CENTER_HORIZONTAL;
            brandLp.topMargin = Math.round(16 * d);
            splash.addView(splashBrand, brandLp);

            splashText = new android.widget.TextView(this);
            splashText.setTextSize(13.5f);
            splashText.setGravity(android.view.Gravity.CENTER);
            splashText.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
            android.widget.LinearLayout.LayoutParams textLp = new android.widget.LinearLayout.LayoutParams(-2, -2);
            textLp.gravity = android.view.Gravity.CENTER_HORIZONTAL;
            textLp.topMargin = Math.round(8 * d);
            splash.addView(splashText, textLp);

            splashBar = new SplashProgressView(this);
            spinner = splashBar;
            android.widget.LinearLayout.LayoutParams barLp = new android.widget.LinearLayout.LayoutParams(
                    Math.round(132 * d), Math.round(4 * d));
            barLp.gravity = android.view.Gravity.CENTER_HORIZONTAL;
            barLp.topMargin = Math.round(24 * d);
            splash.addView(splashBar, barLp);

            retryWeb = new android.widget.Button(this);
            retryWeb.setText("重新加载");
            retryWeb.setAllCaps(false);
            retryWeb.setTextSize(14);
            retryWeb.setPadding(Math.round(24 * d), Math.round(10 * d), Math.round(24 * d), Math.round(10 * d));
            android.graphics.drawable.GradientDrawable pill = new android.graphics.drawable.GradientDrawable();
            pill.setCornerRadius(14 * d);
            pill.setColor(0xff0a6c54);
            retryWeb.setBackground(pill);
            retryWeb.setTextColor(0xffffffff);
            retryWeb.setOnClickListener(view -> {
                showSplash(null);
                launch.focused = hasWindowFocus();
                launch.mounted = false;
                scheduleWeb();
            });
            android.widget.LinearLayout.LayoutParams retryLp = new android.widget.LinearLayout.LayoutParams(-2, -2);
            retryLp.gravity = android.view.Gravity.CENTER_HORIZONTAL;
            retryLp.topMargin = Math.round(20 * d);
            splash.addView(retryWeb, retryLp);

            root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        }
        splash.animate().cancel();
        splash.setAlpha(1f);
        splash.setBackgroundColor(dark ? CHROME_DARK : CHROME_LIGHT);
        splashLogo.setDark(dark);
        splashBrand.setTextColor(dark ? 0xffeaf6f0 : 0xff0d2d24);
        splashText.setTextColor(dark ? 0xff93aca3 : 0xff5a6f67);
        splashBar.setColors(dark ? 0xff22332c : 0xffe1ebe6, dark ? 0xff83dfc5 : 0xff0a6c54);
        splashText.setText(error == null ? "正在准备本地工作台…" : error);
        spinner.setVisibility(error == null ? android.view.View.VISIBLE : android.view.View.GONE);
        retryWeb.setVisibility(error == null ? android.view.View.GONE : android.view.View.VISIBLE);
        splash.setVisibility(android.view.View.VISIBLE);
        if (error == null) splashBar.postInvalidateOnAnimation();
    }

    private void startWeb() {
        if (!launch.claim(sUi == this && !isFinishing() && hasWindowFocus())) {
            if (launch.waiting() && sUi == this && !isFinishing()) {
                launch.focused = false;
                scheduleWeb();
            }
            return;
        }
        loadAt = android.os.SystemClock.elapsedRealtime();
        webReadyMs = -1;
        try {
            buildWebView();
            resolveRuntime();
            inspectRuntime();
            web.loadUrl(HOME_URL);
            watchWebLoad();
        } catch (Throwable failure) {
            Log.w(TAG, "WebView init failed: " + failure.getClass().getSimpleName());
            failedPage("无法打开界面。请检查 Android 系统 WebView 是否可用。");
        }
    }

    private void releaseWeb() {
        ui.removeCallbacks(loadExpired);
        pendingBack = null;
        pageBooted = false;
        WebView old = web;
        web = null;
        if (old != null) {
            root.removeView(old);
            try { old.destroy(); } catch (Throwable ignored) { }
        }
    }

    private void failedPage(String message) {
        if (launch.destroyed || sUi != this || isFinishing()) return;
        clearChannelRequest();
        releaseWeb();
        showSplash(message);
    }

    class ShellClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
            if (url.startsWith("http://") || url.startsWith("https://")) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                catch (Throwable ignored) { }
                return true;
            }
            return !HOME_URL.equals(url);
        }
        @Override public void onPageFinished(WebView view, String url) {
            if (web != view || !HOME_URL.equals(url) || webReadyMs >= 0) return;
            view.evaluateJavascript("window.__cmReady === true", result -> {
                if (web != view || launch.destroyed) return;
                if (!"true".equals(result)) {
                    failedPage("工作台未能完成初始化，请重新加载。");
                    return;
                }
                // Keep dispatching through the first visual callback as well, including
                // rotations between the bridge's initial read and that first frame.
                pageBooted = true;
                root.requestApplyInsets();
                sendWindowEdges(view);
                view.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long requestId) {
                        if (web != view || launch.destroyed || webReadyMs >= 0) return;
                        ui.removeCallbacks(loadExpired);
                        webReadyMs = android.os.SystemClock.elapsedRealtime() - loadAt;
                        if (splash != null && splash.getVisibility() == android.view.View.VISIBLE) {
                            splash.animate().alpha(0f).setDuration(180).withEndAction(() -> {
                                if (splash != null) {
                                    splash.setVisibility(android.view.View.GONE);
                                    splash.setAlpha(1f);
                                }
                            }).start();
                        }
                        view.setImportantForAccessibility(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
                        Log.i(TAG, "UI frameMs=" + firstFrameMs + " webMs=" + webReadyMs);
                    }
                });
            });
        }
        @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
            if (web == view) failedPage("界面进程已退出，可重新加载并恢复本地记录。");
            return true;
        }
    }

    /** Paint the document under both system bars. Insets protect controls inside
     * each surface, never the entire WebView or the scrim. Keep the bars visible. */
    private void configureWindow() {
        Window w = getWindow();
        int sdk = android.os.Build.VERSION.SDK_INT;
        w.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        if (sdk >= 30) {
            if (sdk < 35) {
                View decor = w.getDecorView();
                decor.setSystemUiVisibility(decor.getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
            }
            w.setDecorFitsSystemWindows(false);
        } else {
            View decor = w.getDecorView();
            decor.setSystemUiVisibility(decor.getSystemUiVisibility()
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        if (sdk >= 28) {
            WindowManager.LayoutParams params = w.getAttributes();
            params.layoutInDisplayCutoutMode = sdk >= 30
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(params);
            w.setNavigationBarDividerColor(android.graphics.Color.TRANSPARENT);
        }
        w.setStatusBarColor(android.graphics.Color.TRANSPARENT);
        w.setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        if (sdk >= 29) {
            w.setStatusBarContrastEnforced(false);
            w.setNavigationBarContrastEnforced(false);
        }
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            updateWindowEdges(insets);
            // WebView versions differ in how they expose env() and the IME.
            // This host already handles both, so stop a second adjustment here.
            if (android.os.Build.VERSION.SDK_INT >= 30) return WindowInsets.CONSUMED;
            if (android.os.Build.VERSION.SDK_INT >= 28) insets = insets.consumeDisplayCutout();
            return insets.consumeSystemWindowInsets().consumeStableInsets();
        });
    }

    static final class Api33 {
        static Runnable listen(CodexShellXX activity) {
            android.window.OnBackInvokedDispatcher dispatcher = activity.getOnBackInvokedDispatcher();
            android.window.OnBackInvokedCallback callback = activity::onBackPressed;
            dispatcher.registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            return () -> dispatcher.unregisterOnBackInvokedCallback(callback);
        }
    }

    /** Physical pixels, in left, top, right, bottom order. The IME replaces
     * the navigation area. It never adds a second safe strip above the keyboard. */
    static String edgePixels(int left, int top, int right, int bottom, int keyboard) {
        return "[" + Math.max(0, left) + "," + Math.max(0, top) + "," + Math.max(0, right)
                + "," + Math.max(0, bottom - Math.max(0, keyboard)) + "]";
    }

    static int legacyKeyboardHeight(int bottom, int stable, float density) {
        return bottom > Math.max(0, stable) + Math.round(80 * density) ? bottom : 0;
    }

    private void updateWindowEdges(WindowInsets insets) {
        int left, top, right, bottom, keyboard;
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout());
            left = bars.left; top = bars.top; right = bars.right; bottom = bars.bottom;
            keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
        } else {
            left = insets.getSystemWindowInsetLeft();
            top = insets.getSystemWindowInsetTop();
            right = insets.getSystemWindowInsetRight();
            bottom = insets.getSystemWindowInsetBottom();
            keyboard = legacyKeyboardHeight(bottom, insets.getStableInsetBottom(),
                    getResources().getDisplayMetrics().density);
            if (android.os.Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                android.view.DisplayCutout cutout = insets.getDisplayCutout();
                left = Math.max(left, cutout.getSafeInsetLeft());
                top = Math.max(top, cutout.getSafeInsetTop());
                right = Math.max(right, cutout.getSafeInsetRight());
                bottom = Math.max(bottom, cutout.getSafeInsetBottom());
            }
        }
        // adjustResize supplies the remaining IME overlap. Only this overlap
        // resizes the viewport, so the existing short-screen layouts still work.
        if (root.getPaddingBottom() != keyboard) root.setPadding(0, 0, 0, keyboard);
        String next = edgePixels(left, top, right, bottom, keyboard);
        if (next.equals(windowEdges)) return;
        windowEdges = next;
        if (web != null && pageBooted) sendWindowEdges(web);
    }

    private void sendWindowEdges(WebView view) {
        if (view != web || launch.destroyed) return;
        view.evaluateJavascript("window.onWindowEdges && window.onWindowEdges(" + windowEdges + ")", null);
    }

    String getWindowEdges() { return windowEdges; }

    /** The page owns the bar backgrounds. Android still owns icon contrast. */
    static String normalizeChromeMode(String mode) {
        if ("light".equals(mode) || "dark".equals(mode)) return mode;
        return "system";
    }

    static boolean resolveChromeDark(String mode, boolean systemDark) {
        if ("dark".equals(mode)) return true;
        if ("light".equals(mode)) return false;
        return systemDark;
    }

    static int parseChromeColor(String hex, int fallback) {
        if (hex == null) return fallback;
        String s = hex.trim();
        if (s.length() == 4 && s.charAt(0) == '#') {
            s = "#" + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
        }
        if (s.length() != 7 || s.charAt(0) != '#') return fallback;
        try { return 0xFF000000 | Integer.parseInt(s.substring(1), 16); }
        catch (Throwable t) { return fallback; }
    }

    static String formatChromeColor(int color) {
        return String.format(java.util.Locale.US, "#%06x", color & 0xFFFFFF);
    }

    static boolean isDarkColor(int color) {
        int r = (color >> 16) & 0xFF, g = (color >> 8) & 0xFF, b = color & 0xFF;
        return (0.299 * r + 0.587 * g + 0.114 * b) < 128.0;
    }

    /** 亮底 → 用 LIGHT_* 标志（图标变黑）；暗底 → 不用（图标保持浅色）。 */
    static boolean useLightBars(int color) { return !isDarkColor(color); }

    /** [dark?1:0, topColor, bottomColor]；冷启动只看 mode（+系统明暗），不沿用上回的临时浮层色。 */
    static int[] resolveChromeStyle(String mode, boolean systemDark) {
        String m = normalizeChromeMode(mode);
        boolean dark = resolveChromeDark(m, systemDark);
        int fallback = dark ? CHROME_DARK : CHROME_LIGHT;
        return new int[]{dark ? 1 : 0, fallback, fallback};
    }

    boolean systemDark() {
        try {
            int mask = getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            return mask == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        } catch (Throwable t) { return false; }
    }

    void loadChromeFromPrefs() {
        try {
            SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
            String mode = sp.getString(PREFS_CHROME_MODE, "system");
            chromeMode = normalizeChromeMode(mode);
            int[] st = resolveChromeStyle(chromeMode, systemDark());
            chromeTop = st[1];
            chromeBottom = st[2];
            applyChromeColors(st[0] == 1, chromeTop, chromeBottom);
        } catch (Throwable ignored) {}
    }

    /** 兼容旧 JS：只给一个明暗布尔，用默认 --paper 色。 */
    void applyChrome(boolean dark) {
        int bg = dark ? CHROME_DARK : CHROME_LIGHT;
        applyChromeColors(dark, bg, bg);
    }

    void applyChromeColors(boolean dark, int top, int bottom) {
        try {
            int paper = dark ? CHROME_DARK : CHROME_LIGHT;
            if (web != null) web.setBackgroundColor(paper);
            if (root != null) root.setBackgroundColor(paper);
            android.view.Window w = getWindow();
            boolean lightStatus = useLightBars(top);
            boolean lightNav = useLightBars(bottom);
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.view.WindowInsetsController c = w.getInsetsController();
                if (c != null) {
                    int all = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    int want = (lightStatus ? android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0)
                            | (lightNav ? android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS : 0);
                    c.setSystemBarsAppearance(want, all);
                    return;
                }
            }
            int flags = w.getDecorView().getSystemUiVisibility();
            if (lightStatus) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (lightNav) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            w.getDecorView().setSystemUiVisibility(flags);
        } catch (Throwable ignored) {}
    }

    /** JS 传 mode=system|light|dark，top/bottom=#rrggbb（页面或遮罩/面板色）；保存并立即应用。 */
    void applyChromeStyle(String mode, String top, String bottom) {
        try {
            String m = normalizeChromeMode(mode);
            boolean dark = resolveChromeDark(m, systemDark());
            int fallback = dark ? CHROME_DARK : CHROME_LIGHT;
            int t = parseChromeColor(top, fallback);
            int b = parseChromeColor(bottom, fallback);
            if (m.equals(chromeMode) && chromeTop==t && chromeBottom==b) return;
            boolean modeChanged = !m.equals(chromeMode);
            chromeMode = m; chromeTop = t; chromeBottom = b;
            SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
            if (modeChanged) sp.edit().putString(PREFS_CHROME_MODE, m)
                    .remove(PREFS_CHROME_TOP).remove(PREFS_CHROME_BOTTOM).apply();
            applyChromeColors(dark, t, b);
        } catch (Throwable ignored) {}
    }

    // On x86 Android Virtual Devices, waiting for the GPU on the first WebView draw
    // can stall the main thread for seconds. Keep the platform default elsewhere.
    static boolean useSoftwareWebView(String[] abis, String hardware, String model) {
        if (abis == null || abis.length == 0 ||
                !("x86_64".equals(abis[0]) || "x86".equals(abis[0]))) return false;
        return "ranchu".equals(hardware) || "goldfish".equals(hardware) ||
                (model != null && (model.startsWith("sdk_gphone") || model.startsWith("Android SDK built for x86")));
    }

    void buildWebView() {
        web = new WebView(this);
        if (useSoftwareWebView(android.os.Build.SUPPORTED_ABIS, android.os.Build.HARDWARE, android.os.Build.MODEL))
            web.setLayerType(android.view.View.LAYER_TYPE_SOFTWARE, null);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);  // android_asset 由 WebView 独立处理
        s.setAllowContentAccess(false);
        s.setDatabaseEnabled(true);
        s.setTextZoom(100);
        // CSS owns the complete palette, including manual overrides of Android uiMode.
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            try { s.setForceDark(WebSettings.FORCE_DARK_OFF); } catch (Throwable ignored) {}
        }
        s.setSupportZoom(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        try { s.setAllowUniversalAccessFromFileURLs(true); } catch (Throwable ignored) {}
        try { s.setAllowFileAccessFromFileURLs(true); } catch (Throwable ignored) {}

        web.setWebViewClient(new ShellClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d(TAG, "WebView " + m.messageLevel() + " @" + m.lineNumber());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Codex");

        web.setBackgroundColor(isDarkColor(chromeTop) ? CHROME_DARK : CHROME_LIGHT);
        web.setImportantForAccessibility(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    /** 反射找到原 App 的 proot 运行时。找不到也不影响 UI 起来。 */
    void resolveRuntime() {
        try {
            Object app = getApplication();
            Method a = app.getClass().getMethod("a");
            Object box = a.invoke(app);                 // J1/a

            // This APK keeps the proot runtime one level deeper than the old
            // handoff assumed: J1/a.e is the app repository (Y1/u), and its .e
            // is the LV1/l proot runtime. J1/a.f is a ViewModel with a same-named
            // m(...) method, so selecting f produces "Y1.u cannot be cast to File".
            runtimeRepo = box.getClass().getField("e").get(box);
            runtime = runtimeRepo.getClass().getField("e").get(runtimeRepo);
            runtime.getClass().getMethod("e");

            for (Method mm : runtime.getClass().getMethods()) {
                if (!mm.getName().equals("m")) continue;
                Class<?>[] p = mm.getParameterTypes();
                if (p.length == 3 && p[0] == Map.class && p[1] == String.class && p[2] == List.class
                        && Process.class.isAssignableFrom(mm.getReturnType())) {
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

    // Android exposes nativeLibraryDir publicly. Read only its ABI suffix, not hidden
    // ApplicationInfo fields or paths containing an installation-specific identifier.
    static String installedLibraryAbi(String dir) {
        if (dir == null || dir.trim().isEmpty()) return "";
        switch (new File(dir).getName()) {
            case "arm64": case "arm64-v8a": return "arm64-v8a";
            case "arm": case "armeabi-v7a": return "armeabi-v7a";
            case "x86_64": return "x86_64";
            case "x86": return "x86";
            default: return "";
        }
    }

    static String runtimeProblem(String abi, String dir, boolean launcher, boolean proot, boolean loader, boolean dependencies) {
        if (dir == null || dir.trim().isEmpty())
            return "未找到本机引擎的原生库目录，请检查安装包。也可选择纯聊天。";
        if (!proot || !loader || !dependencies) {
            if (!abi.isEmpty() && !"arm64-v8a".equals(abi))
                return "当前安装缺少 " + abi + " 的 PRoot 组件。本机编程需要 ARM64 设备。";
            return "本机编程缺少 " + (!proot ? "PRoot" : !loader ? "PRoot 加载器" : "PRoot 依赖库") +
                    "，请检查安装包是否完整。";
        }
        // Forcing the ARM64 split on an x86 AVD installs all four files, but does not
        // provide a compatible PRoot loader and guest userspace. Do not unpack 1+ GB.
        if (("x86_64".equals(abi) || "x86".equals(abi)) && "arm64-v8a".equals(installedLibraryAbi(dir)))
            return "当前 " + abi + " 环境安装了 ARM64 组件，不支持本机编程。可选择纯聊天。";
        return launcher ? "" : "未找到 Ubuntu 启动器，请检查应用版本。";
    }

    static String runtimeWarning(String abi, boolean installed, long free) {
        if (!abi.isEmpty() && !"arm64-v8a".equals(abi))
            return "本机引擎仅提供 ARM64 组件，当前架构下可能无法运行。";
        if (!installed && free > 0 && free < 1250000000L)
            return "Ubuntu 初次解压可能需要约 1.25 GB 空间，建议先释放空间。";
        return "";
    }

    void inspectRuntime() {
        boolean launcher = runtime != null && runtimeRepo != null && mLaunch != null;
        nativeAbi = libraryAbi = "";
        runtimeIssue = "无法检查本机引擎的原生库，请检查安装包。也可选择纯聊天。";
        try {
            String[] abis = android.os.Build.SUPPORTED_ABIS;
            if (abis != null && abis.length > 0 && abis[0] != null) nativeAbi = abis[0];
            String dir = getApplicationInfo().nativeLibraryDir;
            libraryAbi = installedLibraryAbi(dir);
            boolean usable = dir != null && !dir.trim().isEmpty();
            runtimeIssue = runtimeProblem(nativeAbi, dir, launcher, usable && new File(dir,"libproot.so").isFile(),
                    usable && new File(dir,"libproot-loader.so").isFile(),
                    usable && new File(dir,"libtalloc.so").isFile() && new File(dir,"libandroid-shmem.so").isFile());
        } catch (Exception ignored) { } // Keep the diagnostic. Direct text sessions do not need native libraries.
    }

    // ---- 多会话 registry（Phase 2）: sAcp is only the focused-session alias ----

    static boolean isLiveSession(AcpSession s) {
        if (s == null) return false;
        synchronized (ACP_LOCK) { return sSessions.get(s.connectionId) == s; }
    }

    static AcpSession sessionByConnection(String connectionId) {
        if (connectionId == null) return null;
        synchronized (ACP_LOCK) { return sSessions.get(connectionId); }
    }

    static AcpSession lookupSession(String connectionId) {
        if (connectionId == null) return null;
        synchronized (ACP_LOCK) {
            AcpSession s = sSessions.get(connectionId);
            if (s == null && sAcp != null && connectionId.equals(sAcp.connectionId)) s = sAcp;
            return s;
        }
    }

    static List<AcpSession> sessionSnapshot() {
        synchronized (ACP_LOCK) { return new ArrayList<>(sSessions.values()); }
    }

    /** JSON array of all live sessionState(s,true), with a focused flag for the UI seat. */
    static String sessionsStateJson() {
        JSONArray list = new JSONArray();
        for (AcpSession s : sessionSnapshot()) {
            if (s == null || s.closed) continue;
            try {
                JSONObject o = new JSONObject(sessionState(s, true));
                o.put("focused", s == sAcp);
                list.put(o);
            } catch (Throwable ignored) { list.put(sessionState(s, true)); }
        }
        return list.toString();
    }

    static boolean channelInUseAny(String id) {
        if (id == null) return false;
        synchronized (ACP_LOCK) {
            for (AcpSession s : sSessions.values()) if (channelInUse(s, id)) return true;
            return channelInUse(sAcp, id);
        }
    }

    static boolean channelHasTurn(String id) {
        if (id == null) return false;
        synchronized (ACP_LOCK) {
            for (AcpSession s : sSessions.values()) if (channelInUse(s, id) && s.hasTurn()) return true;
            return channelInUse(sAcp, id) && sAcp.hasTurn();
        }
    }

    /** Background Git worktree setup for a Hive seat. `repoCwd` and `path` are argv values, never code. */
    void startHiveWorktree(String repoCwd, String hiveId, String seatId, String path) {
        execPool().execute(() -> {
            JSONObject result = new JSONObject();
            try {
                String script = "set -e\n"
                        + "git -C \"$1\" rev-parse --is-inside-work-tree >/dev/null 2>&1\n"
                        + "mkdir -p -- \"$2\"\n"
                        + "git -C \"$1\" worktree add --detach \"$2\" HEAD >/dev/null\n";
                List<String> argv = shellArgs(script, "/root");
                argv.add("mossterm-hive");
                argv.add(repoCwd);
                argv.add(path);
                Map<String, String> env = new HashMap<>();
                env.put("HOME", "/root");
                env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
                env.put("TERM", "xterm-256color");
                env.put("LANG", "C.UTF-8");
                Process p = launchProc(runtime, mLaunch, env, "/root", argv);
                final StringBuffer err = new StringBuffer();
                Thread et = new Thread(() -> {
                    try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getErrorStream(), StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = r.readLine()) != null) if (err.length() < 4000) err.append(line).append('\n');
                    } catch (IOException ignored) {}
                });
                et.setDaemon(true); et.start();
                Thread ot = new Thread(() -> {
                    try (InputStream in = p.getInputStream()) { byte[] buf = new byte[1024]; while (in.read(buf) >= 0) {} }
                    catch (IOException ignored) {}
                });
                ot.setDaemon(true); ot.start();
                boolean finished = p.waitFor(30, TimeUnit.SECONDS);
                if (!finished) {
                    p.destroyForcibly();
                    result.put("ok", false).put("error", "超时");
                } else {
                    int code = p.exitValue();
                    if (code == 0) result.put("ok", true).put("error", "");
                    else result.put("ok", false).put("error", err.toString().trim().isEmpty()
                            ? "git worktree 失败（退出 " + code + "）" : err.toString().trim());
                }
            } catch (Throwable failure) {
                try { result.put("ok", false).put("error", String.valueOf(failure.getMessage() == null
                        ? failure.getClass().getSimpleName() : failure.getMessage())); } catch (Throwable ignored) {}
            }
            try { result.put("seatId", seatId).put("path", path).put("hiveId", hiveId); } catch (Throwable ignored) {}
            emit("hive", "worktree", result.toString());
        });
    }

    /** Lazy: constructing JSON state must not happen in a static initializer (test-back stub). */
    VirtualScreenController getVscreen() {
        if (vscreen == null) vscreen = new VirtualScreenController(this, new PrivilegeBroker());
        return vscreen;
    }

    class Bridge {

        // Use the platform's touch preference and hardware support. No vibrator
        // permission or override flags. Ignore callbacks from a retired WebView.
        private long lastFeedbackAt;

        @JavascriptInterface
        public void touchFeedback(boolean step) {
            if (sUi != CodexShellXX.this) return;
            long now = android.os.SystemClock.uptimeMillis();
            if (now - lastFeedbackAt < 40) return;
            lastFeedbackAt = now;
            ui.post(() -> {
                if (sUi != CodexShellXX.this || web == null || !web.hasWindowFocus()) return;
                web.performHapticFeedback(step
                        ? android.view.HapticFeedbackConstants.CLOCK_TICK
                        : android.view.HapticFeedbackConstants.KEYBOARD_TAP);
            });
        }

        @JavascriptInterface
        public String windowInsets() { return getWindowEdges(); }

        @JavascriptInterface
        public String info() {
            JSONObject o = new JSONObject();
            try {
                o.put("runtime", runtime != null);
                o.put("launcher", mLaunch != null);
                o.put("engine", engine());
                o.put("pkg", getPackageName());
                o.put("nativeBack", true);
                o.put("root", guestRoot());
                AcpSession s = sAcp;
                o.put("acp", s != null && s.ready);
                o.put("acpSupported", runtimeIssue.isEmpty());
                o.put("runtimeIssue", runtimeIssue);
                o.put("nativeAbi", nativeAbi);
                o.put("libraryAbi", libraryAbi);
                o.put("firstFrameMs", firstFrameMs);
                o.put("webReadyMs", webReadyMs);
                o.put("version", appVersion());
                o.put("versionCode", getPackageManager().getPackageInfo(getPackageName(), 0).versionCode);
                long free = getFilesDir().getUsableSpace();
                boolean installed = new File(sFilesDir,"runtime/rootfs/bin/bash").isFile();
                o.put("freeBytes",free);
                o.put("runtimeWarning",runtimeIssue.isEmpty() ? runtimeWarning(nativeAbi, installed, free) : "");
                o.put("androidApi",android.os.Build.VERSION.SDK_INT);
                o.put("systemDark",systemDark());
                o.put("ubuntu",installed);
            } catch (Throwable ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public String getEngine() { return engine(); }

        /** Select a binary for this new session only. A shared routing file would also affect other sessions. */
        @JavascriptInterface
        public String acpEngine(String cwd, String sessionId, String engine) {
            return startScoped(cwd, sessionId, "", false, engine);
        }

        /** 启动持久 ACP 会话；可重复调用，内部幂等。 */
        @JavascriptInterface
        public String acpStart() {
            synchronized (ACP_LOCK) {
                AcpSession current = sAcp;
                if (current != null && current.isDirect()) {
                    if (current.closed || !current.ready || sUi != CodexShellXX.this) return "locked";
                    current.event("acp_ready", current.readyInfo);
                    return "ready";
                }
                if (current != null && !current.closed && current.ready) {
                    current.event("acp_ready", current.readyInfo);
                    return "ready";
                }
            }
            if (!runtimeIssue.isEmpty()) return "unsupported";
            if (mLaunch == null || runtime == null) {
                emit(ACP_ID, "acp_error", "运行时未就绪：反射没找到 proot 启动器（runtime/launcher=false）。看 logcat -s CodexUI:V");
                return "unsupported";
            }
            AcpSession s = ensureAcp();
            if (s == null) return "unsupported";
            s.start();
            if (s.ready) {
                s.event("acp_ready", s.readyInfo);
                return "ready";
            }
            return "starting";
        }

        /** 发送一条用户消息。尚未就绪时允许暂存一条，避免重复提交。 */
        @JavascriptInterface
        public String acpPrompt(String text) {
            if (mLaunch == null || runtime == null) {
                emit(ACP_ID, "acp_error", "运行时未就绪：反射没找到 proot 启动器（runtime/launcher=false）");
                return "-1";
            }
            // A failed or closed project must not silently restart in the home directory.
            synchronized (ACP_LOCK) {
                AcpSession s = sAcp;
                if (s == null) return "-1";
                return s.prompt(text);
            }
        }

        /** Bind a submission to the exact engine instance observed by the front end. */
        @JavascriptInterface
        public String acpPromptFor(String connectionId, String localId, String turnId, String text) {
            synchronized (ACP_LOCK) {
                if (sUi != CodexShellXX.this) return "-1";
                AcpSession s = lookupSession(connectionId);
                return s == null ? "-1" : s.promptFor(connectionId, localId, turnId, text);
            }
        }

        /** Text only, using the exact provider/model selected when this conversation was opened. */
        @JavascriptInterface
        public String directPrompt(String connectionId, String localId, String turnId, String text, String history) {
            synchronized (ACP_LOCK) {
                AcpSession s = lookupSession(connectionId);
                if (sUi != CodexShellXX.this || s == null) return "-1";
                return s.directPrompt(connectionId, localId, turnId, text, history);
            }
        }

        /** 同 acpPromptFor，但附带 /root 内明确选择的图片（base64 在原生层组装，不回传 JS）。 */
        @JavascriptInterface
        public String acpPromptImages(String connectionId, String localId, String turnId, String text, String pathsJson) {
            synchronized (ACP_LOCK) {
                if (sUi != CodexShellXX.this) return "-1";
                AcpSession s = lookupSession(connectionId);
                return s == null ? "-1" : s.promptImagesFor(connectionId, localId, turnId, text, pathsJson);
            }
        }

        @JavascriptInterface
        public String acpReply(String connectionId, String localId, String turnId) {
            AcpSession s = lookupSession(connectionId);
            return s == null ? "{}" : s.replyFor(connectionId, localId, turnId);
        }

        /** 主动关闭 ACP 进程（新对话/退出时调用）。 */
        @JavascriptInterface
        public void acpStop() {
            AcpSession s;
            synchronized (ACP_LOCK) {
                s = sAcp;
                if (s != null) sSessions.remove(s.connectionId);
                sAcp = null;
            }
            if (s != null) s.stop();
        }

        /** 取消当前回合，保留会话：发 ACP session/cancel 通知，不杀进程。 */
        @JavascriptInterface
        public String acpCancel() {
            if (sUi != CodexShellXX.this) return "noop";
            AcpSession s = sAcp;
            if (s == null) return "noop";
            return s.cancel();
        }

        /** 取消指定会话的当前回合；其他席位与会话不受影响。 */
        @JavascriptInterface
        public String acpCancelFor(String connectionId) {
            if (sUi != CodexShellXX.this) return "noop";
            AcpSession s = lookupSession(connectionId);
            if (s == null) return "noop";
            return s.cancel();
        }

        /** 一步开新会话：停旧会话并新建 AcpSession（等于 acpStop + acpStart）。 */
        @JavascriptInterface
        public String acpNewSession() {
            return acpProject(guestRoot(), "");
        }

        /** 恢复已有会话（ACP session/resume）。 */
        @JavascriptInterface
        public String acpResume(String sessionId) {
            if (sessionId == null || sessionId.trim().isEmpty()) return "invalid";
            return acpProject(guestRoot(), sessionId);
        }

        /** Directory and session ID are a pair. Never apply a new project to a running turn. */
        @JavascriptInterface
        public String acpProject(String cwd, String sessionId) {
            return acpWithChannel(cwd,sessionId,"");
        }

        @JavascriptInterface
        public String acpWithChannel(String cwd,String sessionId,String channelId) {
            return acpScoped(cwd,sessionId,channelId,false);
        }

        @JavascriptInterface
        public String acpScoped(String cwd,String sessionId,String channelId,boolean restricted) {
            return startScoped(cwd,sessionId,channelId,restricted,"codex");
        }

        private String startScoped(String cwd, String sessionId, String channelId, boolean restricted, String engine) {
            return openSession(cwd,sessionId,channelId,restricted,engine,"");
        }

        @JavascriptInterface
        public String openChannel(String cwd, String sessionId, String channelId, String model, boolean restricted, String engine) {
            if (channelId == null || channelId.isEmpty() || !MobileChannel.validModel(model)) return "invalid";
            return openSession(cwd,sessionId,channelId,restricted,engine,model);
        }

        private String openSession(String cwd, String sessionId, String channelId, boolean restricted, String engine, String model) {
            if (sUi!=CodexShellXX.this || !validEngine(engine,channelId,restricted)) return "invalid";
            if (!validWorkspace(cwd) || sessionId == null) return "invalid";
            boolean direct = "direct".equals(engine);
            if (!sessionId.isEmpty() && direct != sessionId.startsWith("direct-")) return "invalid";
            if (direct && !sessionId.isEmpty() && !sessionId.matches("direct-[a-f0-9-]{36}")) return "invalid";
            if (!direct && (!runtimeIssue.isEmpty() || mLaunch == null || runtime == null)) return "unsupported";
            synchronized (ACP_LOCK) {
                AcpSession previous = sAcp;
                if (previous != null && previous.hasTurn()) return "busy";
                MobileChannel profile=channelId.isEmpty()?null:channel(channelId,true);
                if (!channelId.isEmpty() && profile==null) return "locked";
                if (profile!=null) profile = profile.withModel(model);
                acpStop();
                AcpSession s = ensureAcp();
                s.cwd = cwd;
                s.engine = engine;
                s.channel = profile;
                s.restricted=restricted;
                s.resumeId = sessionId.trim();
                s.start();
                return direct ? "ready" : "starting";
            }
        }

        @JavascriptInterface
        public String acpStopIdle(String connection) {
            synchronized (ACP_LOCK) {
                if (sUi!=CodexShellXX.this) return "changed";
                AcpSession s=lookupSession(connection);
                if(s==null || s.closed)return "closed";
                if(!s.connectionId.equals(connection))return "changed";
                if(s.hasTurn())return "busy";
                sSessions.remove(s.connectionId);
                if (s == sAcp) sAcp = null;
                s.stop();
                return "stopped";
            }
        }

        /** Public channel metadata only. Keys are entered via an Android dialog and never returned to JS. */
        @JavascriptInterface
        public String channelList() {
            JSONArray list=new JSONArray();
            try {
                for(String id: getSharedPreferences(CHANNEL_PREFS,MODE_PRIVATE).getAll().keySet()) {
                    MobileChannel profile=channel(id,false);
                    if(profile!=null) list.put(profile.descriptor().put("unlocked",channelKeys.containsKey(id)));
                }
            } catch(Exception ignored) { }
            return list.toString();
        }

        @JavascriptInterface
        public String addChannel(String name,String base,String model,String protocol) {
            return createChannel(name, base, model, protocol, "add");
        }

        @JavascriptInterface
        public String saveChannelDraft(String name,String base,String model,String protocol) {
            return createChannel(name, base, model, protocol, "save");
        }

        private String createChannel(String name,String base,String model,String protocol,String action) {
            if (sUi != CodexShellXX.this) return "unsupported";
            try {
                if(getSharedPreferences(CHANNEL_PREFS,MODE_PRIVATE).getAll().size()>=12) return "最多保存 12 条渠道，请先删除不需要的记录";
                MobileChannel profile=new MobileChannel(UUID.randomUUID().toString(),name,base,model,null,protocol);
                return new ChannelRequest(profile,action,null).enqueue();
            } catch (IllegalArgumentException error) {return error.getMessage();}
        }

        @JavascriptInterface
        public String unlockChannel(String id) {
            MobileChannel profile=channel(id,false);
            if (sUi!=CodexShellXX.this || profile==null) return "渠道已不存在";
            synchronized (ACP_LOCK) {
                if (channelHasTurn(id)) return "请先停止当前任务，再更换密钥";
            }
            return new ChannelRequest(profile,"unlock",null).enqueue();
        }

        @JavascriptInterface
        public String useChannelKey(String id,String base,String protocol) {
            MobileChannel source=channel(id,false);
            if (sUi!=CodexShellXX.this || source==null) return "locked";
            String token=channelKeys.get(id);
            try {
                if (token==null || !source.protocol.equals(protocol) || !source.base.equals(MobileChannel.validateURL(base)))
                    return "locked";
            } catch (IllegalArgumentException invalid) { return "locked"; }
            return ui.post(()->{
                if (sUi==CodexShellXX.this && token.equals(channelKeys.get(id)))
                    channelDraft = new ChannelDraft(source, token);
            }) ? "ok" : "locked";
        }

        @JavascriptInterface
        public String clearChannelDraft() {
            ui.post(()->clearChannelRequest());
            return "ok";
        }

        @JavascriptInterface
        public String cancelChannelProbe(String requestId) {
            ui.post(()->{
                if (channelRequest!=null && requestId!=null && requestId.equals(channelRequest.requestId))
                    channelRequest.stop();
            });
            return "ok";
        }

        @JavascriptInterface
        public String probeChannel(String requestId,String action,String id,String base,String model,String protocol) {
            if (sUi!=CodexShellXX.this) return "unsupported";
            if (requestId==null || !requestId.matches("[a-zA-Z0-9_.:-]{1,128}") || id==null ||
                    !("models".equals(action) || "test".equals(action))) return "检测请求无效";
            try {
                // Saved channels only use their immutable native descriptor, never a page-supplied URL.
                MobileChannel target=id.isEmpty() ? MobileChannel.draft(base,model,protocol) : channel(id,false);
                if (target==null) return "渠道已不存在";
                if (!id.isEmpty()) target = target.withModel(model);
                return new ChannelRequest(target, action, requestId).enqueue();
            } catch (IllegalArgumentException invalid) { return invalid.getMessage(); }
        }

        @JavascriptInterface
        public String forgetChannel(String id,boolean remove) {
            if(sUi!=CodexShellXX.this || channel(id,false)==null) return "渠道已不存在";
            synchronized(ACP_LOCK) {
                for (AcpSession active : sSessions.values()) {
                    if (active!=null && !active.closed && active.channel!=null && id.equals(active.channel.id))
                        return "请先切换到其他渠道";
                }
                if (channelInUse(sAcp,id)) return "请先切换到其他渠道";
                channelKeys.remove(id);
                ui.post(()->{
                    if (channelDraft!=null && id.equals(channelDraft.sourceId)) clearChannelRequest();
                    else if (channelRequest!=null && id.equals(channelRequest.target.id)) channelRequest.stop();
                });
                if(remove && !getSharedPreferences(CHANNEL_PREFS,MODE_PRIVATE).edit().remove(id).commit()) return "无法删除该渠道";
                return "ok";
            }
        }

        @JavascriptInterface
        public String testChannel(String id) {
            MobileChannel profile=channel(id,true);
            if(sUi!=CodexShellXX.this || profile==null) return "请先输入 API Key";
            execPool().execute(()->{
                try {
                    JSONObject result=profile.listModels().put("id",id);
                    if(sUi==CodexShellXX.this) emit("channel","models",result.toString());
                } catch(Exception ex) {
                    if(sUi==CodexShellXX.this) emit("channel","models","{\"id\":"+JSONObject.quote(id)+",\"error\":\"无法获取列表，请检查网络或手动填写模型 ID\"}");
                }
            });
            return "started";
        }

        /** 设置会话配置（model / reasoning_effort 等），结果用 acp_config / acp_config_error 事件回。 */
        @JavascriptInterface
        public String acpSetConfig(String configId, String value) {
            AcpSession s = sAcp;
            if (s == null || sUi!=CodexShellXX.this) return "noop";
            return s.setConfig(configId, value);
        }

        @JavascriptInterface
        public String acpConfigure(String connection, String configId, String value) {
            synchronized(ACP_LOCK) {
                AcpSession s = lookupSession(connection);
                if(sUi!=CodexShellXX.this || s==null)return "noop";
                return s.setConfig(configId,value);
            }
        }

        /** 切换官方 ACP 审查模式（session/set_mode）。结果用 acp_options / acp_config_error 事件回。 */
        @JavascriptInterface
        public String acpSetMode(String connectionId, String modeId) {
            synchronized (ACP_LOCK) {
                if (sUi != CodexShellXX.this) return "noop";
                AcpSession s = lookupSession(connectionId);
                if (s == null) return "noop";
                return s.setMode(modeId);
            }
        }

        /** 应用级「完全权限」开关：新会话使用官方 Codex danger-full-access + never（Antigravity 为 --dangerously-skip-permissions）。 */
        @JavascriptInterface
        public boolean permissionFullAccess() {
            return "1".equals(getSharedPreferences(PREFS, MODE_PRIVATE).getString("permission.full_access", ""));
        }

        @JavascriptInterface
        public boolean setPermissionFullAccess(boolean on) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putString("permission.full_access", on ? "1" : "").apply();
            return on;
        }

        /** 回答一次 session/request_permission：true=allow_once，false=拒绝；过期/不存在返回 false。 */
        @JavascriptInterface
        public boolean acpPermission(String requestId, boolean allow) {
            if (sUi != CodexShellXX.this) return false;
            for (AcpSession s : sessionSnapshot()) {
                if (s.answerPermission(requestId, allow)) return true;
            }
            AcpSession focused = sAcp;
            return focused != null && focused.answerPermission(requestId, allow);
        }

        /** 按官方 session/request_permission 提供的 optionId 回答（允许一次 / 始终允许 / 拒绝）。 */
        @JavascriptInterface
        public boolean acpPermissionOption(String requestId, String optionId) {
            if (sUi != CodexShellXX.this) return false;
            for (AcpSession s : sessionSnapshot()) {
                if (s.answerPermissionOption(requestId, optionId)) return true;
            }
            AcpSession focused = sAcp;
            return focused != null && focused.answerPermissionOption(requestId, optionId);
        }

        /** Android 文件选择器：复制到 <cwd>/imports。结果事件 window.onNative("file","file_import", json)。 */
        @JavascriptInterface
        public String importFiles(String cwd) {
            if (sUi != CodexShellXX.this) return "unsupported";
            return CodexShellXX.this.startImportFiles(cwd);
        }

        /** 系统「保存到」选择器：UTF-8 导出文本。结果事件 window.onNative("file","file_export", json)。 */
        @JavascriptInterface
        public String exportFile(String name, String text, String mime) {
            if (sUi != CodexShellXX.this) return "unsupported";
            if (text==null || text.length()>4*1024*1024) return "invalid";
            return CodexShellXX.this.startExportFile(name, text.getBytes(StandardCharsets.UTF_8), mime);
        }

        @JavascriptInterface
        public String exportPng(String name,String encoded) {
            if (sUi != CodexShellXX.this) return "unsupported";
            byte[] data=decodeCard(encoded);
            if (data==null || name==null || !name.endsWith(".png")) return "invalid";
            return startExportFile(name,data,"image/png");
        }

        @JavascriptInterface
        public String importZip(String name) {
            if (sUi!=CodexShellXX.this) return "unsupported";
            if (pickerBusy()) return "busy";
            try {
                ProjectTransfer.requireNew(name);
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/zip","application/x-zip-compressed","application/octet-stream"});
                pendingProject=name;
                launchPicker(intent,REQ_PROJECT_ZIP);
                return "started";
            } catch(Exception error) {pendingProject=null;return ProjectTransfer.explain(error);}
        }

        @JavascriptInterface
        public String scanProject(String path) {
            if (sUi!=CodexShellXX.this || !validWorkspace(path)) return "";
            String ticket=UUID.randomUUID().toString();
            scanId=ticket;exportPlan=null;
            execPool().execute(()->{
                try {
                    ProjectTransfer.Plan plan=new ProjectTransfer.Plan(ticket,path);
                    String data=plan.describe().toString();
                    if(sUi!=CodexShellXX.this || !ticket.equals(scanId))return;
                    exportPlan=plan;emitFileEvent("project_scan",data);
                } catch (Exception error) {
                    if(ticket.equals(scanId))emitFileEvent("project_scan","{\"id\":"+JSONObject.quote(ticket)+",\"error\":"+JSONObject.quote(ProjectTransfer.explain(error))+"}");
                }
            });
            return ticket;
        }

        @JavascriptInterface
        public String exportProject(String ticket,String selection) {
            if (sUi!=CodexShellXX.this) return "unsupported";
            ProjectTransfer.Plan plan=exportPlan;
            if(plan==null || !plan.id.equals(ticket) || !plan.id.equals(scanId))return "文件清单已变化，请重新选择";
            try {
                String name=new File(plan.folder).getName()+".zip";
                return startExportFile(name,null,"application/zip",plan.select(selection));
            } catch (Exception error) {return ProjectTransfer.explain(error);}
        }

        @JavascriptInterface
        public String exportOriginal(String path) {
            if(sUi!=CodexShellXX.this) return "unsupported";
            try {
                ProjectTransfer.Item item=ProjectTransfer.single(path);
                return startExportFile(item.name,null,"application/octet-stream",java.util.Collections.singletonList(item));
            } catch(Exception error) {return ProjectTransfer.explain(error);}
        }

        @JavascriptInterface
        public String openTranscript() {
            if (sUi != CodexShellXX.this) return "unsupported";
            return startTranscript();
        }

        @JavascriptInterface
        public String imageCreate(String ticket, String channelId, String model, String prompt, String size, String source) {
            if (sUi!=CodexShellXX.this || ticket==null || !ticket.matches("[a-z0-9-]{5,70}") ||
                    prompt==null || source==null || size==null) return "invalid";
            MobileChannel target=channel(channelId,true);
            if (target==null) return "locked";
            ImageTask task=new ImageTask(ticket);
            if (!imageJob.compareAndSet(null,task)) return "busy";
            execPool().execute(() -> {
                JSONObject res=new JSONObject();
                try {
                    res.put("id",ticket);
                    res.put("path",task.generate(target,model,prompt,size,source));
                } catch (Exception e) {
                    try {
                        String detail=e.getMessage();
                        res.put("error", e instanceof java.net.SocketTimeoutException ? "生成超时，请先检查渠道记录" :
                            e.getClass()==IOException.class && detail!=null && detail.matches("^[\\u4e00-\\u9fff].*") ?
                            detail : "图片请求失败，请检查网络、模型及渠道返回格式");
                    } catch (Exception ignored) {}
                } finally {
                    if (imageJob.compareAndSet(task,null) && sUi==CodexShellXX.this)
                        emit("art","result",res.toString());
                }
            });
            return "started";
        }

        @JavascriptInterface
        public void imageCancel(String ticket) {
            ImageTask task=imageJob.get();
            if (task!=null && task.id.equals(ticket) && imageJob.compareAndSet(task,null)) task.cancel();
        }

        @JavascriptInterface
        public void imageThumbnail(String path) {
            if (path==null || !path.matches("/root/generated_images/[a-f0-9-]{36}[.](jpeg|png|webp)")) return;
            execPool().execute(() -> {
                JSONObject data=new JSONObject();
                try { data.put("path",path).put("jpeg",ImageTask.thumbnail(path)); } catch (Exception ignored) {}
                if (sUi==CodexShellXX.this) emit("art","thumbnail",data.toString());
            });
        }

        @JavascriptInterface
        public String previewImage(String path) {
            if (sUi != CodexShellXX.this || !validWorkspace(path) || AcpSession.imageMime(path) == null) return "";
            String id = UUID.randomUUID().toString();
            currentPreview = id;
            execPool().execute(() -> sendPreview(id, path));
            return id;
        }

        /** 系统语音识别（RecognizerIntent）；结果事件 window.onNative("voice","voice_input", json)。 */
        @JavascriptInterface
        public String startVoiceInput() {
            if (sUi != CodexShellXX.this) return "unsupported";
            return CodexShellXX.this.startVoiceInput();
        }

        /** 系统 TTS 朗读 text（QUEUE_FLUSH）。 */
        @JavascriptInterface
        public String speakText(String text) {
            if (sUi != CodexShellXX.this) return "unsupported";
            if (text == null || text.trim().isEmpty()) return "invalid";
            if (text.length()>MAX_SPEAK_CHARS) return "too-long";
            return ui.post(()->{if (sUi==CodexShellXX.this) CodexShellXX.this.speakText(text);})?"started":"unsupported";
        }

        @JavascriptInterface
        public String stopSpeak() {
            if (sUi != CodexShellXX.this) return "noop";
            return ui.post(()->CodexShellXX.this.stopSpeak())?"ok":"noop";
        }

        /** 系统分享面板分享纯文本。 */
        @JavascriptInterface
        public String shareText(String text) {
            if (sUi != CodexShellXX.this) return "unsupported";
            if(text==null || text.length()>120000)return "invalid";
            return ui.post(()->{
                if(sUi==CodexShellXX.this && !"started".equals(CodexShellXX.this.shareText(text)))
                    emit("file","file_share","{\"ok\":false}");
            })?"started":"unsupported";
        }

        /** 主题变化时同步系统栏/窗口底色（light #fcfdfb / dark #121816），与页面 --paper 一致。 */
        @JavascriptInterface
        public void setChromeTheme(boolean dark) {
            if (sUi != CodexShellXX.this) return;
            ui.post(() -> CodexShellXX.this.applyChrome(dark));
        }

        /** 新接口：mode=system|light|dark，top/bottom=#rrggbb（页面或面板/遮罩背景）；持久化并立即应用。 */
        @JavascriptInterface
        public void setChromeStyle(String mode, String top, String bottom) {
            if (sUi != CodexShellXX.this) return;
            ui.post(() -> CodexShellXX.this.applyChromeStyle(mode, top, bottom));
        }

        /** Antigravity 原生登录：checkOnly 走 login --status；最终结果 emit('antigravity','signin')。 */
        @JavascriptInterface
        public String antigravityLogin(boolean checkOnly) {
            if (sUi != CodexShellXX.this) return "unsupported";
            return CodexShellXX.this.startAntigravityLogin(checkOnly);
        }

        /** Codex 官方 API Key 登录：仅经原生 FLAG_SECURE 弹窗写入 codex login --with-api-key 的 stdin。 */
        @JavascriptInterface
        public String codexApiKeyLogin() {
            if (sUi != CodexShellXX.this) return "unsupported";
            return CodexShellXX.this.startCodexApiKeyLogin();
        }

        /** 查询 Codex / Antigravity 官方账号订阅额度；结果通过 emit('quota','result',json) 返回。 */
        @JavascriptInterface
        public String queryQuota(String engine) {
            if (sUi != CodexShellXX.this) return "unsupported";
            return CodexShellXX.this.startQuotaQuery(engine);
        }

        /** 使用用户已解锁的自定义 HTTPS 渠道轻量翻译单段英文思考过程；结果通过 emit('translate','result',json) 返回。 */
        @JavascriptInterface
        public String translateThought(String requestId, String channelId, String text) {
            if (sUi != CodexShellXX.this) return "unsupported";
            if (requestId == null || requestId.trim().isEmpty() || text == null || text.trim().isEmpty()) return "invalid";
            String clipped = text.trim();
            if (clipped.length() > 6000) clipped = clipped.substring(0, 6000);
            MobileChannel picked = (channelId != null && !channelId.isEmpty()) ? channel(channelId, true) : null;
            if (picked != null && (picked.model == null || picked.model.trim().isEmpty())) {
                picked.close();
                picked = null;
            }
            if (picked == null) {
                for (String cid : channelKeys.keySet()) {
                    MobileChannel cand = channel(cid, true);
                    if (cand == null) continue;
                    if (cand.model != null && !cand.model.trim().isEmpty()) { picked = cand; break; }
                    cand.close();
                }
            }
            if (picked == null) return "no_channel";
            final MobileChannel target = picked;
            final String reqId = requestId.trim();
            final String prompt = "请将以下 AI 思考过程精准翻译为简洁自然的简体中文，保留代码标识符、文件名与命令，仅输出译文：\n\n" + clipped;
            execPool().execute(() -> {
                final DirectChat.Call call = new DirectChat.Call();
                final StringBuilder buf = new StringBuilder();
                Thread timer = new Thread(() -> {
                    try { Thread.sleep(20000L); call.cancel(); } catch (InterruptedException ignored) {}
                }, "cm-tr-timeout");
                timer.setDaemon(true);
                timer.start();
                String err = "";
                try {
                    target.streamText(prompt, new JSONArray(), call, chunk -> {
                        if (chunk != null && buf.length() < 16000) buf.append(chunk);
                    });
                } catch (ChatProtocol.Problem known) {
                    err = known.getMessage();
                } catch (Throwable ignored) {
                    err = "翻译请求超时或连接失败";
                } finally {
                    timer.interrupt();
                    target.close();
                }
                try {
                    JSONObject res = new JSONObject();
                    res.put("requestId", reqId);
                    String out = buf.toString().trim();
                    if (err.isEmpty() && !out.isEmpty()) {
                        res.put("ok", true);
                        res.put("text", out);
                    } else {
                        res.put("ok", false);
                        res.put("error", err.isEmpty() ? "翻译结果为空" : err);
                    }
                    if (sUi == CodexShellXX.this) emit("translate", "result", res.toString());
                } catch (Throwable ignored) {}
            });
            return "started";
        }

        @JavascriptInterface
        public String alertState() {
            if (sUi != CodexShellXX.this || alerts == null)
                return "{\"allowed\":false,\"enabled\":false,\"done\":false,\"error\":false,\"permission\":false}";
            return alerts.state();
        }

        @JavascriptInterface
        public String setAlerts(boolean enabled, boolean done, boolean error, boolean permission) {
            if (sUi != CodexShellXX.this || alerts == null) return "unsupported";
            return alerts.set(enabled, done, error, permission);
        }

        /** Only the user can change system notification settings. Always target this package. */
        @JavascriptInterface
        public String openAlertSettings() {
            if (sUi != CodexShellXX.this || alerts == null || !alerts.enabled()) return "unsupported";
            return ui.post(() -> {
                if (sUi != CodexShellXX.this || !alerts.enabled()) return;
                try {
                    startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName()));
                } catch (Exception unavailable) {
                    try {
                        startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", getPackageName(), null)));
                    } catch (Exception ignored) { emit("alert", "settings_error", ""); }
                }
            }) ? "started" : "unsupported";
        }

        @JavascriptInterface
        public String acpState() {
            AcpSession active = sAcp;
            return sessionState(active, (active != null && active.isDirect()) ||
                    (runtimeIssue.isEmpty() && mLaunch != null && runtime != null));
        }

        private String acpSessionError(String message) {
            try {
                return new JSONObject().put("status", "error").put("error", message).toString();
            } catch (Throwable ignored) { return "{\"status\":\"error\",\"error\":\"invalid\"}"; }
        }

        /** All live sessions for the Hive multi-seat UI. The focused one carries focused=true. */
        @JavascriptInterface
        public String acpSessions() { return sessionsStateJson(); }

        /** Create an independent ACP session without disturbing the focused single-chat session. */
        @JavascriptInterface
        public String acpSessionOpen(String cwd, String sid, String channel, boolean restricted,
                                     String engine, boolean focus) {
            if (sUi != CodexShellXX.this) return acpSessionError("界面已关闭");
            String channelId = channel == null ? "" : channel;
            String engineName = engine == null ? "" : engine;
            if (!validEngine(engineName, channelId, restricted)) return acpSessionError("引擎或渠道参数无效");
            if (!validWorkspace(cwd) || sid == null) return acpSessionError("项目目录无效");
            boolean direct = "direct".equals(engineName);
            if (!sid.isEmpty() && direct != sid.startsWith("direct-")) return acpSessionError("会话 ID 与引擎不匹配");
            if (direct && !sid.isEmpty() && !sid.matches("direct-[a-f0-9-]{36}")) return acpSessionError("会话 ID 格式无效");
            if (!direct && (!runtimeIssue.isEmpty() || mLaunch == null || runtime == null)) return acpSessionError("本机引擎不可用");
            synchronized (ACP_LOCK) {
                for (String key : new ArrayList<>(sSessions.keySet()))
                    if (sSessions.get(key) == null || sSessions.get(key).closed) sSessions.remove(key);
                if (sSessions.size() >= MAX_SEATS) return acpSessionError("并发会话已达上限 " + MAX_SEATS);
                MobileChannel profile = channelId.isEmpty() ? null : channel(channelId, true);
                if (!channelId.isEmpty() && profile == null) return acpSessionError("渠道尚未解锁或已不存在");
                AcpSession s = new AcpSession(getSharedPreferences(PREFS, MODE_PRIVATE),
                        appVersion(), runtimeRepo, runtime, mLaunch);
                s.cwd = cwd;
                s.engine = engineName;
                s.channel = profile;
                s.restricted = restricted;
                s.resumeId = sid.trim();
                sSessions.put(s.connectionId, s);
                if (focus) sAcp = s;
                s.start();
                try {
                    return new JSONObject().put("status", "starting")
                            .put("connectionId", s.connectionId).toString();
                } catch (Throwable ignored) { return "{\"status\":\"starting\",\"connectionId\":\"" + s.connectionId + "\"}"; }
            }
        }

        @JavascriptInterface
        public String acpSessionClose(String connectionId) {
            AcpSession s;
            synchronized (ACP_LOCK) {
                s = sSessions.remove(connectionId);
                if (s == null && sAcp != null && connectionId != null && connectionId.equals(sAcp.connectionId)) s = sAcp;
                if (s == null) {
                    try { return new JSONObject().put("ok", false).put("error", "会话不存在").toString(); }
                    catch (Throwable ignored) { return "{\"ok\":false}"; }
                }
                if (s == sAcp) sAcp = null;
            }
            s.stop();
            try { return new JSONObject().put("ok", true).put("connectionId", connectionId).toString(); }
            catch (Throwable ignored) { return "{\"ok\":true}"; }
        }

        @JavascriptInterface
        public String acpSessionFocus(String connectionId) {
            synchronized (ACP_LOCK) {
                AcpSession s = sSessions.get(connectionId);
                if (s == null || s.closed) return "not found";
                sAcp = s;
                return "ok";
            }
        }

        /* ---- Hive Mode (Phase 2) bridge: pure state lives in HiveCoordinator ---- */
        @JavascriptInterface
        public String hiveState() { return hive.stateJson(); }

        @JavascriptInterface
        public String hiveInit(String goal, int maxRounds) { return hive.init(goal, maxRounds); }

        @JavascriptInterface
        public String hiveClose() { hive.close(); return hive.stateJson(); }

        @JavascriptInterface
        public String hiveSetChair(String chair) { return hive.setChair(chair); }

        @JavascriptInterface
        public String hiveSetPaused(boolean paused) { return hive.setPaused(paused); }

        @JavascriptInterface
        public String hiveSeatAdd(String seatId, String engine, String label, String role,
                                  String connectionId, String cwd, String worktree) {
            return hive.addSeat(seatId, engine, label, role, connectionId, cwd, worktree);
        }

        @JavascriptInterface
        public String hiveSeatRemove(String seatId) { return hive.removeSeat(seatId); }

        @JavascriptInterface
        public String hiveDispatch(String fromId, String toSeatId, boolean isAutoHop) {
            return hive.dispatch(fromId, toSeatId, isAutoHop);
        }

        @JavascriptInterface
        public String hiveRollback(String dispatchId) { return hive.rollback(dispatchId); }

        @JavascriptInterface
        public String hiveBoardUpdate(int expectedRevision, String tasksJson) {
            return hive.updateBoard(expectedRevision, tasksJson);
        }

        @JavascriptInterface
        public String hiveWorktreeCreate(String repoCwd, String hiveId, String seatId) {
            String path = HiveCoordinator.worktreePath(hiveId, seatId);
            if (path == null || !validWorkspace(repoCwd) || runtime == null || mLaunch == null) return "unsupported";
            startHiveWorktree(repoCwd, hiveId, seatId, path);
            return "started";
        }

        /* ---- Virtual Screen Phase 3 bridge (lazy controller; fail-closed) ---- */
        @JavascriptInterface
        public String hiveScreenPrompt(String connection,String conversation,String turn,String text,String jpeg) {
            AcpSession s=lookupSession(connection);
            if (s==null || s==sAcp || sUi!=CodexShellXX.this || jpeg==null || jpeg.length()>1024*1024 ||
                    !jpeg.startsWith("/9j/") || getVscreen().state!=VirtualScreenController.State.RUNNING) return "-1";
            synchronized (s.lock) {
                if (!s.ready || s.closed || !s.acceptsTurn(connection,conversation,turn)) return "-1";
                try {
                    JSONArray parts=new JSONArray();
                    parts.put(new JSONObject().put("type","text").put("text",text));
                    parts.put(new JSONObject().put("type","image").put("mimeType","image/jpeg").put("data",jpeg));
                    String result=s.sendPromptWithBlocks(parts);
                    if (!"-1".equals(result)) s.trackTurn(conversation,turn);
                    return result;
                } catch (Exception e) { return "-1"; }
            }
        }

        @JavascriptInterface
        public String vscreenState() { return getVscreen().stateJson(); }

        @JavascriptInterface
        public String vscreenAuthorize() {
            if (sUi!=CodexShellXX.this || !DisplayLink.instance.running()) return "offline";
            if (DisplayLink.instance.authorized()) return "granted";
            try {
                DisplayLink.instance.request(displayPermission);
                return "pending";
            } catch (Throwable e) { return "failed"; }
        }

        @JavascriptInterface
        public String vscreenStartAsync(int w, int h, int dpi, boolean trusted) {
            if (sUi!=CodexShellXX.this || !vsStarting.compareAndSet(false,true)) return "busy";
            VirtualScreenController controller=getVscreen();
            execPool().execute(() -> {
                String result;
                try { result=controller.start(w,h,dpi,trusted); }
                finally { vsStarting.set(false); }
                if (sUi==CodexShellXX.this) emit("vscreen","started",result);
                else controller.stop();
            });
            return "starting";
        }

        @JavascriptInterface
        public String vscreenProbe() { return getVscreen().privilege().probe(); }

        @JavascriptInterface
        public String vscreenSetEnabled(boolean enabled) {
            getVscreen().setEnabled(enabled);
            return getVscreen().stateJson();
        }

        @JavascriptInterface
        public String vscreenSetPrivilege(String mode) {
            boolean ok = getVscreen().privilege().setPreferred(mode);
            return ok ? getVscreen().stateJson() : "invalid";
        }

        @JavascriptInterface
        public String vscreenSetAllowlist(String csv) {
            getVscreen().setAllowlist(csv);
            return getVscreen().stateJson();
        }

        @JavascriptInterface
        public String vscreenStart(int w, int h, int dpi, boolean tryTrusted) {
            return getVscreen().start(w, h, dpi, tryTrusted);
        }

        @JavascriptInterface
        public String vscreenRotate(int w, int h) {
            return getVscreen().rotate(w, h);
        }

        @JavascriptInterface
        public String vscreenStop() { return getVscreen().stop(); }

        @JavascriptInterface
        public String vscreenEmergencyStop() { return getVscreen().emergencyStop(); }

        @JavascriptInterface
        public String vscreenLaunch(String pkg) { return getVscreen().launch(pkg); }

        @JavascriptInterface
        public String vscreenAction(String type, int x, int y, int x2, int y2, String text) {
            return getVscreen().action(type, x, y, x2, y2, text);
        }

        @JavascriptInterface
        public String vscreenCapture() { return getVscreen().capture(); }

        @JavascriptInterface
        public String vscreenAdbPair(String hostPort, String code) {
            return getVscreen().adbPair(hostPort, code);
        }

        @JavascriptInterface
        public String vscreenAdbConnect(String hostPort) {
            return getVscreen().adbConnect(hostPort);
        }

        @JavascriptInterface
        public String vscreenApps() { return getVscreen().listLaunchableApps(); }

        private File mcpRootDir() {
            if (pathHasSymlink("/root")) return null;
            return workspaceHostDir("/root");
        }

        @JavascriptInterface
        public String mcpList() { return McpConfigStore.list(mcpRootDir()); }

        @JavascriptInterface
        public String mcpUpsert(String target, String name, String specJson) {
            return McpConfigStore.upsert(mcpRootDir(), target, name, specJson);
        }

        @JavascriptInterface
        public String mcpToggle(String target, String name, boolean enabled) {
            return McpConfigStore.toggle(mcpRootDir(), target, name, enabled);
        }

        @JavascriptInterface
        public String mcpDelete(String target, String name) {
            return McpConfigStore.delete(mcpRootDir(), target, name);
        }

        @JavascriptInterface
        public String mcpSync(String fromTarget, String toTarget, String name) {
            return McpConfigStore.sync(mcpRootDir(), fromTarget, toTarget, name);
        }

        @JavascriptInterface
        public String sshList() { return SshHostStore.list(mcpRootDir()); }

        @JavascriptInterface
        public String sshUpsert(String specJson) { return SshHostStore.upsert(mcpRootDir(), specJson); }

        @JavascriptInterface
        public String sshDelete(String id) { return SshHostStore.delete(mcpRootDir(), id); }

        @JavascriptInterface
        public String sshProbe(String id) {
            String cmd = SshHostStore.buildProbeCommand(mcpRootDir(), id);
            if (cmd == null) return "";
            return execIn(cmd, guestRoot());
        }

        @JavascriptInterface
        public String sshExec(String id, String remoteCmd) {
            String cmd = SshHostStore.buildExecCommand(mcpRootDir(), id, remoteCmd);
            if (cmd == null) return "";
            return execIn(cmd, guestRoot());
        }

        /** 通过 SSH 隧道直连远端主机的 codex-acp / antigravity acp 会话。 */
        @JavascriptInterface
        public String openSshSession(String hostId, String engine, boolean restricted) {
            if (sUi != CodexShellXX.this) return "invalid";
            if (!runtimeIssue.isEmpty() || mLaunch == null || runtime == null) return "unsupported";
            File rootDir = mcpRootDir();
            SshHostStore.HostRecord host = SshHostStore.findHost(rootDir, hostId);
            if (host == null) return "invalid";
            String eng = "antigravity".equals(engine) ? "antigravity"
                    : "codex".equals(engine) ? "codex"
                    : ("antigravity".equals(host.remoteAgent) ? "antigravity" : "codex");
            boolean effRestricted = restricted && !"antigravity".equals(eng);
            synchronized (ACP_LOCK) {
                AcpSession previous = sAcp;
                if (previous != null && previous.hasTurn()) return "busy";
                acpStop();
                AcpSession s = ensureAcp();
                s.cwd = "/root";
                s.engine = eng;
                s.channel = null;
                s.restricted = effRestricted;
                s.resumeId = "";
                s.sshHostId = host.id;
                s.sshHostLabel = host.name;
                s.sshRemoteWorkdir = host.remoteWorkdir;
                s.sshRootDir = rootDir;
                s.start();
                return "starting";
            }
        }

        /** 异步跑一条 shell：立即返回 id，输出分批回推 */
        @JavascriptInterface
        public String exec(String cmd) {
            return execIn(cmd, guestRoot());
        }

        @JavascriptInterface
        public String execIn(String cmd, String cwd) {
            if (!validWorkspace(cwd)) return "";
            final String id = UUID.randomUUID().toString();
            launching.put(id, true);
            execPool().execute(() -> {
                try {
                    if (!launching.containsKey(id)) { emit(id, "exit", "130"); return; }
                    List<String> argv = shellArgs(cmd, cwd);

                    Map<String, String> env = new HashMap<>();
                    env.put("HOME", "/root");
                    env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
                    env.put("TERM", "xterm-256color");
                    env.put("LANG", "C.UTF-8");

                    Process p = launchProc(runtime, mLaunch, env, "/root", argv);
                    running.put(id, p);
                    if (launching.remove(id) == null) { kill(id); emit(id, "exit", "130"); return; }
                    emit(id, "start", "");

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
                    kill(id);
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
            launching.remove(id);
            Process p = running.remove(id);
            if (p != null) {
                try { p.destroy(); } catch (Throwable ignored) {}
                try { if (p.isAlive()) p.destroyForcibly(); } catch (Throwable ignored) {}
            }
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

    MobileChannel channel(String id,boolean unlock) {
        if(id==null || id.isEmpty()) return null;
        try {
            String descriptor=getSharedPreferences(CHANNEL_PREFS,MODE_PRIVATE).getString(id,null);
            String key=unlock ? channelKeys.get(id):null;
            if(descriptor==null || (unlock && key==null)) return null;
            JSONObject profile=new JSONObject(descriptor);
            return new MobileChannel(id,profile.getString("name"),profile.getString("base"),profile.getString("model"),key,profile.optString("protocol","responses"));
        } catch(Exception e) {return null;}
    }

    static final class ChannelDraft {
        final String sourceId, base, protocol;
        private final String token;

        ChannelDraft(MobileChannel source, String token) {
            this.sourceId = source.id;
            this.base = source.base;
            this.protocol = source.protocol;
            this.token = token;
        }

        String keyFor(MobileChannel target) {
            if (!base.equals(target.base) || !protocol.equals(target.protocol)) return null;
            if (!sourceId.isEmpty() && !token.equals(channelKeys.get(sourceId))) return null;
            return token;
        }
    }

    void clearChannelRequest() {
        if (channelRequest!=null) channelRequest.stop();
        channelDraft = null;
    }

    static boolean channelInUse(AcpSession active, String id) {
        return active != null && !active.closed && active.channel != null && active.channel.id.equals(id);
    }

    // The old immutable profile contains the previous key. Detach every session on this
    // channel under the same lock as openSession and prompt submission, then release the
    // transports off the Android UI thread.
    static List<AcpSession> replaceKeyAll(String id, String token) {
        synchronized (ACP_LOCK) {
            List<AcpSession> affected = new ArrayList<>();
            for (AcpSession s : sSessions.values()) if (channelInUse(s, id)) affected.add(s);
            if (sAcp != null && channelInUse(sAcp, id) && !affected.contains(sAcp)) affected.add(sAcp);
            for (AcpSession s : affected)
                if (s.hasTurn()) throw new IllegalStateException("请先停止当前任务，再更换密钥");
            for (AcpSession s : affected) {
                if (s == sAcp) sAcp = null;
                sSessions.remove(s.connectionId);
            }
            channelKeys.put(id, token);
            return affected;
        }
    }

    /** Kept for the single-session callers/tests: returns the detached focused session if any. */
    static AcpSession replaceKey(String id, String token) {
        AcpSession focused = sAcp;
        List<AcpSession> affected = replaceKeyAll(id, token);
        if (focused != null && affected.contains(focused)) return focused;
        return affected.isEmpty() ? null : affected.get(0);
    }

    /** One UI operation owns its dialog, timeout and HTTP request. Late callbacks from a
     * dismissed form cannot unlock a channel or update a replacement form. */
    final class ChannelRequest {
        final MobileChannel target;
        final String action, requestId;
        AlertDialog dialog;
        MobileChannel runningProbe;
        android.widget.CheckBox reveal;
        boolean reconnect;
        long startTime;
        final Runnable timeout = ()->finish(null, "请求超时，请检查服务地址和网络", false);

        ChannelRequest(MobileChannel target, String action, String requestId) {
            this.target = target;
            this.action = action;
            this.requestId = requestId;
        }

        String enqueue() {
            return ui.post(this::begin) ? "started" : "unsupported";
        }

        boolean current() {
            return channelRequest==this && sUi==CodexShellXX.this && !isFinishing();
        }

        void begin() {
            if (sUi!=CodexShellXX.this || isFinishing()) return;
            if (channelRequest!=null) channelRequest.stop();
            channelRequest=this;
            String key=null;
            if (target.id.isEmpty() || "save".equals(action)) {
                if (channelDraft!=null) key=channelDraft.keyFor(target);
                if (key==null) channelDraft=null;
            } else if (requestId!=null) key=channelKeys.get(target.id);
            if (key==null) askForKey();
            else submit(key);
        }

        void askForKey() {
            EditText field=new EditText(CodexShellXX.this);
            field.setSingleLine(true);
            field.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
            field.setHint("API Key");
            field.setTextDirection(android.view.View.TEXT_DIRECTION_LTR);
            field.setSaveEnabled(false);
            field.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING |
                    android.view.inputmethod.EditorInfo.IME_FLAG_NO_EXTRACT_UI | android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
            android.widget.LinearLayout entry=new android.widget.LinearLayout(CodexShellXX.this);
            int pad=Math.round(getResources().getDisplayMetrics().density*18);
            entry.setPadding(pad,0,pad,0);
            entry.setGravity(android.view.Gravity.CENTER_VERTICAL);
            entry.setOrientation(android.widget.LinearLayout.HORIZONTAL);
            entry.addView(field,new android.widget.LinearLayout.LayoutParams(0,-2,1));
            reveal=new android.widget.CheckBox(CodexShellXX.this);
            reveal.setText("显示");
            reveal.setContentDescription("显示密钥");
            reveal.setSaveEnabled(false);
            reveal.setMinHeight(Math.round(getResources().getDisplayMetrics().density*48));
            reveal.setOnCheckedChangeListener((button,visible)->{
                int end=field.getSelectionEnd();
                field.setTransformationMethod(visible?null:android.text.method.PasswordTransformationMethod.getInstance());
                if (end>=0 && end<=field.length()) field.setSelection(end);
            });
            entry.addView(reveal);
            String summary=target.base+"\n协议  "+("chat".equals(target.protocol)?"Chat Completions":"Responses");
            if (!target.model.isEmpty()) summary+="\n模型  "+target.model;
            if (requestId!=null) summary+=target.testsModel(action)
                    ? "\n\n将发送一次 “Reply OK.” 流式测试请求，可能计费。" : "\n\n将请求此服务的 /models 目录。";
            if ("unlock".equals(action) && channelInUseAny(target.id))
                summary+="\n\n更新密钥将断开旧连接，需手动重连。";
            summary+="\n\n仅向可信服务提供密钥。退出应用进程后需重新输入。";
            String accept = requestId==null ? ("unlock".equals(action)?"确认密钥":"保存渠道") :
                    target.testsModel(action)?"测试连接":"拉取模型";
            dialog=new AlertDialog.Builder(CodexShellXX.this).setTitle("核对服务并输入密钥")
                    .setMessage(summary).setView(entry).setNegativeButton("取消",(d,i)->finish(null,null,true))
                    .setPositiveButton(accept,null).create();
            dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
            dialog.getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            dialog.setOnCancelListener(d->finish(null,null,true));
            dialog.setOnDismissListener(d->{field.setText("");reveal=null;});
            dialog.show();
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view->{
                if (!current()) return;
                String token=field.getText().toString().trim();
                if (!token.matches("[!-~]{1,4096}")) { field.setError("请输入有效的 API Key"); return; }
                dialog.dismiss();
                dialog=null;
                submit(token);
            });
        }

        void submit(String token) {
            if (!current()) return;
            try {
                if (target.id.isEmpty()) {
                    if (channelDraft==null) channelDraft = new ChannelDraft(target, token);
                } else {
                    if ("save".equals(action) || "add".equals(action)) {
                        SharedPreferences prefs=getSharedPreferences(CHANNEL_PREFS, MODE_PRIVATE);
                        if (prefs.getAll().size()>=12) {
                            finish(null,"最多保存 12 条渠道，请先删除不需要的记录",false);
                            return;
                        }
                        if (!prefs.edit().putString(target.id,target.descriptor().toString()).commit()) throw new IOException();
                    }
                    List<AcpSession> detached = null;
                    synchronized (ACP_LOCK) {
                        if (channel(target.id,false)==null) throw new IOException();
                        if ("unlock".equals(action)) {
                            try { detached = replaceKeyAll(target.id, token); }
                            catch (IllegalStateException busy) { finish(null,busy.getMessage(),false); return; }
                        } else channelKeys.put(target.id,token);
                    }
                    if (detached != null && !detached.isEmpty()) {
                        reconnect = true;
                        for (AcpSession old : detached) execPool().execute(old::stop);
                    }
                }
                if (requestId==null) {
                    channelDraft=null;
                    finish(null,null,false);
                    return;
                }
                final MobileChannel probe=target.withKey(token);
                runningProbe=probe;
                startTime=System.nanoTime();
                ui.postDelayed(timeout,35000);
                execPool().execute(()->{
                    try {
                        JSONObject result=probe.probe(action);
                        ui.post(()->finish(result,null,false));
                    } catch (Exception ignored) {
                        ui.post(()->finish(null,"无法完成检测，请重试",false));
                    }
                });
            } catch (Exception ignored) {
                finish(null,requestId==null ? "渠道信息无法保存" : "无法启动检测，请重试",false);
            }
        }

        void finish(JSONObject result, String error, boolean cancelled) {
            if (!current()) return;
            stop();
            try {
                JSONObject event=result!=null ? result : new JSONObject();
                event.put("id",target.id);
                if (error!=null) event.put("error",error);
                if (cancelled) event.put("cancelled",true);
                if (requestId!=null) {
                    event.put("action",action).put("requestId",requestId);
                    if (result==null) event.put("ok",false).put("scope",target.testsModel(action) ? "model" : "catalog")
                            .put("elapsedMs",startTime==0 ? 0 : (System.nanoTime()-startTime)/1000000L);
                    if (target.id.isEmpty()) event.put("hasKey",channelDraft!=null && channelDraft.keyFor(target)!=null);
                    else event.put("unlocked",channelKeys.containsKey(target.id));
                    emit("channel","probe",event.toString());
                } else {
                    if ("save".equals(action)) event.put("draft",true);
                    if ("unlock".equals(action)) event.put("unlock",true).put("reconnect",reconnect);
                    emit("channel",cancelled ? "save_cancelled" : error!=null ? "save_error" : "saved",event.toString());
                }
            } catch (Exception ignored) { }
        }

        void stop() {
            channelRequest=null;
            ui.removeCallbacks(timeout);
            if (dialog!=null) dialog.dismiss();
            if (runningProbe!=null) runningProbe.close();
        }
    }

    // ------------------------------------------------------------------ ACP

    /** Snapshot identity and queue ownership together, including before session/new returns. */
    static String sessionState(AcpSession s, boolean supported) {
        JSONObject o = new JSONObject();
        try {
            o.put("supported", supported);
            synchronized (s == null ? ACP_LOCK : s.lock) {
                o.put("ready", s != null && s.ready);
                o.put("starting", s != null && s.starting);
                o.put("closed", s == null || s.closed);
                o.put("sessionId", s == null ? "" : s.sessionId);
                o.put("connectionId", s == null ? "" : s.connectionId);
                o.put("localId", s == null ? "" : s.localId);
                o.put("turnId", s == null ? "" : s.turnId);
                o.put("cwd", s == null ? "/root" : s.cwd);
                o.put("engine", s == null ? "codex" : s.engine);
                o.put("channel", s == null || s.channel == null ? "" : s.channel.id);
                o.put("sshHostId", s == null || s.sshHostId == null ? "" : s.sshHostId);
                o.put("sshHostLabel", s == null || s.sshHostLabel == null ? "" : s.sshHostLabel);
                o.put("sshRemoteWorkdir", s == null || s.sshRemoteWorkdir == null ? "" : s.sshRemoteWorkdir);
                o.put("channelModel", s == null || s.channel == null ? "" : s.channel.model);
                o.put("restricted",s!=null && s.restricted);
                o.put("serviceActive",s!=null && s.runtimeServiceAcquired);
                o.put("queued", s == null ? 0 : s.queue.size());
                o.put("lastError", s == null ? "" : s.lastError);
                o.put("toolStatus", s == null ? "" : s.toolStatus);
                o.put("startupDiagnostic", s == null ? "" : s.startupDiagnostic);
                o.put("status", s == null ? "" : s.status);
                o.put("busy", s != null && s.busy);
                o.put("cancelling", s != null && s.busy && s.discardUpdates);
                o.put("auth", s == null ? "unknown" : s.auth);
                o.put("authDetail", s == null ? "" : s.authDetail);
            }
        } catch (Throwable ignored) {}
        return o.toString();
    }

    String appVersion() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (Exception ignored) { return "unknown"; }
    }

    static void ensureRuntime(AcpSession owner) throws Exception {
        Object runtime = owner.runtime;
        if (runtime == null) throw new IllegalStateException("Ubuntu 运行时启动器未找到");
        Method ready = runtime.getClass().getMethod("e");
        final Object repo = owner.runtimeRepo;
        if (repo == null) throw new IllegalStateException("Ubuntu 运行时仓库未找到，无法安装 rootfs");

        // 安装任务属于仓库。关闭/重建会话只结束等待，不能取消或重复启动同一个安装。
        synchronized (INSTALL_LOCK) {
            if (owner.closed) throw new IllegalStateException("ACP 会话已关闭");
            Object job = runtimeInstallJob(repo);
            boolean installing = job != null && runtimeJobActive(job);
            if (!installing && Boolean.TRUE.equals(ready.invoke(runtime))) return;
            owner.event("acp_status", "正在安装 Ubuntu 运行时，首次启动可能需要几分钟…");
            emitInstallProgress(owner, 2, "正在准备 Ubuntu 运行时镜像…", false);
            if (!installing) {
                try {
                    repo.getClass().getMethod("c").invoke(repo);
                } catch (InvocationTargetException e) {
                    Throwable cause = e.getCause();
                    if (cause instanceof Exception) throw (Exception) cause;
                    throw e;
                }
                if (runtimeInstallJob(repo) == null && !Boolean.TRUE.equals(ready.invoke(runtime))) {
                    throw new IllegalStateException("未能启动 rootfs 安装任务：" + runtimeStatus(repo));
                }
            }
        }

        long start = System.nanoTime();
        int lastPct = 2;
        while (System.nanoTime() - start < 600_000_000_000L) {
            if (owner.closed) throw new IllegalStateException("ACP 会话已关闭");
            Object job = runtimeInstallJob(repo);
            if (job == null || !runtimeJobActive(job)) {
                if (Boolean.TRUE.equals(ready.invoke(runtime))) {
                    emitInstallProgress(owner, 100, "Ubuntu 运行时已就绪", true);
                    return;
                }
                String status = runtimeStatus(repo);
                boolean failed = status.contains("phase=ERROR")
                        || status.contains("step=安装已取消")
                        || status.contains("error=安装已取消");
                String outcome = failed ? "Ubuntu 运行时安装失败" : "Ubuntu 安装任务已结束，但运行时仍未就绪";
                throw new IllegalStateException(outcome + "：" + status);
            }
            long elapsedMs = (System.nanoTime() - start) / 1_000_000L;
            String st = runtimeStatus(repo);
            int pct = Math.max(lastPct, estimateInstallPercent(st, elapsedMs));
            lastPct = pct;
            emitInstallProgress(owner, pct, installStepLabel(st, pct), false);
            if (Thread.currentThread().isInterrupted()) throw new InterruptedException("等待 Ubuntu 运行时安装时被中断");
            Thread.sleep(500);
        }
        throw new IllegalStateException("等待 Ubuntu 运行时安装超时：" + runtimeStatus(repo));
    }

    static int estimateInstallPercent(String status, long elapsedMs) {
        if (status != null) {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("progress=([0-9]+(?:\\.[0-9]+)?)").matcher(status);
            if (m.find()) {
                try {
                    double v = Double.parseDouble(m.group(1));
                    int p = v <= 1.0 && v > 0 ? (int) Math.round(v * 100.0) : (int) Math.round(v);
                    return Math.max(1, Math.min(99, p));
                } catch (NumberFormatException ignored) {}
            }
        }
        // Smooth asymptotic curve over ~90s typical extraction so the user sees steady progress.
        double frac = 1.0 - Math.exp(-(elapsedMs / 1000.0) / 42.0);
        return Math.max(3, Math.min(96, (int) Math.round(3 + frac * 93.0)));
    }

    static String installStepLabel(String status, int pct) {
        if (status != null) {
            int idx = status.indexOf("step=");
            if (idx >= 0) {
                int end = status.indexOf(',', idx);
                String raw = (end > idx ? status.substring(idx + 5, end) : status.substring(idx + 5)).trim();
                if (!raw.isEmpty() && raw.length() <= 48 && !"null".equals(raw)) return raw;
            }
        }
        if (pct < 15) return "正在校验 Ubuntu 运行时镜像…";
        if (pct < 78) return "正在解压 Ubuntu 24.04 运行环境…";
        if (pct < 95) return "正在配置 Node 与本地 CLI 工具…";
        return "即将完成，正在启动本地引擎…";
    }

    private static void emitInstallProgress(AcpSession owner, int percent, String step, boolean done) {
        try {
            String safe = step == null ? "" : step.replace("\\", "\\\\").replace("\"", "\\\"");
            owner.event("acp_install", "{\"percent\":" + percent + ",\"step\":\"" + safe + "\",\"done\":" + done + "}");
        } catch (Throwable ignored) {}
    }

    static Object runtimeInstallJob(Object repo) throws Exception {
        return repo.getClass().getField("o").get(repo);
    }

    static boolean runtimeJobActive(Object job) throws Exception {
        return Boolean.TRUE.equals(job.getClass().getMethod("a").invoke(job));
    }

    static String runtimeStatus(Object repo) {
        try {
            Object flow = repo.getClass().getField("g").get(repo);
            Object value = flow.getClass().getMethod("getValue").invoke(flow);
            return value == null ? "" : String.valueOf(value);
        } catch (Throwable t) {
            return "runtime status unavailable: " + t.getClass().getSimpleName();
        }
    }

    static boolean validWorkspace(String cwd) {
        if ("/root".equals(cwd)) return true;
        if (cwd == null || !cwd.startsWith("/root/") || cwd.length() > 4096) return false;
        for (String part : cwd.substring(6).split("/", -1)) {
            if (part.isEmpty() || part.startsWith(".")) return false;
            for (int i = 0; i < part.length(); i++) {
                char c = part.charAt(i);
                if (c < 32 || c == 127 || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return false;
            }
        }
        return true;
    }

    static String runtimeText(String asset) throws IOException {
        try (InputStream in = runtimeAssets.open("runtime/" + asset)) {
            return readTranscript(in);
        }
    }

    static String stageRuntimeFile(String asset, List<File> cleanup) throws IOException {
        File files = new File(sFilesDir).getCanonicalFile();
        File base = new File(files, "runtime/rootfs/root/.codex-mobile");
        if (!base.isDirectory() || !base.equals(base.getCanonicalFile()))
            throw new IOException("无法定位 Ubuntu 工具目录");
        File tmp = File.createTempFile(".moss-", ".tmp", base);
        cleanup.add(tmp);
        try (InputStream in = runtimeAssets.open("runtime/" + asset);
             OutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        }
        return "/root/.codex-mobile/" + tmp.getName();
    }

    static int runToolSetup(AcpSession session, String host, String python) throws Exception {
        String[] lock = runtimeText("tools.lock").split("\\n");
        if (lock.length != 4) throw new IOException("工具清单不完整");
        Map<String,String> env = new HashMap<>();
        env.put("HOME", "/root");
        env.put("PATH", "/root/.codex-mobile/bin:/root/.local/bin:/usr/local/bin:/usr/bin:/bin");
        List<String> args = java.util.Arrays.asList("/bin/bash", "-c", runtimeText("tools.sh"),
                "mossterm-tools", "/root/.codex-mobile", "/usr/local/bin",
                lock[0], lock[1], lock[2], lock[3], host, python);
        Process setup = launchProc(session.runtime, session.mLaunch, env, "/root", args);
        try {
            setup.getOutputStream().close();
            if (!setup.waitFor(120, TimeUnit.SECONDS)) throw new IOException("本机工具准备超时，请重新连接");
            return setup.exitValue();
        } finally {
            setup.destroy();
        }
    }

    static void prepareCodexHost(AcpSession session) throws Exception {
        if (runtimeAssets == null || session.isAntigravity() || !session.sshHostId.isEmpty()) return;
        synchronized (CODEX_HOST_LOCK) {
            if (session.closed) return;
            session.event("acp_status", "正在检查 Codex 工具和 Python…");
            int code = runToolSetup(session, "", "");
            if (code >= 41 && code <= 43 && !session.closed) {
                int missing = code - 40;
                session.event("acp_status", "正在安装缺少的本机工具…");
                List<File> cleanup = new ArrayList<>();
                try {
                    String host = (missing & 1) != 0 ? stageRuntimeFile("codex-code-mode-host", cleanup) : "";
                    String python = (missing & 2) != 0 ? stageRuntimeFile("python.tar.gz", cleanup) : "";
                    code = runToolSetup(session, host, python);
                } finally {
                    for (File tmp : cleanup) if (tmp.exists() && !tmp.delete()) Log.w(TAG, "Tool staging cleanup failed");
                }
            }
            Log.i(TAG, "Codex tool setup exit=" + code);
            switch (code) {
                case 0: session.toolStatus = "宿主可执行，Python 3 可用"; return;
                case 20: session.toolStatus = "自定义 CLI，未检查配套工具"; return;
                case 14: case 15: case 16:
                    session.toolStatus = "宿主可执行，Python 安装或启动失败 (" + code + ")"; return;
                case 10: throw new IOException("无法读取 Codex CLI 版本");
                case 11: throw new IOException("工具宿主路径被占用，请检查 codex-code-mode-host");
                case 12: throw new IOException("工具宿主校验或安装失败，请检查剩余空间");
                case 13: throw new IOException("codex-code-mode-host 无法执行");
                default: throw new IOException("本机工具准备失败 (" + code + ")");
            }
        }
    }

    // A path is an argv value, never shell syntax. Re-check the physical directory in the guest
    // before every command, in case a saved project was removed or replaced by a symlink.
    static List<String> shellArgs(String command, String cwd) {
        List<String> argv = new ArrayList<>();
        argv.add("/bin/bash");
        argv.add("-lc");
        // Ubuntu's /etc/profile.d/antigravity.sh replaces the launcher's PATH.
        // codex-acp locates its child by name, as do the terminal login commands.
        command = "export PATH=\"/root/.codex-mobile/bin:$PATH\"\n" + command;
        if ("/root".equals(cwd)) argv.add(command);
        else {
            argv.add("builtin cd -P -- \"$1\" && [[ \"$PWD\" == \"$1\" ]] || { echo '项目目录已移动或无法打开' >&2; exit 72; }\nshift\n" + command);
            argv.add("codex-mobile");
            argv.add(cwd);
        }
        return argv;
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
        throw new IllegalStateException("Ubuntu 运行时启动器不可用");
    }

    AcpSession ensureAcp() {
        synchronized (ACP_LOCK) {
            // 上一次启动失败/被 stop 的实例已经 shutdown，丢弃后重建，保证可重试
            if (sAcp != null && sAcp.closed) { sSessions.remove(sAcp.connectionId); sAcp = null; }
            if (sAcp == null) sAcp = new AcpSession(getSharedPreferences(PREFS, MODE_PRIVATE),
                    appVersion(), runtimeRepo, runtime, mLaunch);
            sSessions.put(sAcp.connectionId, sAcp);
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
    static class AcpSession {

        final Object lock = new Object();       // 生命周期状态
        final Object ioLock = new Object();     // stdin 写入
        final Map<Integer, Pending> pending = new ConcurrentHashMap<>();
        final List<String> queue = new ArrayList<>();
        final AtomicInteger nextId = new AtomicInteger(1);

        final String version;
        final SharedPreferences sessionPrefs;
        final Object runtimeRepo;
        final Object runtime;
        final Method mLaunch;
        final ExecutorService exec = Executors.newCachedThreadPool();

        final long tInit;
        final long tNew;
        final long tPrompt;
        final ScheduledThreadPoolExecutor deadlines = new ScheduledThreadPoolExecutor(1);

        Process proc;
        BufferedWriter writer;
        BufferedReader reader;
        Thread readerThread;
        Thread errThread;
        boolean readerEnded;
        volatile String toolStatus = "";
        volatile String startupHint = "";
        volatile String startupDiagnostic = "";
        String startupStage = "握手";

        volatile boolean starting = false;
        volatile boolean ready = false;
        volatile boolean closed = false;
        volatile String sshHostId = "";
        volatile String sshHostLabel = "";
        volatile String sshRemoteWorkdir = "";
        volatile File sshRootDir = null;
        final String connectionId = UUID.randomUUID().toString();
        String localId = "";  // UI conversation, assigned on the first accepted prompt
        String turnId = "";
        // In-memory text of the latest UI turn. Never buffer tools, prompts or terminal output here.
        StringBuilder reply = new StringBuilder();
        String replyStop = "";
        boolean replyBoundary, replyClipped;
        int replySequence;
        volatile String sessionId = "";
        volatile String lastError = "";
        volatile String status = "";
        volatile String readyInfo = "{}";
        boolean runtimeServiceAcquired = false;
        volatile boolean busy = false;
        volatile String auth = "unknown";
        volatile String authDetail = "";
        volatile int activePromptId = -1;
        volatile boolean discardUpdates = false;
        volatile String resumeId = "";
        volatile String cwd = "/root";
        volatile String engine = "codex";
        volatile boolean legacyModel;
        volatile MobileChannel channel;
        volatile boolean restricted;
        DirectChat.Call directCall;
        ScheduledFuture<?> directTimeout;
        String replyError = "";

        static final class Pending {
            JSONObject response;
            boolean done;
            String failure;
            boolean written;  // guarded by ioLock, for prompt/cancel ordering
        }

        static final class PermReq {
            Object rpcId;
            String requestId;
            String allowOptionId;
            String rejectOptionId;
            int promptId;
            long expires;
            ScheduledFuture<?> timeout;
            java.util.Set<String> optionIds = new java.util.HashSet<String>();
        }

        final Map<String, PermReq> perms = new ConcurrentHashMap<>();
        final long tPerm;

        AcpSession(SharedPreferences sp, String version, Object runtimeRepo, Object runtime, Method mLaunch) {
            this.version = version;
            this.sessionPrefs = sp;
            this.runtimeRepo = runtimeRepo;
            this.runtime = runtime;
            this.mLaunch = mLaunch;
            this.tInit = prefLong(sp, "acp_init_timeout_ms", 30L * 1000);
            this.tNew = prefLong(sp, "acp_new_timeout_ms", 60L * 1000);
            this.tPrompt = prefLong(sp, "acp_prompt_timeout_ms", 30L * 60 * 1000);
            this.tPerm = Math.min(300000L, prefLong(sp, "acp_permission_timeout_ms", 60000L));
            deadlines.setRemoveOnCancelPolicy(true);
            Log.i(TAG, "AcpSession init=" + tInit + " new=" + tNew + " prompt=" + tPrompt + " perm=ask_once");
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
        boolean hasTurn() { synchronized (lock) { return busy || !queue.isEmpty(); } }

        void event(String kind, String text) {
            if ("acp_status".equals(kind)) status = text;
            CodexShellXX.noteAlert(this, kind, text);
            emit(this, ACP_ID, kind, text);
        }

        void start() {
            if (!beginStart()) {
                if (closed) { lastError = "会话已关闭，请先 acpStop 再 acpStart"; }
                return;
            }
            if (isDirect()) {
                synchronized (lock) {
                    if (closed) return;
                    if (channel == null || restricted) throw new IllegalStateException("未选择纯聊天渠道");
                    sessionId = resumeId.isEmpty() ? "direct-" + UUID.randomUUID().toString() : resumeId;
                    readyInfo = "{\"engine\":\"direct\",\"configOptions\":[]}";
                    ready = true;
                    starting = false;
                    status = "纯聊天已就绪";
                    event("acp_ready", readyInfo);
                }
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
            synchronized (lock) {
                if (closed) return;
                event("acp_status", "正在启动"+engineName()+"引擎…");
                exec.execute(this::startEngine);
            }
        }

        void startEngine() {
            boolean runtimeReady = false;
            try {
                ensureRuntime(this);
                acquireRuntimeService();
                runtimeReady = true;
                prepareCodexHost(this);
                event("acp_status", "Ubuntu 已就绪，正在连接"+engineName()+"…");
                boot();
            } catch (Throwable t) {
                if (closed) return;
                if (runtimeReady && t instanceof EOFException) {
                    String diagnostic = describeStartupExit();
                    synchronized (lock) {
                        if (closed) return;
                        lastError = startupDiagnostic = diagnostic;
                    }
                    closeQuietly();
                    event("acp_error", diagnostic);
                    return;
                }
                lastError = t.getMessage() == null ? String.valueOf(t) : t.getMessage();
                Log.e(TAG, engineName()+" ACP start failed: " + t.getClass().getSimpleName());
                String hint = runtimeReady && channel==null ? authHint(lastError, t) : null;
                closeQuietly();
                if (!runtimeReady) event("acp_runtime_error", lastError);
                else if (hint != null) { auth = "logged_out"; authDetail = lastError; event("acp_auth", hint); }
                else event("acp_start_error", "启动失败: " + lastError);
            }
        }

        void boot() throws Exception {
            Map<String, String> env = new HashMap<>();
            env.put("HOME", "/root");
            env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
            env.put("TERM", "xterm-256color");
            env.put("LANG", "C.UTF-8");

            String launch = commandLine();
            if (channel!=null) launch += channel.start(this,env);
            List<String> argv = shellArgs(launch, cwd);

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
            startErrReader(p);
            startReader();

            JSONObject init = request("initialize", initializeParams(), tInit);
            int protocol = init.optInt("protocolVersion", -1);
            if (protocol < 1) throw new IllegalStateException("ACP protocolVersion=" + protocol);

            JSONObject created;
            String sid;
            String resume = resumeId;
            if (resume != null && !resume.isEmpty()) {
                startupStage = "恢复会话";
                created = request("session/resume", resumeParams(resume), tNew);
                sid = resume;
            } else {
                startupStage = "新建会话";
                created = request("session/new", newSessionParams(), tNew);
                sid = created.optString("sessionId", "");
                if (sid.isEmpty()) throw new IllegalStateException("session/new 未返回 sessionId");
            }
            attachSessionInfo(init, created);
            synchronized (lock) {
                if (closed) return;
                if (readerEnded) throw new EOFException();
                sessionId = sid;
                readyInfo = init.toString();
                starting = false;
                status = engineName()+"已就绪";
                lastError = "";
                ready = true;
                event("acp_ready", readyInfo);
            }
            Log.i(TAG, "ACP ready");

            drainQueue();
        }

        /** Add the official session/new (or session/resume) result fields to the ready payload. */
        void attachSessionInfo(JSONObject init, JSONObject created) throws Exception {
            init.put("configOptions", readOptions(created));
            init.put("engine", engine);
            if (sshHostId != null && !sshHostId.isEmpty()) {
                init.put("sshHostId", sshHostId);
                init.put("sshHostLabel", sshHostLabel == null ? sshHostId : sshHostLabel);
                init.put("sshRemoteWorkdir", sshRemoteWorkdir == null ? "~" : sshRemoteWorkdir);
            }
            JSONObject modes = created.optJSONObject("modes");
            if (modes != null) init.put("modes", modes);
            if (channel != null) init.put("mobileChannel", channel.descriptor());
        }

        /** 等待启动的请求只有一条。由当前会话统一接管。 */
        void drainQueue() {
            synchronized (lock) {
                if (!queue.isEmpty() && ready && !closed && !busy) sendPrompt(queue.remove(0));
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
            info.put("version", version);
            params.put("clientInfo", info);
            return params;
        }

        JSONObject newSessionParams() throws Exception {
            JSONObject params = new JSONObject();
            String sessionCwd = cwd;
            if (sshHostId != null && !sshHostId.isEmpty()) {
                sessionCwd = (sshRemoteWorkdir != null && sshRemoteWorkdir.startsWith("/")) ? sshRemoteWorkdir : ".";
            }
            params.put("cwd", sessionCwd);
            params.put("mcpServers", new JSONArray());
            if (!isAntigravity() && !restricted && fullAccessEnabled()) {
                JSONObject codex = new JSONObject();
                codex.put("sandbox", "danger-full-access");
                codex.put("approvalPolicy", "never");
                params.put("_meta", new JSONObject().put("codex", codex));
            }
            return params;
        }

        JSONObject resumeParams(String sid) throws Exception {
            JSONObject params = newSessionParams();
            params.put("sessionId", sid);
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
                        catch (Throwable bad) { Log.w(TAG, "ACP non-JSON line"); continue; }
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

        // Keep only fixed descriptions. Raw stderr can include project data or credentials.
        String startupProblem(String line) {
            if (line.contains("CANNOT LINK EXECUTABLE") && line.contains("libproot.so")) {
                return line.contains("libtalloc.so") ? "PRoot 无法加载 libtalloc.so，请检查 ARM64 运行环境"
                        : "PRoot 无法加载依赖库，请检查 ARM64 运行环境";
            }
            if (line.contains("项目目录已移动或无法打开")) return "项目目录无法打开，请重新选择项目";
            if (!isAntigravity() && line.contains("codex") && line.contains("executable file not found in $PATH"))
                return "找不到 Codex 命令，请检查 Ubuntu 运行环境";
            if (line.contains("/root/.codex-mobile/bin/") && line.contains("No such file or directory"))
                return "找不到" + engineName() + "引擎文件，请检查 Ubuntu 运行环境";
            if (line.contains("Exec format error")) return "无法执行引擎程序，请检查设备是否支持 ARM64";
            return "";
        }

        String describeStartupExit() {
            Process p;
            synchronized (lock) { p = proc; }
            String code = "";
            try {
                // stdout can reach EOF before the final error line and exit status arrive.
                if (errThread != null) errThread.join(250);
                if (p != null && p.waitFor(100, TimeUnit.MILLISECONDS)) code = "（退出码 " + p.exitValue() + "）";
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            String message = startupHint.isEmpty() ? engineName() + " 在" + startupStage + "时连接中断" : startupHint;
            return message + code;
        }

        void startErrReader(Process p) {
            errThread = new Thread(() -> {
                try (BufferedReader er = new BufferedReader(new InputStreamReader(p.getErrorStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = er.readLine()) != null) {
                        if (starting && startupHint.isEmpty()) startupHint = startupProblem(line);
                    }
                } catch (Throwable ignored) {}
            });
            errThread.setDaemon(true);
            errThread.setName("acp-stderr");
            errThread.start();
        }

        void dispatch(JSONObject msg) {
            if (closed) return;
            String method = msg.optString("method", "");
            boolean hasId = msg.has("id");
            if (!method.isEmpty()) {
                if (hasId) { handleAgentRequest(msg); return; }
                if ("session/update".equals(method)) {
                    JSONObject params = msg.optJSONObject("params");
                    synchronized (lock) {
                        if (!discardUpdates && params!=null && ready && sessionId.equals(params.optString("sessionId",""))) {
                            JSONObject update=params.optJSONObject("update");
                            if(update!=null && "config_option_update".equals(update.optString("sessionUpdate"))
                                && update.optJSONArray("configOptions")!=null) {
                                try {
                                    readyInfo=new JSONObject(readyInfo).put("configOptions",update.optJSONArray("configOptions")).toString();
                                    event("acp_options",update.toString());
                                } catch(Exception ignored) {}
                                return;
                            }
                            if(update!=null && "current_mode_update".equals(update.optString("sessionUpdate"))) {
                                try {
                                    JSONObject ri = new JSONObject(readyInfo);
                                    JSONObject modes = ri.optJSONObject("modes");
                                    if (modes == null) modes = new JSONObject();
                                    String modeId = update.optString("currentModeId", "");
                                    if (modeId.isEmpty()) modeId = update.optString("modeId", "");
                                    if (!modeId.isEmpty()) {
                                        modes.put("currentModeId", modeId);
                                        ri.put("modes", modes);
                                        syncModeInfo(ri, "", modeId);
                                    } else {
                                        ri.put("modes", modes);
                                    }
                                    readyInfo = ri.toString();
                                } catch(Exception ignored) {}
                                event("acp_update", params.toString());
                                return;
                            }
                        }
                        if (!discardUpdates && params != null && ready && busy && pending.containsKey(activePromptId)
                                && sessionId.equals(params.optString("sessionId", ""))) {
                            if (!turnId.isEmpty()) rememberUpdate(params);
                            event("acp_update", params.toString());
                        }
                    }
                }
                return;
            }
            if (!hasId) return;
            int id;
            try { id = msg.getInt("id"); } catch (Throwable t) { return; }
            synchronized (lock) {
                Pending p = pending.remove(id);
                if (p == null) return;
                synchronized (p) {
                    p.response = msg;
                    p.done = true;
                    p.notifyAll();
                }
            }
        }

        void onReaderExit() {
            synchronized (lock) {
                if (closed) return;
                readerEnded = true;
                if (starting) {
                    // The boot thread owns startup errors, including a final ACP auth response.
                    failAll("ACP 启动连接中断");
                    return;
                }
                lastError = engineName()+"引擎连接已断开";
            }
            // 此进程的 reader 不能复用。关掉旧会话，同时释放前台服务引用。
            closeQuietly();
            event("acp_error", lastError);
        }

        JSONObject request(String method, JSONObject params, long timeoutMs) throws Exception {
            int id = nextId.getAndIncrement();
            Pending p = new Pending();
            JSONObject req = new JSONObject();
            req.put("jsonrpc", "2.0");
            req.put("id", id);
            req.put("method", method);
            req.put("params", params);
            synchronized (lock) {
                if (readerEnded || closed) throw new EOFException("ACP 连接已关闭");
                pending.put(id, p);
            }
            try {
                writeLine(req.toString());
            } catch (Throwable t) {
                pending.remove(id);
                if (t instanceof IOException) throw new EOFException("写入 ACP 失败");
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
            if (p.failure != null) throw new EOFException(p.failure);
            if (p.response.has("error")) {
                throw new IllegalStateException("ACP " + method + " 错误: " + errorText(p.response.opt("error")));
            }
            JSONObject result = p.response.optJSONObject("result");
            return result == null ? new JSONObject() : result;
        }

        boolean isAntigravity() { return "antigravity".equals(engine); }
        boolean isDirect() { return "direct".equals(engine); }
        String engineName() { return isDirect() ? "纯聊天" : isAntigravity() ? "Antigravity" : "Codex"; }

        String commandLine() {
            // A user can change agy's routing file in the terminal. A stored conversation must never follow it.
            if (isDirect() || !validEngine(engine,channel==null?"":channel.id,restricted)) throw new IllegalStateException("引擎、渠道和权限不匹配");
            if (sshHostId != null && !sshHostId.isEmpty()) {
                String sshCmd = SshHostStore.buildAcpCommand(sshRootDir, sshHostId, engine, restricted, fullAccessEnabled());
                if (sshCmd == null) throw new IllegalStateException("找不到指定的 SSH 远程主机配置");
                return sshCmd;
            }
            if (isAntigravity()) return "exec /root/.codex-mobile/bin/antigravity acp --stdio --disable-telemetry";
            if (restricted) return "exec /root/.codex-mobile/bin/codex-acp --message-streaming --sandbox=read-only --mcp-approval-policy=deny";
            if (fullAccessEnabled()) return "exec /root/.codex-mobile/bin/codex-acp --message-streaming --sandbox=danger-full-access --mcp-approval-policy=allow --codex-args=-c '--codex-args=approval_policy=\"never\"'";
            // Do not pin --sandbox on normal sessions: the official ACP mode list must include all modes.
            return "exec /root/.codex-mobile/bin/codex-acp --message-streaming";
        }

        /** 应用级「完全权限」开关（官方 Codex danger-full-access + never，或 Antigravity --dangerously-skip-permissions）。 */
        boolean fullAccessEnabled() {
            try { return sessionPrefs != null && "1".equals(sessionPrefs.getString("permission.full_access", "")); }
            catch (Throwable t) { return false; }
        }

        /** Older agents supply session.models instead of a model config option. */
        JSONArray readOptions(JSONObject created) throws Exception {
            legacyModel=false;
            JSONArray options=created.optJSONArray("configOptions");
            if(options==null) options=new JSONArray();
            for(int i=0;i<options.length();i++) {
                JSONObject entry=options.optJSONObject(i);
                if(entry!=null && ("model".equals(entry.optString("id")) || "model".equals(entry.optString("category")))) return options;
            }
            JSONObject models=created.optJSONObject("models");
            JSONArray available=models==null?null:models.optJSONArray("availableModels");
            if(available==null) return options;
            JSONArray choices=new JSONArray();
            for(int i=0;i<available.length();i++) {
                JSONObject model=available.optJSONObject(i);
                if(model==null)continue;
                String value=model.optString("modelId","");
                if(value.isEmpty())continue;
                choices.put(new JSONObject().put("value",value).put("name",model.optString("name",value))
                        .put("description",model.optString("description","")));
            }
            if(choices.length()>0) {
                legacyModel=true;
                options.put(new JSONObject().put("id","model").put("currentValue",models.optString("currentModelId",""))
                        .put("options",choices));
            }
            return options;
        }

        static boolean isModeOption(JSONObject option) {
            if (option == null) return false;
            String id = option.optString("id", ""), category = option.optString("category", "");
            return !id.isEmpty() && ("mode".equals(category) || "mode".equals(id)
                    || "approval_mode".equals(id) || "approval_policy".equals(id)
                    || "permission_mode".equals(id) || "review_mode".equals(id)
                    || "sandbox_mode".equals(id));
        }
        static boolean permittedConfig(JSONObject option) {
            if(option==null)return false;
            String id=option.optString("id",""), category=option.optString("category","");
            return !id.isEmpty() && ("model".equals(id) || "reasoning_effort".equals(id) || "thought_level".equals(id)
                    || "reasoningEffort".equals(id) || "thinking_level".equals(id) || "model".equals(category)
                    || "thought_level".equals(category) || isModeOption(option));
        }
        static boolean advertisedChoice(JSONArray options,String value,boolean grouped) {
            if (options==null || value==null || value.isEmpty())return false;
            for(int i=0;i<options.length();i++) {
                JSONObject choice=options.optJSONObject(i);
                if(choice==null) continue;
                if(value.equals(choice.opt("value")) || (grouped && advertisedChoice(choice.optJSONArray("options"),value,false)))return true;
            }
            return false;
        }
        JSONObject configChoice(String configId, String value) {
            try {
                JSONArray options=new JSONObject(readyInfo).optJSONArray("configOptions");
                if(options==null || configId==null)return null;
                for(int i=0;i<options.length();i++) {
                    JSONObject option=options.optJSONObject(i);
                    if(permittedConfig(option) && configId.equals(option.optString("id")) &&
                       advertisedChoice(option.optJSONArray("options"),value,true))return option;
                }
            } catch(Exception ignored) {}
            return null;
        }

        void handleAgentRequest(JSONObject msg) {
            try {
                String method = msg.optString("method");
                JSONObject params = msg.optJSONObject("params");
                if ("session/request_permission".equals(method)) {
                    deferPermissionRequest(msg, params);
                    return;
                }
                JSONObject response = new JSONObject();
                response.put("jsonrpc", "2.0");
                response.put("id", msg.get("id"));
                JSONObject err = new JSONObject();
                err.put("code", -32601);
                err.put("message", "Codex Mobile 不支持的 ACP 客户端方法: " + method);
                response.put("error", err);
                writeLine(response.toString());
            } catch (Throwable t) {
                Log.w(TAG, "handleAgentRequest: " + t);
            }
        }

        boolean permissionUiAvailable() { return sUi != null && !closed && (isLiveSession(this) || this == sAcp); }

        /** 权限请求不阻塞 ACP 读线程：登记 requestId，发 acp_permission 事件，等 acpPermission(id, allow)。 */
        void deferPermissionRequest(JSONObject msg, JSONObject params) {
            Object rpcId = msg.opt("id");
            try {
                String sid = params == null ? "" : params.optString("sessionId", "");
                if (params == null || sid.isEmpty() || !sid.equals(sessionId)) { sendPermissionOutcome(rpcId, null); return; }
                JSONArray options = params.optJSONArray("options");
                JSONArray optionList = new JSONArray();
                java.util.Set<String> optionIds = new java.util.HashSet<String>();
                String allowOption = null, rejectOption = null, rejectFallback = null;
                if (options != null) {
                    for (int i = 0; i < options.length(); i++) {
                        JSONObject o = options.optJSONObject(i);
                        if (o == null) continue;
                        String kind = o.optString("kind", "");
                        String oid = o.optString("optionId", "");
                        if (oid.isEmpty()) continue;
                        optionIds.add(oid);
                        optionList.put(new JSONObject().put("optionId", oid)
                                .put("name", o.optString("name", oid)).put("kind", kind));
                        if ("allow_once".equals(kind) && allowOption == null) allowOption = oid;
                        else if ("reject_once".equals(kind) && rejectOption == null) rejectOption = oid;
                        else if (kind.startsWith("reject") && rejectFallback == null) rejectFallback = oid;
                    }
                }
                if (rejectOption == null) rejectOption = rejectFallback;
                if (restricted || allowOption == null || !permissionUiAvailable() || !busy || discardUpdates) {
                    sendPermissionOutcome(rpcId, null); return;
                }
                JSONObject toolCall = params.optJSONObject("toolCall");
                String title = toolCall == null ? "" : toolCall.optString("title", "");
                String command = "";
                if (toolCall != null) {
                    JSONObject raw = toolCall.optJSONObject("rawInput");
                    if (raw != null) {
                        Object c = raw.opt("command");
                        if (c instanceof JSONArray) {
                            JSONArray arr = (JSONArray) c;
                            if (arr.length() == 3 && ("bash".equals(arr.optString(0)) || "/bin/bash".equals(arr.optString(0))
                                    || "sh".equals(arr.optString(0)) || "/bin/sh".equals(arr.optString(0)))
                                    && arr.optString(1).matches("-[a-z]*c")) {
                                command = arr.optString(2, "");
                            } else {
                                StringBuilder sb = new StringBuilder();
                                for (int i = 0; i < arr.length(); i++) {
                                    if (i > 0) sb.append(' ');
                                    sb.append(arr.optString(i, ""));
                                }
                                command = sb.toString();
                            }
                        } else if (c != null) {
                            command = String.valueOf(c);
                        }
                        if (command.isEmpty()) command = raw.optString("path", "");
                        if (command.isEmpty()) command = raw.optString("file_path", "");
                    }
                    if (command.isEmpty()) command = toolCall.optString("name", "");
                }
                if (title.trim().isEmpty() && command.trim().isEmpty()) { sendPermissionOutcome(rpcId, null); return; }
                String rid = UUID.randomUUID().toString();
                PermReq q = new PermReq();
                q.rpcId = rpcId; q.requestId = rid; q.allowOptionId = allowOption; q.rejectOptionId = rejectOption;
                q.optionIds = optionIds;
                q.promptId = activePromptId;
                q.expires = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(tPerm);
                JSONObject payload = new JSONObject();
                payload.put("requestId", rid);
                payload.put("title", title);
                payload.put("command", command);
                payload.put("toolCallId", toolCall == null ? "" : toolCall.optString("toolCallId", ""));
                payload.put("timeoutSeconds", tPerm / 1000L);
                payload.put("options", optionList);
                synchronized (lock) {
                    if (closed || !busy || !permissionUiAvailable() || q.promptId != activePromptId || discardUpdates || !pending.containsKey(q.promptId)) {
                        sendPermissionOutcome(rpcId,null); return;
                    }
                    perms.put(rid, q);
                    q.timeout = deadlines.schedule(() -> discardPermission(rid, "timeout"), tPerm, TimeUnit.MILLISECONDS);
                    event("acp_permission", payload.toString());
                }
            } catch (Throwable t) {
                Log.w(TAG, "deferPermissionRequest: " + t);
                try { sendPermissionOutcome(rpcId, null); } catch (Throwable ignored) {}
            }
        }

        boolean answerPermission(String requestId, boolean allow) {
            if (requestId == null) return false;
            synchronized (lock) {
                PermReq q = perms.remove(requestId);
                if (q == null) return false;
                if (q.timeout != null) q.timeout.cancel(false);
                boolean active = !closed && busy && !discardUpdates && permissionUiAvailable() && q.promptId == activePromptId
                        && pending.containsKey(q.promptId) && System.nanoTime() - q.expires < 0;
                boolean sent = sendPermissionOutcome(q.rpcId, !active ? null : allow ? q.allowOptionId : q.rejectOptionId);
                event("acp_permission_clear", "{\"requestId\":" + JSONObject.quote(requestId) + ",\"reason\":\"answered\"}");
                return active && sent;
            }
        }

        boolean answerPermissionOption(String requestId, String optionId) {
            if (requestId == null || optionId == null || optionId.isEmpty()) return false;
            synchronized (lock) {
                PermReq q = perms.get(requestId);
                if (q == null) return false;
                if (q.optionIds == null || !q.optionIds.contains(optionId)) return false;
                perms.remove(requestId);
                if (q.timeout != null) q.timeout.cancel(false);
                boolean active = !closed && busy && !discardUpdates && permissionUiAvailable() && q.promptId == activePromptId
                        && pending.containsKey(q.promptId) && System.nanoTime() - q.expires < 0;
                boolean sent = sendPermissionOutcome(q.rpcId, !active ? null : optionId);
                event("acp_permission_clear", "{\"requestId\":" + JSONObject.quote(requestId) + ",\"reason\":\"answered\"}");
                return active && sent;
            }
        }

        void discardPermission(String id, String reason) {
            PermReq q = perms.remove(id);
            if (q == null) return;
            if (q.timeout != null) q.timeout.cancel(false);
            sendPermissionOutcome(q.rpcId, null);
            event("acp_permission_clear", "{\"requestId\":" + JSONObject.quote(id) + ",\"reason\":" + JSONObject.quote(reason) + "}");
        }

        void discardPermissions(String reason) {
            for (String id : new ArrayList<>(perms.keySet())) discardPermission(id, reason);
        }

        boolean sendPermissionOutcome(Object rpcId, String optionId) {
            try {
                JSONObject response = new JSONObject();
                response.put("jsonrpc", "2.0");
                response.put("id", rpcId);
                JSONObject outcome = new JSONObject();
                if (optionId != null && !optionId.isEmpty()) {
                    outcome.put("outcome", "selected");
                    outcome.put("optionId", optionId);
                } else {
                    outcome.put("outcome", "cancelled");
                }
                JSONObject result = new JSONObject();
                result.put("outcome", outcome);
                response.put("result", result);
                writeLine(response.toString());
                return true;
            } catch (Throwable t) {
                Log.w(TAG, "sendPermissionOutcome: " + t);
                return false;
            }
        }

        void rememberUpdate(JSONObject params) {
            try {
                params.put("mobileTurn", turnId);
                JSONObject update = params.optJSONObject("update");
                if (update == null || !"agent_message_chunk".equals(update.optString("sessionUpdate"))) return;
                params.put("mobileSequence", ++replySequence);
                JSONObject content = update.optJSONObject("content");
                if (content != null && "text".equals(content.optString("type")) && content.opt("text") instanceof String) {
                    String fragment = content.optString("text");
                    if (!fragment.isEmpty()) {
                        if (replyBoundary && reply.length() > 0) reply.append("\n\n");
                        replyBoundary = false;
                        reply.append(fragment);
                        if (reply.length() > 120000) {
                            int cut = reply.length() - 120000;
                            if (Character.isLowSurrogate(reply.charAt(cut))) cut++;
                            reply.delete(0, cut);
                            replyClipped = true;
                        }
                    }
                }
                JSONObject meta = update.optJSONObject("_meta");
                if (meta != null && Boolean.TRUE.equals(meta.opt("codex-acp-bridge/completed"))) replyBoundary = true;
            } catch (Exception ignored) {}
        }

        String replyFor(String connection, String conversation, String turn) {
            synchronized (lock) {
                if (!connectionId.equals(connection) || !localId.equals(conversation) || turnId.isEmpty() || !turnId.equals(turn)) return "{}";
                try {
                    return new JSONObject().put("turnId", turnId).put("text", reply.toString()).put("boundary", replyBoundary)
                            .put("clipped", replyClipped).put("sequence", replySequence).put("stopReason", replyStop)
                            .put("error",replyError).toString();
                } catch (Exception ignored) { return "{}"; }
            }
        }

        void done(JSONObject result, String reason) {
            replyStop = reason.isEmpty() ? "end_turn" : reason;
            if (result == null) result = new JSONObject();
            try {
                result.put("stopReason", replyStop);
                if (!turnId.isEmpty()) result.put("mobileTurn", turnId);
            } catch (Exception ignored) {}
            event("acp_done", result.toString());
        }

        boolean acceptsTurn(String connection, String conversation, String turn) {
            return connectionId.equals(connection) && conversation != null && conversation.matches("[a-zA-Z0-9_-]{1,100}") &&
                    turn != null && turn.matches("[a-zA-Z0-9_-]{1,100}") && !turn.equals(turnId) &&
                    (localId.isEmpty() || localId.equals(conversation));
        }

        void trackTurn(String conversation, String turn) {
            localId = conversation;
            turnId = turn;
            reply = new StringBuilder();
            replyBoundary = replyClipped = false;
            replyError = replyStop = "";
            replySequence = 0;
        }

        String directPrompt(String connection, String conversation, String turn, String text, String history) {
            synchronized (lock) {
                if (!isDirect() || channel == null || restricted || !ready || closed || busy || directCall != null ||
                        !acceptsTurn(connection, conversation, turn)) {
                    lastError = "纯聊天会话已变化或仍在生成，消息未发送";
                    return "-1";
                }
                final DirectChat.Call call = new DirectChat.Call();
                final int id = nextId.getAndIncrement();
                trackTurn(conversation,turn);
                directCall = call;
                activePromptId = id;
                busy = true;
                lastError = "";
                directTimeout = deadlines.schedule(() -> {
                    synchronized (lock) {
                        if (directCall != call) return;
                        call.cancel();
                        finishDirect(call, "等待模型回复超时，已停止接收");
                    }
                }, tPrompt, TimeUnit.MILLISECONDS);
                exec.execute(() -> {
                    String failure = "";
                    try {
                        JSONArray turns = DirectChat.history(history,channel,sessionId,conversation);
                        DirectChat.Output output = new DirectChat.Output(chunk -> directChunk(call,chunk));
                        try { channel.streamText(text,turns,call,output); }
                        finally { output.flush(); }
                    } catch (ChatProtocol.Problem known) { failure = known.getMessage(); }
                    catch (java.net.SocketTimeoutException slow) { failure = "模型响应超时，请检查网络或稍后再试"; }
                    catch (javax.net.ssl.SSLException tls) { failure = "HTTPS 连接失败，请检查服务证书和域名"; }
                    catch (org.json.JSONException invalid) { failure = "回复格式异常，请检查模型和接口协议"; }
                    catch (Exception ignored) { failure = "连接中断，请检查网络和服务地址"; }
                    finally {
                        synchronized (lock) { finishDirect(call, failure); }
                    }
                });
                return String.valueOf(id);
            }
        }

        void directChunk(DirectChat.Call call,String text) throws Exception {
            synchronized (lock) {
                if (closed || directCall != call) return;
                JSONObject content = new JSONObject().put("type","text").put("text",text);
                JSONObject update = new JSONObject().put("sessionUpdate","agent_message_chunk").put("content",content);
                JSONObject params = new JSONObject().put("sessionId",sessionId).put("update",update);
                rememberUpdate(params);
                event("acp_update",params.toString());
            }
        }

        // All paths run under lock. A late completion cannot cancel another turn's deadline.
        void clearDirect() {
            if (directTimeout != null) directTimeout.cancel(false);
            directTimeout = null;
            directCall = null;
            activePromptId = -1;
            busy = false;
        }

        void finishDirect(DirectChat.Call call,String failure) {
            if (closed || directCall != call) return;
            clearDirect();
            if (failure.isEmpty()) done(null,"end_turn");
            else {
                replyStop = "failed";
                lastError = replyError = failure;
                event("acp_error",failure);
            }
        }

        String promptFor(String connection, String conversation, String turn, String text) {
            synchronized (lock) {
                if (!acceptsTurn(connection,conversation,turn)) {
                    lastError = "会话已变更，消息未发送。请先重新连接。";
                    return "-1";
                }
                String result = prompt(text);
                if (!"-1".equals(result)) trackTurn(conversation,turn);
                return result;
            }
        }

        /** 同上，但把 pathsJson 里列出的 /root 内图片编码成 ACP image blocks 附带发送。全部校验通过前不发送。 */
        String promptImagesFor(String connection, String conversation, String turn, String text, String pathsJson) {
            synchronized (lock) {
                if (isDirect()) { lastError = "纯聊天只发送文字"; return "-1"; }
                if (!acceptsTurn(connection,conversation,turn)) {
                    lastError = "会话已变更，消息未发送。请先重新连接。";
                    return "-1";
                }
                if (!ready || closed) { lastError = "会话未就绪"; return "-1"; }
                JSONArray blocks;
                try {
                    blocks = imagePromptBlocks(text, pathsJson);
                } catch (Throwable t) {
                    lastError = t.getMessage() == null ? "图片不可用" : t.getMessage();
                    return "-1";
                }
                String result = sendPromptWithBlocks(blocks);
                if (!"-1".equals(result)) trackTurn(conversation,turn);
                return result;
            }
        }

        static final long MAX_IMAGE_TOTAL_BYTES = 4L * 1024 * 1024;

        static String imageMime(String name) {
            String lower = name == null ? "" : name.toLowerCase();
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".gif")) return "image/gif";
            if (lower.endsWith(".webp")) return "image/webp";
            return null;
        }

        static String imageMimeFromHeader(byte[] b) {
            if (b == null) return null;
            if (b.length >= 8 && (b[0] & 0xFF) == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47
                    && b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A) return "image/png";
            if (b.length >= 3 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8 && (b[2] & 0xFF) == 0xFF) return "image/jpeg";
            if (b.length >= 6 && b[0] == 'G' && b[1] == 'I' && b[2] == 'F' && b[3] == '8'
                    && (b[4] == '7' || b[4] == '9') && b[5] == 'a') return "image/gif";
            if (b.length >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
                    && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') return "image/webp";
            return null;
        }

        static byte[] readFileLimited(File f, long limit) throws Exception {
            InputStream in = new java.io.FileInputStream(f);
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            try {
                byte[] buf = new byte[16384];
                long n = 0; int r;
                while ((r = in.read(buf)) > 0) {
                    n += r;
                    if (n > limit) throw new IllegalArgumentException("图片总大小超出限制");
                    out.write(buf, 0, r);
                }
            } finally { try { in.close(); } catch (Throwable ignored) {} }
            return out.toByteArray();
        }

        JSONArray imagePromptBlocks(String text, String pathsJson) throws Exception {
            JSONArray paths = new JSONArray(pathsJson == null ? "[]" : pathsJson);
            if (paths.length() == 0 || paths.length() > MAX_IMPORT_FILES) throw new IllegalArgumentException("请选择 1 至 9 张图片");
            JSONArray blocks = new JSONArray();
            JSONObject tb = new JSONObject();
            tb.put("type", "text");
            tb.put("text", text == null ? "" : text);
            blocks.put(tb);
            long total = 0;
            for (int i = 0; i < paths.length(); i++) {
                String p = paths.optString(i, "");
                if (!validWorkspace(p) || "/root".equals(p)) throw new IllegalArgumentException("图片路径无效");
                File f = workspaceHostDir(p);
                if (f == null) throw new IllegalArgumentException("图片路径无效");
                if (pathHasSymlink(p)) throw new IllegalArgumentException("路径含符号链接");
                if (!f.isFile()) throw new IllegalArgumentException("图片不存在或不是普通文件");
                String mime = imageMime(f.getName());
                if (mime == null) throw new IllegalArgumentException("不支持的图片类型");
                long remaining = MAX_IMAGE_TOTAL_BYTES - total;
                if (f.length() > remaining) throw new IllegalArgumentException("图片总大小超出限制");
                byte[] data = readFileLimited(f, remaining);
                total += data.length;
                String headerMime = imageMimeFromHeader(data);
                if (headerMime == null) throw new IllegalArgumentException("图片文件头无效");
                if (!headerMime.equals(mime)) throw new IllegalArgumentException("图片类型与文件头不符");
                JSONObject im = new JSONObject();
                im.put("type", "image");
                im.put("mimeType", mime);
                im.put("data", android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP));
                blocks.put(im);
            }
            return blocks;
        }

        String sendPromptWithBlocks(final JSONArray blocks) {
            synchronized (lock) {
                if (!ready || closed || busy || !queue.isEmpty()) {
                    lastError = closed || !ready ? "会话未就绪" : "有任务正在运行";
                    return "-1";
                }
                return reservePrompt(null, blocks);
            }
        }

        String prompt(String text) {
            synchronized (lock) {
                if (isDirect()) { lastError = "纯聊天需要独立的文字请求"; return "-1"; }
                if (closed) { lastError = "会话已关闭"; return "-1"; }
                if (!queue.isEmpty()) { lastError = "已有问题在等待引擎启动"; return "-1"; }
                if (ready) return sendPrompt(text);
                queue.add(text);
                if (!starting) { starting = true; spawnBoot(); }
                return "queued";
            }
        }

        /** Reserve the turn before dropping the queue lock. Keep pipe writes off the WebView thread. */
        String sendPrompt(final String text) {
            return reservePrompt(text, null);
        }

        String reservePrompt(final String text, final JSONArray blocks) {
            synchronized (lock) {
                if (!ready || closed || busy || !queue.isEmpty()) {
                    lastError = closed || !ready ? "会话未就绪" : "有任务正在运行";
                    return "-1";
                }
                int id = nextId.getAndIncrement();
                Pending p = new Pending();
                pending.put(id, p);
                if(channel!=null) channel.error="";
                lastError = "";
                discardUpdates = false;
                busy = true;
                activePromptId = id;
                exec.execute(() -> transmitPrompt(id, p, text, blocks));
                return String.valueOf(id);
            }
        }

        void transmitPrompt(int id, Pending p, String text, JSONArray blocks) {
            try {
                JSONObject req = new JSONObject();
                req.put("jsonrpc", "2.0");
                req.put("id", id);
                req.put("method", "session/prompt");
                req.put("params", blocks == null ? promptParams(text) :
                    new JSONObject().put("sessionId", sessionId).put("prompt", blocks));
                String line = req.toString();
                synchronized (ioLock) {
                    if (closed || pending.get(id) != p) return;
                    if (!discardUpdates) {
                        writeLine(line);
                        p.written = true;
                    }
                }
            } catch (Throwable t) {
                disconnectPending(id, p, "发送失败，已断开连接，请检查任务执行结果。" + t);
                return;
            }
            if (!p.written) {
                // Cancel won the race before any prompt bytes reached the process.
                synchronized (lock) {
                    if (closed || activePromptId != id || !pending.remove(id, p)) return;
                    activePromptId = -1;
                    busy = false;
                    done(null, "cancelled");
                }
                return;
            }
            awaitPrompt(id, p);
        }

        String cancel() {
            synchronized (lock) {
                if (directCall != null) {
                    directCall.cancel();
                    clearDirect();
                    done(null, "cancelled");
                    return "sent";
                }
                if (!queue.isEmpty()) {
                    queue.clear();
                    discardUpdates = true;
                    done(null, "cancelled");
                    return "sent";
                }
                int id = activePromptId;
                Pending p = pending.get(id);
                if (closed || !ready || !busy || p == null) return "noop";
                if (discardUpdates) return "sent";
                discardUpdates = true;
                discardPermissions("cancelled");
                deadlines.schedule(() -> disconnectPending(id, p,
                        "取消超时："+engineName()+" 没有回应 session/cancel，已断开该会话，请检查任务执行结果。"), 2, TimeUnit.SECONDS);
                exec.execute(() -> notifyCancel(id, p));
                return "sent";
            }
        }

        void notifyCancel(int id, Pending p) {
            try {
                JSONObject note = new JSONObject();
                note.put("jsonrpc", "2.0");
                note.put("method", "session/cancel");
                note.put("params", new JSONObject().put("sessionId", sessionId));
                synchronized (ioLock) {
                    // Same lock as the prompt: never cancel before its write or after the next turn begins.
                    if (!p.written || closed || pending.get(id) != p || activePromptId != id) return;
                    writeLine(note.toString());
                }
            } catch (Throwable t) {
                disconnectPending(id, p, "取消请求发送失败，已断开该会话，请检查任务执行结果。");
            }
        }

        void disconnectPending(int id, Pending p, String reason) {
            synchronized (lock) {
                if (closed || activePromptId != id || pending.get(id) != p) return;
                lastError = reason;
                closeQuietly();
                event("acp_error", reason);
            }
        }

        void syncModeInfo(JSONObject ri, String configId, String val) {
            if (ri == null || val == null || val.isEmpty()) return;
            try {
                JSONArray opts = ri.optJSONArray("configOptions");
                if (opts != null) {
                    for (int i = 0; i < opts.length(); i++) {
                        JSONObject opt = opts.optJSONObject(i);
                        if (opt == null || !isModeOption(opt)) continue;
                        if ((configId == null || configId.isEmpty() || configId.equals(opt.optString("id", "")))
                                && advertisedChoice(opt.optJSONArray("options"), val, true)) {
                            opt.put("currentValue", val);
                        }
                    }
                }
                JSONObject modes = ri.optJSONObject("modes");
                if (modes != null && modeAdvertised(val)) {
                    modes.put("currentModeId", val);
                }
            } catch (Exception ignored) {}
        }

        /** 设置会话配置（如 model / reasoning_effort / mode）。异步：结果用 acp_config / acp_config_error 事件回。 */
        String setConfig(String configId, String value) {
            if (channel!=null) return "noop";
            JSONObject chosen = configChoice(configId, value);
            if (!ready || closed || hasTurn() || chosen == null) return "noop";
            final String cid = configId;
            final String val = value == null ? "" : value;
            final boolean modeOpt = isModeOption(chosen);
            try {
                exec.execute(() -> {
                    try {
                        JSONObject params = new JSONObject();
                        params.put("sessionId", sessionId);
                        JSONObject result;
                        if(legacyModel && "model".equals(cid)) {
                            params.put("modelId",val);
                            result=request("session/set_model",params,15000);
                            JSONArray choices=new JSONObject(readyInfo).optJSONArray("configOptions");
                            for(int i=0; i<choices.length();i++) {
                                JSONObject opt=choices.optJSONObject(i);
                                if(opt!=null && "model".equals(opt.optString("id"))) opt.put("currentValue",val);
                            }
                            result.put("configOptions",choices);
                        } else {
                            params.put("configId", cid);
                            params.put("value", val);
                            try {
                                result=request("session/set_config_option", params, 15000);
                            } catch (Throwable configErr) {
                                if (modeOpt && modeAdvertised(val)) {
                                    JSONObject modeParams = new JSONObject();
                                    modeParams.put("sessionId", sessionId);
                                    modeParams.put("modeId", val);
                                    result = request("session/set_mode", modeParams, 15000);
                                } else {
                                    throw configErr;
                                }
                            }
                        }
                        if (modeOpt) {
                            JSONObject ri = new JSONObject(readyInfo);
                            JSONArray optsFromRes = result.optJSONArray("configOptions");
                            if (optsFromRes != null) ri.put("configOptions", optsFromRes);
                            syncModeInfo(ri, cid, val);
                            readyInfo = ri.toString();
                            if (ri.optJSONArray("configOptions") != null) result.put("configOptions", ri.optJSONArray("configOptions"));
                            if (ri.optJSONObject("modes") != null) result.put("modes", ri.optJSONObject("modes"));
                        } else {
                            JSONArray opts = result.optJSONArray("configOptions");
                            if (opts != null) readyInfo = new JSONObject(readyInfo).put("configOptions",opts).toString();
                        }
                        event("acp_config", result.toString());
                    } catch (Throwable t) {
                        event("acp_config_error", String.valueOf(t));
                    }
                });
            } catch (Throwable t) {
                return "noop";
            }
            return "sent";
        }

        boolean modeAdvertised(String modeId) {
            try {
                JSONObject modes = new JSONObject(readyInfo).optJSONObject("modes");
                JSONArray list = modes == null ? null : modes.optJSONArray("availableModes");
                if (list == null) return false;
                for (int i = 0; i < list.length(); i++) {
                    JSONObject m = list.optJSONObject(i);
                    if (m != null && modeId.equals(m.optString("id", ""))) return true;
                }
            } catch (Exception ignored) {}
            return false;
        }

        /** 切换官方 ACP 审查模式（session/set_mode）。成功回 acp_options 新 modes，失败回 acp_config_error。 */
        String setMode(String modeId) {
            if (closed || !ready || hasTurn() || modeId == null || modeId.isEmpty() || !modeAdvertised(modeId)) return "noop";
            final String val = modeId;
            try {
                exec.execute(() -> {
                    try {
                        JSONObject params = new JSONObject();
                        params.put("sessionId", sessionId);
                        params.put("modeId", val);
                        JSONObject result = request("session/set_mode", params, 15000);
                        JSONObject ri = new JSONObject(readyInfo);
                        JSONObject modes = ri.optJSONObject("modes");
                        JSONObject fromResult = result == null ? null : result.optJSONObject("modes");
                        if (fromResult != null) modes = fromResult;
                        if (modes == null) modes = new JSONObject();
                        modes.put("currentModeId", val);
                        ri.put("modes", modes);
                        syncModeInfo(ri, "", val);
                        readyInfo = ri.toString();
                        JSONObject ev = new JSONObject();
                        ev.put("modes", modes);
                        if (ri.optJSONArray("configOptions") != null) ev.put("configOptions", ri.optJSONArray("configOptions"));
                        event("acp_options", ev.toString());
                    } catch (Throwable t) {
                        event("acp_config_error", "切换官方模式失败: " + (t.getMessage() == null ? t.toString() : t.getMessage()));
                    }
                });
            } catch (Throwable t) { return "noop"; }
            return "sent";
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
            synchronized (lock) {
                if (closed || activePromptId != id) return;
                pending.remove(id, p);
                activePromptId = -1;
                busy = false;
                discardPermissions("turn_ended");
                if (channel!=null) channel.abortTurn();
                finishPrompt(p);
            }
        }

        void finishPrompt(Pending p) {
            if (!p.done) {
                lastError = engineName()+"响应超时，本轮连接已关闭。请先检查执行结果再重试。";
                closeQuietly();
                event("acp_error", lastError);
                return;
            }
            if (p.failure != null) {
                event("acp_error", p.failure);
                return;
            }
            if (p.response != null && p.response.has("error")) {
                if (channel!=null) {
                    String reason=channel.error;
                    event("acp_error",reason.isEmpty()?"自定义渠道未返回有效结果，请检查模型 ID 和接口协议":reason);
                    return;
                }
                Object err = p.response.opt("error");
                String msg = errorText(err);
                String hint = authHint(msg, err);
                if (hint != null) {
                    auth = "logged_out";
                    authDetail = msg;
                    closeQuietly();  // 登录后使用新的进程和会话
                    event("acp_auth", hint);
                } else event("acp_error", engineName()+" 出错了，" + msg);
                return;
            }
            JSONObject result = p.response == null ? null : p.response.optJSONObject("result");
            String stopReason = result == null ? "" : result.optString("stopReason", "");
            if (channel==null && !"cancelled".equals(stopReason)) {
                auth = "logged_in";
                authDetail = "";
            }
            done(result, stopReason);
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
        String authHint(String msg, Object err) {
            String blob = (msg + " " + String.valueOf(err)).toLowerCase();
            boolean auth = blob.contains("auth") || blob.contains("login") || blob.contains("log in")
                    || blob.contains("401") || blob.contains("unauthorized") || blob.contains("not logged");
            if (!auth) return null;
            if (isAntigravity()) return "Antigravity 需要独立登录。点「去登录」，在 Google 授权页完成登录。";
            return "Codex 未登录。请在 App 的终端里执行：\n\ncodex login\n\n"
                    + "或点击终端里的「浏览器登录」「设备码登录」「API Key 登录」完成授权，再回来说话。\n\n原始错误：" + msg;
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
        }

        void acquireRuntimeService() throws Exception {
            if (runtimeRepo == null) throw new IllegalStateException("Ubuntu 运行时仓库未找到，无法保持服务运行");
            synchronized (lock) {
                if (closed) throw new IllegalStateException("ACP 会话已关闭");
                if (runtimeServiceAcquired) return;
                runtimeRepo.getClass().getMethod("a").invoke(runtimeRepo);
                runtimeServiceAcquired = true;
            }
        }

        void releaseRuntimeService() {
            boolean release;
            synchronized (lock) {
                release = runtimeServiceAcquired;
                runtimeServiceAcquired = false;
            }
            if (!release || runtimeRepo == null) return;
            try {
                runtimeRepo.getClass().getMethod("i").invoke(runtimeRepo);
            } catch (Throwable t) {
                Log.w(TAG, "stop RuntimeService: " + t);
            }
        }

        void closeQuietly() {
            Process old;
            synchronized (lock) {
                if (closed) return;
                discardUpdates = true;
                discardPermissions("session_closed");
                closed = true;
                if (directCall != null) {
                    directCall.cancel();
                    clearDirect();
                }
                ready = false;
                starting = false;
                status = "";
                busy = false;
                activePromptId = -1;
                queue.clear();
                old = proc;
                proc = null;
            }
            if (channel!=null) channel.close();
            // The engine may have stopped consuming stdin. Stop it before waiting for a blocked write.
            if (old != null) { try { old.destroy(); } catch (Throwable ignored) {} }
            synchronized (ioLock) {
                if (writer != null) { try { writer.close(); } catch (Throwable ignored) {} writer = null; }
            }
            failAll(engineName()+"引擎已停止");
            releaseRuntimeService();
            deadlines.shutdownNow();
            exec.shutdown();
        }
    }

    /** 事件回推：JS 侧挂 window.onNative(id, kind, text) */
    static void emit(String id, String kind, String text) {
        emit(null, id, kind, text);
    }

    static void emit(AcpSession owner, String id, String kind, String text) {
        CodexShellXX uiRef = sUi;
        if (uiRef == null) {
            Log.d(TAG, "emit(drop, no ui): " + kind);
            return;
        }
        // A direct error carries plain text, unlike a delta/completion with mobileTurn.
        // Capture its turn now, before the UI queue can advance to a new request.
        final String errorTurn = owner != null && owner.isDirect() && "acp_error".equals(kind) ? owner.turnId : "";
        final String js = "window.onNative(" + JSONObject.quote(id) + ","
                + JSONObject.quote(kind) + "," + JSONObject.quote(text)
                + (owner==null ? "" : "," + JSONObject.quote(owner.connectionId))
                + (errorTurn.isEmpty() ? "" : "," + JSONObject.quote(errorTurn)) + ")";
        uiRef.ui.post(() -> {
            if (uiRef != sUi || (owner != null && owner != sAcp && !isLiveSession(owner))) return;
            WebView w = uiRef.web;
            if (w == null) return;
            try { w.evaluateJavascript(js, null); } catch (Throwable ignored) {}
        });
    }

    String engine() {
        AcpSession current = sAcp;
        return current == null ? "codex" : current.engine;
    }

    static boolean validEngine(String engine, String channel, boolean restricted) {
        return channel != null && ("codex".equals(engine) ||
                ("direct".equals(engine) && !channel.isEmpty() && !restricted) ||
                ("antigravity".equals(engine) && channel.isEmpty() && !restricted));
    }

    String guestRoot() { return "/root"; }

    // ------------------------------------------------------------------ 文件导入 / 导出

    static String safeFileName(String raw) {
        String name = raw == null ? "" : raw;
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (c < 32 || c == 127 || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) continue;
            sb.append(c);
        }
        name = sb.toString().trim();
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) name = "file";
        if (name.startsWith(".")) name = "file" + name;
        int dot = name.lastIndexOf('.');
        String ext = dot > 0 && dot > name.length() - 16 ? name.substring(dot) : "";
        String stem = name.substring(0, name.length() - ext.length());
        int end = Math.min(stem.length(), 120 - ext.length());
        while (end > 0 && (Character.isHighSurrogate(stem.charAt(end - 1)) ||
                (stem.substring(0, end) + ext).getBytes(StandardCharsets.UTF_8).length > 238)) end--;
        name = stem.substring(0, end) + ext;
        return name;
    }

    static File uniqueFile(File dir, String name) {
        File f = new File(dir, name);
        if (!f.exists()) return f;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            f = new File(dir, base + " (" + i + ")" + ext);
            if (!f.exists()) return f;
        }
        return new File(dir, UUID.randomUUID().toString().substring(0, 8) + "-" + name);
    }

    static File workspaceHostDir(String guestCwd) {
        if (!validWorkspace(guestCwd)) return null;
        if (sFilesDir == null) return null;
        File root = new File(sFilesDir, "runtime/rootfs/root");
        if ("/root".equals(guestCwd)) return root;
        return new File(root, guestCwd.substring("/root/".length()));
    }

    static String numberedName(String name, int i) {
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        return base + " (" + i + ")" + ext;
    }

    /** true if any path element from rootfs root through guestPath is a symbolic link. */
    static boolean pathHasSymlink(String guestPath) {
        if (sFilesDir == null || !validWorkspace(guestPath)) return true;
        File root = new File(sFilesDir, "runtime/rootfs/root");
        if (java.nio.file.Files.isSymbolicLink(root.toPath())) return true;
        if ("/root".equals(guestPath)) return false;
        File cur = root;
        for (String part : guestPath.substring("/root/".length()).split("/")) {
            cur = new File(cur, part);
            if (java.nio.file.Files.isSymbolicLink(cur.toPath())) return true;
        }
        return false;
    }

    void emitFileEvent(String kind, String json) { if(sUi==this) emit("file", kind, json); }

    static byte[] decodeCard(String encoded) {
        if(encoded==null || encoded.length()>5600000 || !encoded.startsWith("iVBORw0KGgo")) return null;
        try {
            byte[] data=android.util.Base64.decode(encoded, android.util.Base64.NO_WRAP);
            if(data.length<45 || data.length>4*1024*1024) return null;
            java.nio.ByteBuffer header=java.nio.ByteBuffer.wrap(data);
            if(header.getLong()!=0x89504e470d0a1a0aL || header.getInt()!=13 || header.getInt()!=0x49484452) return null;
            int width=header.getInt(),height=header.getInt();
            if(width<1 || width>960 || height<1 || height>3800) return null;
            return data;
        } catch (IllegalArgumentException e) {return null;}
    }

    // JavascriptInterface runs on the bridge thread. Reserve the picker there, start the UI on main.
    void launchPicker(Intent intent,int code) {
        if (!ui.post(()->{
            if (sUi!=this || isFinishing()) return;
            try {startActivityForResult(intent,code);}
            catch (RuntimeException e) {
                if (code==REQ_IMPORT_FILES) {
                    pendingImportCwd=null;
                    emitFileEvent("file_import","{\"ok\":false,\"error\":\"无法打开文件选择器\"}");
                } else if (code==REQ_EXPORT_FILE) {
                    pendingExportData=null; pendingItems=null; pendingExportName=null;
                    emitFileEvent("file_export","{\"ok\":false,\"error\":\"无法打开保存窗口\"}");
                } else if(code==REQ_PROJECT_ZIP) {
                    pendingProject=null;emitFileEvent("project_import","{\"ok\":false,\"error\":\"无法打开 ZIP 选择器\"}");
                } else if (code==REQ_TRANSCRIPT) {
                    pendingTranscript=false;
                    emitFileEvent("file_transcript","{\"ok\":false,\"error\":\"无法打开对话文件选择器\"}");
                } else if (code==REQ_VOICE_INPUT) {
                    pendingVoice=false;
                    emit("voice","voice_input","{\"ok\":false,\"error\":\"未找到系统语音识别服务\"}");
                }
            }
        })) throw new IllegalStateException("界面已关闭");
    }

    String startImportFiles(String cwd) {
        if (cwd == null || cwd.trim().isEmpty()) {
            AcpSession s = sAcp;
            cwd = (s != null && validWorkspace(s.cwd)) ? s.cwd : guestRoot();
        }
        if (!validWorkspace(cwd)) return "invalid";
        if (pickerBusy()) return "busy";
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            pendingImportCwd = cwd;
            launchPicker(i, REQ_IMPORT_FILES);
            return "started";
        } catch (Throwable t) {
            pendingImportCwd = null;
            emitFileEvent("file_import", "{\"ok\":false,\"error\":" + JSONObject.quote("无法打开文件选择器: " + t) + "}");
            return "unsupported";
        }
    }

    String queryDisplayName(Uri uri) {
        Cursor c = null;
        try {
            c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0) { String s = c.getString(i); if (s != null && !s.isEmpty()) return s; }
            }
        } catch (Throwable ignored) {
        } finally { if (c != null) c.close(); }
        String last = uri.getLastPathSegment();
        return last == null || last.isEmpty() ? "file" : last;
    }

    boolean pickerBusy() {
        // Pending is handed off to transferring on the UI thread. Read transferring last
        // so a JS bridge call cannot observe a gap between selection and the worker.
        return pendingProject!=null || pendingExportName != null || pendingImportCwd != null || pendingVoice || pendingTranscript || transferring;
    }

    String startExportFile(String name, byte[] content, String mime) {
        return startExportFile(name,content,mime,null);
    }

    String startExportFile(String name, byte[] content, String mime,List<ProjectTransfer.Item> items) {
        if (name == null || name.trim().isEmpty()) return "invalid";
        if (pickerBusy()) return "busy";
        try {
            String safe = safeFileName(name);
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(mime == null || mime.trim().isEmpty() ? "text/plain" : mime);
            i.putExtra(Intent.EXTRA_TITLE, safe);
            pendingExportName = safe;
            pendingExportData = content;
            pendingItems=items;
            pendingArchive=items!=null && "application/zip".equals(mime);
            launchPicker(i, REQ_EXPORT_FILE);
            return "started";
        } catch (Throwable t) {
            pendingExportData = null; pendingItems=null; pendingExportName = null;
            emitFileEvent("file_export", "{\"ok\":false,\"error\":" + JSONObject.quote("无法打开保存对话框: " + t) + "}");
            return "unsupported";
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_IMPORT_FILES) handleImportResult(resultCode, data);
        else if (requestCode == REQ_EXPORT_FILE) handleExportResult(resultCode, data);
        else if (requestCode == REQ_VOICE_INPUT) handleVoiceResult(resultCode, data);
        else if (requestCode == REQ_TRANSCRIPT) handleTranscriptResult(resultCode, data);
        else if (requestCode == REQ_PROJECT_ZIP) handleProjectResult(resultCode, data);
    }

    void handleProjectResult(int code,Intent data) {
        String name=pendingProject;
        if(name==null)return;
        final Uri uri=code==RESULT_OK && data!=null?data.getData():null;
        if(uri==null || !"content".equals(uri.getScheme())) {
            pendingProject=null;
            emitFileEvent("project_import","{\"ok\":false,\"cancelled\":true}");return;
        }
        transferring=true;pendingProject=null;
        execPool().execute(()->{
            String result;
            try(InputStream input=getContentResolver().openInputStream(uri)) {
                result=ProjectTransfer.unpack(input,name).json().toString();
            } catch (Exception e) {
                result="{\"ok\":false,\"error\":"+JSONObject.quote(ProjectTransfer.explain(e))+"}";
            } finally {transferring=false;}
            emitFileEvent("project_import",result);
        });
    }

    void handleImportResult(int resultCode, Intent data) {
        final String cwd = pendingImportCwd;
        if (cwd == null) return; // 没有发起过请求：陈旧的 activity result 不回退到 /root
        if (resultCode != RESULT_OK || data == null) {
            pendingImportCwd = null;
            emitFileEvent("file_import", "{\"ok\":false,\"cancelled\":true}");
            return;
        }
        final List<Uri> uris = new ArrayList<>();
        try {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri(); if (u != null) uris.add(u);
            }
            if (uris.isEmpty() && data.getData() != null) uris.add(data.getData());
        } catch (Throwable ignored) { uris.clear(); }
        if (uris.isEmpty()) { pendingImportCwd=null;emitFileEvent("file_import", "{\"ok\":false,\"cancelled\":true}"); return; }
        if (uris.size() > MAX_IMPORT_FILES) {
            pendingImportCwd=null;
            emitFileEvent("file_import", "{\"ok\":false,\"error\":" + JSONObject.quote("一次最多导入 " + MAX_IMPORT_FILES + " 个文件") + "}");
            return;
        }
        for (Uri uri : uris) if (!"content".equals(uri.getScheme())) {
            pendingImportCwd=null;
            emitFileEvent("file_import", "{\"ok\":false,\"error\":\"请通过系统文件选择器选择可读取的文档\"}");
            return;
        }
        transferring=true;pendingImportCwd=null;
        execPool().execute(() -> {
            List<File> created = new ArrayList<>();
            try {
                if (pathHasSymlink(cwd)) throw new IOException("目标目录路径含符号链接");
                File base = workspaceHostDir(cwd);
                if (base == null || !base.isDirectory()) throw new IOException("目标目录不存在");
                File dir = new File(workspaceHostDir(cwd), "imports");
                if (pathHasSymlink(cwd + "/imports")) throw new IOException("imports 目录是符号链接");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建 imports 目录");
                if (pathHasSymlink(cwd + "/imports")) throw new IOException("imports 目录是符号链接");
                JSONArray out = new JSONArray();
                long total = 0;
                for (Uri uri : uris) {
                    String raw = queryDisplayName(uri);
                    String name = safeFileName(raw);
                    if (!ProjectTransfer.visible(name) || raw.trim().startsWith("."))
                        throw new IOException("请选用普通文件，不支持隐藏文件或常见密钥文件");
                    long remaining = MAX_IMPORT_TOTAL_BYTES - total;
                    if (remaining <= 0) throw new IOException("导入文件合计超过大小限制");
                    File target = copyUriNew(uri, name, dir, remaining);
                    created.add(target);
                    total += target.length();
                    JSONObject f = new JSONObject();
                    f.put("name", target.getName());
                    f.put("path", cwd + "/imports/" + target.getName());
                    f.put("size", target.length());
                    out.put(f);
                }
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("cwd", cwd);
                res.put("dir", cwd + "/imports");
                res.put("files", out);
                emitFileEvent("file_import", res.toString());
            } catch (Throwable t) {
                for (File f : created) { try { f.delete(); } catch (Throwable ignored) {} }
                try {
                    JSONObject e = new JSONObject();
                    e.put("ok", false); e.put("error", String.valueOf(t.getMessage()));
                    emitFileEvent("file_import", e.toString());
                } catch (Throwable ignored) {}
            } finally {transferring=false;}
        });
    }

    File copyUriNew(Uri uri, String name, File dir, long limit) throws Exception {
        for (int i = 0; i < 1000; i++) {
            File target = new File(dir, i == 0 ? name : numberedName(name, i));
            OutputStream os;
            try {
                os = java.nio.file.Files.newOutputStream(target.toPath(),
                        java.nio.file.StandardOpenOption.CREATE_NEW, java.nio.file.StandardOpenOption.WRITE);
            } catch (java.nio.file.FileAlreadyExistsException e) { continue; }
            try {
                InputStream in = getContentResolver().openInputStream(uri);
                if (in == null) throw new IOException("无法读取所选文件");
                try {
                    byte[] buf = new byte[64 * 1024];
                    long got = 0; int n;
                    while ((n = in.read(buf)) > 0) {
                        got += n;
                        if (got > limit) throw new IOException("导入文件合计超过大小限制");
                        os.write(buf, 0, n);
                    }
                } finally { try { in.close(); } catch (Throwable ignored) {} }
                os.close(); os = null;
                return target;
            } catch (Throwable t) {
                try { if (os != null) os.close(); } catch (Throwable ignored) {}
                try { target.delete(); } catch (Throwable ignored) {}
                if (t instanceof Exception) throw (Exception) t;
                throw new Exception(t);
            }
        }
        throw new IOException("无法创建新文件");
    }

    void handleExportResult(int resultCode, Intent data) {
        final String name = pendingExportName;
        final byte[] content = pendingExportData;
        final List<ProjectTransfer.Item> files=pendingItems;
        final boolean archive=pendingArchive;
        if (name == null || (content == null && files==null)) return;
        transferring=true;pendingItems=null;pendingExportData = null; pendingExportName = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || !"content".equals(data.getData().getScheme())) {
            transferring=false;
            emitFileEvent("file_export", "{\"ok\":false,\"cancelled\":true}");
            return;
        }
        final Uri uri = data.getData();
        execPool().execute(() -> {
            try {
                if(files!=null) {
                    ProjectTransfer.publish(getCacheDir().toPath(),files,archive,()->getContentResolver().openOutputStream(uri,"wt"));
                } else try (OutputStream os = getContentResolver().openOutputStream(uri, "wt")) {
                    if (os == null) throw new IOException("无法写入所选位置");
                    os.write(content);
                }
                JSONObject res = new JSONObject();
                res.put("ok", true); res.put("name", name); res.put("uri", uri.toString());
                emitFileEvent("file_export", res.toString());
            } catch (Throwable t) {
                try {
                    JSONObject e = new JSONObject();
                    e.put("ok", false); e.put("error", ProjectTransfer.explain(t));
                    emitFileEvent("file_export", e.toString());
                } catch (Throwable ignored) {}
            } finally {transferring=false;}
        });
    }

    // The WebView receives only a resized preview. The original bytes take the separate ACP path.
    static int previewSample(int width, int height) {
        if (width <= 0 || height <= 0 || width > 32768 || height > 32768 || (long) width * height > 90000000L)
            return 0;
        int sample = 1;
        while (Math.max(width, height) > 1440 * sample) sample *= 2;
        return sample;
    }

    void sendPreview(String id, String path) {
        if (!id.equals(currentPreview) || sUi != this) return;
        Bitmap bitmap = null;
        try {
            File file = workspaceHostDir(path);
            if (file == null || pathHasSymlink(path) || !file.isFile() || file.length() > 12L * 1024 * 1024)
                throw new IOException();
            byte[] data = AcpSession.readFileLimited(file, 12L * 1024 * 1024);
            if (!AcpSession.imageMime(path).equals(AcpSession.imageMimeFromHeader(data))) throw new IOException();
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, opts);
            int width = opts.outWidth, height = opts.outHeight;
            opts.inSampleSize = previewSample(width, height);
            if (opts.inSampleSize == 0) throw new IOException();
            if (!id.equals(currentPreview)) return;
            opts.inJustDecodeBounds = false;
            bitmap = BitmapFactory.decodeByteArray(data, 0, data.length, opts);
            if (bitmap == null) throw new IOException();
            java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.WEBP, 85, output) || output.size() > 2200000) throw new IOException();
            if (!id.equals(currentPreview) || sUi != this) return;
            JSONObject result = new JSONObject().put("ok",true).put("id", id).put("width",width).put("height",height);
            result.put("preview", android.util.Base64.encodeToString(output.toByteArray(),android.util.Base64.NO_WRAP));
            emitFileEvent("file_preview", result.toString());
        } catch (Throwable ignored) {
            if (sUi == this && id.equals(currentPreview)) emitFileEvent("file_preview", "{\"ok\":false,\"id\":" + JSONObject.quote(id) + "}");
        } finally { if (bitmap != null) bitmap.recycle(); }
    }

    String startTranscript() {
        if (pickerBusy()) return "busy";
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
            pendingTranscript = true;
            launchPicker(i, REQ_TRANSCRIPT);
            return "started";
        } catch (Throwable t) {
            pendingTranscript = false;
            return "unsupported";
        }
    }

    static String readTranscript(InputStream in) throws IOException {
        if (in == null) throw new IOException();
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0) {
            if (n + out.size() > MAX_TRANSCRIPT_BYTES) throw new IOException();
            out.write(buf, 0, n);
        }
        return StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(out.toByteArray())).toString();
    }

    void handleTranscriptResult(int resultCode, Intent data) {
        if (!pendingTranscript) return;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || !"content".equals(data.getData().getScheme())) {
            pendingTranscript=false;
            emitFileEvent("file_transcript", "{\"ok\":false,\"cancelled\":true}"); return;
        }
        final Uri uri = data.getData();
        transferring=true;pendingTranscript=false;
        execPool().execute(() -> {
            String result;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                String content = readTranscript(in);
                result=new JSONObject().put("ok",true).put("text",content).toString();
            } catch (Throwable t) {
                result="{\"ok\":false,\"error\":\"请选择不超过 1 MiB 的 UTF-8 对话文件\"}";
            } finally {transferring=false;}
            emitFileEvent("file_transcript", result);
        });
    }

    // ------------------------------------------------------------------ 语音输入 / 朗读 / 分享

    String startVoiceInput() {
        if (pickerBusy()) return "busy";
        try {
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            pendingVoice = true;
            launchPicker(i, REQ_VOICE_INPUT);
            return "started";
        } catch (Throwable t) {
            pendingVoice = false;
            emit("voice", "voice_input", "{\"ok\":false,\"error\":" + JSONObject.quote("无法打开语音输入: " + t) + "}");
            return "unsupported";
        }
    }

    void handleVoiceResult(int resultCode, Intent data) {
        if (!pendingVoice) return;
        pendingVoice = false;
        if (resultCode != RESULT_OK || data == null) {
            emit("voice", "voice_input", "{\"ok\":false,\"cancelled\":true}");
            return;
        }
        String text = "";
        try {
            ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (r != null && !r.isEmpty()) text = r.get(0);
        } catch (Throwable ignored) {}
        if (text == null) text = "";
        try {
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("text", text);
            emit("voice", "voice_input", o.toString());
        } catch (Throwable ignored) {}
    }

    String speakText(String text) {
        if (text == null || text.trim().isEmpty()) return "invalid";
        if (text.length() > MAX_SPEAK_CHARS) return "too-long";
        if (tts == null) {
            pendingSpeak = text;
            try {
                tts = new TextToSpeech(this, status -> ui.post(()->{
                    if (sUi != CodexShellXX.this || tts == null) return;
                    ttsReady = status == TextToSpeech.SUCCESS;
                    String pending;
                    synchronized (CodexShellXX.this) { pending = pendingSpeak; pendingSpeak = null; }
                    if (ttsReady) {
                        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                            @Override public void onStart(String id) { }
                            @Override public void onDone(String id) { speechEvent(id, true); }
                            @Override public void onError(String id) { speechEvent(id, false); }
                        });
                        if (pending != null) speakText(pending);
                    } else {
                        try { tts.shutdown(); } catch (Throwable ignored) { }
                        tts = null;
                        emit("voice", "voice_speak", "{\"ok\":false,\"error\":\"系统朗读服务不可用\"}");
                    }
                }));
            } catch (Throwable t) {
                tts = null;
                emit("voice", "voice_speak", "{\"ok\":false,\"error\":" + JSONObject.quote("无法初始化朗读: " + t) + "}");
                return "unsupported";
            }
            return "starting";
        }
        if (!ttsReady) { pendingSpeak = text; return "starting"; }
        try {
            if (tts.setLanguage(Locale.SIMPLIFIED_CHINESE) < 0) throw new IllegalStateException("缺少中文语音包");
            speakChunks(text);
            return "started";
        } catch (Throwable t) {
            emit("voice", "voice_speak", "{\"ok\":false,\"error\":" + JSONObject.quote("朗读失败: " + t) + "}");
            return "unsupported";
        }
    }

    void speechEvent(String id, boolean done) {
        if (id == null || sUi != this) return;
        ui.post(() -> {
            String active = speechId;
            if (sUi != this || active == null || !(done ? id.equals(active) : id.startsWith(active))) return;
            speechId = null;
            if (!done && tts != null) tts.stop();
            emit("voice", "voice_speak", done ? "{\"ok\":true,\"done\":true}" : "{\"ok\":false,\"error\":\"系统朗读失败\"}");
        });
    }

    void speakChunks(String text) {
        String token = UUID.randomUUID().toString();
        speechId = token;
        for (int i = 0; i < text.length();) {
            int next = Math.min(text.length(), i+3000);
            if (next < text.length() && Character.isLowSurrogate(text.charAt(next))) next--;
            String id = next == text.length() ? token : token + "-" + i;
            if (tts.speak(text.substring(i, next), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) {
                stopSpeak();
                throw new IllegalStateException("朗读请求未受理");
            }
            i = next;
        }
    }

    String stopSpeak() {
        speechId = null;
        boolean had = false;
        if (tts != null) { try { tts.stop(); had = true; } catch (Throwable ignored) {} }
        if (pendingSpeak != null) { pendingSpeak = null; had = true; }
        return had ? "ok" : "noop";
    }

    String shareText(String text) {
        if (text == null) return "invalid";
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text);
            startActivity(Intent.createChooser(i, "分享"));
            return "started";
        } catch (Throwable t) {
            return "unsupported";
        }
    }

    // ------------------------------------------------------------------ Antigravity 登录

    String startAntigravityLogin(boolean checkOnly) {
        if (mLaunch == null || runtime == null) return "unsupported";
        try {
            if (antigravityLogin == null) {
                antigravityLogin = new AntigravityLogin(
                        this::launchAntigravityLoginProcess,
                        json -> { if (sUi == this) CodexShellXX.emit("antigravity", "signin", json); },
                        new AntigravityLogin.ActivityUi(this));
            }
            return antigravityLogin.start(checkOnly);
        } catch (Throwable t) { return "unsupported"; }
    }

    Process launchAntigravityLoginProcess(boolean checkOnly) throws Exception {
        Map<String, String> env = new HashMap<>();
        env.put("HOME", "/root");
        env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        env.put("TERM", "dumb");
        env.put("LANG", "C.UTF-8");
        env.put("NO_COLOR", "1");
        List<String> argv = shellArgs(checkOnly ? "exec /root/.codex-mobile/bin/antigravity login --status"
                           : "exec /root/.codex-mobile/bin/antigravity login --no-browser", "/root");
        return launchProc(runtime, mLaunch, env, "/root", argv);
    }

    // ------------------------------------------------------------------ Codex API Key 登录

    String startCodexApiKeyLogin() {
        if (mLaunch == null || runtime == null) return "unsupported";
        try {
            if (codexLogin == null) {
                codexLogin = new CodexLogin(
                        this::launchCodexApiKeyLoginProcess,
                        json -> { if (sUi == this) CodexShellXX.emit("codex", "signin", json); },
                        new CodexLogin.ActivityUi(this));
            }
            return codexLogin.startApiKey();
        } catch (Throwable t) { return "unsupported"; }
    }

    Process launchCodexApiKeyLoginProcess() throws Exception {
        Map<String, String> env = new HashMap<>();
        env.put("HOME", "/root");
        env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        env.put("TERM", "dumb");
        env.put("LANG", "C.UTF-8");
        env.put("NO_COLOR", "1");
        List<String> argv = shellArgs("exec /root/.codex-mobile/bin/codex login --with-api-key", "/root");
        return launchProc(runtime, mLaunch, env, "/root", argv);
    }

    // ------------------------------------------------------------------ 官方订阅额度查询

    String startQuotaQuery(String engine) {
        if (mLaunch == null || runtime == null) return "unsupported";
        try {
            if (quotaQuery == null) {
                quotaQuery = new QuotaQuery(
                        this::launchQuotaProcess,
                        json -> { if (sUi == this) CodexShellXX.emit("quota", "result", json); });
            }
            return quotaQuery.start(engine);
        } catch (Throwable t) { return "unsupported"; }
    }

    Process launchQuotaProcess(String engine) throws Exception {
        Map<String, String> env = new HashMap<>();
        env.put("HOME", "/root");
        env.put("PATH", "/root/.codex-mobile/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        env.put("TERM", "dumb");
        env.put("LANG", "C.UTF-8");
        env.put("NO_COLOR", "1");
        String cmd = "antigravity".equals(engine)
                ? "exec /root/.codex-mobile/bin/antigravity usage --json"
                : "exec /root/.codex-mobile/bin/codex app-server";
        List<String> argv = shellArgs(cmd, "/root");
        return launchProc(runtime, mLaunch, env, "/root", argv);
    }

    // ------------------------------------------------------------------ 后台任务提醒

    boolean notificationsAllowed() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                    != android.content.pm.PackageManager.PERMISSION_GRANTED) return false;
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService("notification");
            if (nm == null) return false;
            if (!nm.areNotificationsEnabled()) return false;      // 系统总开关关闭
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                android.app.NotificationChannel ch = nm.getNotificationChannel(ALERT_CHANNEL);
                if (ch == null || ch.getImportance() == android.app.NotificationManager.IMPORTANCE_NONE) return false;
            }
            return true;
        } catch (Throwable t) { return false; }
    }

    void ensureAlertChannel() {
        try {
            if (android.os.Build.VERSION.SDK_INT < 26) return;
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService("notification");
            if (nm == null || nm.getNotificationChannel(ALERT_CHANNEL) != null) return;
            android.app.NotificationChannel ch = new android.app.NotificationChannel(
                    ALERT_CHANNEL, "任务提醒", android.app.NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("后台任务完成、失败和待授权提醒");
            nm.createNotificationChannel(ch);
        } catch (Throwable ignored) {}
    }

    void initAlerts() {
        if (alerts != null) return;
        final android.content.SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        alerts = new TurnAlerts(new TurnAlerts.Host() {
            @Override public void prepare() { ensureAlertChannel(); }
            @Override public boolean allowed() { return notificationsAllowed(); }
            @Override public boolean canRequest() {
                try {
                    // For target SDK <= 32 the OS owns the prompt timing. Never say we are
                    // awaiting a permission callback the app cannot request itself.
                    return android.os.Build.VERSION.SDK_INT >= 33
                            && getApplicationInfo().targetSdkVersion >= 33
                            && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                            != android.content.pm.PackageManager.PERMISSION_GRANTED;
                } catch (Throwable t) { return false; }
            }
            @Override public void request() {
                ui.post(() -> {
                    if (sUi!=CodexShellXX.this || !alerts.enabled()) return;
                    try { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFY); }
                    catch (Throwable ignored) { alerts.onPermissionResult(); }
                });
            }
            @Override public void show(int id, String text) { showAlert(id, text); }
            @Override public void cancel(int id) { cancelAlert(id); }
            @Override public void clear() { clearAlerts(); }
            @Override public void emitState(String json) { emit("alert", "state", json); }
        }, new TurnAlerts.Store() {
            @Override public boolean getBool(String key, boolean def) { return sp.getBoolean(key, def); }
            @Override public void putBool(String key, boolean value) { sp.edit().putBoolean(key, value).apply(); }
        });
        if (alerts.enabled()) ensureAlertChannel();
    }

    void showAlert(int id, String text) {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService("notification");
            if (nm == null) return;
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                ensureAlertChannel();
            }
            android.app.Notification.Builder b = android.os.Build.VERSION.SDK_INT >= 26
                    ? new android.app.Notification.Builder(this, ALERT_CHANNEL)
                    : new android.app.Notification.Builder(this);
            b.setSmallIcon(android.R.drawable.ic_dialog_info);
            b.setContentTitle("MossTerm");
            b.setContentText(text);
            b.setAutoCancel(true);
            b.setOnlyAlertOnce(true);
            try {
                Intent open = new Intent(this, CodexShellXX.class);
                open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                b.setContentIntent(android.app.PendingIntent.getActivity(this, id, open,
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE));
            } catch (Throwable ignored) {}
            nm.notify(id, b.build());
        } catch (Throwable ignored) {}
    }

    void clearAlerts() {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService("notification");
            if (nm != null) {
                nm.cancel(TurnAlerts.ID_DONE);
                nm.cancel(TurnAlerts.ID_ERROR);
                nm.cancel(TurnAlerts.ID_PERMISSION);
            }
        } catch (Throwable ignored) {}
    }

    void cancelAlert(int id) {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService("notification");
            if (nm != null) nm.cancel(id);
        } catch (Throwable ignored) {}
    }

    static void noteAlert(AcpSession owner, String kind, String text) {
        CodexShellXX ui = sUi;
        if (ui == null || ui.alerts == null) return;
        if (owner == null || (sAcp != owner && !isLiveSession(owner))) return;
        if ("acp_done".equals(kind)) {
            if (text != null && text.contains("\"stopReason\":\"cancelled\"")) return;
            ui.alerts.onDone();
        } else if ("acp_error".equals(kind) || "acp_start_error".equals(kind) || "acp_runtime_error".equals(kind) || "acp_auth".equals(kind)) {
            ui.alerts.onError();
        } else if ("acp_permission".equals(kind)) {
            ui.alerts.onPermissionPending();
        } else if ("acp_permission_clear".equals(kind) && owner.perms.isEmpty()) {
            ui.alerts.onPermissionClear();
        }
    }

    // ------------------------------------------------------------------ 生命周期

    // This WebView hosts one document. Its navigation list is not a reliable
    // indication of a visible sheet. Let Android handle the IME and cancelled
    // key presses first, then ask the current document about a committed Back.
    @Override
    public void onBackPressed() {
        final WebView view = web;
        if (view == null || webReadyMs < 0) { super.onBackPressed(); return; }
        if (pendingBack != null) return;
        final Object request = new Object();
        pendingBack = request;
        try {
            view.evaluateJavascript("window.onSystemBack()", result -> {
                if (request != pendingBack) return;
                pendingBack = null;
                // A late callback from a previous document must never close its successor.
                if (view != web || sUi != this || !launch.resumed || launch.destroyed || isFinishing()) return;
                if ("false".equals(result)) super.onBackPressed();
            });
        } catch (RuntimeException failure) {
            pendingBack = null;
            Log.w(TAG, "Back dispatch failed: " + failure.getClass().getSimpleName());
        }
    }

    @Override protected void onResume() {
        super.onResume();
        launch.resumed = true;
        scheduleWeb();
        watchWebLoad();
        if (alerts != null) alerts.onResume();
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Let the page recompute both edges with the current sheet, dialog or terminal still open.
        if (root != null) root.requestApplyInsets();
        boolean sd = (newConfig.uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        applyChromeColors(resolveChromeDark(chromeMode,sd), chromeTop, chromeBottom);
        if (sUi == this) emit("window", "theme", sd ? "dark" : "light");
    }

    @Override protected void onPause() {
        pendingBack = null;
        if (channelRequest!=null && channelRequest.reveal!=null) channelRequest.reveal.setChecked(false);
        launch.resumed = false;
        scheduleWeb();
        watchWebLoad();
        super.onPause();
        if (alerts != null) alerts.onPause();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIFY && alerts != null) alerts.onPermissionResult();
    }

    @Override protected void onDestroy() {
        ImageTask art=imageJob.getAndSet(null);
        if (art!=null) art.cancel();
        try { DisplayLink.instance.detach(displayPermission); } catch (Throwable ignored) {}
        launch.destroyed = true;
        if (unregisterBack != null) { unregisterBack.run(); unregisterBack = null; }
        scheduleWeb();
        releaseWeb();
        clearChannelRequest();
        try { if (antigravityLogin != null) antigravityLogin.cancel(); } catch (Throwable ignored) {}
        try { if (codexLogin != null) codexLogin.cancel(); } catch (Throwable ignored) {}
        try { if (quotaQuery != null) quotaQuery.cancel(); } catch (Throwable ignored) {}
        if (sUi == this) sUi = null;
        pendingSpeak = null; speechId = null; currentPreview = null;
        if (tts != null) {
            try { tts.stop(); } catch (Throwable ignored) {}
            try { tts.shutdown(); } catch (Throwable ignored) {}
            tts = null; ttsReady = false;
        }
        // 只有真正退出（返回键/划掉任务）才清理；旋屏等配置变更保留：
        //  - codex-acp 会话（含 sessionId），下次 acpStart 直接复用
        //  - exec 起的常驻进程（HTTP ACP 桥的 node），否则一转屏桥就没了
        if (isFinishing()) {
            if (vscreen != null) try { vscreen.emergencyStop(); } catch (Throwable ignored) {}
            channelKeys.clear();
            List<AcpSession> closing;
            synchronized (ACP_LOCK) {
                closing = new ArrayList<>(sSessions.values());
                if (sAcp != null && !closing.contains(sAcp)) closing.add(sAcp);
                sSessions.clear();
                sAcp = null;
            }
            for (AcpSession s : closing) s.stop();
            launching.clear();
            for (Process p : running.values()) { try { p.destroy(); } catch (Throwable ignored) {} }
            running.clear();
            synchronized (CodexShellXX.class) {
                if (sExecPool != null) { sExecPool.shutdownNow(); sExecPool = null; }
            }
        }
        super.onDestroy();
    }
}
