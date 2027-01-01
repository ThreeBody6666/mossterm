#!/usr/bin/env bash
# 仅作桌面 JVM 测试，不接触手机、APK 内的运行时或登录配置。
set -eu
cd "$(dirname "$0")/.."
: "${ANDROID_JAR:?请指定 SDK platform 的 android.jar}"
classes=$(mktemp -d)
trap 'rm -rf "$classes"' EXIT
cp="$ANDROID_JAR"
json=(tools/test-native/org/json/*.java)
if [[ -n "${ANDROID_JSON_JAR:-}" ]]; then
  cp="$ANDROID_JSON_JAR:$ANDROID_JAR"
  json=()
fi
cp="$cp:vendor/shizuku/*"
javac --release 8 -encoding UTF-8 -classpath "$cp" -d "$classes" \
  src/ImageTask.java src/DisplayLink.java src/shizuku/DisplayService.java src/CodexShellXX.java src/HiveCoordinator.java src/PrivilegeBroker.java src/VirtualScreenController.java src/MossVirtualScreenCore.java src/MobileChannel.java src/DirectChat.java src/ProjectTransfer.java src/ChatProtocol.java src/TurnAlerts.java src/AntigravityLogin.java src/CodexLogin.java src/QuotaQuery.java src/McpConfigStore.java src/SshHostStore.java \
  tools/test-native/Log.java tools/test-native/RuntimeTest.java tools/test-native/TurnAlertsTest.java tools/test-native/AntigravityLoginTest.java tools/test-native/CodexLoginTest.java tools/test-native/QuotaQueryTest.java tools/test-native/ThemeTest.java tools/test-native/android/util/Base64.java "${json[@]}"
java -cp "$classes:$cp" com.codexmobile.terminalapp.RuntimeTest
java -cp "$classes:$cp" com.codexmobile.terminalapp.TurnAlertsTest
java -cp "$classes:$cp" com.codexmobile.terminalapp.ThemeTest
java -cp "$classes:$cp" com.codexmobile.terminalapp.AntigravityLoginTest
java -cp "$classes:$cp" com.codexmobile.terminalapp.CodexLoginTest
java -cp "$classes:$cp" com.codexmobile.terminalapp.QuotaQueryTest
if [[ -n "${ANDROID_JSON_JAR:-}" ]]; then
  # android.jar 中的 org.json 不实现解析，流式协议必须用真实解析器跑。
  javac --release 8 -encoding UTF-8 -classpath "$classes:$cp" -d "$classes" tools/test-native/ProtocolTest.java tools/test-native/HiveCoordinatorTest.java tools/test-native/VirtualScreenTest.java tools/test-native/McpConfigStoreTest.java tools/test-native/SshHostStoreTest.java
  java -cp "$classes:$cp" com.codexmobile.terminalapp.ProtocolTest
  java -cp "$classes:$cp" com.codexmobile.terminalapp.HiveCoordinatorTest
  java -cp "$classes:$cp" com.codexmobile.terminalapp.VirtualScreenTest
  java -cp "$classes:$cp" com.codexmobile.terminalapp.McpConfigStoreTest
  java -cp "$classes:$cp" com.codexmobile.terminalapp.SshHostStoreTest
else
  echo 'SKIP ProtocolTest (set ANDROID_JSON_JAR to an executable Android org.json jar)'
fi
