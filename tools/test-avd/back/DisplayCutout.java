package android.view;
import android.graphics.Insets;
public class DisplayCutout {
    private final Insets edges;
    public DisplayCutout(Insets edges) { this.edges = edges; }
    public int getSafeInsetLeft() { return edges.left; }
    public int getSafeInsetTop() { return edges.top; }
    public int getSafeInsetRight() { return edges.right; }
    public int getSafeInsetBottom() { return edges.bottom; }
}
