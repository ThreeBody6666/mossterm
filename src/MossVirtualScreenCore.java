package com.codexmobile.terminalapp;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Looper;
import android.util.Base64;
import android.view.Display;
import android.view.Surface;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;

/**
 * MIT-licensed privileged app_process core for MossTerm's virtual screen.
 *
 * Runs as com.android.shell via `app_process` (started by PrivilegeBroker through
 * root / shizuku / adb), creates a secondary DisplayManager virtual display and
 * serves a loopback HTTP API.  The server only listens on 127.0.0.1 and every
 * request must carry X-Moss-Token.
 */
public final class MossVirtualScreenCore {
    static final String READY_PREFIX = "MOSSTERM_VSCREEN_READY";
    static final int IDLE_MS = 60_000;
    static final String SECURE_BLOCKED = "当前界面受 FLAG_SECURE 保护，已拒绝绕过";

    public static final class Handshake {
        public final int port;
        public final String token;
        public final int pid;
        Handshake(int port, String token, int pid) { this.port = port; this.token = token; this.pid = pid; }
    }

    public static Handshake parseHandshake(String line) {
        if (line == null) return null;
        String[] p = line.trim().split("\\s+");
        if (p.length != 4 || !READY_PREFIX.equals(p[0])) return null;
        try {
            int port = Integer.parseInt(p[1]);
            int pid = Integer.parseInt(p[3]);
            if (port < 1 || port > 65535 || pid <= 0 || p[2].isEmpty()) return null;
            if (!p[2].matches("[A-Za-z0-9_-]{16,128}")) return null;
            return new Handshake(port, p[2], pid);
        } catch (Exception ignored) { return null; }
    }

    private static boolean validPackage(String pkg) {
        return pkg != null && pkg.matches("[A-Za-z0-9_]{1,63}(\\.[A-Za-z0-9_]{1,63})+");
    }

    private static String option(String[] args, String name) {
        for (int i = 0; i + 1 < args.length; i++) if (name.equals(args[i])) return args[i + 1];
        return "";
    }

    private static String randomHex(int bytes) {
        byte[] b = new byte[bytes];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder(bytes * 2);
        for (byte v : b) s.append(String.format("%02x", v & 0xff));
        return s.toString();
    }

    public static void main(String[] args) {
        try {
            if (args == null || args.length == 0) { usage(); System.exit(2); }
            boolean launch = false, server = false;
            for (String a : args) if ("--launch".equals(a)) launch = true; else if ("--server".equals(a)) server = true;
            String pkg = option(args, "--package");
            if (launch) { launchMain(pkg); return; }
            if (server) { serverMain(pkg, option(args, "--port")); return; }
            usage(); System.exit(2);
        } catch (Throwable t) {
            System.err.println("MossVirtualScreenCore: " + t);
            System.exit(1);
        }
    }

    private static void usage() {
        System.err.println("usage: MossVirtualScreenCore --launch --port 0 --package <pkg> | --server --port 0 --package <pkg>");
    }

    /**
     * --launch: spawn the app_process daemon and forward its single handshake line
     * to the caller's stdout.  Never prints the token in argv (it comes from child stdout).
     */
    private static void launchMain(String pkg) throws Exception {
        if (!validPackage(pkg)) throw new IllegalArgumentException("invalid package");
        String cp = System.getProperty("java.class.path", "");
        if (cp.isEmpty() || !cp.endsWith(".apk") || !new java.io.File(cp).isFile())
            throw new IllegalStateException("java.class.path is not an installed apk");
        List<String> argv = new ArrayList<>();
        argv.add("/system/bin/setsid");
        argv.add("/system/bin/app_process");
        argv.add("-Djava.class.path=" + cp);
        argv.add("/system/bin");
        argv.add("com.codexmobile.terminalapp.MossVirtualScreenCore");
        argv.add("--server");
        argv.add("--port"); argv.add("0");
        argv.add("--package"); argv.add(pkg);
        ProcessBuilder pb = new ProcessBuilder(argv);
        pb.redirectError(ProcessBuilder.Redirect.INHERIT);
        Process p = pb.start();
        BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
        String line = r.readLine();
        if (line == null || parseHandshake(line) == null) throw new IllegalStateException("core did not report ready");
        System.out.println(line);
        System.out.flush();
        System.exit(0);
    }

    private static void serverMain(String pkg, String portText) throws Exception {
        if (!validPackage(pkg)) throw new IllegalArgumentException("invalid package");
        Looper.prepareMainLooper();
        Context context = null;
        try {
            Class<?> at = Class.forName("android.app.ActivityThread");
            Object thread = at.getMethod("systemMain").invoke(null);
            Object system = at.getMethod("getSystemContext").invoke(thread);
            try {
                context = (Context) system.getClass().getMethod("createPackageContext", String.class, int.class)
                        .invoke(system, "com.android.shell", 0);
            } catch (Throwable denied) { context = (Context) system; }
        } catch (Throwable ignored) { }
        int port = 0;
        try { port = Integer.parseInt(portText); } catch (Exception ignored) {}
        CoreServer server = new CoreServer(context, port, -1);
        server.start();
        System.out.println(READY_PREFIX + " " + server.port + " " + server.token + " " + android.os.Process.myPid());
        System.out.flush();
        while (server.running) Thread.sleep(500);
    }

    /** Test entry: real loopback HTTP server without any Android DisplayManager dependency. */
    public static CoreServer bindForTest(int fakeDisplayId) throws Exception {
        CoreServer s = new CoreServer(null, 0, fakeDisplayId);
        s.start();
        return s;
    }

    /**
     * Small loopback HTTP/1.1 server.  One request per connection; all requests must match
     * X-Moss-Token.  The real server uses Android fields; bindForTest only exercises the HTTP face.
     */
    public static final class CoreServer implements java.io.Closeable {
        public final int port;
        public final String token = randomHex(32);
        final ServerSocket socket;
        final Context context;
        final boolean fake;
        volatile boolean running = true;
        volatile boolean active;
        volatile int displayId = -1, width, height, dpi;
        volatile boolean trusted;
        volatile String orientation = "portrait", inputBackend = "input_cmd";
        volatile long frameSeq;
        volatile long lastRequestAt = System.currentTimeMillis();
        volatile boolean closeAfter;
        Thread thread;
        DisplayManager displayManager;
        VirtualDisplay virtualDisplay;
        ImageReader imageReader;
        volatile Bitmap lastFrame;
        volatile boolean frameRunning;

        CoreServer(Context context, int bindPort, int fakeDisplayId) throws Exception {
            this.context = context;
            this.fake = fakeDisplayId >= 0;
            this.socket = bindPort < 0 ? null : new ServerSocket(bindPort, 50, InetAddress.getByName("127.0.0.1"));
            this.port = socket == null ? -1 : socket.getLocalPort();
            if (fake) {
                active = true; displayId = fakeDisplayId;
                width = 720; height = 1280; dpi = 320;
            }
        }

        void start() {
            thread = new Thread(this::serve, "MossVirtualScreenCore-http");
            thread.setDaemon(true);
            thread.start();
        }

        void serve() {
            try { socket.setSoTimeout(1000); } catch (Exception ignored) {}
            while (running) {
                try (Socket s = socket.accept()) { handleSocket(s); }
                catch (SocketTimeoutException idle) {
                    if (System.currentTimeMillis() - lastRequestAt > IDLE_MS) break;
                } catch (Exception e) { if (!running) break; }
            }
            closeInternal();
        }

        private void handleSocket(Socket s) throws Exception {
            s.setSoTimeout(5000);
            InputStream in = s.getInputStream();
            ByteArrayOutputStream head = new ByteArrayOutputStream();
            int state = 0, b;
            while (state < 4 && (b = in.read()) >= 0) {
                head.write(b);
                if ((state == 0 || state == 2) && b == '\r') state++; else if ((state == 1 || state == 3) && b == '\n') state++; else state = b == '\r' ? 1 : 0;
            }
            String hs = new String(head.toByteArray(), StandardCharsets.UTF_8);
            String[] lines = hs.split("\r\n");
            if (lines.length == 0 || lines[0].split(" ").length < 2) return;
            String[] first = lines[0].split(" ");
            String method = first[0], path = first[1];
            int contentLength = 0;
            String tokenHeader = "";
            for (String l : lines) {
                int i = l.indexOf(':');
                if (i < 0) continue;
                String k = l.substring(0, i).trim().toLowerCase();
                String v = l.substring(i + 1).trim();
                if (k.equals("content-length")) try { contentLength = Integer.parseInt(v); } catch (Exception ignored) {}
                if (k.equals("x-moss-token")) tokenHeader = v;
            }
            byte[] body = new byte[Math.max(0, Math.min(contentLength, 16 * 1024 * 1024))];
            int got = 0; while (got < body.length) { int n = in.read(body, got, body.length - got); if (n < 0) break; got += n; }
            String json = handle(method, path, tokenHeader, new String(body, 0, got, StandardCharsets.UTF_8));
            byte[] out = json.getBytes(StandardCharsets.UTF_8);
            String status = json.startsWith("{\"ok\":false,\"error\":\"unauthorized\"") ? "401 Unauthorized" : "200 OK";
            OutputStream os = s.getOutputStream();
            os.write(("HTTP/1.1 " + status + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: "
                    + out.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            os.write(out); os.flush();
            if (closeAfter) closeInternal();
        }

        synchronized String handle(String method, String path, String tokenHeader, String body) {
            lastRequestAt = System.currentTimeMillis();
            if (tokenHeader == null || !token.equals(tokenHeader))
                return "{\"ok\":false,\"error\":\"unauthorized\"}";
            try {
                if (path.equals("/status") && "GET".equals(method)) return statusJson();
                if (path.startsWith("/frame") && "GET".equals(method)) return frame(path);
                if (path.equals("/create") && "POST".equals(method)) return create(body);
                if (path.equals("/resize") && "POST".equals(method)) return resize(body);
                if (path.equals("/input") && "POST".equals(method)) return input(body);
                if (path.equals("/launch") && "POST".equals(method)) return launch(body);
                if (path.equals("/close") && "POST".equals(method)) { closeAfter = true; active = false; return "{\"ok\":true}"; }
                return "{\"ok\":false,\"error\":\"not found\"}";
            } catch (Throwable t) { return "{\"ok\":false,\"error\":\"" + esc(String.valueOf(t.getMessage())) + "\"}"; }
        }

        private String statusJson() throws Exception {
            JSONObject o = new JSONObject();
            o.put("ok", true).put("active", active).put("displayId", displayId).put("width", width)
                    .put("height", height).put("dpi", dpi).put("trusted", trusted)
                    .put("orientation", orientation).put("inputBackend", inputBackend).put("frameSeq", frameSeq);
            return o.toString();
        }

        private String create(String body) throws Exception {
            JSONObject req = new JSONObject(body);
            int w = req.optInt("width", 0), h = req.optInt("height", 0), d = req.optInt("dpi", 0);
            if (w <= 0 || h <= 0 || w > 4096 || h > 4096 || d < 72 || d > 640) throw new IllegalArgumentException("bad size");
            orientation = req.optString("orientation", w > h ? "landscape" : "portrait");
            if (fake) { width = w; height = h; dpi = d; active = true; return statusJson(); }
            if (context == null) throw new IllegalStateException("no context");
            displayManager = (DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE);
            imageReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
            Surface surface = imageReader.getSurface();
            int flags = DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC | DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY;
            flags |= flag("VIRTUAL_DISPLAY_FLAG_SUPPORTS_TOUCH");
            flags |= flag("VIRTUAL_DISPLAY_FLAG_DESTROY_CONTENT_ON_REMOVAL");

            if (truthy(req.opt("tryTrusted")) && context.checkSelfPermission("android.permission.ADD_TRUSTED_DISPLAY")
                    == android.content.pm.PackageManager.PERMISSION_GRANTED) flags |= flag("VIRTUAL_DISPLAY_FLAG_TRUSTED");
            if ((flags & flag("VIRTUAL_DISPLAY_FLAG_TRUSTED")) != 0)
                flags |= flag("VIRTUAL_DISPLAY_FLAG_OWN_FOCUS") | flag("VIRTUAL_DISPLAY_FLAG_STEAL_TOP_FOCUS_DISABLED");
            virtualDisplay = displayManager.createVirtualDisplay("MossTerm-VScreen", w, h, d, surface, flags);
            displayId = virtualDisplay.getDisplay().getDisplayId();
            if (displayId <= 0 || displayId == Display.DEFAULT_DISPLAY) throw new IllegalStateException("bad displayId");
            width = w; height = h; dpi = d; active = true; trusted = (flags & flag("VIRTUAL_DISPLAY_FLAG_TRUSTED")) != 0;
            startFrames();
            return statusJson();
        }

        private String resize(String body) throws Exception {
            JSONObject req = new JSONObject(body);
            int w = req.optInt("width", 0), h = req.optInt("height", 0), d = req.optInt("dpi", dpi > 0 ? dpi : 320);
            if (!active || displayId <= 0) throw new IllegalStateException("虚拟屏未运行");
            if (w <= 0 || h <= 0 || w > 4096 || h > 4096 || d < 72 || d > 640) throw new IllegalArgumentException("bad size");
            orientation = req.optString("orientation", w > h ? "landscape" : "portrait");
            if (fake) {
                width = w; height = h; dpi = d; frameSeq = 0;
                return statusJson();
            }
            if (virtualDisplay == null) throw new IllegalStateException("no display");
            ImageReader nextReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
            ImageReader oldReader = imageReader;
            virtualDisplay.resize(w, h, d);
            virtualDisplay.setSurface(nextReader.getSurface());
            imageReader = nextReader;
            width = w; height = h; dpi = d;
            if (lastFrame != null) { lastFrame.recycle(); lastFrame = null; }
            frameSeq = 0;
            if (oldReader != null) try { oldReader.close(); } catch (Throwable ignored) {}
            return statusJson();
        }

        private static int flag(String name) {
            try { return Class.forName("android.hardware.display.DisplayManager").getField(name).getInt(null); }
            catch (Throwable ignored) { return 0; }
        }

        private static boolean truthy(Object value) {
            return value instanceof Boolean ? (Boolean) value : "true".equalsIgnoreCase(String.valueOf(value));
        }

        private void startFrames() {
            if (imageReader == null || frameRunning) return;
            frameRunning = true;
            Thread t = new Thread(() -> {
                while (frameRunning && running) {
                    try {
                        ImageReader reader = imageReader;
                        Image img = reader == null ? null : reader.acquireLatestImage();
                        if (img != null) {
                            try {
                                Image.Plane plane = img.getPlanes()[0];
                                Bitmap b = Bitmap.createBitmap(img.getWidth(), img.getHeight(), Bitmap.Config.ARGB_8888);
                                b.copyPixelsFromBuffer(VirtualScreenController.packedRgba(plane.getBuffer(),
                                        img.getWidth(), img.getHeight(), plane.getPixelStride(), plane.getRowStride()));
                                synchronized (this) {
                                    if (!frameRunning || !running || b.getWidth() != width || b.getHeight() != height ||
                                            (lastFrame != null && lastFrame.sameAs(b))) b.recycle();
                                    else {
                                        if (lastFrame != null) lastFrame.recycle();
                                        lastFrame = b;
                                        frameSeq++;
                                    }
                                }
                            } finally { img.close(); }
                        }
                        Thread.sleep(100);
                    } catch (Throwable ignored) { try { Thread.sleep(100); } catch (InterruptedException e) { break; } }
                }
            }, "vscreen-frames");
            t.setDaemon(true); t.start();
        }

        private String frame(String path) throws Exception {
            long since = -1;
            int q = path.indexOf('?');
            if (q >= 0) for (String p : path.substring(q + 1).split("&")) {
                String[] kv = p.split("=", 2);
                if (kv.length == 2 && "since".equals(kv[0])) try { since = Long.parseLong(kv[1]); } catch (Exception ignored) {}
            }
            JSONObject o = new JSONObject();
            // handle() holds the same lock as the frame publisher.
            final Bitmap f = lastFrame;
            final long sequence = frameSeq;
            if (f != null && since >= 0 && sequence == since) {
                return o.put("ok", true).put("unchanged", true).put("frameSeq", sequence).toString();
            }
            if (f == null) { o.put("ok", false).put("error", "no frame"); return o.toString(); }
            if (isBlack(f)) { o.put("ok", false).put("secureBlocked", true).put("error", SECURE_BLOCKED); return o.toString(); }
            int bw = f.getWidth(), bh = f.getHeight(), scale = Math.max(bw, bh) > 720 ? 720 : 0;
            Bitmap out = scale > 0 ? Bitmap.createScaledBitmap(f, Math.max(1, bw * 720 / Math.max(bw, bh)),
                    Math.max(1, bh * 720 / Math.max(bw, bh)), true) : f;
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            try {
                if (!out.compress(Bitmap.CompressFormat.JPEG, 65, bo)) throw new java.io.IOException("JPEG");
            } finally {
                if (out != f) out.recycle();
            }
            o.put("ok", true).put("frameSeq", sequence).put("unchanged", false).put("width", out.getWidth())
                    .put("height", out.getHeight()).put("mime", "image/jpeg")
                    .put("base64", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
            return o.toString();
        }

        private static boolean isBlack(Bitmap b) {
            for (int y = 0; y < b.getHeight(); y += Math.max(1, b.getHeight() / 16))
                for (int x = 0; x < b.getWidth(); x += Math.max(1, b.getWidth() / 16))
                    if ((b.getPixel(x, y) & 0x00ffffff) != 0) return false;
            return true;
        }

        private String input(String body) throws Exception {
            JSONObject req = new JSONObject(body);
            String type = req.optString("type", "").toLowerCase(java.util.Locale.ROOT);
            int x = req.optInt("x", 0), y = req.optInt("y", 0), x2 = req.optInt("x2", 0), y2 = req.optInt("y2", 0);
            String text = req.optString("text", "");
            String[] argv;
            if ("tap".equals(type)) argv = new String[]{"/system/bin/input", "-d", String.valueOf(displayId), "tap", String.valueOf(x), String.valueOf(y)};
            else if ("swipe".equals(type)) argv = new String[]{"/system/bin/input", "-d", String.valueOf(displayId), "swipe", String.valueOf(x), String.valueOf(y), String.valueOf(x2), String.valueOf(y2), "200"};
            else if ("text".equals(type)) argv = new String[]{"/system/bin/input", "-d", String.valueOf(displayId), "text", text};
            else if ("keyevent".equals(type)) argv = new String[]{"/system/bin/input", "-d", String.valueOf(displayId), "keyevent", text};
            else throw new IllegalArgumentException("bad input type");
            // The platform completes both halves of each gesture and targets this display explicitly.
            if (!active || displayId <= 0 || android.os.Build.VERSION.SDK_INT < 29)
                throw new IllegalStateException("当前系统不支持指定屏幕输入");
            inputBackend = "input_cmd";
            return runDisplayCommand(argv, "input_cmd");
        }

        static boolean isCommandOutputFailure(String line) {
            if (line == null || line.isEmpty()) return false;
            if (line.contains("Warning: Activity not started") &&
                    (line.contains("brought to the front") || line.contains("currently running top-most instance"))) {
                return false;
            }
            return line.contains("Error") || line.contains("Exception") || line.contains("Warning: Activity not started");
        }

        private String runDisplayCommand(String[] argv, String backend) throws Exception {
            Process process = new ProcessBuilder(argv).redirectErrorStream(true).start();
            final StringBuilder out = new StringBuilder();
            Thread drainer = new Thread(() -> {
                try (BufferedReader stream = new BufferedReader(
                        new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = stream.readLine()) != null) {
                        if (out.length() < 4096) out.append(line).append('\n');
                    }
                } catch (Throwable ignored) {}
            }, "vscreen-cmd-drain");
            drainer.setDaemon(true);
            drainer.start();
            try {
                if (!process.waitFor(5, java.util.concurrent.TimeUnit.SECONDS))
                    throw new IllegalStateException("系统操作超时");
                drainer.join(500);
                for (String line : out.toString().split("\n")) {
                    if (isCommandOutputFailure(line))
                        throw new IllegalStateException("系统拒绝操作，应用可能不支持独立屏");
                }
                if (process.exitValue()!=0) throw new IllegalStateException("系统未完成操作");
                return new JSONObject().put("ok",true).put("inputBackend",backend).toString();
            } finally { process.destroy(); }
        }

        private String launch(String body) throws Exception {
            String pkg = new JSONObject(body).optString("pkg", "");
            if (!active || displayId<=0 || !validPackage(pkg) || VirtualScreenController.isSensitivePackage(pkg))
                throw new IllegalArgumentException("应用不可用");
            return runDisplayCommand(new String[]{"/system/bin/am","start","--display",String.valueOf(displayId),
                    "--user","current","-f","0x10000000","-a","android.intent.action.MAIN",
                    "-c","android.intent.category.LAUNCHER","-p",pkg}, inputBackend);
        }

        private static String esc(String s) { return s == null ? "" : s.replace("\\", "\\\\").replace("\"", "\\\""); }

        private synchronized void closeInternal() {
            running = false; frameRunning = false; active = false;
            if (lastFrame != null) lastFrame.recycle();
            lastFrame = null;
            try { if (virtualDisplay != null) virtualDisplay.release(); } catch (Throwable ignored) {}
            try { if (imageReader != null) imageReader.close(); } catch (Throwable ignored) {}
            virtualDisplay = null; imageReader = null; displayId = -1;
            try { if (socket!=null) socket.close(); } catch (Throwable ignored) {}
        }

        @Override public void close() { closeInternal(); }
    }
}
