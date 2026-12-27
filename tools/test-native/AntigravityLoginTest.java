package com.codexmobile.terminalapp;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/** AntigravityLogin 的独立 JVM 测试（只用本地 sh/bash 假 CLI，不真实登录、不联网）。 */
public final class AntigravityLoginTest {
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

    static final String GOOD = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=x&code_challenge=y&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback";

    static String cmd(String script) { return "/bin/bash -c " + shellQuote(script); }

    static String shellQuote(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    public static void main(String[] args) throws Exception {
        check(AntigravityLogin.isGoogleAuthUrl(GOOD), "接受 accounts.google.com 的 https 授权 URL");
        check(!AntigravityLogin.isGoogleAuthUrl(GOOD.replace("https:", "http:")), "拒绝 http");
        check(!AntigravityLogin.isGoogleAuthUrl("https://accounts.google.com.evil.com/o/oauth2/auth?x=1"), "拒绝仿冒域");
        check(!AntigravityLogin.isGoogleAuthUrl("https://user@accounts.google.com/o/oauth2/auth?x=1"), "拒绝带 userinfo");
        check(!AntigravityLogin.isGoogleAuthUrl("https://accounts.google.com/other"), "拒绝非 oauth 路径");
        check(AntigravityLogin.isGoogleAuthUrl("https://accounts.google.com:443/o/oauth2/auth?x=1"), "允许默认 443 端口");
        check(!AntigravityLogin.isGoogleAuthUrl("https://accounts.google.com:444/o/oauth2/auth?x=1"), "拒绝非默认端口");
        check(GOOD.equals(AntigravityLogin.findAuthUrl("Open this URL:\n\n  " + GOOD + "\n\nPaste the authorization code")),
                "从 CLI 输出中抽出授权 URL");
        check(AntigravityLogin.resultJson(true, false, false, null).equals("{\"ok\":true,\"checkOnly\":false}"),
                "结果 JSON 基本形状");
        check(AntigravityLogin.resultJson(false, false, true, null).contains("\"cancelled\":true"),
                "取消结果带 cancelled");

        // 双流都出 URL（stderr 无换行、stdout 分行），只展示一次；重复 submitCode 只生效一次。
        String okScript = "URL='" + GOOD + "'; " +
                "printf 'Open this URL:\\n\\n  %s\\n\\nPaste the authorization code (or full callback URL) and press Enter:\\n' \"$URL\" >&2; " +
                "printf 'Open this URL: ' ; printf '%s' \"$URL\"; " +
                "IFS= read -r c; [ \"$c\" = good-code ] || exit 1; " +
                "if IFS= read -t 0.3 -r c2; then exit 7; fi; exit 0";
        final List<String> shownUrls = new CopyOnWriteArrayList<>();
        final AtomicInteger shownCount = new AtomicInteger();
        final CountDownLatch shown = new CountDownLatch(1);
        final CountDownLatch done = new CountDownLatch(1);
        final AtomicReference<String> result = new AtomicReference<>();
        AntigravityLogin.ProcessLauncher launcher = checkOnly -> new ProcessBuilder("bash", "-c", okScript).start();
        String fastScript = "URL='" + GOOD + "'; " +
                "printf 'Open this URL: %s\\n' \"$URL\"; " +
                "IFS= read -r c; [ \"$c\" = good-code ] || exit 1; exit 0";
        AntigravityLogin.Ui ui = new AntigravityLogin.Ui() {
            @Override public void showUrl(String url, AntigravityLogin.Prompt prompt) {
                shownUrls.add(url); shownCount.incrementAndGet();
                shown.countDown();
                new Thread(() -> {
                    try { Thread.sleep(200); } catch (InterruptedException ignored) {}
                    prompt.submitCode("good-code");
                    prompt.submitCode("good-code"); // 第二次必须被忽略
                }).start();
            }
            @Override public void dismiss() {}
        };
        AntigravityLogin al = new AntigravityLogin(launcher, json -> { result.set(json); done.countDown(); }, ui);
        check("started".equals(al.start(false)), "登录 start 返回 started");
        check(shown.await(5, TimeUnit.SECONDS), "CLI 输出里拿到 URL 并展示");
        check(GOOD.equals(shownUrls.get(0)), "展示的是校验过的 URL");
        check(shownCount.get() == 1, "stdout+stderr 同一 URL 只展示一次");
        check("busy".equals(al.start(false)), "进行中再次调用返回 busy");
        check(done.await(8, TimeUnit.SECONDS), "登录事件到达");
        check(result.get().contains("\"ok\":true") && result.get().contains("\"checkOnly\":false"), "登录成功 ok:true");
        check(!result.get().contains("good-code") && !result.get().contains("accounts.google.com"), "事件不含授权码或 URL");

        // 取消流程。
        final AtomicReference<String> cancelRes = new AtomicReference<>();
        final CountDownLatch cancelDone = new CountDownLatch(1);
        AntigravityLogin al2 = new AntigravityLogin(launcher,
                json -> { cancelRes.set(json); cancelDone.countDown(); },
                new AntigravityLogin.Ui() {
                    @Override public void showUrl(String url, AntigravityLogin.Prompt prompt) { prompt.cancel(); }
                    @Override public void dismiss() {}
                });
        check("started".equals(al2.start(false)), "取消测试 start");
        check(cancelDone.await(5, TimeUnit.SECONDS) && cancelRes.get().contains("\"cancelled\":true"),
                "用户取消 → signin cancelled:true");

        // checkOnly：exit 0 → ok:true；exit 1 → ok:false；大流量 stderr 不阻塞；超时会结束。
        final AtomicReference<String> stRes = new AtomicReference<>();
        final CountDownLatch stDone = new CountDownLatch(1);
        AntigravityLogin al3 = new AntigravityLogin(
                checkOnly -> new ProcessBuilder("/bin/sh", "-c", "exit 0").start(),
                json -> { stRes.set(json); stDone.countDown(); }, new AntigravityLogin.Ui() {
                    @Override public void showUrl(String u, AntigravityLogin.Prompt p) {}
                    @Override public void dismiss() {}
                });
        check("started".equals(al3.start(true)), "checkOnly start");
        check(stDone.await(5, TimeUnit.SECONDS) && stRes.get().contains("\"ok\":true") && stRes.get().contains("\"checkOnly\":true"),
                "checkOnly exit0 → ok:true");

        final AtomicReference<String> stRes2 = new AtomicReference<>();
        final CountDownLatch stDone2 = new CountDownLatch(1);
        AntigravityLogin al4 = new AntigravityLogin(
                checkOnly -> new ProcessBuilder("/bin/sh", "-c", "exit 1").start(),
                json -> { stRes2.set(json); stDone2.countDown(); }, new AntigravityLogin.Ui() {
                    @Override public void showUrl(String u, AntigravityLogin.Prompt p) {}
                    @Override public void dismiss() {}
                });
        al4.start(true);
        check(stDone2.await(5, TimeUnit.SECONDS) && stRes2.get().contains("\"ok\":false") && stRes2.get().contains("\"checkOnly\":true"),
                "checkOnly exit1 → ok:false");

        final AtomicReference<String> stRes3 = new AtomicReference<>();
        final CountDownLatch stDone3 = new CountDownLatch(1);
        String big = "yes x | head -c 200000 >&2; exit 0";
        AntigravityLogin al5 = new AntigravityLogin(
                checkOnly -> new ProcessBuilder("bash", "-c", big).start(),
                json -> { stRes3.set(json); stDone3.countDown(); }, new AntigravityLogin.Ui() {
                    @Override public void showUrl(String u, AntigravityLogin.Prompt p) {}
                    @Override public void dismiss() {}
                });
        al5.start(true);
        check(stDone3.await(5, TimeUnit.SECONDS) && stRes3.get().contains("\"ok\":true"), "checkOnly 200KB stderr 不阻塞");

        final AtomicReference<String> stRes4 = new AtomicReference<>();
        final CountDownLatch stDone4 = new CountDownLatch(1);
        AntigravityLogin al6 = new AntigravityLogin(
                checkOnly -> new ProcessBuilder("/bin/sh", "-c", "sleep 5").start(),
                json -> { stRes4.set(json); stDone4.countDown(); }, new AntigravityLogin.Ui() {
                    @Override public void showUrl(String u, AntigravityLogin.Prompt p) {}
                    @Override public void dismiss() {}
                }, 500, 200);
        al6.start(true);
        check(stDone4.await(5, TimeUnit.SECONDS) && stRes4.get().contains("\"ok\":false"), "checkOnly 超时会产生结果");

        // Leave time for JVM process creation on slower ARM64 hosts. Exercise a stale callback
        // directly, then keep the second attempt alive beyond the first one's deadline.
        final AtomicReference<AntigravityLogin.Prompt> previous = new AtomicReference<>();
        final CountDownLatch s1 = new CountDownLatch(1), s2 = new CountDownLatch(1);
        final AtomicInteger nShown = new AtomicInteger();
        AntigravityLogin.ProcessLauncher genLauncher = checkOnly -> new ProcessBuilder("bash", "-c", fastScript).start();
        final List<String> genResults = new CopyOnWriteArrayList<>();
        AntigravityLogin al7 = new AntigravityLogin(genLauncher,
                json -> genResults.add(json), new AntigravityLogin.Ui() {
                    @Override public void showUrl(String url, AntigravityLogin.Prompt prompt) {
                        if (nShown.getAndIncrement() == 0) { previous.set(prompt); s1.countDown(); prompt.cancel(); }
                        else {
                            s2.countDown();
                            new Thread(() -> {
                                previous.get().cancel();previous.get().submitCode("not-current");
                                try { Thread.sleep(550); } catch (InterruptedException ignored) {}
                                prompt.submitCode("good-code");
                            }).start();
                        }
                    }
                    @Override public void dismiss() {}
                }, 1500, 500);
        al7.start(false);
        check(s1.await(5, TimeUnit.SECONDS), "第 1 次拿到 URL");
        for (int i = 0; i < 100 && genResults.isEmpty(); i++) Thread.sleep(10);
        check(genResults.size() == 1 && genResults.get(0).contains("\"cancelled\":true"), "第 1 次取消");
        Thread.sleep(1100);
        al7.start(false);
        check(s2.await(5, TimeUnit.SECONDS), "第 2 次开始并在旧超时后仍存活");
        check(!previous.get().active(), "取消后旧输入框句柄不可复用");
        for (int i = 0; i < 60 && genResults.size() < 2; i++) Thread.sleep(100);
        check(genResults.size() == 2 && genResults.get(1).contains("\"ok\":true"), "旧 timeout 未误触新登录");
        Thread.sleep(50);
        check(countThreads("antigravity-login-timeout") == 0, "完成后超时线程被清掉");

        // a21：只在 URL 末尾有分隔符/EOF 才接受。
        check(AntigravityLogin.findAuthUrl(GOOD, false) == null, "无分隔符且未到 EOF 不认半截 URL");
        check(GOOD.equals(AntigravityLogin.findAuthUrl(GOOD, true)), "EOF 时可接受");
        check(GOOD.equals(AntigravityLogin.findAuthUrl(GOOD + "\n", false)), "空白分隔符时可接受");

        // a21：URL 前一半本身已是合法 URL，要等到尾部块补全出现分隔符才展示。
        String pfx = "https://accounts.google.com/o/oauth2/auth";
        String sfx = "?x=1";
        String splitScript = "printf '%s' '" + pfx + "'; sleep 0.2; printf '%s\\n' '" + sfx + "'; "
                + "IFS= read -r c; exit 0";
        final CountDownLatch splitShown = new CountDownLatch(1);
        final AtomicReference<String> splitUrl = new AtomicReference<>();
        final AtomicInteger splitCount = new AtomicInteger();
        AntigravityLogin alSplit = new AntigravityLogin(
                checkOnly -> new ProcessBuilder("bash", "-c", splitScript).start(),
                json -> {},
                new AntigravityLogin.Ui() {
                    @Override public void showUrl(String u, AntigravityLogin.Prompt p) {
                        splitUrl.set(u); splitCount.incrementAndGet(); splitShown.countDown(); p.cancel();
                    }
                    @Override public void dismiss() {}
                });
        alSplit.start(false);
        check(splitShown.await(5, TimeUnit.SECONDS) && (pfx + sfx).equals(splitUrl.get()), "跨块 URL 等分隔符后展示完整值");
        check(splitCount.get() == 1, "截断前半截未提前展示");

        // a21：慢启动 cancel 后旧 launcher 才返回——不能覆盖新 proc/新 UI。
        final CountDownLatch gate = new CountDownLatch(1);
        final AtomicInteger slowCalls = new AtomicInteger();
        final List<String> slowRes = new CopyOnWriteArrayList<>();
        final CountDownLatch slowShown = new CountDownLatch(1);
        AntigravityLogin alSlow = new AntigravityLogin(checkOnly -> {
            if (slowCalls.getAndIncrement() == 0) {
                gate.await(5, TimeUnit.SECONDS);
                return new ProcessBuilder("/bin/sh", "-c", "sleep 5").start();
            }
            return new ProcessBuilder("bash", "-c", fastScript).start();
        }, slowRes::add, new AntigravityLogin.Ui() {
            @Override public void showUrl(String u, AntigravityLogin.Prompt p) { slowShown.countDown(); p.submitCode("good-code"); }
            @Override public void dismiss() {}
        }, 2000, 2000);
        alSlow.start(false);
        Thread.sleep(100);
        alSlow.cancel();
        Thread.sleep(50);
        check(slowRes.size() == 1 && slowRes.get(0).contains("\"cancelled\":true"), "慢启动时取消立即生效");
        alSlow.start(false);
        check(slowShown.await(5, TimeUnit.SECONDS), "新登录已展示并提交");
        for (int i = 0; i < 60 && slowRes.size() < 2; i++) Thread.sleep(100);
        check(slowRes.size() == 2 && slowRes.get(1).contains("\"ok\":true"), "新登录成功");
        gate.countDown();
        Thread.sleep(300);
        check(slowRes.size() == 2, "旧 launcher 迟到返回后没有额外事件/没杀新登录");

        check(!AntigravityLogin.validCode("one\ntwo") && !AntigravityLogin.validCode("one\rtwo") &&
                AntigravityLogin.validCode("one"), "不允许一次提交多行内容");
        final CountDownLatch hangs = new CountDownLatch(1);
        final List<String> timed = new CopyOnWriteArrayList<>();
        AntigravityLogin noStart = new AntigravityLogin(checkOnly -> {
            hangs.await(5,TimeUnit.SECONDS); throw new java.io.IOException("late");
        }, timed::add, null, 220, 220);
        noStart.start(false);
        for(int i=0;i<100 && timed.isEmpty();i++)Thread.sleep(10);
        check(timed.size()==1 && timed.get(0).contains("登录超时"), "启动器无响应时也能退出等待");
        hangs.countDown(); Thread.sleep(60);
        check(timed.size()==1, "超时后迟来的结果不会二次通知");

        // 无可执行文件 → 结果错误而不是崩。
        final AtomicReference<String> errRes = new AtomicReference<>();
        final CountDownLatch errDone = new CountDownLatch(1);
        AntigravityLogin al8 = new AntigravityLogin(
                checkOnly -> { throw new java.io.IOException("no cli"); },
                json -> { errRes.set(json); errDone.countDown(); }, new AntigravityLogin.Ui() {
                    @Override public void showUrl(String u, AntigravityLogin.Prompt p) {}
                    @Override public void dismiss() {}
                });
        al8.start(true);
        check(errDone.await(5, TimeUnit.SECONDS) && errRes.get().contains("\"ok\":false"), "启动失败 → ok:false");
    }
}
