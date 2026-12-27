"""Bundle a QA-only activity, the exact preview UI dex and local WebView fixtures."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import sys

preview, manifest, dex, output = map(Path, sys.argv[1:])
here=Path(__file__).resolve().parent
engines=(here.parent/'test-engines.js').read_text(encoding='utf-8')
install=engines[engines.index('function install()'):engines.index('async function main()')]
fixture='('+install.strip()+')();\n'+(here/'fixture.js').read_text(encoding='utf-8')
marker='<script src="conversation.js"></script>'
with ZipFile(preview) as source, ZipFile(manifest) as shell, ZipFile(output,'x') as dest:
    dest.writestr('AndroidManifest.xml',shell.read('AndroidManifest.xml'))
    dest.write(dex,'classes.dex',compress_type=ZIP_DEFLATED)
    dest.writestr('classes2.dex',source.read('classes2.dex'))
    dest.writestr('assets/www/fixture.js',fixture,compress_type=ZIP_DEFLATED)
    for name in sorted(source.namelist()):
        if not name.startswith('assets/www/') or name.endswith('.mjs'): continue
        data=source.read(name)
        if name=='assets/www/index.html':
            html=data.decode('utf-8')
            if html.count(marker)!=1: raise ValueError('Unexpected preview entry point')
            data=html.replace(marker,'<script src="fixture.js"></script>\n'+marker).encode()
        dest.writestr(name,data)
