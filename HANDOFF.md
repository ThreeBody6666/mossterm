# MossTerm 交接状态（给 Gemini 网页端 / GitHub MCP）

> 更新时间：2026-12-27  
> 仓库：`https://github.com/ThreeBody6666/mossterm`（分支：`main`）  
> 协议：MIT（核心原创，详见 `LICENSE` 与 `NOTICE`）  
> 最近已发布 Release：**[`v0.9.2`](https://github.com/ThreeBody6666/mossterm/releases/tag/v0.9.2)**（`versionCode 106`，1,620 项断言全通，已含 4.30 MB Lite 升级包）

---

## 1. 目前做到哪一步了？

当前 `main` 上包含 **v0.9.2 正式版源码 + 一批已改完并跑过前端测试、但尚未打包发布 v0.9.3 的 UI 热修改动**（commit 标题为 `wip: v0.9.3 UI polish from real-device screen recordings`）。

### 已在真机录屏后完成修改的 5 个文件（`src/www/`）
用户在手机上录了两段视频反馈 v0.9.2 的 UI 瑕疵，已定位并修复：
1. **[`src/www/app.css`](src/www/app.css)**：将 `#toast` 从底部（`bottom: calc(96px + var(--edge-bottom))`，挡住滑条和按钮）改为**顶部胶囊提示**（`top: calc(var(--edge-top) + 52px)`，圆角 `99px`、带轻阴影）。
2. **[`src/www/app.js`](src/www/app.js)**：在 `effortSheet`（思考强度弹层）打开期间抑制重复弹出 `已更新会话设置` toast。
3. **[`src/www/index.html`](src/www/index.html)**：`#effortSheet` 标题栏新增右上角轻量 `插件` 快捷按钮（`#effortHeadPlugins`），底部脚注文案区改为 `.effort-sheet-foot`。
4. **[`src/www/plugins.css`](src/www/plugins.css)**：
   - 顶栏 `#btnQuotaPill` 与输入框 `#btnEffort` 改为更紧凑的胶囊（`height: 28px/32px`）。
   - 窄屏（`<=520px`）就绪态下隐藏 `#engineStatus` 文字（保留绿点和无障碍文本），给模型名和推理强度胶囊留足空间，防止 `GPT-5.3...` 被过度截断。
   - **Codex 推理强度弹层**改为紧凑的 **grouped list 单行卡片**（`effort-list`，细分隔线、更干净，不再撑满全屏）。
   - **Antigravity 思考强度滑条**重构：轨道增加 **detent 刻度圆点**（`.prism-detents`）、滑块与圆点精确对齐（`calc(10px + (100% - 20px) * pct / 100)`）、分段式 tick 胶囊栏、补充 `xhigh` / `ultra` / `persistent` 色温。
5. **[`src/www/plugins.js`](src/www/plugins.js)**：
   - 补齐 `ultra` / `persistent` 档位定义（`TIER_ORDER`、`TIER_META`）。
   - 新增 `formatTierTitle()`（避免出现 `Ultra · ultra`、`Persistent · persistent` 重复）与 `friendlyDesc()`（纯英文说明优先展示简洁中文）。
   - 新增 `optimisticVal` 乐观更新：拖动滑条或点按档位时即时更新轨道/圆点/角标（带 `应用中` 状态），不再等异步回包造成视觉回弹闪烁。

### 这些改动已通过的本地测试
已在本地 Playwright 跑通（0 失败）：
- `tools/test-plugins.js`：**15 PASS**
- `tools/test-vscreen.js`：**9 PASS**
- `tools/test-engines.js`：**54 PASS**
- `tools/test-motion.js`：**45 PASS**
- `tools/test-insets.js`：**229 PASS**

*(截图已存在本机 `/tmp/v093-check/`：`01-codex-home.png`、`02-codex-effort.png`、`03-anti-slider-light.png`、`04-anti-slider-prism-dark.png`，未提交入库。)*

---

## 2. 还没做的 / 下一步计划

1. **视觉复查 & 继续打磨 UI（v0.9.3）**
   - 检查上述 5 个文件改完后的视觉细节（尤其是 Codex 首页底栏排布、Antigravity 滑条与 `effortSheet` 紧凑度）。
   - 用户还没对「虚拟屏控制台 UI」和「黑曜棱镜主题」给出真机反馈，后续按用户意见调整 `src/www/vscreen.css`、`src/www/vscreen.js`、`src/www/plugins.css`。
2. **发版 v0.9.3（`versionCode 107`）**
   - 在本机（或 CI）跑全量剩余测试（`test-native.sh`、`test-appjs.js`、`test-markdown.js`、`test-bridge.js`、`test-hive.js`、`test-ui.js`、`test-features.js`、`test-workbench.js`、`test-channels.js`、`test-offline.py --browser`、`test-back.sh`）。
   - 构建 `MossTerm-0.9.3-lite.apk`（`--lite`，约 4.3 MB）+ `MossTerm-0.9.3.apk`（完整包）+ demo HTML，更新 `README.md` 与 `docs/APP-PROGRESS-2026-12-13.md`，打 tag `v0.9.3` 发布 GitHub Release。
3. **之前已与用户讨论、认可的后续功能候选（参考 `ccch1mneyyy/dsh-Go`，AGPL 仅参考功能点，代码须原创 MIT）**
   - **第一梯队（强烈推荐）**：
     1. **SSH 远程主机模式**（手机遥控电脑/云服务器）
     2. **可视化 MCP 服务器管理**（兼容 Codex / Antigravity 配置）
     3. **「对话总览」面板**（产出文件 + 后台任务 + 改动汇总）
     4. **应用内检查更新**（拉取 GitHub Releases 并自动下载 4.3 MB Lite 包校验 SHA-256 升级；可选 Lite 包首次按需下载 Ubuntu rootfs）
   - **第二梯队（做成 `plugins.js` 可选插件）**：
     5. 定时自动化任务（Schedules）
     6. 思考过程翻译插件
     7. 气泡内 HTML / SVG / 图表沙盒预览
   - **明确不做**：酒馆（SillyTavern）、伙伴小屋、桌宠、内置论坛/社区（保持 MossTerm 轻量极速差异化）。

---

## 3. 关键仓库约束（修改时务必遵守）

- **开源协议**：MossTerm 为 **MIT**。禁止直接复制 GPL-3.0（如 `obsidian-prism`）或 AGPL-3.0（如 `dsh-Go`）源码；MIT 参考已在 `NOTICE` 致谢。
- **绝不提交二进制与敏感文件**：不要提交 `*.apk`、`*.idsig`、`*.keystore`、`*.jks`、`*.p12`、`*.pass`、`*.pyc`、`__pycache__/`。
- **Java / Native 约束**：
  - `src/CodexShellXX.java` 不要在静态初始化器里 `new JSONObject()` / `JSONArray()`（会触发 `test-back.sh` 的 `Stub!` 异常）。
  - 新增 `src/*.java` 时，记得同步加入 `tools/test-native.sh` 和 `tools/test-offline.py` 的 `javac` 文件列表。
  - 编译 DEX 时 `javac` 需要 `--release 8 -parameters`，否则本地 D8 8.2.2 会报错。
- **前端资源约束**：
  - 新增 `src/www/*.js` 或 `*.css` 时，同步更新 `tools/repack.js`、`tools/make-demo.js`、`tools/test-integration.js`。
  - 避免在 Android WebView 上使用 `backdrop-filter: blur`、整屏 `scale`、常驻 `will-change` 或大面积高模糊阴影（用户真机反馈过点击掉帧卡顿）。
- **引擎命名**：统一使用原名 `Antigravity`（与 `Codex` 对齐；Hive 群聊输入仍兼容 `@反重力` 别名）。
- **已知真机待验证项**：
  - Antigravity 官方额度递归解析（`src/QuotaQuery.java`）在真实联网账号下的返回内容。
  - `MossVirtualScreenCore`（`app_process`）在真机 Root / Shizuku / 无线 ADB 下的实际跨应用投屏与 `InputManager` 注入。
