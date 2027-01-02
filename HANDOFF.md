# MossTerm 交接记录

更新于 2027-01-02。日常开发以 `main` 为基线，版本号由 [version.json](version.json) 管理。

## 反重力接手入口

**开发已暂停。下一步先查手机版本。** 0.10.10 的安装命令已提交一次，但没有拿到最终回执。最后确认装好并跑过真实会话的是 0.10.9。先核对系统里实际安装的版本，再决定是否需要更新。以下计划在恢复开发后执行。历史记录里的“待办”以本节为准。

| 位置 | 交接时的状态 |
| --- | --- |
| GitHub | [main](https://github.com/ThreeBody6666/mossterm/tree/main) 上最近的应用提交为 [8548658](https://github.com/ThreeBody6666/mossterm/commit/8548658)，0.10.10，版本代码 132。[该提交的 CI](https://github.com/ThreeBody6666/mossterm/actions/runs/53249326917) 已通过。 |
| 本机 | 仓库相对工作区的路径为 `codexmobile/out/release-src-v0.10.0`。目录名沿用早期版本，实际版本看 `version.json`。本地分支 `feat/green-effort` 已推至远端 `main`。 |
| 云电脑 | 家目录下的 `mossterm` 已快进至应用提交 `8548658`。交接后先检查工作区和远端最新文档。 |
| 手机 | 预览包名 `com.codexmobile.terminalapp.preview`。完整包、Lite、离线演示和搜索样图在 `/sdcard/Download/DSH-Go/`，文件名前缀为 `MossTerm-0.10.10-`。 |
| 公开发行 | [最新正式版](https://github.com/ThreeBody6666/mossterm/releases/latest) 为 v0.10.0。0.10.10 仅交付预览包，未创建 GitHub Release。 |

### 当前总目标与验收标准

让手机上的 Agent 能真实执行任务，让用户一屏看清进度、调用和结果。先验收 0.10.10 的搜索卡，再按实测问题安排下一版。

- **信息密度**。参考 DSH Go 的比例。375 × 833 CSS 像素下，默认正文 14 px，工具行 32 px，连续 7 条不超过 230 px。保留手选字号。输入区完整显示常用模型名，键盘弹出时仍能发送、停止和切换模式。
- **工具可信度**。执行中能辨认操作和目标，失败有原因，结束后思考和过程默认收成一行。点开能核对命令、输出、耗时和来源。已上翻阅读时保持位置。旧会话只存工具状态，详细验收使用新会话。
- **既定外观**。保留松绿、电脑插画、四角星芒和 A2 过程卡。思考强度只放模型选择器，外层显示运行权限。Ultra 和 ∞ 延用绿色流光。加号从按钮展开，允许中途拖回、反向、取消和减少动态效果。

### 已完成改动清单

- [1c9ea63](https://github.com/ThreeBody6666/mossterm/commit/1c9ea63) 完成会话比例、五档字号、工具回执和蜂巢分席位授权。核心为 `src/www/app.js` 的 `mergeAcpTool`、`commandSummary`、`toggleTool`，`workbench.js` 的 `appearance`、`foldSteps`，`hive.js` 的 `renderReceipts`、`updatePerms`。[布局对比](docs/assets/density-109.png)使用相同模拟消息。
- [8548658](https://github.com/ThreeBody6666/mossterm/commit/8548658) 修复六条长来源横向溢出。`renderWebReceipt` 默认显示两条，余下按需展开。`src/www/app.css` 限制网格宽度，`workbench.css` 处理展开动画，`tools/reading-cases.js` 补了窄屏回归。[搜索样图](docs/assets/search-110.png)来自浏览器。

### 已运行验证与真实结果

| 范围 | 结果与边界 |
| --- | --- |
| 0.10.9 真机 | 已登录 Codex，14 秒完成两次调用。Python 读回 `MOSS_109`，输出 `removed True`，退出码 0。网页工具返回 6 条官方文档来源，自动折叠、手动回看和收起有效。发现长标题溢出。 |
| 0.10.10 解包检查 | 对 APK 提取的 `assets/www` 跑 `node tools/test-motion.js` 通过 88 项，搭配离线演示跑 `node tools/test-ui.js` 通过 111 项。375 px 视口下内容宽度从 577 px 降到可用的 327 px，320 px 视口下为 277 px。 |
| 0.10.10 构建 | 完整包和 Lite 均通过内容、对齐、V2/V3 签名与文件校验。两包网页资源与仓库一致。云端会话及 Markdown 检查通过。手机上的安装结果和修复后真实搜索仍待确认。 |

### 未完成事项与下一步第一条指令

1. **只读核对版本**。在终端执行 `git status -sb` 和 `git log -3 --oneline`。在已获准的 Android Shell 执行下方命令。有 132 就直接验收。若仍为 131，先看原安装任务是否结束，确认未更新后再用同签名完整包覆盖。若查不到包，先核对用户空间、包名与安装记录。保留现有数据，避免重复安装。
2. **在 132 新会话复测**。发送下方短请求。核对工具详情里的真实查询、来源和回答中的引用。多于两条时展开、收起两次，检查标题、箭头、返回最新按钮是否遮挡内容。来源不足三条时用六条固定样本补测，记录真机未覆盖的部分。
3. **交付验收结果**。记录版本、屏宽、来源数、实际失败点和脱敏截图。先给用户看同屏前后对比。通过后再排后续任务，仅在有改动可供试用时递增版本并打包。

```sh
dumpsys package com.codexmobile.terminalapp.preview | grep -E 'versionCode=|versionName='
```

> 请实际搜索 Python 官方 tempfile 文档，给出可点击的文档链接和一句用途说明。不要读取本地文件。

#### 后续优先级与验收

| 优先级 | 任务与入口 | 完成条件 |
| --- | --- | --- |
| P0 | 工具执行与错误恢复，`src/runtime-tools.sh`、`src/www/library.js`、`app.js` | 本机自检 5 项和 HTTPS 分开记录。核对 Codex 与已登录反重力各自的命令、临时文件、网页能力。失败、取消、断线和重连有真实回执，旧事件不会结束新请求。 |
| P1 | 会话阅读与动效，`app.css`、`motion.css`、`picker.js` | 320、360、375 px 和横屏看浅深色，检查长命令、复制缩进、失败行、上翻、输入法、快速连点及折叠。重点观察回到底部悬钮是否挡住下一行。先用 HTML 演示调整，定稿后合并打包。 |
| P1 | 蜂巢，`src/www/hive.js`、`src/HiveCoordinator.java` | 用两个真实席位验证冷启动排队、双答授权、停止重试、断线重连、指挥席委派和轮次上限。折叠后权限仍可操作，同 ID 回执不串席位，主会话草稿与焦点保留。 |
| P1 | 虚拟屏，`src/www/vscreen.js`、`src/shizuku/DisplayService.java`、`src/MossVirtualScreenCore.java` | 用授权的 Shizuku 副屏验证旋转、黑边坐标、点按滑动、掉权、急停、重开。旧帧不能触发输入，主屏不误触。评估 SKYDIVE 适配前先确认可用接口。 |
| P2 | 图像创作，`src/www/art.js`、`src/ImageTask.java` | 用已授权且支持图像的渠道验证生成、单图编辑、停止、失败重试、保存和导出。确认文件可打开。此前仅模拟验证，Codex 登录不代表已有 Images API 权限。 |
| P2 | 性能与发行 | 比较长会话持续流式输出、切后台恢复和低内存重载时的滚动与输入延迟。正式发布前复测全新安装及同签名覆盖升级，核对附件和校验和。 |

#### 开发与复现

先读 [AGENTS.md](AGENTS.md) 和 [README.md](README.md)。修改随包加载的 `src/www/`。在 Node.js 22、Playwright 与 Chromium 可用的仓库根目录运行以下相关命令。完整环境见 [CI 配置](.github/workflows/ci.yml)。

```sh
node tools/make-demo.js out/MossTerm-demo.html
WEB_DEMO=out/MossTerm-demo.html node tools/test-ui.js
node tools/test-motion.js
node tools/test-insets.js
node tools/test-hive.js
node tools/test-vscreen.js
```

Java 改动用 JDK 21，设置 `ANDROID_JAR` 与 `ANDROID_JSON_JAR` 后运行 `bash tools/test-native.sh`。ARM64 离线联调用 `python3 tools/test-offline.py <解包后的运行时bin目录> --browser`。该测试使用本地模拟服务。若需复查安装包中的界面，先将 `WEB_ASSETS` 指向解包后的 `assets/www`。

### 关键约束与已排雷结论

- 网页查询可能晚于首条事件，需合并 `rawOutput.action.queries`。引擎有时在 `completedAtMs` 已出现时仍报告 `in_progress`。回答链接与工具来源分开标注。终端摘要可省略 PATH 前缀，复制命令要保留缩进。
- 若出现 `codex-code-mode-host` 找不到，先核对 `tools/codex-host.json` 与运行时版本，再检查宿主补齐流程。凭据、签名库、真实日志和私有截图不入库。
- 本轮仅更新交接文档。后续打包前查 `version.json`，若基线未变，下一包建议 0.10.11（133）。更新 CHANGELOG、README、HANDOFF，随改动推到 `main`。正式发布时使用原正式证书和正式包名，按项目要求直接发正式版。预览包仅供本地试用。
- 为避免重复劳动，按模块分工。反重力负责集成和验收，DSH 可独立负责复现与测试夹具。涉及同一文件时先明确归属。用户说停即暂停开发和设备操作。

---

## 当前发布

- [v0.10.0 正式版](https://github.com/ThreeBody6666/mossterm/releases/tag/v0.10.0)已公开，Android 版本代码为 `122`，包名为 `com.codexmobile.terminalapp`。发布标签指向 `5fe0300`。
- 发布页有完整 APK、离线演示、SHA-256 校验和构建底包。旧 GitHub Release 与草稿已清理，Git 标签保留。首次使用新版须安装完整包。
- 从 v0.10.0 起沿用新的正式签名。旧版用户先导出要保留的项目和会话，再卸载旧正式版并重装。APK 已在手机 `/sdcard/Download/DSH-Go/MossTerm-0.10.0.apk` 留存一份。
- 正式签名证书 SHA-256 为 `7bcb9029b8fcfc7616cac26bc79411767544d424b5739ad64a857dc3b9a87209`。签名库在仓库所有者的 GitHub 私有备份仓库中加密保存，解锁口令通过限定仓库范围的个人 Codespaces secret 注入。恢复步骤见私有仓库说明。后续正式包验签时核对上述指纹。

## 当前开发包

### 当前总目标与验收标准

0.10.10（vc132）修复 0.10.9 真机搜索卡横向溢出。320 和 375 px 窄屏显示长查询与文档标题时无需左右拖动。先显示两条来源，其他来源可以展开和收起。

### 已完成改动清单

- src/www/app.js 的 renderWebReceipt 将第 3 至第 6 条来源放进可展开列表，并保留更新前的展开状态。src/www/app.css 限制网格最小宽度并允许标题换行。src/www/workbench.css 复用展开动效。
- tools/reading-cases.js 增加六条长标题的窄屏回归用例。版本和说明见 version.json、CHANGELOG.md、README.md、docs/assets/search-110.png。

### 已运行验证与真实结果

- 375 px 视口的详情区可用宽度 327 px。修复前内容宽 577 px，修复后展开和收起均为 327 px。320 px 视口下均为 277 px。node tools/test-motion.js 通过全部 88 项。
- 仅调整网页前端，复用 0.10.9 的 classes2.dex，通过 tools/repack.js 生成两种 APK，已通过 tools/test-apk.py、zipalign 和 V2/V3 校验。完整包、Lite 和离线演示复制到下载目录并比对 SHA-256。

### 未完成事项与下一步第一条指令

1. 先按顶部「反重力接手入口」确认手机是否已装 132，再用新回合核对网页工具的实际来源和收起状态。多条来源的布局可用 tools/test-motion.js 独立复现。
2. 后续独立验收副屏旋转、急停与重开。

### 关键约束与已排雷结论

预览版沿用同一签名，首次安装用完整包。完整包 SHA-256 为 247defa6a6394c2ef7a688fc37537294daa2e23e000cedece7b0a0ce9dd8daf5，Lite 为 5b28708f399ac9613826af00ecf706f226d617648b9b50ebd0c62a14972b79ea。GitHub 正式版仍为 v0.10.0。

## 0.10.9 开发记录

### 当前总目标与验收标准

0.10.9（vc131）让 375 px 宽的会话一屏容纳更多正文。7 条工具记录占用不超过 230 px，单条能展开，回复完成后整组收成一行。真机需能核对终端输出和网页来源。

### 已完成改动清单

- src/www/app.css、motion.css、workbench.css 和 plugins.css 调整会话、输入栏、星芒和工具行比例。src/www/workbench.js 的 applyPrefs、appearance 提供 13 至 20 px 五档预览，默认 14 px。
- src/www/app.js 的 mergeAcpTool、mergeWebReceipt、toggleTool 合并分批回执，区分搜索来源和回答链接。commandSummary 省略常见 PATH 前缀，展开保留原始缩进。src/www/plugins.js 按回执显示概览状态。
- src/www/hive.js 的 renderReceipts 和 updatePerms 配合 hive.css，在单席位、双答里独立更新回执与权限。tools/reading-cases.js、test-hive.js、test-ui.js 增加回归检查。版本和示例见 version.json、CHANGELOG.md、README.md、docs/assets/density-109.png。

### 已运行验证与真实结果

- 更新离线演示的展开选择器后，15 组 Node 和浏览器检查 1,104 项全部通过。bash tools/test-native.sh 通过 502 项。375 × 833 模拟视口下，7 条工具调用从 366 px 降至 226 px，输入框由 100 px 降至 82 px。
- tools/build-release.js --preview 生成完整包、Lite 和演示，V2/V3 签名、对齐和包内容检查通过。对解包资源运行 test-motion.js、test-hive.js、test-offline.py --browser 分别通过 86、34、135 项，最后一组使用本地模拟服务和真实 ARM64 运行时。
- 真机由 0.10.8 覆盖安装到 0.10.9。已登录的 Codex 在 14 秒内完成两次工具调用。Python 输出 MOSS_109 和 removed True，退出码 0，235 ms。搜索卡显示查询词、2.7 秒耗时与 6 条 docs.python.org 来源。核对了自动折叠、手动展开、分开复制的入口和再次收起。

### 未完成事项与下一步第一条指令

1. 长文档标题横向溢出已在 0.10.10 修复，320 和 375 px 浏览器验证通过，真机待确认。
2. 副屏旋转、急停与重开仍需独立实测。

### 关键约束与已排雷结论

预览版包名 com.codexmobile.terminalapp.preview。完整包 SHA-256 为 97527e1e66a98584517f3df220ae6a5741743a65325630a1a356d03e159ea266，Lite 为 119c4ed6a4c4a9c519ae75d0b8a7ab33ee6130f05cbe60bee83af2aa94d33f64。首次安装使用完整包。历史消息仅保存工具状态，验收查询词和详细输出须使用新回合。

## 0.10.8 开发记录

### 当前总目标与验收标准

0.10.8（vc130，代码 [f593d59](https://github.com/ThreeBody6666/mossterm/commit/f593d59)）要让手机端工具执行有可核对的结果，阅读长输出时焦点和选区稳定，副屏不接受过期画面。验收包含两种 APK、离线浏览器、真实 ARM64 运行时的本地回环、安装后的手机操作。

### 已完成改动清单

- [会话渲染](src/www/app.js) 的 patchAnswer、patchBlock 和 [streamMarkdown](src/www/conversation.js) 保留前文及代码换行状态。上翻时显示新内容提示。upsertAcpTool 区分命令非零退出和工具调用结束。bindSheetDrag 接手加号展开中的裁剪与缩放。
- [过程卡](src/www/workbench.js) 的 foldSteps 增加工具计数。收藏就地更新。[工具检查](src/www/library.js) 的 checks 和 acceptCheck 接收固定格式回执，退出页面时终止检查。入口、换行图标和状态样式见 src/www/index.html、app.css、motion.css、workbench.css。
- [虚拟屏前端](src/www/vscreen.js) 的 applyState、discardFrame、stageCoords 丢弃过期帧和越界触摸。src/VirtualScreenController.java 通过 finishCapture 绑定截图任务，packedRgba 按行去除填充。src/MossVirtualScreenCore.java 在同一锁内更新帧与序号，释放已替换的位图。
- 测试更新涉及 tools/reading-cases.js、test-motion.js、test-markdown.js、test-vscreen.js、test-native/VirtualScreenTest.java、test-offline.py 和 test-integration.js。版本、变更及示例图见 version.json、CHANGELOG.md、README.md、docs/assets/*-108.png。

### 已运行验证与真实结果

- 15 组 Node 和浏览器测试共 1,090 项通过，含动效与阅读 76 项、虚拟屏 16 项、蜂巢 30 项。用带 Android JSON 的 bash tools/test-native.sh 验证 JVM，502 条 PASS。早期回归发现集成脚本缺少 Shizuku、生图及网页资源，已补齐。回滑测试使用固定时间戳避免宿主调度延迟被误判为停顿。
- 在独立目录从缺少宿主和 Python 开始运行 src/runtime-tools.sh，退出码依次为 43、0、0。使用底包 Codex 0.177.3、匹配宿主和 Python 3.12.16，由本地模拟 Responses 服务发出 Code Mode 调用，命令成功读回临时文件并获取 example.com HTML。未验证真实模型的网页搜索。自检截图使用 Chromium 测试桥转交隔离环境的实际命令回执。
- [源码 CI](https://github.com/ThreeBody6666/mossterm/actions/runs/53244240292) 通过，包括 Android DEX 编译。用 tools/build-release.js --preview 构建了完整包和 Lite，均通过内容、对齐、V2/V3 签名校验。两包、离线演示及三幅截图已复制到手机「下载/DSH-Go」并比对 SHA-256。
- 将 WEB_ASSETS 指向 APK 解出的 assets/www，再次运行 node tools/test-motion.js 和 node tools/test-vscreen.js，分别通过 76 和 16 项。python3 tools/test-offline.py <运行时 bin 目录> --browser 输出 135 条 PASS，无失败和跳过。覆盖真实 ACP 握手、工具参数分段、工具结果回传、取消、重载和断流，服务端使用本地测试服务。

### 未完成事项与下一步第一条指令

1. 后续已覆盖安装 0.10.8，真机本机检查 5/5、HTTPS 检查通过。
2. 后续已在真机新会话完成 Python 临时文件读写与网页搜索。旧卡片只有 webSearch 标题，后续由 0.10.9 处理。Shizuku 副屏旋转、黑边、急停与重开待验。
3. 核对手机上加号拖拽、系统触感和高刷新率下阅读手感，记录仍可复现的问题。

### 关键约束与已排雷结论

包名 com.codexmobile.terminalapp.preview，沿用 0.10.7 预览证书。完整包 SHA-256 为 9b5b5ad55ce4c513a5665dd15c4f2c7679e736e8c49a92145237c073b60415aa，Lite 为 6a117c74c55ef748ee004929e3b88be57c1a4288fe714f8ad94700eddb566275。首次安装用完整包。该版本未发布 GitHub Release。不要在历史产物路径上改写已有 APK。正式签名只按私有备份流程恢复。

## 0.10.7 开发记录

- `0.10.7`（版本代码 `129`）为本地预览版，包名 `com.codexmobile.terminalapp.preview`。完整包用于首次安装，Lite 仅供已经初始化运行环境的预览版升级。GitHub 正式版保持 v0.10.0。
- [动效样式](src/www/motion.css) 同时注册在 APK 与离线演示。加号面板从实际按钮位置展开，下拉时背景、遮罩和面板随手指移动。[手势处理](src/www/app.js) 覆盖反向操作、取消和系统返回。Android 触感遵守系统设置，可在「外观与输入」单独关闭。
- 首页保留电脑插画，蜂巢和虚拟屏可直接进入。[过程卡](src/www/workbench.js) 在回复完成时默认折叠，支持高度插值的 WebView 会播放收起动画。旧版 WebView、减少动态效果模式和上翻阅读时直接收起。
- [蜂巢](src/www/hive.js) 按消息、席位、权限请求和任务 ID 复用节点，避免历史消息重复入场，保留焦点、草稿与滚动位置。[虚拟屏](src/www/vscreen.js) 刷新时保留原图像节点，画面失效会取消未完成的手势。
- 离线验收可点击「检查改动」再发送，观察思考、两次读取、收起及点按回看。示例只使用内嵌文件。真机仍需验证不同刷新率下的拖拽、系统触感和 Shizuku 实际副屏输入。
- [代码提交 fbe762e 的 CI](https://github.com/ThreeBody6666/mossterm/actions/runs/53132507841) 已通过前端与原生 JVM 两项任务。云电脑已同步并通过会话测试。本地 15 组前端与桥接测试共 1,069 项通过，包含动效 61 项、窗口边距 238 项、蜂巢 30 项、虚拟屏 14 项和界面 111 项。
- 完整与 Lite 包均通过 APK 内容、对齐及签名校验，沿用原预览签名。手机「下载/DSH-Go」内副本已核对 SHA-256。尚未安装 0.10.7，未发送付费请求。

## 先前开发包

- `0.10.6`（版本代码 `128`）为本地预览版，完整包与 Lite 包沿用原预览签名。未发 GitHub Release。
- [图像创作](src/www/art.js) 通过 [ImageTask](src/ImageTask.java) 请求已解锁的 HTTPS 渠道。支持 `images/generations`、`images/edits` 和单张 PNG/JPEG/WebP 参考图，需要服务返回 `data[0].b64_json`。原图保存在 `/root/generated_images`，单张上限 12 MiB。登录 Codex 不等于解锁 API 渠道。停止只能断开本地连接。
- 参考 DSH Go 的 privileged-paths 设计。打包时合并 [Shizuku API 13.1.5](vendor/shizuku/README.md)、Provider、V3 元数据和权限。[DisplayService](src/shizuku/DisplayService.java) 以非守护 UserService 形式复用虚拟屏核心。副屏使用明确的 display ID 输入。自动检测不会主动申请 root。仅安装 Shizuku 不算就绪。
- [蜂巢](src/www/hive.js) 由 Codex 默认带队，支持在连接就绪前排队、分席位处理权限、超时重连、停止与重试。副屏预览仅在用户发送时将 JPEG 附给 Codex，截图任务跳过自动互审。建议使用千分比坐标，用户在副屏确认后执行单步点按或滑动。
- 已跑原生套件、前端虚拟屏、蜂巢、插件、工作台和会话测试。离线模拟验证生图、修图、错误回执，以及副屏截图到蜂巢和确认坐标操作。下次真机验收重点为 Shizuku v13+ 授权与独立副屏、双账号会话接力、实际 Images API 返回与保存。未在手机上安装该包，未向付费渠道发送请求。

- `0.10.5`（版本代码 `127`）采用选定的 A2 松绿卡片和四角星芒。执行中的步骤依照 `data-live` 属性高亮，整轮结束后撤掉标题旁的波形。[app.css](src/www/app.css) 用相邻元素选择器合并连续步骤，进度文字保持原有顺序并分隔卡片。旧版 WebView 不支持 `:has()` 时各步骤单独成框。整轮折叠仍由 [workbench.js](src/www/workbench.js) 处理。
- 在 [index.html](src/www/index.html) 中加入 `i-thought` 和 `i-globe`。思考流、思考工具及网页读取各使用对应图标，引擎切换入口用 `i-switch`。`i-orbit` 仅用于标识 Antigravity。
- [插件测试](tools/test-plugins.js) 覆盖图标选择、卡片衔接、活动状态与整轮收起。模拟会话已检查浅色和深色界面。appjs、plugins、ssh、ui、motion、insets 六组测试共 540 项通过。下一步用预览包在手机真实会话里验证 Python 和网页搜索回执、展开详情、长日志滚动和整轮收起。
- 完整和 Lite 预览包沿用 0.10.4 预览签名，已通过 APK 内容和签名校验。手机「下载/DSH-Go」中的两份 APK 已核对 SHA-256。尚未安装或发布到 GitHub Releases。

- `0.10.4`（版本代码 `126`）精简工具时间线。执行时只预览最新一行，耗时移入详情。手动展开和收起使用原生 `details` 过渡，旧版 WebView 或开启「减少动态效果」时直接切换。
- [app.js](src/www/app.js) 的 `updateTool()` 就地更新命令与日志，保留焦点和上翻位置。在底部时跟随输出，仍只保留最近 12,000 个字符。`finishTurn()` 折叠工具时按正文在屏幕中的位置修正滚动偏移。状态更新缺少参数时保留原文件路径或查询词。
- [插件界面回归](tools/test-plugins.js) 已覆盖日志跟随、上翻、保留焦点、路径和长回复定位。模拟会话已检查连续开合和减少动态效果。下一步在手机上覆盖安装 `com.codexmobile.terminalapp.preview`，验证本机 Python 和网页搜索回执，以及实际 WebView 中长日志的触摸滚动和结束折叠。
- 完整和 Lite 预览包已通过签名及内容检查，沿用 0.10.3 预览签名，生成文件放在手机「下载/DSH-Go」。本次同步到 `main`，尚未发布至 GitHub Releases。

- `0.10.3`（版本代码 `125`）将思考、进度和工具按回复分组。结束后默认只显示标题和最终回答，点标题回看步骤。工具失败保留提示。切换「始终展开」会保留当前页面的思考卡片和命令输出。重载后仍只从本地记录恢复工具状态。
- [app.js](src/www/app.js) 在校验会话和轮次后派发思考事件，结束时由 [workbench.js](src/www/workbench.js) 的 `foldSteps()` 统一折叠。[plugins.js](src/www/plugins.js) 负责思考卡片和翻译。查找命中折叠项时会先展开。
- 预览包名为 `com.codexmobile.terminalapp.preview`。完整包和 Lite 包通过打包检查，完整包沿用 0.10.2 预览签名，已交付到手机「下载/DSH-Go」。本版尚未发布到 GitHub Releases。
- 模拟会话已覆盖单次和多次调用、交错说明、失败、停止、迟到事件、切换折叠偏好和重绘。下一步在手机上覆盖安装预览包，检查真实会话中的 Python 读写、网页搜索、回执及自动收起。

- `0.10.2`（版本代码 `124`）新增 [Ubuntu 启动检查](src/runtime-tools.sh)，在本机 Codex 会话开始前检查宿主和 Python。构建需提供 [Python 压缩包](tools/python-runtime.json)。更新页根据附件文件名区分预览版与正式版。
- Linux x86_64 开发机已通过 JDK 21 原生测试 501 项。ARM64 隔离目录中已验证从缺少两项工具的状态安装、再次启动检查以及 Python 临时文件读回。仍需在手机上用相同包名和签名覆盖旧预览版，检查真实会话工具回执、Python 和联网搜索。当前未发布。

- `0.10.1`（版本代码 `123`）统一 Codex 思考强度配色。普通档轨道为品牌绿，Ultra 和 ∞ 的流光、文字、粒子及焦点高亮使用深绿到薄荷绿。手势和动画时长沿用上一版。
- 已在离线演示中检查浅色 Ultra、深色持续模式和关闭 ∞ 后恢复上一档。浏览器界面回归通过 80 项。完整和 Lite APK 均沿用 v0.10.0 正式签名，可覆盖已有正式版。该版本尚未在 GitHub Releases 发布。

## 已交付

| 改动 | 入口与行为 |
| --- | --- |
| 首页与输入框 | 恢复电脑插画，显示当前项目的近期任务，保留独立的运行模式入口。 |
| 模型与思考强度 | 点模型名打开思考强度浮层，再点浮层内的模型名进入模型列表。拖动预览，松手提交到引擎。Ultra 和 ∞ 持续模式按引擎提供的能力显示。 |
| 权限与工具回执 | 运行模式接收 ACP 的官方模式选项。工具和命令回执展示在会话过程组，可查看输出和退出状态。 |
| Codex 工具宿主 | 内置 Codex `0.177.3` 缺失 `codex-code-mode-host` 会阻断 Code Mode。APK 带匹配的 ARM64 宿主。本机 Codex 启动时检查版本并为已有 Ubuntu 运行时补齐缺失文件。 |
| 发布流程 | `tools/build-release.js` 从版本文件读取版本信息，校验宿主文件，然后生成 APK 和对应的离线演示。底包从当前正式版的构建附件下载。 |

对应入口在 [Android 桥接](src/CodexShellXX.java)、[模型浮层](src/www/picker.js)、[插件和更新检查](src/www/plugins.js)及[打包脚本](tools/build-release.js)。旧功能和历史测试记录见 [开发记录](docs/APP-PROGRESS-2026-12-13.md)。

## 验证范围与待办

- **已验证**。缺宿主时能在 Codex CLI 中复现 Code Mode 启动错误。补齐后，在隔离环境里用相同的 GPT-6-Luna 工具路径执行了终端命令、读取文件、写入临时文件以及本地 MCP 调用，均收到真实工具回执。
- **已验证**。正式 APK 通过内容、对齐和 V2/V3 签名校验，发布附件的 SHA-256 与本地一致。[正式版源码 CI](https://github.com/ThreeBody6666/mossterm/actions/runs/53076537451)已通过。
- **优先实测**。在 ARM64 手机上全新安装正式包并登录 Codex，验证新旧运行时的宿主补齐路径、可见的命令和文件回执，以及网页搜索返回真实链接。0.10.9 预览版的真机联网搜索已验证。
- **待实测**。Antigravity 已验证未登录时返回独立登录提示，登录后的实际工具调用还未验证。Ultra、∞ 和运行模式需要用正式包在窄屏、横屏及开启「减少动态效果」的设备上检查。

## 后续更新

1. 在 `main` 的最新提交上开始，先读 [AGENTS.md](AGENTS.md)。前端入口在 `src/www/`，Android 和 ACP 回执入口在 `src/`。
2. 交付 APK 前递增 [version.json](version.json) 的用户版本和 Android 版本代码，并更新 [CHANGELOG.md](CHANGELOG.md)。打包时使用 [工具宿主锁定信息](tools/codex-host.json) 和发布页的 [构建底包](https://github.com/ThreeBody6666/mossterm/releases/download/v0.10.0/MossTerm-build-base.zip)。
3. 正式包沿用 v0.10.0 的签名。发布前核对包名、版本、证书指纹和附件的 SHA-256。签名库和口令通过私有备份恢复；公开仓库与 Release 只存放可公开的源码和发行文件。
4. 每次交付同步本文件。写清已完成的改动、实际跑过的验证、尚未确认的问题，以及接手后第一件要做的事。将 `HANDOFF.md` 随对应提交推送到 GitHub 的 `main`。
