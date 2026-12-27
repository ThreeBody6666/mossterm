package android.view;
import android.graphics.Insets;

// JVM-only inputs to the app's compiled listener. Model overlapping edges,
// not the Android renderer, input method or system window manager.
public class WindowInsets {
    public static final WindowInsets CONSUMED = new WindowInsets(null, null, 0);
    public static final class Type {
        public static int systemBars() { return 1; }
        public static int displayCutout() { return 2; }
        public static int ime() { return 4; }
    }
    private final Insets bars, cutout;
    private final int ime;
    public boolean consumedCutout, consumedBars, consumedStable;
    public WindowInsets(Insets bars, Insets cutout, int ime) {
        this.bars = bars; this.cutout = cutout; this.ime = ime;
    }
    public Insets getInsets(int types) {
        if (types == Type.ime()) return new Insets(0,0,0,ime);
        if (types != (Type.systemBars() | Type.displayCutout())) throw new AssertionError(types);
        return new Insets(Math.max(bars.left,cutout.left),Math.max(bars.top,cutout.top),
                Math.max(bars.right,cutout.right),Math.max(bars.bottom,cutout.bottom));
    }
    public int getSystemWindowInsetLeft() { return bars.left; }
    public int getSystemWindowInsetTop() { return bars.top; }
    public int getSystemWindowInsetRight() { return bars.right; }
    public int getSystemWindowInsetBottom() { return Math.max(bars.bottom,ime); }
    public int getStableInsetBottom() { return bars.bottom; }
    public DisplayCutout getDisplayCutout() { return new DisplayCutout(cutout); }
    public WindowInsets consumeDisplayCutout() { consumedCutout = true; return this; }
    public WindowInsets consumeSystemWindowInsets() { consumedBars = true; return this; }
    public WindowInsets consumeStableInsets() { consumedStable = true; return this; }
}
