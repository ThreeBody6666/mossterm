/* Runs inside the app's existing Ubuntu runtime. Only the requested page/file is returned.
 * Keep this function self-contained: the native bridge receives its source, with data passed separately. */
function visibleWorkspaceName(name) {
  // Mirror ProjectTransfer.visible so browsing, search, Git, and system export agree.
  return typeof name === 'string' && !!name.trim() && !name.startsWith('.') && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/:\\]/.test(name)
    && !/^(?:id_(?:rsa|dsa|ed25519|ecdsa)(?:\.pub)?|credentials(?:\.json)?|auth\.json|(?:local|key)\.properties|google-services\.json)$|\.(?:p12|pfx|pem|jks|keystore|key)$/i.test(name)
    && (name.length<=80 || new TextEncoder().encode(name).length<=240);
}
function inspectWorkspace(relative, offset, filter, root, visible = visibleWorkspaceName) {
  const fs = require('node:fs');
  const path = require('node:path');
  const base = fs.realpathSync(root);
  const parts = relative ? relative.split('/') : [];
  if (!parts.every(visible)) throw Error('不能预览此路径');
  const target = path.join(base, ...parts);
  if (fs.realpathSync(target) !== target) throw Error('不支持符号链接');
  const stat = fs.lstatSync(target);
  if (stat.isDirectory()) {
    const entries = fs.readdirSync(target, { withFileTypes:true })
      .filter(d => (d.isFile() || d.isDirectory()) && visible(d.name) && d.name.toLowerCase().includes(filter.toLowerCase()))
      .map(d => ({ name:d.name, dir:d.isDirectory() }))
      .sort((a,b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'zh-CN', {numeric:true}));
    return { entries:entries.slice(offset,offset + 100), total:entries.length };
  }
  if (!stat.isFile()) throw Error('只支持普通文件');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const bytes = Buffer.alloc(48 * 1024);
    const n = fs.readSync(fd, bytes, 0, bytes.length, 0);
    const chunk = bytes.subarray(0,n);
    const truncated = stat.size > n;
    if (chunk.includes(0)) return { binary:true, size:stat.size };
    try {
      const body = new TextDecoder('utf-8',{fatal:true}).decode(chunk,{stream:truncated});
      const revision = truncated || stat.nlink!==1 ? '' : require('node:crypto').createHash('sha256').update(chunk).digest('hex');
      return {body,truncated,size:stat.size,revision,bom:chunk[0]===239 && chunk[1]===187 && chunk[2]===191};
    } catch (_) { return { binary:true, size:stat.size }; }
  } finally { fs.closeSync(fd); }
}

function workspaceCommand(path, offset, filter) {
  // User-selected paths never form shell syntax. Both the source and arguments use base64.
  const code = `try {
    const args = JSON.parse(Buffer.from(process.argv[1], 'base64').toString('utf8'));
    console.log(JSON.stringify((${inspectWorkspace.toString()})(...args, process.cwd(), ${visibleWorkspaceName.toString()})));
  } catch (e) {
    console.log(JSON.stringify({ error:e.code === 'ENOENT' ? '路径已不存在' : '无法读取该路径' }));
  }`;
  const data = b64utf8(JSON.stringify([path, offset, filter]));
  return `exec /opt/node/bin/node -e "$(printf '%s' '${b64utf8(code)}' | base64 -d)" -- '${data}'`;
}

function createBrowser() {
  let task = null, timer = null, searchTimer = null;
  let path = '', isDir = true, items = [], next = 0, line = 0, backTo = null;
  // A caller can own the initial location (including the empty root path). Descending
  // or refreshing the listing must not consume its return action.
  const atOrigin=()=>backTo?.path===path;
  function clearListing(exiting = false) {
    clearTimeout(searchTimer); clearTimeout(timer);
    const current = task;
    task = null;
    if (current) { try { Codex.kill(current.job); } catch (_) {} }
    items = [];
    $('#fileTools').onclick = null;
    const clear = () => {
      $('#fileText').textContent = '';
      $('#fileList').innerHTML = '';
      $('#fileTools').hidden = true; $('#fileTools').innerHTML = '';
    };
    if (exiting) return clear;
    clear();
  }
  function close() { backTo=null; return clearListing(true); }
  const abs = () => appInfo.root + (path ? '/' + path : '');
  function empty(msg, retry) {
    $('#fileProject').hidden = true;
    $('.file-actions').classList.remove('choosing');
    $('#fileList').innerHTML = `<div class="dempty">${esc(msg)}${retry ? '<br><button class="action" data-reload>重试</button>' : ''}</div>`;
    $('#fileList').hidden = false;
    $('#fileHint').textContent = '';
    $('#fileAttach').disabled = true;
  }
  function render(result, append) {
    isDir=Array.isArray(result.entries);
    $('#fileFilter').hidden=!isDir;
    const bar=$('#fileTools');
    const action=(id,symbol,label)=>`<button data-file="${id}">${icon(symbol)}${label}</button>`;
    const picture = !isDir && /\.(png|jpe?g|gif|webp)$/i.test(path) && typeof Codex.previewImage==='function';
    bar.innerHTML = isDir ? action('create','new','新建文件')+action('folder','folder','新建目录')+action('search','search','搜索') :
      picture ? action('preview','img','预览图片') + action('image','add','随消息发图') :
      (result.revision ? action('edit','new','编辑') : '') + (!result.binary && !result.truncated ? action('save','download','导出')+action('copy','copy','复制') : '');
    if (isDir && path && Transfers.can('scanProject')) bar.innerHTML+=action('zip','download','打包 ZIP');
    if (isDir && !path && Transfers.can('importZip')) bar.innerHTML+=action('importZip','download','导入 ZIP');
    if (!isDir && (picture || result.binary || result.truncated) && Transfers.can('exportOriginal')) bar.innerHTML+=action('save','download','导出原文件');
    bar.hidden = !bar.innerHTML;
    bar.onclick = e=>{
      if (task) return;
      const key=e.target.closest('button')?.dataset.file;
      if (key==='preview') { const target=abs(); Workbench.previewImage(target,()=>view(target)); }
      else if (key==='image') { if (Workbench.attach(abs(),true)) closePanel(); }
      else if (key==='create') Project.editor(abs());
      else if (key==='edit') Project.editor(abs(),result);
      else if (key==='folder') Project.newFolder(abs(),false);
      else if (key==='search') Project.search('',abs());
      else if (key==='zip') Transfers.pack(abs());
      else if (key==='importZip') Transfers.unpack(()=>view(appInfo.root,true));
      else if (key==='save') {
        if (Transfers.can('exportOriginal')) Transfers.save(abs());
        else Workbench.exportFile(path.split('/').pop(),result.body || '','text/plain');
      }
      else if (key==='copy') copyText(result.body || '');
    };
    $('#fileAttach').disabled = !path;
    const choose = Array.isArray(result.entries) && abs() !== state.cwd && typeof Codex.acpProject === 'function';
    $('#fileProject').hidden = !choose;
    $('.file-actions').classList.toggle('choosing',choose);
    $('#fileAttach').hidden = !path;
    if (Array.isArray(result.entries)) {
      if (!append) items = [];
      const start = items.length;
      items.push(...result.entries);
      const row = (entry,index) => `<button class="row file-entry" data-index="${index + start}">
        <span class="${entry.dir ? 'dir' : 'file-icon'}">${icon(entry.dir ? 'folder':'file')}</span>
        <span class="filename" dir="auto">${esc(entry.name)}</span>${icon('right')}</button>`;
      const box = $('#fileList');
      if (append) box.querySelector('[data-more]')?.remove();
      else box.innerHTML = '';
      box.insertAdjacentHTML('beforeend', result.entries.map(row).join(''));
      next = items.length;
      if (next < result.total) box.insertAdjacentHTML('beforeend','<button class="row" data-more>显示更多</button>');
      if (!result.total) {
        const onboarding = !path && state.cwd === appInfo.root;
        const emptyText = onboarding ? '工作区里还没有项目<br>'+(Transfers.can('importZip')?'<button class="action" data-zip>从 ZIP 导入项目</button><br>':'')+'也可以在终端里用 git clone 获取代码。<br><button class="action" data-terminal>打开终端</button>' : '此目录中没有可显示的文件';
        box.innerHTML = `<div class="dempty">${$('#fileSearch').value ? '没有匹配的文件' : emptyText}</div>`;
      }
      $('#fileHint').textContent = result.total + ' 项 · ' + (choose ? '新对话和终端将在此目录启动' : '当前工作区');
      return;
    }
    $('#fileText').textContent = picture ? '点「预览图片」查看缩略图。\n发送原图合计最多 4 MiB。' : result.binary ? '仅支持预览 UTF-8 文本文件' : result.body || '（空文件）';
    $('#fileText').hidden = false;
    $('#fileText').scrollTop = 0;
    $('#fileText').scrollLeft = 0;
    $('#fileList').hidden = true;
    if (line && result.body) {
      const target=$('#fileText'), lines=result.body.split('\n');
      if (line<=lines.length) {
        const before=lines.slice(0,line-1).join('\n');
        const after=lines.slice(line).join('\n');
        target.innerHTML=esc(before)+(line>1?'\n':'')+'<mark>'+esc(lines[line-1])+'</mark>'+(line<lines.length?'\n':'')+esc(after);
        $('mark',target)?.scrollIntoView({block:'center'});
      } else toast('匹配行超出 48 KiB 预览范围');
    }
    $('#fileHint').textContent = (result.truncated ? '仅预览前 48 KB · ' : '') + '引用仅添加路径';
  }
  function load(relative, dir, keepSearch = false, append = false, targetLine = 0) {
    clearTimeout(searchTimer);
    if (task) clearListing();
    path = relative; isDir = dir; line = targetLine;
    $('#fileTools').hidden = true;
    if (!keepSearch) $('#fileSearch').value = '';
    $('#fileFilter').hidden = !dir;
    const button=$('#fileUp');
    button.hidden=button.disabled=!path && !atOrigin();
    button.setAttribute('aria-label',atOrigin()?'返回上一页':'上一级');
    $('#fileName').textContent = path.split('/').pop() || '工作区';
    $('#filePath').textContent = abs();
    $('#fileText').hidden = true;
    $('#fileText').textContent = '';
    $('#fileAttach').disabled = true;
    $('#fileProject').hidden = true;
    if (!append) empty('正在读取…');
    if (!hasBridge) return empty('浏览器预览无法访问应用工作区');
    try {
      const job = Codex.exec(workspaceCommand(path, append ? next : 0, $('#fileSearch').value.trim()));
      if (!job) throw Error('no process');
      task = { job, append, result:null };
      timer = setTimeout(() => { clearListing(); empty('读取超时，请检查运行时', true); }, 15000);
    } catch (_) { empty('未能打开工作区，请等待 Ubuntu 就绪', true); }
  }
  function accept(id, kind, text) {
    if (!task || id !== task.job) return false;
    if (kind === 'out') {
      try { task.result = JSON.parse(text); } catch (_) {}
    }
    if (kind === 'exit' || kind === 'error') {
      clearTimeout(timer);
      const { result, append } = task;
      task = null;
      if (kind === 'error' || String(text) !== '0' || !result) empty('无法读取工作区，请检查 Ubuntu 和 Node 是否就绪', true);
      else if (result.error) empty(result.error, true);
      else render(result, append);
    }
    return true;
  }
  function up() {
    if (atOrigin()) {
      const {previous}=backTo;backTo=null;previous();return true;
    }
    if (!path) return false;
    load(path.split('/').slice(0,-1).join('/'),true);
    return true;
  }
  $('#fileUp').onclick = up;
  $('#fileClose').onclick = closePanel;
  $('#fileSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => load(path, true, true), 260);
  });
  $('#fileList').onclick = ev => {
    const b = ev.target.closest('button');
    if (!b || task) return;
    if (b.hasAttribute('data-more')) return load(path, true, true, true);
    if (b.hasAttribute('data-terminal')) return openTerminal();
    if (b.hasAttribute('data-zip')) return Transfers.unpack(()=>view(appInfo.root,true));
    if (b.hasAttribute('data-reload')) return load(path, isDir, true);
    const entry = items[Number(b.dataset.index)];
    if (entry) load((path ? path + '/' : '') + entry.name, entry.dir);
  };
  $('#fileAttach').onclick = () => {
    if (task || !path) return;
    if (attach(abs())) { closePanel(); $('#inp').focus(); }
  };
  $('#fileProject').onclick = () => {
    if (task || !isDir || $('#fileProject').hidden || !canSwitch()) return;
    newSession(abs());
  };
  function view(absolute,dir=false,targetLine=0,previous=null) {
    if (absolute!==appInfo.root && !absolute.startsWith(appInfo.root+'/')) return toast('路径超出工作区');
    const relative=absolute.slice(appInfo.root.length+1);
    backTo=typeof previous==='function'?{path:relative,previous}:null;
    showPanel('files'); load(relative,dir,false,false,targetLine);
  }
  return {open() { view(state.cwd,true); },view,close,accept,back:up};
}
