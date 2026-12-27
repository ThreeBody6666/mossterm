package com.codexmobile.terminalapp;

/** 系统栏主题解析的独立 JVM 测试：java -cp <classes>:<android.jar> com.codexmobile.terminalapp.ThemeTest */
public final class ThemeTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    public static void main(String[] args) {
        check("[0,136,0,63]".equals(CodexShellXX.edgePixels(0,136,0,63,0)),
                "原样传递状态栏与手势条的物理像素");
        check("[114,67,128,0]".equals(CodexShellXX.edgePixels(114,67,128,63,912)),
                "横屏两侧缺口保留，键盘上不再叠加导航条");
        check("[0,67,0,21]".equals(CodexShellXX.edgePixels(0,67,0,63,42)),
                "键盘过渡只保留仍露出的底栏");
        check("[0,0,0,0]".equals(CodexShellXX.edgePixels(-9,-3,-28,-3,-99)),
                "异常负值不抬高或遮住控件");
        check(CodexShellXX.legacyKeyboardHeight(144,144,3)==0 &&
                CodexShellXX.legacyKeyboardHeight(144,0,3)==0 &&
                CodexShellXX.legacyKeyboardHeight(920,144,3)==920,
                "旧系统区分三键导航与输入法，避免重复上移");
        check(CodexShellXX.useSoftwareWebView(new String[]{"x86_64", "arm64-v8a"}, "ranchu", "other"),
                "x86_64 模拟器即使兼容 ARM 翻译也使用软件绘制");
        check(CodexShellXX.useSoftwareWebView(new String[]{"x86"}, "goldfish", null)
                && CodexShellXX.useSoftwareWebView(new String[]{"x86_64"}, null, "sdk_gphone64_x86_64"),
                "兼容旧版模拟器和 Android SDK 虚拟设备型号");
        check(!CodexShellXX.useSoftwareWebView(new String[]{"arm64-v8a", "x86_64"}, "ranchu", "sdk_gphone64_arm64"),
                "ARM64 保留系统默认绘制方式");
        check(!CodexShellXX.useSoftwareWebView(new String[]{"x86_64"}, "intel", "Tablet"),
                "x86 真机保留系统默认绘制方式");
        check(!CodexShellXX.useSoftwareWebView(null, "ranchu", null)
                && !CodexShellXX.useSoftwareWebView(new String[]{}, "goldfish", null)
                && !CodexShellXX.useSoftwareWebView(new String[]{null}, null, null),
                "未获取架构时保留默认绘制方式");
        CodexShellXX.LaunchGate gate = new CodexShellXX.LaunchGate();
        gate.focused = gate.resumed = true;
        check(!gate.schedule(), "首帧未绘制前不加载 WebView");
        gate.frame = true;
        check(gate.schedule() && !gate.schedule(), "有焦点的首帧只安排一次任务");
        gate.focused = false;
        check(!gate.claim(true) && !gate.schedule(), "权限弹窗夺取焦点后不创建 WebView");
        gate.focused = true;
        check(gate.schedule() && !gate.claim(false) && gate.waiting(), "延时回调丢失焦点后仍可恢复");
        gate.resumed = false;
        check(!gate.schedule(), "应用暂停期间不创建新 WebView");
        gate.resumed = true;
        check(gate.schedule() && gate.claim(true) && !gate.schedule(), "回到前台后挂载一次，重复焦点不触发重载");
        gate.resumed = false;
        check(!gate.loading() && !gate.waiting(), "切后台时暂停首屏加载超时与焦点恢复");
        gate.resumed = true;
        check(gate.loading() && !gate.schedule(), "回前台只恢复计时，不重复构建界面");
        gate.mounted = false;
        check(gate.schedule(), "用户显式重试可重新加载界面");
        gate.destroyed = true;
        check(!gate.claim(true) && !gate.schedule(), "已销毁的页面拒绝迟到任务");
        String armDir = "/data/app/test/lib/arm64/", intelDir = "/data/app/test/lib/x86_64";
        check(CodexShellXX.runtimeProblem("x86_64", intelDir, true, false, false, false).contains("x86_64"), "预检识别模拟器缺组件，避免无效解压");
        check(CodexShellXX.runtimeProblem("arm64-v8a", armDir, true, true, false, true).contains("加载器"), "区分 ARM64 加载器缺失");
        check(CodexShellXX.runtimeProblem("arm64-v8a", armDir, true, true, true, false).contains("依赖库"), "检查 PRoot 的本地依赖");
        check(CodexShellXX.runtimeProblem("arm64-v8a", armDir, false, true, true, true).contains("启动器"), "识别启动器不可用");
        check(CodexShellXX.runtimeProblem("x86_64", intelDir, true, true, true, true).isEmpty()
                && !CodexShellXX.runtimeWarning("x86_64", true, 100000L).isEmpty(), "未知兼容性仅提示风险，不凭设备架构单独拦截");
        check("arm64-v8a".equals(CodexShellXX.installedLibraryAbi(armDir))
                && "x86_64".equals(CodexShellXX.installedLibraryAbi(intelDir))
                && CodexShellXX.installedLibraryAbi("/data/app/test/lib/other").isEmpty(), "仅提取已知架构，不回传原生库路径");
        check(CodexShellXX.runtimeProblem("arm64-v8a", armDir, true, true, true, true).isEmpty(),
                "ARM64 本机组件齐全可正常启动");
        String translated = CodexShellXX.runtimeProblem("x86_64", armDir, true, true, true, true);
        check(translated.contains("ARM64") && translated.contains("x86_64") && translated.contains("纯聊天"),
                "模拟器强装 ARM64 且文件齐全也能识别，提供纯聊天出口");
        check(CodexShellXX.runtimeProblem("arm64-v8a", null, true, false, false, false).contains("原生库目录")
                && CodexShellXX.runtimeProblem("", "", true, false, false, false).contains("纯聊天"),
                "原生库目录为空时不误报可用");
        check(CodexShellXX.runtimeWarning("arm64-v8a", true, 23L).isEmpty()
                && CodexShellXX.runtimeWarning("arm64-v8a", false, 2500000000L).isEmpty()
                && CodexShellXX.runtimeWarning("arm64-v8a", false, 1000000000L).contains("空间"), "仅在需要首次解压且空间不足时提醒");
        check("system".equals(CodexShellXX.normalizeChromeMode(null)), "空 mode 归为 system");
        check("system".equals(CodexShellXX.normalizeChromeMode("bogus")), "未知 mode 归为 system");
        check("light".equals(CodexShellXX.normalizeChromeMode("light")), "light 保留");
        check("dark".equals(CodexShellXX.normalizeChromeMode("dark")), "dark 保留");

        check(CodexShellXX.resolveChromeDark("system", true), "system+系统深色→深");
        check(!CodexShellXX.resolveChromeDark("system", false), "system+系统浅色→浅");
        check(CodexShellXX.resolveChromeDark("dark", false), "手动深色覆盖系统浅色");
        check(!CodexShellXX.resolveChromeDark("light", true), "手动浅色覆盖系统深色");

        check(CodexShellXX.parseChromeColor("#112233", 0) == 0xFF112233, "解析 #rrggbb");
        check(CodexShellXX.parseChromeColor("#abc", 0) == 0xFFAABBCC, "解析 #rgb");
        check(CodexShellXX.parseChromeColor("bad", 0xFF010203) == 0xFF010203, "非法颜色回退");
        check(CodexShellXX.parseChromeColor(null, 0xFF010203) == 0xFF010203, "空颜色回退");
        check("#112233".equals(CodexShellXX.formatChromeColor(0xFF112233)), "颜色格式化");

        check(CodexShellXX.isDarkColor(0xFF121816), "深色底需浅色图标");
        check(!CodexShellXX.isDarkColor(0xFFFCFDFB), "浅色底需深色图标");
        check(CodexShellXX.useLightBars(0xFFFCFDFB), "亮底用 LIGHT_STATUS_BAR（图标变黑）");
        check(!CodexShellXX.useLightBars(0xFF121816), "暗底不用 LIGHT_STATUS_BAR");

        int[] manualDark = CodexShellXX.resolveChromeStyle("dark", false);
        check(manualDark[0] == 1 && manualDark[1] == CodexShellXX.CHROME_DARK && manualDark[2] == CodexShellXX.CHROME_DARK,
                "手动深色冷启动只用 mode 默认色");
        int[] manualLight = CodexShellXX.resolveChromeStyle("light", true);
        check(manualLight[0] == 0 && manualLight[1] == CodexShellXX.CHROME_LIGHT && manualLight[2] == CodexShellXX.CHROME_LIGHT,
                "手动浅色冷启动只用 mode 默认色");
        int[] sysDark = CodexShellXX.resolveChromeStyle("system", true);
        check(sysDark[0] == 1 && sysDark[1] == CodexShellXX.CHROME_DARK && sysDark[2] == CodexShellXX.CHROME_DARK,
                "system 深色冷启动跟随系统且不沿用上次颜色");
        int[] sysLight = CodexShellXX.resolveChromeStyle("system", false);
        check(sysLight[0] == 0 && sysLight[1] == CodexShellXX.CHROME_LIGHT && sysLight[2] == CodexShellXX.CHROME_LIGHT,
                "system 浅色冷启动跟随系统且不沿用上次颜色");
    }
}
