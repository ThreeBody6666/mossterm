package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.CRC32;
import java.util.zip.ZipOutputStream;

/** Streams documents to and from the guest workspace. An imported archive cannot choose the
 * destination directory or overwrite it. File selection is reviewed before publishing a ZIP. */
final class ProjectTransfer {
    static final long MIB=1024L*1024, MAX_ZIP=64*MIB, MAX_OUTPUT=128*MIB, MAX_FILE=256*MIB;
    static final int MAX_FILES=2000;
    static class Problem extends IOException {Problem(String message){super(message);}}
    static final String CHANGED="项目内容已变化，请重新选择要保存的文件";
    static final String LIMIT="项目超过限制，最多 2,000 个文件、展开后 128 MiB";
    static String explain(Throwable error) {
        return error instanceof Problem ? error.getMessage() : "文件操作未完成，请检查格式、存储空间和访问权限";
    }
    static boolean safePart(String part) {
        return part!=null && !part.trim().isEmpty() && !part.equals(".") && !part.equals("..") &&
                part.getBytes(StandardCharsets.UTF_8).length<=240 && part.indexOf('/')==-1 && part.indexOf('\\')==-1 &&
                part.indexOf(':')==-1 && !part.matches("(?s).*[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069].*");
    }
    static boolean visible(String part) {
        return safePart(part) && !part.startsWith(".") && !part.matches("(?i)^(?:id_(?:rsa|dsa|ed25519|ecdsa)(?:\\.pub)?|credentials(?:\\.json)?|auth\\.json|local\\.properties|key\\.properties|google-services\\.json|.*\\.(?:p12|pfx|pem|jks|keystore|key))$");
    }
    static boolean validProject(String name) {return visible(name) && name.length()<=64 && name.equals(name.trim());}
    static File locate(String guest) throws IOException {
        if(!CodexShellXX.validWorkspace(guest) || CodexShellXX.pathHasSymlink(guest))throw new Problem("工作区目录无效或包含符号链接");
        File f=CodexShellXX.workspaceHostDir(guest);
        if(f==null)throw new Problem("请先等待 Ubuntu 工作区就绪");
        return f;
    }
    static void requireNew(String name) throws IOException {
        if(!validProject(name))throw new Problem("请填写新的项目目录名");
        if(!locate("/root").isDirectory())throw new Problem("请先等待 Ubuntu 工作区就绪");
        if(Files.exists(locate("/root/"+name).toPath(),LinkOption.NOFOLLOW_LINKS))throw new Problem("已有同名项目，请换一个名称");
    }
    static class Summary {
        int files,skipped;
        long bytes;
        String path;
        JSONObject json() throws Exception {
            return new JSONObject().put("ok",true).put("files",files).put("bytes",bytes).put("skipped",skipped).put("path",path);
        }
    }
    private static void discard(File file) {
        try {
            if(Files.isDirectory(file.toPath(),LinkOption.NOFOLLOW_LINKS)) {
                File[] files=file.listFiles();if(files!=null) for(File f:files)discard(f);
            }
            Files.deleteIfExists(file.toPath());
        } catch (IOException ignored) { }
    }
    static Summary unpack(InputStream source,String name) throws IOException {
        requireNew(name);
        if(source==null)throw new Problem("无法读取 ZIP 文件");
        File root=locate("/root"), dest=locate("/root/"+name);
        Path staging=Files.createTempDirectory(root.toPath(),".mobile-zip-");
        Path stage=staging.resolve("project"),compressed=staging.resolve("upload.zip");
        Summary report=new Summary(); report.path="/root/"+name;
        int total=0;long bytes=0;
        byte[] buf=new byte[32768];
        try {
            Files.createDirectory(stage);
            try(OutputStream copy=Files.newOutputStream(compressed,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE)) {
                long length=0;int n;
                while((n=source.read(buf))!=-1) {
                    if((length+=n)>MAX_ZIP)throw new Problem("ZIP 文件超过 64 MiB");
                    copy.write(buf,0,n);
                }
            }
            // Require a central directory. A truncated upload must never publish just the first few files.
            try(ZipFile archive=new ZipFile(compressed.toFile(),StandardCharsets.UTF_8)) {
                java.util.Enumeration<? extends ZipEntry> entries=archive.entries();
                while(entries.hasMoreElements()) {
                    ZipEntry entry=entries.nextElement();
                    if(++total>4000 || entry.getSize()>MAX_OUTPUT-bytes)throw new Problem(LIMIT);
                    String relative=entry.getName();
                    if(entry.isDirectory())relative=relative.substring(0,relative.length()-1);
                    String[] parts=relative.split("/",-1);
                    if(parts.length>24 || relative.length()>650)throw new Problem("ZIP 路径过长或超过 24 层目录");
                    boolean skip=false;
                    for(String part:parts) {
                        if(!safePart(part))throw new Problem("ZIP 文件含有无效路径，已取消导入");
                        if(!visible(part) || part.equals("__MACOSX") || part.equals("node_modules"))skip=true;
                    }
                    Path file=stage.resolve(relative).normalize();
                    if(!file.startsWith(stage))throw new Problem("ZIP 文件路径不在项目目录内");
                    if(skip) report.skipped++;
                    else {
                        Path parent=stage;
                        for (int i=0;i<parts.length-(entry.isDirectory()?0:1);i++) {
                            parent=parent.resolve(parts[i]);
                            if(!Files.isDirectory(parent,LinkOption.NOFOLLOW_LINKS))Files.createDirectory(parent);
                        }
                    }
                    boolean write=!skip && !entry.isDirectory();
                    if(write && ++report.files>MAX_FILES)throw new Problem(LIMIT);
                    // Never restore serialized file modes, link targets, owners or executable flags.
                    if (!write)continue;
                    try(InputStream in=new BufferedInputStream(archive.getInputStream(entry));
                        OutputStream out=Files.newOutputStream(file,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE)) {
                        int n;long length=0;CRC32 crc=new CRC32();
                        while ((n=in.read(buf))!=-1) {
                            if((bytes+=n)>MAX_OUTPUT)throw new Problem(LIMIT);
                            length+=n;crc.update(buf,0,n);
                            out.write(buf,0,n);report.bytes+=n;
                        }
                        if(length!=entry.getSize() || crc.getValue()!=entry.getCrc())throw new Problem("ZIP 校验失败，已取消导入");
                    }
                }
            }
            if(report.files==0)throw new Problem("ZIP 中没有可导入的普通文件");
            requireNew(name);
            Files.move(stage,dest.toPath());
            return report;
        } finally {discard(staging.toFile());}
    }

    static final class Item {
        final String path,name;
        final BasicFileAttributes attrs;
        Item(String guest,String relative) throws IOException {
            path=guest;name=relative;attrs=attributes();
            if(!attrs.isRegularFile())throw new Problem("只能导出工作区普通文件");
            if(attrs.size()>MAX_FILE)throw new Problem("单文件导出上限为 256 MiB");
        }
        private BasicFileAttributes attributes() throws IOException {
            return Files.readAttributes(locate(path).toPath(),BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        }
        void verify() throws IOException {
            BasicFileAttributes now=attributes();
            if(!now.isRegularFile() || now.size()!=attrs.size() || !now.lastModifiedTime().equals(attrs.lastModifiedTime()) ||
                !Objects.equals(now.fileKey(),attrs.fileKey()))throw new Problem(CHANGED);
        }
        void copy(OutputStream output) throws IOException {
            verify();
            try(InputStream in=Files.newInputStream(locate(path).toPath(),StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)) {
                byte[] buf=new byte[32768];long count=0;int n;
                while((n=in.read(buf))!=-1){if((count+=n)>attrs.size())throw new Problem(CHANGED);output.write(buf,0,n);}
                if(count!=attrs.size())throw new Problem(CHANGED);
            }
            verify();
        }
    }
    static Item single(String path) throws IOException {
        if(!CodexShellXX.validWorkspace(path) || "/root".equals(path))throw new Problem("请选择工作区内的文件");
        for(String part:path.substring(6).split("/",-1))if(!visible(part))throw new Problem("此文件不支持导出");
        return new Item(path,path.substring(path.lastIndexOf('/')+1));
    }
    static class Plan {
        final String id,folder;
        final List<Item> items=new ArrayList<>();
        int skipped,visited;
        long total;
        Plan(String id,String folder) throws IOException {
            this.id=id;this.folder=folder;
            if(!CodexShellXX.validWorkspace(folder) || "/root".equals(folder))throw new Problem("请先选择具体项目，不能打包整个主目录");
            for(String part:folder.substring(6).split("/"))if(!visible(part))throw new Problem("不支持此目录");
            scan("",0);
        }
        void scan(String prefix,int depth) throws IOException {
            File[] list=locate(folder+(prefix.isEmpty()?"":"/"+prefix)).listFiles();
            if(list==null)throw new Problem("无法读取项目目录");
            Arrays.sort(list,(a,b)->a.getName().compareTo(b.getName()));
            for(File file:list){
                if(++visited>12000)throw new Problem("目录项过多，请选择较小的项目目录");
                String name=file.getName(), relative=prefix.isEmpty()?name:prefix+"/"+name;
                if(!visible(name) || relative.length()>650 || Files.isSymbolicLink(file.toPath())){skipped++;continue;}
                if(file.isDirectory()) {
                    if(depth>=23 || name.matches("node_modules|build|dist|out|target|__pycache__")){skipped++;continue;}
                    scan(relative,depth+1);
                } else if(file.isFile()) {
                    Item item=new Item(folder+"/"+relative,relative);
                    if(items.size()>=MAX_FILES || (total+=item.attrs.size())>MAX_OUTPUT)throw new Problem(LIMIT);
                    items.add(item);
                } else skipped++;
            }
        }
        JSONObject describe() throws Exception {
            JSONArray files=new JSONArray();
            for(Item item:items)files.put(new JSONObject().put("name",item.name).put("size",item.attrs.size()));
            return new JSONObject().put("ok",true).put("id",id).put("path",folder).put("entries",files).put("skipped",skipped);
        }
        List<Item> select(String indices) throws IOException {
            if(indices==null || indices.isEmpty() || indices.length()>11000)throw new Problem("请先选择文件");
            List<Item> result=new ArrayList<>();Set<Integer> selected=new HashSet<>();
            for(String raw:indices.split(",",-1)) {
                if(!raw.matches("[0-9]{1,4}"))throw new Problem("文件选择无效");
                int i=Integer.parseInt(raw);
                if (i>=items.size() || !selected.add(i))throw new Problem("文件选择已改变，请重新选择");
                result.add(items.get(i));
            }
            return result;
        }
    }
    private static void zip(List<Item> items,OutputStream destination) throws IOException {
        try(ZipOutputStream out=new ZipOutputStream(new BufferedOutputStream(destination),StandardCharsets.UTF_8)) {
            for(Item item:items){
                out.putNextEntry(new ZipEntry(item.name));item.copy(out);out.closeEntry();
            }
            out.finish();
        }
    }
    interface Destination { OutputStream open() throws IOException; }
    // ZIP close() writes a valid directory even if a later entry could not be copied. Never
    // expose those partial entries or truncate an existing destination on a source-side failure.
    static void publish(Path cache,List<Item> items,boolean archive,Destination destination) throws IOException {
        if(items==null || items.isEmpty() || (!archive && items.size()!=1)) throw new Problem("请重新选择要保存的文件");
        for(Item item:items)item.verify();
        Path stage=Files.createTempFile(cache,"cm-export-",".tmp");
        try {
            try(OutputStream output=Files.newOutputStream(stage,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)) {
                if(archive)zip(items,output);else items.get(0).copy(output);
            }
            // A file copied early in the batch may have changed while its neighbors were read.
            for(Item item:items)item.verify();
            long size=Files.size(stage);
            try(InputStream input=Files.newInputStream(stage,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS);
                OutputStream target=destination.open()) {
                if(target==null)throw new IOException();
                byte[] buffer=new byte[65536];int n;long sent=0;
                while((n=input.read(buffer))!=-1){target.write(buffer,0,n);sent+=n;}
                if(sent!=size)throw new IOException();
                target.flush();
            } catch(IOException e) {
                throw new Problem("保存未完成，目标文件可能不完整，请检查剩余空间和保存位置");
            }
        } finally {Files.deleteIfExists(stage);}
    }
}
