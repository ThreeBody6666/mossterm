package android.view;
public class View {
    public interface OnApplyWindowInsetsListener {
        WindowInsets onApplyWindowInsets(View view, WindowInsets insets);
    }
    public OnApplyWindowInsetsListener listener;
    public void setOnApplyWindowInsetsListener(OnApplyWindowInsetsListener fn) { listener = fn; }
    public int flags, bottom, background, layouts;
    public int getSystemUiVisibility() { return flags; }
    public void setSystemUiVisibility(int value) { flags = value; }
    public void setBackgroundColor(int color) { background = color; }
    public int getPaddingBottom() { return bottom; }
    public void setPadding(int l, int t, int r, int b) {
        if (l != 0 || t != 0 || r != 0) throw new AssertionError("WebView has a reserved margin");
        bottom = b;
        layouts++;
    }
}
