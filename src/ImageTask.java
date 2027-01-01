package com.codexmobile.terminalapp;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import java.io.*;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.util.UUID;
import org.json.JSONObject;

/** One explicit Images API request. Originals stay in the workspace, never in chat storage. */
final class ImageTask {
    final String id;
    private volatile boolean cancelled;
    private volatile HttpURLConnection request;
    private static final int MAX = 12 * 1024 * 1024;
    private static final String DIR = "/root/generated_images";

    ImageTask(String id) { this.id=id; }
    void cancel() {
        cancelled=true;
        HttpURLConnection c=request;
        if (c!=null) c.disconnect();
    }

    private static byte[] source(String path) throws Exception {
        File f=CodexShellXX.workspaceHostDir(path);
        if (f==null || CodexShellXX.pathHasSymlink(path) || !f.isFile() || f.length()>MAX)
            throw new IOException("请选择工作区内 12 MiB 以内的图片");
        byte[] bytes=CodexShellXX.AcpSession.readFileLimited(f,MAX);
        String mime=CodexShellXX.AcpSession.imageMimeFromHeader(bytes);
        if (mime==null || mime.endsWith("gif")) throw new IOException("请使用 PNG、JPEG 或 WebP");
        return bytes;
    }

    private static void write(OutputStream out,String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.UTF_8));
    }
    private void send(HttpURLConnection c, JSONObject params, String path) throws Exception {
        c.setDoOutput(true);
        c.setRequestMethod("POST");
        if (path.isEmpty()) {
            c.setRequestProperty("Content-Type","application/json");
            try (OutputStream out=c.getOutputStream()) { write(out,params.toString()); }
        } else {
            byte[] bytes=source(path);
            String mime=CodexShellXX.AcpSession.imageMimeFromHeader(bytes);
            String boundary="Moss"+UUID.randomUUID();
            c.setRequestProperty("Content-Type","multipart/form-data; boundary="+boundary);
            try (OutputStream out=c.getOutputStream()) {
                for(String name:new String[]{"model","prompt","size"})
                    write(out,"--"+boundary+"\r\nContent-Disposition: form-data; name=\""+name+"\"\r\n\r\n"+params.getString(name)+"\r\n");
                write(out,"--"+boundary+"\r\nContent-Disposition: form-data; name=\"image\"; filename=\"source."+mime.substring(6)+"\"\r\nContent-Type: "+mime+"\r\n\r\n");
                out.write(bytes);
                write(out,"\r\n--"+boundary+"--\r\n");
            }
        }
    }

    String generate(MobileChannel channel,String model,String prompt,String size,String path) throws Exception {
        if (!MobileChannel.validModel(model) || prompt.trim().isEmpty() || prompt.length()>24000 ||
                !size.matches("auto|1024x1024|1024x1536|1536x1024")) throw new IOException("检查图片模型、提示词和尺寸");
        HttpURLConnection c=channel.connect(path.isEmpty()?"images/generations":"images/edits");
        request=c;
        try {
            if (cancelled) throw new InterruptedIOException();
            c.setReadTimeout(300000);
            send(c,new JSONObject().put("model",model).put("prompt",prompt).put("size",size),path);
            int code=c.getResponseCode();
            if (code!=200) throw new IOException(MobileChannel.explain(code));
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            try (InputStream in=c.getInputStream()) {
                byte[] buf=new byte[32768];
                int n;
                while ((n=in.read(buf))!=-1) {
                    if (cancelled) throw new InterruptedIOException();
                    if (data.size()+n>17*1024*1024) throw new IOException("返回图片超过大小限制");
                    data.write(buf,0,n);
                }
            }
            JSONObject res=new JSONObject(data.toString("UTF-8"));
            if (res.optJSONArray("data")==null || res.optJSONArray("data").optJSONObject(0)==null)
                throw new IOException("渠道未返回图片，请核对 Images API 支持情况");
            String encoded=res.optJSONArray("data").optJSONObject(0).optString("b64_json","");
            if (encoded.isEmpty()) throw new IOException("渠道需返回 b64_json 图片数据");
            byte[] bytes=Base64.decode(encoded,Base64.NO_WRAP);
            String mime=CodexShellXX.AcpSession.imageMimeFromHeader(bytes);
            if (mime==null || bytes.length>MAX) throw new IOException("图片格式无效或超过 12 MiB");
            checkBounds(bytes);
            File dir=CodexShellXX.workspaceHostDir(DIR);
            if (cancelled || dir==null || CodexShellXX.pathHasSymlink(DIR) || (!dir.isDirectory() && !dir.mkdirs()))
                throw new IOException("无法保存到工作区");
            String file=UUID.randomUUID()+"."+mime.substring(6);
            Files.write(new File(dir,file).toPath(),bytes,StandardOpenOption.CREATE_NEW);
            return DIR+"/"+file;
        } finally { c.disconnect(); request=null; }
    }

    private static BitmapFactory.Options checkBounds(byte[] bytes) throws IOException {
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
        if (options.outWidth<1 || options.outHeight<1 || Math.max(options.outWidth,options.outHeight)>8192)
            throw new IOException("图片无法预览");
        return options;
    }

    static String thumbnail(String path) throws Exception {
        if (!path.startsWith(DIR+"/")) throw new IOException();
        byte[] bytes=source(path);
        BitmapFactory.Options opt=checkBounds(bytes);
        opt.inJustDecodeBounds=false;
        opt.inSampleSize=1;
        while (Math.max(opt.outWidth,opt.outHeight)/opt.inSampleSize>640) opt.inSampleSize*=2;
        Bitmap image=BitmapFactory.decodeByteArray(bytes,0,bytes.length,opt);
        if (image==null) throw new IOException();
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        try { image.compress(Bitmap.CompressFormat.JPEG,87,out); } finally { image.recycle(); }
        return Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);
    }
}
