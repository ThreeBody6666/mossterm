package android.os;

public class Handler {
    public Handler(Looper looper) {}
    public void removeCallbacks(Runnable runnable) {}
    public boolean postDelayed(Runnable runnable, long delay) { return true; }
}
