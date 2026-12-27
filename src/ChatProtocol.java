package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

/** A request-scoped adapter for streaming Chat Completions services. It only translates the tools
 * announced by the running engine. The engine remains responsible for approval and execution.
 * No reasoning text, arbitrary HTTP headers or user-defined code is interpreted in the adapter. */
final class ChatProtocol {
    static final class Problem extends IOException {Problem(String message){super(message);}}
    private static final int MAX_STREAM=8*1024*1024, MAX_LINE=1024*1024;
    private static final class Tool {
        final String name,scope,alias;
        final boolean custom;
        final JSONObject definition;
        Tool(JSONObject source,String namespace) throws Exception {
            scope=namespace;name=source.optString("name","");
            custom="custom".equals(source.optString("type"));
            alias=scope.isEmpty()?name:scope+"__"+name;
            JSONObject params=source.optJSONObject("parameters");
            String description=source.optString("description","");
            if (custom) {
                description+="\nReturn the original tool input in the single string field input.";
                params=new JSONObject().put("type","object").put("properties",new JSONObject().put("input",new JSONObject().put("type","string")))
                        .put("required",new JSONArray().put("input")).put("additionalProperties",false);
            }
            if (params==null)params=new JSONObject().put("type","object").put("properties",new JSONObject());
            definition=new JSONObject().put("name",alias).put("description",description).put("parameters",params);
        }
    }
    private final Map<String,Tool> tools=new LinkedHashMap<>();
    private final Map<String,Tool> byName=new HashMap<>();
    private final Set<String> ambiguous=new HashSet<>();
    private void declarations(JSONArray defs,String scope) throws Exception {
        if(defs==null)return;
        for(int i=0;i<defs.length();i++){
            JSONObject d=defs.optJSONObject(i);if(d==null)continue;
            String kind=d.optString("type"),name=d.optString("name");
            if(kind.equals("namespace") && scope.isEmpty() && name.matches("[a-zA-Z0-9_-]+"))declarations(d.optJSONArray("tools"),name);
            if(!kind.equals("function") && !kind.equals("custom"))continue;
            Tool t=new Tool(d,scope);
            if(!t.alias.matches("[a-zA-Z0-9_-]{1,64}"))continue;
            Tool previous=tools.get(t.alias);
            if(previous!=null && (!previous.name.equals(t.name)||!previous.scope.equals(t.scope)))throw new Problem("工具名称冲突，无法转换请求");
            if(byName.containsKey(t.name) && !byName.get(t.name).scope.equals(t.scope))ambiguous.add(t.name);
            tools.put(t.alias,t);byName.put(t.name,t);
        }
    }
    private static Object content(JSONObject message,String role) throws Exception {
        Object raw=message.opt("content");if(raw instanceof String)return raw;
        if(!(raw instanceof JSONArray))return "";
        JSONArray source=(JSONArray)raw,result=new JSONArray();StringBuilder text=new StringBuilder();boolean image=false;
        for(int i=0;i<source.length();i++) {
            JSONObject part=source.optJSONObject(i);if(part==null)continue;
            String type=part.optString("type");
            if(type.equals("input_text") || type.equals("output_text") || type.equals("text")) {
                String value=part.optString("text","");
                if(text.length()>0)text.append('\n');text.append(value);
                result.put(new JSONObject().put("type","text").put("text",value));
            } else if (type.equals("input_image") && role.equals("user")) {
                String url=part.optString("image_url","");
                if(!url.startsWith("data:image/"))throw new Problem("所选协议只可发送本地图片");
                result.put(new JSONObject().put("type","image_url").put("image_url",new JSONObject().put("url",url)));image=true;
            } else throw new Problem("所选协议不支持此消息内容，请换用 Responses 渠道");
        }
        return image?result:text.toString();
    }
    JSONObject request(JSONObject response,String model) throws Exception {
        JSONArray input=response.optJSONArray("input");
        if(input==null)throw new Problem("无法转换引擎消息");
        declarations(response.optJSONArray("tools"),"");
        for(int i=0;i<input.length();i++) {
            JSONObject item=input.optJSONObject(i);if(item==null)continue;
            if(item.optString("type").equals("additional_tools"))declarations(item.optJSONArray("tools"),"");
        }
        JSONArray messages=new JSONArray(),definitions=new JSONArray();
        for(Tool t:tools.values())definitions.put(new JSONObject().put("type","function").put("function",t.definition));
        String instructions=response.optString("instructions","");
        if(!instructions.isEmpty())messages.put(new JSONObject().put("role","system").put("content",instructions));
        JSONArray group=null;
        for(int i=0;i<input.length();i++) {
            JSONObject item=input.optJSONObject(i);if(item==null)continue;
            String type=item.optString("type","message");
            if(type.equals("additional_tools") || type.equals("reasoning"))continue;
            if(type.equals("function_call") || type.equals("custom_tool_call")) {
                String scope=item.optString("namespace",""),name=item.optString("name","");
                String alias=scope.isEmpty()?name:scope+"__"+name;
                Tool t=tools.get(alias);
                if (t==null && scope.isEmpty() && !ambiguous.contains(name))t=byName.get(name);
                if (t!=null)alias=t.alias;
                String args=type.equals("custom_tool_call") ? new JSONObject().put("input",item.optString("input","")).toString():item.optString("arguments","{}");
                if(group==null){
                    group=new JSONArray();
                    messages.put(new JSONObject().put("role","assistant").put("content","").put("tool_calls",group));
                }
                group.put(new JSONObject().put("type","function").put("id",item.optString("call_id"))
                    .put("function",new JSONObject().put("name",alias).put("arguments",args)));
                continue;
            }
            group=null;
            if(type.equals("function_call_output") || type.equals("custom_tool_call_output")) {
                messages.put(new JSONObject().put("role","tool").put("tool_call_id",item.optString("call_id")).put("content",item.optString("output","")));
                continue;
            }
            if(!type.equals("message"))throw new Problem("所选协议无法转换这段工具历史，请换用 Responses 渠道");
            String role=item.optString("role","");if(role.equals("developer"))role="system";
            if(!role.equals("system") && !role.equals("user") && !role.equals("assistant"))throw new Problem("无法识别消息角色");
            messages.put(new JSONObject().put("role",role).put("content",content(item,role)));
        }
        JSONObject body=new JSONObject().put("model",model).put("messages",messages).put("stream",true);
        if(definitions.length()>0)body.put("tools",definitions).put("tool_choice","auto");
        return body;
    }
    private static final class Call {
        String id="",name="";
        final StringBuilder args=new StringBuilder();
    }
    // Android's JSONObject accepts JS literals and ignores trailing input. A model may split
    // arguments at any character, so check the full object only after reassembling a call.
    private static final class JsonCheck {
        private final String source;
        private int pos;
        JsonCheck(String source) { this.source=source; }
        private void require(boolean valid) throws Problem {
            if (!valid) throw new Problem("聊天接口返回的 JSON 格式不完整或有歧义，未提交工具操作");
        }
        private boolean take(char ch) {
            if(pos==source.length() || source.charAt(pos)!=ch)return false;
            pos++;return true;
        }
        private void space() {
            while(pos<source.length() && " \n\r\t".indexOf(source.charAt(pos))>=0)pos++;
        }
        private String string(boolean key) throws Problem {
            require(take('"'));
            StringBuilder out=key?new StringBuilder():null;
            while(!take('"')) {
                require(pos<source.length());
                char ch=source.charAt(pos++);
                require(ch>=32);
                if(ch=='\\') {
                    require(pos<source.length());
                    ch=source.charAt(pos++);
                    if(ch=='u') {
                        require(pos+4<=source.length());int code=0;
                        for(int i=0;i<4;i++) {
                            char digit=source.charAt(pos++);
                            int value=Character.digit(digit,16);
                            require(digit<=127 && value>=0);code=code*16+value;
                        }
                        ch=(char)code;
                    } else {
                        int escape="\"\\/bfnrt".indexOf(ch);
                        require(escape>=0);ch="\"\\/\b\f\n\r\t".charAt(escape);
                    }
                }
                if(key)out.append(ch);
            }
            return key?out.toString():null;
        }
        private void digits() throws Problem {
            int start=pos;
            while(pos<source.length() && source.charAt(pos)>='0' && source.charAt(pos)<='9')pos++;
            require(pos>start);
        }
        private void value(int level) throws Problem {
            require(level<=64);space();require(pos<source.length());
            if(take('{')) {
                space();if(take('}'))return;
                Set<String> keys=new HashSet<>();
                do {
                    space();require(keys.add(string(true)));space();require(take(':'));
                    value(level+1);space();
                } while(take(','));
                require(take('}'));
            } else if(take('[')) {
                space();if(take(']'))return;
                do { value(level+1);space(); } while(take(','));
                require(take(']'));
            } else if(source.charAt(pos)=='"')string(false);
            else if(source.startsWith("true",pos) || source.startsWith("null",pos))pos+=4;
            else if(source.startsWith("false",pos))pos+=5;
            else {
                take('-');if(!take('0'))digits();
                if(take('.'))digits();
                if(take('e') || take('E')) { if(!take('-'))take('+');digits(); }
            }
        }
        void object() throws Problem {
            space();require(pos<source.length() && source.charAt(pos)=='{');
            value(0);space();require(pos==source.length());
        }
    }
    private final String uid=UUID.randomUUID().toString().replace("-","");
    private final TreeMap<Integer,Call> calls=new TreeMap<>();
    private final StringBuilder text=new StringBuilder();
    private final JSONArray items=new JSONArray();
    private int sequence,received;
    private String finish="";
    private JSONObject message;
    private OutputStream output;
    private JSONObject reply(String status)throws Exception {
        return new JSONObject().put("object","response").put("id","resp_"+uid).put("status",status).put("output",items);
    }
    private void event(String name,JSONObject props) throws Exception {
        String kind="response."+name;
        props.put("type",kind).put("sequence_number",sequence++);
        output.write(("event: "+kind+"\ndata: "+props+"\n\n").getBytes(StandardCharsets.UTF_8));output.flush();
    }
    private void chunk(JSONObject data) throws Exception {
        if(data.has("error"))throw new Problem("聊天接口返回错误，请核对模型权限和可用额度");
        JSONArray choices=data.optJSONArray("choices");if(choices==null || choices.length()==0)return;
        JSONObject choice=choices.optJSONObject(0);if(choice==null || choice.optInt("index",0)!=0)return;
        if(!finish.isEmpty())throw new Problem("聊天接口重复返回结束状态");
        JSONObject delta=choice.optJSONObject("delta");
        if(delta!=null) {
            Object raw=delta.opt("content");
            if(raw instanceof String && !((String)raw).isEmpty()) {
                if(message==null) {
                    message=new JSONObject().put("id","msg_"+uid).put("type","message").put("role","assistant").put("status","in_progress").put("content",new JSONArray());
                    event("output_item.added",new JSONObject().put("item",message).put("output_index",0));
                }
                text.append(raw);
                event("output_text.delta",new JSONObject().put("item_id",message.optString("id")).put("output_index",0).put("content_index",0).put("delta",raw));
            }
            JSONArray fragments=delta.optJSONArray("tool_calls");
            if(fragments!=null)for(int i=0;i<fragments.length();i++) {
                JSONObject part=fragments.optJSONObject(i);
                if(part==null || !(part.opt("index") instanceof Integer) || !"function".equals(part.optString("type","function")))
                    throw new Problem("模型返回了无法识别的工具片段");
                int index=part.optInt("index",-1);
                if(index<0 || index>=32)throw new Problem("本轮工具数量超出上限");
                Call call=calls.get(index);if(call==null){call=new Call();calls.put(index,call);}
                Object id=part.opt("id");
                if(id instanceof String && !((String)id).isEmpty()) {
                    if(!call.id.isEmpty() && !call.id.equals(id))throw new Problem("工具调用编号不一致");
                    call.id=(String)id;
                }
                JSONObject fn=part.optJSONObject("function");
                if(fn!=null){
                    if(fn.has("arguments") && !(fn.opt("arguments") instanceof String))throw new Problem("工具参数须为 JSON 字符串");
                    if(fn.opt("name") instanceof String)call.name+=fn.optString("name");
                    if(fn.opt("arguments") instanceof String)call.args.append(fn.optString("arguments"));
                }
                if(call.name.length()>64 || call.args.length()>MAX_LINE)throw new Problem("工具参数超出上限");
            }
        }
        if(choice.opt("finish_reason") instanceof String)finish=choice.optString("finish_reason");
    }
    private void complete() throws Exception {
        if(finish.equals("length"))throw new Problem("模型达到输出上限，请缩短任务");
        if(!(calls.isEmpty()?finish.equals("stop"):finish.equals("tool_calls")))throw new Problem("聊天接口未正常完成，未提交工具操作");
        if(message==null && calls.isEmpty())throw new Problem("聊天接口没有返回可用的正文或工具调用");
        Set<String> ids=new HashSet<>(), requests=new HashSet<>();JSONArray ready=new JSONArray();
        // Validate the entire batch before any tool call is made visible to ACP.
        for(Map.Entry<Integer,Call> entry:calls.entrySet()) {
            Call call=entry.getValue();Tool tool=tools.get(call.name);
            if(tool==null || call.id.trim().isEmpty() || call.id.length()>256 || !ids.add(call.id))throw new Problem("模型返回了未知或重复的工具调用");
            String args=call.args.toString();
            new JsonCheck(args).object();
            if(!requests.add(call.name+"\n"+args.trim()))throw new Problem("同一批次重复提交了相同的工具和参数");
            JSONObject item=new JSONObject().put("type",tool.custom?"custom_tool_call":"function_call").put("id","fc_"+uid+"_"+entry.getKey())
                    .put("status","completed").put("name",tool.name).put("call_id",call.id);
            if(!tool.scope.isEmpty())item.put("namespace",tool.scope);
            if(tool.custom) {
                JSONObject parsed=new JSONObject(args);
                if(parsed.length()!=1 || !(parsed.opt("input") instanceof String))throw new Problem("自定义工具需要且只接受一个 input 文本字段");
                item.put("input",parsed.getString("input"));
            } else item.put("arguments",args);
            ready.put(item);
        }
        if(message!=null){
            JSONObject part=new JSONObject().put("type","output_text").put("text",text.toString()).put("annotations",new JSONArray());
            message.put("status","completed").put("content",new JSONArray().put(part));
            items.put(message);
            event("output_item.done",new JSONObject().put("item",message).put("output_index",0));
        }
        for(int i=0;i<ready.length();i++) {
            JSONObject item=ready.optJSONObject(i);int index=items.length();
            event("output_item.added",new JSONObject().put("item",item).put("output_index",index));
            event("output_item.done",new JSONObject().put("item",item).put("output_index",index));items.put(item);
        }
        event("completed",new JSONObject().put("response",reply("completed")));
    }
    private String line(BufferedReader reader) throws IOException {
        StringBuilder buffer=new StringBuilder();
        for(;;){
            int ch=reader.read();
            if(ch==-1)return buffer.length()==0?null:buffer.toString();
            if(++received>MAX_STREAM || buffer.length()>MAX_LINE)throw new Problem("聊天接口的响应超过上限");
            if(ch=='\n')return buffer.toString();
            if(ch!='\r')buffer.append((char)ch);
        }
    }
    void stream(InputStream input,OutputStream output) throws Exception {
        this.output=output;
        BufferedReader reader=new BufferedReader(new InputStreamReader(input,StandardCharsets.UTF_8));
        event("created",new JSONObject().put("response",reply("in_progress")));
        String line;
        while((line=line(reader))!=null){
            if(!line.startsWith("data:"))continue;
            String data=line.substring(5).trim();
            if(data.equals("[DONE]"))break;
            if(!data.isEmpty()) {
                new JsonCheck(data).object();
                chunk(new JSONObject(data));
            }
            if(!finish.isEmpty())break;
        }
        complete();
    }
}
