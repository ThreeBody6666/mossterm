package com.codexmobile.terminalapp;

import android.webkit.ValueCallback;
import android.webkit.WebView;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.lang.reflect.Field;

/** JVM-only Activity dispatch checks. The compiled app sees a local test
 * WebView which captures the script and can supply delayed callback results. */
public final class BackHarness {
    static CodexShellXX make() throws Exception {
        CodexShellXX activity = new CodexShellXX();
        CodexShellXX.sUi = activity;
        activity.web = new WebView();
        activity.launch.resumed = true;
        Field ready = CodexShellXX.class.getDeclaredField("webReadyMs");
        ready.setAccessible(true);
        ready.setLong(activity, 10L);
        return activity;
    }

    static void check(boolean ok, String reason) {
        if (!ok) throw new AssertionError(reason);
        System.out.println("PASS  " + reason);
    }

    private static void withBrowser(CodexShellXX activity) throws Exception {
        BufferedReader lines = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        String line;
        while ((line = lines.readLine()) != null) {
            if ("press".equals(line)) {
                activity.onBackPressed();
                System.out.println(activity.web.script);
            } else if ("true".equals(line) || "false".equals(line)) {
                activity.web.callback.onReceiveValue(line);
                System.out.println(activity.exits);
            } else {
                throw new UnsupportedOperationException(line);
            }
            System.out.flush();
        }
    }

    public static void main(String[] args) throws Exception {
        CodexShellXX a = make();
        if (args.length == 1 && "--page".equals(args[0])) {
            withBrowser(a);
            return;
        }
        a.onBackPressed();
        a.onBackPressed();
        check(a.web.calls == 1 && a.exits == 0 && "window.onSystemBack()".equals(a.web.script),
                "等待页面答复期间只分发一次返回请求");
        a.web.callback.onReceiveValue("true");
        check(a.exits == 0, "页面处理后保留 Activity");
        a.onBackPressed();
        a.web.callback.onReceiveValue("false");
        check(a.exits == 1, "首页交给系统处理一次");
        a.web.callback.onReceiveValue("false");
        check(a.exits == 1, "忽略重复回调");

        a = make();
        a.onBackPressed();
        ValueCallback<String> old = a.web.callback;
        a.onPause();
        a.onResume();
        a.onBackPressed();
        old.onReceiveValue("false");
        check(a.exits == 0 && a.web.calls == 2, "暂停前的回调不得结束恢复后的页面");
        a.web.callback.onReceiveValue("true");
        a.onBackPressed();
        a.web.callback.onReceiveValue("false");
        check(a.exits == 1, "恢复后能继续处理新的返回操作");

        a = make();
        a.onBackPressed();
        old = a.web.callback;
        a.web = new WebView();
        old.onReceiveValue("false");
        check(a.exits == 0, "替换 WebView 后忽略原视图回调");
        a.onBackPressed();
        a.launch.destroyed = true;
        a.web.callback.onReceiveValue("false");
        check(a.exits == 0, "忽略已销毁页面的回调");
        a = make();
        a.onBackPressed();
        make();
        a.web.callback.onReceiveValue("false");
        check(a.exits == 0, "替换 Activity 后忽略原页面回调");

        a = make();
        a.onBackPressed();
        a.web.callback.onReceiveValue(null);
        check(a.exits == 0, "页面没有返回值时不意外退出");
        a.web.fail = true;
        a.onBackPressed();
        a.web.fail = false;
        a.onBackPressed();
        a.web.callback.onReceiveValue("false");
        check(a.exits == 1, "分发失败后仍能再次返回");
        a = make();
        a.web = null;
        a.onBackPressed();
        check(a.exits == 1, "没有 WebView 时交由系统处理");
        a = new CodexShellXX();
        a.web = new WebView();
        a.onBackPressed();
        check(a.exits == 1 && a.web.calls == 0, "加载页尚未就绪时不访问脚本");
    }
}
