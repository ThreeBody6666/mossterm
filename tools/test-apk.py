#!/usr/bin/env python3
"""Check the built Android assets against the checkout, compiled shell and base APK.

Use apksigner and zipalign separately for platform checks. No Android device needed.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile


def digest(stream):
    h = sha256()
    for data in iter(lambda: stream.read(1024 * 1024), b''):
        h.update(data)
    return h.hexdigest()


def check(value, label):
    if not value:
        raise SystemExit('FAIL  ' + label)
    print('PASS ', label)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('apk', type=Path)
    parser.add_argument('base', type=Path)
    parser.add_argument('shell', type=Path, help='D8 output classes.dex')
    parser.add_argument('--web-out', type=Path, help='new directory for UI tests')
    parser.add_argument('--lite', action='store_true', help='lite APK omits assets/runtime/rootfs-arm64.tar.xz')
    parser.add_argument('--codex-host', action='store_true', help='require the pinned Codex tool host asset')
    args = parser.parse_args()
    www = Path(__file__).resolve().parents[1] / 'src' / 'www'
    expected = {f.name for f in www.iterdir() if f.is_file() and not f.name.startswith('.')}
    with ZipFile(args.apk) as pkg, ZipFile(args.base) as base:
        names = pkg.namelist()
        check(len(names) == len(set(names)), 'APK 条目无重名')
        assets = {n[len('assets/www/'):] for n in names if n.startswith('assets/www/') and not n.endswith('/')}
        check(assets == expected and all('codex-mobile-demo' not in n.lower() for n in names),
              f'网页资源清单与源码一致，共 {len(expected)} 项，未混入离线演示')
        for asset in sorted(expected):
            check(pkg.read('assets/www/' + asset) == (www / asset).read_bytes(), asset)
        check(pkg.read('classes2.dex') == args.shell.read_bytes(), '原生壳与 D8 产物一致')
        check(pkg.read('classes.dex') == base.read('classes.dex'), '原运行时 DEX 与底包一致')
        launcher = www.parent / 'launcher'
        icons = json.loads((launcher / 'resources.json').read_text(encoding='utf-8'))
        table = pkg.read('resources.arsc')
        check(table == base.read('resources.arsc'), '资源表与底包一致')
        if sha256(table).hexdigest() == icons['resourcesSha256']:
            check(all(pkg.read(name) == (launcher / icon).read_bytes() for icon, name in icons['pngs'].items()),
                  '自适应、方形及圆形启动图标与源码一致')
        meta = 'assets/runtime/manifest.json'
        check(pkg.read(meta) == base.read(meta), '运行时清单与底包一致')
        if args.codex_host:
            host = json.loads(Path(__file__).with_name('codex-host.json').read_text(encoding='utf-8'))
            asset = 'assets/runtime/codex-code-mode-host'
            check(pkg.read(asset + '.version').decode('ascii') == host['version'], '工具宿主与内置 Codex 版本匹配')
            with pkg.open(asset) as binary:
                check(digest(binary) == host['binarySha256'], '工具宿主 SHA-256 与锁定值一致')
            python = json.loads(Path(__file__).with_name('python-runtime.json').read_text(encoding='utf-8'))
            with pkg.open('assets/runtime/python.tar.gz') as archive:
                check(digest(archive) == python['archiveSha256'], 'Python ARM64 离线包与锁定值一致')
            check(pkg.read('assets/runtime/tools.sh') == (www.parent / 'runtime-tools.sh').read_bytes(),
                  '工具检测与安装脚本与源码一致')
            check(pkg.read('assets/runtime/tools.lock').decode('ascii').splitlines() ==
                  [host['version'], host['binarySha256'], python['version'], python['archiveSha256']],
                  '运行时校验清单与构建参数一致')
        info = json.loads(pkg.read(meta))
        rootfs_name = 'assets/runtime/' + info['rootfs']
        if args.lite:
            check(rootfs_name not in names, 'lite 包已省略 ' + rootfs_name)
        else:
            rootfs = pkg.getinfo(rootfs_name)
            check(rootfs.compress_type == ZIP_STORED and rootfs.file_size == info['rootfsBytes'],
                  f'rootfs 未压缩存储，{rootfs.file_size} 字节')
            with pkg.open(rootfs) as f:
                check(digest(f) == info['rootfsSha256'], 'rootfs SHA-256 与清单一致')
        if args.web_out:
            args.web_out.mkdir(parents=True, exist_ok=False)
            for asset in sorted(expected):
                (args.web_out / asset).write_bytes(pkg.read('assets/www/' + asset))
    with args.apk.open('rb') as f:
        print('SHA-256', digest(f), args.apk)


if __name__ == '__main__':
    main()
