// The channel key never crosses the native bridge. A prompt must be submitted from this sheet.
const Artwork = (() => {
  const valid = p => /^\/root\/generated_images\/[a-f0-9-]{36}\.(png|jpeg|webp)$/.test(p);
  const thumbs = new Map();
  const pending = new Set();
  let observer;
  function intent(text) {
    return /^(?:\/(?:image|draw|生图|修图)(?:\s|$)|(?:请)?(?:帮我|给我|为我)?(?:生图|画一[张幅个]|生成(?:一[张幅个])?(?:图|画|照片|海报|壁纸|插画|头像)|把这张图改成|修改这张图))/.test(text.trim());
  }
  function open(source='', prompt=$('#inp').value) {
    if (state.readOnly) return toast("请在可写的新对话中创作图片");
    if (state.busy || state.resuming) return toast('请先结束当前任务');
    if (!hasBridge || !Codex.imageCreate) return toast('请在新版 Android 应用中打开图像工具');
    const items=json(Codex.channelList());
    const channels=Array.isArray(items)?items:[];
    const refs=[...new Set([source,...state.refs].filter(p=>p && /\.(png|jpe?g|webp)$/i.test(p)))];
    const initial=$('#inp').value;
    const selected=storage.getItem('art.channel') || state.channel;
    Workbench.page('图像创作',{body:
      '<div class="art-form"><label>画面描述<textarea rows="3" maxlength="24000" id="artPrompt" placeholder="描述画面，或写下希望修改的地方"></textarea></label>'+
      '<label>参考图<select id="artSource"><option value="">不使用参考图 · 生成新图</option>'+
      refs.map(p=>'<option value="'+esc(p)+'">'+esc(p.split('/').pop())+'</option>').join('')+'</select></label>'+
      '<button id="artImport">从手机添加图片</button>'+
      '<label>图片渠道<select id="artChannel">'+channels.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+(c.unlocked?'':' · 待解锁')+'</option>').join('')+'</select></label>'+
      '<button id="artManage">管理模型渠道</button>'+
      '<label>图片模型<input id="artModel" autocapitalize="off" spellcheck="false"></label>'+
      '<label>画幅<select id="artSize"><option value="auto">自动</option><option value="1024x1024">正方形 · 1:1</option><option value="1024x1536">竖图 · 2:3</option><option value="1536x1024">横图 · 3:2</option></select></label>'+
      '<p id="artInfo" class="note"></p></div>',
      foot:'<button id="artSubmit" class="art-primary">生成图片</button>'});
    const field=$('#artPrompt'), channel=$('#artChannel'), input=$('#artSource');
    field.value=prompt.trim().replace(/^\/(image|draw|生图|修图)\s*/,'');
    input.value=source || (refs.length===1?refs[0]:'');
    if (channels.some(c=>c.id===selected)) channel.value=selected;
    const active=()=>channels.find(c=>c.id===channel.value);
    function refresh() {
      const c=active();
      $('#artSubmit').textContent=!c?'添加图片渠道':!c.unlocked?'解锁渠道':input.value?'修改图片':'生成图片';
      $('#artInfo').textContent=c?'提示词'+(input.value?'和所选图片':'')+'将发给 '+c.base+'，按该渠道的 Images API 计费。':'请先添加支持 Images API 的 HTTPS 渠道和 API Key。';
    }
    channel.onchange=()=>{
      const id=active()?.model || '';
      $('#artModel').value=storage.getItem('art.model.'+channel.value) || (id.includes('image')?id:'gpt-image-1.5');
      refresh();
    };
    channel.onchange();
    input.onchange=refresh;
    function draft() {
      $('#inp').value='/image '+field.value;
      autosize(); updateSendState(); scheduleDraft();
    }
    $('#artImport').onclick=()=>{ draft(); Workbench.go('import'); };
    $('#artManage').onclick=()=>{ draft(); Workbench.go('channels'); };
    $('#artSubmit').onclick=()=>{
      const c=active(), model=$('#artModel').value.trim(), text=field.value.trim();
      if (!c) return $('#artManage').click();
      if (!c.unlocked) { draft(); return Workbench.channelDetail(c.id); }
      if (!text) return field.focus();
      if (!model) return toast('请填写图片模型 ID');
      if (state.busy || state.resuming) return toast('正在进行其他任务');
      const id=localId(), path=input.value;
      if (path && !refs.includes(path)) return toast("请重新选择参考图");
      const status=Codex.imageCreate(id,c.id,model,text,$('#artSize').value,path);
      if (status!=='started') return toast(status==='locked'?'请重新解锁渠道':'图片任务未启动，请检查渠道或稍后重试');
      try {
        storage.setItem('art.channel',c.id);
        storage.setItem('art.model.'+c.id,model);
      } catch (_) {}
      closePanel();
      if ($('#inp').value===initial && prompt===initial) $('#inp').value='';
      if (path) {
        state.refs=state.refs.filter(p=>p!==path);
        state.images=state.images.filter(p=>p!==path);
      }
      renderRef(); autosize();
      const m={role:'assistant',model,turnId:id,artJob:true,text:'',pending:true,status:path?'正在修改图片…':'正在生成图片…',startedAt:Date.now()};
      const user={role:'user',text,refs:path?[path]:[],images:path?[path]:[]};
      state.busy=true; state.acpMsg=m; state.acpTools=Object.create(null);
      state.messages.push(user,m);
      $('#hero').hidden=true;
      $('#feed').append(messageNode(user),messageNode(m));
      updateSendState(); renderSettings(); saveCurrent(); scrollBottom(true);
    };
  }
  function card(m) {
    if (!valid(m.art)) return '';
    return '<div class="art-card"><button class="art-view" data-action="artView" data-art="'+esc(m.art)+'">查看原图</button>'+
      '<div><button data-action="artSave">保存原图</button><button data-action="artEdit">继续修改</button><button data-action="artAgain">再画一张</button></div></div>';
  }
  function paint(el, jpeg) {
    const img=document.createElement('img');
    img.alt='生成的图片'; img.src='data:image/jpeg;base64,'+jpeg;
    img.onload=()=>{if(stickBottom) scrollBottom();};
    el.replaceChildren(img);
  }
  function watch(node) {
    const el=node.querySelector('[data-art]');
    if (!el || !hasBridge || !Codex.imageThumbnail) return;
    if (!observer) observer=new IntersectionObserver(entries=>{
      for (const item of entries) {
        if (!item.isIntersecting) continue;
        const target=item.target, path=target.dataset.art;
        observer.unobserve(target);
        if (thumbs.has(path)) paint(target,thumbs.get(path));
        else if (!pending.has(path)) { pending.add(path); Codex.imageThumbnail(path); }
      }
    });
    observer.observe(el);
  }
  function receive(kind,data) {
    if (kind==='thumbnail') {
      pending.delete(data.path);
      if (!data.jpeg || !valid(data.path)) return;
      if (thumbs.size>=8) thumbs.delete(thumbs.keys().next().value);
      thumbs.set(data.path,data.jpeg);
      for (const el of $$('#feed [data-art]')) if (el.dataset.art===data.path) paint(el,data.jpeg);
      return;
    }
    const m=state.acpMsg;
    if (!m?.artJob || m.turnId!==data.id) return;
    if (!valid(data.path)) return finishWithError(data.error || '图片生成失败');
    m.art=data.path; m.text='图片已保存到工作区。';
    finishTurn();
  }
  function action(key,m) {
    if (!valid(m.art)) return;
    if (key==='artView') return Workbench.previewImage(m.art);
    if (key==='artSave') {
      const result=Codex.exportOriginal(m.art);
      if (result!=='started' && result!=='starting') toast(result || '保存失败');
      return;
    }
    const prev=state.messages[state.messages.indexOf(m)-1];
    if (key==='artEdit') open(m.art,'');
    else open(prev?.images?.[0] || '',prev?.text || '');
  }
  return {open,intent,receive,action,card,watch};
})();
