#!/usr/bin/env python3
"""Build a self-contained, script-free HTML edition of a Codex Mobile quickstart.

Usage: python3 tools/make-guide.py [docs/QUICKSTART-v90.md [out/guide.html]]
Only the Markdown subset used by the quickstarts is interpreted. Other text, including
raw HTML, is escaped. Images must be local raster files within the document folder.
"""
import argparse
from base64 import b64encode
from hashlib import sha256
from html import escape
from itertools import groupby
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.compile(r'QUICKSTART-v(\d+)\.md')
MIME = {'.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp'}
STYLE = """
:root{color-scheme:light dark;--bg:#f6f8f5;--card:#fff;--fg:#192923;--muted:#52645e;
 --line:#d5e1db;--accent:#00684c;--soft:#e2f3eb}
@media(prefers-color-scheme:dark){:root{--bg:#101715;--card:#192320;--fg:#e7f0ec;
 --muted:#b2c6be;--line:#344941;--accent:#85dfba;--soft:#203e34}}
*{box-sizing:border-box}body{margin:auto;max-width:52rem;padding:2rem clamp(1rem,5vw,3rem);
 background:var(--bg);color:var(--fg);font:1rem/1.75 system-ui,sans-serif;overflow-wrap:anywhere}
h1,h2,h3{line-height:1.38;text-wrap:balance;scroll-margin-top:1rem}
h1{font-size:clamp(1.65rem,5vw,2.3rem);margin:.5rem 0 1rem}h2{font-size:1.35rem;
 margin:2rem 0 1rem;padding-top:1.5rem;border-top:1px solid var(--line)}h3{font-size:1.13rem}
small,figcaption{color:var(--muted);font-size:.9rem}a,strong,li::marker{color:var(--accent);font-weight:650}
a{text-underline-offset:.25em}code{font: .92em/1.5 ui-monospace,monospace;background:var(--soft);
 padding:.12em .3em;border-radius:.3em;white-space:pre-wrap;box-decoration-break:clone}
nav,form{border-radius:1rem;overflow:hidden;background:var(--card);border:1px solid var(--line)}
nav a{display:flex;align-items:center;gap:.8rem;padding:.65rem 1rem;text-decoration:none}
nav a+a,label+label{border-top:1px solid var(--line)}nav b{flex:none;font-size:.8rem;color:var(--muted)}
nav a:after{content:'↓';margin-left:auto}a:hover,label:active,input:checked+span{color:var(--accent)}
nav a:focus-visible{outline-offset:-3px}ol,ul{padding-left:1.6rem}li{margin:.85rem 0;padding-left:.2rem}
figure{margin:1.5rem 0}figcaption{margin-top:.4rem}summary{cursor:zoom-in;list-style:none}
summary::-webkit-details-marker{display:none}summary span{display:block;overflow:auto;border-radius:.8rem}
img{display:block;width:100%}details[open] img{width:auto;min-width:100%}details[open] summary{cursor:zoom-out}
summary:after{display:block;font-size:.9rem;padding:.45rem 0;color:var(--accent);content:'点图放大'}
details[open] summary:after{content:'左右滑动查看 · 点图缩小'}form{counter-reset:done}
label{display:flex;align-items:flex-start;padding:.85rem 1rem;gap:.8rem;cursor:pointer}
input{flex:none;margin:.2rem 0 0;width:1.3rem;height:1.3rem;accent-color:var(--accent)}
input:checked{counter-increment:done}label:has(input:checked){background:var(--soft)}
footer{display:flex;align-items:center;justify-content:space-between;padding:.2rem 1rem;
 border-top:1px solid var(--line);color:var(--muted)}output:before{content:'已核对 ' counter(done) ' / '}
button{font:inherit;color:var(--accent);background:none;border:0;min-height:44px;cursor:pointer}
.back{display:inline-block;padding:.8rem 0;margin-top:1rem}
@media print{nav,.back,summary:after,button{display:none}details[open] img{width:100%}figure,label{break-inside:avoid}}
"""


def inline(text):
    def replace(match):
        if match[1] is not None:
            return '<code>' + match[1] + '</code>'
        return '<strong>' + match[2] + '</strong>'
    return re.sub(r'`([^`]+)`|\*\*(.+?)\*\*', replace, escape(text))


def illustration(folder, alt, name):
    path = Path(name)
    mime = MIME.get(path.suffix.lower())
    if not mime or path.is_absolute() or '..' in path.parts or ':' in name or '\\' in name:
        raise ValueError(f'插图必须是文档目录内的本地图片 {name}')
    path = (folder / path).resolve(strict=True)
    if folder not in path.parents or not path.is_file():
        raise ValueError(f'插图路径超出文档目录 {name}')
    data = b64encode(path.read_bytes()).decode('ascii')
    return (f'<figure><details><summary><span><img src="data:image/{mime};base64,{data}" '
            f'alt="{escape(alt)}"></span></summary></details><figcaption>{escape(alt)}</figcaption></figure>')


def block(line):
    if re.match(r'- \[[ xX]\] ', line):
        return 'check'
    if line.startswith('- '):
        return 'ul'
    if re.match(r'\d+\. ', line):
        return 'ol'
    return 'text'


def render(source):
    lines = source.read_text(encoding='utf-8-sig').splitlines()
    if not lines or not lines[0].startswith('# '):
        raise ValueError('指南第一行应为一级标题')
    title = lines[0][2:].strip()
    toc, body = [], []
    for kind, group in groupby(map(str.strip, lines[1:]), block):
        if kind == 'check':
            body.append('<form autocomplete="off">')
            for count, line in enumerate(group, 1):
                checked = ' checked' if line[3].lower() == 'x' else ''
                body.append(f'<label><input type="checkbox"{checked}><span>{inline(line[6:])}</span></label>')
            body.append(f'<footer><output>{count} 项</output><button type="reset">重置清单</button></footer></form>')
        elif kind in ('ul', 'ol'):
            body.append(f'<{kind}>')
            for line in group:
                body.append('<li>' + inline(line.split(' ', 1)[1]) + '</li>')
            body.append(f'</{kind}>')
        else:
            for line in group:
                image = re.fullmatch(r'!\[(.*?)\]\((.+)\)', line)
                if image:
                    body.append(illustration(source.parent, *image.groups()))
                elif line.startswith('## '):
                    n, heading = len(toc) + 1, inline(line[3:])
                    toc.append(f'<a href="#s{n}"><b>{n:02}</b><span>{heading}</span></a>')
                    body.append(f'<h2 id="s{n}">{heading}</h2>')
                elif line.startswith('### '):
                    body.append(f'<h3>{inline(line[4:])}</h3>')
                elif line:
                    body.append(f'<p>{inline(line)}</p>')
    style_hash = b64encode(sha256(STYLE.encode()).digest()).decode('ascii')
    nav = '<nav aria-label="目录">' + ''.join(toc) + '</nav>' if toc else ''
    return f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'sha256-{style_hash}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)}</title><style>{STYLE}</style></head>
<body id="top"><header><small>离线指南 · {escape(source.stem)}</small><h1>{inline(title)}</h1></header>
{nav}<main>{''.join(body)}</main><a class="back" href="#top">↑ 返回顶部</a></body></html>
'''


def main():
    parser = argparse.ArgumentParser(description='生成可独立打开的离线 HTML 上手指南')
    parser.add_argument('source', type=Path, nargs='?', help='默认读取 docs 下版本号最大的 QUICKSTART-v*.md')
    parser.add_argument('output', type=Path, nargs='?', help='默认输出至 out/Codex-Mobile-v版本号-guide.html')
    args = parser.parse_args()
    source = args.source
    if not source:
        versions = {int(m[1]): p for p in (ROOT / 'docs').glob('QUICKSTART-v*.md')
                    if (m := VERSION.fullmatch(p.name)) and p.is_file()}
        if not versions:
            parser.error('docs 下没有 QUICKSTART-v*.md 指南')
        source = versions[max(versions)]
    version = VERSION.fullmatch(source.name)
    name = f'Codex-Mobile-v{version[1]}-guide' if version else source.stem
    output = args.output or ROOT / 'out' / (name + '.html')
    if source.suffix.lower() != '.md' or output.suffix.lower() not in ('.html', '.htm'):
        parser.error('请指定 Markdown 输入和 HTML 输出')
    try:
        if output.exists() and output.samefile(source):
            parser.error('不能覆盖输入文件')
        html = render(source.resolve(strict=True))
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(html.encode('utf-8'))
        print(f'{source} → {output} ({output.stat().st_size:,} bytes)')
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == '__main__':
    main()
