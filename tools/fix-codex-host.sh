#!/usr/bin/env bash
# MossTerm helper: diagnose & fix missing `codex-code-mode-host` for Codex CLI (MIT).
# Usage:
#   bash tools/fix-codex-host.sh            # Inspect and symlink existing binary if found
#   bash tools/fix-codex-host.sh --download # Also download matching GitHub Release if missing
set -euo pipefail

DO_DOWNLOAD=0
for arg in "$@"; do
  if [ "$arg" = "--download" ]; then DO_DOWNLOAD=1; fi
done

CODEX_BIN="$(command -v codex 2>/dev/null || true)"
if [ -z "$CODEX_BIN" ]; then
  echo "[ERROR] 未在 PATH 中找到 codex，请确认已安装 @openai/codex。"
  exit 1
fi

CODEX_DIR="$(dirname "$CODEX_BIN")"
CODEX_REAL="$(readlink -f "$CODEX_BIN" 2>/dev/null || echo "$CODEX_BIN")"
CODEX_REAL_DIR="$(dirname "$CODEX_REAL")"
CODEX_VER="$(codex --version 2>/dev/null || true)"
SEMVER="$(printf '%s' "$CODEX_VER" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true)"

echo "[INFO] codex path : $CODEX_BIN"
echo "[INFO] real path  : $CODEX_REAL"
echo "[INFO] version    : ${CODEX_VER:-unknown}"

# Warn if config.toml explicitly disables code_mode_host (causes fail-closed errors in Codex 0.147+)
CONFIG_TOML="${HOME:-/root}/.codex/config.toml"
if [ -f "$CONFIG_TOML" ] && grep -Eq '^[[:space:]]*code_mode_host[[:space:]]*=[[:space:]]*false' "$CONFIG_TOML"; then
  echo "[WARN] 检测到 $CONFIG_TOML 中设置了 code_mode_host = false！"
  echo "       新版 Codex 会因此直接拒绝全部工具执行，请删除该行后重试。"
fi

# 1. Search disk for an already-installed codex-code-mode-host binary
HOST_BIN="$(find /root /opt /usr/local /usr/lib "${HOME:-/root}" -maxdepth 8 -name 'codex-code-mode-host' -type f 2>/dev/null | head -n 1 || true)"

if [ -n "$HOST_BIN" ]; then
  echo "[FOUND] 磁盘已有伴生程序: $HOST_BIN"
  chmod +x "$HOST_BIN" || true
  if [ "$HOST_BIN" != "$CODEX_DIR/codex-code-mode-host" ]; then
    ln -sf "$HOST_BIN" "$CODEX_DIR/codex-code-mode-host"
    echo "[OK] 已软链到: $CODEX_DIR/codex-code-mode-host"
  fi
  if [ "$CODEX_REAL_DIR" != "$CODEX_DIR" ] && [ "$HOST_BIN" != "$CODEX_REAL_DIR/codex-code-mode-host" ]; then
    ln -sf "$HOST_BIN" "$CODEX_REAL_DIR/codex-code-mode-host" 2>/dev/null || true
    echo "[OK] 已同步软链到: $CODEX_REAL_DIR/codex-code-mode-host"
  fi
  ls -la "$CODEX_DIR/codex-code-mode-host"
  echo "[DONE] 请重启 MossTerm 中的 Codex 引擎后再测试工具调用。"
  exit 0
fi

echo "[WARN] 未在本地磁盘找到 codex-code-mode-host。"
if [ "$DO_DOWNLOAD" -ne 1 ]; then
  echo "       可先执行: npm install -g --force @openai/codex@latest"
  echo "       或运行本脚本加 --download 参数直接从官方 Release 下载匹配版本:"
  echo "       bash tools/fix-codex-host.sh --download"
  exit 2
fi

if [ -z "$SEMVER" ]; then
  echo "[ERROR] 无法解析 codex 版本号，请手动指定版本或重装 @openai/codex。"
  exit 1
fi

ARCH="$(uname -m)"
case "$ARCH" in
  aarch64|arm64) TARGET="aarch64-unknown-linux-musl" ;;
  x86_64|amd64)  TARGET="x86_64-unknown-linux-musl" ;;
  *) echo "[ERROR] 暂不支持的架构: $ARCH"; exit 1 ;;
esac

URL="https://github.com/openai/codex/releases/download/rust-v${SEMVER}/codex-code-mode-host-${TARGET}.tar.gz"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "[INFO] 正在下载: $URL"
curl -fL "$URL" -o "$TMP_DIR/host.tar.gz"
tar -xzf "$TMP_DIR/host.tar.gz" -C "$TMP_DIR"
EXTRACTED="$(find "$TMP_DIR" -maxdepth 3 -name 'codex-code-mode-host*' -type f | head -n 1 || true)"
if [ -z "$EXTRACTED" ]; then
  echo "[ERROR] 压缩包中未找到 codex-code-mode-host 可执行文件。"
  exit 1
fi

install -m 0755 "$EXTRACTED" "$CODEX_DIR/codex-code-mode-host"
echo "[OK] 已安装到: $CODEX_DIR/codex-code-mode-host"
ls -la "$CODEX_DIR/codex-code-mode-host"
echo "[DONE] 请在 MossTerm「设置 → 本机引擎」重启空闲引擎后重试。"
