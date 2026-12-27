# MossTerm 交接状态（给 Gemini 网页端 / GitHub MCP / 本机开发）

> 更新时间：2026-12-27（已同步 Gemini GitHub MCP 精修 + 第一梯队 2 项新功能）  
> 仓库：`https://github.com/ThreeBody6666/mossterm`（分支：`main`）  
> 协议：MIT（核心原创，详见 `LICENSE` 与 `NOTICE`）  
> 最近已发布 Release：**[`v0.9.2`](https://github.com/ThreeBody6666/mossterm/releases/tag/v0.9.2)**（`versionCode 106`，1,620 项断言全通，已含 4.30 MB Lite 升级包）

---

## 1. 目前做到哪一步了？

当前 `main` 上包含 **v0.9.2 正式版源码 + 两批 v0.9.3 改动（均已推送至 `main`，尚未在本机跑全量测试与打包发布 `v0.9.3`）**：

### 第一批（commit `eb92fb3`，本机真机录屏热修，已过 5 组本地 Playwright 测试）
1. `src/www/app.css`：`#toast` 从底部移至顶部胶囊，避免遮挡滑条和按钮。
2. `src/www/app.js`：`#effortSheet` 打开期间抑制重复弹出 `已更新会话设置` toast。
3. `src/www/index.html`：`#effortSheet` 标题栏新增右上角 `插件` 快捷按钮，底部改为 `.effort-sheet-foot`。
4. `src/www/plugins.css` / `src/www/plugins.js`：紧凑胶囊、窄屏隐藏就绪态 `#engineStatus` 文字、Codex 分组单行卡片、Antigravity 刻度圆点滑条与 `optimisticVal` 乐观更新。

### 第二批（本次通过 GitHub MCP 推送，A–E 全面 UI 精修 + 第一梯队 2 项原创功能）
已修改 5 个文件（零新增文件名，无需改动 `repack.js`/`make-demo.js`/`test-integration.js` 清单；**待本机跑 Playwright 与全量回归**）：

1. **`src/www/plugins.css` + `src/www/plugins.js`**（A–D 精修 + 新功能）：
   - **A. Codex 推理强度**：`.effort-sheet` / `.quota-sheet` 底部增加 `var(--edge-bottom)` 安全区避让；`.effort-card small` 改为最多 2 行截断（不再窄屏单行腰斩）；点选已激活档位直接关闭不重复发 RPC；`applyStep()` 即时刷新 `#btnEffort` 胶囊文案；覆盖 `#toast { will-change: auto }` 去除常驻合成层。
   - **B. Antigravity 思考强度滑条**：修复 `VARIANT_RE` / `SLUG_RE` 漏掉 `ultra` 与 `persistent` 的正则 Bug；为 `ultra`/`persistent` 配置简短中文刻度名（`极致` / `持久`，角标显示 `极致 · Ultra`、`持久 · Persistent`）；`.prism-detents` 改为 `left: 7px; right: 7px` 消除首尾圆点 3px 错位；`.prism-track-box` 触控区加高到 `36px` + `touch-action: pan-x` 并阻止事件冒泡防误触下拉关闭；新增 `syncSliderDom()` 就地更新 DOM，彻底消除切换档位重建 `innerHTML` 打断滑块 140ms 过渡的问题。
   - **C. 黑曜棱镜光学主题**：`isEnabled('prismTheme')` 统一以 `document.documentElement.dataset.tone === 'prism'` 为单一真相源并在 `bind()` 同步；为棱镜主题补齐选中卡片左高光线、插件开关棱镜渐变、胶囊与虚拟屏标签光学描边（零 `backdrop-filter`、零重阴影）。
   - **D. 顶栏额度液位与模型余量角标**：未查询态改为独立 `data-level="idle"` 低饱和度半透明液位（不再画误导性的 76% 满绿）；统一窄屏 `.quota-pill` 尺寸修复 360px 倒挂和 345px 以下过窄问题；重写 `matchModelQuota()` 为特定词打分匹配，杜绝 `Gemini Pro` / `Gemini Flash` / `Gemini Custom` 家族词串台；`#quotaSheet` 标题栏新增轻量 `插件` 按钮，页脚显示最近更新时间。
   - **新增功能 1：对话总览面板（`sessionOverview` 插件，默认开启）**：纯 MIT 原创，在设置页提供 `#btnOverview` 入口与实时统计摘要，打开 `#overviewSheet` 展示轮次/文件/代码块指标、产出与提及的文件清单、代码块清单（点击直接回跳消息）、工具记录与 Git 改动汇总 / 项目文件 / 导出快捷入口。
   - **新增功能 2：应用内检查更新（`#btnUpdateCheck` / `#updateSheet`）**：纯 MIT 原创，**仅在用户手动点击「立即检查更新」时联网**（绝不自动发外网请求，守住离线测试零外部请求红线），拉取 `ThreeBody6666/mossterm/releases/latest` 做 SemVer 对比，优先高亮推荐 **Lite 升级包（~4.3 MB）** 与完整包，自动提取 Release Notes 中的 SHA-256 校验值供核对。
2. **`src/www/vscreen.css` + `src/www/vscreen.js`**（E. 虚拟屏控制台重构）：
   - 修复 `stageCoords()` 在 `object-fit: contain` 留黑边时的触控坐标偏位，改为按实际绘制画面矩形换算；`pointerdown` 增加 `setPointerCapture` 并处理 `pointercancel` 防卡死。
   - 空机身未授权态新增「立即授权启用」引导按钮（保留 `#vsStart` 默认 disabled 以兼容 `test-vscreen.js`）。
   - 7 枚动作按钮重构为工整 4 列 2 行控制舱（`#vsToHive` 跨 2 列），顶栏 `#vsEstop` 加宽间隔防误触，`.vs-panel` 补齐 `var(--edge-bottom)`，`.vs-device` 阴影收紧到 `0 4px 12px`。
   - 无线 ADB 配对表单支持回车快捷触发，且当 Root / Shizuku 已就绪时自动折叠（无特权或切到无线 ADB 档时自动展开，兼容全部测试）。
3. **`tools/test-plugins.js` + `tools/test-vscreen.js`**：
   - 扩充断言覆盖 `idle` 额度态、`Ultra`/`Persistent` 6 档聚合、模型额度打分防串台、滑条 DOM 就地更新、对话总览、手动检查更新（零自动外网请求 + Lite APK + SHA-256）、虚拟屏一键授权引导与 Shizuku 下自动折叠无线 ADB。

---

## 2. 还没做的 / 下一步计划

1. **本机验证与发版 `v0.9.3`（`versionCode 107`）**
   - 本机 `git pull origin main` 后先跑前端重点回归：
     - `node tools/test-plugins.js`、`node tools/test-vscreen.js`、`node tools/test-engines.js`、`node tools/test-motion.js`、`node tools/test-insets.js`
   - 再跑全量剩余测试（`test-native.sh`、`test-appjs.js`、`test-markdown.js`、`test-bridge.js`、`test-hive.js`、`test-ui.js`、`test-features.js`、`test-workbench.js`、`test-channels.js`、`test-offline.py --browser`、`test-back.sh`）。
   - 真机抽查：Codex/Antigravity 滑条手感、黑曜棱镜深浅双色、虚拟屏横竖屏与点击穿透精度、对话总览回跳、应用内检查更新。
   - 构建 `MossTerm-0.9.3-lite.apk`（`--lite`，约 4.3 MB）+ `MossTerm-0.9.3.apk`（完整包）+ demo HTML，更新 `README.md` 与 `docs/APP-PROGRESS-2026-12-13.md`，打 tag `v0.9.3` 发布 GitHub Release。
2. **第一梯队剩余 2 项（需本机改原生 Java 层 + 同步编译验证，未在无原文大文件环境下盲改）**
   - **可视化 MCP 服务器管理**（兼容 Codex `~/.codex/config.toml` 与 Antigravity MCP 配置的读写桥 + 前端可视化卡片，需在 `CodexShellXX.java` / 新增 `McpConfigManager.java` 中实现并同步更新 `test-native.sh` / `test-offline.py`）。
   - **SSH 远程主机模式**（手机遥控电脑/云服务器，需新增原生/PRoot SSH 会话配置与密钥安全存储，避免明文密码落盘）。
   - *(可选进阶)* 为「应用内检查更新」补充原生 `ApkUpdater.java`（直接下载 4.3 MB Lite APK、本地校验 SHA-256 并调起 `FileProvider` 系统安装器）。
3. **第二梯队（后续做成 `plugins.js` 可选插件）**
   - 定时自动化任务（Schedules）
   - 思考过程翻译插件
   - 气泡内 HTML / SVG / 图表沙盒预览
4. **明确不做**：酒馆（SillyTavern）、伙伴小屋、桌宠、内置论坛/社区（保持 MossTerm 轻量极速差异化）。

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
