package com.codexmobile.terminalapp;

import android.graphics.Insets;
import android.os.Build;
import android.view.Window;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import static com.codexmobile.terminalapp.BackHarness.check;

/** Run compiled Activity code with controlled window events on the JVM.
 * Android still needs separate tests for the final compositor and key/IME routing. */
public final class WindowHarness {
    static final class Back implements OnBackInvokedDispatcher {
        OnBackInvokedCallback handler;
        public void registerOnBackInvokedCallback(int priority, OnBackInvokedCallback callback) {
            if (priority != PRIORITY_DEFAULT || handler != null) throw new AssertionError();
            handler = callback;
        }
        public void unregisterOnBackInvokedCallback(OnBackInvokedCallback callback) {
            if (callback != handler) throw new AssertionError();
            handler = null;
        }
    }

    static void test(int api) throws Exception {
        Build.VERSION.SDK_INT = api;
        String tag = "API " + api + " 模拟输入 · ";
        CodexShellXX a = BackHarness.make();
        FrameLayout host = new FrameLayout();
        Field root = CodexShellXX.class.getDeclaredField("root");
        root.setAccessible(true);
        root.set(a, host);
        Method install = CodexShellXX.class.getDeclaredMethod("configureWindow");
        install.setAccessible(true);
        install.invoke(a);
        Window w = a.getWindow();
        check(w.flags == 0x80000000 && w.status == 0 && w.nav == 0 &&
                (api < 28 || w.divider == 0) && (api < 29 || (!w.statusContrast && !w.navContrast)),
                tag + "状态栏、导航栏和分隔线透明，关闭强制衬底");
        check((api >= 30 ? !w.fit : (w.decor.flags & 0x700) == 0x700)
                && (w.decor.flags & 6) == 0 && w.params.layoutInDisplayCutoutMode ==
                (api < 28 ? 0 : api < 30 ? 1 : 3), tag + "允许布局延伸且不隐藏系统控件");
        a.applyChromeColors(false,0xffa9b1ae,0xfffcfdfb);
        check((api >= 30 ? w.appearance == 24 : (w.decor.flags & 0x2710) == 0x2710)
                && w.nav == 0 && w.status == 0,tag + "浅色主题仅调整图标，保留布局位");
        a.applyChromeColors(true,0xff0f1a17,0xff121816);
        check((api >= 30 ? w.appearance == 0 : w.decor.flags == 0x700)
                && w.nav == 0 && w.status == 0,tag + "深色主题系统栏依然透明");
        Insets bars = new Insets(0,90,0,63), cutout = new Insets(0,136,0,0);
        WindowInsets start = new WindowInsets(bars,cutout,0);
        WindowInsets out = host.listener.onApplyWindowInsets(host,start);
        check((api >= 30 ? out == WindowInsets.CONSUMED :
                out.consumedBars && out.consumedStable && (api < 28 || out.consumedCutout))
                && host.bottom == 0,tag + "系统栏不缩小内容视口，阻止内部二次扣减");
        String expected = api < 28 ? "[0,90,0,63]" : "[0,136,0,63]";
        check(a.new Bridge().windowInsets().equals(expected) && a.web.calls == 0,
                tag + "页面启动前读到实际边距，刘海和状态栏取最大值");
        Field boot = CodexShellXX.class.getDeclaredField("pageBooted");
        boot.setAccessible(true);
        boot.set(a,true);
        Field ready = CodexShellXX.class.getDeclaredField("webReadyMs");
        ready.setAccessible(true);
        ready.setLong(a,-1);
        WindowInsets ime = new WindowInsets(bars,cutout,913);
        host.listener.onApplyWindowInsets(host,ime);
        check(host.bottom == 913 && a.web.calls == 1 &&
                a.web.script.endsWith(expected.replace("63]","0]") + ")"),
                tag + "首次绘制前已同步键盘，无重复底边");
        host.listener.onApplyWindowInsets(host,new WindowInsets(bars,cutout,913));
        check(host.layouts == 1 && a.web.calls == 1,tag + "重复派发不触发重复布局");
        ready.setLong(a,20);
        host.listener.onApplyWindowInsets(host,new WindowInsets(
                new Insets(0,64,144,0),new Insets(136,0,0,0),0));
        String rotated = api < 28 ? "[0,64,144,0]" : "[136,64,144,0]";
        check(host.bottom == 0 && a.getWindowEdges().equals(rotated) && a.web.script.endsWith(rotated+")"),
                tag + "旋转后移除键盘，横屏摄像孔与侧边三键分别生效");
        if (api >= 33) {
            Back back = new Back();
            a.dispatcher = back;
            Runnable remove = CodexShellXX.Api33.listen(a);
            back.handler.onBackInvoked();
            check(a.web.script.equals("window.onSystemBack()") && a.exits == 0,
                    tag + "系统返回分发给当前文档");
            a.web.callback.onReceiveValue("true");
            remove.run();
            check(a.exits == 0 && back.handler == null,tag + "已处理的返回不退出，回调可注销");
        }
    }
    public static void main(String[] args) throws Exception {
        for (int api : new int[]{26,28,29,30,33,35}) test(api);
    }
}
