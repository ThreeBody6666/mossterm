package com.codexmobile.terminalapp;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** A user-selected text conversation with one provider. No agent, project, tools or guest process. */
final class DirectChat {
    static final int MAX_HISTORY = 48000, MAX_PAIRS = 12;
    private static final int MAX_LINE = 1024 * 1024;
    private static final int MAX_OUTPUT = 120000;

    interface Sink {
        void append(String text) throws Exception;
    }

    /** Show the first token immediately and coalesce bursts before crossing the UI bridge. */
    static final class Output implements Sink {
        final StringBuilder pending = new StringBuilder();
        final Sink target;
        long last;
        Output(Sink target) { this.target = target; }
        public void append(String text) throws Exception {
            pending.append(text);
            if (last == 0 || pending.length() >= 1024 || System.nanoTime() - last >= 40000000L) flush();
        }
        void flush() throws Exception {
            if (pending.length() == 0) return;
            target.append(pending.toString());
            last = System.nanoTime();
            pending.setLength(0);
        }
    }

    /** Cancellation belongs to one request. A slow disconnect must never close the next turn. */
    static final class Call {
        private HttpURLConnection request;
        private volatile boolean cancelled;

        synchronized void attach(HttpURLConnection connection) throws IOException {
            check();
            request = connection;
        }
        synchronized void detach() { request = null; }
        void check() throws IOException {
            if (cancelled) throw new IOException("已停止");
        }
        synchronized void cancel() {
            if (cancelled) return;
            cancelled = true;
            HttpURLConnection live = request;
            if (live != null) {
                Thread thread = new Thread(live::disconnect, "cm-direct-close");
                thread.setDaemon(true);
                thread.start();
            }
        }
    }

    private static JSONObject message(String role, String content) throws Exception {
        return new JSONObject().put("role", role).put("content", content);
    }

    static JSONObject request(MobileChannel channel, String text, JSONArray turns) throws Exception {
        if (turns == null || turns.length() > MAX_PAIRS || text == null || text.trim().isEmpty() || text.length() > 26000)
            throw new ChatProtocol.Problem("消息过长或缺少正文，请缩短后发送");
        int total = 0;
        JSONArray messages = new JSONArray();
        for (int i=0; i<turns.length(); i++) {
            JSONObject pair = turns.optJSONObject(i);
            if (pair == null || pair.length() != 2 || !(pair.opt("q") instanceof String) || !(pair.opt("a") instanceof String))
                throw new ChatProtocol.Problem("对话记录格式异常，未发送");
            String q = pair.getString("q"), a = pair.getString("a");
            total += q.codePointCount(0,q.length()) + a.codePointCount(0,a.length());
            if (q.isEmpty() || a.isEmpty() || total > MAX_HISTORY) throw new ChatProtocol.Problem("对话上下文超出限制，未发送");
            messages.put(message("user", q)).put(message("assistant", a));
        }
        messages.put(message("user", text));
        JSONObject body = new JSONObject().put("model", channel.model).put("stream", true);
        if ("chat".equals(channel.protocol)) return body.put("messages", messages);
        return body.put("input", messages).put("store", false);
    }

    static JSONArray history(String input, MobileChannel channel, String session, String localId) throws Exception {
        if (input == null || input.length() > 360000) throw new ChatProtocol.Problem("对话上下文无效，未发送");
        JSONObject payload = new JSONObject(input);
        if (!channel.id.equals(payload.optString("channel")) || !channel.model.equals(payload.optString("model")) ||
                !session.equals(payload.optString("session")) || !localId.equals(payload.optString("local")))
            throw new ChatProtocol.Problem("会话或模型已更改，未发送");
        return payload.optJSONArray("turns");
    }

    private static void checkItem(JSONObject item) throws ChatProtocol.Problem {
        if (item == null) return;
        String type = item.optString("type");
        if (type.endsWith("_call") || type.endsWith("_call_output") || "mcp_approval_request".equals(type))
            throw new ChatProtocol.Problem("模型要求调用工具，纯文本请求未执行该操作");
    }

    // Some compatible services send the final assistant message only in response.completed.
    // Inspect every item for unexpected tool calls even when we already displayed deltas.
    private static String finalText(JSONArray items, boolean needText) throws Exception {
        StringBuilder result = new StringBuilder();
        for (int i=0; items != null && i<items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            checkItem(item);
            if (item == null || !needText || !"message".equals(item.optString("type")) ||
                    !"assistant".equals(item.optString("role"))) continue;
            JSONArray parts = item.optJSONArray("content");
            for (int j=0; parts != null && j<parts.length(); j++) {
                JSONObject part = parts.optJSONObject(j);
                if (part == null) continue;
                String type = part.optString("type");
                if ("output_text".equals(type) && part.opt("text") instanceof String) result.append(part.getString("text"));
                if ("refusal".equals(type) && part.opt("refusal") instanceof String) result.append(part.getString("refusal"));
            }
        }
        return result.toString();
    }

    // A single parser serves both the one-line connection check and interactive text sessions.
    // Only public answer text from choice zero is rendered. Reasoning and tool payloads are never replayed.
    static void stream(InputStream in, boolean chat, boolean probe, Call call, Sink sink) throws Exception {
        final int limit = (probe ? 1 : 12) * MAX_LINE;
        int total = 0, output = 0;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        boolean first = true;
        while (true) {
            if (call != null) call.check();
            int c;
            while ((c = in.read()) >= 0) {
                if (++total > limit || bytes.size() >= MAX_LINE)
                    throw new ChatProtocol.Problem(probe ? "测试回复超过 1 MiB" : "模型响应过大，已停止接收");
                if (c == '\n') break;
                bytes.write(c);
            }
            if (c < 0 && bytes.size() == 0) break;
            String line = bytes.toString("UTF-8");
            bytes.reset();
            if (first && line.startsWith("\uFEFF")) line = line.substring(1);
            first = false;
            if (!line.startsWith("data:")) continue;
            String value = line.substring(5).trim();
            if (value.isEmpty()) continue;
            if ("[DONE]".equals(value)) {
                if (chat && output > 0) return;
                break;
            }
            JSONObject event = new JSONObject(value);
            String type = event.optString("type");
            boolean finished = false;
            String chunk = "";
            if ("error".equals(type) || "response.error".equals(type) ||
                    event.opt("error") instanceof JSONObject || event.opt("error") instanceof String ||
                    "response.failed".equals(type))
                throw new ChatProtocol.Problem("模型请求失败，请核对模型权限和可用额度");
            if (chat) {
                JSONArray choices = event.optJSONArray("choices");
                JSONObject choice = choices == null ? null : choices.optJSONObject(0);
                if (choice == null || choice.optInt("index", 0) != 0) continue;
                JSONObject delta = choice.optJSONObject("delta");
                if (delta != null) {
                    JSONArray calls = delta.optJSONArray("tool_calls");
                    if ((calls != null && calls.length()>0) || delta.optJSONObject("function_call") != null)
                        throw new ChatProtocol.Problem("模型要求调用工具，纯文本请求未执行该操作");
                    if (delta.opt("content") instanceof String) chunk = delta.getString("content");
                    else if (delta.opt("refusal") instanceof String) chunk = delta.getString("refusal");
                }
                if (choice.opt("finish_reason") instanceof String) {
                    String reason = choice.getString("finish_reason");
                    if ("length".equals(reason)) throw new ChatProtocol.Problem("模型达到输出上限，可以缩短问题后重试");
                    if (!reason.isEmpty() && !"stop".equals(reason)) throw new ChatProtocol.Problem("聊天接口未正常完成回复");
                    finished = "stop".equals(reason);
                }
            } else {
                checkItem(event.optJSONObject("item"));
                if (type.startsWith("response.function_call_arguments.") || type.startsWith("response.custom_tool_call_input."))
                    throw new ChatProtocol.Problem("纯聊天不支持工具调用，未执行任何操作");
                if ("response.incomplete".equals(type)) throw new ChatProtocol.Problem("模型没有完成回复，请检查输出限制或额度");
                if (("response.output_text.delta".equals(type) || "response.refusal.delta".equals(type)) &&
                        event.opt("delta") instanceof String) chunk = event.getString("delta");
                if ("response.completed".equals(type)) {
                    JSONObject response = event.optJSONObject("response");
                    if (response == null || !"completed".equals(response.optString("status"))) break;
                    if (response.optJSONObject("error") != null)
                        throw new ChatProtocol.Problem("模型服务未能完成请求，请检查模型和协议");
                    chunk = finalText(response.optJSONArray("output"), output == 0);
                    finished = true;
                }
            }
            if (!chunk.isEmpty()) {
                output += chunk.length();
                if (output > MAX_OUTPUT) throw new ChatProtocol.Problem("回复超过 12 万字符，已停止接收");
                sink.append(chunk);
            }
            if (finished) {
                if (output > 0) return;
                throw new ChatProtocol.Problem("模型没有返回文本，请检查模型和协议");
            }
        }
        throw new ChatProtocol.Problem("未收到完整的 " + (chat ? "Chat Completions" : "Responses") + " 流式回复，请核对接口协议");
    }

    private DirectChat() {}
}
