package android.util;

/** 仅 JVM 测试用：android.jar 的 Base64 是 Stub!，用 java.util.Base64 顶上。 */
public class Base64 {
    public static final int NO_WRAP = 2;
    public static byte[] decode(String input,int flags) {
        return java.util.Base64.getDecoder().decode(input);
    }
    public static String encodeToString(byte[] input, int flags) {
        return java.util.Base64.getEncoder().encodeToString(input);
    }
}
