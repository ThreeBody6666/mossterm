/* Local project operations run in the application's existing guest, as the selected directory.
 * No shell interpolation of paths, filenames, search text or file content. All output is bounded.
 * Keep projectOperation self-contained: it is serialized with the visibility policy below. */
function projectOperation(req, visible, history) {
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const base = process.cwd(), maxFile = 48*1024;
  const fail = error => ({error});
  const validPath = name => typeof name==='string' && name.length>0 && name.length<=4096 && name.split('/').every(visible);
  // Run from the workspace root, never from the saved path. Do not list directory contents
  // or follow a link, even if the final destination would still be inside the workspace.
  if (req.op==='checkDir') {
    if (req.name!=='' && !validPath(req.name)) return fail('项目路径不在工作区内');
    let target=base;
    try {
      for (const part of req.name ? req.name.split('/') : []) {
        target=path.join(target,part);
        const stat=fs.lstatSync(target);
        if (!stat.isDirectory()) return fail('项目路径已变更，请选择普通目录，不能使用链接');
        if (!(stat.mode&0o111)) return fail('没有权限进入该目录');
      }
      if (fs.realpathSync(target)!==target) return fail('项目路径包含链接，请重新选择');
      const current=fs.lstatSync(target);
      if (!current.isDirectory() || !(current.mode&0o444) || !(current.mode&0o111)) return fail('没有权限读取该目录');
      fs.accessSync(target,fs.constants.R_OK|fs.constants.X_OK);
      fs.opendirSync(target).closeSync();
      return {directory:true};
    } catch (e) {
      return fail(e.code==='ENOENT'?'项目目录已移动或删除，请重新选择':'无法访问项目目录，请检查路径或读取权限');
    }
  }
  const readFlags = fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK;
  function readFile(name,limit) {
    if (fs.realpathSync(name)!==name) return null;
    const fd=fs.openSync(name,readFlags);
    try {
      const s=fs.fstatSync(fd);
      if (!s.isFile() || s.size>limit) return null;
      const data=Buffer.alloc(s.size+1);
      if (fs.readSync(fd,data,0,data.length,0)!==s.size) return null;
      return {s,bytes:data.subarray(0,s.size)};
    } finally { fs.closeSync(fd); }
  }
  if (['write','mkdir'].includes(req.op)) {
    if (!visible(req.name) || Buffer.byteLength(req.name)>240 || !req.name.trim()) return fail('请填写有效的文件名，不含 / 或隐藏路径');
    const dest=path.join(base,req.name);
    if (req.op==='mkdir') {
      fs.mkdirSync(dest,{mode:0o700}); return {saved:true};
    }
    if (typeof req.content!=='string' || req.content.includes('\0')) return fail('只可保存文本文件');
    const bytes=Buffer.from((req.bom?'\ufeff':'')+req.content,'utf8');
    if (bytes.length>maxFile) return fail('文本超过 48 KiB，请缩短后再试');
    function version() {
      const read=readFile(dest,maxFile);
      if (!read || read.s.nlink!==1 || crypto.createHash('sha256').update(read.bytes).digest('hex')!==req.revision) return null;
      return read.s;
    }
    const conflict=fail('文件已在别处修改，未覆盖。请先复制草稿，再重新打开文件。');
    const prev=req.revision ? version() : null;
    if (req.revision && !prev) return conflict;
    // Write the entire replacement to a separate file first. Never truncate the open document.
    const tmp=path.join(base,'.mobile-'+crypto.randomBytes(12).toString('hex'));
    const fd=fs.openSync(tmp,'wx',0o600);
    try {
      try { fs.writeFileSync(fd,bytes); if (prev) fs.fchmodSync(fd,prev.mode & 0o777); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      if (prev) {
        const now=version();
        if (!now || now.ino!==prev.ino || now.ctimeMs!==prev.ctimeMs) return conflict;
        fs.renameSync(tmp,dest);
      } else {
        // link(2) publishes a complete file and returns EEXIST rather than replacing a namesake.
        fs.linkSync(tmp,dest);
      }
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
    return {saved:true,size:bytes.length};
  }
  if (req.op==='search') {
    const q=String(req.q||'').trim().toLowerCase();
    if (!q || q.length>120) return fail('请输入 1 至 120 个字符');
    const hits=[], dirs=[''], byName=req.byName===true;
    const skip=new Set(['node_modules','vendor','build','dist','target','__pycache__','out']);
    let files=0,visited=0,bytes=0,partial=false,skipped=0;
    const start=Date.now();
    outer: while (dirs.length) {
      const dir=dirs.pop(), absolute=path.join(base,dir);
      let entries;
      try {
        if (fs.realpathSync(absolute)!==absolute) continue;
        entries=fs.readdirSync(absolute,{withFileTypes:true});
      } catch (_) { skipped++;continue; }
      for (const entry of entries) {
        if (++visited>12000 || Date.now()-start>5500 || bytes>12*1024*1024 || hits.length>=80) {partial=true;break outer;}
        if (!visible(entry.name) || (!entry.isDirectory()&&!entry.isFile())) continue;
        const name=path.join(dir,entry.name);
        if (name.length>700) {skipped++; continue;}
        const folder=entry.isDirectory();
        if (folder) {
          if (skip.has(entry.name) || name.split('/').length>12) {skipped++;continue;}
          dirs.push(name);
        } else files++;
        if (byName) {
          if (entry.name.toLowerCase().includes(q)) hits.push({name,dir:folder});
          continue;
        }
        if (folder) continue;
        try {
          const doc=readFile(path.join(base,name),192*1024);
          if (!doc) {skipped++;continue;}
          bytes+=doc.bytes.length;
          if (doc.bytes.includes(0)) continue;
          const lines=new TextDecoder('utf-8',{fatal:true}).decode(doc.bytes).split('\n');
          for (let i=0; i<lines.length; i++) {
            const pos=lines[i].toLowerCase().indexOf(q); if (pos<0) continue;
            hits.push({name,line:i+1,snippet:lines[i].slice(Math.max(0,pos-36),pos+110).trim()});
            if (hits.length>=80) {partial=true;break outer;}
          }
        } catch (_) { skipped++; }
      }
    }
    return {hits,files,partial,skipped};
  }
  if (!history && !['status','diff'].includes(req.op)) return fail('不支持的项目操作');
  function git(args) {
    const result=require('node:child_process').spawnSync('git',[
      '--no-pager','--no-optional-locks','--literal-pathspecs','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',
      '-c','color.ui=false','-c','core.quotepath=false','-c','log.showSignature=false',...args
    ], {cwd:base,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:8000,maxBuffer:2048*1024,
      env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',
        GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'',GIT_NO_REPLACE_OBJECTS:'1'}});
    if (result.error) throw result.error;
    return result.status===0?result.stdout:null;
  }
  const prefix=git(['rev-parse','--show-prefix']);
  if (prefix===null) return fail('当前目录不在 Git 仓库中。请选择一个已初始化的项目。');
  if (history) return history(req,git,validPath);
  const root=prefix.replace(/\n$/,'');
  if (req.op==='status') {
    const raw=git(['status','--porcelain=v1','--no-renames','-z','--untracked-files=all','--ignore-submodules=all','--','.']);
    if (raw===null) return fail('无法读取 Git 状态');
    const ref =git(['symbolic-ref','--short','-q','HEAD']) || git(['rev-parse','--short','HEAD']) || '';
    const entries=[]; let skipped=0;
    for (const line of raw.split('\0').filter(Boolean)) {
      const xy=line.slice(0,2), file=line.slice(3);
      const name=file.slice(root.length);
      if (!file.startsWith(root) || !validPath(name) || name.length>700 || entries.length>=200 || name.includes('\ufffd')) {skipped++;continue;}
      const full=path.join(base,name);
      try { if (!fs.lstatSync(full).isFile() || fs.realpathSync(full)!==full) {skipped++;continue;} }
      catch (e) { if (e.code!=='ENOENT' || !xy.includes('D')) {skipped++;continue;} }
      entries.push({name,xy});
    }
    return {entries,skipped,branch:ref.trim().slice(0,150)};
  }
  const name=req.name;
  if (!validPath(name)) return fail('路径不在可见范围内');
  const full=path.join(base,name);
  if (fs.existsSync(full) && (fs.realpathSync(full)!==full || !fs.lstatSync(full).isFile())) return fail('当前路径无法查看差异');
  const diff=git(['diff','--no-ext-diff','--no-textconv','--no-renames','--ignore-submodules=all','--relative','--unified=3',
    ...(req.staged?['--cached']:[]),'--',name]);
  if (diff===null) return fail('无法读取差异，请刷新改动列表');
  return {diff:diff.slice(0,48000),truncated:diff.length>48000};
}

// Keep this helper out of write/search commands. Only object IDs returned by Git are used as
// revisions, so branch labels, commit messages and filenames cannot become revision expressions.
function gitHistoryOperation(req,git,validPath) {
  const fail = error=>({error});
  const oid = hash=>typeof hash==='string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash);
  const clip = (value,max)=>value.length>max?value.slice(0,max-1)+'…':value;
  const clean = (value,max)=>clip(value,max).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ');
  const file = name=>validPath(name) && name.length<=700 && !name.includes('\ufffd');
  if (req.op==='branches') {
    const raw=git(['for-each-ref','--sort=-committerdate','--sort=-HEAD','--count=101',
      '--format=%(HEAD)%00%(objectname)%00%(refname:strip=2)','refs/heads/']);
    if (raw===null) return fail('无法读取本地分支');
    const lines=raw.split('\n').filter(Boolean),branches=[];
    for (const line of lines.slice(0,100)) {
      const [head,hash,name]=line.split('\0');
      if (oid(hash) && name) branches.push({name:clean(name,250),hash,current:head==='*'});
    }
    return {branches,more:lines.length>100};
  }
  const log=['log','--no-show-signature','--no-notes','--no-patch','--encoding=UTF-8'];
  if (req.op==='history') {
    const offset=req.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset<0 || offset>1000000) return fail('无效的历史页码');
    let tip=req.tip;
    if (tip===undefined || tip==='') {
      tip=git(['rev-parse','--verify','--quiet','HEAD^{commit}'])?.trim();
      if (!tip) return {tip:'',commits:[],more:false};
    }
    if (!oid(tip)) return fail('无效的提交编号');
    // Use a stable snapshot when paging, even if HEAD moves in another process.
    const raw=git([...log,'--show-pulls','--format=%H%x00%an%x00%aI%x00%s','-z','--max-count=21','--skip='+offset,tip,'--','.']);
    if (raw===null) return fail('无法读取提交历史，请刷新后重试');
    const fields=raw.split('\0'),commits=[];
    for (let i=0;i+3<fields.length;i+=4) {
      const [hash,author,date,subject]=fields.slice(i,i+4);
      if (!oid(hash)) return fail('提交记录格式异常');
      commits.push({hash,author:clean(author,100),date:clean(date,40),subject:clean(subject,240)});
    }
    return {tip,commits:commits.slice(0,20),more:commits.length>20};
  }
  const {hash,name}=req, single=req.op==='commitDiff';
  if (!oid(hash)) return fail('无效的提交编号');
  if (single && !file(name)) return fail('路径不在可见范围内');
  const detail=git([...log,'-1','--format=%H%x00%P%x00%an%x00%aI%x00%s%x00%b',hash,'--']);
  const [id,refs,author,date,subject,body]=(detail||'').split('\0');
  if (id!==hash || body===undefined) return fail('无法读取该提交，请刷新历史');
  const parents=refs.split(' ').filter(Boolean);
  if (!parents.every(oid)) return fail('父提交格式异常');
  // Compare a merge with its first parent. --root also handles the initial commit.
  const args=['-r','--root','--no-commit-id','--relative','--no-ext-diff','--no-textconv',
    '--ignore-submodules=all','--no-renames',...parents.slice(0,1),hash,'--',single?name:'.'];
  const raw=git(['diff-tree','--raw','-z',...args]);
  if (raw===null) return fail('无法读取这次提交的文件');
  const parts=raw.split('\0'), entries=[];
  let skipped=0;
  for (let i=0;i+1<parts.length;i+=2) {
    const [oldMode,newMode,,,xy]=parts[i].slice(1).split(' '), filename=parts[i+1];
    if (![oldMode,newMode].every(mode=>['100644','100755','000000'].includes(mode)) ||
        !file(filename) || entries.length>=200) {skipped++;continue;}
    entries.push({name:filename,xy});
  }
  if (!single) return {hash,parents:parents.slice(0,32),author:clean(author,100),date:clean(date,40),
    subject:clean(subject,500),body:clip(body.trim(),4000).split('\n').map(s=>clean(s,4000)).join('\n'),entries,skipped};
  // A pathspec can also match a directory. Check the raw tree before asking for any content,
  // including when a file has been replaced with a directory, a symlink or a submodule.
  if (skipped || entries.length!==1 || entries[0].name!==name) return fail('仅可查看本次提交中单个普通文件的差异');
  const diff=git(['diff-tree','--patch','--unified=3',...args]);
  if (diff===null) return fail('无法读取该文件的历史差异');
  return {diff:diff.slice(0,48000),truncated:diff.length>48000};
}

function projectCommand(req) {
  const history=['history','branches','commit','commitDiff'].includes(req.op)?gitHistoryOperation.toString():'null';
  const script=`try {
    const req=JSON.parse(Buffer.from(process.argv[1],'base64').toString('utf8'));
    console.log(JSON.stringify((${projectOperation.toString()})(req,${visibleWorkspaceName.toString()},${history})));
  } catch(e) {
    const messages={EEXIST:'已有同名文件或目录，未覆盖',ENOENT:'文件、目录或 Git 不存在',EACCES:'没有访问权限',ENOSPC:'存储空间不足',ENOBUFS:'差异过大，建议在终端中查看',ETIMEDOUT:'操作超时，请尝试缩小范围'};
    console.log(JSON.stringify({error:messages[e.code]||'操作未完成，请检查文件类型、路径或工作区状态'}));
  }`;
  const cmd=`exec /opt/node/bin/node -e "$(printf '%s' '${b64utf8(script)}' | base64 -d)" -- '${b64utf8(JSON.stringify(req))}'`;
  if (cmd.length>118000) throw Error('文本在编码后过长，请缩短再保存');
  return cmd;
}

// Favorites hold paths only and do not require a saved conversation. Never infer a directory
// from a title or a chat folder, even if that label looks like an absolute path.
function projectLocations(storage,root) {
  const key='codex.project.favorites.v1', limit=40;
  const valid=cwd=>typeof cwd==='string' && cwd.length<=4096 && (cwd===root ||
    cwd.startsWith(root+'/') && cwd.slice(root.length+1).split('/').every(visibleWorkspaceName));
  let favorites=[];
  try {
    const saved=JSON.parse(storage.getItem(key));
    if (Array.isArray(saved)) favorites=[...new Set(saved.filter(valid))].slice(0,limit);
  } catch (_) {}
  function toggle(cwd) {
    if (!valid(cwd)) return '请选择工作区中的项目';
    const next=favorites.includes(cwd)?favorites.filter(p=>p!==cwd):[cwd,...favorites];
    if (next.length>limit) return '最多收藏 '+limit+' 个项目，请先移除一个收藏';
    try { storage.setItem(key,JSON.stringify(next)); }
    catch (_) { return '未能保存项目收藏，请检查本地存储空间'; }
    favorites=next;
    return '';
  }
  function list(items,current,query='') {
    const locations=new Map(), filter=query.trim().toLowerCase();
    function add(cwd) {
      if (!locations.has(cwd)) locations.set(cwd,{cwd,count:0,updated:0,current:cwd===current,favorite:favorites.includes(cwd)});
      return locations.get(cwd);
    }
    if (valid(current)) add(current);
    favorites.forEach(add);
    for (const item of items) {
      if (item?.legacy || !valid(item?.cwd)) continue;
      const record=add(item.cwd);
      record.count++;
      if (Number.isFinite(item.updated)) record.updated=Math.max(record.updated,item.updated);
    }
    add(root);
    return [...locations.values()].filter(row=>row.cwd.toLowerCase().includes(filter)).sort((a,b)=>
      Number(b.current)-Number(a.current) || Number(b.favorite)-Number(a.favorite) || b.updated-a.updated);
  }
  return {list,toggle};
}

const Project = (() => {
  let pending=null;
  function cancel() {
    if (!pending) return;
    const current=pending; pending=null; clearTimeout(current.timer);
    if (!current.writing) { try { Codex.kill(current.job); } catch (_) {} }
  }
  function run(cwd,req,callback) {
    if (pending?.writing) return toast('请等文件保存结束');
    cancel();
    try {
      const cmd=projectCommand(req);
      if (!hasBridge) throw Error('请在应用内打开工作区');
      const job=cwd===appInfo.root ? Codex.exec(cmd) : Codex.execIn(cmd,cwd);
      if (!job) throw Error('无法打开所选项目');
      const writing=req.op==='write' || req.op==='mkdir';
      const timer=setTimeout(()=>{
        if (pending?.job!==job) return;
        cancel(); callback({error:writing?'保存结果尚未确认，请重新打开文件核对':'读取超时，请缩小范围再试',unknown:writing});
      },writing?30000:18000);
      pending={job,timer,writing,callback};
    } catch (e) { callback({error:e.message || '无法启动工作区'}); }
  }
  function accept(job,kind,payload) {
    if (!pending || pending.job!==job) return false;
    if (kind==='out') {
      try { pending.result=JSON.parse(payload); } catch (_) {}
    } else if (kind==='exit' || kind==='error') {
      const {timer,callback,result,writing}=pending; clearTimeout(timer); pending=null;
      const ok=kind==='exit' && String(payload)==='0' && result && typeof result==='object';
      callback(ok ? result : {error:writing?'保存结果未确认，请重新打开工作区核对':'工作区无法访问，请检查目录和运行时',unknown:writing});
    }
    return true;
  }
  const subheading = cwd=>`<p class="path" dir="auto">${esc(cwd)}</p>`;
  const submit = (id,symbol,label)=>`<button id="${id}" class="action">${icon(symbol)}${label}</button>`;
  const label = (text,id,placeholder)=>`<label class="control-label">${text}<input class="field" id="${id}" maxlength="180" autocomplete="off" autocapitalize="off" placeholder="${esc(placeholder)}" spellcheck="false"></label>`;
  function backGuard() {
    if (!pending?.writing) return true;
    toast('正在保存，请稍候'); return false;
  }
  function recent(selected=state.cwd,query='',scroll=0) {
    const locations=projectLocations(storage,appInfo.root);
    Workbench.page('切换项目',{
      head:Workbench.search('projectFilter','按目录路径搜索')+
        Workbench.note('项目目录决定新对话和终端的位置。对话文件夹只用于分类。会话数含草稿和归档。'),
      body:'<div id="projectList"></div>',
      foot:'<p id="projectStatus" class="note" role="status"></p><div class="foot-row"><button id="projectBrowse">浏览目录</button><button class="action" id="projectStart">在此新建对话</button></div>',
      back:Workbench.features,dispose:cancel
    });
    const field=$('#projectFilter'),list=$('#projectList'),status=$('#projectStatus');
    const browse=$('#projectBrowse'), start=$('#projectStart');
    let rows=[];
    field.value=query;
    function render() {
      cancel();
      rows=locations.list(store.items,state.cwd,field.value);
      if (!rows.some(row=>row.cwd===selected)) selected=rows[0]?.cwd || '';
      let group='';
      list.innerHTML=rows.map(({cwd,current,favorite,count},i)=>{
        const section=current?'当前项目':favorite?'本机收藏':!count?'工作区':'最近项目';
        const heading=group===section?'':'<h3 class="section-title">'+section+'</h3>'; group=section;
        const detail=[count+' 个会话',favorite?'已收藏':'',cwd===appInfo.root?'工作区根目录':''].filter(Boolean).join(' · ');
        const chosen=cwd===selected;
        return heading+`<div class="folder-row ${chosen?'selected':''}">
          <button class="row choice" data-project="${i}" aria-pressed="${chosen}">${icon(chosen?'check':'folder')}<span>${esc(cwd)}<small>${esc(detail)}</small></span></button>
          <button class="icon" data-favorite="${i}" aria-label="${favorite?'取消收藏':'收藏'} ${esc(cwd)}" aria-pressed="${favorite}">${favorite?'<svg aria-hidden="true" style="fill:currentColor"><use href="#i-star"/></svg>':icon('star')}</button>
        </div>`;
      }).join('') || Workbench.empty('没有找到匹配的项目目录')+Workbench.row('folder','从工作区选择目录','root');
      const target=selected.length>30?'…'+selected.slice(-29):selected;
      status.textContent=selected?target+' · '+(state.restricted?'只读分析':'沿用当前权限'):'';
      status.title=selected;
      browse.disabled=start.disabled=!selected;
    }
    function open(cwd,create) {
      if (!cwd || (create && !canSwitch())) return;
      const name=cwd===appInfo.root?'':cwd.slice(appInfo.root.length+1);
      field.blur();browse.disabled=start.disabled=true; status.textContent='正在检查目录…';
      run(appInfo.root,{op:'checkDir',name},res=>{
        browse.disabled=start.disabled=!selected;
        if (!res.directory) {status.textContent=res.error || '无法访问该目录，请重新选择';return;}
        if (!create) {
          const top=$('#workBody').scrollTop,filter=field.value;
          return files.view(cwd,true,0,()=>recent(selected,filter,top));
        }
        if (!canSwitch()) {status.textContent='请等当前任务结束后再切换';return;}
        if (newSession(cwd,state.channel,state.restricted)===false)
          status.textContent='当前会话未能完整保存，已保留原草稿和工作目录';
      });
    }
    field.oninput=()=>{render();$('#workBody').scrollTop=0;};
    list.onclick=e=>{
      const button=e.target.closest('button'); if (!button) return;
      if (button.dataset.go==='root') return open(appInfo.root,false);
      const fav=button.dataset.favorite!==undefined;
      const row=rows[fav?button.dataset.favorite:button.dataset.project]; if (!row) return;
      if (fav) {
        const error=locations.toggle(row.cwd);
        if (error) return toast(error);
        toast(row.favorite?'已取消项目收藏':'已收藏项目');
      } else selected=row.cwd;
      render();
    };
    browse.onclick=()=>open(selected,false);start.onclick=()=>open(selected,true);
    render(); $('#workBody').scrollTop=scroll;
  }
  function newFolder(cwd,project) {
    if (project && !canSwitch()) return;
    const name=project?'项目':'目录';
    Workbench.page('新建'+name,{
      body:subheading(cwd)+label(name+'名称','folderInput','例如 my-app')+
        Workbench.note(project?'创建空文件夹，并在这里新建独立对话。':'不会覆盖已有文件或目录。')+'<p class="inline-error" role="alert"></p>',
      foot:`<button class="action full" id="folderCreate">${project?'创建并开始对话':'创建目录'}</button>`,
      guard:backGuard,back:project?Workbench.features:()=>files.view(cwd,true),dispose:cancel
    });
    const create=$('#folderCreate'), field=$('#folderInput');
    create.onclick=()=>{
      const entry=field.value.trim();
      if (!visibleWorkspaceName(entry)) return toast('请使用普通名称，不含 / 或隐藏路径');
      create.disabled=field.disabled=true;
      run(cwd,{op:'mkdir',name:entry},res=>{
        if (!res.saved) {
          create.disabled=field.disabled=!!res.unknown; $('.inline-error').textContent=res.error || '创建失败'; return;
        }
        const path=cwd+'/'+entry;
        if (project) {
          if (!canSwitch()) {closePanel();return toast('项目已创建，当前对话仍在运行');}
          newSession(path);
        } else files.view(path,true);
        toast('已创建'+name);
      });
    };
    field.focus();
  }
  function editor(absolute,doc=null,initial='') {
    const existing=!!doc;
    const original=existing?doc.body:initial;
    const cwd=existing?absolute.slice(0,absolute.lastIndexOf('/')):absolute;
    const name=existing?absolute.split('/').pop():'';
    if (existing && (!doc.revision || doc.truncated || doc.binary)) return toast('此文件仅供预览');
    const crlf=existing && original.includes('\r\n') && !original.replace(/\r\n/g,'').includes('\n');
    const mixed=existing && /\r(?!\n)/.test(original) || (existing && original.includes('\r\n') && !crlf);
    if (mixed) return toast('文件包含混合换行符，请用终端编辑以保留原始格式');
    let leave=false, baseline='';
    const dirty=()=>$('#sourceEdit').value!==baseline || (!existing && $('#sourceName').value.trim().length>0);
    const guard=()=>{
      if (!backGuard()) return false;
      if (!dirty() || leave) return true;
      $('#editDiscard').hidden=false; $('#editDiscard').scrollIntoView({block:'nearest'}); return false;
    };
    const previous=()=>files.view(absolute,!existing);
    Workbench.page(existing?'编辑文件':'新建文件',{
      head:subheading(existing?absolute:cwd)+(existing?'':label('文件名','sourceName','例如 README.md'))+
        '<div id="editDiscard" class="warn-row" hidden><span>尚有修改未保存</span><button id="editStay">继续编辑</button><button class="danger" id="editDrop">放弃修改</button></div>',
      body:'<textarea id="sourceEdit" aria-label="文件内容" spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off" wrap="off"></textarea>',
      foot:`<p class="inline-error" role="alert"></p><div class="foot-row"><span class="note" id="editCount"></span><button id="editCopy">复制</button>${submit('editSave','check','保存')}</div>`,
      wide:true,guard,back:previous,dispose:cancel
    });
    const field=$('#sourceEdit'), save=$('#editSave');
    field.value=original; baseline=field.value;
    const content=()=>crlf ? field.value.replace(/\n/g,'\r\n') : field.value;
    const counts=()=>{
      const size=new Blob([content()]).size+(doc?.bom?3:0);
      $('#editCount').textContent=field.value.split('\n').length+' 行 · '+(size/1024).toFixed(1)+' / 48 KiB';
      save.disabled=size>49152 || (existing && !dirty());
    };
    field.oninput=counts;
    field.onkeydown=e=>{
      if (e.key==='Tab' && !e.shiftKey) { e.preventDefault(); field.setRangeText('  ',field.selectionStart,field.selectionEnd,'end'); counts(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') { e.preventDefault(); save.click(); }
    };
    $('#editStay').onclick=()=>{ $('#editDiscard').hidden=true; field.focus(); };
    $('#editDrop').onclick=()=>{ if (backGuard()) {leave=true; previous();} };
    $('#editCopy').onclick=()=>copyText(content());
    save.onclick=()=>{
      const dest=existing?name:$('#sourceName').value.trim();
      if (!visibleWorkspaceName(dest)) return toast('请填写普通文件名，不含 / 或隐藏路径');
      field.readOnly=true; save.disabled=true; if (!existing) $('#sourceName').disabled=true;
      $('.inline-error').textContent=''; $('#editDiscard').hidden=true;
      run(cwd,{op:'write',name:dest,content:content(),revision:doc?.revision || '',bom:!!doc?.bom},res=>{
        if (!res.saved) {
          field.readOnly=!!res.unknown; save.disabled=!!res.unknown;
          if (!existing) $('#sourceName').disabled=!!res.unknown;
          $('.inline-error').textContent=res.error || '保存失败，草稿已保留';return;
        }
        leave=true; files.view(cwd+'/'+dest); toast('已保存 '+dest);
      });
    };
    counts(); if (!existing) $('#sourceName').focus();
  }
  function search(start='',cwd=state.cwd,byName=!!start,auto=!!start) {
    Workbench.page('搜索项目',{
      head:subheading(cwd)+`<div class="tabs" id="searchKind"><button data-mode="content">正文</button><button data-mode="name">文件名</button></div>
        <form id="sourceSearch">${Workbench.search('searchNeedle','输入要查找的文字')}<button class="action">查找</button></form>
        <p id="searchStatus" class="note" role="status"></p>`,
      body:'<div id="matchList"></div>',back:()=>files.view(cwd,true),dispose:cancel,wide:true
    });
    const needle=$('#searchNeedle'), list=$('#matchList'), status=$('#searchStatus');
    needle.value=start; needle.maxLength=120;
    function mode(value) {
      cancel(); byName=value;
      $$('#searchKind button').forEach(btn=>btn.classList.toggle('on',btn.dataset.mode===(value?'name':'content')));
      status.textContent=''; list.innerHTML=Workbench.empty('搜索当前项目及子目录。最多显示 80 处匹配，跳过隐藏项和常见构建目录。');
      needle.placeholder=value?'按文件名查找':'按文件内容查找';
    }
    mode(byName);
    function find() {
      const q=needle.value.trim(); if (!q) return toast('请输入搜索内容');
      status.textContent='正在查找…'; list.innerHTML='';
      run(cwd,{op:'search',q,byName},res=>{
        if (!res.hits) { status.textContent='';list.innerHTML=Workbench.empty(res.error || '查找未完成');return; }
        const {hits}=res;
        status.textContent=`${hits.length} 处匹配 · 检查了 ${res.files} 个文件`+(res.partial?' · 已达扫描上限':'')+(res.skipped?' · 跳过 '+res.skipped+' 项':'');
        list.innerHTML=hits.map((hit,i)=>Workbench.row(hit.dir?'folder':'file',hit.name+(hit.line?' · '+hit.line+' 行':''),i,hit.snippet)).join('') || Workbench.empty('没有找到匹配内容');
        list.onclick=e=>{
          const index=e.target.closest('[data-go]')?.dataset.go; const hit=hits[index];
          if (hit) files.view(cwd+'/'+hit.name,!!hit.dir,hit.line || 0,()=>search(q,cwd,byName,true));
        };
      });
    }
    $('#searchKind').onclick=e=>{ const key=e.target.dataset.mode; if (key) {mode(key==='name');if (needle.value.trim()) find();} };
    $('#sourceSearch').onsubmit=e=>{e.preventDefault();needle.blur();find();};
    if (auto && start) find(); else needle.focus();
  }

  function gitPage(cwd,active,body,back,refresh,foot='') {
    const tabs=[['gitWorking','工作区'],['gitHistory','提交历史'],['gitBranches','本地分支']];
    Workbench.page('代码改动',{
      head:subheading(cwd)+'<div class="tabs">'+tabs.map(([id,text])=>
        `<button id="${id}" class="${active===id?'on':''}" aria-pressed="${active===id}">${text}</button>`).join('')+'</div>'+
        `<div class="between"><b id="changesBranch" role="status">正在读取…</b><button id="gitRefresh" class="link">${icon('redo')}刷新</button></div>`,
      body,back,foot,dispose:cancel,wide:true
    });
    $('#gitWorking').onclick=changes;
    $('#gitHistory').onclick=()=>historyPage(cwd);
    $('#gitBranches').onclick=()=>branches(cwd);
    $('#gitRefresh').onclick=refresh;
  }
  function changeRow(name,code,id) {
    const labels={A:'新增',D:'删除',M:'修改',U:'冲突',T:'类型','?':'新文件'};
    return `<button class="row change-row" data-change="${id}"><span class="change-status ${code==='D'?'removed':code==='M'?'changed':''}">${esc(labels[code] || code)}</span><b>${esc(name)}</b>${icon('right')}</button>`;
  }
  const skippedNote=n=>n?Workbench.note('另有 '+n+' 项未显示，包括隐藏项、链接或超过上限的条目。'):'';
  function changes() {
    const cwd=state.cwd;
    gitPage(cwd,'gitWorking','<div id="gitChanges"></div>',Workbench.features,changes);
    const list=$('#gitChanges'), title=$('#changesBranch');
    run(cwd,{op:'status'},res=>{
      if (!res.entries) {
        title.textContent='Git';
        list.innerHTML=Workbench.empty(res.error || '无法读取 Git 状态')+Workbench.row('folder','选择项目目录','files');
        list.onclick=e=>{ if (e.target.closest('button')) files.open(); };return;
      }
      title.innerHTML=icon('branch')+esc(res.branch || '当前分支');
      const groups=[['已暂存',0],['未暂存',1],['未跟踪',2]];
      const items=[];
      const html=groups.map(([group,index])=>{
        const entries=res.entries.filter(f=>index===2 ? f.xy==='??' : f.xy!=='??' && f.xy[index]!==' ');
        if (!entries.length) return '';
        return `<h3 class="section-title">${group} · ${entries.length}</h3>`+entries.map(f=>{
          const code=f.xy[index===2?0:index], id=items.push({...f,staged:index===0,untracked:index===2})-1;
          return changeRow(f.name,code,id);
        }).join('');
      }).join('');
      list.innerHTML=(html || Workbench.empty(res.skipped?'没有可显示的改动':'当前目录没有未提交的改动'))+
        skippedNote(res.skipped)+
        (html ? `<button class="action full" id="reviewProject">起草代码审查请求</button>`:'');
      list.onclick=e=>{
        if (e.target.closest('#reviewProject')) {
          Workbench.inputText('请检查当前目录中已暂存和未暂存的 Git 改动。按影响列出问题、文件路径和验证建议。先只读，不要修改文件。',{append:true});return;
        }
        const item=items[e.target.closest('button')?.dataset.change]; if (!item) return;
        if (item.untracked) return files.view(cwd+'/'+item.name,false,0,changes);
        showDiff(cwd,item);
      };
    });
  }
  const shortId=hash=>hash.slice(0,8);
  const commitInfo=c=>[shortId(c.hash),c.date.slice(0,16).replace('T',' '),Transcript.mask(c.author)].filter(Boolean).join(' · ');
  function branches(cwd,cache,scroll=0,filter='') {
    gitPage(cwd,'gitBranches','<div id="branchList"></div>',changes,()=>branches(cwd));
    const list=$('#branchList'), title=$('#changesBranch');
    function render(res) {
      title.textContent='本地分支';
      if (!res.branches?.length) {list.innerHTML=Workbench.empty(res.error || '当前仓库还没有本地分支');return;}
      title.textContent+=' · '+res.branches.length+(res.more?'+':'');
      list.innerHTML=Workbench.note('点选分支可查看它的提交记录，不会切换工作区。'+(res.more?'仅显示最近的 100 个分支。':''))+
        (res.branches.length>6?Workbench.search('branchFilter','按分支名查找'):'')+'<div id="branchResults"></div>';
      const field=$('#branchFilter');
      function show() {
        filter=field?.value || '';
        $('#branchResults').innerHTML=res.branches.map((b,i)=>b.name.toLowerCase().includes(filter.trim().toLowerCase())?
          Workbench.row('branch',b.name,i,(b.current?'当前分支 · ':'')+shortId(b.hash)):'').join('') || Workbench.empty('没有匹配的分支');
      }
      if (field) { field.value=filter; field.oninput=show; }
      show(); $('#workBody').scrollTop=scroll;
      list.onclick=e=>{
        const branch=res.branches[e.target.closest('[data-go]')?.dataset.go]; if (!branch) return;
        const top=$('#workBody').scrollTop;
        historyPage(cwd,{branch,back:()=>branches(cwd,res,top,filter)});
      };
    }
    if (cache) render(cache); else run(cwd,{op:'branches'},render);
  }
  function historyPage(cwd,{branch,tip=branch?.hash || '',offset=0,back=changes,cache,scroll=0}={}) {
    function refresh() {
      if (!branch) return historyPage(cwd);
      run(cwd,{op:'branches'},res=>{
        const latest=res.branches?.filter(b=>b.name===branch.name);
        if (latest?.length===1) historyPage(cwd,{branch:latest[0],back:()=>branches(cwd,res)});
        else {branches(cwd,res);toast(res.error || '分支已变化，请重新选择');}
      });
    }
    gitPage(cwd,'gitHistory','<div id="historyList"></div>',back,refresh,
      '<div class="foot-row"><button id="historyPrev" disabled>上一页</button><span class="note" id="historyPage"></span><button id="historyNext" disabled>下一页</button></div>');
    const list=$('#historyList'), title=$('#changesBranch');
    $('#workFoot').hidden=true;
    function render(res) {
      title.textContent=branch?.name || '当前提交历史';
      if (!res.commits?.length) {list.innerHTML=Workbench.empty(res.error || '此目录在该分支还没有提交记录');return;}
      if (res.tip) title.textContent+=' · '+shortId(res.tip);
      $('#workFoot').hidden=!offset && !res.more;
      $('#historyPage').textContent='第 '+(1+offset/20)+' 页';
      const move=step=>historyPage(cwd,{branch,tip:res.tip,offset:offset+step,back});
      $('#historyPrev').disabled=!offset; $('#historyPrev').onclick=()=>move(-20);
      $('#historyNext').disabled=!res.more; $('#historyNext').onclick=()=>move(20);
      list.innerHTML=res.commits.map((c,i)=>Workbench.row('clock',Transcript.mask(c.subject) || '无标题提交',i,commitInfo(c))).join('');
      $('#workBody').scrollTop=scroll;
      list.onclick=e=>{
        const c=res.commits[e.target.closest('[data-go]')?.dataset.go]; if (!c) return;
        const top=$('#workBody').scrollTop;
        commitPage(cwd,c.hash,()=>historyPage(cwd,{branch,tip:res.tip,offset,back,cache:res,scroll:top}));
      };
    }
    if (cache) render(cache); else run(cwd,{op:'history',tip,offset},render);
  }
  function reviewCommit(hash,name='') {
    const scope=name?'文件 '+JSON.stringify(name):'可见普通文件，跳过隐藏项、敏感文件和链接';
    Workbench.inputText(`请只读审查 Git 提交 ${hash} 在当前目录中的${scope}。合并提交请与第一父提交对比。按影响列出问题、具体行和建议测试，不切换分支，不修改文件。`,{append:true});
  }
  function commitPage(cwd,hash,back,cache,scroll=0) {
    Workbench.page('提交详情',{
      head:subheading(cwd),body:'<div id="commitMeta" role="status">正在读取提交…</div><div id="commitFiles"></div>',
      foot:'<div class="foot-row"><button id="copyCommit">复制提交 ID</button><button class="action" id="reviewCommit" disabled>起草审查请求</button></div>',
      back,dispose:cancel,wide:true
    });
    $('#copyCommit').onclick=()=>copyText(hash);
    function render(res) {
      if (!res.entries) {$('#commitMeta').textContent=res.error || '无法读取这次提交';return;}
      const {entries,parents}=res, list=$('#commitFiles');
      const comparison=!parents.length?'首次提交':(parents.length>1?'合并提交 · 对比第一父提交 ':'对比父提交 ')+shortId(parents[0]);
      $('#commitMeta').innerHTML=`<div class="help-entry"><h3>${esc(Transcript.mask(res.subject) || '无标题提交')}</h3>${Workbench.note(commitInfo(res))}`+
        (res.body?'<p>'+esc(Transcript.mask(res.body)).replace(/\n/g,'<br>')+'</p>':'')+'</div>';
      list.innerHTML=`<h3 class="section-title">${esc(comparison)} · ${entries.length} 个文件</h3>`+
        (entries.map((entry,i)=>changeRow(entry.name,entry.xy,i)).join('') || Workbench.empty('当前目录没有可查看的文件改动'))+skippedNote(res.skipped);
      $('#workBody').scrollTop=scroll;
      $('#reviewCommit').disabled=!entries.length;
      $('#reviewCommit').onclick=()=>reviewCommit(hash);
      list.onclick=e=>{
        const file=entries[e.target.closest('[data-change]')?.dataset.change]; if (!file) return;
        const top=$('#workBody').scrollTop;
        showDiff(cwd,{...file,hash},()=>commitPage(cwd,hash,back,res,top));
      };
    }
    if (cache) render(cache); else run(cwd,{op:'commit',hash},render);
  }
  function showDiff(cwd,item,back=changes) {
    const {name,staged,hash}=item, canOpen=!hash && !item.xy.includes('D');
    const path=cwd+'/'+name;
    Workbench.page(hash?'提交差异 · '+shortId(hash):staged?'已暂存的差异':'未暂存的差异',{
      head:subheading(name)+'<p class="note" id="diffStats">读取差异中…</p>',
      body:'<pre id="patchView"></pre>',
      foot:`<div class="foot-row">${canOpen?'<button id="changeOpen">打开文件</button>':''}<button id="diffCopy" disabled>复制差异</button><button class="action" id="reviewFile" disabled>起草审查请求</button></div>`,
      back,dispose:cancel,wide:true
    });
    if (canOpen) $('#changeOpen').onclick=()=>files.view(path,false,0,()=>showDiff(cwd,item));
    run(cwd,hash?{op:'commitDiff',hash,name}:{op:'diff',name,staged},res=>{
      if (!res.diff) { $('#diffStats').textContent=res.error || '差异已变化，请返回刷新';return; }
      const lines=res.diff.split('\n'); let plus=0,minus=0,inHunk=false;
      $('#patchView').innerHTML=lines.map(line=>{
        if (line.startsWith('@@')) inHunk=true;
        const style=inHunk && line[0]==='+'?'add':inHunk && line[0]==='-'?'del':line.startsWith('@@')?'hunk':'';
        if (style==='add') plus++; if (style==='del') minus++;
        return `<span class="${style}">${esc(line)} </span>`;
      }).join('');
      $('#diffStats').textContent=`+${plus} 新增 · −${minus} 删除`+(res.truncated?' · 仅展示前 48,000 字符':'');
      $('#diffCopy').disabled=$('#reviewFile').disabled=false;
      $('#diffCopy').onclick=()=>copyText(res.diff);
      $('#reviewFile').onclick=()=>{
        if (hash) return reviewCommit(hash,name);
        const text=`请审查 ${JSON.stringify(name)} 的${staged?'已暂存':'未暂存'}改动。指出可能导致行为变化的具体行和建议测试，先不要修改文件。`;
        Workbench.inputText(text,{append:true});
      };
    });
  }
  return {accept,changes,search,editor,newFolder,recent};
})();

// Documents remain in the OS picker or native workspace. The page receives only a manifest of names/sizes.
const Transfers=(()=>{
  let scan=null,waiting=null;
  const can=name=>hasBridge && typeof Codex[name]==='function';
  function bytes(n) {return n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB';}
  function request(method,...args) {
    let status;
    try {status=Codex[method](...args);} catch(_) {status='unsupported';}
    if(status==='started')return true;
    toast(status==='busy'?'请先完成上一次文件操作':status==='unsupported'?'当前设备不支持此操作':status || '操作未完成');return false;
  }
  function home() {
    const here=state.cwd!==appInfo.root;
    Workbench.page('项目导入与导出',{
      body:Workbench.row('folder','从 ZIP 导入项目','unpack','选择文件，解压到新的项目目录')+
        Workbench.row('download',here?'导出项目 ZIP':'选择要导出的项目','package',here?state.cwd:'打开子目录后点「打包 ZIP」')+
        Workbench.row('file','导出单个文件','files','打开项目里的文件，点「导出」保存原件')+
        '<div class="help-entry"><h3>文件会留在哪里？</h3><p>导入会新建目录。导出由系统选择保存位置，原项目和当前对话都不变。</p></div>'+
        Workbench.note('输入框旁的「＋」可以导入单个文件或图片，放入当前项目的 imports 目录。'),
      back:Workbench.features
    });
    $('#workBody').onclick=e=>{
      const key=e.target.closest('[data-go]')?.dataset.go;
      if (key==='unpack')unpack();
      else if(key==='package' && here)pack(state.cwd,home);
      else if(key==='package' || key==='files')files.open();
    };
  }
  function unpack(previous=home) {
    if(waiting)return toast('正在等待上一次导入结果');
    Workbench.page('从 ZIP 导入项目',{
      body:`<label class="control-label">新项目目录名称<input class="field" id="zipName" maxlength="64" placeholder="例如 first-app" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <p class="path" id="zipLocation"></p><p class="inline-error" role="alert" id="zipError"></p>`+
        Workbench.note('要求 UTF-8 文件名。压缩包最多 64 MiB，展开后最多 128 MiB、2,000 个文件。不会覆盖已有目录，不会运行导入的代码。')+
        Workbench.note('保留原目录层级，跳过隐藏项（包括 .git）、常见密钥文件、node_modules 和 __MACOSX。执行权限和链接属性不保留。只导入可信来源的项目。'),
      foot:'<button class="action full" id="selectZip">选择 ZIP 并导入</button>',back:previous
    });
    const field=$('#zipName'),button=$('#selectZip'),error=$('#zipError'),location=$('#zipLocation');
    field.oninput=()=>{error.textContent='';location.textContent=appInfo.root+'/'+field.value.trim();};field.oninput();
    button.onclick=()=>{
      const name=field.value.trim();
      if(!visibleWorkspaceName(name) || /[\\:]/.test(name)) {error.textContent='请使用普通文件夹名，不含 /、\\ 或冒号';return;}
      if (!request('importZip',name))return;
      button.disabled=field.disabled=true;button.textContent='正在等待文件或解压…';
      waiting={button,field,error,name};
    };
  }
  function imported(data) {
    const pending=waiting;waiting=null;
    if (!pending || pending.button!==$('#selectZip')) {
      if(!data.cancelled)toast(data.ok?'项目已导入，请在工作区查看':data.error || '导入未完成');return;
    }
    pending.button.disabled=pending.field.disabled=false;pending.button.textContent='选择 ZIP 并导入';
    if(data.cancelled)return;
    if(!data.ok || data.path!==appInfo.root+'/'+pending.name) {pending.error.textContent=data.error || '未能确认导入结果，请在工作区核对';return;}
    Workbench.page('项目已导入',{
      body:`<div class="profile"><h3>${esc(pending.name)}</h3><p>${esc(data.path)}</p><b>${Number(data.files)} 个文件 · ${bytes(data.bytes)}</b></div>`+
        Workbench.note('跳过 '+Number(data.skipped)+' 项。请先检查导入内容，若压缩包包含外层文件夹，可进入源码目录后再开始对话。')+
        Workbench.row('folder','查看导入的文件','browse','保持当前对话不变'),
      foot:'<button class="action full" id="zipStart">在新项目中开始对话</button>',back:home
    });
    $('#workBody [data-go=browse]').onclick=()=>files.view(data.path,true);
    $('#zipStart').onclick=()=>{if(canSwitch())newSession(data.path);};
  }
  function pack(folder,back=()=>files.view(folder,true)) {
    Workbench.page('打包项目 ZIP',{
      head:'<p class="path">'+esc(folder)+'</p>'+Workbench.search('zipSearch','按路径筛选文件')+
        '<div class="between"><span id="zipCount">正在读取清单…</span><button id="zipAll" class="link" disabled>全选</button></div>',
      body:'<div id="zipList"></div>',
      foot:'<button class="action full" id="zipSave" disabled>选择保存位置</button>',
      back,dispose:()=>{scan=null;}
    });
    const title=$('#zipCount'),all=$('#zipAll'),list=$('#zipList'),search=$('#zipSearch'),save=$('#zipSave');
    function result(data) {
      if(!data.ok || !data.entries?.length){title.textContent='没有可导出的文件';list.innerHTML=Workbench.empty(data.error || '该目录为空或只包含过滤项');return;}
      const entries=data.entries;const chosen=new Set();
      let matching=[],limit=100;
      function count() {
        let total=0;for(const i of chosen)total+=entries[i].size;
        title.textContent=chosen.size+' / '+entries.length+' 项 · '+bytes(total);
        all.disabled=!matching.length;
        const allOn=matching.every(i=>chosen.has(i));
        all.textContent=(allOn?'取消全选':'全选')+(search.value.trim()?'匹配项':'');
        save.disabled=!chosen.size;save.textContent=chosen.size?'打包并保存 '+chosen.size+' 个文件':'请先勾选文件';
      }
      function draw(){
        const q=search.value.trim().toLowerCase();
        matching=entries.map((_,i)=>i).filter(i=>entries[i].name.toLowerCase().includes(q));
        const visible=matching.slice(0,limit);
        list.innerHTML=Workbench.note('已跳过 '+data.skipped+' 项或目录。隐藏项、链接、常见密钥文件和构建目录不参与打包。请检查所选文件有无敏感内容。')+
          (visible.map(i=>`<label class="zip-row"><input type="checkbox" data-entry="${i}" ${chosen.has(i)?'checked':''}><span>${esc(entries[i].name)}</span><small>${bytes(entries[i].size)}</small></label>`).join('')||Workbench.empty('没有匹配的文件'))+
          (matching.length>limit?'<button class="link full" id="zipMore">显示更多</button>':'');
        count();
      }
      search.oninput=()=>{limit=100;draw();$('#workBody').scrollTop=0;};
      list.onchange=e=>{const i=Number(e.target.dataset.entry);if(e.target.checked)chosen.add(i);else chosen.delete(i);count();};
      list.onclick=e=>{if(e.target.id==='zipMore'){limit+=100;draw();}};
      all.onclick=()=>{const on=!matching.every(i=>chosen.has(i));for(const i of matching){if(on)chosen.add(i);else chosen.delete(i);}draw();};
      save.onclick=()=>{if(chosen.size)request('exportProject',data.id,[...chosen].sort((a,b)=>a-b).join(','));};
      draw();
    }
    let id;
    try {id=Codex.scanProject(folder);} catch(_) {}
    if(!id)return result({error:'无法读取此目录'});
    scan={id,result};
  }
  function receive(kind,data){
    if(kind==='project_import')imported(data);
    if(kind==='project_scan' && scan && scan.id===data.id){const cb=scan.result;scan=null;cb(data);}
  }
  return {home,unpack,pack,receive,can,save:path=>request('exportOriginal',path)};
})();
