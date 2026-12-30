# MossTerm 交接状态（给 Gemini 网页端 / GitHub MCP / 手机端 / 本机开发）

> 更新时间：2026-12-30（已完成第一、二梯队全部功能：可视化 MCP 管理、SSH 远程主机模式、思考过程翻译插件、工具链与整体 UI 重构、GitHub Actions CI，待打包发版 `v0.9.5`）  
> 仓库：`https://github.com/ThreeBody6666/mossterm`（分支：`main`，已切换为 Public 公开开源）  
> 协议：MIT（核心原创，详见 `LICENSE` 与 `NOTICE`）  
> 最近已发布 Release：**[`v0.9.4`](https://github.com/ThreeBody6666/mossterm/releases/tag/v0.9.4)**（`versionCode 108`，1,744 项断言全通，已含 4.32 MB Lite 升级包）

---

## 1. 目前做到哪一步了？

当前 `main` 已发布 **v0.9.4（`versionCode 108`）**，第 5 节原生 Java 桥接与打包回归已完成，并补「完全权限」、按 dsh-Go 重做思考与工具过程行（详见 `docs/APP-PROGRESS-2026-12-13.md` 第 6.24–6.25 节）：

### 第一批：`eb92fb3`（真机录屏 UI 热修，已在原开发机通过 5 组本地 Playwright 测试）
1. `src/www/app.css`：`#toast` 从底部移至顶部胶囊，避免遮挡滑条和按钮。
2. `src/www/app.js`：`#effortSheet` 打开期间抑制重复弹出 `已更新会话设置` toast。
3. `src/www/index.html`：`#effortSheet` 标题栏新增右上角 `插件` 快捷按钮，底部改为 `.effort-sheet-foot`。
4. `src/www/plugins.css` / `src/www/plugins.js`：紧凑胶囊、窄屏隐藏就绪态 `#engineStatus` 文字、Codex 分组单行卡片、Antigravity 刻度圆点滑条与 `optimisticVal` 乐观更新。

### 第二批：`e837ffe`（A–E 全面 UI 精修 + 第一梯队 2 项功能）
1. **A–D 精修（`plugins.css`、`plugins.js`）**：底部安全区避让、`ultra`/`persistent` 正则聚合与中文刻度、7px 刻度对齐与 36px `pan-x` 轨道、`syncSliderDom()` 就地无闪烁更新、黑曜棱镜状态单一真相源与光学描边、额度 `idle` 未查询态与模型额度打分防串台。
2. **E 虚拟屏控制台（`vscreen.css`、`vscreen.js`）**：`object-fit:contain` 坐标精确换算、`setPointerCapture`/`pointercancel`、空机身一键授权引导、4 列 2 行控制舱、Root/Shizuku 下自动折叠无线 ADB 表单。
3. **新功能**：对话总览面板（`sessionOverview`）+ 应用内手动检查更新（推荐 Lite APK + SHA-256，零自动外网请求）。

### 第三批：`08aa63b`（第二梯队 2 个可选插件 + 修复工具 + CI 模板）
1. `src/www/plugins.js` / `plugins.css`：新增默认关闭的 **HTML / SVG 沙盒预览（`sandboxPreview`）** 与 **定时自动化任务（`schedules`）** 插件。
2. `tools/fix-codex-host.sh`：一键诊断并修复手机/Linux 端缺少 `codex-code-mode-host` 故障。
3. `tools/ci-workflow-template.yml`：完整 GitHub Actions 云端回归模板（14 组前端测试 + `test-native.sh` + `MossTerm-demo.html` 产物）。

### 第四批：本次推送（第 5 节需求的前端 + ACP 桥接全量实现）
1. **`src/www/acp-bridge.mjs`**（协议层真流式修复）：
   - 开启 SSE 连接 `req.socket.setNoDelay(true)` 与 `res.flushHeaders()`，避免小包缓冲延迟。
   - 放行 `agent_thought_chunk`（不再被 `return` 静默丢弃），实时广播 `{ type: 'thought', text }`。
   - `tool_call` / `tool_call_update` 补充透传 `rawOutput`、`rawInput`、`delta`、`chunk` 及提取后的 `exitCode`。
   - `ready` 透传官方 `modes`，并新增透传 `current_mode_update` 与 `config_option_update`。
2. **`src/www/picker.js`**（官方原版审查模式解析）：
   - `Picker.option('mode')` 扩展识别官方 ACP 下发的 `category === 'mode'` 及官方审批/沙箱/审查模式 ID（`mode` / `approval_mode` / `approval_policy` / `permission_mode` / `review_mode` / `sandbox_mode`）。
3. **`src/www/plugins.js` + `src/www/plugins.css`**（官方原版模式 UI + 真流式思考与命令输出）：
   - **官方原版审查模式胶囊与弹层（`#btnMode` / `#modeSheet`）**：直接读取 Codex / Antigravity 官方 ACP 下发的模式列表（支持 `configOptions` 与标准 `modes.availableModes`），不造假规则；引擎未下发时自动隐藏零侵入；选中官方高权限/免确认模式时强制二次确认并在输入栏常驻橙红警示胶囊（点一下即可切回）；虚拟屏安全红线完全独立不受影响。
   - **实时思考过程流式折叠卡（`.moss-thought`）**：拦截 `agent_thought_chunk` / `thought_chunk` / `reasoning_chunk`，实时滚动展示思考内容与计时（`正在思考 · X.Xs`），正文开始输出或本轮结束时自动收起为「思考过程 · 已思考 X.Xs」（不污染 `state.messages` 或本地存储）。
   - **运行中命令实时终端流**：非侵入增强 `tool_call` / `tool_call_update`——去重合并解析 `rawOutput`（`stdout`/`stderr`/`output`/`formatted_output`/`aggregatedOutput`）、`delta`、`chunk` 与 `exitCode`；运行中默认展开紧凑 `180px` 实时滚动输出框（附实时耗时与「复制输出」按钮），`completed` 后显示 `exit 0` 并自动折叠，`failed` 显示红色 `exit N` 并保持展开；保留 `.tool-st` 原有文案完全兼容历史测试。
4. **`tools/test-bridge.js` + `tools/test-plugins.js`**：
   - 新增 `acp-bridge.mjs` 透传思考块、增量 `rawOutput`/`delta`/`exitCode` 与 `modes`/`current_mode_update` 断言；
   - 新增 Playwright 断言覆盖官方模式胶囊/二次确认/警示态、`agent_thought_chunk` 实时流与自动收起、`tool_call` `rawOutput` 增量去重/实时展开/`exit 0`/完成自动折叠。

---

## 2. 手机端当前立即可做的事（无需电脑）

1. **在手机 MossTerm 终端一键修复 `codex-code-mode-host` 故障**
   ```bash
   curl -fsSL https://raw.githubusercontent.com/ThreeBody6666/mossterm/main/tools/fix-codex-host.sh | bash
   ```
   若提示本地磁盘缺少文件，加 `--download` 自动下载补齐：
   ```bash
   curl -fsSL https://raw.githubusercontent.com/ThreeBody6666/mossterm/main/tools/fix-codex-host.sh | bash -s -- --download
   ```
2. **在手机浏览器 30 秒启用 GitHub Actions 云端验证**
   - 复制 `tools/ci-workflow-template.yml` 全文，在 GitHub 网页版新建 `.github/workflows/ci.yml` 提交；
   - 点 **Actions → MossTerm CI** 即可看到 14 组前端测试 + Native JVM 测试汇总，并下载 `MossTerm-demo-html` 预览。

---

## 3. 还没做的 / 下一步计划

1. ✅ 第 5 节原生 Java 桥接已完成（`src/CodexShellXX.java`）。
2. ✅ v0.9.3（vc107）与 v0.9.4（vc108）已完成打包、签名、校验与发布。
3. ✅ **第一梯队 #1：可视化 MCP 服务器管理已完成**（`src/McpConfigStore.java` + `CodexShellXX` 桥接 + `src/www/mcp.js` / `mcp.css` + `tools/test-native/McpConfigStoreTest.java` 26 项 + `tools/test-mcp.js` 10 项）：兼容 Codex `/root/.codex/config.toml`（非破坏性保序编辑）与 Antigravity `/root/.gemini/antigravity/mcp_config.json`，支持 STDIO / HTTPS 预设与表单、环境变量/请求头脱敏保原值与原生层跨引擎一键同步。
4. ✅ **第二梯队最后 1 项：思考过程翻译插件已完成**（`thoughtTranslate`，默认关闭零侵入，英文思考展开区支持「译为中文」与「原文 / 译文 / 双语」视图切换，纯内存缓存且零自动外网请求）。
5. ✅ **GitHub Actions CI 工作流已落地**（`.github/workflows/ci.yml`，覆盖 15 组前端/Playwright 回归、`WEB_DEMO` 离线演示产物与完整 `tools/test-native.sh` JVM 单测）。
6. ✅ **第一梯队 #2：SSH 远程主机模式已完成**（`src/SshHostStore.java` + `CodexShellXX` 桥接 + `src/www/ssh.js` / `ssh.css` + `tools/test-native/SshHostStoreTest.java` 19 项 + `tools/test-ssh.js` 11 项）：支持主机档案管理、`0600` 私钥仅写不回显 + SHA-256 指纹脱敏、防参数/命令注入、一键测试连通性与远端 Agent 探测、移动端远程命令控制台，以及 **SSH stdio 隧道直连远端 `codex-acp` / `antigravity acp` 会话**（`openSshSession` + 线程条状态与一键切回本机）。
7. ✅ **工具链逻辑与全界面视觉精修已完成**：修复过程组丢失失败计数与历史思考卡展开错位；工具链新增 `bash -lc` 壳层剥离、MCP 工具名解析、路径精简、Diff `+N/-M` 增删统计、工具耗时、运行中单行实时尾行预览（`.tool-live-line`）、失败工具一键「让 AI 修复」快捷按钮（`.tool-fix`）、失败红态与过程组垂直时间轴导轨；修复官方权限弹窗按钮三级视觉层级（主操作 / 柔和始终允许 / 红描边拒绝）、引擎选择器蜂巢图标与 `+` 菜单权限图标/文案；思考翻译补齐原生 `CodexShellXX.translateThought` 桥接（复用用户已解锁的 HTTPS 渠道）；设置页重做为 4 组圆角分区卡片并补齐专属不重复 SVG 图标；统一首页、输入栏、蜂巢群聊、虚拟屏、会话抽屉与终端面板在浅色、深色与黑曜棱镜三种主题下的视觉层次。
8. ✅ **跨平台一键发版脚本与云端 DEX 校验门禁已落地**：新增 `tools/build-release.js`（串联 `javac --release 8 -parameters` → `d8` → `repack.js` Full/Lite → `zipalign` → `apksigner` → `test-apk.py` → `make-demo.js` 与 SHA-256 汇总，支持 `--unsigned`）；GitHub Actions CI 升级至 Actions v5 并新增真实 `d8` `classes.dex` 字节码编译校验。
9. **待发版打包**：在有 Android SDK (`android.jar` / `d8` / `apksigner`) 与底包/签名密钥的环境中运行 `node tools/build-release.js` 打包验证并发布 `v0.9.5`。
10. **明确不做**：酒馆（SillyTavern）、伙伴小屋、桌宠、内置论坛/社区。

---

## 4. 关键仓库约束（修改时务必遵守）

- **开源协议**：MossTerm 为 **MIT**。禁止直接复制 GPL-3.0（如 `obsidian-prism`）或 AGPL-3.0（如 `dsh-Go`）源码；MIT 参考已在 `NOTICE` 致谢。
- **绝不提交二进制与敏感文件**：不要提交 `*.apk`、`*.idsig`、`*.keystore`、`*.jks`、`*.p12`、`*.pass`、`*.pyc`、`__pycache__/`。
- **Java / Native 约束**：
  - `src/CodexShellXX.java` 不要在静态初始化器里 `new JSONObject()` / `JSONArray()`（会触发 `test-back.sh` 的 `Stub!` 异常）。
  - 新增 `src/*.java` 时，同步加入 `tools/test-native.sh` 和 `tools/test-offline.py` 的 `javac` 文件列表。
  - 编译 DEX 时 `javac` 需要 `--release 8 -parameters`，否则本地 D8 8.2.2 会报错。
- **前端资源约束**：
  - 新增 `src/www/*.js` 或 `*.css` 时，同步更新 `tools/repack.js`、`tools/make-demo.js`、`tools/test-integration.js`。
  - 避免在 Android WebView 上使用 `backdrop-filter: blur`、整屏 `scale`、常驻 `will-change` 或大面积高模糊阴影。
  - 离线测试禁止页面自动发出非 `file:` 外部网络请求。
- **引擎命名**：统一使用原名 `Antigravity`（Hive 群聊输入仍兼容 `@反重力` 别名）。

---

## 5. 新需求交接进度（官方原版审查模式 & 真流式展示）

### 5.1 对接 Codex / Antigravity 官方原版审查模式与授权选项
> 用户明确要求：**不是**自造一套正则拦截规则，而是直接透传 **Codex 官方原版** 与 **Antigravity 官方原版** 在 ACP 协议里本来就自带的模式与授权选项。

- **已完成（前端 + 备用桥）**：
  - `src/www/picker.js`：`Picker.option('mode')` 已识别官方 `category === 'mode'` 及官方模式 ID。
  - `src/www/plugins.js` + `src/www/plugins.css`：已实现 `#btnMode` 胶囊与 `#modeSheet` 弹层，自动展示官方下发的模式与说明（支持 `configOptions` 与标准 ACP `modes`），高权限全自动模式自带二次确认与常驻警示胶囊；虚拟屏红线完全独立不受影响。
  - `src/www/acp-bridge.mjs`：已透传 `modes` 与 `current_mode_update` / `config_option_update`。
- **剩余待在本地完成的原生改动（`src/CodexShellXX.java` + `src/www/app.js`）**：
  1. **`src/CodexShellXX.java` — 透传官方 `modes` 与 `session/set_mode`**：
     - 在 `session/new` 解析中，把官方返回的 `modes`（`availableModes`、`currentModeId`）一并放进 `acp_ready` 事件 JSON（前端 `plugins.js` 已监听并渲染）。
     - 新增 `@JavascriptInterface public String acpSetMode(String connectionId, String modeId)`，向对应 `AcpSession` 发送标准 ACP `session/set_mode`（`{ sessionId, modeId }`）（前端 `plugins.js` 已预对接 `Codex.acpSetMode`）。
     - 检查 `commandLine()`：除显式勾选旧「只读分析」会话外，避免硬编码参数把官方模式列表锁死，让 Codex / Antigravity 完整下发原生可选模式。
  2. **`src/CodexShellXX.java` + `src/www/app.js` — 透传官方 `session/request_permission` 完整选项**：
     - 在 `deferPermissionRequest()` 发出的 `acp_permission` 事件中附带官方 `options` 数组（`optionId`、`name`、`kind`），并新增 `acpPermissionOption(String requestId, String optionId)`（保留原 `acpPermission(id, allow)` 兼容旧调用与测试）。
     - 前端 `#permission` 弹窗按官方 `options` 渲染对应按钮（如允许一次 / 本会话始终允许 / 拒绝）。
  3. **虚拟屏红线不变**：`VirtualScreenController` 的敏感包黑名单、`FLAG_SECURE` 检测与 200 步上限永远独立 fail-closed。
  4. **原生单测**：补齐 `tools/test-native` 对 `acpSetMode`、`modes` 透传与 `acpPermissionOption` 的 JVM 断言。

### 5.2 命令执行与思考过程的「真流式」展示
- **已完成（前端 + 备用桥 + 测试）**：
  - `src/www/acp-bridge.mjs`：放行 `agent_thought_chunk`，透传 `rawOutput`/`delta`/`chunk`/`exitCode`，开启 `setNoDelay(true)` 与 `flushHeaders()` 确保实时 flush。
  - `src/www/plugins.js` + `src/www/plugins.css`：已通过非侵入流式层接入 `agent_thought_chunk`（实时展开计时 + 正文输出/完成后自动折叠）、去重解析 `rawOutput`/`delta`/`chunk` 与 `exitCode`、运行中自动展开 180px 实时滚动输出框（附耗时与复制输出按钮）、完成后自动折叠、失败保持展开。
  - `tools/test-bridge.js` + `tools/test-plugins.js`：已补齐完整自动化断言。
- **剩余待在本地核查的 2 处（`src/CodexShellXX.java` + `src/www/app.js`）**：
  1. 核查 `src/CodexShellXX.java` 中读取 `codex-acp` / `antigravity acp` 子进程 stdout 的循环：确认逐行收到 `session/update` 后立即 `emit("acp", "acp_update", ...)`，无缓冲积压到命令结束才回推，且不丢弃 `agent_thought_chunk`。
  2. 可选把 `plugins.js` 的 `rawOutput` / `agent_thought_chunk` 处理逻辑下沉合并进 `src/www/app.js`（及 `onBridgeEvent` 处理 `thought` / `mode` / `config` SSE 事件），让 `tools/test-appjs.js`（不加载 `plugins.js` 的纯单测）也能直接覆盖。
