package org.json;

import java.util.ArrayList;
import java.util.List;

public class JSONArray {
    private final List<Object> list = new ArrayList<Object>();
    public JSONArray() {}
    public JSONArray(String source) {
        if (source == null) return;
        String t = source.trim();
        if (t.startsWith("[") && t.endsWith("]")) {
            String body = t.substring(1, t.length() - 1).trim();
            if (!body.isEmpty()) {
                for (String part : body.split(",")) {
                    String v = part.trim();
                    if (v.length() >= 2 && v.startsWith("\"") && v.endsWith("\"")) v = v.substring(1, v.length() - 1);
                    list.add(v);
                }
            }
        }
    }
    public JSONArray put(Object value) { list.add(value); return this; }
    public int length() { return list.size(); }
    public String optString(int index, String fallback) {
        Object o = index >= 0 && index < list.size() ? list.get(index) : null;
        return o == null ? fallback : String.valueOf(o);
    }
    public String optString(int index) { return optString(index, ""); }
    public JSONObject optJSONObject(int index) {
        Object o = index >= 0 && index < list.size() ? list.get(index) : null;
        return o instanceof JSONObject ? (JSONObject) o : null;
    }
    public String toString() { return list.toString(); }
}
