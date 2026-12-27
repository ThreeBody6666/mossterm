package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure-Java state for MossTerm's Hive Mode.  The class owns only scheduling/accounting state:
 * it never starts a process and never touches Android.  All counters are checked and changed
 * under this object's monitor so a dispatcher cannot race the round/hop guard.
 */
public final class HiveCoordinator {
    public static final int MAX_SEATS = 4;
    public static final int DEFAULT_MAX_ROUNDS = 12;
    public static final int MAX_HOPS = 3;
    public static final int MAX_BOARD_ITEMS = 32;

    private static final Pattern SEAT_ID = Pattern.compile("[A-Za-z0-9_-]{1,32}");
    private static final Pattern PATH_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern MENTION = Pattern.compile("@([A-Za-z0-9_-]{1,32}|反重力|全员)");

    private boolean active;
    private String hiveId = "";
    private String chair = "user";
    private String goal = "";
    private int maxRounds = DEFAULT_MAX_ROUNDS;
    private int roundsUsed;
    private int maxHops = MAX_HOPS;
    private int currentHops;
    private boolean paused;
    private JSONArray board;
    private int boardRevision;
    private JSONArray boardArray() { if (board == null) board = new JSONArray(); return board; }
    private final Map<String, Seat> seats = new LinkedHashMap<String, Seat>();

    private int dispatchSeq;
    private String lastDispatchId = "";
    private int lastDispatchRounds;
    private int lastDispatchHops;
    private boolean lastDispatchRolled;

    public static final class Seat {
        public final String seatId;
        public final String engine;
        public final String label;
        public final String role;
        public final String connectionId;
        public final String cwd;
        public final String worktree;
        public boolean busy;
        public String status = "idle";

        Seat(String seatId, String engine, String label, String role, String connectionId, String cwd, String worktree) {
            this.seatId = seatId;
            this.engine = engine;
            this.label = label;
            this.role = role;
            this.connectionId = connectionId;
            this.cwd = cwd;
            this.worktree = worktree;
        }

        JSONObject json() {
            JSONObject o = new JSONObject();
            try {
                o.put("seatId", seatId);
                o.put("engine", engine);
                o.put("label", label);
                o.put("role", role);
                o.put("connectionId", connectionId);
                o.put("cwd", cwd);
                o.put("worktree", worktree);
                o.put("busy", busy);
                o.put("status", status);
            } catch (Exception ignored) {}
            return o;
        }
    }

    private static String failure(String error) {
        JSONObject o = new JSONObject();
        try { o.put("ok", false).put("error", error == null ? "" : error); }
        catch (Exception ignored) {}
        return o.toString();
    }

    private String dispatchFailure(String error) {
        JSONObject o = new JSONObject();
        try { o.put("ok", false).put("dispatchId", "").put("roundsUsed", roundsUsed)
                .put("currentHops", currentHops).put("error", error == null ? "" : error); }
        catch (Exception ignored) {}
        return o.toString();
    }

    private static String okObject(JSONObject o) {
        try { if (!o.has("error")) o.put("error", ""); }
        catch (Exception ignored) {}
        return o.toString();
    }

    private static boolean validSeatId(String value) {
        return value != null && SEAT_ID.matcher(value).matches();
    }

    /** Start a new room, discarding all previous seats/tasks/dispatch accounting. */
    public synchronized String init(String goal, int maxRounds) {
        this.active = true;
        this.hiveId = "hive-" + System.currentTimeMillis();
        this.chair = "user";
        this.goal = goal == null ? "" : goal;
        this.maxRounds = maxRounds > 0 ? maxRounds : DEFAULT_MAX_ROUNDS;
        this.roundsUsed = 0;
        this.maxHops = MAX_HOPS;
        this.currentHops = 0;
        this.paused = false;
        this.board = new JSONArray();
        this.boardRevision = 0;
        this.seats.clear();
        this.dispatchSeq = 0;
        this.lastDispatchId = "";
        this.lastDispatchRolled = false;
        return stateJson();
    }

    public synchronized void close() {
        active = false;
        hiveId = "";
        chair = "user";
        goal = "";
        roundsUsed = 0;
        currentHops = 0;
        paused = false;
        board = new JSONArray();
        boardRevision = 0;
        seats.clear();
        dispatchSeq = 0;
        lastDispatchId = "";
        lastDispatchRolled = false;
    }

    public synchronized String addSeat(String seatId, String engine, String label, String role,
                                       String connectionId, String cwd, String worktree) {
        try {
            JSONObject o = new JSONObject();
            if (!active) return failure("蜂巢尚未初始化");
            if (!validSeatId(seatId)) return failure("席位 ID 只能使用 1-32 位字母、数字、下划线或连字符");
            if (seats.containsKey(seatId)) return failure("席位 ID 已存在");
            if (seats.size() >= MAX_SEATS) return failure("席位已满（最多 " + MAX_SEATS + " 个）");
            String normalizedRole = role == null || role.isEmpty() ? "member" : role;
            if (!("member".equals(normalizedRole) || "writer".equals(normalizedRole) || "reviewer".equals(normalizedRole)))
                return failure("role 必须是 member、writer 或 reviewer");
            if (engine == null || engine.isEmpty()) return failure("engine 不能为空");
            if (connectionId == null || connectionId.isEmpty()) return failure("connectionId 不能为空");
            Seat seat = new Seat(seatId, engine, label == null ? "" : label, normalizedRole,
                    connectionId, cwd == null ? "" : cwd, worktree == null ? "" : worktree);
            seats.put(seatId, seat);
            o.put("ok", true);
            o.put("seat", seat.json());
            return okObject(o);
        } catch (Exception e) { return failure("无法添加席位"); }
    }

    public synchronized String removeSeat(String seatId) {
        try {
            JSONObject o = new JSONObject();
            if (!validSeatId(seatId) || !seats.containsKey(seatId)) { o.put("ok", false); return okObject(o); }
            seats.remove(seatId);
            if (seatId.equals(chair)) chair = "user";
            o.put("ok", true);
            return okObject(o);
        } catch (Exception e) { return failure("无法移除席位"); }
    }

    public synchronized String setChair(String chair) {
        try {
            JSONObject o = new JSONObject();
            if (!("user".equals(chair) || seats.containsKey(chair))) {
                o.put("ok", false).put("chair", this.chair).put("error", "只能设为 user 或已存在的 seatId");
                return o.toString();
            }
            this.chair = chair;
            o.put("ok", true).put("chair", chair);
            return okObject(o);
        } catch (Exception e) { return failure("无法切换指挥权"); }
    }

    public synchronized String setPaused(boolean paused) {
        try {
            JSONObject o = new JSONObject();
            this.paused = paused;
            o.put("ok", true).put("paused", paused);
            return okObject(o);
        } catch (Exception e) { return failure("无法暂停"); }
    }

    /**
     * Atomically validate and reserve one dispatch.  A manual user dispatch resets the hop chain;
     * every accepted dispatch consumes one round, and an auto hop also consumes one hop.
     */
    public synchronized String dispatch(String fromId, String toSeatId, boolean isAutoHop) {
        try {
            JSONObject o = new JSONObject();
            if (!active) return dispatchFailure("蜂巢尚未初始化");
            if (isAutoHop && paused) return dispatchFailure("蜂巢已暂停");
            if (toSeatId == null || !seats.containsKey(toSeatId)) return dispatchFailure("目标席位不存在");
            if (fromId == null || fromId.equals(toSeatId)) return dispatchFailure("不能向自己派发");
            if (!("user".equals(fromId) || fromId.equals(chair))) return dispatchFailure("只有用户或当前指挥席可以派发");
            if (!"user".equals(fromId) && isAutoHop && currentHops >= maxHops) return dispatchFailure("自动跳数已达上限");
            if (roundsUsed >= maxRounds) return dispatchFailure("轮次已达上限");
            int beforeRounds = roundsUsed;
            int beforeHops = currentHops;
            roundsUsed++;
            if ("user".equals(fromId)) currentHops = 0;
            else if (isAutoHop) currentHops++;
            dispatchSeq++;
            lastDispatchId = "dispatch-" + dispatchSeq;
            lastDispatchRounds = beforeRounds;
            lastDispatchHops = beforeHops;
            lastDispatchRolled = false;
            o.put("ok", true).put("dispatchId", lastDispatchId)
                    .put("roundsUsed", roundsUsed).put("currentHops", currentHops);
            return okObject(o);
        } catch (Exception e) { return dispatchFailure("派发失败"); }
    }

    public synchronized String rollback(String dispatchId) {
        try {
            JSONObject o = new JSONObject();
            if (dispatchId == null || !dispatchId.equals(lastDispatchId) || lastDispatchRolled) {
                o.put("ok", false).put("error", "只能回退最近一次未回滚的派发");
                return o.toString();
            }
            roundsUsed = lastDispatchRounds;
            currentHops = lastDispatchHops;
            lastDispatchRolled = true;
            o.put("ok", true).put("roundsUsed", roundsUsed).put("currentHops", currentHops);
            return okObject(o);
        } catch (Exception e) { return failure("回退失败"); }
    }

    public synchronized String updateBoard(int expectedRevision, String tasksJson) {
        try {
            JSONObject o = new JSONObject();
            if (expectedRevision != boardRevision) {
                o.put("ok", false).put("revision", boardRevision).put("board", boardArray())
                        .put("error", "boardRevision 已变化，请重新读取");
                return o.toString();
            }
            JSONArray tasks;
            try { tasks = new JSONArray(tasksJson == null ? "" : tasksJson); }
            catch (Exception bad) { return failure("任务板必须是 JSON 数组"); }
            if (tasks.length() > MAX_BOARD_ITEMS) return failure("任务板最多 " + MAX_BOARD_ITEMS + " 项");
            board = tasks;
            boardRevision++;
            o.put("ok", true).put("revision", boardRevision).put("board", board);
            return okObject(o);
        } catch (Exception e) { return failure("任务板更新失败"); }
    }

    /**
     * Return canonical mention targets in text order: codex, antigravity, all, or a seatId.
     * Aliases: @反重力 -> antigravity; @全员 -> all. Duplicates collapse.
     */
    public static List<String> parseMentions(String text) {
        LinkedHashSet<String> out = new LinkedHashSet<String>();
        if (text == null) return new ArrayList<String>();
        Matcher m = MENTION.matcher(text);
        while (m.find()) {
            String raw = m.group(1);
            if ("反重力".equals(raw)) out.add("antigravity");
            else if ("全员".equals(raw)) out.add("all");
            else out.add(raw);
        }
        return new ArrayList<String>(out);
    }

    /** Validate both path components and return the guest path, or null when invalid. */
    public static String worktreePath(String hiveId, String seatId) {
        if (hiveId == null || seatId == null) return null;
        if (!PATH_ID.matcher(hiveId).matches() || !PATH_ID.matcher(seatId).matches()) return null;
        return "/root/worktrees/" + hiveId + "/" + seatId;
    }

    public synchronized String stateJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("hiveId", hiveId);
            o.put("active", active);
            o.put("chair", chair);
            o.put("goal", goal);
            o.put("maxRounds", maxRounds);
            o.put("roundsUsed", roundsUsed);
            o.put("maxHops", maxHops);
            o.put("currentHops", currentHops);
            o.put("paused", paused);
            o.put("board", boardArray());
            o.put("boardRevision", boardRevision);
            JSONArray list = new JSONArray();
            for (Seat s : seats.values()) list.put(s.json());
            o.put("seats", list);
        } catch (Exception ignored) {}
        return o.toString();
    }
}
