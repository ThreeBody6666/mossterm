#!/usr/bin/env bash
# Exercise the real Activity method against a simulated framework and offline UI.
# These framework stand-ins must never appear in an Android build.
set -euo pipefail
: "${ANDROID_JAR:?Set ANDROID_JAR}" "${1:?Pass a trusted offline UI test APK}"
here=$(cd "$(dirname "$0")" && pwd)
project=$(cd "$here/../.." && pwd)
stage=$(mktemp -d)
trap 'rm -r -- "$stage"' EXIT
mkdir "$stage/classes" "$stage/framework" "$stage/www"
# Compile production code first, strictly against the Android API.
javac --release 8 -parameters -encoding UTF-8 -classpath "$ANDROID_JAR" \
  -d "$stage/classes" "$project"/src/*.java
javac --release 8 -encoding UTF-8 -classpath "$stage/classes:$ANDROID_JAR" \
  -d "$stage/framework" "$here"/back/*.java "$here/../test-native/Log.java"
cp="$stage/framework:$stage/classes:$ANDROID_JAR"
java -cp "$cp" com.codexmobile.terminalapp.BackHarness
java -cp "$cp" com.codexmobile.terminalapp.WindowHarness
# Copy only the known local web files. Check that the fixture matches this tree.
python3 - "$1" "$project" "$stage/www" <<'PY'
from pathlib import Path
import sys
from zipfile import ZipFile
apk, root, dest = map(Path,sys.argv[1:])
marker = b'<script src="fixture.js"></script>\n'
engine = (root/'tools/test-engines.js').read_text(encoding='utf-8')
install = engine[engine.index('function install()'):engine.index('async function main()')].strip()
fixture = '('+install+')();\n'+(root/'tools/test-avd/fixture.js').read_text(encoding='utf-8')
with ZipFile(apk) as package:
    if package.read('assets/www/fixture.js') != fixture.encode():
        raise ValueError('Offline fixture differs from source')
    (dest/'fixture.js').write_bytes(fixture.encode())
    for asset in (root/'src/www').iterdir():
        if asset.suffix not in ('.html','.js','.css','.svg'): continue
        data = package.read('assets/www/'+asset.name)
        if data.replace(marker,b'',1) != asset.read_bytes():
            raise ValueError('UI differs from source: '+asset.name)
        (dest/asset.name).write_bytes(data)
PY
node "$here/test-back.js" "$cp" "$stage/www/index.html"
