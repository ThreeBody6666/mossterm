# MossTerm（原 Codex Mobile）开发与测试记录（更新至 0.9.2 正式版）

最新正式版为 **MossTerm 0.9.2（vc106）**（扩展插件中心、Codex 官方风推理强度、Antigravity 思考强度滑条插件、顶栏额度液位胶囊、黑曜棱镜主题与特权 `app_process` 虚拟屏重构，见 6.23）。0.9.1 见 6.22，0.9.0 见 6.21，0.8.0 见 6.20。初次使用请看[上手指南与检查表](QUICKSTART-v94.md)。

## 1. 目标

把 Codex 搬到 Android：原生壳负责运行 Ubuntu/PRoot 与 `codex app-server` / ACP，WebView 负责移动端 UI；保留原生桥（文件、终端、会话）。

基底是 Antigravity Mobile 0.2.73 的重打包版本，包名 `com.codexmobile.terminalapp`。

## 2. 环境

- 手机：测试机（arm64-v8a），Android 16，arm64-v8a
- PC：Windows，Android SDK build-tools 36.1.0，JDK 21
- 运行时：Ubuntu 24.04.5 / PRoot / Node 24
- UI：WebView + `src/www/app.js` + `acp-bridge.mjs`

## 3. UI 迭代

### 3.1 第一版：Field Notes

暖纸、左对齐、编号快捷操作。已能渲染，但整体偏平，信息集中在中段。

### 3.2 第二版：Codex 生成

通过 `dsh-codex-app-provider` 启动 Codex（`xingchiapi/gpt-6.1-sol` / `ultra`）改写 UI，产出：

- `src/www-codex/index.html`
- `src/www-codex/app.css`

这一版有更明确的首屏状态与编号命令表，但仍偏“设置页”。

### 3.3 早期界面 Terminal Manuscript

vc84 使用了以下设计。

- 暖纸 / 墨色 / 单柿红信号色
- 衬线标题 + 等宽元数据
- `READY / WORKSPACE / LOCAL` 状态行
- 编号命令表
- 终端式 `›` 输入条
- 首屏底部显示 `MODEL / REASONING`

早期概念稿保存在 `src/www-concept/`。

![UI](assets/ui-concept.png)

### 3.4 vc86 项目工作区与对话

首页提供项目阅读、检查改动和排查测试三种可编辑的快捷提问。底部输入框随键盘尺寸变化，支持引用文件、切换引擎返回的模型和推理强度、停止生成和返回最新消息。主题可以跟随系统，也可以手动设为浅色或深色。

会话可以按标题和目录查找、改名、二次确认删除。工作区支持目录分页、筛选和 UTF-8 文本预览。选择「在此新建对话」后，原生进程和终端会采用同一个起始目录。会话恢复失败时，应用保留本地正文并暂停发送。

![vc87 桌面浏览器示例](assets/preview-v87.png)

### 3.5 vc88 从对话进入项目操作

参考本地 dsh-Go 用户指南（`d5ad25c`）的对话、渠道、分享、外观和设置流程，按移动端编程任务组织菜单。首页直达项目文件和 Git 差异，输入框支持排队与中断，设置里可以管理模型渠道、运行权限、通知、外观和键盘操作。项目切换按真实目录建立会话，归类会话则使用单独的对话文件夹。

![vc88 桌面浏览器示例](assets/preview-v88.png)

### 3.6 vc90 双引擎、模型选择与系统栏

vc90 在顶栏加入 Codex / 反重力双引擎入口。切换引擎会新建会话，会话身份按 engine、cwd、channel、restricted、localId、connectionId 绑定；活动任务期间不切换，反重力不会回退到 Codex 渠道或备用 HTTP 桥。反重力使用底包内 Antigravity CLI 1.5.29 的 ACP；未登录时 `session/new` / `session/resume` 返回 `-32000 Authentication required`。原生登录由 `AntigravityLogin` 调用 `antigravity login --no-browser`，提供 `login --status` 查询，授权码只进入该 CLI 进程的 stdin。

模型设置改为可搜索的页内模型面板：模型列表带说明，固定搜索和推理档位区，适配小屏与输入法。系统栏与页面 `--paper` 同色（浅色 `#fcfdfb` / 深色 `#121816`），主题可跟随系统或手动选择并持久化；打开面板时把面板/遮罩底色同步到系统栏，Android 10+ 关闭系统对比色遮罩并按底色亮度设置图标深浅，edge-to-edge 时由 split drawable 显示上下两种底色。

![vc90 双引擎、模型面板与系统栏](assets/preview-v90.png)

## 4. APK 版本

| 版本 | versionCode | SHA-256 | 状态 |
|---|---:|---|---|
| 0.3.1 | 76 | — | 原始基底，历史 |
| 0.3.2 | 77 | `78927BA3547F27F0EF5EFA894BD36460939F39D4D9208D8D28EFD01FEF9AF19F` | 已签 |
| 0.3.3 | 78 | `9186C0C09174B91BEF75940D1C85922A7ED6634C84E186EF57EADA5B0EAF441A` | **真机已装，UI 渲染通过** |
| 0.3.4 | 79 | `0131473072178A218E3B2CC80A4EC552D3A23860BF48448D2BD3CE39144FD467` | 反射修复 |
| 0.3.5 | 80 | `DF2CEE0D85C4D5067B3D8E3DC958B327ABFAEAD047D82BFFD25AC4B906951967` | RuntimeService 启动 |
| 0.3.6 | 81 | `6E8EFD693A639AAA85647B1AE142A948DBCDF114620A3D8C272ACC8D07AA3A1F` | WebView 布局修复，真机安装 |
| 0.3.7 | 82 | `B9E9A7E92F08DD8A9CDE61D51E6DA0320EF9E9618D141F7E49776CA6F413CA96` | 顶部空白修复；2026-12-19 真机 0.3.6 → 0.3.7 覆盖升级成功，顶栏空白消失 |
| 0.3.8 | 84 | `32cf29c7e5e14ea3eca59bcbd8ac2537d2e43eaea1e4c280203d7498ae5718d6` | 真机已装，Ubuntu 和 ACP 会话就绪，在线回复待登录验证 |
| 0.3.8 Preview | 85 | `c89b619665a4dd1b7c71b59f87f2fc13881dfc4c39e08dd08c6080f864e8db7d` | 独立包名，本地验证通过，未安装 |
| 0.3.9 Preview | 86 | `ea6649268ef6715bd5606746c3c23fccee9981d8fa5a134b83987cad2636793e` | 独立预览包，本地签名、内容核对和离线测试通过，未安装 |
| 0.3.9 Preview | 87 | `b3036c57cbf1325b930f32387099d3fa38a4fbc8e5895f85f08b42a933ce52c5` | 修复停止与重载，浏览器、JVM 和 ARM64 引擎已离线联调，未安装 |
| 0.4.0 Preview | 88 | `a3a1ee7b572aa17741fd5c0293c364c18f79f884556204dd5f565f8a489741e9` | 项目工作台、模型渠道、排队、附件与分享，已签名并通过离线联调，未安装 |
| 0.4.0 Preview | 89 | `9ec39444348b98463f99144b7b994af91c5bfa585a514e15dbdb3b926c054bb6` | 改进通知启用与状态刷新，签名证书同 vc88，离线验证，未安装 |
| 0.4.1 Preview | 90 | `96f3ec14456ec6fb9ee5b3f6a89c7d0eaa0208270d0156fb5b1bcb9422c80db4` | 双引擎、模型面板、系统栏同色与反重力登录；本地签名与离线验证通过，Android 15 x86_64 模拟器界面验收通过、原生引擎受 x86_64 库限制未启动；未真机安装、未在线登录 |
| 0.4.2 Preview | 91 | `a00315ecc2f796ee8bb44ec33cd3ca1fa292b8f1fef1f1d3a11759e9261cdcb1` | 恢复随包命令搜索路径，补充启动失败原因和模型面板重连。签名及 ARM64 离线验证通过。 |
| 0.4.3 Preview | 92 | `ad0552712629b41fb88a1c8bd6bdb06792c3fb1f6a14ba432b332b104c659171` | 新增与已保存渠道都可测试连接、拉取并搜索模型。签名及 ARM64 离线验证通过。 |
| 0.5.0 Preview | 93 | `9f353d8709418d03694b03acc684fcf16f1a22ef47b3bdf42f25d0c9434b17b6` | 纯聊天、同渠道多模型、上下文预览、首启选择与运行时诊断。签名和离线回归通过，模拟器使用独立测试包。 |
| 0.5.1 Preview | 94 | `61d0cd9b4cf8fafeadc6cc49a7b22081465d6964a7a0039453d0147c1f265713` | 会话记录通栏、可中断的开合动画、左滑返回和 Android 返回键处理。签名和离线回归通过。 |

APK 是约 242 MB 的本地产物，不提交到仓库；可通过本地 `out/` 或 Release 分发。

0.3.7 Release：
`https://github.com/ThreeBody6666/codexmobile/releases/tag/v0.3.7`

APK 资产：
`https://github.com/ThreeBody6666/codexmobile/releases/download/v0.3.7/CodexUI-0.3.7-signed.apk`

## 5. 关键修复

### 5.1 反射 runtime 选错对象

日志：

```text
java.lang.ClassCastException: Y1.u cannot be cast to java.io.File
```

原因：`J1/a.f` 是 ViewModel（`V1/l`），不是 proot runtime；真正 runtime 在：

```text
J1/a.e  -> Y1/u
Y1/u.e  -> V1/l
```

修复后日志：

```text
runtime=true launcher=true class=V1.l
```

### 5.2 WebView 0x0

早期用匿名 `ViewGroup` 且没有实现 `onMeasure`，WebView 被测量为 `0,0-0,0`，截图黑屏。

改为：

```java
FrameLayout root = new FrameLayout(this);
FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -1);
root.addView(web, lp);
setContentView(root);
```

### 5.3 顶部空白

原因：同时使用了

```java
lp.topMargin = getStatusBarHeight();
root.setFitsSystemWindows(true);
```

状态栏 inset 被算两遍。0.3.7 去掉了 `topMargin` 和 `fitsSystemWindows`，让内容区域自然落在状态栏下方。2026-12-19 真机验证：设备从 0.3.6 同签名覆盖升级到 0.3.7（未卸载、未清数据），安装器显示 `0.3.6 -> 0.3.7` 并成功完成，打开 App 后顶栏空白消失。

### 5.4 后续 UI 细节优化（0.3.8 vc84 已含）

2026-12-19 又修正了几处移动端交互与视觉细节：Toast 使用现有主题变量；粗指针设备隐藏桌面键盘提示并设置 `enterkeyhint`；中文输入法确认候选词时不误发送（聊天与终端输入框）；终端关闭按钮和输入框占位符在深色栏中可见；首屏 `01` 水印置于内容层下方；补充等待态文字样式；触屏建议项不保留 hover 位移；消息记录自己的引擎名，切换引擎后旧消息不改名；工具卡片展开状态保留；流式输出取消平滑滚动；抽屉底部「终端 / 关于」按钮补上样式；终端/工具命令在深色背景上改用高对比强调色与弱化色；上翻阅读历史时流式输出不再把列表拽回底部（仅底部附近跟随，发送消息/窗口尺寸变化仍滚到底）；顶栏引擎名过长时省略不撑破布局；输入框禁用自动大写/纠错，引擎选择底部面板限高可滚动；新建对话时清空输入框并刷新发送按钮；禁用 WebView 字体自动放大。

这些改动已随 0.3.8 vc84 装上真机（2026-12-25）。后续改动已单独打入 vc85 预览包，见第 6.4 节。

## 6. rootfs 安装（2026-12-19 更新）

原阻塞：自定义壳只调用了 `RuntimeService`（前台通知服务），没有走原 App 的 rootfs 安装器；`files/runtime/rootfs/bin/bash` 不存在，真机日志为：

```text
Codex 引擎已停止
Y1.m: Ubuntu 运行时尚未安装或 native 二进制未解压
```

`V1/l.e()` 检查：

```text
files/runtime/rootfs/bin/bash
nativeLibraryDir/libproot.so
nativeLibraryDir/libproot-loader.so
```

APK 内已有 `assets/runtime/rootfs-arm64.tar.xz`（238,418,532 bytes，`runtime/manifest.json` 记录的 sha256 为 `dbbcba19…`）。

### 6.1 真机安装流程（0.3.8 vc84）

- `CodexShellXX.ensureRuntime(AcpSession owner)` 使用 `owner.runtime` / `owner.runtimeRepo`（与该 AcpSession 启动器/仓库配对，不受 Activity 重建影响）。
- 运行时未就绪时调用 `Y1/u.c()`，由原 App 的 `Y1/o` 协程执行安装；随后等待安装 Job（`Y1/u.o`，`W2.j0.a()Z` 判活跃）结束，并检查 `V1/l.e()`。运行状态（`Y1/u.g` 的 `getValue()`）用于补充失败信息。
- 只有 Job 已结束且 runtime 就绪才会启动 ACP；Job 结束但 runtime 仍未就绪时会带上运行状态报错。会话关闭时不抢停正在进行的安装，完成后才退出。
- `ensureRuntime()` 返回后才调用 `RuntimeService` 的 `a()` 获取引用（引用计数 +1），`closeQuietly()` 配对调用 `i()` 释放；`acpStop` / `finish` 的关闭路径都会走 `closeQuietly()`。
- 真正的底层安装器是 **`O1/r.j(Y1/v manifest, M1/Q progress, L1/d cancel)`**：`Y1/u.c()` → `Y1/o` → `O1/r.j`。`O1/q` 只是 `O1/d.b()` 的挂起续体（数据库查询），与 rootfs 无关；`decompiled-fallback/RuntimeInstallCoroutine.java` 是 `Y1/p`，负责运行时就绪后安装 `agy` CLI，也不是 rootfs 安装。
- 安装器要求：`files/runtime/rootfs` 切换前约需 `uncompressedBytes × 1.25` 空间（当前 manifest `uncompressedBytes=1,001,000,000` → 约 1,251,250,000 bytes ≈ 1.25GB 可用空间）；`assets/runtime/rootfs-arm64.tar.xz` 必须是 **STORED**（不压缩）的 APK entry，否则 `AssetManager.openFd` 失败。

### 6.2 验证状态

- ✅ `CodexShellXX.java` 已通过 `javac --release 8` 与 `d8 --min-api 26` 编译验证（2026-12-19；本机旧 d8 8.2.2 需先跑 `strip_inner.py` 去匿名内部类属性）。
- ✅ 2026-12-25 真机：0.3.8 vc84 安装成功（sha256 `32cf29c7e5e14ea3eca59bcbd8ac2537d2e43eaea1e4c280203d7498ae5718d6`）。官方 0.3.7 因签名不同先卸载，再用系统安装器装 0.3.8（安装来源 Shell）。
- ✅ rootfs 安装：首次启动自动开始，约 94 秒后 logcat `CodexUI` 出现 `ACP ready session=01a2adbc-7e5b-72e1-93fc-a36db777be35`（此前 `runtime=true launcher=true class=V1.l` → `AcpSession init=30000 new=60000 prompt=1800000 perm=allow_always`），即 `V1/l.e()` 已就绪。
- 🟡 ACP：`initialize` + `session/new` 通过（上面的 session id）。在 UI 发「请只回复两个字：测试」后界面显示「Codex 未登录。请在 App 的终端里执行：codex login … 原始错误：Provider request failed」——session/prompt 已到引擎，`agent_message_chunk` 需登录后才可验证。

### 6.3 尚未验证的范围

vc86 至 vc90 在 Android 设备上的首次运行、输入法和返回键、系统恢复、设备码登录及真实在线回复仍待验证。Android 16 的通知、系统文件选择器、语音服务和前台服务行为也未在这次测试中覆盖。预览版与 vc84 分开使用应用目录，无法直接继承 vc84 的 Ubuntu 数据或账号。

vc90 的 Android 15 x86_64 模拟器验收结果见 6.10：生产包系统栏同色、模型面板、引擎菜单等界面项通过；原生引擎因底包缺少 x86_64 `libproot.so` / `libproot-loader.so` / `libtalloc.so` 未启动，因此生产包的模型列表/搜索、推理档位、反重力未登录提示未能验证（独立离线 UI 测试包另行全项验收，见 6.10）。反重力在线登录、真实模型服务和真机安装均未验证。

### 6.4 vc85 本地预览包

`out/CodexPreview-0.3.8-v85.apk` 使用独立包名 `com.codexmobile.terminalapp.preview` 和应用名 `Codex Preview`。它包含 vc84 快照之后的安装任务复用、引擎状态与重试、会话隔离和断线防重发修复。v2/v3 签名、对齐、前端资源、原生壳 DEX 和 rootfs 完整性已在本地核对。**尚未安装到真机**，第 6.2 节的真机结果仅适用于 vc84。

vc85 关闭会话时，旧会话会退出等待，安装任务继续运行。新会话会复用已有任务，等安装结束且运行时就绪后再启动 ACP。

### 6.5 vc86 本地预览包

`out/CodexPreview-0.3.9-v86.apk` 继续使用预览版独立包名。网页、启动图标和原生桥已同时打入包内。完整构建和测试命令见 [README](../README.md)。在 JDK 21 上加入 `javac -parameters` 后，本地 D8 8.2.2 可以直接处理内部类。两次独立编译生成相同的原生 DEX。

- ACP 支持 `session/resume`、`session/set_config_option` 和 `session/cancel`。终端设备码登录入口预填命令，用户确认执行后才启动登录。连接成功不会自动重发旧消息。
- 工作区入口限定在应用 Ubuntu 的 `/root` 内，项目目录作为独立参数传给 shell。新进程启动前验证物理路径，目录无法进入时停止。引用路径不会自动把文件预览正文加入消息。
- 原生权限请求只提供本次同意或拒绝，缺少界面、请求已过期或没有单次授权选项时均拒绝。额外权限请求与回合绑定，HTTP 备用通道默认拒绝。应用的终端仍由用户直接执行命令。
- 取消后等待引擎确认。原生通道超时 2 秒，HTTP 备用通道超时 2.5 秒，超时会断开旧连接并提示检查任务结果。取消不会回滚已产生的改动。
- 本地缓存与引擎会话分开管理。较早的记录可能因容量限制被清理，旧版只有标题的记录无法恢复正文。工具命令、完整工具输出与终端输出不进入 UI 会话缓存。

### 6.6 vc87 联调修复

`out/CodexPreview-0.3.9-v87.apk` 共 242,670,823 字节。预览包的包名沿用 vc86，设置页显示 vc87。原生层和网页随包一起更新。

- 启动队列和当前回合在同一把锁内交接。发送前停止会撤下原消息，已经开始写入时会等写完再发取消通知。只有收到引擎确认或确定未提交时才显示已停止。
- 消息绑定原生连接、本地对话和回合。页面重载时可接回排队和运行中的消息。最近一轮最多 12 万字符的回复正文和分块序号只暂存于原生进程内存，按相同标识补回，重复回调不追加文字。原生进程退出后只能依赖本地保存的记录及引擎会话。
- 回合已结束、确认界面消失、请求已过期或只有持久授权选项时拒绝额外权限。工具内容、终端输出和授权请求均不进入回复暂存。

### 6.7 vc88 对话、渠道与项目协作

`out/CodexPreview-0.4.0-v88.apk` 共 242,781,688 字节。与 vc87 的包名、签名证书一致。两个 provider 使用预览版命名空间。独立离线演示不打入 APK。

- 模型服务可选 Responses 或 Chat Completions。自定义渠道通过原生窗口接收密钥，保存在本次进程中，每个会话固定渠道。Chat Completions 流式工具调用会先拼接片段，检查整批对象语法、工具名称、重复调用及结束状态，再交给本地引擎。断流、达到输出限制或渠道失败不会转发到其他服务。
- 输入框支持目标、计划提示、常用提示、图片和文件、语音及最多 8 条待发消息。普通停止、连接失败、重载后必须手动继续。中断后发送会等上一轮取消确认，不支持修改已经发送的请求。只读会话以只读参数启动并拒绝额外授权。
- 会话正文和索引写入失败时尝试恢复原值，激活失败保留项目和输入框。两个本地存储键之间不具备跨进程事务保证，写入过程中被强制结束仍有丢失风险。回放或从消息分支只会生成可编辑的摘录草稿。
- 工作区支持 UTF-8 编辑与冲突检查，代码块可另存。Git 显示当前改动、提交历史和分支，单文件审查草稿可带完整提交 ID。ZIP 导入写入新目录，导出先核对清单并在私有缓存暂存，检测到文件变化会要求重新选择。系统创建的空文档或外部存储写入失败需要另行检查。
- 后台任务提醒默认关闭，启用后只显示完成、失败或等待授权的固定文案。应用回到前台会清除任务提醒。不会自动同意工具请求。

### 6.8 vc89 任务提醒修订

`out/CodexPreview-0.4.0-v89.apk` 共 242,781,688 字节。与 vc88 同版本名称，同签名且版本编号更高。保留底包的最低 SDK 26 和目标 SDK 28。首次查看设置不会创建「任务提醒」类别。只有用户启用或已经保存了启用偏好才会创建该类别。对于由系统决定通知授权时机的版本，应用提供本应用通知设置入口，回到前台时刷新状态。其他底包服务可能有各自的通知类别。

![vc89 项目、模型渠道与导出](assets/preview-v89-workflows.png)

### 6.9 vc90 双引擎与系统栏

`out/CodexPreview-0.4.1-v90.apk` 共 242,806,397 字节，versionName 0.4.1，versionCode 90。签名证书与 vc89 相同；包名仍为 `com.codexmobile.terminalapp.preview`；最低 SDK 26、目标 SDK 28 与 vc89 一致。本地预览包由以下步骤构建。`javac --release 8 -parameters` 编译 `src/*.java`（含新增的 `src/AntigravityLogin.java`）→ D8 `--min-api 26` → `node tools/repack.js "$BASE_APK" "$build/unsigned.apk" src/www "$build/dex/classes.dex" 0.4.1 90 --preview` → zipalign → apksigner；随后核对 v2/v3 签名、证书与 vc89 一致、包名/版本、权限与特性清单、22 项 APK 内容及 rootfs 摘要。

- 反重力 ACP 使用底包内 `antigravity 1.5.29`；未登录 `session/new` / `session/resume` 返回 `-32000`。切换引擎、恢复旧会话和异步回调按引擎身份隔离；旧版无引擎字段的会话按 Codex 恢复。
- 原生登录 `src/AntigravityLogin.java`：`Codex.antigravityLogin(boolean checkOnly)` 返回 started/busy/unsupported，最终事件 `window.onNative('antigravity','signin', JSON)` 为 `{ok, checkOnly, cancelled?, error?}`，不传账号。`--status` 查询状态；登录对话框只展示校验过的 accounts.google.com https 链接与复制入口，授权码只写子进程 stdin；超时、重复提交、跨代回调、慢启动取消、stdout/stderr 双流和跨块 URL 分隔符均有保护。测试覆盖这些路径。
- 系统栏与页面同色，主题 mode=system/light/dark 持久化（仅 mode，不持久化临时浮层色）；Android 10+ 关闭系统对比遮罩并按 top/bottom 各自亮度设置图标，Android 15+ edge-to-edge 用 split drawable 显示上下两种底色；`Codex.setChromeStyle(mode, top, bottom)` 在 system 模式下也响应面板/遮罩色。
- 模拟器界面验收与原生阻塞见 6.10；**未在真机安装，未完成在线登录或真实模型服务验证**。

### 6.10 vc90 Android 模拟器验收（2026-12-26）

在另一台 Windows 电脑的 Android 15/API35 x86_64 模拟器（Android 15 x86_64 AVD）上安装并核对 vc90：安装包为 242,806,397 字节，SHA-256 与本地一致。仅操作该模拟器，未触碰真机。

- 通过：浅色主页状态栏、页面中部、底部导航区均为 `#fcfdfb`，无 `#f7f4ed`；深色主页同点均为 `#121816`（输入区 `#1d2622`）。模型面板有标题、切引擎、设置与关闭，深色面板 `#121816`/顶部遮罩 `#0f1a17`，浅色面板 `#fcfdfb`/顶部遮罩 `#a9b1ae`，底部与面板同色。引擎菜单显示 Codex（Codex 账号，选中）与反重力（Antigravity · Google 登录），切到反重力后顶部、输入框占位与模型面板标题随之变化并可切回。会话设置页脚显示 `Codex Mobile · 0.4.1 Preview · vc90 · Ubuntu ARM64`。
- 阻塞（生产包）：默认安装 `primaryCpuAbi=x86_64` 时 Ubuntu rootfs 安装报错「rootfs 已存在，但 PRoot 或 loader 不在 nativeLibraryDir」；APK 的 `lib/x86_64` 没有 `libproot.so`、`libproot-loader.so`、`libtalloc.so`（仅 `arm64-v8a` 有）。改用 `adb install --abi arm64-v8a` 后 rootfs 安装成功，但引擎启动失败：`libproot.so` 报 `library "libtalloc.so" not found`（同目录存在），手动运行 loader 报 `couldn't reserve 360775159808 bytes of address space at 0x200000`。Codex 与反重力都显示「引擎连接已断开/重试」，`acpState ready:false closed:true`。因此生产包的模型列表加载/搜索、模型选择/置顶、底部固定推理档位、反重力未登录 Google 提示均未能验证；空列表状态下面板实测约占全屏高度的 55%。
- ANR 复查：`/data/anr` 有 2 份 trace：`anr_2026-12-26-17-09-46-224`（pid 4419，x86_64 首次安装首启，Waited 5003ms）与 `anr_2026-12-26-17-12-00-559`（pid 4954，arm64-v8a 重装后首启，Waited 5000ms）。Subject 为 `Input dispatching timed out ... FocusEvent(hasFocus=false)`，包 `com.codexmobile.terminalapp.preview/com.codexmobile.terminalapp.CodexShellXX`。两份 main(tid=1) 栈均为 `pthread_cond_wait ← DrawFrameTask::drawFrame ← HardwareRenderer.nSyncAndDrawFrame ← ThreadedRenderer.draw ← ViewRootImpl.performTraversals ← Choreographer.doFrame`；RenderThread 在 `TrichromeLibrary.apk`（WebView 原生绘制）。两份记录都来自新安装后首次启动时的通知权限弹窗焦点切换。保留数据的两次冷启动（718ms、670ms）未再出现 ANR，但仍记录了 3751ms、3906ms 长帧。上述堆栈指向首帧绘制等待，具体成因还需更多设备验证。
- UI 测试壳二次验收（与生产包区分）：独立离线 UI 测试包 `UiCheck-v90.apk`（517,372 字节，SHA `ebf24e72…0eb6`；`qc.xz` 15,020 字节，SHA `2665a3bb…f4788`；包 `com.codexmobile.terminalapp.uicheck` / `OfflineUiActivity`，原始清单没有 uses-permission，系统列出的 POST_NOTIFICATIONS 未授权，无 INTERNET，无真实引擎、登录或模型请求）在该模拟器全项通过：12 模型长目录可滚动（scrollHeight 615 > clientHeight 417）且推理栏固定；过滤 Sol 为 4/12；空结果 zzzz 显示「没有找到匹配的模型」与「清空搜索」；选 GPT-6.1 Terra 后左下按钮与首行置顶高亮带勾；推理档位低/中/高/超高（超高 aria-pressed=true，重开与深色保持）；搜索键盘上移、IME 过滤、返回先关键盘再关面板；浅色面板 `#fcfdfb`/遮罩 `#a9b1ae`，深色面板/底部 `#121816`/遮罩 `#0f1a17`；切反重力显示「反重力需要单独登录 Google」「去登录」「登录后可以发送，草稿会保留」「● 待登录」，未点去登录、未真实登录，可切回 Codex。测试壳「浏览目录」报 `Codex.exec is not a function` 属测试壳未实现该接口的边界，不代表生产包问题。上述 UI 结果只证明界面；生产 vc90 引擎在 x86_64 模拟器上仍因 libproot/libtalloc 无法连接。
- 未验证：真机安装、在线登录、真实模型服务、生产包在 x86_64 模拟器上的原生引擎启动。验收报告 `v90-emulator-acceptance.md`、`v90-anr-review.md`、`qc-v90-acceptance.md`、`INDEX.md` 与截图保存在电脑验收目录的 `qa/` 下。

### 6.11 vc91 引擎启动与重连（2026-12-27）

Ubuntu 的 `/etc/profile.d/antigravity.sh` 会在 `bash -lc` 启动时重设 PATH。vc90 按绝对路径启动 `codex-acp` 后，桥接程序还需要按名称启动 `codex`。在 ARM64 Linux 临时目录中，使用两版编译出的默认启动命令、相同的随包二进制和模拟的登录环境做对照。vc90 在握手前因找不到 `codex` 退出，退出码为 1。vc91 在登录脚本执行完后把 `/root/.codex-mobile/bin` 放到 PATH 首位，默认工作区可写模式下完成 `initialize` 和 `session/new`，返回 `model` 与 `reasoning_effort`。终端和登录检查也使用这份路径设置。

启动阶段若进程提前退出，由启动线程统一报告失败。界面和诊断摘要只带预定义的错误说明及可取得的退出码。模型面板可直接重连并保留草稿。测试覆盖标准输出先关闭、错误输出稍后到达、PRoot 依赖缺失、登录错误紧跟进程退出和旧模型目录清理。

签名证书和包名与 vc90 一致，v2/v3、zipalign、权限及特性检查通过。按 7.1 的九组脚本统计，ARM64 离线联调为 75 项，双引擎界面为 54 项，合计 764 项断言。网页测试读取签名 APK 中的资源。联调使用本机模拟服务。录屏设备的具体断开原因仍需真机确认，在线问答、x86_64 模拟器运行 ARM64 引擎和首启 ANR 仍待验证。

### 6.12 vc92 自定义模型商检测（2026-12-27）

打开「全部功能 → 模型渠道」后，在添加页和详情页都能点「测试连接」或「拉取模型」。拉取使用 `GET /models`，解析 `data[].id`，目录上限 1 MiB，过滤后最多展示 300 项。搜索并点选即可回填，已有渠道选择其他模型时另存为新配置，原会话不变。服务缺少目录接口时仍可手填模型 ID。

模型 ID 留空时只测试目录接口。已有模型 ID 时，按所选协议向 `/responses` 或 `/chat/completions` 发送一次流式请求，固定内容为 `Reply OK.`，不附加用户消息、项目文件或工具。界面提示可能计费，显示结果与耗时，可取消请求。流式测试只验证短文本回复，工具调用仍需服务支持。

API Key 通过 Android 原生对话框输入，仅存进程内。草稿密钥绑定规范化的服务地址和协议，切换地址、切换协议或退出页面时清除。检测已有渠道使用原生保存的地址。已取消请求的回调不能覆盖新配置。

`out/CodexPreview-0.4.3-v92.apk` 共 242,814,589 字节。v2/v3 签名和 zipalign 通过，包名、证书、权限及特性清单与 vc91 一致。按 7.1 的九组脚本统计，共 804 项断言通过。应用逻辑 51 项、功能 94 项、桥接 28 项、原生 230 项、ARM64 离线联调 88 项、引擎 54 项、界面 85 项、工作台 152 项、APK 22 项。另用签名包的页面在 Chromium 模拟 320×568、360×352、844×390、390×844 视口，检查明暗配色、长 ID 和 300 项模型目录。检测使用本地模拟服务，未在真机安装，尚未实测系统密钥窗口和第三方在线服务。

### 6.13 vc93 纯聊天、多模型和首次启动（2026-12-27）

首次打开且本机支持编程、尚未安装 Ubuntu、未指定启动偏好时，先选择「纯聊天」或「启动编程」。纯聊天通过原生 HTTPS 连接用户选定的服务，仅发送文字。用户可查看下一轮将携带的问答，选择仅发送本轮、最近 4 轮或最近 12 轮。默认最多附带 12 轮完整问答，共 48,000 个字符。停止、失败、断流和进程退出时未完成的轮次会跳过。对话中支持表格、引用、任务列表和横向滚动的代码块。

同一渠道可搜索、收藏并选择不同模型。切换模型、模式或渠道需要确认，新对话从空白开始。每个会话绑定引擎、渠道、模型、项目和权限，发送与回调还核对会话、连接和回合标识。更换服务地址或协议会新建渠道，更换密钥会断开旧连接。进程重启后密钥失效，用户需重新解锁并确认续聊。待发队列保留，未经确认不会重发。项目文件、工具与旧会话不会自动带入纯聊天。

启动时先绘制原生加载页。窗口失去焦点后可恢复加载，切到后台时暂停超时检查。加载失败可重试。启动本机编程前检查 PRoot、加载器、依赖库及所安装的原生库架构。发现 x86 系列环境强装 ARM64 组件时给出说明和纯聊天入口。遇到引擎断开时，可从会话设置查看诊断摘要。

**模拟器对照**　在 Android 15、x86_64、1080×2400 的同一台模拟器上运行独立离线测试包。测试包使用预览版的 `classes2.dex` 和界面资源，替换原生业务桥并注入本地示例数据。它没有网络权限，不能执行项目命令。早期测试包有 3 次启动出现 3.5 至 4.0 秒长帧。随后在 `uicheck93ab` 上交替冷启动 18 次，前 6 次模拟首次使用，后 12 次保留示例会话。两组都未出现 ANR。

| WebView 绘制方式 | 冷启动次数 | WebView 创建至页面就绪 | 超过 2 秒的长帧 |
|---|---:|---:|---:|
| 系统默认 | 9 | 591–4,446 ms | 3 次，分别为 3,607、3,526、3,598 ms |
| 软件图层 | 9 | 674–931 ms | 0 次 |

vc93 仅在首选架构为 x86 或 x86_64 且具有 Android 模拟器硬件或 SDK 型号特征时启用 WebView 软件图层。ARM64 设备沿用系统默认绘制。最终独立测试包 `uicheck93final` 未传入渲染参数，5 次均自动选用软件图层，均未发生 ANR。

| 最终测试包 | Android TotalTime | 原生首帧 | WebView 创建至页面就绪 |
|---|---:|---:|---:|
| 安装后首启 | 531 ms | 373 ms | 982 ms |
| 保留数据冷启动 1 | 434 ms | 324 ms | 776 ms |
| 保留数据冷启动 2 | 420 ms | 316 ms | 707 ms |
| 保留数据冷启动 3 | 443 ms | 327 ms | 728 ms |
| 模拟原生弹窗冷启动 | 455 ms | 331 ms | 899 ms |

以上各列分别计时。WebView 耗时从开始创建算至可视状态回调，不含之前的等待和遮挡页面的弹窗时间。三次普通冷启动都恢复了模型、问答、上下文和未发送草稿。模拟弹窗在 WebView 创建后才触发失焦回调，约 4 秒后自动关闭，页面恢复可用。真实系统通知权限弹窗未触发。长按、键盘、表格、示例模型筛选与测试、切换确认及关闭面板保留草稿均通过。一次退出系统选区时切回上一任务，重新打开测试包后记录完整。

电脑验收目录的 `qa/v93ab/report.md`、`qa/v93ab/report-seq12.md` 和 `qa/v93final/report.md` 保存对照和复测记录。上述结果限于单台模拟器和离线测试包。vc93 未在真机安装，尚未验证真实登录、线上模型、系统权限弹窗或原录屏设备的断连原因。x86_64 模拟器仍无法运行随包的 ARM64 编程环境。

### 6.14 vc94 会话记录与返回交互（2026-12-27）

vc93 使用 `min(89vw,370px)` 宽的抽屉，右侧圆角露出被遮罩压暗的主页。状态栏与导航栏仍显示页面底色，右侧灰条两端因此断色。宽 390 CSS 像素时，面板约 347 像素，余下约 43 像素正好露出主页的新建图标。

vc94 的手机布局铺满屏幕，去掉贴边圆角，标题栏左侧返回、右侧新建。列表支持搜索、点按四个分类、筛选文件夹与批量整理。宽度至少 600 且高度至少 441 CSS 像素时使用四周留白的侧栏，宽度超过 940 时也使用侧栏。短横屏把筛选和列表分成两列。

![会话记录在 vc93、vc94 浅色和 vc94 深色下的页面对比。使用离线示例数据。](assets/history-v94.webp)

| 操作 | vc93 | vc94 |
|---|---|---|
| 打开 | 从半个面板宽度和 30% 不透明度开始，200 ms | 从左侧屏外滑入，300 ms，背景同步淡出 |
| 收起 | 立即隐藏 | 250 ms 滑回，退出时先释放输入与焦点，再回收内容 |
| 打开 100 ms 后点返回 | 页面直接消失 | 390 像素视口下，折返前后左边缘均在约 −47.86 像素处 |
| 触摸列表 | 纵向滚动 | 保留纵向滚动。向左拖过 40% 或短促快滑可关闭，中途反向滑回或取消手势可保留列表 |

动效数据来自两版签名包内的页面，采用 Chromium 本地示例，在 CSS 时间线上每 1/120 秒采样一次。对比视频包含正常速度、四分之一速和中途返回。另以正常速度和四分之一速运行，在打开约 30% 和 70% 时反向，切换前后同一帧的面板位置和遮罩透明度保持不变。启用「减少动态效果」时取消过渡。采样时间线不用于估算设备帧率。

Android 15 x86_64 专用模拟器的初版独立包 `uicheck94` 上，浅色和深色最右侧一列 2,400 个像素均与页面底色一致。左滑、短滑回弹、单击重开和草稿保留通过。但按 Android 返回会结束 Activity，连续复现三次。以前页面测试用浏览器的 `goBack()`，没有覆盖这一原生入口。

新版 Activity 在系统处理输入法后调用当前页面的 `onSystemBack()`。页面优先拒绝待决的权限请求，再按当前面板处理返回，退出动画期间重复返回也会被消费。只有主页明确返回 `false` 才调用系统默认行为。暂停或替换页面后丢弃迟到的回调。浏览器演示仍通过 History API 处理返回。

修订版 `uicheck94b` 的 Activity 字节码与签名包一致。离线测试包使用独立包名和临时证书，未声明权限。JVM 与 Chromium 联调连续三次打开和返回，均只收起会话记录，未触发 Activity 默认退出，输入草稿仍在。另通过了文件夹逐层返回、搜索、模型面板、开场中断、指令提示和首页默认处理。电脑端暂时离线，尚未取得修订版 Android 系统按键和输入法的设备复测结果。未在真机安装或实测帧率。

### 6.15 vc95 沉浸式系统栏与安全区避让（2026-12-27）

完成了此前进行中的沉浸式系统栏与安全区避让构建与验证，产物 `out/CodexPreview-0.5.2-v95.apk`（242,847,422 字节）。v2/v3 签名、zipalign、证书、权限与设备特性清单均与 vc94 一致。`tools/test-insets.js`（229 项）、`tools/test-avd/test-back.sh`（81 项）、`tools/test-native.sh`（277 项）、`tools/test-ui.js`（63 项）、`tools/test-channels.js`（71 项）、`tools/test-markdown.js`（44 项）、`tools/test-features.js`（94 项）、`tools/test-bridge.js`（28 项）及此前已跑的 `appjs`、`engines` (54)、`motion` (45) 全部通过。尚未在真机或模拟器实测。

### 6.16 vc96 Codex 官方浏览器登录与 API Key 登录（2026-12-27）

针对 ChatGPT Team/Business 工作区默认禁用设备码登录（`codex login --device-auth`）的问题，保留设备码入口并新增两种 Codex 官方登录方式：

- **浏览器登录（`codex login`）**：在终端操作栏新增「浏览器登录」按钮，同时将 `codex login` 与 `codex login --device-auth` 均纳入授权链接渲染（stdout/stderr 中的 `auth.openai.com` 链接可点击打开系统浏览器，自动去除末尾标点）及退出码 0 后的自动重连；设备码登录失败时提示团队账号可切换至「浏览器登录」或「API Key 登录」。实测本机 `codex-cli 0.180.0` 执行 `codex login` 会监听 `127.0.0.1:1455` 并打印 `https://auth.openai.com/oauth/authorize?...` 链接。
- **API Key 登录（`codex login --with-api-key`）**：新增 `src/CodexLogin.java` 与 `Codex.codexApiKeyLogin()` 原生桥。打开 `FLAG_SECURE` 原生密码弹窗（禁用自动填充与联想，提供显隐切换，说明按 OpenAI API 计费），仅在用户提交后启动隐藏 CLI 子进程，将密钥写入 stdin 并立即关闭 stdin，不进入命令行参数、终端输出、日志、偏好或网页记录；错误提示仅返回脱敏分类。提交前取消不启动子进程，支持超时终止与代际隔离。切换到反重力引擎时自动隐藏这两个 Codex 专用按钮。
- **测试与产物**：`out/CodexPreview-0.5.3-v96.apk`（242,851,518 字节），v2/v3 签名、zipalign、证书、权限与设备特性清单与 vc95 一致。新增 `tools/test-native/CodexLoginTest.java`（39 项）和 `tools/test-ui.js` 登录用例（8 项），并补齐 `tools/test-native.sh`、`tools/test-offline.py` 编译列表。14 组离线回归共 1,400 项断言通过（`apk` 23、`native` 316、`appjs` 56、`markdown` 44、`features` 94、`bridge` 28、`engines` 54、`ui` 71、`workbench` 155、`channels` 71、`motion` 45、`insets` 229、`offline` 133、`back` 81），无失败、无跳过。
- **未验证**：真机安装、在线 `auth.openai.com` 浏览器 OAuth 回调到 proot `127.0.0.1:1455` 的实际链路、真实 OpenAI API Key 登录与系统密钥弹窗交互。

### 6.17 vc97 终端登录按钮与提示换行修复（2026-12-27）

真机截图显示 vc96 终端界面中，状态栏与底部手势区避让正常，但 `.term-actions` 内 5 个按钮受全局 `button { min-width: 0 }` 影响被压缩裁切，且提示文案因 `.tout { word-break: break-all }` 把 `API Key` 断成两行。vc97 将 `.term-actions` 改为 `flex-wrap: wrap` 并为按钮加 `flex: none`（`max-height: 390px` 矮屏仍保持单行横向滚动且不裁切），同时将 `.tout .tx` 改为 `word-break: normal; overflow-wrap: anywhere`。

产物 `out/CodexPreview-0.5.4-v97.apk`（242,851,518 字节，SHA-256 `7e68a991…446c7`），v2/v3 签名、zipalign、证书、权限与设备特性清单与 vc96 一致，已同步至 `Download/DSH-Go/` 与本地产物目录。`apk`（23）、`ui`（73，含 320×568 与 390×844 终端按钮防裁切断言）、`insets`（229）、`motion`（45）、`engines`（54）全部通过。

### 6.18 v0.6.0（vc100）正式版动效升级与开源发布（2026-12-27）

全面升级全局动效并按正式包名 `com.codexmobile.terminalapp`（`Codex Mobile`，`versionCode 100`）构建开源发布：

- **动效与交互升级**：引入非对称出入场曲线（`--ease-enter` / `--ease-exit` / `--ease-spring`）与 GPU 合成层提示（`will-change`）；为底部面板（模型选择、引擎切换、设置、快捷操作）补齐下拉跟手关闭（`bindSheetDrag`）；在 `prefers-reduced-motion: no-preference` 下为 `#app` 添加轻度缩放景深并与抽屉/底栏拖拽 1:1 联动；拆分按键按压（70ms）与回弹（220ms 弹簧）节奏；补充新消息入场、`#toast` 弹起、`#jump` 按钮平滑显隐、工具/步骤/上下文折叠箭头旋转、`#permission` 弹窗与 `#commandList` 入场、分页指示条弹簧滑动与状态点呼吸动效。完整保留 `prefers-reduced-motion: reduce` 禁用行为。
- **开源前审查与清理**：新增 MIT `LICENSE`，完善 `.gitignore`（排除 `__pycache__`、`*.pyc`、`*.idsig`、`*.p12`、`*.pass`），清理历史文档与脚本中的本机路径和设备标识。
- **构建与全量回归**：正式包 `CodexMobile-0.6.0.apk`（242,740,926 字节，SHA-256 `59cb060af043622336a3f4a18a96088e1acbcb49ceec0e3fef1663733d6e0db3`），离线演示 `Codex-Mobile-0.6.0-demo.html`（446,565 字节，SHA-256 `c28ac3ba2797f1e5de7e9f7a88f340e069b479e89708533d5798667c0d2ddf42`）。v2/v3 签名与 zipalign 通过，14 组离线回归共 **1,428 项断言全通、0 失败、0 跳过**（`apk` 22、`native` 316、`appjs` 56、`markdown` 44、`features` 94、`bridge` 28、`engines` 54、`ui` 100、`workbench` 155、`channels` 71、`motion` 45、`insets` 229、`offline` 133、`back` 81）。
- **未验证与升级说明**：真机上的在线 `auth.openai.com` 浏览器 OAuth 回调与真实 API Key 登录仍待实测；若设备此前安装过旧签名版 `v0.3.7`，升级 `v0.6.0` 前需先卸载旧版。

### 6.19 MossTerm v0.7.0（vc102）正式更名、原生启动页重做、去点击卡顿与官方额度查询（2026-12-27）

- **正式更名与全套启动图标**：项目正式定名 **MossTerm**（GitHub 仓库更名为 `ThreeBody6666/mossterm`）。修改 `tools/repack.js` 与 `tools/test-apk.py`，使正式版（无 `--preview`）同样替换 `src/launcher/` 全套 15 枚薄荷绿复古终端图标，并直接写入干净的 `application-label:'MossTerm'`（去除底包旧空格尾巴），同步更新应用内标题、通知栏与导出文案。
- **全新原生启动页**：重写 `CodexShellXX.showSplash`，新增纯 Canvas 抗锯齿 `SplashLogoView`（居中绘制与启动图标一致的绿色复古终端徽标）与 `SplashProgressView`（居中细胶囊呼吸进度条，隐藏即停帧），修复此前标题贴左与原生转圈粗糙的问题，并在 WebView 首帧就绪时执行 180ms 平滑淡出。
- **根治 Android WebView 点击卡顿**：移除导致整屏重光栅化的 `#app` 缩放效果与所有隐藏面板常驻 `will-change`，缩减 `.picker`（42px→12px）、`.drawer`、`.composer` 与 `#commandList` 模糊阴影，为 `.panel` 与 `.feed` 添加 `contain: layout style paint`，通过 `scheduleChrome()` 将 `Codex.setChromeStyle()` 原生 IPC 错峰到下一帧，点击起手零阻塞。
- **官方订阅额度查询**：新增 `src/QuotaQuery.java`、`Codex.queryQuota(engine)` 及设置页「订阅额度」卡片。Codex 侧通过 `codex app-server` 的 `initialize` → `account/rateLimits/read` 读取套餐类型、主/副窗口（如 5 小时 / 7 天）剩余百分比、重置时间与积分；反重力侧通过 `antigravity usage --json` 解析各模型剩余配额与积分（含邮箱/token 脱敏与纯文本回退）。新增 `tools/test-native/QuotaQueryTest.java`（20 项）与 `tools/test-ui.js` 额度 UI 用例（4 项）。
- **构建与全量回归**：产物 `MossTerm-0.7.0.apk`（242,867,902 字节，SHA-256 `8170393ad3e1ef054897485e047178092f9539e14243388ae8ebd701274f4583`）与 `MossTerm-0.7.0-demo.html`（451,190 字节，SHA-256 `9755259637d385c9d950bf7b7696107c7ffe47b8ad2db2637ec9fb30caeb559a`）。v2/v3 签名、zipalign 及 14 组离线回归共 **1,453 项断言全通（0 失败、0 跳过）**（`apk` 23、`native` 336、`appjs` 56、`markdown` 44、`features` 94、`bridge` 28、`engines` 54、`ui` 104、`workbench` 155、`channels` 71、`motion` 45、`insets` 229、`offline` 133、`back` 81）。
- **未验证**：真机安装后新启动页与点击流畅度体感、真实登录态下的在线 Codex/反重力订阅额度返回。

### 6.20 MossTerm v0.8.0（vc103）蜂巢群聊模式（Hive Mode）（2026-12-27）

与本机 DSH 队友并行协作完成 Phase 2 蜂巢群聊模式，使 Codex 与反重力可在同一群聊房间并发工作、切换主帅并隔离单聊会话：

- **原生多会话注册表与调度器**（`src/CodexShellXX.java` + `src/HiveCoordinator.java`）：引入 `sSessions` 并发注册表（`MAX_SEATS=4`，保留 `sAcp` 为聚焦会话别名确保单聊零回归），事件/通知/权限/取消/换密钥与退出均按全注册表路由；新增 `acpSessionOpen/Close/Focus`、`acpSessions`、`acpCancelFor` 及 `hive*` 全套桥接方法，支持 `git worktree add --detach /root/worktrees/<hiveId>/<seatId> HEAD`（安全参数数组，不拼 shell）。`HiveCoordinator` 提供指挥权校验、跳数（默认 3）与轮次（默认 12）原子上限与回滚、CAS 任务黑板和 `@` 提及解析。
- **前端蜂巢群聊界面**（`src/www/hive.js` + `src/www/hive.css`）：从「切换引擎 → 蜂巢群聊」或「设置 → 蜂巢群聊」进入；提供三方指挥权切换（我指挥 / Codex 带队 / 反重力带队）、可折叠共享任务黑板与 Git Worktree 开关、席位状态栏、双人背靠背 PK 对比卡片与一键采纳、写手 + 只读审稿自动交接、运行中老板随时插话接管与暂停按钮，并按 `connectionId` 严格隔离于单聊记录。
- **构建与全量回归**：产物 `MossTerm-0.8.0.apk`（242,884,415 字节，SHA-256 `dd725b787afaba9221019b9096168f0c4ab6db982357da89151401ded63476f7`）与 `MossTerm-0.8.0-demo.html`（487,707 字节，SHA-256 `cef750dc8c6515eb48969cca3d7b25080f0876af2d94ab9bcf4812f1f2d0edb3`）。15 组离线回归共 **1,505 项断言全通（0 失败、0 跳过）**（`apk` 25、`native` 373 含 37 项 `HiveCoordinatorTest`、`appjs` 56、`markdown` 44、`features` 94、`bridge` 28、`engines` 54、`hive` 13、`ui` 104、`workbench` 155、`channels` 71、`motion` 45、`insets` 229、`offline` 133、`back` 81）。
- **未验证**：真机同时登录 Codex 与反重力后的真实双引擎并发对话与 Git Worktree 实操。

### 6.21 MossTerm v0.9.0（vc104）独立后台虚拟屏控机与三档权限（2026-12-27）

与本机 DSH 队友并行完成 Phase 3 独立后台虚拟屏控机能力，支持在不抢占用户主屏的前提下运行应用自测或受控操作：

- **三档权限与虚拟屏原生层**（`src/PrivilegeBroker.java` + `src/VirtualScreenController.java` + `src/CodexShellXX.java`）：按 Root → Shizuku → 无线 ADB 自动探测且支持手动切换（绝不自动提权），所有外部命令严格走 argv 数组执行并带超时强杀。默认关闭（fail-closed）；`VirtualDisplay` 优先使用公开 `DisplayManager.createVirtualDisplay` + `ImageReader`，API 34+ 按反射尝试 `VIRTUAL_DISPLAY_FLAG_TRUSTED`/`OWN_FOCUS` 并对 `SecurityException` 优雅降级；所有输入与截图均强制校验 `displayId > 0 && displayId != DEFAULT_DISPLAY`；内置敏感包黑名单（设置、权限授予、应用安装器、支付/钱包等）、用户白名单、200 步预算、120s TTL、100 条审计日志、`FLAG_SECURE` 黑帧检测与 `emergencyStop()` 一键急停（退出时自动释放）。
- **前端虚拟屏控机面板**（`src/www/vscreen.js` + `src/www/vscreen.css`）：可从「设置 → 虚拟屏控机」或「蜂巢群聊顶栏」进入，提供显式授权开关、三档检测状态、实时预览画面与坐标穿透点击、返回/桌面/文本/启动应用控制、包白名单编辑、操作审计日志、常驻红色「一键急停」以及「同步到蜂巢」按钮。
- **构建与全量回归**：产物 `MossTerm-0.9.0.apk`（242,900,934 字节，SHA-256 `74deb5939753e62afc02225f749d4e17bcff5d8bc8d17ae076cf163f1d25b649`）与 `MossTerm-0.9.0-demo.html`（507,385 字节，SHA-256 `424f43ab9adfd8105890c28abc06c32e15db461d5c28d5d329894fbb7b7b9f48`）。16 组离线回归共 **1,549 项断言全通（0 失败、0 跳过）**（`apk` 27、`native` 406 含 33 项 `VirtualScreenTest`、`appjs` 56、`markdown` 44、`features` 94、`bridge` 28、`engines` 54、`hive` 13、`vscreen` 9、`ui` 104、`workbench` 155、`channels` 71、`motion` 45、`insets` 229、`offline` 133、`back` 81）。
- **未验证**：真机在 Root / Shizuku / 无线 ADB 环境下的实际 `VirtualDisplay` 创建、跨应用 `am start --display` 投屏与 Android 15/16 特权降级行为。

### 6.22 MossTerm v0.9.1（vc105）额度空白修复、首次安装进度动画、恢复 Antigravity 原名与 Lite 升级包（2026-12-27）

- **Antigravity 额度查询空白修复**（`src/QuotaQuery.java`）：改为通用递归 JSON 遍历（限深 8 层、按 label 去重），覆盖 `quotaSummary.groups` / `groupName` / `remaining_percentage` / `used_percentage` / `quota_reset_time` 等嵌套结构与递归提取 `plan`/`credits`，同时在 0 条数据时输出清晰提示而非空白卡片（新增 4 项 `QuotaQueryTest` 断言）。
- **首次安装 Ubuntu 运行时百分比动效**（`src/CodexShellXX.java` + `src/www/index.html`/`app.css`/`app.js`）：`ensureRuntime()` 每 500ms 推送 `acp_install` 进度与阶段（解析 `progress=` 或平滑渐进估算），前端展示 SVG 环形进度、`0% → 100%` 大号数字、阶段条与「先用纯聊天 / 后台安装」入口，就绪自动收起。
- **恢复引擎原名 `Antigravity`**：全局将“反重力”改回原名 `Antigravity`（蜂巢仍兼容 `@反重力` 别名），并优化 320–410px 窄屏顶栏间距使 `Codex | Antigravity` 零重叠。
- **`--lite` 轻量升级包**：`tools/repack.js --lite` 省略 227MB 的 `rootfs-arm64.tar.xz`，生成 **4.28 MB** 升级包 `MossTerm-0.9.1-lite.apk`（SHA-256 `f6298ce8…cbb6`），完整包 `MossTerm-0.9.1.apk`（242,905,030 字节，SHA-256 `ccc33ffe…5544`）。全量 16 组回归（含 Full 27 + Lite 26 包校验）共 **1,581 项断言全通（0 失败、0 跳过）**。

### 6.23 MossTerm v0.9.2（vc106）插件中心、思考强度双形态、额度液位、黑曜棱镜主题与特权虚拟屏重构（2026-12-27）

与本机 DSH 队友并行完成 4 项重点升级（纯 MIT 原创实现，新增 `NOTICE` 致谢 `DSH-APP/DSHA` 等 MIT 开源参考，无 GPL 代码）：

- **特权 `app_process` 虚拟屏核心 + 无线 ADB 配对**（`src/MossVirtualScreenCore.java` + `src/PrivilegeBroker.java` + `src/VirtualScreenController.java` + `src/CodexShellXX.java`）：参考 `DSH-APP/DSHA`（MIT）架构，新增独立特权进程入口 `MossVirtualScreenCore`（`setsid app_process` 拉起、`com.android.shell` 上下文、`SUPPORTS_TOUCH`/`OWN_FOCUS`/`DESTROY_CONTENT_ON_REMOVAL` 及按权限启用 `TRUSTED`、`InputManager` 反射直注自动降级 `input -d`、30fps `ImageReader` 增量帧、`127.0.0.1` 一次性 Token 与 60s 心跳防残留看门狗）；`PrivilegeBroker` 新增严格限 `127.0.0.1/localhost` 的 `adbPair`/`adbConnect` 与三档 `launchCoreCommand`；`VirtualScreenController` 无特权时自动回退进程内自测，新增 `listLaunchableApps()`；新增 20 项 `VirtualScreenTest` 断言（原生单测升至 **430 PASS**）。
- **全新虚拟屏机身居中控制台 UI**（`src/www/vscreen.css` + `src/www/vscreen.js` + `src/www/index.html`）：首屏突出圆角虚拟手机机身（支持竖/横屏切换、点按+拖动滑动穿透与触控波纹、自动刷新），底部三标签折叠「通道与配对（内置无线 ADB 表单）」「应用与输入（快捷启动芯片）」「安全与审计」。
- **扩展插件中心、思考强度双形态与黑曜棱镜主题**（`src/www/plugins.js` + `src/www/plugins.css` + `src/www/picker.js` + `src/www/workbench.js`）：
  - **Codex 引擎**：输入框旁常驻推理强度胶囊，点击弹出 Codex 官方风格分档卡片（Low / Medium / High / Extra High）。
  - **Antigravity 引擎**：内置可自由开关的「思考强度滑条」插件，自动聚合多档变体为单行并渲染触感棱镜刻度滑条（Orchestrator 自动切锁定晶条），关闭后零侵入还原原生列表。
  - **顶栏额度液位胶囊**：主界面顶栏常驻迷你液位胶囊，点按弹出快览卡并联动模型列表右侧余量角标。
  - **黑曜棱镜（Obsidian Prism）光学主题**：在「外观与输入」与「插件中心」同步提供，支持浅色水晶与深色黑曜双模式，零 `backdrop-filter` 模糊卡顿。
- **构建与全量回归**：轻量包 `MossTerm-0.9.2-lite.apk`（4,509,693 字节，SHA-256 `706969e3…34a48`）、完整包 `MossTerm-0.9.2.apk`（242,929,741 字节，SHA-256 `19313fd6…47b05`）、演示页 `MossTerm-0.9.2-demo.html`（563,258 字节）。全量 17 组回归（含 Full 29 + Lite 28 + 新增 `tools/test-plugins.js` 15 项 + `test-native.sh` 430 项 + `test-ui.js` 106 项）共 **1,620 项断言全通（0 失败、0 跳过）**。
- **未验证**：真机在 Root / Shizuku / 无线 ADB 环境下拉起 `MossVirtualScreenCore` 的实际跨应用投屏与 `InputManager` 注入表现，及真实 Antigravity / Codex 联网账号下额度液位刷新。

### 6.24 MossTerm v0.9.3（vc107）官方原版 ACP 审查模式、官方权限选项与真流式展示（2026-12-28）

- **原生 ACP 桥接（`src/CodexShellXX.java`）**：`session/new` / `session/resume` 的官方 `modes`（`availableModes` / `currentModeId`）随 `acp_ready` 透传；新增 `acpSetMode(connectionId, modeId)` 发送标准 `session/set_mode`（`{sessionId, modeId}`）并异步回 `acp_options` / `acp_config_error`；空闲时也转发 `current_mode_update` 并更新 `readyInfo`；`commandLine()` 仅在旧「只读分析」`restricted=true` 时固定 `--sandbox=read-only --mcp-approval-policy=deny`，普通会话不再硬编码 `--sandbox`，避免锁死官方模式列表。
- **官方权限选项**：`acp_permission` 事件附带官方完整 `options`（`optionId` / `name` / `kind`）；新增 `acpPermissionOption(requestId, optionId)`，保留 `acpPermission(requestId, allow)` 兼容；前端 `#permission` 弹窗按官方 `options` 渲染按钮（允许一次 / 本会话始终允许 / 拒绝），无 `options` 时保持原两按钮兜底。
- **真流式展示修复（`src/www/plugins.js` / `src/www/app.js`）**：修复命令卡增强被 `patchMsg` 下一帧重绘冲掉的问题（延后一帧重施并保留 `toolMsgMap` 引用以覆盖 `acp_done` 清空 `state.acpTools` 之后的重绘），工具卡 `.tool-b` 始终保留并用 `hidden` 折叠；流式思考卡与 `exit 0` 元数据稳定展示。
- **其他修复**：`sandboxPreview` 的隔离 iframe 改为打开预览时才创建，避免页面加载时存在无 `allow-same-origin` 的沙盒帧导致初始化脚本访问 `localStorage` 报 SecurityError。
- **测试**：`tools/test-native/RuntimeTest.java` 新增 12 项断言（modes 透传、`setMode` 参数/成功/失败、`current_mode_update`、官方 options 与 `acpPermissionOption`）；`tools/test-plugins.js` 新增官方权限选项按钮断言（2 项）；`tools/test-bridge.js` 修正流式测试插入后的 `auth` 断言时序。
- **构建与全量回归**：完整包 `MossTerm-0.9.3.apk`（242,950,221 字节，SHA-256 `8746f1458f8cb9028b829a8033c0078a89c096bda24ae93b1b9127ccda925a8c`）、轻量包 `MossTerm-0.9.3-lite.apk`（4,534,269 字节，SHA-256 `c6f2c6ae2fc67e1677f64a5607ef2351435efc0bdeef4110966702a82a3d4f59`）、演示页 `MossTerm-0.9.3-demo.html`（642,917 字节，SHA-256 `55740351851a3eb037bcbc99e3d7464add6ad3c95cf71598c8446d450155f9ee`）。13 组前端 917 项（plugins 34、vscreen 9、engines 54、hive 13、ui 79、motion 45、insets 229、features 94、workbench 155、channels 71、appjs 56、markdown 44、bridge 34）+ `test-native` 442 项 + `offline --browser` 133 项 + APK Full 29 / Lite 28 + `WEB_DEMO` UI 106 项 + `back` 81 项全通（0 失败、0 跳过）；v2/v3 签名与 zipalign 通过，versionCode 107 / versionName 0.9.3。
- **未验证**：真机在已登录 Codex / Antigravity 账号下官方 `modes` 与 `session/request_permission` 选项的真实交互（离线夹具已覆盖协议路径）。

### 6.25 MossTerm v0.9.4（vc108）补「完全权限」、按 dsh-Go 重做思考与工具过程行（2026-12-28）

- **补齐「完全权限」并核实引擎能力**：bundled codex-acp 1.12.0 的 ACP `modes` 为空、`session/set_mode` 只保存字符串不改变权限（源码核对）。按官方 codex-acp 的 per-session `_meta.codex` 实现应用级「完全权限」：`session/new`/`session/resume` 带 `sandbox: "danger-full-access"` + `approvalPolicy: "never"`，启动参数加 `--mcp-approval-policy=allow`；Antigravity 走官方 `--dangerously-skip-permissions`。只读分析仍优先并覆盖完全权限。
- **参考 dsh-Go 的权限页**：`LocalEngine.permissions` 改为三档预设（只读分析 / 工作区可写 / 完全权限）+ 风险确认（开启完全权限需二次确认）+ 完全权限常驻警示胶囊（`#btnMode` fallback）与设置摘要；新增 `Codex.permissionFullAccess()` / `setPermissionFullAccess(boolean)`。
- **按 dsh-Go 过程行重做思考与工具调用**（ThinkingPill / ToolRow / TurnProcess 风格）：思考为单行「思考中…」+ 3 行实时窗口 + 首行预览，点开看全文，结束自动收起；工具行为 32px 单行「动词 · 摘要 + 状态」，点开代码井看命令/输出/diff/exit code；一轮结束把思考+工具折入「已完成 · N 次工具调用 · 1 段思考」`step-group`。`rawOutput` / `delta` / `exitCode` / `diff` 提取下沉 `src/www/app.js`，删除 `plugins.js` 原先的 DOM 补丁式增强（`tool-meta` / `live` 框）。
- **测试**：RuntimeTest +4 项完全权限断言（_meta.codex、mcp-approval-policy、只读覆盖、Antigravity flag），native 446；test-plugins +4 项（完全权限风险确认/警示胶囊、思考行/过程组等）38。13 组前端 921 项 + native 446 + offline --browser 133 + APK Full 29 / Lite 28 + WEB_DEMO UI 106 + back 81 = **1,744 项断言全通（0 失败、0 跳过）**。
- **构建与产物**：`MossTerm-0.9.4.apk`（242,954,317 字节，SHA-256 `a7cf53dff51b7cd20758d1fd7b352a6d1dd3c6f04faf4d3064187040ddf07e4f`）、`MossTerm-0.9.4-lite.apk`（4,534,269 字节，SHA-256 `fcc14b378c1a7dbc5d1876a4c52285653804be156ab35fb981ba08a1748d372a`）、`MossTerm-0.9.4-demo.html`（646,131 字节，SHA-256 `0b07a368d9c13c7c3bfdba66f41c56686618d3b0605a6cb52b8fe60302cf697b`）；v2/v3 签名与 zipalign 通过，versionCode 108 / versionName 0.9.4。
- **未验证**：真机已登录 Codex / Antigravity 账号下「完全权限」实际跳过确认执行与官方 ACP 模式交互。

### 6.26 MossTerm v0.9.5 开发进度：可视化 MCP 管理、思考过程翻译插件与 GitHub Actions CI（2026-12-30）

- **可视化 MCP 服务器管理（第一梯队 #1）**：
  - 原生 `src/McpConfigStore.java`（纯 MIT、零第三方依赖、Java 8 兼容）：支持 Codex `/root/.codex/config.toml`（非破坏性按段编辑，完整保留无关配置与注释，自动引号化含点号名称）与 Antigravity `/root/.gemini/antigravity/mcp_config.json`（`mcpServers` + `serverUrl`/`disabled`）；`list()` 返回的 `env` / `headers` 密钥一律脱敏，编辑支持 `keepEnvKeys` / `keepHeaderKeys` 保留磁盘原值，`sync()` 在原生层跨引擎直拷贝完整配置（明文密钥不经过 WebView JS）；拒绝路径穿越、符号链接逃逸、换行控制字符与非本机明文 `http://` 地址。
  - `src/CodexShellXX.java` 暴露 `mcpList` / `mcpUpsert` / `mcpToggle` / `mcpDelete` / `mcpSync` 桥接接口；前端新增 `src/www/mcp.js`、`src/www/mcp.css` 并在设置页、全部功能与 `tools/make-demo.js` 离线演示中接入（双引擎标签、常用预设一键填入、STDIO/HTTPS 切换、启停、跨引擎同步、二次确认删除）；同步更新 `tools/repack.js`、`tools/test-integration.js`、`tools/test-native.sh`、`tools/test-offline.py`。
- **思考过程翻译插件（第二梯队 #3，`thoughtTranslate`）**：
  - 在 `src/www/plugins.js` / `plugins.css` 新增默认关闭的可选插件，开启后针对英文为主的 `.moss-thought` 思考展开区提供手动「译为中文」按钮及「原文 / 译文 / 双语」视图切换，使用内存级缓存（不写入 `localStorage`），零自动外网请求；关闭后立即清理全部翻译节点。
- **GitHub Actions CI 落地**：将 `tools/ci-workflow-template.yml` 升级并落地为 `.github/workflows/ci.yml`（预装 `python3-pil`、先构建 `MossTerm-demo.html` 并传入 `WEB_DEMO`、覆盖 `test-mcp.js` 等 14 组独立前端套测与完整 `test-native.sh` JVM 单测含 `McpConfigStoreTest`）。
- **验证**：JDK 21 `--release 8 -parameters` 编译并跑通 `McpConfigStoreTest` **26 项全通**；本机 Windows Headless Edge + Playwright 跑通 `test-mcp.js`（10）、`test-plugins.js`（42，含思考翻译与防竞态修复）、`test-vscreen.js`（9）、`test-engines.js`（54）、`test-hive.js`（13）、`test-ui.js` 含 `WEB_DEMO`（106）、`test-channels.js`（71）、`test-appjs.js`（56）、`test-markdown.js`（44）、`test-bridge.js`（34），共 **465 项断言全通**。
- **未验证**：`CodexShellXX.java` 需在含 `android.jar` 的环境（或推送后通过 GitHub Actions `native-jvm`）完成全量编译与 `test-native.sh` 回归；`test-features.js` / `test-workbench.js` / `test-insets.js` / `test-motion.js` 依赖 Linux POSIX/Pillow 环境，推送后由 GitHub Actions `frontend-playwright` 全量验收。

### 6.27 MossTerm v0.9.5：SSH 远程主机模式、工具链逻辑重构与整体 UI 精修（2026-12-30）

- **工具链逻辑与过程组重构**（`src/www/app.js` / `workbench.js` / `plugins.js` / `app.css` / `workbench.css` / `plugins.css`）：
  - 修复 `acp_done` 与工具 `patchMsg` 同帧未刷 DOM 导致过程组 `<summary>` 丢失「N 项失败」红标的问题；修复点击历史思考卡只切换最新卡片的缺陷。
  - 新增 `stripShellWrapper`（剥离 `bash -lc` / `/bin/sh -c` 壳层）、MCP 工具名识别（`mcp__server__tool` → `MCP · server · tool`）、工作区路径精简、`diffStats`（`+N / -M` 增删行徽章）、自动工具耗时统计；移除有 Diff 时的冗余「无输出」占位并支持复制 Diff/命令；升级为带垂直时间轴导轨、失败红态徽章、运行中呼吸状态点与统一 SVG 箭头的专业过程卡片。
- **整体 UI 视觉精修**（`src/www/index.html` / `app.css` / `workbench.css`）：
  - 设置页由平铺长列表重做为 **4 组圆角分区卡片**（引擎与工作台 / 会话与权限 / 扩展与工具 / 外观与更多），新增 7 枚语义专属 SVG 图标（`i-ssh` / `i-plug` / `i-shield` / `i-spark` / `i-screen` / `i-hive` / `i-update`）消除图标重复；精简首页启动卡阴影并加入图标底色徽章；统一底部输入栏胶囊节奏与就绪状态点柔和光环；收轻消息操作栏视觉干扰。
- **SSH 远程主机模式（第一梯队 #2）**：
  - 新增原生 `src/SshHostStore.java`（MIT 原创、Java 8 兼容）：主机档案存 `/root/.codex-mobile/ssh-hosts.json`，私钥原子写入 `/root/.ssh/mossterm_<id>.key` 并强制 `0600` 权限，仅写不回显（前端只见 SHA-256 指纹），删除同步销毁私钥；严格校验 `host` / `user` / `port` / `remoteWorkdir` 防 SSH 选项与命令注入，非交互安全构造 `ssh` 探测与执行命令。
  - `src/CodexShellXX.java` 新增 `sshList` / `sshUpsert` / `sshDelete` / `sshProbe` / `sshExec`；前端新增 `src/www/ssh.js` / `ssh.css`（主机卡片、写后不回显私钥表单、一键连通性与远端 Agent 探测、远程命令控制台），并同步接入离线演示、`repack.js`、`test-integration.js` 与 CI。
- **验证**：JDK 21 `--release 8 -parameters` 跑通 `SshHostStoreTest` **19/19 PASS**；本地 Playwright 跑通 `test-ssh.js`（11）、`test-mcp.js`（10）、`test-plugins.js`（42）、`test-motion.js`（45）、`test-ui.js` 含 `WEB_DEMO`（106）等 12 组全通，并基于真机视口完成浅色、深色与黑曜棱镜多主题截图复核（含 SSH 远程直连 Agent 会话、蜂巢群聊、虚拟屏、抽屉与终端面板精修）。

### 6.28 MossTerm v0.9.5 收尾精修：工具实时尾行、一键让 AI 修复、原生思考翻译与一键发版脚本（2026-12-30）

- **弹窗与菜单视觉细节修复**：
  - `src/www/app.js` / `app.css`：官方权限弹窗 `#approvalOptionChoices` 按 `allow_once`（实心主色 `.action`）、`allow_always`（柔和次级 `.action-soft`）、`reject_*`（明确红描边 `.deny-opt`）区分三级按钮层级，解决原先「拒绝」无底色无边框及两枚主色按钮撞色问题。
  - `src/www/index.html`：`#engineHive` 引擎切换项改用专属 `#i-hive` 蜂巢图标。
  - `src/www/workbench.js`：`+` 添加菜单「运行权限」改用 `shield` 盾牌图标并正确调用 `LocalEngine.permissionLabel()`（同时对 Antigravity 展示）。
- **工具链实时体验升级（`src/www/app.js` / `app.css`）**：
  - 运行中的折叠工具行下方新增单行实时尾行预览（`.tool-live-line`），无需点开即可看到最新命令输出，完成后自动消失。
  - 失败工具行内新增「让 AI 修复」快捷按钮（`.tool-fix`，`data-action="fixTool"`），一键将失败命令、退出码与尾部错误日志填入输入框。
- **原生思考翻译桥接（`src/CodexShellXX.java` / `src/www/plugins.js` / `tools/make-demo.js`）**：
  - 新增 `@JavascriptInterface translateThought(requestId, channelId, text)`，复用用户已解锁的自定义 HTTPS `MobileChannel` + `DirectChat.streamText`（20 秒超时、用毕立即 `close()` 防线程池泄漏），通过 `emit("translate", "result", json)` 回传译文；`plugins.js` 自动衔接，未解锁渠道时给出清晰引导，零自动外网请求。
- **跨平台一键发版构建器与 CI DEX 门禁**：
  - 新增 `tools/build-release.js`（串联 `javac --release 8 -parameters` → `d8` → `repack.js` Full/Lite → `zipalign` → `apksigner` → `test-apk.py` → `make-demo.js` 与 SHA-256 输出，支持 `--unsigned`）。
  - `.github/workflows/ci.yml` 与 `tools/ci-workflow-template.yml` 升级至 Actions v5，并在 `native-jvm` 作业新增真实 Android `d8` `classes.dex` 字节码编译校验。

### 6.29 MossTerm v0.9.6 → v0.9.7：Agent 原生交错时间线、官方 Permissions 彻底修复与多主题一致性打磨（2026-12-31）

- **v0.9.6（`7481ccb` / vc110，已发布）**：
  - 移除 `antigravity acp` 非官方 `--dangerously-skip-permissions` 与误加 `_meta.codex`；Codex 完全权限透传真实官方 `--sandbox=danger-full-access --mcp-approval-policy=allow --codex-args=-c '--codex-args=approval_policy="never"'`。
  - 统一设置页、`+` 菜单「运行权限」与输入栏 `#btnMode` 模式胶囊，支持官方 ACP 会话内原地切换不清空对话；重构 `Agent Turn` 置顶身份头、动态状态、连续时间轴、3 行暗色终端实时尾流与失败自动展开报错。
- **v0.9.7（本次打磨）**：
  - **多段思考与阶段说明严格按时间序交错**：新增 `turnThoughtNodes` 全量追踪当轮所有思考卡，`acp_done` 前记录真实 DOM `preOrder` 后统一折叠进 `.step-group`（修复早期思考卡遗留框外与计数偏差）；工具或思考打断阶段正文时自动 `splitInterimCommentary()` 并在时间轴内按序呈现；工具开始或正文输出时自动收起已完成的思考框。
  - **细节一致性与视觉净化**：Agent 身份头显示人类可读模型名（如 `GPT-6.3-Astra` 而非 `index-5`）；展开命令剥离 `bash -lc` / `/bin/sh -c` 壳层；隐藏 `<50ms` 工具耗时与 `<100ms` 回合耗时噪音并去除页脚重复耗时；Diff 文件头单独高亮为 `.diff-file`；暗色实时尾流改用 `--term-bg` / `--term-line` 变量与黑曜棱镜主题完全融合；弱化用户消息下方操作栏视觉干扰；修正 `.msg.commentary` 字号优先级。
  - **原生权限健壮性**：`CodexShellXX.deferPermissionRequest()` 严格保留仅 `allow_always` 时自动拒绝的安全红线，支持 `reject_always` 安全兜底，自动把 `JSONArray` bash 命令格式化为干净字符串并回退读取 `path`/`file_path`；补齐 `RuntimeTest` 与 `test-plugins.js` 回归断言。
  - **CI 零警告**：`.github/workflows/ci.yml` 与 `tools/ci-workflow-template.yml` 升级 `actions/upload-artifact@v7` 消除 Node.js 20 弃用提示。

## 7. 测试

### 7.1 vc90 离线回归

| 脚本 | 通过项 | 检查范围 |
|---|---:|---|
| `tools/test-appjs.js` | 51 | 回合状态、备用通道、模拟存储失败及重试 |
| `tools/test-features.js` | 94 | 目录导航、历史缓存、项目搜索、Git 分支与提交差异、功能回归 |
| `tools/test-bridge.js` | 28 | HTTP/SSE 连接、请求时序和取消 |
| `tools/test-native.sh` | 222 | 原生逻辑、通知、主题与登录测试，30 项 Android org.json 流式协议 |
| `tools/test-offline.py --browser` | 67 | ARM64 本地 ACP 引擎、JVM、浏览器与本地模拟服务，多轮上下文、图片、工具调用、鉴权失败和断流 |
| `tools/test-engines.js` | 50 | 双引擎切换、模型面板、系统栏联动、反重力未登录/登录入口与会话身份隔离 |
| `tools/test-ui.js` | 85 | 签名包页面、模拟 Android 接口、离线示例授权、编辑后重查、真实浏览器下载与单文件双引擎演示 |
| `tools/test-workbench.js` | 133 | 临时项目和 Git 仓库、队列、会话、导出、渠道、提醒与小屏布局 |
| `tools/test-apk.py` | 22 | 网页资源（含 picker）、DEX、资源表、图标、rootfs 存储方式和摘要 |

共 752 项断言，部分场景重叠。vc90 另经 v2/v3 签名、zipalign、证书与 vc89 一致性、权限/特性清单一致性检查。网页通过桌面 Chromium 加载，运行时使用临时 HOME，服务端使用本地模拟数据。反重力未登录与原生登录流程已离线覆盖；真实在线登录、真机安装、生产包在 Android 模拟器上的原生引擎启动、系统文件选择器、语音、通知及第三方在线服务仍需设备验证（模拟器生产包与 UI 测试壳结果见 6.10）。命令和依赖见 [README](../README.md)。

### 7.2 vc89 离线回归

| 脚本 | 通过项 | 检查范围 |
|---|---:|---|
| `tools/test-appjs.js` | 51 | 回合状态、备用通道、模拟存储失败及重试 |
| `tools/test-features.js` | 85 | 目录导航、历史缓存、项目搜索、Git 分支与提交差异 |
| `tools/test-bridge.js` | 28 | HTTP/SSE 连接、请求时序和取消 |
| `tools/test-native.sh` | 157 | 99 项原生逻辑、28 项通知策略、30 项实际 Android org.json 流式协议测试 |
| `tools/test-offline.py --browser` | 59 | ARM64 本地 ACP 引擎、JVM、浏览器与本地模拟服务，多轮上下文、图片、工具调用、鉴权失败和断流 |
| `tools/test-ui.js` | 64 | 签名包页面、模拟 Android 接口、离线示例授权、编辑后重查与真实浏览器下载 |
| `tools/test-workbench.js` | 132 | 临时项目和 Git 仓库、队列、会话、导出、渠道、提醒与小屏布局 |
| `tools/test-apk.py` | 20 | 11 项网页资源、DEX、资源表、图标、rootfs 存储方式和摘要 |

共 596 项断言，部分场景重叠。APK 另经 v2/v3 签名和 zipalign 检查。网页通过桌面 Chromium 加载，运行时使用临时 HOME，服务端使用本地模拟数据。系统文件选择器、语音、通知及第三方在线服务仍需真机验证。命令和依赖见 [README](../README.md)。

### 7.3 vc87 本地回归

| 脚本 | 通过的检查 | 范围 |
|---|---:|---|
| `tools/test-appjs.js` | 38 | 合成协议报文、工具卡、断线防重发和备用通道 |
| `tools/test-features.js` | 22 | 历史缓存、截断、Markdown、路径筛选、分页和 UTF-8 预览 |
| `tools/test-bridge.js` | 28 | 模拟 ACP 的 HTTP/SSE 握手、并发、取消、断线和重新连接 |
| `tools/test-native.sh` | 58 | 桌面 JVM 的安装任务、服务引用、项目路径、授权、排队与发送时序、取消和回复暂存 |
| `tools/test-offline.py --browser` | 37 | 25 项 ARM64 引擎、Java 客户端、项目目录与 HTTP 桥检查，另有 12 项网页联调检查 |
| `tools/test-ui.js` | 48 | 从签名 APK 解出的网页、七种视口、模拟原生桥和离线单文件演示 |
| `tools/test-apk.py` | 16 | APK 条目、7 个网页文件、DEX、资源表、15 个图标、rootfs 存储方式和校验值 |

以上为各脚本断言次数，部分场景重复。真实引擎测试使用临时 HOME 和本地模拟服务，确认跨进程续聊时第二轮请求包含首轮内容、取消得到引擎确认、后续问题仍能获得回复。签名 v2/v3、zipalign、包名、两个 provider 和启动 Activity 均已核对。演示代码只在单文件 HTML 中注入。

`tools/test-integration.js` 由 `test-offline.py` 的 `--browser` 参数启动。Playwright 在本地拦截网页与测试 JVM 的同步调用。排队期间重载一次，模型收到请求后丢弃首次就绪回调再重载一次，服务端仍只收到一次初始请求。测试还覆盖模型切换、停止后再发送、漏掉全部回复事件后补回最终文字，以及重复和迟到事件的处理。

### 7.4 早期版本真机记录

- `adb install` 真机：0.3.3、0.3.6 成功
- UI 截图：`docs/assets/phone-0.3.6.png`
- 0.3.7 构建签名通过；2026-12-19 真机安装成功（0.3.6 → 0.3.7 覆盖升级，签名一致），顶栏空白消失
- 2026-12-19：`CodexShellXX.java`（含 rootfs 安装接入）通过 `javac` + `d8` 编译（当时最终 APK 尚未构建、未安装，设备为官方 0.3.7）
- 2026-12-25：0.3.8 vc84 真机安装成功（先卸载 0.3.7），rootfs 自动安装约 94 秒后 ACP ready（session `01a2adbc…`）；发 prompt 返回「Codex 未登录」，agent_message_chunk 待登录

### 7.5 vc93 离线回归

`out/CodexPreview-0.5.0-v93.apk` 为 242,843,326 字节。v2/v3 签名与 zipalign 通过，包名、证书、权限和设备特性清单与 vc92 一致。以下 11 组共通过 1,019 项断言，无跳过，部分场景有重叠。命令和依赖见 [README](../README.md)。

| 脚本 | 通过项 | 检查范围 |
|---|---:|---|
| `tools/test-appjs.js` | 56 | 消息状态、存储和恢复 |
| `tools/test-markdown.js` | 44 | 表格、转义、引用、清单及流式输出 |
| `tools/test-features.js` | 94 | 项目、历史、搜索及 Git |
| `tools/test-bridge.js` | 28 | HTTP/SSE、时序及取消 |
| `tools/test-native.sh` | 272 | 原生启动、架构、主题、渠道协议、登录和提醒 |
| `tools/test-offline.py --browser` | 133 | 本地模拟服务、ARM64 引擎、JVM 与浏览器联调 |
| `tools/test-engines.js` | 54 | 引擎隔离、登录状态、模型与系统栏 |
| `tools/test-ui.js` | 90 | 页面、授权、编辑、下载和单文件演示 |
| `tools/test-workbench.js` | 155 | 队列、工作区、导出、渠道与小屏 |
| `tools/test-channels.js` | 70 | 纯聊天、多模型、上下文、迟到回调、启动选择与诊断 |
| `tools/test-apk.py` | 23 | 14 项网页资源、DEX、图标、资源表、清单与 rootfs |

联调中终止临时 JVM 后重新启动，确认旧连接和密钥失效，草稿及未完成的回答仍可读。手动解锁并续发后，服务只收到一次新问题。旧请求取消后的分块、完成、异常及清理逻辑不会改写下一轮或释放其锁。设备上的真实 Android 进程回收和系统密钥输入窗口仍需单独验证。

### 7.6 vc94 离线回归

`out/CodexPreview-0.5.1-v94.apk` 共 242,847,422 字节。v2/v3 签名和 zipalign 校验通过，包名、证书、权限和设备特性与 vc93 一致。13 组共 1,088 项断言通过，无跳过。多组测试覆盖相同场景，计数为断言数量。命令与依赖见 [README](../README.md)。

| 脚本 | 通过项 | 检查范围 |
|---|---:|---|
| `tools/test-motion.js` | 45 | 9 种视口、系统栏、点击、开合打断、手势、浏览器及 Android 返回、减少动态效果 |
| `tools/test-avd/test-back.sh` | 23 | Activity 处理返回、生命周期、迟到回调和离线测试包页面联调 |
| `tools/test-appjs.js` | 56 | 消息状态、存储和恢复 |
| `tools/test-markdown.js` | 44 | 表格、转义、引用、清单及流式输出 |
| `tools/test-features.js` | 94 | 项目、历史、搜索及 Git |
| `tools/test-bridge.js` | 28 | HTTP/SSE、时序及取消 |
| `tools/test-native.sh` | 272 | 原生启动、架构、主题、渠道协议、登录和提醒 |
| `tools/test-offline.py --browser` | 133 | 本地模拟服务、ARM64 引擎、JVM 与浏览器联调 |
| `tools/test-engines.js` | 54 | 引擎隔离、登录状态、模型与系统栏 |
| `tools/test-ui.js` | 90 | 页面、授权、编辑、下载和单文件演示 |
| `tools/test-workbench.js` | 155 | 队列、工作区、导出、渠道与小屏 |
| `tools/test-channels.js` | 71 | 纯聊天、多模型、进程重建、上下文、迟到回调和启动诊断 |
| `tools/test-apk.py` | 23 | 14 项网页资源、DEX、图标、资源表、清单与 rootfs |

从本地文件地址重载网页时，渠道测试偶发丢失模拟设备的配置。测试改用 Playwright 拦截固定来源的资源请求，仅读取打包页面，其余请求一律拒绝。重启前核对测试渠道已按锁定状态保存。连续 4 次完整复测均为 71 项通过，表中仅计一次。生产应用的渠道存储方式未变。

## 8. 安全

- 仓库不包含 `codexmobile.keystore`、rootfs、APK、`classes/`、`dexout/`。
- `BUILD-REPORT.md` 已去掉 keystore 密码与签名口令。
- 不要把 keystore / 密码 / 手机序列号提交进 Git。
