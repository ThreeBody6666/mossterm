/* Local organization is independent of the engine. The same conversation can be resumed
 * in its original directory after a folder is renamed or removed. */
const ChatLibrary=(()=>{
  let current=null;
  const names=()=>[null,'',...store.folders];
  const label=value=>value===null?'全部文件夹':value || '未分类';
  const refresh=count=>{
    $('#btnFolders span').textContent=label(current);
    $('#btnFolders').classList.toggle('selected',current!==null);
    $('#btnFolders').setAttribute('aria-label','筛选对话，'+label(current));
    $('#btnBatch').disabled=!count;
  };
  function update() {
    state.sessions=store.items;
    if (state.id) state.folder=store.items.find(x=>x.id===state.id)?.folder||'';
  }
  function drawer() {
    update(); renderSessions();showPanel('drawer');
  }
  function show(ids=[],previous=drawer) {
    const all=names(),moving=ids.length>0;
    const choices=all.map((folder,index)=>{
      if(moving && folder===null) return '';
      const count=store.items.filter(item=>folder===null || (item.folder||'')===folder).length;
      const selected=moving?ids.every(id=>(store.items.find(x=>x.id===id)?.folder||'')===folder):current===folder;
      return `<div class="folder-row ${selected?'selected':''}"><button class="row choice" data-folder="${index}">${icon(selected?'check':'folder')}<span>${esc(label(folder))}</span><small>${count}</small></button>${folder && !moving?'<button class="icon" aria-label="管理 '+esc(folder)+'" data-edit="'+index+'">'+icon('more')+'</button>':''}</div>`;
    }).join('');
    Workbench.page(moving?'移动 '+ids.length+' 个对话':'对话文件夹',{
      head:Workbench.note(moving?'只更新本地分类，工作目录、会话上下文和归档状态都不变。':'按文件夹筛选会话。在筛选结果里点「新对话」会沿用所选分类。数量包含归档记录。'),
      body:choices,
      foot:'<button class="action full" id="createFolder">'+(moving?'新建文件夹并移入':'新建对话文件夹')+'</button>',back:previous
    });
    $('#workBody').onclick=e=>{
      const target=e.target.closest('button');if(!target)return;
      if(target.dataset.edit) return edit(all[Number(target.dataset.edit)]);
      const folder=all[Number(target.dataset.folder)];
      if(folder===undefined)return;
      if(moving) {
        if (!store.move(ids,folder))return toast('未能更新分类，记录可能已变化');
        toast('已移动 '+ids.length+' 个对话');
      }
      current=folder;
      if (moving) $('#sessionSearch').value='';
      drawer();
    };
    $('#createFolder').onclick=()=>edit('');
    function edit(old) {
      const back=()=>show(ids,previous);
      Workbench.page(old?'管理文件夹':'新建对话文件夹',{
        body:`<label class="control-label">文件夹名称<input id="folderName" class="field" maxlength="36" autocomplete="off" placeholder="例如 移动端开发"></label>
          <p class="inline-error" id="folderError" role="alert"></p>`+Workbench.note('仅用于分类本地对话，最多 30 个文件夹。')+
          (old?'<button class="row danger" id="removeFolder">'+icon('trash')+'移除文件夹</button>'+Workbench.note('其中的对话将移回「未分类」，不会删除对话或项目文件。'):''),
        foot:'<button id="saveFolder" class="action full">'+(old?'保存名称':moving?'创建并移入':'创建文件夹')+'</button>',back
      });
      const input=$('#folderName');input.value=old;
      function change(name) {
        if(name===old)return back();
        if(!store.folder(old,name)){
          $('#folderError').textContent=store.folders.includes(name)?'已有同名文件夹':'未保存，请检查名称、文件夹数量或存储空间';return;
        }
        if(state.folder===old && old)state.folder=name;
        if(current===old && old)current=name || null;
        if(moving) {
          if(!store.move(ids,name)) {toast('已创建文件夹，未能移动对话');return back();}
          $('#sessionSearch').value='';current=name;drawer();
        } else {update();back();}
      }
      if(old)$('#removeFolder').onclick=e=>{
        const b=e.currentTarget;
        if(b.dataset.confirm)return change('');
        b.dataset.confirm='yes';b.textContent='再次点击移除，保留对话';
      };
      $('#saveFolder').onclick=()=>{
        const name=input.value.trim();if(!name){$('#folderError').textContent='请填写文件夹名称';return;}
        change(name);
      };
      input.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing && e.keyCode!==229)$('#saveFolder').click();};
      input.focus();
    }
  }
  function choose(selected=new Set()) {
    const rows=store.search($('#sessionSearch').value,sessionTab,current);
    if(!rows.length)return drawer();
    selected=new Set(rows.filter(x=>selected.has(x.id)).map(x=>x.id));
    Workbench.page('批量整理',{
      head:'<div class="between"><span id="batchCount"></span><button class="link" id="selectChats"></button></div>',
      body:rows.map(item=>`<label class="share-row"><input type="checkbox" data-id="${item.id}" ${selected.has(item.id)?'checked':''}><span><b>${esc(item.title)}</b>${esc(label(item.folder || '')+' · '+(item.engine==='direct'?'纯聊天 · '+(item.channelModel || '本地记录'):item.cwd||'本地记录'))}</span></label>`).join(''),
      foot:'<button id="moveChats" class="action full">移到文件夹</button>',back:drawer
    });
    function count() {
      $('#batchCount').textContent='已选 '+selected.size+' / '+rows.length+' 个对话';
      $('#moveChats').disabled=!selected.size;
      $('#selectChats').textContent=selected.size===rows.length?'取消全选':'全选';
    }
    $('#workBody').onchange=e=>{const id=e.target.dataset.id;if(e.target.checked)selected.add(id);else selected.delete(id);count();};
    $('#selectChats').onclick=()=>{
      const on=selected.size!==rows.length;
      selected.clear();$$('#workBody input').forEach(input=>{input.checked=on;if(on)selected.add(input.dataset.id);});count();
    };
    $('#moveChats').onclick=()=>show([...selected],()=>choose(selected));count();
  }
  function bind(){
    $('#btnFolders').onclick=()=>show();$('#btnBatch').onclick=()=>choose();
  }
  return {bind,refresh,filter:()=>current,move:ids=>show(ids,drawer),open:()=>show([],Workbench.features)};
})();

/* Share only the reviewed text. Draw on a detached local canvas, never snapshot the live UI,
 * fetch images or render supplied markup. Large excerpts are split into individually savable pages. */
const ChatCard=(()=>{
  const themes=[
    ['松绿','#eff8f0','#d2ece2','#12644d','#173d34','#536d65','#fff','#e2f3ea'],
    ['夜蓝','#142e40','#0c182d','#9fdbff','#edf5ff','#a6c2d4','#1c344a','#24435d'],
    ['暖纸','#fff8e9','#f1e2ce','#965024','#472c1d','#856750','#fffdfa','#faebd6']
  ];
  const font='30px system-ui, sans-serif', lineHeight=50, width=960, maxWidth=778;
  const typeface={heading:'bold 35px system-ui, sans-serif',code:'27px monospace',language:'bold 24px monospace'};
  function paginate(ctx,items) {
    const pages=[];
    let sheet,part;
    function newPage() {
      if(pages.length>=24)throw Error('长图超过 24 页，请减少范围或改用文件');
      sheet={blocks:[],height:154}; pages.push(sheet);
    }
    function start(more,role,author) {
      part={more,role,author,lines:[],y:sheet.height};sheet.blocks.push(part);sheet.height+=125;
    }
    const segmenter=typeof Intl.Segmenter==='function' && new Intl.Segmenter('zh',{granularity:'grapheme'});
    function line(text,kind,first) {
      if (sheet.height+lineHeight>3600) {
        newPage();start(true,part.role,part.author);
      }
      part.lines.push({text,kind,first});sheet.height+=lineHeight;
    }
    for(const item of items) {
      if (!sheet || sheet.height+125+lineHeight*2>3600)newPage();
      start(false,item.role,Transcript.author(item));
      let fence='';
      for (let row of item.text.replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n')) {
        let kind='body';
        if (item.role==='assistant') {
          if (fence) {
            if(row.trim()===fence){fence='';continue;}
            kind='code';
          } else {
            const mark=row.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
            if(mark){fence=mark[1];kind='language';row=mark[2].trim()||'代码';}
            else if(/^#{1,6}\s+\S/.test(row)){kind='heading';row=row.replace(/^#{1,6}\s+/,'');}
            else if(/^ {0,3}[-+*]\s+\S/.test(row)){kind='bullet';row=row.replace(/^ {0,3}[-+*]\s+/,'');}
          }
        }
        const available=maxWidth-(['code','language','bullet'].includes(kind)?38:0);
        ctx.font=typeface[kind]||font;
        let buffer='',lastSpace=-1,first=true;
        for (const char of (segmenter?segmenter.segment(row):row)) {
          const glyph=segmenter?char.segment:char;
          if(buffer && ctx.measureText(buffer+glyph).width>available) {
            if (lastSpace>buffer.length/2) {
              line(buffer.slice(0,lastSpace),kind,first);buffer=buffer.slice(lastSpace);
            } else {line(buffer,kind,first);buffer='';}
            lastSpace=-1;first=false;
          }
          buffer+=glyph;if(glyph===' ') lastSpace=buffer.length;
        }
        line(buffer,kind,first);
      }
    }
    return pages;
  }
  function draw(canvas,pages,pos,tone) {
    const [,from,to,accent,ink,muted,card,user]=themes[tone];
    const sheet=pages[pos];canvas.width=width;canvas.height=sheet.height+86;
    const ctx=canvas.getContext('2d');
    const fill=ctx.createLinearGradient(0,0,width,canvas.height);fill.addColorStop(0,from);fill.addColorStop(1,to);
    ctx.fillStyle=fill;ctx.fillRect(0,0,width,canvas.height);
    function box(x,y,w,h,r,color) {
      ctx.fillStyle=color; ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);
      ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();ctx.fill();
    }
    function text(value,x,y,style,color,align='left') {
      ctx.font=style;ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(value,x,y);
    }
    box(54,49,68,68,20,accent);text('>_',70,93,'bold 32px monospace',from);
    text('MossTerm',143,97,'bold 39px system-ui, sans-serif',ink);
    text('对话摘录',width-58,94,'28px system-ui, sans-serif',muted,'right');
    for(const p of sheet.blocks) {
      const mine=p.role==='user', y=p.y;
      box(48,y,width-96,105+p.lines.length*lineHeight,32,mine?user:card);
      box(90,y+36,8,25,4,accent);
      text(p.author+(p.more?'  ·  续':''),114,y+59,'bold 28px system-ui, sans-serif',accent);
      p.lines.forEach((row,i)=>{
        const base=y+111+i*lineHeight, bullet=row.kind==='bullet', code=row.kind==='code'||row.kind==='language';
        if(code){ctx.fillStyle=user;ctx.fillRect(88,base-35,maxWidth+4,lineHeight);}
        if(bullet && row.first)box(93,base-18,13,13,6,accent);
        text(row.text,bullet?128:code?109:90,base,typeface[row.kind]||font,row.kind==='language'?accent:ink);
      });
    }
    text('CODEX  /  MOBILE',58,canvas.height-40,'bold 21px system-ui, sans-serif',muted);
    text((pos+1)+'  /  '+pages.length,width-58,canvas.height-39,'25px monospace',muted,'right');
  }
  function open(selected,hideSensitive,previous) {
    const items=Transcript.selectable(selected).map(m=>({role:m.role,engine:m.engine,text:hideSensitive?Transcript.mask(Transcript.messageText(m)):Transcript.messageText(m)}));
    if(!items.length)return toast('请选择要保存的消息');
    if(items.reduce((n,m)=>n+m.text.length,0)>24000)return toast('长图最多支持 24,000 字符，请缩小范围或改用文件');
    let pages,pos=0,tone=document.documentElement.dataset.theme==='dark'?1:0;
    const canvas=document.createElement('canvas');
    try { pages=paginate(canvas.getContext('2d'),items); } catch(e){return toast(e.message || '无法制作图片，请改用文件');}
    Workbench.page('保存对话长图',{
      head:'<div class="tabs" id="cardThemes">'+themes.map((t,i)=>`<button data-tone="${i}">${t[0]}</button>`).join('')+'</div>'+
        Workbench.note((hideSensitive?'已隐藏常见密钥，请检查内容。':'未隐藏密钥，请仔细检查。')+(pages.length>1?'长图已分页，每次只保存当前页。':'')),
      body:'<div id="cardCanvas"></div>',
      foot:`<div class="between" id="cardNavigation" ${pages.length<2?'hidden':''}><button class="link" id="cardPrev">上一页</button><span id="cardCount"></span><button class="link" id="cardNext">下一页</button></div>
        <button id="cardSave" class="action full">保存 PNG 图片</button>`,
      back:previous,dispose:()=>{canvas.width=canvas.height=1;}
    });
    $('#cardCanvas').appendChild(canvas);canvas.setAttribute('aria-label','当前页图片预览');
    function refresh() {
      $$('#cardThemes button').forEach(b=>b.classList.toggle('on',Number(b.dataset.tone)===tone));
      $('#cardPrev').disabled=pos===0;$('#cardNext').disabled=pos===pages.length-1;
      $('#cardCount').textContent=(pos+1)+' / '+pages.length;
      draw(canvas,pages,pos,tone);$('#workBody').scrollTop=0;
    }
    $('#cardPrev').onclick=()=>{pos--;refresh();};$('#cardNext').onclick=()=>{pos++;refresh();};
    $('#cardThemes').onclick=e=>{const b=e.target.closest('[data-tone]');if (b){tone=Number(b.dataset.tone);refresh();}};
    $('#cardSave').onclick=()=>{
      const name='Codex-'+new Date().toISOString().slice(0,10)+'-'+(pos+1)+'.png';
      try {
        if (hasBridge && !appInfo.demo) {
          const encoded=canvas.toDataURL('image/png').split(',')[1];
          if (!encoded || encoded.length>5600000)return toast('图片过大，请减少选择的消息');
          const result=Codex.exportPng(name,encoded);
          if (result!=='started')toast(result==='busy'?'请先完成上一次操作':'未能打开保存窗口');
        } else canvas.toBlob(blob=>{
          if (!blob) return toast('无法制作图片');
          const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
          document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        },'image/png');
      }catch(_){ toast('无法保存图片，请改用文件'); }
    };
    refresh();
  }
  return {open,paginate};
})();

// Only the extra approval requested by an engine tool reaches the WebView. Read-only sessions also
// change the actual ACP startup arguments. Manual editor and terminal actions are independent.
const LocalEngine=(()=>{
  const key='codex.engine.autoStart';
  const history=[];
  function autoStart(){try{return storage.getItem(key)!=='off';}catch(_){return true;}}
  function askBeforeInstall(){try{return !storage.getItem(key);}catch(_){return true;}}
  function record(status){
    if(!status || history[history.length-1]?.status===status)return;
    const time=new Date().toTimeString().slice(0,8);history.push({time,status});
    if(history.length>12)history.shift();
  }
  const fullKey='permission.full_access';
  function fullAccess(){
    try {
      if(hasBridge && typeof Codex.permissionFullAccess==='function') return !!Codex.permissionFullAccess();
      return storage.getItem(fullKey)==='1';
    } catch(_){ return false; }
  }
  function setFullAccess(on){
    try {
      if(hasBridge && typeof Codex.setPermissionFullAccess==='function') Codex.setPermissionFullAccess(!!on);
      storage.setItem(fullKey,on?'1':'');
    } catch(_){}
  }
  function permissionValue(){ return state.restricted?'read-only':(!Picker.anti() && fullAccess())?'full-access':'write'; }
  function permissionLabel(){
    if (typeof Plugins !== 'undefined' && typeof Plugins.officialModeLabel === 'function') {
      const live = Plugins.officialModeLabel();
      if (live) return live;
    }
    return state.restricted?'只读分析':(!Picker.anti() && fullAccess())?'完全权限':'工作区可写';
  }
  function permissions(previous=Workbench.features){
    if (Picker.direct()) return toast('纯聊天不运行项目工具');
    if (typeof Plugins !== 'undefined' && typeof Plugins.hasOfficialModes === 'function' && Plugins.hasOfficialModes()) {
      return Plugins.openModeSheet();
    }
    const anti=state.engine==='antigravity', current=permissionValue();
    if (anti) {
      Workbench.page('运行权限',{
        head:Workbench.note('Antigravity 的审查与权限完全由官方 ACP 协议在会话内动态下发与控制，不注入非官方启动参数。'),
        body:'<div class="help-entry"><h3>当前状态</h3><p>会话就绪后，若官方 CLI 下发了可选审查模式，输入栏与本入口会自动切换为官方实时模式面板（原地切换、不清空对话）；涉及命令或文件修改时，将直接展示官方授权选项。</p></div>'+
          '<div class="help-entry"><h3>安全边界</h3><p>虚拟屏安全红线独立生效。若需只读隔离或完全权限，可切至 Codex 引擎或等待官方下发模式。</p></div>',
        back:previous
      });
      return;
    }
    const rows=[
      ['read','只读分析（read-only）','search','以官方 --sandbox=read-only 启动 Codex，拒绝额外授权，适合阅读代码与审查改动。'],
      ['write','工作区可写（默认）','new','允许修改当前工作区；超出范围时按官方策略弹出逐次授权。'],
      ['full','完全权限（danger-full-access）','run','官方 --sandbox=danger-full-access + approval_policy=never：跳过确认执行命令与修改文件。'],
    ];
    Workbench.page('运行权限',{
      head:Workbench.note('当官方 ACP 下发实时模式时，将直接在当前对话内原地切换；未下发时可在此按官方启动参数新建会话。'),
      body:rows.map(([id,name,sym,desc])=>Workbench.row(current===id?'check':sym,name+(current===id?' · 当前':''),id,desc)).join('')+
        '<div class="help-entry"><h3>适用范围</h3><p>此设置仅作用于 Agent 工具调用。虚拟屏安全红线独立生效，不受完全权限影响。</p></div>',
      back:previous
    });
    $('#workBody').onclick=e=>{
      const key=e.target.closest('[data-go]')?.dataset.go;if(!['read','write','full'].includes(key))return;
      if(key===current)return closePanel();
      if (!canSwitch()) return;
      if(key==='full'){
        Workbench.actions('开启完全权限？',Workbench.note('完全权限将使用官方 Codex --sandbox=danger-full-access 与 approval_policy=never，跳过工具确认并允许修改任意文件。仅在信任当前项目时开启。')+
          Workbench.note('虚拟屏安全红线独立生效，不受此开关影响。')+
          '<div class="choices"><button data-go="back">取消</button><button data-go="confirm" class="action">开启完全权限</button></div>',id=>{
            if(id==='back')return permissions(previous);
            if(id==='confirm' && canSwitch()){
              setFullAccess(true);
              newSession(state.cwd,state.channel,false,state.engine,undefined,true);
            }
          });return;
      }
      if(key==='write' && state.restricted){
        Workbench.actions('新建可写对话',Workbench.note('模型可以在工作区内修改文件。请确认当前的项目目录。')+Workbench.note(state.cwd)+
          '<div class="choices"><button data-go="back">取消</button><button data-go="confirm" class="action">新建可写对话</button></div>',id=>{
            if(id==='back')return permissions(previous);
            if(id==='confirm' && canSwitch()){
              setFullAccess(false);
              newSession(state.cwd,state.channel,false,state.engine,undefined,true);
            }
          });return;
      }
      setFullAccess(false);
      newSession(state.cwd,state.channel,key==='read',state.engine,undefined,true);
    };
  }
  function stopped(){
    Workbench.pauseQueue();clearApprovals();
    Object.assign(ACP,{mode:'native',connectionId:'',images:false,status:'',queuedPrompt:null,options:[]});
    state.resuming=false;state.readOnly=true;
    engineStatus('stopped',Picker.direct()?'已断开纯聊天，仍可查看本地记录。':'本机引擎未启动，仍可查看本地记录。');
  }
  function open(previous=Workbench.features){
    const info=nativeState();let app=appInfo;
    try{app={...appInfo,...json(Codex.info())};}catch(_){}
    const live=ACP.mode==='native' && !info.closed && !!info.connectionId && info.connectionId===ACP.connectionId && matchesProject(info);
    const busy=state.busy || info.busy || info.queued || state.resuming || ACP.configPending || info.starting || !!termJob;
    const blocked=busy || !live || info.connectionId!==ACP.connectionId;
    const issue=app.runtimeIssue || app.runtimeWarning || '';
    const unavailable=!!app.runtimeIssue && !Picker.direct();
    const offerDirect=!Picker.direct() && Picker.hasDirect() && (issue || ACP.phase==='error');
    const details=[
      ['应用版本',(app.version||'开发版')+(app.versionCode?' · vc'+app.versionCode:'')],
      ['本机环境',app.ubuntu===true?'Ubuntu 已解压':app.ubuntu===false?'等待安装或解压':'Ubuntu ARM64'],
      ['运行时接口',app.runtimeIssue || app.launcher===false?'不可用':app.launcher===true?'可用':'未报告'],
      ['传输方式',Picker.direct()?'纯聊天 · HTTPS 直连':ACP.mode==='http'?'HTTP 备用连接':'原生 ACP'],
      ['运行权限',Picker.direct()?'仅文字，无项目工具':permissionLabel()],
      ['当前任务',state.stopping?'正在停止':info.queued?'等待启动':state.busy||info.busy?'运行中':'空闲'],
      ['待发消息',state.queue.length+' 条']
    ];
    if(app.nativeAbi)details.push(['首选架构',app.nativeAbi]);
    if(app.libraryAbi)details.push(['已装原生库架构',app.libraryAbi]);
    if(issue)details.push([app.runtimeIssue?'本机限制':'环境提示',issue]);
    if(Number.isFinite(app.firstFrameMs) && app.firstFrameMs>=0) details.push(['首帧耗时',app.firstFrameMs+' ms']);
    if(Number.isFinite(app.webReadyMs) && app.webReadyMs>=0) details.push(['界面加载',app.webReadyMs+' ms']);
    if(app.androidApi)details.push(['系统版本','Android API '+app.androidApi]);
    if(app.freeBytes!=null)details.push(['设备可用空间',(app.freeBytes/1073741824).toFixed(2)+' GiB']);
    if(typeof info.serviceActive==='boolean')details.push(['运行时服务',info.serviceActive?'由会话占用':'当前会话未占用']);
    if(ACP.mode==='native' && info.closed && info.connectionId===ACP.connectionId && info.startupDiagnostic)
      details.push(['启动失败',info.startupDiagnostic]);
    Workbench.page('本机引擎',{
      body:`<div class="profile"><h3>${esc($('#engineStatus').textContent)}</h3><p>${esc(Picker.direct()?'纯聊天 · '+modelValue('model'):state.cwd)}</p><b>${esc(state.engine==='antigravity'?'Antigravity':state.channel?Workbench.profile()?.name||'渠道已移除':'Codex 默认')}</b></div>
        <div class="foot-row"><button id="runtimeRefresh">刷新</button><button id="runtimeStop" ${blocked?'disabled':''}>停止</button><button class="action" id="runtimeStart" ${busy || unavailable?'disabled':''}>${unavailable?'不可用':live?'重新连接':'启动'}</button></div>
        ${offerDirect?'<div class="engine-guide">'+Workbench.note(issue || '本机引擎未连接。可选择自定义 HTTPS 服务，只发送文字。')+'<button class="link" id="runtimeDirect">选择纯聊天渠道</button></div>':''}
        <label class="row"><input type="checkbox" id="runtimeAuto" ${autoStart()?'checked':''}>打开编程对话时自动启动本机引擎</label>`+
        Workbench.note('仅可停止空闲引擎。停止后仍保留项目和聊天记录，待发消息会暂停。手动选择会话时会尝试连接。')+
        '<h3 class="section-title">运行状态</h3><dl class="engine-list">'+details.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>'+
        '<h3 class="section-title">本页连接记录</h3>'+history.slice().reverse().map(item=>'<p class="engine-event"><time>'+item.time+'</time>'+esc(item.status)+'</p>').join('')+
        Workbench.note('诊断摘要只包含上面的运行状态和连接记录，不含目录、渠道、对话内容或密钥。'),
      foot:'<button class="link full" id="runtimeCopy">复制诊断摘要</button>',back:previous
    });
    if(offerDirect)$('#runtimeDirect').onclick=()=>Workbench.go('direct');
    $('#runtimeRefresh').onclick=()=>open(previous);
    $('#runtimeAuto').onchange=e=>{
      try {storage.setItem(key,e.target.checked?'on':'off');}
      catch(_){e.target.checked=autoStart();toast('无法保存启动偏好');}
    };
    $('#runtimeCopy').onclick=()=>copyText(details.map(pair=>pair.join('  ')).concat(history.map(i=>i.time+'  '+i.status)).join('\n'));
    $('#runtimeStart').onclick=()=>{if(!canSwitch() || termJob)return;closePanel();reconnect();};
    $('#runtimeStop').onclick=()=>{
      if(!canSwitch() || termJob)return;
      let reply;
      try{reply=Codex.acpStopIdle(info.connectionId);}catch(_){}
      if(!['stopped','closed'].includes(reply))return toast('引擎状态已变化，请刷新后再操作');
      stopped();open(previous);
    };
  }
  return {autoStart,askBeforeInstall,record,permissions,stopped,open,fullAccess,setFullAccess,permissionValue,permissionLabel};
})();
