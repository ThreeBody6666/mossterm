package com.codexmobile.terminalapp;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

import com.codexmobile.terminalapp.CodexShellXX.AcpSession;

/** Pure-JVM coverage for Hive Mode scheduling and the multi-session registry. */
public final class HiveCoordinatorTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    static JSONObject parse(String json) throws Exception { return new JSONObject(json); }

    static void coordinatorTests() throws Exception {
        HiveCoordinator c = new HiveCoordinator();
        check(!parse(c.stateJson()).optBoolean("active"), "未初始化时蜂巢不活跃");
        JSONObject s = parse(c.init("完成蜂巢测试", 12));
        check(s.optBoolean("active") && "user".equals(s.optString("chair")) &&
                s.optInt("maxRounds") == 12 && s.optInt("maxHops") == 3 &&
                s.optInt("roundsUsed") == 0 && s.optInt("currentHops") == 0 &&
                !s.optBoolean("paused") && s.optString("hiveId").startsWith("hive-"),
                "init 重置蜂巢状态并生成 hiveId");
        check(s.optJSONArray("seats").length() == 0 && s.optInt("boardRevision") == 0, "init 清空席位和任务板");

        JSONObject a = parse(c.addSeat("seat-a", "codex", "写手", "writer", "conn-a", "/root/a", ""));
        check(a.optBoolean("ok") && "seat-a".equals(a.optJSONObject("seat").optString("seatId")) &&
                "writer".equals(a.optJSONObject("seat").optString("role")) &&
                !a.optJSONObject("seat").optBoolean("busy") &&
                "idle".equals(a.optJSONObject("seat").optString("status")),
                "addSeat 返回完整 Seat 结构，默认 busy=false/status=idle");
        check(parse(c.addSeat("seat-a", "codex", "重复", "member", "conn-x", "/root", "")).optBoolean("ok") == false, "重复 seatId 被拒绝");
        check(parse(c.addSeat("../bad", "codex", "坏", "member", "conn-x", "/root", "")).optBoolean("ok") == false, "非法 seatId 被拒绝");
        c.addSeat("seat-b", "antigravity", "审稿", "reviewer", "conn-b", "/root/b", "");
        c.addSeat("seat-c", "codex", "成员", "member", "conn-c", "/root/c", "");
        c.addSeat("seat-d", "codex", "成员2", "member", "conn-d", "/root/d", "");
        check(parse(c.addSeat("seat-e", "codex", "第五席", "member", "conn-e", "/root/e", "")).optBoolean("ok") == false,
                "MAX_SEATS=4 后拒绝第 5 个席位");
        check(HiveCoordinator.MAX_SEATS == 4 && HiveCoordinator.DEFAULT_MAX_ROUNDS == 12 &&
                HiveCoordinator.MAX_HOPS == 3, "HiveCoordinator 常量符合契约");

        check(parse(c.setChair("seat-a")).optBoolean("ok") && "seat-a".equals(parse(c.stateJson()).optString("chair")),
                "setChair 允许已存在 seatId");
        check(!parse(c.setChair("none")).optBoolean("ok"), "setChair 拒绝未知 seatId");
        check(parse(c.setChair("user")).optString("chair").equals("user"), "setChair 允许 user");

        JSONObject b = parse(c.updateBoard(0, "[\"任务1\",\"任务2\"]"));
        check(b.optBoolean("ok") && b.optInt("revision") == 1 && b.optJSONArray("board").length() == 2,
                "updateBoard 以 CAS revision=0 成功并递增 revision");
        check(!parse(c.updateBoard(0, "[]")).optBoolean("ok") &&
                parse(c.stateJson()).optInt("boardRevision") == 1, "updateBoard 旧 revision 被拒绝");
        JSONArray tooMany = new JSONArray();
        for (int i = 0; i < 33; i++) tooMany.put("t" + i);
        check(!parse(c.updateBoard(1, tooMany.toString())).optBoolean("ok"), "updateBoard 拒绝超过 32 项");
        check(parse(c.updateBoard(1, "not-json")).optBoolean("ok") == false, "updateBoard 拒绝非 JSON");

        HiveCoordinator d = new HiveCoordinator();
        d.init("派发", 12);
        d.addSeat("a", "codex", "A", "member", "conn-a", "/root", "");
        d.addSeat("b", "codex", "B", "member", "conn-b", "/root", "");
        JSONObject m = parse(d.dispatch("user", "a", false));
        check(m.optBoolean("ok") && m.optInt("roundsUsed") == 1 && m.optInt("currentHops") == 0 &&
                !m.optString("dispatchId").isEmpty(), "用户派发重置 currentHops 并消耗一轮");
        check(!parse(d.dispatch("a", "b", false)).optBoolean("ok"), "非 chair 席位不能派发");
        d.setChair("a");
        JSONObject h1 = parse(d.dispatch("a", "b", true));
        JSONObject h2 = parse(d.dispatch("a", "b", true));
        JSONObject h3 = parse(d.dispatch("a", "b", true));
        check(h1.optBoolean("ok") && h1.optInt("currentHops") == 1 && h2.optInt("currentHops") == 2 &&
                h3.optInt("currentHops") == 3, "自动跳逐次递增 currentHops");
        check(!parse(d.dispatch("a", "b", true)).optBoolean("ok"), "currentHops 达到 maxHops 后停止自动跳");
        check(!parse(d.dispatch("a", "a", true)).optBoolean("ok"), "禁止自派");
        d.setPaused(true); check(!parse(d.dispatch("a", "b", true)).optBoolean("ok"), "paused 拒绝自动跳");
        check(parse(d.dispatch("user", "a", false)).optBoolean("ok"), "用户派发仍可在暂停时手动发起");
        d.setPaused(false);
        String lastId = parse(d.stateJson()).optString("boardRevision"); // just read a field for no NPE
        JSONObject rb = parse(d.rollback(h1.optString("dispatchId")));
        check(!rb.optBoolean("ok"), "不是最近一次派发的 dispatchId 不能回滚");

        HiveCoordinator e = new HiveCoordinator();
        e.init("轮次上限", 2);
        e.addSeat("a", "codex", "A", "member", "conn-a", "/root", "");
        check(parse(e.dispatch("user", "a", false)).optBoolean("ok") &&
                parse(e.dispatch("user", "a", false)).optBoolean("ok") &&
                !parse(e.dispatch("user", "a", false)).optBoolean("ok"), "roundsUsed 达到 maxRounds 后拒绝派发");
        HiveCoordinator f = new HiveCoordinator();
        f.init("回滚", 12); f.addSeat("a", "codex", "A", "member", "conn-a", "/root", "");
        JSONObject one = parse(f.dispatch("user", "a", false));
        JSONObject back = parse(f.rollback(one.optString("dispatchId")));
        check(back.optBoolean("ok") && back.optInt("roundsUsed") == 0 && back.optInt("currentHops") == 0,
                "rollback 只回退最近一次未回滚派发");
        check(!parse(f.rollback(one.optString("dispatchId"))).optBoolean("ok"), "同一派发不能重复回滚");

        List<String> mentions = HiveCoordinator.parseMentions("@codex @antigravity @反重力 @全员 @seat-1 @codex");
        check(mentions.contains("codex") && mentions.contains("antigravity") && mentions.contains("all") &&
                mentions.contains("seat-1") && mentions.size() == 4, "parseMentions 识别别名、seatId 并去重");
        check(HiveCoordinator.parseMentions(null).isEmpty() && HiveCoordinator.parseMentions("无提及").isEmpty(),
                "parseMentions 对空/null 安全");
        check("/root/worktrees/hive-1/seat-a".equals(HiveCoordinator.worktreePath("hive-1", "seat-a")),
                "worktreePath 生成合法路径");
        check(HiveCoordinator.worktreePath("../x", "a") == null && HiveCoordinator.worktreePath("hive", "a/b") == null &&
                HiveCoordinator.worktreePath(".hidden", "a") == null, "worktreePath 拒绝越界/斜杠/点开头");
    }

    static class FakeSession extends AcpSession {
        int cancelCalls, stopCalls;
        FakeSession() { super(null, "test", null, null, null); }
        @Override String cancel() { cancelCalls++; return busy ? "sent" : "noop"; }
        @Override void stop() { stopCalls++; closed = true; }
    }

    static int stateCountWithConnection(String json, String connectionId) throws Exception {
        JSONArray arr = new JSONArray(json);
        int n = 0;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && connectionId.equals(o.optString("connectionId"))) n++;
        }
        return n;
    }

    static void sessionRegistryTests() throws Exception {
        CodexShellXX.sSessions.clear();
        CodexShellXX.sAcp = null;
        FakeSession a = new FakeSession(), b = new FakeSession();
        a.engine = "codex"; a.cwd = "/root/a"; a.ready = true; a.busy = true;
        b.engine = "antigravity"; b.cwd = "/root/b"; b.ready = true; b.busy = true;
        CodexShellXX.sSessions.put(a.connectionId, a);
        CodexShellXX.sSessions.put(b.connectionId, b);
        CodexShellXX.sAcp = a;
        check(CodexShellXX.sessionSnapshot().size() == 2 && CodexShellXX.isLiveSession(a) &&
                CodexShellXX.lookupSession(b.connectionId) == b, "SessionRegistry 按 connectionId 索引两个独立会话");
        String states = CodexShellXX.sessionsStateJson();
        check(stateCountWithConnection(states, a.connectionId) == 1 &&
                stateCountWithConnection(states, b.connectionId) == 1, "acpSessions 返回全部活跃会话状态");
        check(states.contains("\"focused\":true") && states.contains("\"focused\":false"), "acpSessions 标记 focused 会话");
        check("sent".equals(CodexShellXX.lookupSession(a.connectionId).cancel()) && a.cancelCalls == 1 &&
                b.cancelCalls == 0 && b.busy, "单席取消只影响指定会话，不误伤另一席");
        check(CodexShellXX.sessionState(b, true).contains("\"busy\":true"), "另一席状态保持 busy");

        MobileChannel channel = new MobileChannel("hivechan", "Hive", "https://example.invalid/v1", "model", "key", "responses");
        a.channel = channel; b.channel = channel; a.busy = false; b.busy = false;
        CodexShellXX.channelKeys.put("hivechan", "key");
        List<AcpSession> detached = CodexShellXX.replaceKeyAll("hivechan", "newkey");
        check(detached.size() == 2 && CodexShellXX.sSessions.isEmpty() && CodexShellXX.sAcp == null &&
                "newkey".equals(CodexShellXX.channelKeys.get("hivechan")), "换渠道密钥 detach 该渠道全部会话");
        CodexShellXX.channelKeys.remove("hivechan");

        CodexShellXX.sSessions.put(a.connectionId, a);
        CodexShellXX.sSessions.put(b.connectionId, b);
        CodexShellXX.sAcp = a;
        a.busy = true; b.busy = false;
        boolean rejected = false;
        try { CodexShellXX.replaceKeyAll("hivechan", "third"); }
        catch (IllegalStateException expected) { rejected = true; }
        check(rejected && CodexShellXX.sSessions.size() == 2, "有会话正在运行时换密钥被拒绝且不改变 registry");
        a.busy = false;
        CodexShellXX.channelKeys.remove("hivechan");
        CodexShellXX.sSessions.clear();
        CodexShellXX.sAcp = null;
    }

    public static void main(String[] args) throws Exception {
        coordinatorTests();
        sessionRegistryTests();
        System.out.println("HiveCoordinatorTest ALL PASS");
    }
}
