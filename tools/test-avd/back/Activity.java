package android.app;

public class Activity extends android.content.Context {
    public int exits;
    public final android.view.Window window = new android.view.Window();
    public android.view.Window getWindow() { return window; }
    public android.window.OnBackInvokedDispatcher dispatcher;
    public android.window.OnBackInvokedDispatcher getOnBackInvokedDispatcher() { return dispatcher; }
    public android.content.res.Resources getResources() { return new android.content.res.Resources(); }
    public void onBackPressed() { exits++; }
    public boolean isFinishing() { return false; }
    public void onPause() {}
    public void onResume() {}
}
