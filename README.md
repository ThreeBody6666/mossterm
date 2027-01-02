# MossTerm

MossTerm（原 Codex Mobile）是一个独立的 Android 开源移动研发工作台，基于 WebView、Ubuntu / PRoot 和 ACP 桥，支持浏览编辑项目、与 Codex / 反重力 / 自定义模型商对话、查询官方订阅额度与运行本机终端命令。项目与 OpenAI、DeepSeek 和 Antigravity 均无隶属关系。

**当前开发版本为 MossTerm 0.10.10（vc132）**。版本号由 [version.json](version.json) 管理。详见[更新记录](CHANGELOG.md)和[预览包升级说明](HANDOFF.md#当前开发包)。

从 [GitHub Releases](https://github.com/ThreeBody6666/mossterm/releases/latest) 下载带 ARM64 Ubuntu 运行时的完整 APK。

**从 0.9.x 升级需要重装。** 自 0.10.0 起启用新的正式签名。卸载旧版前，请先导出要保留的项目和会话。

[当前交接记录](HANDOFF.md) · [上手指南与检查表](docs/QUICKSTART-v94.md) · [开发与测试记录](docs/APP-PROGRESS-2026-12-13.md) · [MIT License](LICENSE) · [开源致谢 NOTICE](NOTICE)

![从左到右依次为旧版首页、0.10.7 首页和加号工具面板，画面来自离线演示](docs/assets/preview-home-107.webp)

从左到右依次为旧版首页、0.10.7 首页和「＋」工具面板。另见[会话记录的浅色和深色对比](docs/assets/history-v94.webp)。

### 阅读与工具记录

默认正文为 14 px，每条工具记录高 32 px。到「外观与输入 → 消息字号」可选 13、14、16、18 或 20 px，预览会跟着变。升级时保留手动设置的字号。

![同一段模拟会话在 0.10.8 和 0.10.9 的布局对比](docs/assets/density-109.png)

上图使用 375 × 833 CSS 像素的浏览器视口和相同的模拟回执。7 条工具记录共占 226 px，比上一版节省 140 px。

点工具行可查看完整命令、输出、搜索词或来源。命令和输出可以分开复制。网页卡片先展示两条来源，点[查看其余来源](docs/assets/search-110.png)可以展开列表。蜂巢里的工具和授权跟随各自的席位，收起工具过程后也能处理待确认的请求。

### 会话与本机自检

回复完成后，标题旁显示工具次数或失败数，点标题展开过程。点代码栏的换行图标可在当前代码块切换自动换行。阅读上文时收到新回复，点「新内容」回到底部。

在「全部功能」搜索「自检」，点「检查本机工具」运行 Codex 版本、宿主启动、Python 临时文件读写、Git 和 Node.js 检查。「检查联网」另行访问 example.com。离线演示里两个按钮禁用。

| 折叠与换行 | 展开执行过程 | 本机工具自检 |
| --- | --- | --- |
| ![深色会话](docs/assets/reading-108.png) | ![浅色过程卡](docs/assets/steps-108.png) | ![自检结果](docs/assets/checks-108.png) |

会话图使用示例数据。自检图来自 Chromium 测试页，命令在 ARM64 隔离环境中执行，结果回传给界面。

## 免安装体验

在项目根目录运行下面的命令。生成演示只需 Node.js，用浏览器打开生成的 `out/MossTerm-<版本>-demo.html` 即可。

```sh
node tools/make-demo.js
```

点「＋」打开工具面板。在触屏上拖住顶部短横线，短距离下拉再松手体验回弹，继续下拉可收起。回到首页，点「检查改动」再发送。回复完成后，思考和两次文件读取会自动收进标题行。点标题可回看每一步。

也可以写一条草稿，点左上角打开会话记录，试试点选「草稿」和「全部」。点返回或在触屏上向左滑动，检查输入框里的文字是否保留。以下功能都能离线试用。

1. 点顶栏「纯聊天 → 离线示例渠道」，试用「拉取模型」「测试连接」和「新建纯聊天」。点「上下文」查看下一次随消息发送的历史。切回 Codex 可以继续体验示例项目。
2. 新建对话，选择「运行测试」，检查草稿后发送。点「仅允许这次」，展开示例测试结果，看看空数组为何返回 `undefined`。
3. 进入「全部功能 → 代码改动」，查看 `src/app.js`。删掉提前返回的那一行并保存，再按同样的步骤检查修复效果。可在「提交历史」里确认编辑没有改变旧版本。
4. 从顶栏切换到反重力，在输入框下方搜索「示例 B」并切换推理档位。回到会话记录打开先前的 Codex 对话。
5. 点消息下的分享按钮，选择要保留的消息，生成长图或保存回放 JSON。再用 `/replay` 粘贴打开记录。

演示内置示例项目和模拟回复，禁用外部资源和网络连接，不执行终端命令或访问手机文件。编辑的项目文件在刷新后重置。浏览器可能保存演示对话。部分内嵌预览窗会禁用脚本，此时请下载 HTML 后在普通浏览器中打开。直接打开 `src/www/index.html` 只会进入无原生桥的预览模式。

## 本版可用功能

| 场景 | 操作 |
|---|---|
| 会话记录 | 可搜索标题、正文和项目，按收藏、草稿或归档筛选。点「全部文件夹」切换分类，点「批量整理」移动多条会话。大屏可点侧栏外的背景返回。 |
| 引擎 | 顶栏切换 Codex / 反重力。切换会按引擎、工作目录、渠道和连接标识新建会话；活动任务期间禁止切换，反重力不会回退到 Codex 或 HTTP 渠道。反重力需要独立登录。 |
| 纯聊天 | 仅发送文字，可只发当前消息或附带最近 4 / 12 轮完整问答，历史上限 48,000 个字符。可预览上下文，阅读表格、引用、任务清单及代码。 |
| 模型与思考强度 | 点输入栏的模型名打开浮层，拖动滑块或轻点档位。拖动时预览，松手后应用。点浮层中的模型名称可切换模型。可用档位由当前引擎提供。 |
| 运行模式 | 点模型旁的「模式」切换权限。优先使用引擎提供的实时选项。本机 Codex 未提供实时选项时，可通过新对话切换只读分析、工作区可写或完全权限。开启完全权限需再次确认。 |
| 系统栏 | 状态栏、导航栏与页面使用同一底色（浅色 `#fcfdfb` / 深色 `#121816`），跟随系统或手动设置；打开面板时同步面板/遮罩底色。 |
| 项目开发 | 在「切换项目」收藏目录，在「项目文件」新建或编辑 UTF-8 文件。按文件名或内容搜索，跳转到结果行。保存时检查外部修改。回答中的代码块可另存为文件。 |
| Git 审查 | 按暂存状态查看差异，浏览本地分支与提交历史。对某次提交或单个文件起草审查请求。不会自动切换分支、提交或推送。 |
| 对话 | 用 `/`、`@` 和「＋」查找功能、引用消息或文件。设置目标，复用提示词。回复期间可暂停、撤回或调整追问，最多排队 8 条。中断后发送会先等待停止确认。 |
| 扩展插件与主题 | 可在插件中心独立开关 **Antigravity 思考强度滑条**（在模型选择器内聚合多档变体）、**顶栏额度液位胶囊** 与 **黑曜棱镜（Obsidian Prism）光学主题**。 |
| 虚拟屏控机 | 优先通过 Root / Shizuku / 内置无线 ADB 配对拉起独立特权 `app_process` 核心（`MossVirtualScreenCore`，支持 `InputManager` 直注、30fps 增量帧、`127.0.0.1` 一次性 Token 与 60s 防残留看门狗），无特权时降级本机自测；机身居中式控制台支持竖/横屏切换、点击/滑动穿透、已装应用快捷启动、白名单、敏感包拦截、审计日志与红色急停。 |
| 蜂巢群聊 | 支持 Codex + 反重力并发同群协作（`SessionRegistry` 多实例隔离）：三方切换指挥权（我指挥 / Codex 带队 / 反重力带队）、`@` 调度、双人 PK 对比卡片与一键采纳、写手 + 审稿自动交接（含跳数/轮次上限护栏）、共享任务黑板、Git Worktree 平行分支与老板随时插话接管。 |
| 渠道与登录 | 支持 Codex 官方「设备码登录」「浏览器登录（`codex login`）」「API Key 登录（原生 `FLAG_SECURE` 弹窗直写 stdin）」，也可添加受信任的自定义 HTTPS 服务（Responses / Chat Completions 流式协议），搜索模型并测试回复。 |
| 订阅额度 | 设置页内置「订阅额度」卡片，一键查询 Codex 官方订阅（套餐类型、5 小时/7 天剩余百分比、重置时间与积分）及反重力官方额度（按模型展示剩余配额，隐私信息自动脱敏）。 |
| 启动页与动效 | 原生居中绘制 MossTerm 绿色终端图标与细胶囊呼吸进度条（就绪后平滑淡出）；移除整屏缩放与重阴影，点击帧与原生状态栏 IPC 错峰，支持底部面板下拉跟手关闭与系统「减少动态效果」。 |
| 图片和语音 | Android 系统选择文件、选择发送原图或引用路径，系统语音输入填入草稿，回复可朗读。依赖设备提供相应服务。 |
| 文件交换 | 选择文件生成项目 ZIP，解压到新目录，或保存单个文件。会排除隐藏项、常见密钥文件和依赖目录，包含 `.git` 的提交历史不会被转移。 |
| 收藏与分享 | 搜索正文、星标、置顶、归档、按文件夹批量整理，选择消息导出 PNG、Markdown、纯文本、无脚本 HTML 或 JSON。支持回放、变速和从摘录起草新对话。 |
| 设置 | 切换只读分析和工作区可写，选择明暗、字号、强调色及输入快捷键。可关闭引擎自动启动，查看本地状态，按需开启后台任务提醒。 |

![最近项目、渠道选择和长图导出，桌面 Chromium 示例数据](docs/assets/preview-v89-workflows.png)

### 自定义模型商

1. 打开「全部功能 → 模型渠道」，点「添加渠道」或进入已有渠道。使用自定义渠道时，也可从输入框下方的模型名进入。
2. 添加时填服务商给出的 HTTPS Base URL（如 `https://example.com/v1`），选择协议。点「拉取模型」，核对原生窗口中的地址并输入 API Key，搜索后点选模型。服务未提供 `/models` 时可直接填写模型 ID。
3. 点「测试连接」。模型 ID 留空时只检查列表接口。选定模型后会发送一次简短的流式请求，可能计费。测试不附带对话、项目文件或工具。
4. 保存并打开渠道详情。选「编程助手」或「纯聊天」，再确认新建。同一渠道可更换模型，无需复制配置。点右上角的关闭按钮可取消切换并保留原草稿。更换地址或协议时请另建渠道。旧会话继续绑定原渠道。
5. 密钥只在本次应用进程内有效。进程退出后，打开原会话会提示输入密钥，确认模型后再点「重新连接当前会话」。有待发消息时，请核对后手动继续。

![测试渠道、选择模式和预览历史问答，桌面 Chromium 示例数据](docs/assets/channels-v93.webp)

## 版本与验证范围

| 版本 | 验证结果 |
|---|---|
| 0.9.4 正式版 · vc108 | 补齐 **完全权限**（官方 Codex `_meta.codex` danger-full-access + never / Antigravity `--dangerously-skip-permissions`，运行权限页三档预设 + 风险确认 + 常驻警示胶囊）；按 dsh-Go 过程行重做 **思考**（单行/三行实时窗/预览/展开）与 **工具调用**（动词摘要单行、点开代码井、diff/exit code、回合结束折叠过程组）；rawOutput/delta/exitCode 提取下沉 app.js。全量：13 组前端 921 + native 446 + offline 133 + Full 29 / Lite 28 + WEB_DEMO UI 106 + back 81 = **1,744 项断言全通（0 失败、0 跳过）**。 |
| 0.9.3 正式版 · vc107 | 接入 **Codex / Antigravity 官方 ACP 审查模式**（`modes` 透传、`session/set_mode`、`current_mode_update`）、**官方权限选项**（`options` / `acpPermissionOption`）、**实时思考流**与**运行中命令增量输出**；修复插件沙盒预览 iframe 在页面加载时提前创建导致的存储访问异常。全量回归：13 组前端 917 项 + `test-native` 442 项 + `offline --browser` 133 项 + APK Full 29 / Lite 28 + `WEB_DEMO` UI 106 + `back` 81 共 **1,657 项断言全通（0 失败、0 跳过）**。 |
| 0.9.2 正式版 · vc106 | 上线 **扩展插件中心**、**Codex 官方风格推理强度分档卡片**、**Antigravity 思考强度滑条插件**、**顶栏额度液位胶囊 + 模型余量角标**、**黑曜棱镜（Obsidian Prism）光学主题**；彻底重构虚拟屏（特权 `app_process` 核心 `MossVirtualScreenCore` + 内置无线 ADB 配对 + 机身居中式新控制台 UI + 快捷应用芯片）；新增 `NOTICE`。全量 17 组回归（含 Full 29 + Lite 28 包校验 + 新增 `test-plugins.js` 15 项 + `VirtualScreenTest` +20 项）共 **1,620 项断言全通（0 失败、0 跳过）**。 |
| 0.9.1 正式版 · vc105 | 修复 Antigravity 额度递归解析空白问题；首次解压 Ubuntu 运行时新增 `0% → 100%` 环形进度动画；恢复引擎原名 **Antigravity** 并适配 320–390px 顶栏；新增 `--lite` 4.3 MB 轻量升级包。全量 16 组回归（含 Full 27 + Lite 26 包校验）共 **1,581 项断言全通（0 失败、0 跳过）**。 |
| 0.9.0 正式版 · vc104 | 上线 **独立后台虚拟屏控机**：新增 `PrivilegeBroker.java`（Root/Shizuku/无线 ADB 三档探测与安全 argv 执行）与 `VirtualScreenController.java`（`DisplayManager` 虚拟屏、API 34+ 特权降级、敏感包黑名单、白名单、200 步预算、一键急停与审计日志），前端新增 `vscreen.js`/`vscreen.css` 面板与蜂巢联动。16 组离线回归 **1,549 项断言全通（0 失败、0 跳过）**。 |
| 0.8.0 正式版 · vc103 | 上线 **蜂巢群聊模式（Hive Mode）**：原生 `SessionRegistry` 并发多实例 + `HiveCoordinator.java` 原子调度与 Git Worktree 隔离，前端新增 `hive.js`/`hive.css` 群聊、三方指挥切换、双人 PK、写手/审稿闭环、任务黑板与随时插话。15 组离线回归 **1,505 项断言全通（0 失败、0 跳过）**。 |
| 0.7.0 正式版 · vc102 | 正式更名 **MossTerm**，正式版统一替换全套 15 枚绿色复古终端图标；重做居中原生启动页与淡出过渡；根治点击卡顿（去除整屏缩放/常驻层/重阴影、错峰系统栏 IPC）；新增 Codex 与反重力官方订阅额度查询（`QuotaQuery.java`）。14 组离线回归 **1,453 项断言全通（0 失败、0 跳过）**。 |
| 0.6.0 正式版 · vc100 | 正式包名 `com.codexmobile.terminalapp`，v2/v3 签名、对齐及 1,428 项本地断言全通（14 组套测无跳过）。升级全局动效与底部面板下拉关闭、合入 Codex 官方浏览器登录与原生 API Key 登录、沉浸式系统栏与终端按钮防裁切修复。 |
| 0.5.4 Preview · vc97 | 修复终端操作栏按钮窄屏裁切与 `API Key` 断行问题（真机截图确认系统栏避让正常）。 |
| 0.5.3 Preview · vc96 | 新增 Codex 官方浏览器登录（`codex login`）与原生 `FLAG_SECURE` API Key 登录（`CodexLogin.java`），14 组 1,400 项断言通过。 |
| 0.5.2 Preview · vc95 | 沉浸式系统栏与安全区避让，通过 229 项安全区与 81 项返回键测试。 |
| 0.5.1 Preview · vc94 | v2/v3 签名、对齐及 1,088 项本地断言通过。覆盖 9 种视口、浅深色、开合中断、左滑、回弹、纵向滚动、减少动态效果和 Android 返回处理。 |
| 0.5.0 Preview · vc93 | v2/v3 签名、对齐及 1,019 项本地断言通过，覆盖纯聊天、引擎隔离、杀进程后重新解锁、同渠道多模型、Markdown、小屏和启动预检。模拟器使用独立离线测试包，未在真机安装或连接真实服务。 |
| 0.4.3 Preview · vc92 | 通过 v2/v3 签名、对齐及 804 项本地断言。覆盖新增与已有渠道的模型拉取、搜索、两种协议的流式测试、鉴权失败、取消与迟到回调。 |
| 0.4.2 Preview · vc91 | 通过 v2/v3 签名、对齐及 764 项本地断言。模拟 Ubuntu 覆盖 PATH 后，随包 Codex 可完成握手、新建会话并返回模型与推理档位。启动失败时可在模型面板查看原因并重连。 |
| 0.4.1 Preview · vc90 | 通过 v2/v3 签名与对齐检查，22 项包内容校验、133 项工作台测试、85 项界面与演示测试、50 项引擎测试、222 项原生测试（含 30 项流式协议）、94 项功能测试、67 项 ARM64 离线联调。Android 15 x86_64 模拟器：生产包界面通过、引擎缺 x86_64 proot 库未启动；独立离线测试包通过模型选择和引擎切换交互验收；未真机安装、未在线登录。 |
| 0.4.0 Preview · vc89 | 通过 v2/v3 签名与对齐检查，20 项包内容校验、132 项工作台测试、64 项界面与演示测试、59 项 ARM64 离线联调。测试使用本机模拟模型服务。 |
| 0.4.0 Preview · vc88 | 首个 0.4.0 本地签名包。vc89 推迟创建提醒类别，并新增系统通知设置入口。 |
| 0.3.9 Preview · vc87 | 修复启动时停止、重复提交和页面重载丢回复。通过 v2/v3 签名、对齐、内容校验及 48 项界面检查。签名包内的网页、桌面 JVM 和同版 ARM64 引擎已通过本地模拟服务联调。 |
| 0.3.9 Preview · vc86 | 增加项目工作区、会话恢复、模型设置和单次授权，已由 vc87 取代。 |
| 0.3.8 Preview · vc85 | 本地预览包，增加安装任务复用、断线防重发等修复。未安装。 |
| 0.3.8 · vc84 | 2026-12-25 已安装。取自 22:28 源码快照，首次启动自动安装 rootfs，约 94 秒后完成 ACP 初始化并建立会话。在线请求因未登录被阻止。 |
| 0.3.7 · vc82 | 2026-12-19 真机确认顶栏空白消失。更换签名安装 vc84 前已卸载。 |

`v0.9.4` 轻量升级包 `out/MossTerm-0.9.4-lite.apk`（4,534,269 字节，SHA-256 `fcc14b378c1a7dbc5d1876a4c52285653804be156ab35fb981ba08a1748d372a`）；完整包 `out/MossTerm-0.9.4.apk`（242,954,317 字节，SHA-256 `a7cf53dff51b7cd20758d1fd7b352a6d1dd3c6f04faf4d3064187040ddf07e4f`）；离线演示页 `MossTerm-0.9.4-demo.html`（646,131 字节，SHA-256 `0b07a368d9c13c7c3bfdba66f41c56686618d3b0605a6cb52b8fe60302cf697b`）。会话设置底部可查看版本编号。重新构建时签名和时间等因素会影响哈希。

### 2026-12-27 模拟器实测

vc94 的会话记录在独立离线测试包中通过了模拟器的边缘取色和滑动检查。初版按 Android 返回会退出，修订后通过 JVM 与 Chromium 联调。设备复测范围见[开发记录第 6.14 节](docs/APP-PROGRESS-2026-12-13.md)。真机上的帧率和触摸手感仍需实测。

在 Android 15 x86_64 模拟器上，独立离线测试包通过了纯聊天、目录与模型选择、上下文预览、切换确认和旧草稿找回。对照测试中，默认绘制的 9 次启动里有 3 次出现超过 2 秒的长帧，使用软件图层的 9 次未出现长帧。vc93 仅在识别出的 x86 系列 Android 模拟器上启用这项调整。最终测试包的首次打开和 4 次冷启动均未记录到 ANR。测试不涉及生产环境的登录、密钥输入和在线服务。各次测量、渲染设置和检查范围见[开发记录第 6.13 节](docs/APP-PROGRESS-2026-12-13.md)。

### 2026-12-26 模拟器实测

![左两幅为 vc90 主页，右两幅为独立 UI 测试包中的示例模型，均在同一台模拟器上截图](docs/assets/avd-v90.webp)

- **预览包**在 Android 15 x86_64 模拟器上通过了系统栏取色、模型面板打开、两种引擎切换检查。底包的 PRoot 只提供 ARM64 组件。强制按 ARM64 安装后，模拟器解压了 Ubuntu，但运行时仍报动态库加载失败。
- **离线界面测试包**使用同一份页面脚本、样式和应用 Activity，模拟了模型目录与未登录回调。搜索、切换、推理档位、键盘返回、深浅配色和反重力待登录提示均通过。这个独立包没有联网、终端和浏览项目目录的能力。
- **启动问题**在两次新安装的首次启动时出现，系统切换通知弹窗焦点期间记录了约 5 秒的输入无响应，主线程在等待 WebView 首帧。保留数据再次冷启动两次未复现，仍记录到约 3.7–3.9 秒的长帧。详见[开发记录](docs/APP-PROGRESS-2026-12-13.md)。

预览包使用 `com.codexmobile.terminalapp.preview` 和独立应用名 `Codex Preview`。它和 vc84 的包名、数据目录及登录状态相互独立，首次使用本机编程需单独解压 Ubuntu。rootfs 切换前约需 1.25 GB 可用空间，另需考虑 APK、系统及工作区占用。安装器依赖 APK 内的 `assets/runtime/rootfs-arm64.tar.xz` 按 STORED 方式存储。早期仅启动前台服务造成的 rootfs 缺失，以及后续安装和验证记录，见[开发记录](docs/APP-PROGRESS-2026-12-13.md)。

## 对话和数据

- 仅将自定义渠道连接到你信任的服务。配置会保留地址、模型和协议，API Key 在 Android 原生窗口输入，只保留在应用进程内。进程退出后需要重新输入。纯聊天只发送文字，包含你主动写入或引用到草稿的内容、已设置的目标和选定的历史范围。编程助手的请求还可能含私有代码、工具输出和图片。两种模式均需流式响应，使用 Chat Completions 编程时还需标准函数调用。
- 反重力使用底包内自带的 Antigravity CLI 1.5.29 与独立 Google 登录，不共用 Codex 渠道。未登录时会提示需要登录；登录通过原生对话框启动 `antigravity login --no-browser`，只展示经校验的 `https://accounts.google.com/o/oauth2/...` 链接，授权码只写入该 CLI 进程的 stdin，不写日志、偏好或页面；`login --status` 可单独查询状态。在线登录未验证；x86_64 模拟器上的原生引擎因缺少 x86_64 proot 组件未能启动，生产包的模型列表、推理档位与反重力未登录提示尚未在设备上验证（离线 UI 测试壳已验证对应界面）。
- 单次导入最多 9 项、合计 64 MiB，发送原图合计 4 MiB。项目 ZIP 导入上限 64 MiB，解压上限 128 MiB、2,000 个文件，单个项目文件单独导出上限 256 MiB。导出前检查勾选内容。聊天导出默认遮盖常见密钥和口令，不能保证识别全部敏感内容。
- 「只读分析」为新会话传入只读参数，并拒绝额外授权。实际沙箱隔离能力依赖设备运行环境。编辑器和手动终端不受此选项限制。「先给计划」只在提示词中表达要求。任务提醒默认关闭，启用时才创建相应通知类别。若系统未允许，可手动打开本应用的通知设置。开启后只显示完成、失败或等待授权，不保证系统允许应用持续在后台运行。
- 工作区位于应用内 Ubuntu 的 `/root`。目录浏览器每页最多列出 100 项，跳过符号链接、隐藏项及部分常见敏感文件名。UTF-8 预览上限为 48 KiB。引用文件只附加路径，发送后引擎仍可能按任务要求读取文件。
- 「在此新建对话」让当前项目成为 ACP 和终端的起始目录。每条终端命令独立运行。手动输入的终端命令会真正执行，工作区浏览器的筛选规则不限制终端。
- 会话按 ID 和项目目录恢复。上下文无法恢复时保留本地正文，只读显示。连接中断不会自动重发已提交的任务。停止时保留已收到的内容。取消超时时明确断开旧连接，已产生的操作不会自动回滚。
- 原生进程还在时，页面重载可接回排队或运行中的消息。原生层在内存中暂存最近一轮最多 12 万个字符的回复正文，供页面补回漏掉的内容。换会话、关闭进程或发送下一轮后，无法再从这份内存记录补回上一轮。
- 原生引擎发起额外权限请求时仅支持单次同意或拒绝，默认 60 秒后拒绝。备用 HTTP 桥拒绝额外授权，模型设置和会话恢复只由原生桥提供。
- UI 在应用本地保存正文、草稿、路径和工具状态。终端输出和原始工具命令、工具详情不写入聊天缓存。正文自身可能包含敏感内容。缓存最多 40 条会话，总量约 180 万字符，单条约 12 万字符、240 条消息，草稿最多 24,000 字符。缓存达到上限后会清理较早的记录。删除本地记录不会清除引擎的会话文件或项目文件。

## 代码与构建

| 位置 | 用途 |
|---|---|
| `src/CodexShellXX.java` | Android Activity、WebView、运行时安装、ACP 和终端桥 |
| `src/DirectChat.java` | 纯聊天请求、上下文校验、流式文本处理与逐轮取消 |
| `src/MobileChannel.java`、`src/ChatProtocol.java` | 进程内模型渠道、流式协议转换与校验 |
| `src/AntigravityLogin.java` | 反重力 CLI 登录：原生对话框、URL 校验、授权码 stdin、`login --status`、超时与代际处理 |
| `src/CodexLogin.java` | Codex 官方 API Key 登录：原生 `FLAG_SECURE` 弹窗、stdin 写入并关闭、错误脱敏与 OpenAI 授权 URL 校验 |
| `src/QuotaQuery.java` | 官方订阅额度查询：`codex app-server` `account/rateLimits/read` 与 `antigravity usage --json` 归一解析、脱敏与超时保护 |
| `src/HiveCoordinator.java` | 蜂巢群聊模式调度状态机：席位管理、指挥权控制、跳数/轮次原子上限与回滚、CAS 任务黑板、`@` 提及解析与 Worktree 路径校验 |
| `src/PrivilegeBroker.java`、`src/VirtualScreenController.java` | Root / Shizuku / 无线 ADB 三档权限探测与安全 argv 执行、`VirtualDisplay` 虚拟屏建屏/截图/输入、黑白名单红线、200 步预算与一键急停 |
| `src/ProjectTransfer.java`、`src/TurnAlerts.java` | 项目 ZIP 传输、文件导出与通知策略 |
| `src/www/` | 页面、样式、插画、对话缓存、工作区、模型选择面板（`picker.js` / `picker.css`）和备用 HTTP/SSE 桥 |
| `src/launcher/` | 原始 SVG、15 个启动图标和底包资源映射 |
| `tools/make-demo.js`、`tools/make-guide.py`、`tools/make-icons.js` | 离线演示、图文指南和可选的图标生成 |
| `tools/repack.js`、`tools/test-apk.py` | 重打包和内容核对 |
| `tools/test-engines.js`、`tools/test-integration.js` | 双引擎与浏览器离线联调测试 |
| `tools/test-motion.js` | 启用真实 CSS 过渡，测试面板开合、触摸、系统返回和减少动态效果 |
| `docs/APP-PROGRESS-2026-12-13.md` | 旧版本记录、当前测试结果和复现方式 |

源码不包含 APK、Ubuntu 镜像、签名密钥或账号。项目保留底包的 `classes.dex` 和运行时，替换 `classes2.dex` 与网页资源。构建底包可从 [MossTerm-build-base.zip](https://github.com/ThreeBody6666/mossterm/releases/download/v0.10.0/MossTerm-build-base.zip) 获取。解压后用 ZIP 内的 SHA-256 校验原始 APK，再将 `BASE_APK` 指向该文件。需要 JDK 21、Android SDK 平台和构建工具、Node.js 及 Python 3。

准备好 `ANDROID_JAR`、`BASE_APK` 和预览版签名密钥。将 `CODEX_HOST_BINARY` 指向解压后的 [Codex ARM64 工具宿主](tools/codex-host.json)，将 `MOSS_PYTHON_ARCHIVE` 指向[独立版 Python](tools/python-runtime.json) 原始 tar.gz。两个 JSON 文件列出了下载地址和 SHA-256。构建脚本校验后将二者加入完整和 Lite 包。脚本默认读取 `version.json`。如需覆盖版本，请同时传入 `--version` 和 `--code`。

```bash
node tools/build-release.js --preview --ks "$KEYSTORE" --codex-host "$CODEX_HOST_BINARY"
```

需要逐步检查打包过程时，可使用下面的 Bash 示例。

```bash
set -eu
build=$(mktemp -d)
mkdir -p "$build/classes" "$build/dex" out
javac --release 8 -parameters -encoding UTF-8 -classpath "$ANDROID_JAR" \
  -d "$build/classes" src/*.java
d8 --lib "$ANDROID_JAR" --min-api 26 --output "$build/dex" \
  "$build"/classes/com/codexmobile/terminalapp/*.class
version=$(node -p 'require("./version.json").version')
code=$(node -p 'require("./version.json").versionCode')
node tools/repack.js "$BASE_APK" "$build/unsigned.apk" src/www \
  "$build/dex/classes.dex" "$version" "$code" --preview --codex-host="$CODEX_HOST_BINARY" --python-runtime="$MOSS_PYTHON_ARCHIVE"
zipalign -p -f 4 "$build/unsigned.apk" "$build/aligned.apk"
apk="out/MossTerm-$version-preview.apk"
apksigner sign --ks "$KEYSTORE" --out "$apk" "$build/aligned.apk"
apksigner verify --verbose "$apk"
zipalign -c -p 4 "$apk"
python3 tools/test-apk.py "$apk" "$BASE_APK" "$build/dex/classes.dex" --web-out "$build/www"
```

本地 D8 8.2.2 在读取 JDK 21 合成参数时需要 `-parameters`。预览图标只在底包资源表匹配时替换。密钥、口令和应用数据应保留在源码目录外。

## 本地回归

```bash
node tools/test-appjs.js
node tools/test-markdown.js
node tools/test-features.js
node tools/test-bridge.js
ANDROID_JAR="$ANDROID_JAR" ANDROID_JSON_JAR="${ANDROID_JSON_JAR:-}" bash tools/test-native.sh
```

使用 Python 3 可生成带截图的独立指南。

```sh
python3 tools/make-guide.py docs/QUICKSTART-v94.md out/Codex-Mobile-v94-guide.html
```

指定可运行的 Android `org.json` 实现作为 `ANDROID_JSON_JAR` 时会附加流式协议测试。仅用 SDK 的 `android.jar` 时会明确跳过这部分。

网页测试使用 Playwright 与 Chromium，工作台测试还需要 Git。`tools/test-engines.js` 通过模拟 Android 桥检查双引擎、模型面板与系统栏联动。先生成离线演示。若已经运行上面的 APK 校验，可以指定解包目录来验证实际打包的页面。省略 `WEB_ASSETS` 则读取源文件。

```bash
node tools/make-demo.js out/MossTerm-demo.html
WEB_ASSETS="$build/www" WEB_DEMO=out/MossTerm-demo.html node tools/test-ui.js
WEB_ASSETS="$build/www" node tools/test-workbench.js
WEB_ASSETS="$build/www" node tools/test-engines.js
WEB_ASSETS="$build/www" node tools/test-channels.js
WEB_ASSETS="$build/www" node tools/test-motion.js
```

完整的本地引擎测试需要能运行底包二进制的 ARM64 Linux、可用的 `org.json` 实现，以及从可信底包提取的 `agy`、`codex`、`codex-acp`。将 `antigravity` 放在同一目录可附加反重力未登录检查。测试创建临时 HOME、只读执行环境和本机模拟服务，不需要登录。

```bash
export ANDROID_JAR ANDROID_JSON_JAR
python3 tools/test-offline.py /path/to/extracted/bin
```

同时具备 Chromium、Playwright 和 ARM64 测试环境时，可用下面的命令让浏览器中的界面直接调用测试 JVM。测试会在页面重载时故意丢弃部分回调，验证排队、停止、恢复和回复去重。Playwright 负责模拟 Android WebView 的同步调用，Java 通过真实 ACP 进程访问本地模拟服务。

```bash
WEB_ASSETS="$build/www" python3 tools/test-offline.py /path/to/extracted/bin --browser
```

### 在模拟器上验证会话记录和模型面板

在 SDK 构建工具位于 PATH、已设置 ANDROID_JAR 的环境运行下面的命令。使用可信、已签名的预览包作为输入。脚本为单独的测试应用生成临时证书，不读取预览版签名密钥。

```bash
bash tools/test-avd/build.sh out/CodexPreview-0.5.1-v94.apk out/UiCheck-v94b.apk
bash tools/test-avd/test-back.sh out/UiCheck-v94b.apk
```

第二条命令在本地 JVM 和 Chromium 中联调。先用 Android SDK 编译 Activity，再用测试类模拟系统回调，将 Activity 实际发出的脚本交给离线测试包的页面执行。设备的实体键、系统手势、键盘与绘制帧率需另行验证。`tools/test-avd/back/` 下的模拟类只供桌面测试使用。

在专用模拟器使用全新测试包 `com.codexmobile.terminalapp.uicheck94b`，入口为 `com.codexmobile.terminalapp.OfflineUiActivity`。核对「离线测试」标志。此包不声明权限，不运行项目命令或访问网络。

1. 输入一条不发送的草稿后打开会话记录，检查浅色和深色的右边缘是否上下同色。试用短滑回弹、左滑收起和点击重开。
2. 点搜索框唤起键盘，按 Android 返回应先收键盘，再按一次收起会话记录。检查仍停在应用中，草稿未变。点开模型面板，重复返回检查。
3. 点「纯聊天 → 离线示例渠道」。拉取目录、选模型、测试连接、发送示例文字，检查表格、上下文、换模型与原草稿。

使用 Activity 的布尔参数 `firstUse` 模拟本机尚未解压，`dialogProbe` 在首次获得焦点后打开 4 秒的原生测试弹窗，`software` 可强制开启或关闭 WebView 软件图层。省略此参数时使用预览包的实际判断逻辑。参数只供独立测试包使用。原生测试弹窗覆盖焦点切换，系统通知权限弹窗仍需另行验证。
