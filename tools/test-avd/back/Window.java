package android.view;

import java.lang.reflect.Proxy;
public class Window {
    public int flags = 0x0c000000, status = -1, nav = -1, divider = -1, appearance = -1;
    public boolean fit = true, statusContrast = true, navContrast = true;
    public final View decor = new View();
    public WindowManager.LayoutParams params = new WindowManager.LayoutParams();
    public void clearFlags(int bits) { flags &= ~bits; }
    public void addFlags(int bits) { flags |= bits; }
    public void setDecorFitsSystemWindows(boolean value) { fit = value; }
    public View getDecorView() { return decor; }
    public WindowManager.LayoutParams getAttributes() { return params; }
    public void setAttributes(WindowManager.LayoutParams value) { params = value; }
    public void setStatusBarColor(int value) { status = value; }
    public void setNavigationBarColor(int value) { nav = value; }
    public void setNavigationBarDividerColor(int value) { divider = value; }
    public void setStatusBarContrastEnforced(boolean value) { statusContrast = value; }
    public void setNavigationBarContrastEnforced(boolean value) { navContrast = value; }
    public WindowInsetsController getInsetsController() {
        return (WindowInsetsController) Proxy.newProxyInstance(getClass().getClassLoader(),
                new Class<?>[]{WindowInsetsController.class}, (p,method,args) -> {
                    if (!"setSystemBarsAppearance".equals(method.getName())) throw new AssertionError(method);
                    appearance = (int) args[0];
                    return null;
                });
    }
}
