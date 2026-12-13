# Codex Mobile — 开发与测试记录（2026-12-13）

## 1. 目标

把 Codex 搬到 Android：原生壳负责运行 Ubuntu/PRoot 与 `codex app-server` / ACP，WebView 负责移动端 UI；保留原生桥（文件、终端、会话）。

基底是 Antigravity Mobile 0.2.73 的重打包版本，包名 `com.codexmobile.terminalapp`。

## 2. 环境

- 手机：`24090RA29C`，Android 16，arm64-v8a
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

### 3.3 定稿：Terminal Manuscript

最终采用：

- 暖纸 / 墨色 / 单柿红信号色
- 衬线标题 + 等宽元数据
- `READY / WORKSPACE / LOCAL` 状态行
- 编号命令表
- 终端式 `›` 输入条
- 首屏底部显示 `MODEL / REASONING`

文件：

- `src/www/index.html`
- `src/www/app.css`
- 概念稿：`src/www-concept/`

![UI](assets/ui-concept.png)

## 4. APK 版本

| 版本 | versionCode | SHA-256 | 状态 |
|---|---:|---|---|
| 0.3.1 | 76 | — | 原始基底，历史 |
| 0.3.2 | 77 | `78927BA3547F27F0EF5EFA894BD36460939F39D4D9208D8D28EFD01FEF9AF19F` | 已签 |
| 0.3.3 | 78 | `9186C0C09174B91BEF75940D1C85922A7ED6634C84E186EF57EADA5B0EAF441A` | **真机已装，UI 渲染通过** |
| 0.3.4 | 79 | `0131473072178A218E3B2CC80A4EC552D3A23860BF48448D2BD3CE39144FD467` | 反射修复 |
| 0.3.5 | 80 | `DF2CEE0D85C4D5067B3D8E3DC958B327ABFAEAD047D82BFFD25AC4B906951967` | RuntimeService 启动 |
| 0.3.6 | 81 | `6E8EFD693A639AAA85647B1AE142A948DBCDF114620A3D8C272ACC8D07AA3A1F` | WebView 布局修复，真机安装 |
| 0.3.7 | 82 | `B9E9A7E92F08DD8A9CDE61D51E6DA0320EF9E9618D141F7E49776CA6F413CA96` | 顶部空白修复，未装 |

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

状态栏 inset 被算两遍。0.3.7 去掉了 `topMargin` 和 `fitsSystemWindows`，让内容区域自然落在状态栏下方。

## 6. 当前阻塞：rootfs

真机日志：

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

当前自定义壳只调用了 `RuntimeService`（前台通知服务），没有调用原 App 的 rootfs 安装器。APK 内已有：

```text
assets/runtime/rootfs-arm64.tar.xz   (238,418,532 bytes)
```

已定位原安装流程：

```text
O1/q.j(Y1/v, M1/Q, L1/d)
```

它负责校验 SHA-256、解压 `.xz`、配置 Node/Git/Bash、切换 rootfs。

### 下一步

1. 移植 `O1/q` 安装流程，或用原启动器先完成 rootfs 安装。
2. 让 `ensureRuntime()` 轮询到 `files/runtime/rootfs/bin/bash` 后再启动 ACP。
3. 真机验证 `initialize -> session/new -> session/prompt -> agent_message_chunk`。
4. 再处理通知权限与前台服务在 Android 16 上的限制。

## 7. 测试

- `node tools/test-appjs.js`：`ALL PASS`
- `adb install` 真机：0.3.3、0.3.6 成功
- UI 截图：`docs/assets/phone-0.3.6.png`
- 0.3.7 构建签名通过，未安装

## 8. 安全

- 仓库不包含 `codexmobile.keystore`、rootfs、APK、`classes/`、`dexout/`。
- `BUILD-REPORT.md` 已去掉 keystore 密码与签名口令。
- 不要把 keystore / 密码 / 手机序列号提交进 Git。
