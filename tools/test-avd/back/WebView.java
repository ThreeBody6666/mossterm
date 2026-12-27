package android.webkit;

/** Records Activity dispatches without claiming to emulate Android input. */
public class WebView extends android.view.View {
    public String script;
    public int calls;
    public ValueCallback<String> callback;
    public boolean fail;

    public void evaluateJavascript(String script, ValueCallback<String> callback) {
        if (fail) throw new IllegalStateException("simulated renderer failure");
        this.script = script;
        this.callback = callback;
        calls++;
    }
}
