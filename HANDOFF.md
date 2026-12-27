# MossTerm 交接状态（给 Gemini 网页端 / GitHub MCP / 手机端 / 本机开发）

> 更新时间：2026-12-27（已同步全部 Gemini GitHub MCP 工作成果：A–E 精修 + 对话总览 + 检查更新 + 沙盒预览 + 定时任务 + CI 工作流模板 + `codex-code-mode-host` 修复脚本）  
> 仓库：`https://github.com/ThreeBody6666/mossterm`（分支：`main`）  
> 协议：MIT（核心原创，详见 `LICENSE` 与 `NOTICE`）  
> 最近已发布 Release：**[`v0.9.2`](https://github.com/ThreeBody6666/mossterm/releases/tag/v0.9.2)**（`versionCode 106`，1,620 项断言全通，已含 4.30 MB Lite 升级包）

---

## 1. 目前做到哪一步了？

当前 `main` 在 **v0.9.2（`178380d`）** 之后已完成 **三批改动**（均已推送至 `main`，尚未打包发布 `v0.9.3` APK）：

### 第一批：`eb92fb3`（真机录屏 UI 热修，已在原开发机通过 5 组本地 Playwright 测试）
1. `src/www/app.css`：`#toast` 从底部移至顶部胶囊，避免遮挡滑条和按钮。
2. `src/www/app.js`：`#effortSheet` 打开期间抑制重复弹出 `已更新会话设置` toast。
3. `src/www/index.html`：`#effortSheet` 标题栏新增右上角 `插件` 快捷按钮，底部改为 `.effort-sheet-foot`。
4. `src/www/plugins.css` / `src/www/plugins.js`：紧凑胶囊、窄屏隐藏就绪态 `#engineStatus` 文字、Codex 分组单行卡片、Antigravity 刻度圆点滑条与 `optimisticVal` 乐观更新。

### 第二批：`e837ffe`（通过 GitHub MCP 推送：A–E 全面 UI 精修 + 第一梯队 2 项功能）
1. **A. Codex 推理强度（`src/www/plugins.css`、`src/www/plugins.js`）**
   - `.effort-sheet` / `.quota-sheet` 补齐 `var(--edge-bottom)` 底部安全区避让；
   - `.effort-card small` 改为最多 2 行截断；点选已激活档位直接关闭不重复发 RPC；`applyStep()` 即时刷新 `#btnEffort` 胶囊文案；
   - 覆盖 `#toast { will-change: auto }` 去除常驻合成层。
2. **B. Antigravity 思考强度滑条（`src/www/plugins.css`、`src/www/plugins.js`）**
   - 修复 `VARIANT_RE` / `SLUG_RE` 漏掉 `ultra` 与 `persistent` 的正则 Bug；
   - 为 `ultra`/`persistent` 配置紧凑中文刻度名（`极致`/`持久`，角标显示 `极致 · Ultra` / `持久 · Persistent`）；
   - `.prism-detents` 改为 `left: 7px; right: 7px` 消除首尾圆点 3px 错位；`.prism-track-box` 触控区加高到 `36px` + `touch-action: pan-x` 并阻止冒泡防误触下拉关闭；
   - 新增 `syncSliderDom()` 就地更新 DOM，彻底消除切换档位重建 `innerHTML` 打断 140ms 滑块过渡动画的问题。
3. **C. 黑曜棱镜光学主题（`src/www/plugins.css`、`src/www/plugins.js`）**
   - `isEnabled('prismTheme')` 统一以 `document.documentElement.dataset.tone === 'prism'` 为单一真相源并在 `bind()` 同步；
   - 补齐棱镜选中左高光线、插件开关渐变与虚拟屏标签光学描边（零 `backdrop-filter`、零重阴影）。
4. **D. 顶栏额度液位与模型余量角标（`src/www/plugins.css`、`src/www/plugins.js`）**
   - 未查询态改为独立 `data-level="idle"` 低饱和度半透明液位，不再误导为 76% 满绿；修复 360px 断点高度倒挂与 345px 以下过窄热区；
   - 重写 `matchModelQuota()` 为特定词打分匹配，杜绝 `Gemini Pro` / `Gemini Flash` / `Gemini Custom` 家族词串台；
   - `#quotaSheet` 标题栏新增 `插件` 快捷按钮，页脚显示最近更新时间。
5. **E. 虚拟屏控制台（`src/www/vscreen.css`、`src/www/vscreen.js`）**
   - 修复 `stageCoords()` 在 `object-fit: contain` 留黑边时的触控坐标偏位，改为按实际渲染画面矩形换算；`pointerdown` 增加 `setPointerCapture` 与 `pointercancel` 防手势卡死；
   - 空机身未授权态新增「立即授权启用」引导按钮；7 枚操作按钮重构为工整 4 列 2 行控制舱（`发给蜂巢` 跨 2 列），顶栏 `急停` 加宽间距防误触，`.vs-device` 阴影收紧到 `0 4px 12px`；
   - 无线 ADB 表单支持回车触发，且在 Root / Shizuku 就绪时自动折叠（无特权或切到无线 ADB 时自动展开）。
6. **第一梯队新功能（纯 MIT 原创，零新增前端文件名）**
   - **对话总览面板（`sessionOverview` 插件，默认开启）**：设置页 `#btnOverview` → `#overviewSheet`，汇总对话轮次、涉及文件路径、产出代码块（点击直接回跳对应消息）、工具调用记录及 Git 改动汇总 / 项目文件 / 导出快捷入口。
   - **应用内检查更新（`#btnUpdateCheck` → `#updateSheet`）**：严格保持**仅手动点击「立即检查更新」才联网**（守住离线零外网请求红线），拉取 `ThreeBody6666/mossterm/releases/latest` 做 SemVer 对比，优先高亮推荐约 4.3 MB 的 Lite 升级包并自动提取 SHA-256 校验值。

### 第三批：本次推送（第二梯队 2 个可选插件 + `codex-code-mode-host` 修复脚本 + 云端 CI 工作流模板）
1. **第二梯队 2 个可选插件落地（`src/www/plugins.js`、`src/www/plugins.css`，均默认关闭，零侵入）**
   - **HTML / SVG 沙盒预览（`sandboxPreview` 插件）**：开启后自动监听对话流中的 HTML/SVG 代码块并挂载「预览」胶囊，点按在 `#sandboxSheet` 内通过严格隔离的 `<iframe sandbox="allow-scripts">` + 零外网 CSP（`default-src 'none'`）渲染，支持深/浅画布切换；关闭立即移除按钮并断开 `MutationObserver`。
   - **定时自动化任务（`schedules` 插件）**：开启后在设置页显示 `#btnSchedules` → `#schedulesSheet`，支持新建/暂停/删除周期任务（`localStorage` 持久化，前台运行每 30s 检查到期并自动在空闲态触发），支持随时一键「立即运行」；关闭立即停止计时器并隐藏入口。
2. **`tools/fix-codex-host.sh`（新增 MIT 诊断修复脚本）**
   - 针对手机端/Linux 上新版 Codex CLI 报「统一工具执行入口启动失败，缺少 `codex-code-mode-host`」问题：自动排查 `codex` 路径与软链、检查 `~/.codex/config.toml` 是否误设 `code_mode_host = false`、搜索磁盘并软链已有伴生二进制；若确实缺失可加 `--download` 自动从 OpenAI Codex Release 下载对应架构（ARM64/x86_64）伴生程序安装。
3. **`tools/ci-workflow-template.yml`（新增云端 CI 工作流模板，专为手机端云端验证准备）**
   - 因当前 GitHub MCP Token 未授予 `workflow` 权限，无法直接写入 `.github/workflows/ci.yml`（API 返回 403），已将完整可用的 CI 配置保存在 `tools/ci-workflow-template.yml`。
   - 启用后（在手机浏览器打开 GitHub 网页版新建 `.github/workflows/ci.yml` 粘贴该文件内容，或本机 `mkdir -p .github/workflows && cp tools/ci-workflow-template.yml .github/workflows/ci.yml`）即可自动在 GitHub Actions 运行 **全部 14 组 Playwright/Node 前端测试 + `tools/test-native.sh` 原生 JVM 测试**，并自动上传 **`MossTerm-demo-html`** 供手机直接下载预览。
4. **`tools/test-plugins.js`、`tools/test-vscreen.js`**：已同步扩充全部新增功能与修复的 Playwright 断言。

---

## 2. 手机端当前立即可做的事（无需电脑）

1. **在手机 MossTerm 终端一键修复 `codex-code-mode-host` 故障**
   - 先运行诊断与自动软链（不联网）：
     ```bash
     curl -fsSL https://raw.githubusercontent.com/ThreeBody6666/mossterm/main/tools/fix-codex-host.sh | bash
     ```
   - 如果提示本地磁盘没有伴生程序，直接加 `--download` 自动从官方 Release 补齐并安装到 `codex` 同级目录：
     ```bash
     curl -fsSL https://raw.githubusercontent.com/ThreeBody6666/mossterm/main/tools/fix-codex-host.sh | bash -s -- --download
     ```
   - 修复后在 MossTerm「设置 → 本机引擎」重启空闲引擎（或划掉重开 App），发一句「运行 `pwd` 并返回路径」验证工具执行恢复。
2. **在手机浏览器 30 秒启用 GitHub Actions 云端验证（替代回电脑跑测试）**
   - 打开 `https://github.com/ThreeBody6666/mossterm/blob/main/tools/ci-workflow-template.yml` 点右上角复制全文；
   - 回到仓库根目录点 **Add file → Create new file**，路径填 `.github/workflows/ci.yml`，粘贴并提交；
   - 点 **Actions → MossTerm CI** 即可在手机上实时看到 14 组前端 Playwright + Native JVM 测试汇总表，并在底部 **Artifacts** 下载 `MossTerm-demo-html` 直接体验最新界面。

---

## 3. 还没做的 / 下一步计划

1. **跑通云端 CI / 本机回归并打包发布 `v0.9.3`（`versionCode 107`）**
   - 启用 `.github/workflows/ci.yml` 验证全部 14 组前端测试 + `test-native.sh` 全绿（若有历史断言受新 DOM 影响，立即按 CI 日志微调）。
   - 在有签名 keystore 与基础 APK 的构建机上跑 `test-offline.py --browser`、`test-back.sh`，构建 `MossTerm-0.9.3-lite.apk`（~4.3 MB）+ `MossTerm-0.9.3.apk`（完整包）+ demo HTML，更新 `README.md` 与 `docs/APP-PROGRESS-2026-12-13.md`，打 tag `v0.9.3` 发布 GitHub Release。
2. **第一梯队剩余 2 项（涉及修改 4,300 行 `src/CodexShellXX.java` 原生桥接，建议在具备完整源码上下文或本地/CI 编译验证的环境中推进）**
   - **可视化 MCP 服务器管理**（读写 Codex `~/.codex/config.toml` 与 Antigravity MCP 配置的原生桥 + 前端卡片，新增 `McpConfigManager.java` 时同步更新 `test-native.sh` / `test-offline.py`）。
   - **SSH 远程主机模式**（手机遥控电脑/云服务器，独立连接配置与私钥/口令安全存储，绝不明文落盘到前端缓存）。
   - *(可选进阶)* 为「应用内检查更新」补充原生 `ApkUpdater.java`（直接下载 Lite APK、校验 SHA-256 并通过 `FileProvider` 唤起系统安装器）。
3. **第二梯队剩余 1 项**
   - **思考过程翻译插件**（可选插件，按用户配置翻译推理过程文本）。
4. **明确不做**：酒馆（SillyTavern）、伙伴小屋、桌宠、内置论坛/社区（保持 MossTerm 轻量极速差异化）。

---

## 5. 新需求交接（用户刚提出，优先安排给 Gemini 网页端继续写）

> 记录时间：2026-12-27（仓库已于本次切换为 **Public 公开开源**）

### 5.1 权限 / 审查模式（类似 Claude Code / Codex / DSH-Go）
- **现状痛点**：
  - 目前只有布尔值 `restricted`（`src/CodexShellXX.java:2327, 2738-2741, 3530-3533`）：`true` 固定传 `--sandbox=read-only --mcp-approval-policy=deny`，`false` 固定传 `--sandbox=workspace-write`；`antigravity acp --stdio --disable-telemetry` 未透传审批策略。
  - `deferPermissionRequest()`（`src/CodexShellXX.java:2825-2870`）每次都强制弹窗手动确认（只有 `allow_once` / `reject_once`），缺少「自动通过」和「跳过权限」模式。
- **目标设计（4 档按会话可选）**：
  1. **`read-only`（只读分析）**：仅允许读取/搜索，拒绝写入和高风险命令（复用现有 `restricted` 语义）。
  2. **`ask`（审查询问，默认）**：需授权的工具/命令弹原生确认窗（保留 `allow_once` / `reject_once`，建议增加「本会话内允许同类」）。
  3. **`auto`（自动通过安全操作）**：工作区内的常规文件编辑与安全命令自动放行；危险操作（如 `rm -rf`、提权 `sudo/su`、系统目录修改、网络上传敏感文件）仍拦截询问。
  4. **`bypass`（跳过权限 / 全自动 YOLO）**：**必须二次确认弹窗后才能开启**（明示风险），开启后对 ACP 权限请求自动回应 `allow_once`（若协议提供 `allow_always` 优先用），并在**主界面顶栏或输入框旁常驻醒目橙红警示胶囊**（点一下即可随时切回 `ask`）。
- **涉及文件与约束**：
  - 原生：`src/CodexShellXX.java`（将 `restricted` 扩展为兼容旧签名的 `approvalMode`：`read-only` / `ask` / `auto` / `bypass`，`deferPermissionRequest()` 按模式分流；`bypass` 在进程重建后默认回退 `ask` 或需用户显式持久化勾选；注意切模式时不破坏 Hive 并发席位隔离）。
  - 前端：`src/www/index.html`、`src/www/app.js`、`src/www/workbench.js`、`src/www/plugins.css`（在「会话设置 → 运行权限」和输入框快捷胶囊提供 4 档切换 + `bypass` 风险确认弹窗）。
  - **红线不放开**：虚拟屏（`VirtualScreenController`）的敏感包黑名单、`FLAG_SECURE` 检测和 200 步上限**不受** `bypass` 影响，永远独立 fail-closed。
  - **测试**：补齐 `test-native` 权限模式分流用例（重点验 `read-only` 必拒、`ask` 必弹窗、`bypass` 自动放行且 `auto` 拦截危险命令）+ 前端 UI 切换与警示胶囊断言。

### 5.2 命令执行与思考过程的「真流式」展示
- **现状痛点**（定位在 `src/www/app.js:1111-1179`）：
  1. `upsertAcpTool()` 新建工具卡时默认 **`open: false`（折叠）**，命令在跑的时候用户只能看到一行静态标题，看不到实时滚动输出。
  2. `switch (u.sessionUpdate)` 只处理了 `agent_message_chunk`、`tool_call`、`tool_call_update`、`usage_update`、`config_option_update`，**未处理 `agent_thought_chunk`（实时思考链流式块）**。
  3. `toolContentText(u.content)` 只解析 `type: "content" | "text" | "diff"`，**漏解析 ACP / Codex 常见的增量输出字段**（如 `u.rawOutput` 里的 `stdout` / `stderr` / `output` / `formatted_output` / `aggregatedOutput`、`u.delta`、`u.chunk`），且缺少运行中实时计时、光标/状态呼吸和输出框自动滚到底部。
- **目标设计（对标 Codex / Claude Code / DSH-Go 的实时感）**：
  1. **思考过程流式折叠条**：接入 `agent_thought_chunk`（以及 `thought` / `reasoning` 类事件），渲染可折叠的「正在思考…」实时流卡片，思考结束后显示耗时并按用户偏好自动收起。
  2. **运行中命令实时终端流**：
     - 命令执行中（`status === 'run'`）默认展开紧凑预览区（例如 `max-height: 180px` 实时等宽输出框，最新 4–6 行自动滚动，运行结束 `completed` 后可自动收起为摘要，失败 `failed` 保持展开）；
     - 完整合并解析 `u.content`、`u.rawOutput`（`stdout`/`stderr`/`output`/`formatted_output`/`aggregatedOutput`）、`u.delta`、`u.chunk` 的增量去重拼接（保持 `slice(-12000)` 上限防内存暴涨）；
     - 显示实时耗时（如 `运行中 · 2.4s`）、退出码（如 `exit 0` / `exit 1`）与「复制输出 / 停止任务」按钮。
  3. **协议层核查**：同步检查 `src/www/acp-bridge.mjs` 与 `src/CodexShellXX.java` 在读取 `codex-acp` / `antigravity acp` 子进程时是否实时逐行 flush（不要等命令结束才整包回推），确保移动端体验到真正的流式命令过程。
- **涉及文件**：`src/www/app.js`、`src/www/conversation.js`、`src/www/app.css`、`src/www/acp-bridge.mjs`（必要时查 `src/CodexShellXX.java`），并同步在 `tools/test-appjs.js` / `tools/test-plugins.js` 或新增用例覆盖 `agent_thought_chunk` 与 `rawOutput` 增量流式渲染 + 完成自动折叠。

---

## 6. 关键仓库约束（修改时务必遵守）

- **开源协议**：MossTerm 为 **MIT**。禁止直接复制 GPL-3.0（如 `obsidian-prism`）或 AGPL-3.0（如 `dsh-Go`）源码；MIT 参考已在 `NOTICE` 致谢。
- **绝不提交二进制与敏感文件**：不要提交 `*.apk`、`*.idsig`、`*.keystore`、`*.jks`、`*.p12`、`*.pass`、`*.pyc`、`__pycache__/`。
- **Java / Native 约束**：
  - `src/CodexShellXX.java` 不要在静态初始化器里 `new JSONObject()` / `JSONArray()`（会触发 `test-back.sh` 的 `Stub!` 异常）。
  - 新增 `src/*.java` 时，记得同步加入 `tools/test-native.sh` 和 `tools/test-offline.py` 的 `javac` 文件列表。
  - 编译 DEX 时 `javac` 需要 `--release 8 -parameters`，否则本地 D8 8.2.2 会报错。
- **前端资源约束**：
  - 新增 `src/www/*.js` 或 `*.css` 时，同步更新 `tools/repack.js`、`tools/make-demo.js`、`tools/test-integration.js`。
  - 避免在 Android WebView 上使用 `backdrop-filter: blur`、整屏 `scale`、常驻 `will-change` 或大面积高模糊阴影（用户真机反馈过点击掉帧卡顿）。
  - 离线测试禁止页面自动发出非 `file:` 外部网络请求（联网功能如检查更新必须由用户手动点击触发）。
- **引擎命名**：统一使用原名 `Antigravity`（与 `Codex` 对齐；Hive 群聊输入仍兼容 `@反重力` 别名）。
- **已知真机待验证项**：
  - Antigravity 官方额度递归解析（`src/QuotaQuery.java`）在真实联网账号下的返回内容。
  - `MossVirtualScreenCore`（`app_process`）在真机 Root / Shizuku / 无线 ADB 下的实际跨应用投屏与 `InputManager` 注入。
