# Codex Mobile 0.3.1 构建报告

把「只验证链路」推进到「真实对话可用」，并重新打包签名。

- 产物：`F:\AI\codexmobile-work\out\CodexUI-0.3.1-signed.apk`
- 大小：242,531,353 字节
- SHA-256：`9abdf0e16f89161e0aba2e83beabda4304740ff9012c56ebfabc4dc700aae482`
- 包名：`com.codexmobile.terminalapp`（未变）
- versionName `0.3.1` / versionCode `76`（原 `0.2.73` / `75`）
- 签名：自签 v2 + v3，`CN=Codex Mobile, O=CodexMobile, C=CN`

---

## 一、Java 侧：审查与加固

`src/CodexShellXX.java`，编译命令见第四节。下面每条都是**实测确认**或**已修**。

### 1.1 `mLaunch.invoke` 对长驻进程成立 —— 已用字节码确认

不是「应该可以」，是把 `classes.dex` 里 `LV1/l.m` 的字节码拉出来读了（偏移 `0x32caec`，568 code units）：

```
new-instance ProcessBuilder
iget-object LV1/l.f  (rootfs File)
const-string "--rootfs=" ...
const-string "--cwd=" + guestCwd
... -b /sys /dev /proc 等 bind ...
/usr/bin/env  HOME=/root PATH=... TMPDIR=/tmp ...
invoke-interface Map.entrySet -> 把 guestEnv 拼成 K=V 追加
invoke-interface List.addAll(guestCommand)
invoke-direct ProcessBuilder.<init>(List)
ProcessBuilder.directory(context.getFilesDir())
ProcessBuilder.environment().clear() + PATH/HOME/TMPDIR/PROOT_*/LD_LIBRARY_PATH
ProcessBuilder.start()   ← 直接 return Process
```

结论：它就是普通 `ProcessBuilder.start()`，**不等待进程结束、不回收 stdin/stdout、不设超时**。对长驻 `codex-acp` 完全成立。

一个容易踩的点：`m()` 会 `environment().clear()`，所以**不能靠 ProcessBuilder 的 env 传参**。原实现把 `HOME`/`PATH` 塞进 `env` Map 是对的 —— `m()` 会把 Map 拼成 `/usr/bin/env K=V …` 塞进 argv，绕过了 clear。这条保留。

另外加了 `InvocationTargetException` 解包，否则 proot 抛的「Ubuntu 运行时尚未安装」会被包成一句无信息量的反射异常。

### 1.2 并发安全 —— 已重写

原实现只有一把 `lock`，同时管生命周期、stdin 写入、队列，读线程还要拿它。三处修正：

| 问题 | 修法 |
|---|---|
| `writeLine` 和 `closeQuietly` 抢同一把锁，`writer.close()` 后写入会抛 `IOException: Stream closed` 且没人接 | 拆出独立 `ioLock` 只保护 stdin；`writeLine` 在写前检查 `closed`/`writer == null`，抛可读的 `IllegalStateException` |
| `closeQuietly` 里 `writer` 没置 null，后续 `writeLine` 拿着已关闭的流 | 关闭后置 `null` |
| 读线程 `finally` 只置 `ready=false`，正在等的 `request()` 会挂到超时才返回 | 新增 `failAll(reason)`，断连时唤醒所有 `Pending` 并带上原因 |

`Pending` 增加 `failure` 字段，`request()` 和 `awaitPrompt()` 都先看它 —— 断连能**立刻**报错，不用等 30 分钟。

### 1.3 队列只取第一条 —— 已修

原 `boot()` 末尾：

```java
String queued = null;
synchronized (lock) { if (!queue.isEmpty()) queued = queue.remove(0); }   // 只取一条
if (queued != null) sendPrompt(queued);
```

改成 `drainQueue()`，FIFO 全部发出，且在循环里重新检查 `ready`/`closed`：

```java
void drainQueue() {
    while (true) {
        String next;
        synchronized (lock) {
            if (queue.isEmpty() || !ready || closed) return;
            next = queue.remove(0);
        }
        sendPrompt(next);
    }
}
```

顺带修了 `prompt()` 的一个死锁式 bug：原代码在 `synchronized (lock)` 块**内部**调 `start()`，而 `start()` 也去抢 `lock`（可重入所以不卡，但会把 `pool.execute` 排在锁里跑）。现在锁内只置标志位，出锁再 `spawnBoot()`。

### 1.4 生命周期 / Activity 重建 —— 已修

原实现 `AcpSession` 是 `CodexShellXX` 的**内部类**（非 static），实例挂在 Activity 上。旋屏 → Activity 销毁 → `onDestroy` 杀进程 → `sessionId` 丢失，全部白干。

改法：
- `AcpSession` 改 `static final class`，只持有 `Context`（用 `getApplicationContext()`）、`runtime`、`mLaunch`，**不持有 Activity 引用**，杜绝泄漏；
- 会话存 `static AcpSession sAcp`，用 `static final Object ACP_LOCK` 保护；
- `onDestroy` 只在 `isFinishing()` 时清理：

```java
if (isFinishing()) {
    synchronized (ACP_LOCK) { if (sAcp != null) { sAcp.stop(); sAcp = null; } }
    for (Process p : running.values()) { try { p.destroy(); } catch (Throwable ignored) {} }
    running.clear();
    synchronized (CodexShellXX.class) { if (sExecPool != null) { sExecPool.shutdownNow(); sExecPool = null; } }
}
```

- `exec` 的线程池也改成 static（`execPool()`），否则旋屏时 `shutdownNow()` 会打断正在 pump 常驻 node 桥 stdout 的线程 —— 桥会变成僵尸。
- `emit()` 改成 static，通过 `static volatile CodexShellXX sUi` 找当前 Activity。Activity 不在时只打日志、不崩。
- `ensureAcp()` 遇到 `closed` 的旧实例会丢弃重建，保证 `acpStop` 之后还能 `acpStart` 重试。

### 1.5 超时可配 —— 已做

默认值保留（initialize 30s / session-new 60s / prompt 30min），但改成从 SharedPreferences 读：

| prefs key | 默认 | 说明 |
|---|---|---|
| `acp_init_timeout_ms` | `30000` | initialize |
| `acp_new_timeout_ms` | `60000` | session/new |
| `acp_prompt_timeout_ms` | `1800000` | session/prompt（30 分钟） |
| `acp_permission_policy` | `allow_always` | `allow_always` / `allow_once` / `reject` |

非法值回落到默认，不会因为写了个 `0` 就永久超时。启动时打一行日志便于现场核对：

```
I CodexUI: AcpSession init=30000 new=60000 prompt=1800000 perm=allow_always
```

### 1.6 `session/request_permission` 默认策略 —— 已明确标注为危险默认

策略实现：`allow_always` → `allow_once` → 任意 `allow_*` → `cancelled`。最后那级兜底是防止某个 agent 只给 `allow_once` 时把正常工具调用全拒掉。

**这是危险默认**：`agy acp --dangerously-skip-permissions` 会映射成 `codex-acp --sandbox=danger-full-access`，叠加「自动 allow_always」等于**任何命令、任何文件写入都不再询问**。README 已加醒目说明（见 4.3），并给出收紧方式：

```java
// 或直接改 prefs
getSharedPreferences("codexui", MODE_PRIVATE).edit()
    .putString("acp_permission_policy", "allow_once").apply();
```

`reject` 模式下所有权限请求回 `cancelled`，工具调用会被 agent 判为拒绝 —— 适合只想聊天的场景。

### 1.7 其它加固

- **未登录的报错可读**：`authHint()` 匹配 `auth`/`login`/`401`/`unauthorized`/`not logged`，命中就推 `acp_auth` 事件而不是 `acp_error`，文案直接告诉用户去终端跑 `codex login`。
- **运行时缺失不再静默**：`acpStart`/`acpPrompt` 在 `runtime == null || mLaunch == null` 时直接推 `acp_error` 说明反射失败，而不是返回一个永远等不到的 id。
- **超长行保护**：reader 丢弃 >4MB 的单行，避免一个畸形 chunk 把内存打爆。
- **错误对象解析**：`errorText()` 优先取 `error.message`，不再把整个 JSON 甩给用户。
- `info()` 增加 `acpSupported`、`version` 字段，方便前端判断走哪条通道。

### 1.8 验证：编译 + dex

```
javac exit=0      (javac 21.0.10, --release 8, -cp android-36/android.jar)
d8    exit=0      (com.android.tools.r8.D8, --min-api 26)
```

新 dex 头（`dexdump -f`）：

```
checksum            : b5567c6f
file_size           : 30352
class_defs_size     : 14
method_ids_size     : 262
```

`dexdump -c` → `Checksum verified`。

**dex 替换安全性**（这是路线能成立的关键）：

```
原 classes2.dex  13,352 字节，只含 8 个类，全部是 CodexShellXX 的：
  CodexShellXX、$1、$2、$3、$Bridge、$Bridge$$ExternalSyntheticLambda0/1、$$ExternalSyntheticLambda0
原 classes.dex   6,907,604 字节（Compose/Room/OkHttp 全家桶）

classes.dex 里搜 'CodexShellXX' → 0 处
classes.dex 里搜 'AcpSession'   → 0 处
```

即 `classes2.dex` 是**孤立 dex**，没有任何其它 dex 反向引用它，可以整文件替换。新 dex 里也只有 `CodexShellXX` 家族的 14 个类。

---

## 二、前端：`app.js` UI 细节

### 2.1 hook 噪音过滤 —— 修了一个 lead 判断之外的坑

lead 给的是「`title` 形如 `hook sessionStart`」。实测抓原始报文发现**`title` 常常是空串**：

```json
{"update":{"kind":"execute","sessionUpdate":"tool_call","status":"in_progress",
 "title":"hook userPromptSubmit",
 "toolCallId":"codex-hook-user-prompt-submit:0:C:\\Users\\Lenovo\\.codex\\hooks.json"}}
```

但后续 `tool_call_update` 的那条 **`title` 字段直接没有**：

```json
{"update":{"content":[{"content":{"text":"status=completed","type":"content"},"type":"content"}],
 "sessionUpdate":"tool_call_update","status":"completed",
 "toolCallId":"codex-hook-user-prompt-submit:0:C:\\Users\\Lenovo\\.codex\\hooks.json"}}
```

只按 `title` 过滤的话，`tool_call` 被挡掉了，`tool_call_update` 却会**新建一张空标题的卡片** —— 正好是「hook 噪音刷屏」这个症状。

所以过滤条件用三路，任一命中即丢弃：

```js
function isHookNoise(u) {
  const title = String(u.title || u.name || '');
  if (/^\s*hook\b/i.test(title)) return true;
  const tid = String(u.toolCallId || u.id || '');
  if (/^codex-hook[-:]/i.test(tid)) return true;          // ← 真正稳定的那个
  if (/hook/i.test(tid) && /sessionStart|userPromptSubmit|SessionStart|UserPromptSubmit/i.test(tid)) return true;
  // rawInput 里带 hook 事件的兜底
  ...
}
```

`acp-bridge.mjs` 里是同一份逻辑（两边必须一致，否则原生/HTTP 两条通道行为不同）。

回归测试用真实报文跑，`tools=[]`、hook 卡片 0 张，同时确认普通 `shell`/`apply_patch` 工具卡片**照常保留**（不能一刀切把工具卡片全干掉）。

### 2.2 空收尾 chunk —— 已过滤

实测报文：

```json
{"update":{"_meta":{"codex-acp-bridge/completed":true,"codex-acp-bridge/phase":"final_answer"},
 "content":{"text":"","type":"text"},"sessionUpdate":"agent_message_chunk"}}
```

判据是 `text.length > 0`，为空则**只当作边界信号**（把 `pending` 收掉、清 `status`），绝不追加。测试断言最终文本严格等于 `"收到"`（长度 2），不带任何空串残留。

### 2.3 一轮结束后 `acpMsg` 归零 —— 已修

原代码 `acp_done` 分支只置 `pending=false`，没清 `state.acpMsg`。下一轮 `handleAcpUpdate` 里的 `let m = state.acpMsg` 拿到的还是**上一轮那个对象**，于是第二轮的回答被 `+=` 到第一轮消息上。

现在 `acp_done` 和所有错误路径（`finishWithError`）都执行：

```js
state.acpMsg = null;
state.acpTools = {};
```

测试专门验证这条：跑完第一轮（文本「收到」）再跑第二轮（文本「第二轮回答」），断言两条 assistant 消息**各自独立存在**，且消息总数正确。

### 2.4 新对话真正重开 Codex session —— 链路确认

`newSession()` 现在：

1. `Codex.acpStop()` —— Java 侧 `sAcp.stop()` + `sAcp = null`，进程杀掉、`sessionId` 丢弃；
2. 清 UI 状态，`ACP.mode`/`nativeBroken`/`httpTried`/`lastPrompt` 一并复位；
3. **立刻** `Codex.acpStart()` —— `ensureAcp()` 发现 `sAcp == null` 就新建实例，`boot()` 里必然重新 `initialize` + `session/new`，拿到新 `sessionId`。

所以链路是 `newSession → acpStop → acpStart → initialize → session/new → 新 sessionId`，**不是**「下次 acpPrompt 才重开」。这样用户在点「新对话」后就能看到引擎预热，第一条消息不用等冷启动。失败也不吵（异常吞掉），下一条消息 `acpPrompt` 还会再触发一次。

### 2.5 错误态可读 —— 已做

`acp_auth` 事件走 `finishWithError`，直接渲染成可复制的一段：

```
**Codex 出错**

Codex 未登录。请在 App 的终端里执行：

codex login

按提示完成设备码/浏览器授权，再回来说话。

原始错误：…
```

Java 侧 `authHint()` 负责识别，前端只管显示。前端也保留了同样的文案兜底，即使后端没分类也能看懂。

### 2.6 顺带修的性能问题

原 `handleAcpUpdate` 每个 chunk 都 `render()` —— 全量重建所有消息节点。一轮回答几百个 chunk 时明显卡。

改成 `patchMsg(m)`：只按索引找到那条消息的 `.mbody`，替换它的 `innerHTML`。全量 `render()` 只留给结构变化（新增消息、新对话）。

### 2.7 前端回归测试 —— 19 项全过

`tools/test-appjs.js`：极简 DOM + `Codex` 桥桩 + `vm` 里执行真实 `app.js`，用 `out/acp-raw.log`（真实 `codex-acp` 抓的报文）回放。

```
=== round 1: 真实报文回放 ===
PASS  回复文本拼接正确   "收到"
PASS  没有把空收尾 chunk 当内容
PASS  hook 噪音没有生成工具卡片   tools=[]
PASS  hook 卡片数量为 0
PASS  acp_done 后 acpMsg 归零   acpMsg=null
PASS  acp_done 后 busy=false
PASS  acp_done 后 acpTools 清空

=== round 2: 第二轮不能续写到第一轮 ===
PASS  第一轮消息未被追加   ["收到","第二轮回答"]
PASS  第二轮是独立消息   ["收到","第二轮回答"]
PASS  消息条数正确（2 问 + 2 答）   len=4 before=2

=== round 3: hook 过滤边界 ===
PASS  title 以 hook 开头   tools=0
PASS  toolCallId 前缀 codex-hook-   tools=0
PASS  普通工具调用要保留   tools=1
PASS  文件改动要保留   tools=1

=== round 4: 错误态可读 ===
PASS  auth 错误给出 codex login 指引   "**Codex 出错**\n\nCodex 未登录。请在 App 的终端里执行：\n\ncodex login"
PASS  auth 错误后 busy 复位

=== round 5: newSession 真正重开 ===
PASS  newSession 调用了 acpStop   stopped=1
PASS  newSession 重新 acpStart   started=1
PASS  newSession 清空消息
PASS  newSession 清空 acpMsg

ALL PASS
```

---

## 三、双通道设计：为什么多写了一个 `acp-bridge.mjs`

Java ACP 桥已经能用了，但仍保留 HTTP 降级通道，理由是**这两条路覆盖不同的失败面**：

| | 原生 ACP（Java） | HTTP 桥（Node） |
|---|---|---|
| 依赖 | 反射拿 `LV1/l.m` 成功 | 只要 `/opt/node/bin/node` 能跑 |
| 进程模型 | Java 侧持有 `Process` | proot 内 node 前台常驻 |
| 适用 | 新版 APK（含本次 dex） | 老 APK / 反射失败 / 只想换 assets |

`app.js` 的 `callEngine()` 逻辑：`ACP.mode === 'native' && !ACP.nativeBroken && typeof Codex.acpPrompt === 'function'` → 走原生；否则走 HTTP。原生启动失败（`acp_error` 文案匹配 `启动失败|未就绪|连接已断开|进程已退出|会话已关闭`）会**自动** `escalateToHttp()` 并重发当前这条消息，用户无感。

HTTP 桥的关键约束（都已处理）：

- **落盘和启动必须分成两次 `exec`**。`LV1/l.m` 的 proot 参数里有 `--kill-on-exit`，一次性命令的子进程会随命令结束被回收。所以第一次 `exec` 只写文件，第二次 `exec` 前台 `exec node …` —— 这条 exec 会一直挂着读 stdout，进程随 proot 存活。
- **`/health` 必须能区分「我们的桥」和「端口被别的服务占了」**。返回体带 `bridge: "codex-mobile"`，前端不匹配就当作没起来。
- **hook 过滤和空收尾 chunk 在桥里也做一遍**，不依赖前端。

桥的实测（Windows 上跑真实 `codex-acp 1.12.0`）：

```
[acp-bridge] listening http://127.0.0.1:17891 bin=...\codex-acp.exe
[acp-bridge] spawn ...\codex-acp.exe --message-streaming --sandbox=danger-full-access
[acp-bridge] ready session=01a26a22-89ae-75e1-941c-a3215a297f70

HEALTH: {"ok":true,"bridge":"codex-mobile","ready":true,"sessionId":"01a26a22-...","pid":36036}

POST /prompt -> 202 {"id":1797077000035}
[16.4s] chunk "链"
[16.4s] chunk "路"
[16.4s] chunk "已"
[16.4s] chunk "通"
[17.0s] chunk_end
[17.1s] done {"type":"done","stopReason":"end_turn","usage":{"inputTokens":21289,"outputTokens":21,"totalTokens":21310}}
```

第二次（验证 hook 过滤生效，注意这次**没有** `tool` 事件了）：

```
POST /prompt -> 202 {"id":1797077037976}
[10.7s] chunk "我是"  chunk " Open"  chunk "AI" ... chunk "。"
[12.5s] chunk_end
[12.6s] done {"stopReason":"end_turn","usage":{"outputTokens":25,"totalTokens":21312}}
```

对照第一次跑（过滤前），同样的请求会多出：

```
[1.8s] tool {"toolCallId":"codex-hook-user-prompt-submit:0:...","title":"","status":"completed",...}
```

这正是被修掉的噪音。

### 3.1 `src/agy` 链路确认（lead 要求）

rootfs 里的 `/root/.local/bin/agy` 和 `/usr/local/bin/agy` 是同一个**双引擎路由器**，`map_flags()` 只映射 `--dangerously-skip-permissions → --sandbox=danger-full-access`、丢弃 `--disable-telemetry`，**其余参数原样透传**。

所以 Java 侧 `exec agy acp --message-streaming --dangerously-skip-permissions` 最终变成：

```
codex-acp --message-streaming --sandbox=danger-full-access
```

与我 Windows 上实测时用的参数**完全一致**。`agy` 脚本本身不需要改，`src/agy` 与 rootfs 内的版本功能等价（`src/agy` 是单引擎精简版，rootfs 内是双引擎版，都支持 `acp` 子命令和这两个 flag）。

---

## 四、构建

### 4.1 工具链（实测可用）

| 工具 | 路径 |
|---|---|
| javac | `javac 21.0.10`（PATH） |
| android.jar | `C:\Users\Lenovo\AppData\Local\Android\Sdk\platforms\android-36\android.jar` |
| d8 | `…\build-tools\36.1.0\lib\d8.jar`（直接 `java -cp` 调，见下） |
| zipalign | `…\build-tools\36.1.0\zipalign.exe` |
| apksigner | `…\build-tools\36.1.0\apksigner.bat` |
| dexdump / aapt2 | `…\build-tools\36.1.0\` |

### 4.2 踩到的两个环境坑（复现时必看）

**坑 1：`JAVA_HOME` 指向不存在的目录。**

本机 `$env:JAVA_HOME = E:\DevEco Studio\jbr`，而 `d8.bat` / `apksigner.bat` 都会走 `%JAVA_HOME%\bin\java.exe`：

```
Error: could not open `E:\DevEco Studio\jbr\lib\jvm.cfg'
```

修法（每个新 shell 都要设）：

```powershell
$env:JAVA_HOME='C:\Program Files\Microsoft\jdk-21.0.10.7-hotspot'
```

或者干脆绕过 `.bat` 直接调 jar：

```powershell
java -Xmx1024M -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --lib $aj --min-api 26 --output $out @files
```

**坑 2：`F:\AI\tmp\apktool\apktool_2.9.3.jar` 是坏的。**

3,522,112 字节，`PK\x03\x04` 头正常，但尾部**没有 EOCD**（`PK\x05\x06` 搜不到），`java -jar` / `jar tf` / `System.IO.Compression` 全部报 `zip END header not found`。真实 apktool 2.9.3 是 23 MB。

重新下载也失败了（GitHub release 直连被 `schannel: server closed abruptly` 打断，只拿到 671 KB）。所以**最终没有用 apktool**，改用自写的 `tools/repack.js`（见 4.4）。这条路反而更可控：不反编译、不重编码，`resources.arsc` 和 rootfs 逐字节不变。

### 4.3 完整构建步骤（PowerShell，全部实测）

```powershell
$env:JAVA_HOME='C:\Program Files\Microsoft\jdk-21.0.10.7-hotspot'
$bt = 'C:\Users\Lenovo\AppData\Local\Android\Sdk\build-tools\36.1.0'
$aj = 'C:\Users\Lenovo\AppData\Local\Android\Sdk\platforms\android-36\android.jar'
$work = 'F:\AI\codexmobile-work'

# 1) 编译 Java
Remove-Item "$work\classes" -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$work\classes" | Out-Null
javac --release 8 -encoding UTF-8 -nowarn -cp $aj -d "$work\classes" "$work\src\CodexShellXX.java"

# 2) d8 -> dex（绕过坏掉的 JAVA_HOME 依赖）
Remove-Item "$work\dexout" -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$work\dexout" | Out-Null
$files = Get-ChildItem "$work\classes\com\codexmobile\terminalapp\*.class" | ForEach-Object { $_.FullName }
java -Xmx1024M -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --lib $aj --min-api 26 --output "$work\dexout" @files

# 3) 重打包（替换 classes2.dex + assets/www，patch versionName/versionCode）
node "$work\tools\repack.js" `
  'F:\AI\codex-handoff\codex-handoff\artifacts\CodexUI-0.3.0-signed.apk' `
  "$work\out\CodexUI-0.3.1-unsigned.apk" `
  "$work\src\www" `
  "$work\dexout\classes.dex" `
  '0.3.1' 76

# 4) 对齐
& "$bt\zipalign.exe" -p -f 4 "$work\out\CodexUI-0.3.1-unsigned.apk" "$work\out\CodexUI-0.3.1-aligned.apk"

# 5) 签名（自签，新装用；覆盖升级现有安装必须用原 keystore）
& "$bt\apksigner.bat" sign `
  --ks "$work\codexmobile.keystore" `
  --ks-pass pass:[REDACTED] --key-pass pass:[REDACTED] --ks-key-alias codexmobile `
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true `
  --min-sdk-version 26 `
  --out "$work\out\CodexUI-0.3.1-signed.apk" "$work\out\CodexUI-0.3.1-aligned.apk"

# 6) 验证
& "$bt\apksigner.bat" verify -v --print-certs "$work\out\CodexUI-0.3.1-signed.apk"
& "$bt\aapt2.exe" dump badging "$work\out\CodexUI-0.3.1-signed.apk"
```

keystore（一次，已生成在 `F:\AI\codexmobile-work\codexmobile.keystore`）：

```powershell
keytool -genkeypair -v -keystore F:\AI\codexmobile-work\codexmobile.keystore `
  -alias codexmobile -keyalg RSA -keysize 2048 -validity 10000 `
  -storepass [REDACTED] -keypass [REDACTED] `
  -dname "CN=Codex Mobile, O=CodexMobile, C=CN"
```

证书指纹：`SHA256: 64:5D:B2:9F:5E:30:99:74:DB:09:73:97:C0:F8:12:FA:5D:DE:02:8C:51:9F:1B:5A:E2:62:38:E2:F8:94:F6:F1`

### 4.4 `tools/repack.js` 做了什么

不反编译，直接在 zip 层操作：

1. **二进制 AXML 补丁**：解析 string pool（本包是 UTF-8 变体），把 `0.2.73` 换成 `0.3.1`；再走 `ResXMLTree_node → ResXMLTree_attrExt` 找到 `versionCode` 属性，就地写 `typedValue.data`。重建 string pool 时修正外层 XML chunk size。
2. **替换 `assets/www/*`**：`index.html` / `app.js` / `app.css` 覆盖，`acp-bridge.mjs` 新增。
3. **替换 `classes2.dex`**：13,352 → 30,352 字节。
4. **丢掉旧签名**：`META-INF/*.SF`、`*.RSA`、`META-INF/MANIFEST.MF` 必须删掉，否则 apksigner 会因为残留的旧 JAR 签名报冲突。
5. **其余条目原样保留**：按原压缩方式（stored / deflate）解压再写回，不改编码。

`zipalign` 之后校验通过（`Verification successful`）。

### 4.5 为什么不用 `apktool`（换路线的说明）

原计划 `apktool d -r` → 改 smali → `apktool b`。实际两个阻碍：

1. apktool jar 损坏且重下失败（4.2 坑 2）；
2. 更根本的：Java 侧新增了 `AcpSession` 内部类和 4 个桥方法，**手工转 smali 不现实**，必须先 `javac → d8 → baksmali` 再塞回 smali 目录，等于绕一大圈回到 dex 替换。

而 dex 替换的前提条件**已经用字节码验证成立**：`classes2.dex` 是孤立 dex（4.1 节）。所以直接换 dex 是更短、更可靠的路线，且完全不需要 apktool。

`apktool b` 还会重新编码 `resources.arsc`，有把包名/应用名/主题改坏的风险 —— 现在这条路 `resources.arsc` 的 sha256 与原包**完全一致**（见 5.2），风险为零。

---

## 五、验证输出（真实）

### 5.1 `aapt2 dump badging`

```
package: name='com.codexmobile.terminalapp' versionCode='76' versionName='0.3.1' platformBuildVersionName='15' platformBuildVersionCode='35' compileSdkVersion='35' compileSdkVersionCodename='15'
minSdkVersion:'26'
targetSdkVersion:'28'
uses-permission: name='android.permission.INTERNET'
...
```

包名未变、应用名未变、权限列表未变、minSdk/targetSdk 未变。

### 5.2 `apksigner verify -v --print-certs`

```
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): true
Verified using v3.1 scheme (APK Signature Scheme v3.1): false
Verified using v4 scheme (APK Signature Scheme v4): false
Verified for SourceStamp: false
Number of signers: 1
Signer #1 certificate DN: CN=Codex Mobile, O=CodexMobile, C=CN
Signer #1 certificate SHA-256 digest: 645db29f5e309974db097397c0f812fa5dde028c519f1b5ae26238e2f894f6f1
Signer #1 certificate SHA-1 digest: 8a08ec018908361939939385f502e9b3dc4565e0
Signer #1 key algorithm: RSA
Signer #1 key size (bits): 2048
Signer #1 public key SHA-256 digest: be554f6ae848e897d6e4874f002fee05c31e982f4dfc8954e10f374733e67a59
```

**v1 = false 是正常的**，原版 APK 也是 false：

```
$ apksigner verify -v CodexUI-0.3.0-signed.apk
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): true
```

原因：`minSdkVersion = 26`（Android 8.0），v2 已覆盖，apksigner 判定 v1 冗余。我另外用 `--min-sdk-version 23` 试过强制 v1，结果仍是 false —— 说明这是 apksigner 的策略而非参数问题。装 Android 8.0+ 完全没问题。

### 5.3 资源完整性（APK 内 vs 源文件 sha256）

```
MATCH     assets/www/index.html         len=6118   0a6252f066f0984632bbe0cb699084888f06c36dd8e7ff6a57a1b43830277b5a
MATCH     assets/www/app.js             len=29190  2e31bd3c2696291e11509bf44911b39b2931bf100eb77ec441485fcf2500570b
MATCH     assets/www/app.css            len=15550  252370566f3f2bd79cedd429bf5b96399ebe3b3fe2d14099652e3925470ae058
MATCH     assets/www/acp-bridge.mjs     len=11619  8d8fc455ccaadea1ccbbae93efa1a6d9830f141df66a78a04eabe9284c8244aa
MATCH     classes2.dex                  len=30352  37b4c7b3c0e11c0a3fd6f11d88b1f0bf88d4202ec33dd65a56a507e3d6cb4082
INFO      assets/runtime/rootfs-arm64.tar.xz  len=238418532
          dbbcba190fd07106a81e20d92a7b329de0957594538e6a899d43ee8c7ac66ea3   ← 与 manifest.json 声明一致
INFO      resources.arsc                 len=200580   ad00443d8926374686ab1e038335e6d3136352be4b5278444ab6157f097b1d3c
```

`resources.arsc`、`classes.dex`、rootfs 与原包**逐字节相同**（对比原始 APK）：

```
SAME  resources.arsc
SAME  assets/runtime/rootfs-arm64.tar.xz
SAME  assets/runtime/manifest.json
SAME  classes.dex
DIFF  AndroidManifest.xml      ← 只有 versionName/versionCode
```

条目数 313 → 314（新增 `assets/www/acp-bridge.mjs`）。

### 5.4 启动 Activity / Application 未变

```
A: android:name="com.codexmobile.terminalapp.AntigravityApplication"
    A: android:name="com.codexmobile.terminalapp.CodexShellXX"
```

Manifest 全树 diff（`aapt2 dump xmltree` 前后对比），**只有两行不同**：

```
    A: android:versionCode(0x0101021b)=76          (新)
    A: android:versionName(0x0101021c)="0.3.1"     (新)
    A: android:versionCode(0x0101021b)=75          (旧)
    A: android:versionName(0x0101021c)="0.2.73"    (旧)
```

### 5.5 新桥方法确实进了 APK 的 dex

从**已签名的 APK** 里把 `classes2.dex` 抽出来反汇编：

```
name          : 'acpStart'
name          : 'acpPrompt'
name          : 'acpStop'
name          : 'acpState'
name          : 'drainQueue'        ← 队列全部发出的修复
name          : 'permissionOutcome'
name          : 'failAll'           ← 断连唤醒
name          : 'writeLine'
```

### 5.6 `zipalign -c -v 4`

```
242492135 assets/www/acp-bridge.mjs (OK - compressed)
Verification successful
```

---

## 六、产物

| 文件 | 大小 | 说明 |
|---|---|---|
| `out\CodexUI-0.3.1-signed.apk` | 242,531,353 | **交付物**，可直接安装 |
| `out\CodexUI-0.3.1-signed.apk.idsig` | 1,918,393 | v4 签名附属文件（可选，`adb install --v4-signing-enabled` 用） |
| `out\CodexUI-0.3.1-aligned.apk` | 242,499,712 | 对齐未签名（中间产物） |
| `out\CodexUI-0.3.1-unsigned.apk` | 242,499,654 | 未对齐未签名（中间产物） |
| `codexmobile.keystore` | 2,658 | 自签 keystore（alias/pass 见本地私密文件|

**交付物 SHA-256**：

```
9abdf0e16f89161e0aba2e83beabda4304740ff9012c56ebfabc4dc700aae482  CodexUI-0.3.1-signed.apk
```

源文件：

```
41ba9ce44cd38860cbf441e7e0e7ee294afcdab2d196dd5bdbc3b4e2cd1e507d  src\CodexShellXX.java
2e31bd3c2696291e11509bf44911b39b2931bf100eb77ec441485fcf2500570b  src\www\app.js
252370566f3f2bd79cedd429bf5b96399ebe3b3fe2d14099652e3925470ae058  src\www\app.css
0a6252f066f0984632bbe0cb699084888f06c36dd8e7ff6a57a1b43830277b5a  src\www\index.html
8d8fc455ccaadea1ccbbae93efa1a6d9830f141df66a78a04eabe9284c8244aa  src\www\acp-bridge.mjs
37b4c7b3c0e11c0a3fd6f11d88b1f0bf88d4202ec33dd65a56a507e3d6cb4082  dexout\classes.dex
d808dfd1da4f8ded29e9834507f050180ef7557c13bd710ca0dabb965d698e6b  src\agy（未改）
```

工具（可复现）：

```
tools\repack.js        不依赖 apktool 的 APK 重打包器（AXML 补丁 + zip 重组）
tools\capture-acp.js   直连 codex-acp 抓原始 ACP 报文
tools\test-appjs.js    app.js 回归测试（19 项，真实报文回放）
```

---

## 七、装到手机后怎么测

### 7.1 安装

```bash
adb install -r CodexUI-0.3.1-signed.apk
```

**首次启动会解包 rootfs（约 1.0 GB），给足时间和空间。** 桌面空间检查：

```bash
adb shell df -h /data
```

> 覆盖升级已有安装会因签名不同失败。要么先 `adb uninstall com.codexmobile.terminalapp`，要么用原机器的 keystore 重签（证书 SHA-256 `07:73:F8:8E:…:EF:83`）。

### 7.2 应该看到的 logcat

```bash
adb logcat -s CodexUI:V
```

**启动阶段**：

```
I CodexUI: onCreate runtime=true launcher=true
I CodexUI: runtime=true launcher=true
```

`runtime=false` 或 `launcher=false` → 反射路径变了，见 8.1。

**发第一条消息后**（原生 ACP 通道）：

```
I CodexUI: AcpSession init=30000 new=60000 prompt=1800000 perm=allow_always
I CodexUI: ACP ready session=01a26a22-89ae-75e1-941c-a3215a297f70
D CodexUI: acp stderr: ...（codex-acp 自己的日志，正常）
```

**工具调用时**（每次被自动放行都会打一行，方便审计）：

```
I CodexUI: ACP permission allow (allow_always): shell
```

**旋屏后**不应该看到新的 `ACP ready`（会话被复用）；**按返回键退出**应该看到：

```
I CodexUI: acp stderr: ...（进程退出）
```

**HTTP 降级通道**（原生失败时自动切换）：

```
D CodexUI: console: 原生 ACP 桥不可用，切换本地 HTTP 桥…
```

此时 `adb shell cat /data/data/com.codexmobile.terminalapp/files/.codex-mobile/acp-bridge.log` 能看到 Node 侧日志。

### 7.3 界面行为验收

| 操作 | 期望 |
|---|---|
| 发「你好」 | 逐字流式出现回答，不是一次性蹦出 |
| 让它跑命令（如「看看当前目录有什么文件」） | 出现「工具」卡片，可点开看输出；**不应**出现标题为 `hook xxx` 或空标题的卡片 |
| 连发两轮 | 第二轮回答**不会**追加到第一轮消息末尾 |
| 点「新对话」 | 消息清空；logcat 出现新的 `ACP ready session=<新 uuid>` |
| 点「新对话」后再发消息 | 不需要重新等 30s 冷启动（已预热） |
| 未登录状态发消息 | 显示「Codex 未登录。请在 App 的终端里执行：codex login」 |
| 点开终端跑 `codex login` | 能完成设备码授权 |

### 7.4 验证 ACP 真的在跑

```bash
# 手机 rootfs 内
adb shell run-as com.codexmobile.terminalapp ls -la files/.codex-mobile/bin/
# 应看到 codex / codex-acp / bwrap / antigravity / codex-engine

# 看 session 是否建立（logcat 里搜）
adb logcat -s CodexUI:V | grep "ACP ready"
```

---

## 八、已知限制与未解决问题

### 8.1 未在真机上验证（最重要的限制）

**本次所有验证都在 Windows 主机上完成，没有一台可用的 Android 设备**（`adb` 不在 PATH，`adb devices` 无输出）。具体来说：

- ✅ 已验证：Java 编译、dex 生成、dex 内容、APK 重打包、签名、资源哈希、Manifest 正确性、`app.js` 逻辑（真实报文回放 19 项）、`acp-bridge.mjs` 与**真实 codex-acp 1.12.0** 的端到端对话（真的拿到了模型回复）
- ❌ 未验证：装到手机上后 `runtime/launcher` 反射是否成功、rootfs 解包、WebView 里 `fetch('http://127.0.0.1:17817')` 是否被 network_security_config 放行、真实 proot 下的进程存活、长时间稳定性

**装到真机后第一个要看的就是 `adb logcat -s CodexUI:V` 里的 `runtime=true launcher=true`。** 如果是 false，Java ACP 和 `exec` 都不通，整个 APK 只剩 UI —— 但那时 HTTP 桥也起不来（它依赖 `exec`）。这是当前架构的单点依赖。

### 8.2 network_security_config 的 localhost 明文放行 —— 未独立验证

lead 说 `res/8G.xml` 里 `localhost`/`127.0.0.1`/`10.0.2.2` 是 `cleartextTrafficPermitted="true"`。我信任这个结论（没有独立的 XML 解析工具去复核 `resources.arsc` 里的资源表映射），但**如果它不成立，HTTP 降级通道会静默失败**，表现为 `startHttp()` 里 fetch 抛异常 → 显示「本地 ACP 桥启动失败」。

原生 ACP 通道不走 HTTP，不受此影响。所以**优先保证原生通道可用**。

### 8.3 v1 签名为 false

见 5.2。原版 APK 同样如此，Android 8.0+ 无影响。如果目标设备有 Android 7.x 或更老（`minSdkVersion` 是 26，装不上，所以实际不会发生）。

### 8.4 `session/request_permission` 默认全放行

**这是危险默认**，README 已加说明（4.3 节对应位置）。`--sandbox=danger-full-access` + `allow_always` 意味着 Codex 可以不经确认执行任意命令、改任意文件（在 proot 的 `/root` 内，以及 bind 进去的 `/sdcard`、`/storage/emulated/0`）。

要收紧：

```java
// 改 prefs，下次启动生效
getSharedPreferences("codexui", MODE_PRIVATE).edit()
    .putString("acp_permission_policy", "allow_once").apply();
```

`allow_once` 仍会自动放行（没有 UI 让用户点），只是不"记住" —— 在当前实现里两者行为差异不大，因为自动应答没有交互。**真要人工审批，需要把权限请求推到 UI 上做二次确认，这是下一步工作。**

### 8.5 hook 噪音过滤是启发式的

目前靠 `title` 前缀、`toolCallId` 前缀 `codex-hook-`、以及 `rawInput` 里的 hook 事件名三路匹配。如果 codex-acp 改了 `toolCallId` 的命名规则，hook 卡片会重新冒出来。已知的 hook 事件名：`sessionStart`、`userPromptSubmit`、`stop`。

比较稳的做法是让 `acp-bridge.mjs` / Java 侧按 `update.kind === 'execute' && rawInput.eventName` 判断，但 `tool_call_update` 那条里 `rawInput` 变成了 `rawOutput`，字段名会变 —— 所以现在的三重启发式是折中。

### 8.6 历史会话回放没做

侧栏的会话列表只记标题，点击仍是 `toast('历史会话回放即将接入')`。`session/resume` 能力 codex-acp 是支持的（`sessionCapabilities.resume`），但需要前端存 `sessionId` 并在恢复时调 `session/resume` 而不是 `session/new`。不在本次范围。

### 8.7 `src/agy` 与 rootfs 内的 `agy` 不是同一份

`src/agy` 是单引擎精简版（直接转发 `codex-acp`），rootfs 里的 `/root/.local/bin/agy` 是双引擎路由器（读 `engine` 文件决定转 Codex 还是原版 Antigravity）。两者对 `agy acp --message-streaming --dangerously-skip-permissions` 的处理**结果一致**，所以不影响功能。

但如果将来要改 `agy` 的行为，改 `src/agy` **不会**影响 APK —— 它在 rootfs 里，需要重新打 `engine/CodexMobile-engine-*.tar.gz` 或让用户在手机 Ubuntu 里手动覆盖。本次未改 `agy`。

### 8.8 一次 `render()` 全量重建仍在

`patchMsg()` 优化了流式 chunk 的路径，但新增消息、新对话、工具卡片更新仍走全量 `render()`。长对话（几百条消息）时切会话可能有可感知的延迟。未优化。

---

## 九、变更文件清单

| 文件 | 变更 |
|---|---|
| `src\CodexShellXX.java` | 大改。`AcpSession` 改 static、独立 `ioLock`、`failAll` 断连唤醒、`drainQueue` 队列全发、生命周期跨 Activity、超时可配、权限策略可配、`authHint` 未登录提示、`execPool` 静态化、`emit` 静态化、`InvocationTargetException` 解包 |
| `src\www\app.js` | 大改。hook 三重过滤（含 `toolCallId` 前缀）、空收尾 chunk 过滤、`acp_done` 清 `acpMsg`、`newSession` 立即重开、`acp_auth` 可读错误、`patchMsg` 局部更新、HTTP 降级通道接入、`escalateToHttp` 自动切换 |
| `src\www\acp-bridge.mjs` | **新增**。Node 内置模块实现的 ACP → HTTP/SSE 桥，端口 17817 |
| `src\www\app.css` | 加 `.mstat` 一行（状态提示样式） |
| `src\www\index.html` | 未改 |
| `src\agy` | 未改（确认无需改，见 3.1） |
| `tools\repack.js` | **新增**。不依赖 apktool 的重打包器 |
| `tools\capture-acp.js` | **新增**。ACP 报文抓取 |
| `tools\test-appjs.js` | **新增**。前端回归测试 |
| `README.md` | 追加 ACP 章节与危险默认说明 |
