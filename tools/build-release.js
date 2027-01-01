#!/usr/bin/env node
/**
 * One-command MossTerm Release Builder (cross-platform Node.js, MIT original).
 *
 * Compiles src/*.java with `javac --release 8 -parameters`, runs `d8 --min-api 26`,
 * repacks Full + Lite APKs via tools/repack.js, runs zipalign + apksigner (when --ks given),
 * verifies package integrity with tools/test-apk.py, generates MossTerm-<ver>-demo.html,
 * and prints SHA-256 checksums ready for GitHub Releases.
 *
 * Usage:
 *   node tools/build-release.js \
 *     --version 0.9.5 --code 109 \
 *     --base /path/to/CodexUI-0.3.7-signed.apk \
 *     --android-jar /path/to/android.jar \
 *     [--ks /path/to/codexmobile.keystore --ks-pass env:KS_PASS] \
 *     --codex-host /path/to/codex-code-mode-host \
 *     --python-runtime /path/to/python.tar.gz \
 *     [--out out] [--unsigned] [--preview]
 */
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const release = require('../version.json');

const REPO = path.resolve(__dirname, '..');

function argVal(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  const eq = process.argv.find(a => a.startsWith(flag + '='));
  return eq ? eq.slice(flag.length + 1) : fallback;
}

function hasFlag(flag) { return process.argv.includes(flag); }

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function run(cmd, args, opts = {}) {
  console.log('+', cmd, args.join(' '));
  if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(cmd)) {
    execFileSync('cmd.exe', ['/d', '/c', cmd, ...args], { stdio: 'inherit', cwd: REPO, ...opts });
  } else {
    execFileSync(cmd, args, { stdio: 'inherit', cwd: REPO, ...opts });
  }
}

function main() {
  const versionOverride = argVal('--version');
  const codeOverride = argVal('--code');
  if (Boolean(versionOverride) !== Boolean(codeOverride)) throw new Error('Pass --version and --code together');
  const version = versionOverride || release.version;
  const code = codeOverride || String(release.versionCode);
  const baseApk = argVal('--base', process.env.BASE_APK || '');
  const androidJar = argVal('--android-jar', process.env.ANDROID_JAR || '');
  const codexHost = argVal('--codex-host', process.env.CODEX_HOST_BINARY || '');
  const pythonRuntime = argVal('--python-runtime', process.env.MOSS_PYTHON_ARCHIVE || '');
  const keystore = argVal('--ks', process.env.KEYSTORE || '');
  const ksPass = argVal('--ks-pass', process.env.KS_PASS || '');
  const outDir = path.resolve(REPO, argVal('--out', 'out'));
  const unsignedOnly = hasFlag('--unsigned');
  const preview = hasFlag('--preview') || (!versionOverride && version.includes('-'));
  const javacBin = argVal('--javac', 'javac');
  const d8Bin = argVal('--d8', 'd8');
  const zipalignBin = argVal('--zipalign', 'zipalign');
  const apksignerBin = argVal('--apksigner', 'apksigner');
  const pythonBin = argVal('--python', process.platform === 'win32' ? 'python' : 'python3');

  if (!/^\d+\.\d+\.\d+(-[A-Za-z0-9._-]+)?$/.test(version)) throw new Error('Invalid --version: ' + version);
  if (!/^[1-9]\d*$/.test(code) || Number(code) > 2100000000) throw new Error('Invalid --code: ' + code);
  if (!baseApk || !fs.existsSync(baseApk)) throw new Error('Missing --base APK (or BASE_APK env)');
  if (!androidJar || !fs.existsSync(androidJar)) throw new Error('Missing --android-jar (or ANDROID_JAR env)');
  if (!codexHost || !fs.existsSync(codexHost)) throw new Error('Missing --codex-host (or CODEX_HOST_BINARY). See tools/codex-host.json.');
  if (sha256File(codexHost) !== require('./codex-host.json').binarySha256) throw new Error('Codex host SHA-256 does not match tools/codex-host.json');
  if (!pythonRuntime || sha256File(pythonRuntime) !== require('./python-runtime.json').archiveSha256) {
    throw new Error('Pass --python-runtime or MOSS_PYTHON_ARCHIVE matching tools/python-runtime.json');
  }
  if (!unsignedOnly && !keystore) throw new Error('Missing --ks keystore (or pass --unsigned for dry-run)');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mossterm-rel-'));
  const classesDir = path.join(tmp, 'classes');
  const dexDir = path.join(tmp, 'dex');
  fs.mkdirSync(classesDir, { recursive: true });
  fs.mkdirSync(dexDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const javaFiles = fs.readdirSync(path.join(REPO, 'src'))
      .filter(f => f.endsWith('.java'))
      .sort()
      .map(f => path.join('src', f));

    javaFiles.push("src/shizuku/DisplayService.java");
    const sdk = ["api","shared","aidl","provider"].map(name => path.join(REPO,"vendor/shizuku",name+".jar"));
    run(javacBin, ['--release', '8', '-parameters', '-encoding', 'UTF-8', '-classpath', [androidJar,...sdk].join(path.delimiter), '-d', classesDir, ...javaFiles]);

    const pkgDir = path.join(classesDir, 'com', 'codexmobile', 'terminalapp');
    const classFiles = fs.readdirSync(pkgDir).filter(f => f.endsWith('.class')).map(f => path.join(pkgDir, f));
    run(d8Bin, ['--lib', androidJar, '--min-api', '26', '--output', dexDir, ...classFiles,...sdk]);
    const dexPath = path.join(dexDir, 'classes.dex');

    const artifacts = [];
    for (const variant of [{ name: 'full', lite: false, suffix: '' }, { name: 'lite', lite: true, suffix: '-lite' }]) {
      const rawApk = path.join(tmp, `unsigned${variant.suffix}.apk`);
      const alignedApk = path.join(tmp, `aligned${variant.suffix}.apk`);
      const finalApk = path.join(outDir, `MossTerm-${version}${preview ? '-preview' : ''}${variant.suffix}${unsignedOnly ? '-unsigned' : ''}.apk`);

      const repackArgs = ['tools/repack.js', baseApk, rawApk, 'src/www', dexPath, version, code];
      repackArgs.push('--codex-host=' + path.resolve(codexHost));
      repackArgs.push('--python-runtime=' + path.resolve(pythonRuntime));
      if (preview) repackArgs.push('--preview');
      if (variant.lite) repackArgs.push('--lite');
      run(process.execPath, repackArgs);
      run(zipalignBin, ['-p', '-f', '4', rawApk, alignedApk]);

      if (unsignedOnly) {
        fs.copyFileSync(alignedApk, finalApk);
      } else {
        const signArgs = ['sign', '--ks', keystore, '--out', finalApk];
        if (ksPass) signArgs.push('--ks-pass', ksPass);
        signArgs.push(alignedApk);
        run(apksignerBin, signArgs);
        run(apksignerBin, ['verify', '--verbose', finalApk]);
      }
      run(zipalignBin, ['-c', '-p', '4', finalApk]);
      const testApkArgs = ['tools/test-apk.py', finalApk, baseApk, dexPath, '--codex-host'];
      if (variant.lite) testApkArgs.push('--lite');
      run(pythonBin, testApkArgs);
      artifacts.push(finalApk);
    }

    const demoPath = path.join(outDir, `MossTerm-${version}-demo.html`);
    run(process.execPath, ['tools/make-demo.js', demoPath, version, code]);
    artifacts.push(demoPath);

    console.log('\n=== Release Artifacts & SHA-256 ===');
    for (const f of artifacts) {
      const size = fs.statSync(f).size;
      console.log(`${path.basename(f)}  (${size.toLocaleString()} bytes)  SHA-256: ${sha256File(f)}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
