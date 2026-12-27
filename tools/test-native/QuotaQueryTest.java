package com.codexmobile.terminalapp;

import org.json.JSONObject;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** QuotaQuery 独立 JVM 单元测试（不联网、不读取真实凭据）。 */
public final class QuotaQueryTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    public static void main(String[] args) throws Exception {
        // 1. Codex 正常解析（5 小时 + 7 天 + Team 套餐 + 积分）
        String codexRpc = "{\"id\":2,\"result\":{\"rateLimits\":{\"planType\":\"team\","
                + "\"primary\":{\"usedPercent\":28,\"windowDurationMins\":300,\"resetsAt\":1800000000},"
                + "\"secondary\":{\"usedPercent\":14,\"windowDurationMins\":10080,\"resetsAt\":1800500000},"
                + "\"credits\":{\"hasCredits\":true,\"unlimited\":false,\"balance\":\"12.5\"}}}}";
        JSONObject parsed = new JSONObject(QuotaQuery.parseCodexRpcResponse(new JSONObject(codexRpc)));
        check(parsed.getBoolean("ok") && "codex".equals(parsed.getString("engine")), "Codex 额度解析 ok");
        check("Team".equals(parsed.getString("plan")), "Codex 套餐识别为 Team");
        check(parsed.getString("credits").contains("12.5"), "Codex 积分余额保留");
        check(parsed.getJSONArray("items").length() == 2, "Codex 解析主/副两个额度窗口");
        JSONObject w1 = parsed.getJSONArray("items").getJSONObject(0);
        check("5 小时额度".equals(w1.getString("label")) && w1.getInt("remaining") == 72 && w1.getInt("used") == 28,
                "5 小时窗口换算正确");
        JSONObject w2 = parsed.getJSONArray("items").getJSONObject(1);
        check("7 天额度".equals(w2.getString("label")) && w2.getInt("remaining") == 86, "7 天窗口换算正确");

        // 2. Codex 未登录错误分类
        String codexAuthErr = "{\"id\":2,\"error\":{\"code\":-32600,\"message\":\"codex account authentication required to read rate limits\"}}";
        JSONObject authParsed = new JSONObject(QuotaQuery.parseCodexRpcResponse(new JSONObject(codexAuthErr)));
        check(!authParsed.getBoolean("ok") && authParsed.optBoolean("auth"), "Codex 未登录返回 auth:true");

        // 3. Antigravity JSON 解析（过滤邮箱，保留模型剩余比例与重置时间）
        String agyJson = "{\"plan\":\"Pro\",\"email\":\"secret@example.com\",\"remaining_credits\":420,"
                + "\"models\":[{\"displayName\":\"Gemini Pro\",\"remaining_fraction\":0.85,\"reset_time\":\"2026-12-27T18:00:00Z\"},"
                + "{\"displayName\":\"Gemini Flash\",\"remaining_percentage\":40}]}";
        JSONObject agyParsed = new JSONObject(QuotaQuery.parseAntigravityOutput(0, agyJson, ""));
        check(agyParsed.getBoolean("ok") && "antigravity".equals(agyParsed.getString("engine")), "Antigravity JSON 额度解析 ok");
        check("Pro".equals(agyParsed.getString("plan")) && agyParsed.getString("credits").contains("420"), "Antigravity 套餐与积分提取正确");
        check(agyParsed.getJSONArray("items").length() == 2
                && agyParsed.getJSONArray("items").getJSONObject(0).getInt("remaining") == 85
                && agyParsed.getJSONArray("items").getJSONObject(1).getInt("remaining") == 40,
                "Antigravity 模型比例解析正确");
        check(!agyParsed.toString().contains("secret@example.com"), "Antigravity 结果不包含邮箱");

        // 3b. Antigravity 嵌套 quotaSummary.groups（真机空白卡片的回归）
        String agyNested = "{\"email\":\"secret@example.com\",\"plan\":\"Pro\",\"available_credits\":42,"
                + "\"quotaSummary\":{\"groups\":["
                + "{\"groupName\":\"Claude\",\"remaining_percentage\":73,\"quota_reset_time\":\"1790000000\"},"
                + "{\"groupName\":\"Gemini\",\"min_remaining_quota_percent\":55}]}}";
        JSONObject nested = new JSONObject(QuotaQuery.parseAntigravityOutput(0, agyNested, ""));
        check(nested.getBoolean("ok") && "antigravity".equals(nested.getString("engine")), "Antigravity 嵌套 JSON 解析 ok");
        check(nested.getJSONArray("items").length() == 2
                && "Claude".equals(nested.getJSONArray("items").getJSONObject(0).getString("label"))
                && nested.getJSONArray("items").getJSONObject(0).getInt("remaining") == 73
                && nested.getJSONArray("items").getJSONObject(0).has("resetAt")
                && nested.getJSONArray("items").getJSONObject(1).getInt("remaining") == 55,
                "quotaSummary.groups 递归提取 groupName/remaining_percentage/quota_reset_time");
        check("Pro".equals(nested.getString("plan")) && nested.getString("credits").contains("42")
                && !nested.toString().contains("secret@example.com"), "嵌套 JSON 的 plan/credits 递归提取且不泄邮箱");
        String agyEmpty = "{\"email\":\"secret@example.com\",\"quotaSummary\":{\"groups\":[]}}";
        JSONObject empty = new JSONObject(QuotaQuery.parseAntigravityOutput(0, agyEmpty, ""));
        check(empty.getBoolean("ok") && empty.getJSONArray("items").length() == 0
                && empty.getString("note").contains("Antigravity")
                && !empty.toString().contains("secret@example.com"), "Antigravity 无细项时返回明确 note 不是空卡片");

        // 4. Antigravity 纯文本回退（脱敏过滤邮箱与 token）
        String agyText = "Account: secret@example.com\nBearer tok123\nGemini Pro: 90% remaining\nResets in 2h";
        JSONObject agyFallback = new JSONObject(QuotaQuery.parseAntigravityOutput(0, agyText, ""));
        check(agyFallback.getBoolean("ok") && agyFallback.getJSONArray("lines").length() == 2
                && !agyFallback.toString().contains("secret@example.com")
                && !agyFallback.toString().contains("tok123"), "Antigravity 纯文本回退脱敏正确");

        // 5. Antigravity 未登录错误
        JSONObject agyAuth = new JSONObject(QuotaQuery.parseAntigravityOutput(1, "", "Error: not logged in"));
        check(!agyAuth.getBoolean("ok") && agyAuth.optBoolean("auth"), "Antigravity 未登录返回 auth:true");

        // 6. 端到端模拟 Codex app-server 握手 + 查询 + 并发 busy 防护
        String fakeCodex = "while IFS= read -r line; do "
                + "case \"$line\" in "
                + "*initialize\\\"*) echo '{\"id\":1,\"result\":{}}' ;; "
                + "*rateLimits/read*) echo '" + codexRpc + "'; break ;; "
                + "esac; done";
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> res = new AtomicReference<>();
        QuotaQuery qq = new QuotaQuery(
                eng -> new ProcessBuilder("bash", "-c", fakeCodex).start(),
                json -> { res.set(json); latch.countDown(); });
        check("unsupported".equals(qq.start("direct")), "不支持的引擎返回 unsupported");
        check("started".equals(qq.start("codex")), "Codex 额度查询启动返回 started");
        check(latch.await(5, TimeUnit.SECONDS), "模拟 app-server 额度回调到达");
        JSONObject live = new JSONObject(res.get());
        check(live.getBoolean("ok") && "Team".equals(live.getString("plan")), "端到端模拟 Codex 额度成功");

        // 7. 超时保护
        CountDownLatch toLatch = new CountDownLatch(1);
        AtomicReference<String> toRes = new AtomicReference<>();
        QuotaQuery qqTo = new QuotaQuery(
                eng -> new ProcessBuilder("/bin/sh", "-c", "sleep 5").start(),
                json -> { toRes.set(json); toLatch.countDown(); }, 220);
        check("started".equals(qqTo.start("antigravity")), "超时用例启动");
        check("busy".equals(qqTo.start("antigravity")), "进行中重复查询返回 busy");
        check(toLatch.await(5, TimeUnit.SECONDS) && toRes.get().contains("超时"), "超时自动结束并回报错误");
    }
}
