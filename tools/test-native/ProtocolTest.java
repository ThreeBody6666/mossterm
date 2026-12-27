package com.codexmobile.terminalapp;

import java.io.*;
import java.util.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

public final class ProtocolTest {
    static final String FN = "functions__echo", ARG = "甲\"乙\\末", RAW = "首行\n\"x\"\\末行";
    enum Want { TOOLS, PAIR, STOP, NO_TOOLS, NO_SUCCESS }

    static void check(boolean ok, Object msg) {
        if (!ok) throw new AssertionError(msg);
    }
    static JSONObject obj(Object... kv) throws JSONException {
        JSONObject o = new JSONObject();
        for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
        return o;
    }
    static JSONArray arr(Object... values) {
        JSONArray a = new JSONArray();
        for (Object v : values) a.put(v);
        return a;
    }
    static ChatProtocol setup() throws Exception {
        JSONObject schema = obj("type", "object", "properties", obj("s", obj("type", "string")),
                                "required", arr("s"), "additionalProperties", false);
        JSONObject fn = obj("type", "function", "name", "echo", "parameters", schema);
        JSONObject ns = obj("type", "namespace", "name", "functions", "tools", arr(fn));
        JSONObject patch = obj("type", "custom", "name", "patch", "format", obj("type", "text"));
        JSONObject user = obj("type", "message", "role", "user", "content",
                              arr(obj("type", "input_text", "text", "test")));
        ChatProtocol p = new ChatProtocol();
        JSONObject body = obj("input", arr(user), "tools", arr(ns, patch), "stream", true);
        JSONArray tools = p.request(body, "offline").getJSONArray("tools");
        JSONObject defs = obj();
        for (int i = 0; i < tools.length(); i++) {
            JSONObject t = tools.getJSONObject(i), f = t.getJSONObject("function");
            check("function".equals(t.getString("type")), t);
            defs.put(f.getString("name"), f.getJSONObject("parameters"));
        }
        check(tools.length() == 2 && defs.has(FN) && defs.has("patch"), tools);
        JSONObject wrap = defs.getJSONObject("patch");
        check("object".equals(wrap.getString("type")) && "string".equals(wrap
              .getJSONObject("properties").getJSONObject("input").getString("type")), wrap);
        return p;
    }
    static String chunk(JSONObject delta, String reason) throws Exception {
        JSONObject c = obj("index", 0, "delta", delta, "finish_reason", reason == null ? JSONObject.NULL : reason);
        return "data: " + obj("id", "chatcmpl-1", "object", "chat.completion.chunk", "created", 1,
                              "model", "offline", "choices", arr(c)) + "\n\n";
    }
    static String call(int index, String id, String name, String args) throws Exception {
        JSONObject f = obj("arguments", args), c = obj("index", index, "function", f);
        if (name != null) {
            c.put("id", id).put("type", "function");
            f.put("name", name);
        }
        return chunk(obj("tool_calls", arr(c)), null);
    }
    static String end(String reason) throws Exception {
        return chunk(obj(), reason) + "data: [DONE]\n\n";
    }
    static boolean isTool(JSONObject item) {
        if (item == null) return false;
        String t = item.optString("type");
        return "function_call".equals(t) || "custom_tool_call".equals(t);
    }
    static void verify(List<JSONObject> items) throws Exception {
        check(items.size() == 2, "expected two calls: " + items);
        boolean fn = false, patch = false;
        for (JSONObject x : items) {
            if ("function_call".equals(x.getString("type"))) {
                fn = "functions".equals(x.optString("namespace")) && "echo".equals(x.optString("name"))
                     && ARG.equals(new JSONObject(x.getString("arguments")).getString("s"));
            } else {
                patch = "patch".equals(x.optString("name")) && RAW.equals(x.get("input"));
            }
        }
        check(fn && patch, items);
    }
    static void run(String label, String input, Want want) throws Exception {
        ChatProtocol p = setup();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        String sse = chunk(obj("role", "assistant"), null) + input;
        Exception failure = null;
        try {
            p.stream(new ByteArrayInputStream(sse.getBytes(UTF_8)), out);
        } catch (Exception ex) {
            failure = ex;
        }
        // 即使转换器拒绝请求，也检查拒绝之前已发出的事件。
        boolean success = false, tool = false;
        List<JSONObject> done = new ArrayList<>(), output = new ArrayList<>();
        String raw = out.toString("UTF-8");
        for (String frame : raw.replace("\r\n", "\n").split("\n\n+")) {
            String event = "", data = "";
            for (String line : frame.split("\n")) {
                if (line.startsWith("event:")) event = line.substring(6).trim();
                if (line.startsWith("data:")) data += line.substring(5) + "\n";
            }
            data = data.trim();
            if (data.isEmpty() || data.equals("[DONE]")) continue;
            JSONObject e = new JSONObject(data), item = e.optJSONObject("item"), r = e.optJSONObject("response");
            String t = e.optString("type", event);
            boolean last = "response.completed".equals(t);
            success |= last || "response.completed".equals(event);
            tool |= isTool(item) || t.startsWith("response.function_call_arguments.")
                                 || t.startsWith("response.custom_tool_call_input.");
            if (isTool(item) && t.equals("response.output_item.done")) done.add(item);
            if (r == null) continue;
            success |= "completed".equals(r.optString("status"));
            JSONArray a = r.optJSONArray("output");
            for (int i = 0; a != null && i < a.length(); i++) {
                JSONObject x = a.getJSONObject(i);
                if (!isTool(x)) continue;
                tool = true;
                if (last) output.add(x);
            }
        }
        String msg = label + " expected " + want + "\n" + raw;
        if (want == Want.NO_TOOLS) check(!tool && !success, msg);
        else if (want == Want.NO_SUCCESS) check(!success, msg);
        else {
            if (failure != null) throw failure;
            check(success, msg);
        }
        if (failure instanceof RuntimeException) throw failure;
        if (want == Want.TOOLS) {
            check(!done.isEmpty() || !output.isEmpty(), msg);
            if (!done.isEmpty()) verify(done);
            if (!output.isEmpty()) verify(output);
        }
        if (want == Want.PAIR) {
            check(done.size() == 2 && output.size() == 2, msg);
            check(!done.get(0).getString("arguments").equals(done.get(1).getString("arguments")), msg);
        }
        System.out.println("PASS " + label + (failure == null ? "" : " -> " + failure));
    }
    static void responseProbeLimits() throws Exception {
        String delta = "data: " + obj("type","response.output_text.delta","delta","收到") + "\r\n\r\n";
        String output = String.join("",Collections.nCopies(4000,"回"));
        String completed = "data: " + obj("type","response.completed",
                "response",obj("status","completed","output",arr(obj("text",output)))) + "\r\n";
        MobileChannel.checkResponseStream(new ByteArrayInputStream((delta + completed).getBytes(UTF_8)));
        System.out.println("PASS Responses 支持单行超过 8192 字节的 UTF-8 完成事件");
        String prefix = String.join("",Collections.nCopies(87,": " + output + "\r\n"));
        try {
            MobileChannel.checkResponseStream(new ByteArrayInputStream((prefix + delta + completed).getBytes(UTF_8)));
            throw new AssertionError("未按整个流的 UTF-8 字节数执行上限");
        } catch (ChatProtocol.Problem expected) {
            check(expected.getMessage().contains("1 MiB"),expected);
            System.out.println("PASS Responses 合并计算注释和多字节事件，拒绝超过 1 MiB 的测试回复");
        }
    }
    static void directStream(boolean chat, String data, String expected, String label) throws Exception {
        StringBuilder out = new StringBuilder();
        try {
            DirectChat.stream(new ByteArrayInputStream(data.getBytes(UTF_8)), chat, false, null, out::append);
            check(expected != null && expected.contentEquals(out),label);
        } catch (ChatProtocol.Problem err) { check(expected == null,label); }
        System.out.println("PASS " + label);
    }
    static void directTests() throws Exception {
        String chat = "data: " + obj("choices",arr(obj("delta",obj("content","收到","reasoning_content","hidden")))) + "\n\n";
        String end = "data: [DONE]\n\n";
        directStream(true,chat+end,"收到","兼容只用 DONE 结束的 Chat 回复，忽略推理文本");
        directStream(true,end,null,"仅 DONE 且没有文本不算成功");
        directStream(true,chat,null,"仅收到正文后 TCP 断开不算成功");
        directStream(true,chat+"data: "+obj("choices",arr(obj("finish_reason","length")))+"\n\n"+end,null,"截断事件不能被 DONE 覆盖");
        directStream(true,chat+"data: "+obj("choices",arr(obj("delta",obj("tool_calls",arr(obj("id","x"))))))+"\n\n"+end,null,"纯聊天拒绝 Chat 工具请求");
        String delta = "data: " + obj("type","response.output_text.delta","delta","收到") + "\n\n";
        JSONObject message=obj("type","message","role","assistant","content",arr(obj("type","output_text","text","收到")));
        JSONObject call=obj("type","function_call","name","unused");
        String finish = "data: "+obj("type","response.completed","response",obj("status","completed","output",arr(message)))+"\n\n";
        directStream(false,"\ufeff: ping\r\n\r\n"+delta+finish,"收到","Responses 完成事件不重复显示分块文字");
        directStream(false,finish,"收到","只有最终事件的 Responses 只显示助手公开文本");
        directStream(false,delta+end,null,"Responses 仍需明确的完成事件");
        directStream(false,delta+"data: "+obj("type","response.output_item.added","item",call)+"\n\n"+finish,null,"纯聊天拒绝 Responses 工具事件");
        directStream(false,delta+"data: "+obj("type","response.completed","response",obj("status","completed","output",arr(message,call)))+"\n\n",null,
                "检查完成事件内的工具请求");
        directStream(false,delta+"data: "+obj("type","response.incomplete")+"\n\n"+finish,null,"Response 未完成不能被后续完成事件覆盖");
        MobileChannel service=new MobileChannel("a","测试","https://example.invalid","model","test","chat");
        String q=String.join("",Collections.nCopies(47999,"🥳"));
        DirectChat.request(service,"继续",arr(obj("q",q,"a","好")));
        System.out.println("PASS 48,000 个字符以内的上下文按 Unicode 码点计数");
        try {
            DirectChat.request(service,"继续",arr(obj("q",q,"a","谢谢")));
            throw new AssertionError("超长上下文被接受");
        } catch (ChatProtocol.Problem e) { System.out.println("PASS 48,001 个字符的上下文禁止发送"); }
        service.close();
    }
    public static void main(String[] args) throws Exception {
        directTests();
        responseProbeLimits();
        String json = obj("s", ARG).toString(), wrapped = obj("input", RAW).toString();
        String first = call(0, "call_a", FN, json), finish = end("tool_calls");
        int cut = json.indexOf('\\') + 1;
        run("split+custom", call(0, "call_a", FN, json.substring(0, cut))
            + call(1, "call_b", "patch", wrapped) + call(0, null, null, json.substring(cut)) + finish, Want.TOOLS);
        run("unknown", first + call(1, "call_b", "functions__missing", json) + finish, Want.NO_TOOLS);
        run("duplicate", first + call(1, "call_b", FN, json) + finish, Want.NO_TOOLS);
        run("duplicate-id", first + call(1, "call_a", "patch", wrapped) + finish, Want.NO_TOOLS);
        run("distinct-arguments", first + call(1, "call_b", FN, obj("s", "different").toString()) + finish, Want.PAIR);
        run("nested-json", first + call(1, "c", FN, " {\n\"s\":[{},null,false,true,0,-0.75e+3,{\"key\":\"\\u1234\"}]}\t") + finish, Want.PAIR);
        run("custom-extra-field", first + call(1, "c", "patch", obj("input", RAW, "s", ARG).toString()) + finish, Want.NO_TOOLS);
        String deep = new String(new char[80]).replace('\0', '[') + "0" + new String(new char[80]).replace('\0', ']');
        String[] badArgs = {"", "{", "[]", "{}oops", "{}null", "{}{}", "{'n':3}", "{n:3}", "{\"n\":3,}", "{\"n\":01}",
            "{\"n\":.0}", "{\"s\":\"\\z\"}", "{\"n\":3,\"\\u006e\":4}", "{\"n\":" + deep + "}", "{\"s\":\"a\nb\"}", "{\"n\":2e-}"};
        for(int i=0;i<badArgs.length;i++)run("bad-arguments-"+i, first + call(1, "c", FN, badArgs[i]) + finish, Want.NO_TOOLS);
        run("bad-envelope", first + "data: {\"choices\":[]}junk\n\n" + finish, Want.NO_TOOLS);
        run("invalid-tool-index", first + call(-1, "c", FN, "{}") + finish, Want.NO_TOOLS);
        String text = chunk(obj("content", "hello"), null);
        run("stop", text + end("stop"), Want.STOP);
        run("length", text + end("length"), Want.NO_SUCCESS);
        run("EOF", text, Want.NO_SUCCESS);
        run("tool-length", first + end("length"), Want.NO_TOOLS);
        run("tool-EOF", first, Want.NO_TOOLS);
    }
}
