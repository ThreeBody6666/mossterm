package org.json;

import java.util.LinkedHashMap;
import java.util.Map;

public class JSONObject {
    private final Map<String, Object> map = new LinkedHashMap<String, Object>();
    public JSONObject() {}
    public JSONObject(String ignored) {}
    public JSONObject put(String key, Object value) { map.put(key, value); return this; }
    public boolean has(String key) { return map.containsKey(key); }
    public int length() { return map.size(); }
    public Object opt(String key) { return map.get(key); }
    public Object get(String key) { return map.get(key); }
    public String optString(String key) { return optString(key, ""); }
    public String optString(String key, String fallback) {
        Object o = map.get(key);
        return o == null ? fallback : String.valueOf(o);
    }
    public JSONObject optJSONObject(String key) {
        Object o = map.get(key);
        return o instanceof JSONObject ? (JSONObject) o : null;
    }
    public JSONArray optJSONArray(String key) {
        Object o = map.get(key);
        return o instanceof JSONArray ? (JSONArray) o : null;
    }
    public String getString(String key) { return String.valueOf(map.get(key)); }
    public int getInt(String key) { return ((Number) map.get(key)).intValue(); }
    public int optInt(String key, int fallback) {
        Object o = map.get(key);
        return o instanceof Number ? ((Number) o).intValue() : fallback;
    }
    public static String quote(String s) {
        if (s == null) return "null";
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
    public String toString() { return map.toString(); }
}
