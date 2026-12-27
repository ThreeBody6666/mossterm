package com.codexmobile.terminalapp;

import android.webkit.JavascriptInterface;
import android.webkit.WebView;

/** Exercise the signed package's Activity, theming and WebView on an x86 AVD.
 * No Android permissions, runtime, account, or application bridge in this fixture. */
public final class OfflineUiActivity extends CodexShellXX {
    private boolean dialogShown;
    private android.app.AlertDialog dialog;
    @Override void resolveRuntime() { }
    @Override void initAlerts() {
        // Optional Android 13+ focus test for this isolated target-28 fixture.
        // Android controls prompt timing. Do not request a grant or post a notification.
        if (getIntent().getBooleanExtra("focusProbe", false)) ensureAlertChannel();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        android.util.Log.i("CodexUI", "QA focused=" + focused + " mounted=" + launch.mounted);
        // Exercise the exact focus-loss window between the first frame and delayed WebView mount.
        if (!focused || dialogShown || !getIntent().getBooleanExtra("dialogProbe", false)) return;
        dialogShown = true;
        ui.post(() -> {
            if (isFinishing() || isDestroyed() || !hasWindowFocus()) return;
            dialog = new android.app.AlertDialog.Builder(this).setTitle("窗口焦点测试")
                    .setMessage("此离线测试弹窗将在 4 秒后关闭，无需操作。").create();
            dialog.show();
            ui.postDelayed(this::dismissProbe,4000);
        });
    }

    private void dismissProbe() {
        if (dialog != null) { dialog.dismiss(); dialog = null; }
    }

    @Override protected void onDestroy() {
        dismissProbe();
        super.onDestroy();
    }

    @Override void buildWebView() {
        super.buildWebView();
        boolean override = getIntent().hasExtra("software");
        if (override) web.setLayerType(getIntent().getBooleanExtra("software", false)
                ? android.view.View.LAYER_TYPE_SOFTWARE : android.view.View.LAYER_TYPE_NONE, null);
        boolean software = web.getLayerType() == android.view.View.LAYER_TYPE_SOFTWARE;
        android.util.Log.i("CodexUI", "QA WebView software=" + software + " override=" + override);
        web.removeJavascriptInterface("Codex");
        web.getSettings().setBlockNetworkLoads(true);
        web.getSettings().setAllowUniversalAccessFromFileURLs(false);
        web.getSettings().setAllowFileAccessFromFileURLs(false);
        web.setWebViewClient(new ShellClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return true; }
        });
        web.addJavascriptInterface(new ChromeOnly(), "QaChrome");
    }

    public final class ChromeOnly {
        @JavascriptInterface public String insets() { return getWindowEdges(); }
        @JavascriptInterface public boolean night() { return systemDark(); }
        @JavascriptInterface public boolean firstUse() { return getIntent().getBooleanExtra("firstUse", false); }
        @JavascriptInterface public void style(String mode, String top, String bottom) {
            ui.post(() -> applyChromeStyle(mode,top,bottom));
        }
    }
}
