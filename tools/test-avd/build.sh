#!/bin/bash
# Usage: ANDROID_JAR=/path/to/android.jar bash tools/test-avd/build.sh signed-preview.apk new-ui-check.apk
# Uses an ephemeral QA certificate. Never give this package the release identity or certificate.
set -euo pipefail
umask 077
: "${ANDROID_JAR:?Set ANDROID_JAR}" "${1:?signed preview APK}" "${2:?new QA APK path}"
[ ! -e "$2" ] || { echo 'Output already exists' >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
b=$(mktemp -d)
trap 'rm -rf -- "$b"' EXIT
mkdir "$b/classes" "$b/qa" "$b/dex"
apksigner verify "$1"
aapt2 link -I "$ANDROID_JAR" --manifest "$here/AndroidManifest.xml" -o "$b/manifest.apk"
javac --release 8 -parameters -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$b/classes" "$here"/../../src/*.java
javac --release 8 -parameters -encoding UTF-8 -classpath "$ANDROID_JAR:$b/classes" -d "$b/qa" "$here/OfflineUiActivity.java"
d8 --lib "$ANDROID_JAR" --classpath "$b/classes" --min-api 26 --output "$b/dex" "$b"/qa/com/codexmobile/terminalapp/*.class
python3 "$here/assemble.py" "$1" "$b/manifest.apk" "$b/dex/classes.dex" "$b/qa.apk"
zipalign -p -f 4 "$b/qa.apk" "$b/aligned.apk"
head -c 24 /dev/urandom | base64 > "$b/password"
keytool -genkeypair -noprompt -keystore "$b/test.p12" -storetype PKCS12 -storepass:file "$b/password" -alias ui-check -keyalg RSA -keysize 2048 -validity 30 -dname 'CN=Offline UI Test Only'
apksigner sign --ks "$b/test.p12" --ks-pass "file:$b/password" --out "$2" "$b/aligned.apk"
apksigner verify --verbose "$2"
zipalign -c -p 4 "$2"
aapt2 dump badging "$2" > "$b/badging"
grep -F "package: name='com.codexmobile.terminalapp.uicheck95'" "$b/badging"
if grep -q '^uses-permission' "$b/badging";then echo 'Unexpected app permission' >&2;exit 1;fi
sha256sum "$2"
