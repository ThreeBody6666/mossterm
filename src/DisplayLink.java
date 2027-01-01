package com.codexmobile.terminalapp;

import android.content.Context;
import org.json.JSONObject;

/** Optional SDK boundary. The bare Android build can still use local, ADB and root displays. */
abstract class DisplayLink {
    interface Client {
        void connect() throws Exception;
        JSONObject call(String method,String path,String body) throws Exception;
        void close();
    }
    interface Result { void permission(boolean granted); }
    abstract boolean running();
    abstract boolean authorized();
    abstract void request(Result callback);
    abstract void detach(Result callback);
    abstract Client newClient(Context context) throws Exception;

    static final DisplayLink instance = load();
    private static DisplayLink load() {
        try {
            return (DisplayLink)Class.forName("com.codexmobile.terminalapp.DisplayService$Adapter")
                    .getDeclaredConstructor().newInstance();
        } catch (ReflectiveOperationException | LinkageError absent) {
            return new DisplayLink() {
                boolean running() { return false; }
                boolean authorized() { return false; }
                void request(Result callback) { callback.permission(false); }
                void detach(Result callback) {}
                Client newClient(Context context) { throw new IllegalStateException("未安装 Shizuku 组件"); }
            };
        }
    }
}
