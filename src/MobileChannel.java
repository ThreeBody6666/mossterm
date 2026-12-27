package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A custom channel is immutable. A conversation never changes endpoints on resume. Only public
 * descriptors are stored, secret values live in this process and never in project files or argv.
 * The local ACP adapter currently supplies an engine model of its own. For a custom channel the
 * selected model is applied at the final HTTPS request, independently of the built-in catalog.
 */
class MobileChannel {
    private static final int MAX_BODY = 16 * 1024 * 1024;
    private static final int MAX_INDEX = 1024 * 1024;
    private final String apiKey;
    final String id, name, base, model, protocol;
    volatile String error = "";
    private final String nonce = UUID.randomUUID().toString() + UUID.randomUUID().toString();
    private final Map<Socket,Boolean> clients = new ConcurrentHashMap<>();
    private final Map<HttpURLConnection,Boolean> requests = new ConcurrentHashMap<>();
    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private volatile ServerSocket listener;
    private volatile boolean closed;
    private volatile CodexShellXX.AcpSession owner;

    static String validateURL(String value) {
        String s = value == null ? "" : value.trim();
        while (s.endsWith("/")) s = s.substring(0, s.length()-1);
        if (!s.startsWith("https://") || s.length()>280 || !s.matches("https://[a-zA-Z0-9.:-]+(/[a-zA-Z0-9._~-]+)*"))
            throw new IllegalArgumentException("请填写 HTTPS 服务根地址，不能包含参数或账号");
        URI uri;
        try { uri=URI.create(s); } catch (Exception e) { throw new IllegalArgumentException("地址格式不正确"); }
        if (uri.getHost()==null || uri.getPort()==0 || uri.getPort()>65535 || uri.getRawAuthority().endsWith(":") ||
                uri.getUserInfo()!=null || !uri.normalize().equals(uri) || s.endsWith("/responses") || s.endsWith("/models") || s.endsWith("/chat/completions"))
            throw new IllegalArgumentException("请填写 Base URL，不含具体接口路径");
        return s;
    }

    static boolean validModel(String id) {
        return id != null && id.matches("[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,139}");
    }

    MobileChannel(String id, String name, String base, String model, String apiKey) {
        this(id,name,base,model,apiKey,"responses");
    }
    MobileChannel(String id, String name, String base, String model, String apiKey,String protocol) {
        this(id, name, base, model, apiKey, protocol, false);
    }

    // A draft may query the catalog before a model is selected. It cannot start a session.
    static MobileChannel draft(String base, String model, String protocol) {
        return new MobileChannel("", "", base, model, null, protocol, true);
    }

    MobileChannel withKey(String key) {
        return new MobileChannel(id, name, base, model, key, protocol, id.isEmpty());
    }

    MobileChannel withModel(String selected) {
        if (selected == null || selected.isEmpty() || model.equals(selected)) return this;
        return new MobileChannel(id, name, base, selected, apiKey, protocol);
    }

    private MobileChannel(String id, String name, String base, String model, String apiKey, String protocol, boolean draft) {
        if(!"chat".equals(protocol) && !"responses".equals(protocol))throw new IllegalArgumentException("渠道协议无效");
        this.protocol=protocol;
        if (!draft && (id == null || !id.matches("[a-zA-Z0-9_-]{1,64}"))) throw new IllegalArgumentException("渠道编号无效");
        this.id=id; this.base=validateURL(base);
        String label=name==null?"":name.trim();
        if (label.length()>64 || label.matches("(?s).*[\\p{Cntrl}\\p{Cf}].*")) throw new IllegalArgumentException("渠道名称无效");
        this.name=label.isEmpty()?URI.create(this.base).getHost():label;
        if (!(draft && "".equals(model)) && !validModel(model)) throw new IllegalArgumentException("请填写有效的模型 ID");
        this.model=model;
        if (apiKey!=null && !apiKey.matches("[!-~]{1,4096}")) throw new IllegalArgumentException("Key 不可为空或包含空白符");
        this.apiKey=apiKey;
    }

    JSONObject descriptor() throws Exception {
        return new JSONObject().put("id",id).put("name",name).put("base",base).put("model",model).put("protocol",protocol);
    }

    // A fresh one-session random token is the only credential supplied to the guest.
    synchronized String start(CodexShellXX.AcpSession current, Map<String,String> env) throws IOException {
        if (closed || listener!=null || apiKey==null || id.isEmpty()) throw new IOException("自定义渠道未解锁");
        owner=current;
        final ServerSocket server = new ServerSocket(0, 3, InetAddress.getByName("127.0.0.1"));
        listener=server;
        // Some Android/Linux hosts do not wake a blocking accept immediately on close.
        server.setSoTimeout(600);
        final String addr="http://127.0.0.1:"+server.getLocalPort()+"/v1";
        env.put("CM_SESSION_KEY",nonce);
        io.execute(()->{
            while (!closed) {
                try {
                    Socket sock=server.accept();
                    if (closed || clients.size()>=2) {sock.close(); continue;}
                    clients.put(sock,Boolean.TRUE);
                    if (closed) {sock.close();clients.remove(sock);break;}
                    final int turn=current.activePromptId;
                    io.execute(()->serve(sock,turn));
                } catch (java.net.SocketTimeoutException checkClosed) { continue; }
                catch (Exception ex) { if (!closed) report(current.activePromptId,"渠道连接已关闭，请重新连接"); break; }
            }
        });
        String config="model_providers.codex_mobile={name=\"Codex Mobile\",base_url=\""+addr+
                "\",wire_api=\"responses\",env_key=\"CM_SESSION_KEY\",requires_openai_auth=false,request_max_retries=0,stream_max_retries=0}";
        // All parameters here are constants or a numeric, locally allocated port. No user input.
        return " --codex-args=-c '--codex-args=model_provider=\"codex_mobile\"' --codex-args=-c '--codex-args="+config+"'";
    }

    static String line(InputStream in) throws IOException {
        StringBuilder value = new StringBuilder();
        for (int i=0;i<8192;i++) {
            int c=in.read();
            if (c<0) throw new IOException();
            if (c=='\n') return value.toString();
            if (c!='\r') value.append((char)c);
        }
        throw new IOException();
    }

    private boolean active(int turn) {
        return turn>=0 && !closed && !owner.closed && owner.busy && !owner.discardUpdates && owner.activePromptId==turn;
    }
    // Closing a provider stream may unblock a reader well after a new turn has started. Check
    // and commit the error under the same lock as reservePrompt, without doing I/O under it.
    void report(int turn,String reason) {
        if(turn<0)return;
        synchronized(owner.lock) {
            if(active(turn) && error.isEmpty())error=reason;
        }
    }
    private OutputStream turnStream(final OutputStream target,final int turn) {
        return new OutputStream() {
            private void check() throws IOException { if(!active(turn))throw new IOException(); }
            @Override public void write(int b) throws IOException {check();target.write(b);}
            @Override public void write(byte[] data,int offset,int count) throws IOException {check();target.write(data,offset,count);}
            @Override public void flush() throws IOException {check();target.flush();}
        };
    }
    // This socket accepts a single fixed-length Responses request from the live local engine.
    // No HTTP proxying, arbitrary hosts, forwarded cookies or user-defined request headers.
    private void serve(Socket socket,final int turn) {
        boolean sent=false,accepted=false;
        HttpURLConnection conn=null;
        try {
            socket.setSoTimeout(10000);
            InputStream in=new BufferedInputStream(socket.getInputStream()); OutputStream out=socket.getOutputStream();
            if (!"POST /v1/responses HTTP/1.1".equals(line(in))) { fail(out,404);return; }
            String auth=null; int length=-1;
            for (int n=0;;n++) {
                if (n>80) {fail(out,400);return;}
                String header=line(in); if (header.isEmpty()) break;
                int sep=header.indexOf(':');if (sep<=0) {fail(out,400);return;}
                String field=header.substring(0,sep).toLowerCase(Locale.US), v=header.substring(sep+1).trim();
                if (field.equals("authorization")) auth=v;
                if (field.equals("transfer-encoding") || field.equals("content-encoding")) { fail(out,415);return; }
                if (field.equals("content-length")) {
                    if (length!=-1 || !v.matches("[0-9]{1,9}")) {fail(out,400);return;}
                    length=Integer.parseInt(v);
                }
            }
            if (!("Bearer "+nonce).equals(auth) || !active(turn)) {fail(out,403);return;}
            accepted=true;
            if (length<=0 || length>MAX_BODY) {report(turn,"请求超过自定义渠道的 16 MiB 上限");fail(out,413);return;}
            byte[] raw=new byte[length];
            for(int pos=0;pos<length;) {
                int n=in.read(raw,pos,length-pos); if(n<0)throw new IOException();pos+=n;
            }
            JSONObject input=new JSONObject(new String(raw,StandardCharsets.UTF_8));
            ChatProtocol chat="chat".equals(protocol)?new ChatProtocol():null;
            if(chat==null)input.put("model",model).put("store",false);
            else input=chat.request(input,model);
            byte[] body=input.toString().getBytes(StandardCharsets.UTF_8);
            if (body.length>MAX_BODY) {report(turn,"请求超过自定义渠道的 16 MiB 上限");fail(out,413);return;}
            if (!active(turn)) { fail(out,409);return; }
            conn=connect(chat==null?"responses":"chat/completions"); requests.put(conn,Boolean.TRUE);
            if (!active(turn)) { fail(out,409);return; }
            conn.setRequestMethod("POST");conn.setDoOutput(true);conn.setFixedLengthStreamingMode(body.length);
            conn.setRequestProperty("Content-Type","application/json");conn.setRequestProperty("Accept","text/event-stream");
            try(OutputStream target=conn.getOutputStream()){if(!active(turn))return;target.write(body);}
            int code=conn.getResponseCode();
            if(code!=200){
                report(turn,explain(code));fail(out,code>=400 && code<=599?code:502);return;
            }
            String contentType=conn.getContentType();
            if(contentType==null || !contentType.toLowerCase(Locale.US).startsWith("text/event-stream")){
                report(turn,"渠道未返回事件流，请核对协议");fail(out,502);return;
            }
            try(InputStream stream=conn.getInputStream()){
                out=turnStream(out,turn);
                out.write("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/event-stream\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();sent=true;
                if(chat!=null){chat.stream(stream,out);return;}
                byte[] buf=new byte[8192];int n;
                while(active(turn) && (n=stream.read(buf))>=0){out.write(buf,0,n);out.flush();}
            }
        } catch(ChatProtocol.Problem problem) {
            if(accepted)report(turn,problem.getMessage());
            if(!sent)try{fail(socket.getOutputStream(),422);}catch(Exception ignored){}
        } catch(Exception ignored){
            if(accepted)report(turn,"渠道请求中断，请检查服务地址和网络");
            if(!sent) try{fail(socket.getOutputStream(),502);}catch(Exception ignored2){}
        } finally {
            clients.remove(socket);try{socket.close();}catch(Exception ignored){}
            if(conn!=null){requests.remove(conn);conn.disconnect();}
        }
    }

    private static void fail(OutputStream out,int code) throws IOException {
        out.write(("HTTP/1.1 "+code+" Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));out.flush();
    }
    static String explain(int code) {
        if (code==401) return "渠道未授权（401），请重新输入 API Key";
        if (code==403) return "渠道未授权（403），请检查服务和模型的访问权限";
        if (code>=300 && code<400) return "服务返回了重定向，请填写最终的 HTTPS 地址";
        if (code==404) return "未找到接口或模型（404），请核对服务地址、协议和模型 ID";
        if (code==413) return "请求过大（413），请减少上下文或缩短消息";
        if (code==429) return "渠道限流或额度不足（429），请稍后再试";
        if (code>=500 && code<600) return "服务暂时不可用（"+code+"），请稍后重试";
        return "渠道返回 HTTP "+code+"，请检查地址、模型和所选协议";
    }
    HttpURLConnection open(String suffix) throws Exception {
        return (HttpURLConnection)new URL(base+"/"+suffix).openConnection();
    }
    private HttpURLConnection connect(String suffix) throws Exception {
        if (closed || apiKey == null) throw new IOException("渠道未解锁");
        HttpURLConnection c=open(suffix);
        c.setConnectTimeout(15000);c.setReadTimeout(suffix.equals("models")?15000:180000);
        c.setUseCaches(false);c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Authorization","Bearer "+apiKey);
        return c;
    }
    JSONObject listModels() throws Exception {
        HttpURLConnection c=connect("models");
        requests.put(c, Boolean.TRUE);
        try {
            if (closed) throw new IOException();
            c.setRequestProperty("Accept", "application/json");
            int code=c.getResponseCode();
            if(code!=200) return new JSONObject().put("error",explain(code));
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            try(InputStream input=c.getInputStream()) {
                byte[] buf=new byte[8192]; int n;
                while((n=input.read(buf))>0) {
                    if(n+bytes.size()>MAX_INDEX) return new JSONObject().put("error","模型目录超过 1 MiB，请手动填写模型 ID");
                    bytes.write(buf,0,n);
                }
            }
            JSONObject catalog = new JSONObject(bytes.toString("UTF-8"));
            JSONArray data=catalog.optJSONArray("data"), ids=new JSONArray();
            if (data==null) return new JSONObject().put("error","服务没有返回模型列表，请核对渠道文档");
            boolean found=false, truncated=false;
            java.util.Set<String> seen=new java.util.HashSet<>();
            for(int i=0;i<data.length();i++){
                JSONObject entry=data.optJSONObject(i);
                if(entry==null || !(entry.opt("id") instanceof String)) continue;
                String value=entry.optString("id");
                if (!validModel(value) || value.equals(apiKey) || (apiKey.length()>=8 && value.contains(apiKey)) ||
                        seen.contains(value)) continue;
                if(value.equals(model))found=true;
                if(ids.length()>=300) { truncated=true; continue; }
                seen.add(value);
                ids.put(value);
            }
            return new JSONObject().put("models",ids).put("found",found).put("truncated",truncated);
        } finally { requests.remove(c); c.disconnect(); }
    }

    boolean testsModel(String action) {
        return "test".equals(action) && !model.isEmpty();
    }

    JSONObject probe(String action) throws Exception {
        long begin = System.nanoTime();
        boolean send = testsModel(action);
        JSONObject result = new JSONObject();
        try {
            if (send) {
                testStream();
            } else {
                result = listModels();
            }
        } catch (ChatProtocol.Problem problem) {
            result.put("error", problem.getMessage());
        } catch (java.net.SocketTimeoutException timeout) {
            result.put("error", "请求超时，请检查网络和服务地址");
        } catch (javax.net.ssl.SSLException tls) {
            result.put("error", "HTTPS 连接失败，请检查服务证书和域名");
        } catch (org.json.JSONException badResponse) {
            result.put("error", send ? "模型返回格式异常，请核对接口协议" : "模型目录格式异常，请检查 Base URL");
        } catch (Exception error) {
            result.put("error", send ? "测试请求中断，请检查网络和接口协议" : "无法连接模型目录，请检查网络和服务地址");
        }
        return result.put("scope",send ? "model" : "catalog").put("ok", !result.has("error"))
                .put("elapsedMs", (System.nanoTime()-begin)/1000000L);
    }

    private void testStream() throws Exception {
        streamText("Reply OK.", new JSONArray(), null, ignored -> {});
    }

    void streamText(String text, JSONArray turns, DirectChat.Call call, DirectChat.Sink sink) throws Exception {
        boolean probe = call == null, chat = "chat".equals(protocol);
        byte[] body = DirectChat.request(this, text, turns).toString().getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c = connect(chat ? "chat/completions" : "responses");
        requests.put(c, Boolean.TRUE);
        try {
            if (closed) throw new IOException();
            if (call != null) call.attach(c);
            c.setReadTimeout(probe ? 30000 : 90000);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Accept", "text/event-stream");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = c.getOutputStream()) {
                if (closed) throw new IOException();
                if (call != null) call.check();
                out.write(body);
            }
            int status = c.getResponseCode();
            if (status != 200) throw new ChatProtocol.Problem(explain(status));
            String type = c.getContentType();
            if (type == null || !type.toLowerCase(Locale.US).startsWith("text/event-stream"))
                throw new ChatProtocol.Problem("模型未返回事件流，请核对协议和流式输出支持");
            try (InputStream in = new BufferedInputStream(c.getInputStream())) {
                DirectChat.stream(in, chat, probe, call, sink);
            }
        } finally {
            if (call != null) call.detach();
            requests.remove(c);
            c.disconnect();
        }
    }

    static void checkResponseStream(InputStream in) throws Exception {
        DirectChat.stream(in, false, true, null, ignored -> {});
    }
    void abortTurn() {
        final HttpURLConnection[] live=requests.keySet().toArray(new HttpURLConnection[0]);
        if (live.length>0) {
            Thread disconnect = new Thread(()->{for(HttpURLConnection c:live)c.disconnect();},"cm-channel-close");
            disconnect.setDaemon(true);disconnect.start();
        }
    }
    boolean awaitTermination(long millis) throws InterruptedException {
        return io.awaitTermination(millis,java.util.concurrent.TimeUnit.MILLISECONDS);
    }
    synchronized void close() {
        if (closed) return;closed=true;
        if (listener!=null)try {listener.close();}catch(Exception ignored){}
        for(Socket sock:clients.keySet())try {sock.close();}catch(Exception ignored){}
        abortTurn();io.shutdownNow();
    }
}
