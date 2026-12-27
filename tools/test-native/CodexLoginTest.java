package com.codexmobile.terminalapp;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/** CodexLogin 的独立 JVM 测试（只用本地 bash 假 CLI，不真实登录、不联网）。 */
public final class CodexLoginTest {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        System.out.println("PASS  " + name);
    }

    static int countThreads(String part) {
        int n = 0;
        for (Thread t : Thread.getAllStackTraces().keySet()) {
            if (t.isAlive() && t.getName() != null && t.getName().contains(part)) n++;
        }
        return n;
    }

    static final String OAUTH_URL = "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_test&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback";
    static final String DEVICE_URL = "https://auth.openai.com/codex/device";

    public static void main(String[] args) throws Exception {
        // URL 校验
        check(CodexLogin.isOpenAiAuthUrl(OAUTH_URL), "接受 auth.openai.com 的 OAuth 授权 URL");
        check(CodexLogin.isOpenAiAuthUrl(DEVICE_URL), "接受 auth.openai.com 的设备码 URL");
        check(CodexLogin.isOpenAiAuthUrl("https://auth.openai.com:443/oauth/authorize?x=1"), "允许默认 443 端口");
        check(!CodexLogin.isOpenAiAuthUrl(OAUTH_URL.replace("https:", "http:")), "拒绝 http");
        check(!CodexLogin.isOpenAiAuthUrl("https://auth.openai.com.evil.com/oauth/authorize?x=1"), "拒绝仿冒域");
        check(!CodexLogin.isOpenAiAuthUrl("https://user@auth.openai.com/oauth/authorize?x=1"), "拒绝带 userinfo");
        check(!CodexLogin.isOpenAiAuthUrl("https://auth.openai.com:8443/oauth/authorize?x=1"), "拒绝非默认端口");
        check(!CodexLogin.isOpenAiAuthUrl("https://auth.openai.com/other"), "拒绝非授权路径");
        check(!CodexLogin.isOpenAiAuthUrl("https://auth.openai.com/oauth/authorize?x=a b"), "拒绝含空格 URL");

        // API Key 格式校验
        check(CodexLogin.validApiKey("sk-test-1234567890"), "接受常规 ASCII API Key");
        check(!CodexLogin.validApiKey(""), "拒绝空 API Key");
        check(!CodexLogin.validApiKey(null), "拒绝 null API Key");
        check(!CodexLogin.validApiKey("sk-one\ntwo"), "拒绝多行 API Key");
        check(!CodexLogin.validApiKey("sk one"), "拒绝含空格 API Key");
        check(!CodexLogin.validApiKey("sk-中文"), "拒绝非 ASCII API Key");
        StringBuilder tooLong = new StringBuilder();
        for (int i = 0; i < 4097; i++) tooLong.append('a');
        check(!CodexLogin.validApiKey(tooLong.toString()), "拒绝超长 API Key");

        // 成功流程：打开弹窗时不提前启动进程；提交后通过 stdin 传入并关闭，事件不含密钥
        final String secret = "sk-proj-TestSecretKey987654321";
        final AtomicInteger launches = new AtomicInteger();
        final CountDownLatch shown = new CountDownLatch(1);
        final CountDownLatch done = new CountDownLatch(1);
        final AtomicReference<String> result = new AtomicReference<>();
        String okScript = "IFS= read -r k; [ \"$k\" = '" + secret + "' ] || exit 9; "
                + "if IFS= read -t 0.3 -r k2; then exit 7; fi; "
                + "echo 'Logged in using API key'; exit 0";
        CodexLogin cl = new CodexLogin(
                () -> { launches.incrementAndGet(); return new ProcessBuilder("bash", "-c", okScript).start(); },
                json -> { result.set(json); done.countDown(); },
                new CodexLogin.Ui() {
                    @Override public void showApiKeyDialog(CodexLogin.Prompt prompt) {
                        shown.countDown();
                        new Thread(() -> {
                            try { Thread.sleep(100); } catch (InterruptedException ignored) {}
                            prompt.submitKey(secret);
                            prompt.submitKey("ignored-second");
                        }).start();
                    }
                    @Override public void dismiss() {}
                });
        check("started".equals(cl.startApiKey()), "startApiKey 返回 started");
        check(shown.await(3, TimeUnit.SECONDS), "已展示原生弹窗");
        check(launches.get() == 0, "提交前不启动 CLI 子进程");
        check("busy".equals(cl.startApiKey()), "弹窗进行中重复调用返回 busy");
        check(done.await(5, TimeUnit.SECONDS), "登录完成回调到达");
        check(launches.get() == 1, "只启动一次 CLI 子进程");
        check("{\"ok\":true,\"method\":\"api_key\"}".equals(result.get()), "成功事件形状正确");
        check(!result.get().contains(secret), "事件不含 API Key");

        // 取消流程：未启动子进程
        final AtomicInteger cancelLaunches = new AtomicInteger();
        final CountDownLatch cancelDone = new CountDownLatch(1);
        final AtomicReference<String> cancelRes = new AtomicReference<>();
        CodexLogin clCancel = new CodexLogin(
                () -> { cancelLaunches.incrementAndGet(); return new ProcessBuilder("bash", "-c", "exit 0").start(); },
                json -> { cancelRes.set(json); cancelDone.countDown(); },
                new CodexLogin.Ui() {
                    @Override public void showApiKeyDialog(CodexLogin.Prompt prompt) { prompt.cancel(); }
                    @Override public void dismiss() {}
                });
        check("started".equals(clCancel.startApiKey()), "取消测试 startApiKey");
        check(cancelDone.await(3, TimeUnit.SECONDS) && cancelRes.get().contains("\"cancelled\":true"),
                "用户取消发出 cancelled:true");
        check(cancelLaunches.get() == 0, "取消前未启动子进程");

        // 错误脱敏分类：401 / invalid api key / no api key / 通用失败，且均不泄露原始输出或密钥
        String[][] errCases = {
                {"echo 'Error: 401 Unauthorized invalid api key " + secret + "' >&2; exit 1", "API Key 无效或未授权"},
                {"echo 'No API key provided via stdin.' >&2; exit 1", "未收到 API Key"},
                {"echo 'something secret " + secret + "' >&2; exit 2", "API Key 登录失败"},
        };
        for (String[] c : errCases) {
            final CountDownLatch ed = new CountDownLatch(1);
            final AtomicReference<String> er = new AtomicReference<>();
            CodexLogin ce = new CodexLogin(
                    () -> new ProcessBuilder("bash", "-c", c[0]).start(),
                    json -> { er.set(json); ed.countDown(); },
                    new CodexLogin.Ui() {
                        @Override public void showApiKeyDialog(CodexLogin.Prompt prompt) { prompt.submitKey(secret); }
                        @Override public void dismiss() {}
                    });
            ce.startApiKey();
            check(ed.await(5, TimeUnit.SECONDS), "错误用例回调到达: " + c[1]);
            check(er.get().contains("\"ok\":false") && er.get().contains(c[1])
                    && !er.get().contains(secret) && !er.get().contains("something secret"),
                    "错误提示已脱敏: " + c[1]);
        }

        // 200KB stderr 不阻塞
        final CountDownLatch bigDone = new CountDownLatch(1);
        final AtomicReference<String> bigRes = new AtomicReference<>();
        CodexLogin cBig = new CodexLogin(
                () -> new ProcessBuilder("bash", "-c", "IFS= read -r k; yes x | head -c 200000 >&2; exit 0").start(),
                json -> { bigRes.set(json); bigDone.countDown(); },
                new CodexLogin.Ui() {
                    @Override public void showApiKeyDialog(CodexLogin.Prompt prompt) { prompt.submitKey(secret); }
                    @Override public void dismiss() {}
                });
        cBig.startApiKey();
        check(bigDone.await(5, TimeUnit.SECONDS) && bigRes.get().contains("\"ok\":true"), "200KB stderr 不阻塞");

        // 超时会终止挂起进程，且旧句柄失效不影响新尝试
        final AtomicReference<CodexLogin.Prompt> stalePrompt = new AtomicReference<>();
        final List<String> seqResults = new CopyOnWriteArrayList<>();
        final CountDownLatch s1 = new CountDownLatch(1), s2 = new CountDownLatch(1);
        CodexLogin cGen = new CodexLogin(
                () -> new ProcessBuilder("/bin/sh", "-c", "sleep 5").start(),
                seqResults::add,
                new CodexLogin.Ui() {
                    int calls;
                    @Override public void showApiKeyDialog(CodexLogin.Prompt prompt) {
                        if (calls++ == 0) { stalePrompt.set(prompt); s1.countDown(); prompt.cancel(); }
                        else { s2.countDown(); prompt.submitKey(secret); }
                    }
                    @Override public void dismiss() {}
                }, 250);
        cGen.startApiKey();
        check(s1.await(3, TimeUnit.SECONDS), "第 1 次弹窗已打开");
        for (int i = 0; i < 100 && seqResults.isEmpty(); i++) Thread.sleep(10);
        check(!stalePrompt.get().active(), "取消后旧句柄失效");
        cGen.startApiKey();
        check(s2.await(3, TimeUnit.SECONDS), "第 2 次弹窗已打开");
        stalePrompt.get().cancel();
        stalePrompt.get().submitKey("stale-key");
        for (int i = 0; i < 100 && seqResults.size() < 2; i++) Thread.sleep(20);
        check(seqResults.size() == 2 && seqResults.get(1).contains("超时"), "挂起 CLI 会触发超时并退出");
        Thread.sleep(50);
        check(countThreads("codex-login-timeout") == 0, "完成后超时线程被清掉");
    }
}
