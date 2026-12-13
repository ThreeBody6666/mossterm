# Codex Mobile

Android 端 Codex 研究原型：原生 WebView 壳 + Codex App Server / ACP 桥，移动端界面使用“纸面 + 墨色 + 柿红”的 Terminal Manuscript 风格。

> 这是研究/实验项目，不是官方 Codex 客户端，也不隶属于 OpenAI、DeepSeek 或 Antigravity。

## 当前状态

| 项 | 状态 |
|---|---|
| UI 渲染 | ✅ 已在真机 `24090RA29C`（Android 16 / arm64）验证 |
| 0.3.7 顶部空白修复 | ✅ 已构建 |
| 0.3.7 真机安装 | ⬜ 未安装 |
| Codex App Server 模型对话 | ✅ 桌面 provider 已验证 |
| Android ACP 真正就绪 | ❌ 阻塞：rootfs 未安装 |
| 签名 / APK | ✅ v2 + v3 自签 |

当前真机日志：

```text
Codex 引擎已停止
Ubuntu 运行时尚未安装或 native 二进制未解压
```

根因不是 UI，而是自定义壳只启动了 `RuntimeService`（前台通知服务），没有走原 App 的 rootfs 安装器；`files/runtime/rootfs/bin/bash` 不存在。详见 [docs/APP-PROGRESS-2026-12-13.md](docs/APP-PROGRESS-2026-12-13.md)。

![UI concept](docs/assets/ui-concept.png)

## 目录

```text
src/
  CodexShellXX.java     原生 Activity / WebView / 反射 ACP 桥 / 终端桥
  agy                   兼容层：把 agy ACP 调用转发到 codex-acp
  www/                  当前定稿 UI（app.css / index.html / app.js / acp-bridge.mjs）
  www-concept/          设计概念稿
  www-codex/            Codex 生成的第一版 UI（历史）
tools/
  repack.js             APK 重打包（替换 assets/www 与 classes2.dex）
  test-appjs.js         app.js 逻辑回归
  codex-ui-writer.mjs   通过 dsh-codex-app-provider 驱动 Codex 写 UI
  capture-acp.js        ACP 抓包/验证辅助
docs/
  APP-PROGRESS-2026-12-13.md
  assets/
BUILD-REPORT.md         原始构建报告（已脱敏）
```

## 构建说明

仓库不包含 242 MB 的 APK、`rootfs-arm64.tar.xz`、`classes/`、`dexout/` 和 keystore。构建需要本地准备一个基础 APK（历史上使用 `out/CodexUI-0.3.1-unsigned.apk`）。

```powershell
# 1. Java -> dex
javac --release 8 -cp <android.jar> -d classes src\CodexShellXX.java
d8 --lib <android.jar> --min-api 26 --output dexout classes\com\codexmobile\terminalapp\*.class

# 2. 替换 assets/www 与 classes2.dex
node tools\repack.js <base-unsigned.apk> out\CodexUI-x.y.z-unsigned.apk src\www dexout\classes.dex x.y.z <versionCode>

# 3. zipalign + 自签（用自己的 keystore；不要把 keystore / 密码提交到仓库）
zipalign -p -f 4 out\CodexUI-x.y.z-unsigned.apk out\CodexUI-x.y.z-aligned.apk
apksigner sign --ks <your.keystore> --out out\CodexUI-x.y.z-signed.apk out\CodexUI-x.y.z-aligned.apk
apksigner verify -v out\CodexUI-x.y.z-signed.apk
```

## 已知限制

- 原始 Antigravity Mobile 的 rootfs 安装流程尚未移植，ACP 仍然不可用。
- `app.js` 的 WebView bridge 依赖原生 `Codex` JavaScript interface；直接浏览器打开只能看 UI。
- 真机安装若覆盖旧版包名而签名不同，会报 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`；需要先卸载旧包。
- 仓库中的 `BUILD-REPORT.md` 已去除 keystore 密码与签名口令，仍保留历史构建命令与哈希。

## 相关项目

DSH provider：`dsh-codex-app-provider`（Codex App Server 持久模型 provider，兼容 DSH 0.3.0-rc.1）。
