package android.util;

// 仅供桌面 JVM 运行回归测试。此类绝不能打入 APK。
public final class Log {
    public static int d(String tag, String message) { return 0; }
    public static int i(String tag, String message) { return 0; }
    public static int w(String tag, String message) { return 0; }
    public static int e(String tag, String message) { return 0; }
    public static int e(String tag, String message, Throwable t) { return 0; }
}
