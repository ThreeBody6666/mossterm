/* Keep engine-supplied choices and models from the selected channel separate. */
const Picker = (() => {
  const has = method => hasBridge && typeof Codex[method] === 'function';
  const names = {codex:'Codex',antigravity:'Antigravity',direct:'纯聊天'};
  const reasonNames = {minimal:'极低',light:'轻量',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高',ultra:'极致',auto:'自动',none:'关闭'};
  const modeOptionIds = ['mode', 'approval_mode', 'approval_policy', 'permission_mode', 'review_mode', 'sandbox_mode'];
  let requested = '', switching = '', login = null, error = '', composing = false, pendingModel='', pinnedOnly=false;
  const label = () => names[state.engine] || names.codex;
  const anti = () => state.engine === 'antigravity';
  const direct = () => state.engine === 'direct';
  const hasDirect = () => has('openChannel') && has('directPrompt') && has('channelList');
  function option(key) {
    const exact = ACP.options.find(c=>c?.id===key);
    if (exact) return exact;
    return ACP.options.find(c=>typeof c?.id==='string' && (
      key==='model' ? c.category==='model' :
      key==='reasoning_effort' ? (c.category==='thought_level' || ['thought_level','reasoningEffort','thinking_level'].includes(c.id)) :
      key==='mode' && (c.category==='mode' || modeOptionIds.includes(c.id))
    ));
  }
  function choices(key) {
    const raw = option(key)?.options;
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    return raw.flatMap(o=>Array.isArray(o?.options) ? o.options : [o]).filter(o=>{
      if (typeof o?.value!=='string' || !o.value || seen.has(o.value)) return false;
      seen.add(o.value); return true;
    });
  }
  const modelName = o => typeof o?.name==='string' && o.name.trim() ? o.name.trim() : o?.value || '';
  const reasonName = o => Object.prototype.hasOwnProperty.call(reasonNames,o?.value) ? reasonNames[o.value] : modelName(o);
  function title(key) {
    const value=modelValue(key);
    const match=choices(key).find(o=>o.value===value);
    return !match || state.channel ? value : key==='reasoning_effort' ? reasonName(match) : modelName(match);
  }
  function canSet() {
    return !state.channel && !state.readOnly && !state.busy && !state.resuming && !ACP.configPending &&
      ACP.phase==='ready' && ACP.mode==='native' && (has('acpConfigure') || has('acpSetConfig'));
  }
  function set(key,value) {
    if (!canSet() || value===modelValue(key) || !choices(key).some(o=>o.value===value)) return;
    requested=value; error=''; setConfig(key,value);
  }
  const safe = s=>esc(String(s||''));
  const needsLogin = () => ACP.phase==='auth' || (ACP.auth==='logged_out' && !['starting','error'].includes(ACP.phase));
  function messageCard() {
    let title, description, action='';
    if (state.channel) {
      title=modelValue('model');description=Workbench.profile()?.name || '渠道已移除';action=Workbench.profile()?'测试连接与拉取模型':'管理渠道';
    } else if (needsLogin()) {
      title='登录'+label()+'后查看模型';description=anti()?'使用独立的 Google 授权。':'使用应用内的 Codex 账号。';action='去登录';
    } else if (ACP.phase==='starting') {
      title='正在连接'+label()+'…'; description='连接成功后，这里会显示可用模型。';
    } else if (hasBridge && ACP.phase==='error') {
      title=label()+' 连接失败'; description=$('#engineDetail').textContent; action=appInfo.runtimeIssue?'查看本机状态':'重新连接';
    } else if (ACP.phase==='ready') {
      title='当前会话未提供模型列表';description='可以在引擎设置中检查连接或切换引擎。';action='切换引擎';
    } else if (hasBridge) {
      title='尚未连接'+label();description='连接后即可查看可用模型。'; action='连接引擎';
    } else {
      title='浏览器预览';description='请在应用中连接引擎后查看模型。';
    }
    return '<div class="pick-empty">'+icon('model')+'<b>'+safe(title)+'</b><p>'+safe(description)+'</p>'+
      (action?'<button class="action" data-fix>'+action+'</button>':'')+'</div>';
  }
  // Keep the native range mounted so a progress update cannot interrupt a drag.
  function drawEffort(steps, strength) {
    const bar=$('#reasonBar'), track=$('#effortTrack'), range=$('#effortRange'), level=$('#effortLevel');
    const selected=steps.findIndex(o=>o.value===strength);
    const enabled=state.engine==='codex' && steps.length>1 && selected>=0;
    bar.classList.toggle('codex-effort',enabled);
    level.hidden=track.hidden=!enabled;
    if (!enabled) return;
    const marks=$('#effortMarks');
    if (marks.childElementCount!==steps.length) marks.innerHTML='<i></i>'.repeat(steps.length);
    track.style.setProperty('--effort-steps',steps.length);
    const pending=ACP.configPending;
    const target=pending?.id==='reasoning_effort' ? steps.findIndex(o=>o.value===pending.value) : -1;
    range.max=String(steps.length-1);
    range.disabled=!canSet();
    function preview(index) {
      const step=steps[index];
      if (!step) return;
      range.value=String(index);
      const label=reasonName(step);
      level.textContent=label;
      range.setAttribute('aria-valuetext',label);
      track.style.setProperty('--progress',index/(steps.length-1));
      $$('#reasonList button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
      [...marks.children].forEach((mark,i)=>mark.classList.toggle('filled',i<index));
    }
    range.oninput=()=>preview(range.valueAsNumber);
    range.onchange=()=>{
      const step=steps[range.valueAsNumber];
      if (step) set('reasoning_effort',step.value);
    };
    range.onpointercancel=()=>preview(selected);
    if (range.disabled || !range.matches(':active')) preview(target<0?selected:target);
    else preview(range.valueAsNumber);
  }
  function drawModels(reset=false) {
    if (panel!=='modelPicker') return;
    const input=$('#modelQuery'), list=$('#modelList'), reason=$('#reasonList');
    const provider=state.channel && has('openChannel') && Workbench.profile();
    const models=provider?Workbench.channelModels(provider.id):state.channel?[]:choices('model'), reasons=state.channel?[]:choices('reasoning_effort');
    const current=modelValue('model'), strength=modelValue('reasoning_effort');
    const q=input.value.trim().toLowerCase();
    const busy=state.busy || state.resuming || !!ACP.configPending;
    const blocked=(provider?!busy:canSet())?'':' disabled';
    const showPins=!!provider && models.length>1 && models.some(o=>o.pinned);
    if (!showPins) pinnedOnly=false;
    $('#pinnedOnly').hidden=!showPins;
    $('#pinnedOnly').setAttribute('aria-pressed',String(pinnedOnly));
    const sliderPlugin = anti() && !provider && typeof Plugins !== 'undefined' && Plugins.isEnabled('effortSlider');
    const grouped = sliderPlugin ? Plugins.groupAntigravityModels(models, current) : null;
    const displayModels = grouped ? grouped.items : models.map(m => ({ model: m, grouped: false, variants: null, selected: m.value === (pendingModel || current) }));
    const matches=entry=>{
      const o=entry.model;
      const pool=entry.variants ? [o,...entry.variants] : [o];
      return (!pinnedOnly || o.pinned) && (!q || pool.some(m=>[m.name,m.value,m.description,m.pinned?'收藏':''].some(s=>typeof s==='string' && s.toLowerCase().includes(q))));
    };
    if (pendingModel && !models.some(m=>m.value===pendingModel && matches({model:m}))) pendingModel='';
    $('#providerTools').hidden=!provider;
    $('#switchProviderModel').hidden=!pendingModel;
    $('#switchProviderModel').disabled=!!busy;
    const target=direct()?'纯聊天':'编程对话';
    $('#switchProviderModel').textContent=provider?.unlocked?'新建'+target:'输入密钥后新建';
    $('#refreshProvider').hidden=!!pendingModel;
    $('#manageProvider span').textContent='渠道详情';
    $('#modelQuery').placeholder=provider?'搜索模型 ID':'搜索名称、型号或说明';
    const prevY=reset?0:list.scrollTop, prevX=reason.scrollLeft;
    const focus=document.activeElement;
    const focusGroup=list.contains(focus)?list:reason.contains(focus)?reason:null;
    $('#modelPicker').classList.toggle('short-list',models.length>0 && models.length<6);
    $('#modelPicker').classList.toggle('custom-models',!!provider);
    $('#pickerEngine').setAttribute('aria-label','切换对话引擎，当前为'+label());
    $('#pickerEngine span').textContent=label();
    $('#modelSearch').hidden=!models.length || (!!provider && models.length===1);
    let count=0;
    const rows=displayModels.map((entry,i)=>{
      if (!matches(entry)) return '';
      const o=entry.model;
      const active=entry.grouped ? entry.selected : o.value===(pendingModel||current);
      const wait=ACP.configPending?.id==='model' && (entry.grouped ? entry.variants.some(v=>v.value===requested) : requested===o.value);
      if (provider) {
        count++;
        const meta=o.value===current?(o.description==='渠道默认'?'当前使用 · 渠道默认':'当前使用'):o.description;
        return '<div class="provider-choice'+(active?' selected':'')+'"><button class="model-option" data-profile-model="'+safe(o.value)+'" aria-pressed="'+active+'"'+blocked+'>'+
          '<span><b>'+safe(o.value)+'</b>'+(meta?'<small>'+safe(meta)+'</small>':'')+'</span>'+
          (active?'<i class="selected-tick">'+icon('check')+'</i>':'')+'</button>'+
          '<button class="icon pin-model" aria-label="'+(o.pinned?'取消收藏 ':'收藏 ')+safe(o.value)+'" data-pin="'+safe(o.value)+'" aria-pressed="'+o.pinned+'">'+icon('star')+'</button></div>';
      }
      const desc=typeof o.description==='string' && o.description!==o.name && o.description!==o.value ? o.description : '';
      const qBadge=typeof Plugins !== 'undefined' ? Plugins.matchModelQuota(modelName(o), o.value) : null;
      const tierTag=entry.grouped ? '<span class="model-tier-tag">'+o._variantCount+' 档可调</span>' : '';
      count++;
      return '<button data-i="'+i+'" data-value="'+safe(o.value)+'" title="'+safe(o.value)+'" class="model-option'+(active?' selected':'')+'" aria-pressed="'+active+'"'+blocked+'>'+
        '<span><b>'+safe(modelName(o))+tierTag+'</b>'+(desc?'<small>'+safe(desc)+'</small>':'')+'</span>'+
        (qBadge?'<span class="model-quota '+qBadge.cls+'">'+qBadge.rem+'%</span>':'')+
        (wait?'<i class="spin" aria-label="正在应用"></i>':active?'<i class="selected-tick">'+icon('check')+'</i>':'')+'</button>';
    });
    const totalCount = displayModels.length;
    $('#modelCount').textContent=q || pinnedOnly ? count+' / '+totalCount : totalCount+' 个';
    const selected=displayModels.findIndex(e=>e.grouped ? e.selected : e.model.value===current);
    if (!q && selected>0) rows.unshift(rows.splice(selected,1)[0]);
    list.innerHTML=!models.length ? messageCard() : !count ? '<div class="pick-empty"><b>没有找到匹配的模型</b><button class="link" data-reset>清空搜索</button></div>' : rows.join('');
    list.scrollTop=prevY;
    const effortInfo = sliderPlugin ? Plugins.resolveEffort() : null;
    if (sliderPlugin && (effortInfo.kind === 'variant' || effortInfo.kind === 'config' || effortInfo.kind === 'locked')) {
      $('#reasonBar').hidden = false;
      reason.classList.add('prism-slider-host');
      if (!Plugins.syncSliderDom(reason, effortInfo, !canSet())) {
        reason.innerHTML = Plugins.buildSliderHtml(effortInfo, 'pickerEffort', !canSet());
      }
      Plugins.wireSlider(reason, effortInfo);
    } else {
      reason.classList.remove('prism-slider-host');
      $('#reasonBar').hidden=!reasons.length;
      reason.innerHTML=reasons.map(o=>'<button data-value="'+safe(o.value)+'" aria-pressed="'+(o.value===strength)+'" title="'+safe(o.description||o.name||o.value)+'"'+blocked+'>'+safe(reasonName(o))+'</button>').join('');
      reason.scrollLeft=prevX;
    }
    drawEffort(reasons,strength);
    const key=focusGroup && ['value','pin','profileModel'].find(k=>focus.dataset[k]);
    if (key) {
      const replacement=$$('button',focusGroup).find(b=>b.dataset[key]===focus.dataset[key]);
      if (replacement && !replacement.disabled)replacement.focus({preventScroll:true});
    }
    const status=$('#pickerStatus');
    status.dataset.error=error?'1':'0';
    status.textContent=error || (ACP.configPending?'正在应用设置…':state.busy?'本轮结束后可以切换模型':provider?
      (pendingModel?(provider.unlocked?'':'先输入密钥，')+'用'+(pendingModel.length>22?'所选模型':' '+pendingModel+' ')+'新建'+target+'，保留原对话和草稿。':
        provider.name+' · '+(models.length===1?'可拉取模型，或在「渠道详情」手填模型 ID':'点星标收藏，换模型会新建对话')):models.length && !canSet()?'当前连接暂时无法切换配置':'');
    list.setAttribute('aria-busy',String(!!ACP.configPending));
    const signIn=$('#modelList [data-fix]');
    if (signIn && signingIn()) { signIn.textContent=progressLabel();signIn.disabled=true; }
  }
  function models(focusReason=false) {
    $('#modelQuery').value=''; composing=false; error=''; pendingModel=''; pinnedOnly=false; showPanel('modelPicker');
    drawModels(true);
    if (focusReason===true) $('#effortTrack:not([hidden]) input, #reasonList [aria-pressed=true]')?.focus({preventScroll:true});
    showStrength();
  }
  function showStrength() {
    const item=$('#reasonList [aria-pressed=true]');
    if(item && !$('#reasonBar').hidden) item.scrollIntoView({inline:'nearest',block:'nearest'});
  }
  function complete(problem) {
    error=problem||''; requested='';drawModels(!problem); if(panel==='modelPicker')showStrength();
  }
  function engines() {
    switching=''; showPanel('enginePicker'); drawEngines();
  }
  function drawEngines() {
    if (panel!=='enginePicker')return;
    const ok=has('acpEngine'), current=state.engine;
    const blocked=state.busy || state.resuming || !!login || ACP.configPending;
    for (const b of $$('#engineChoices button')) {
      const id=b.dataset.engine;
      if (id==='direct') b.hidden=!hasDirect();
      b.setAttribute('aria-pressed',String(id===(switching||current)));
      b.disabled=(id!==current && blocked) || (!ok && id==='antigravity');
    }
    $('#codexSource').textContent=state.channel && !direct() ? Workbench.profile()?.name || '自定义渠道' : 'Codex 账号';
    $('#directSource').textContent=direct()?modelValue('model'):'直连自定义模型商，仅发送文字';
    $('#engineChannels').hidden=!has('channelList');
    $('#engineApply').hidden=!switching;
    $('#engineApply').disabled=!!blocked;
    $('#engineApply').textContent=switching?'新建'+names[switching]+'对话':'';
    $('#engineHint').textContent=blocked?'请等待当前任务完成再切换引擎。':!ok?'此版本暂不支持 Antigravity，请使用新版 Android 应用。':
      switching==='antigravity' ? 'Antigravity 使用独立账号和工具权限。新对话不载入 Codex 的渠道、只读设置或聊天内容。' :
      switching==='codex'?'将使用 Codex 默认账号，在 '+state.cwd+' 新建编程对话。原有记录和草稿会保留。':'切换会新建对话，原有记录和草稿会保留。';
  }
  function change(id) {
    if (!Object.prototype.hasOwnProperty.call(names,id) || !canSwitch() || state.resuming || ACP.configPending || login) return;
    if (id===state.engine) { if(switching){switching='';drawEngines();}else closePanel(); return; }
    if (id==='direct') {
      if (!hasDirect()) return;
      return state.channel && Workbench.profile() ? Workbench.channelDetail(state.channel,modelValue('model'),'direct') : Workbench.go('direct');
    }
    if(id==='antigravity' && !has('acpEngine'))return;
    if ((state.channel || (id==='antigravity' && state.restricted)) && switching!==id) {
      switching=id; drawEngines(); return;
    }
    newSession(state.cwd,'',false,id);
  }
  const signingIn=()=>!!login && anti() && login.epoch===conversationEpoch && login.connection===ACP.connectionId;
  const progressLabel=()=>login?.checkOnly?'正在检查…':'登录中…';
  function signIn(checkOnly=false) {
    if (!anti()) return openTerminal(checkOnly?'check':'login');
    if (!has('antigravityLogin'))return toast('此版本缺少 Antigravity 登录功能');
    if (login || state.busy || state.resuming || ACP.phase==='starting')return toast('请等待当前操作完成');
    try {
      const result=Codex.antigravityLogin(!!checkOnly);
      if (result==='started') {
        login={epoch:conversationEpoch,connection:ACP.connectionId,id:state.id,cwd:state.cwd,checkOnly:!!checkOnly};
        renderSettings();
      }
      else toast(result==='busy'?'登录窗口已打开':'请先等待 Ubuntu 运行时就绪');
    } catch (_) {toast('无法启动 Antigravity 登录');}
  }
  function result(data) {
    if (!login || !!data.checkOnly!==login.checkOnly) return;
    const current=login, info=nativeState();
    const valid=signingIn() && current.cwd===state.cwd && (!current.id || current.id===state.id) &&
      matchesProject(info) && current.connection===info.connectionId && (!info.localId || info.localId===state.id);
    login=null;
    if (!valid || data.cancelled) { renderSettings(); return; }
    if (data.ok) {
      ACP.auth='logged_in';toast('Antigravity 已登录');
      if (!state.busy && (!current.checkOnly || ACP.phase==='auth'))reconnect();
    } else {
      if (current.checkOnly || ACP.auth!=='logged_in') ACP.auth='logged_out';
      toast(data.error||'尚未登录 Antigravity');
    }
    renderSettings();
  }
  function bind() {
    $('#modelSelect').onclick=$('#btnModel').onclick=()=>models();
    $('#reasonSelect').onclick=()=>models(true);
    $('#modelClose').onclick=$('#engineClose').onclick=closePanel;
    $('#enginePrefs').onclick=$('#modelPrefs').onclick=openSettings;
    $('#pickerEngine').onclick=$('#btnEngine').onclick=$('#engineSelect').onclick=engines;
    $('#engineChannels').onclick=()=>Workbench.go('channels');
    $('#manageProvider').onclick=()=>Workbench.channelDetail(state.channel,pendingModel || modelValue('model'),state.engine);
    $('#refreshProvider').onclick=()=>{
      Workbench.channelDetail(state.channel,modelValue('model'),state.engine);
      $('#fetchModels')?.click();
    };
    $('#switchProviderModel').onclick=()=>{
      if (!pendingModel || !state.channel || !canSwitch() || state.resuming) return;
      if (!Workbench.profile()?.unlocked) return Workbench.channelDetail(state.channel,pendingModel,state.engine);
      newSession(state.cwd,state.channel,state.restricted,state.engine,pendingModel);
    };
    $('#engineChoices').onclick=e=>{
      const b=e.target.closest('button[data-engine]'); if(b && !b.disabled) change(b.dataset.engine);
    };
    $('#engineApply').onclick=()=>change(switching);
    const query=$('#modelQuery');
    $('#pinnedOnly').onclick=()=>{pinnedOnly=!pinnedOnly;drawModels(true);};
    query.addEventListener('compositionstart',()=>{composing=true;});
    query.addEventListener('compositionend',()=>{composing=false;drawModels(true);});
    query.oninput=e=>{if (!e.isComposing && !composing)drawModels(true);};
    query.onkeydown=e=>{
      if(composing || e.isComposing || e.keyCode===229)return;
      if (e.key==='Escape' && query.value) {e.preventDefault();query.value='';drawModels(true);}
      else if(e.key==='ArrowDown') { e.preventDefault();$('#modelList button:enabled')?.focus(); }
    };
    $('#modelList').onclick=e=>{
      const b=e.target.closest('button'); if (!b || b.disabled)return;
      if(b.dataset.reset!==undefined) {query.value='';pinnedOnly=false;drawModels(true);query.focus({preventScroll:true});return;}
      if (b.dataset.pin) {
        if (Workbench.pinModel(state.channel,b.dataset.pin)) drawModels();
        return;
      }
      if (b.dataset.profileModel) {
        pendingModel=b.dataset.profileModel===modelValue('model')?'':b.dataset.profileModel;
        drawModels();
        return;
      }
      if(b.dataset.fix!==undefined) {
        if(state.channel)return Workbench.channelDetail(state.channel);
        if(needsLogin())return signIn();
        if(ACP.phase==='ready')return engines();
        if(appInfo.runtimeIssue)return LocalEngine.open(models);
        return reconnect();
      }
      set('model',b.dataset.value);
    };
    $('#reasonList').onclick=e=>{const b=e.target.closest('button[data-value]');if(b && !b.disabled && !b.dataset.stepValue)set('reasoning_effort',b.dataset.value);};
  }
  function refresh() {
    drawModels(); drawEngines();
    if (typeof Plugins !== 'undefined') Plugins.refreshAll(true);
    const active=signingIn();
    $('#btnLogin').disabled=active;
    $('#btnRetry').disabled=active;
    if (active) {
      $('#btnLogin').textContent=progressLabel();
      if (ACP.phase==='auth')$('#btnRetry').textContent=progressLabel();
    } else if(ACP.phase==='auth' && anti())$('#btnRetry').textContent='去登录';
  }
  return {bind,models,engines,label,option,choices,title,anti,direct,hasDirect,refresh,complete,canSet,signIn,result};
})();
