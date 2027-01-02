package com.codexmobile.terminalapp;

import android.content.ComponentName;
import android.content.Context;
import android.content.ServiceConnection;
import android.os.Binder;
import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import rikka.shizuku.Shizuku;

/** A non-daemon Shizuku UserService. The app owns the only control binder. */
public final class DisplayService extends Binder {
    private static final String SERVICE = DisplayService.class.getName();
    private MossVirtualScreenCore.CoreServer core;
    private final Context context;

    public DisplayService(Context context) {
        this.context = context;
        attachInterface(null, SERVICE);
    }

    @Override protected synchronized boolean onTransact(int code, Parcel data, Parcel reply, int flags)
            throws RemoteException {
        if (code == 16777115) {
            if (core != null) core.close();
            System.exit(0);
            return true;
        }
        if (code != FIRST_CALL_TRANSACTION) return super.onTransact(code,data,reply,flags);
        data.enforceInterface(SERVICE);
        if (getCallingUid() != context.getApplicationInfo().uid) throw new SecurityException("UID mismatch");
        String method=data.readString(), path=data.readString(), body=data.readString();
        long identity=clearCallingIdentity();
        try {
            if ("/create".equals(path)) {
                if (core != null) core.close();
                Context shell=context.createPackageContext("com.android.shell", 0);
                core=new MossVirtualScreenCore.CoreServer(shell, -1, -1);
                final MossVirtualScreenCore.CoreServer target=core;
                final long createdAt=System.currentTimeMillis();
                final long hardCap=VirtualScreenController.SESSION_TTL_MS * 3L;
                final android.os.Handler watchdog=new android.os.Handler(android.os.Looper.getMainLooper());
                final Runnable check=new Runnable() {
                    @Override public void run() {
                        if (!target.running) return;
                        long now=System.currentTimeMillis();
                        if (now - target.lastRequestAt > MossVirtualScreenCore.IDLE_MS || now - createdAt > hardCap) {
                            target.close();
                        } else {
                            watchdog.postDelayed(this, 30_000L);
                        }
                    }
                };
                watchdog.postDelayed(check, 30_000L);
            }
            if (core == null || !core.running) throw new IllegalStateException("虚拟屏已结束");
            String result=core.handle(method,path,core.token,body);
            if (core.closeAfter) core.close();
            reply.writeNoException();
            reply.writeByteArray(result.getBytes(StandardCharsets.UTF_8));
            return true;
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage());
        } finally { restoreCallingIdentity(identity); }
    }

    static boolean alive() {
        try { return Shizuku.pingBinder(); } catch (Throwable ignored) { return false; }
    }
    static boolean granted() {
        try { return alive() && Shizuku.checkSelfPermission()==0; } catch (Throwable ignored) { return false; }
    }

    public static final class Adapter extends DisplayLink {
        private Result callback;
        private final Shizuku.OnRequestPermissionResultListener listener=(code,result)->{
            if (code!=4109) return;
            Result target;
            synchronized (this) {
                target=callback;
                if (target!=null) detach(target);
            }
            if (target!=null) target.permission(result==0);
        };
        boolean running() { return alive(); }
        boolean authorized() { return granted(); }
        synchronized void request(Result result) {
            if (callback!=null) detach(callback);
            callback=result;
            Shizuku.addRequestPermissionResultListener(listener);
            Shizuku.requestPermission(4109);
        }
        synchronized void detach(Result result) {
            if (callback!=result) return;
            callback=null;
            Shizuku.removeRequestPermissionResultListener(listener);
        }
        DisplayLink.Client newClient(Context ctx) throws Exception { return new DisplayService.Client(ctx); }
    }

    static final class Client implements ServiceConnection, DisplayLink.Client {
        final CountDownLatch ready=new CountDownLatch(1);
        final Shizuku.UserServiceArgs args;
        volatile IBinder remote;

        Client(Context ctx) throws Exception {
            int version=ctx.getPackageManager().getPackageInfo(ctx.getPackageName(),0).versionCode;
            args=new Shizuku.UserServiceArgs(new ComponentName(ctx,DisplayService.class))
                    .daemon(false).processNameSuffix("moss_display").version(version);
        }
        public void onServiceConnected(ComponentName name, IBinder binder) { remote=binder; ready.countDown(); }
        public void onServiceDisconnected(ComponentName name) { remote=null; ready.countDown(); }
        public void connect() throws Exception {
            if (!granted()) throw new IllegalStateException("请先授权 Shizuku");
            Shizuku.bindUserService(args,this);
            if (!ready.await(9,TimeUnit.SECONDS) || remote==null) throw new IllegalStateException("Shizuku 服务未连接，请检查版本和授权");
        }
        public JSONObject call(String method,String path,String body) throws Exception {
            IBinder service=remote;
            if (service==null || !granted()) throw new IllegalStateException("Shizuku 已断开");
            Parcel data=Parcel.obtain(), reply=Parcel.obtain();
            try {
                data.writeInterfaceToken(SERVICE);
                data.writeString(method); data.writeString(path); data.writeString(body);
                if (!service.transact(FIRST_CALL_TRANSACTION,data,reply,0)) throw new RemoteException();
                reply.readException();
                return new JSONObject(new String(reply.createByteArray(),StandardCharsets.UTF_8));
            } finally { data.recycle(); reply.recycle(); }
        }
        public void close() {
            try { Shizuku.unbindUserService(args,this,true); } catch (Throwable ignored) {}
            remote=null;
        }
    }
}
