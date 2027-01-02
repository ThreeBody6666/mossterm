/* Keep engine-supplied choices and models from the selected channel separate. */
const Picker = (() => {
  const has = method => hasBridge && typeof Codex[method] === 'function';
  const names = {codex:'Codex',antigravity:'Antigravity',direct:'纯聊天'};
  const reasonNames = {minimal:'极低',light:'轻量',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高',ultra:'Ultra',persistent:'持续模式',auto:'自动',none:'关闭'};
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
  function compactModelTitle() {
    const spec = effortSpec();
    if (spec && spec.key === 'model' && spec.modelName) return spec.modelName;
    return title('model');
  }
  function effortTitle() {
    const spec = effortSpec();
    if (spec) {
      const match = spec.options.find(o => o.value === spec.current);
      if (match) {
        const lv = spec.levelOf(match);
        return Object.prototype.hasOwnProperty.call(reasonNames, lv) ? reasonNames[lv] : reasonName(match);
      }
    }
    return title('reasoning_effort');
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
  // Both Codex (reasoning_effort) and Antigravity (grouped model variants or reasoning_effort)
  // share the same compact pine-green floating effort popover.
  let modelView = 'list', effortDrag = null, restoreRangeFocus = false;
  function cancelDrag() {
    clearTimeout(effortDrag?.timer);
    effortDrag = null;
    const track = $('#effortTrack');
    delete track.dataset.dragging;
    delete track.dataset.holding;
    track.style.removeProperty('--pull');
  }
  function effortSpec() {
    if (state.channel || direct() || ACP.phase !== 'ready') return null;
    if (anti() && typeof Plugins !== 'undefined' && Plugins.isEnabled('effortSlider')) {
      const grouped = Plugins.groupAntigravityModels(choices('model'), modelValue('model'));
      if (grouped.activeGroup && grouped.activeGroup.variants.length >= 2) {
        const cur = modelValue('model');
        const options = grouped.activeGroup.variants.map(v => ({
          value: v.value,
          tier: v.tier,
          name: Object.prototype.hasOwnProperty.call(reasonNames, v.tier) ? reasonNames[v.tier] : modelName(v),
        }));
        if (options.filter(o => o.tier !== 'persistent').length > 1 && options.some(o => o.value === cur)) {
          return {
            key: 'model',
            modelKey: grouped.activeGroup.model.name,
            modelName: grouped.activeGroup.model.name,
            current: cur,
            options,
            levelOf: o => o.tier,
          };
        }
      }
    }
    const steps = choices('reasoning_effort');
    const cur = modelValue('reasoning_effort');
    if (steps.filter(o => o.value !== 'persistent').length > 1 && steps.some(step => step.value === cur)) {
      return {
        key: 'reasoning_effort',
        modelKey: modelValue('model'),
        modelName: title('model') || '选择模型',
        current: cur,
        options: steps,
        levelOf: o => o.value,
      };
    }
    return null;
  }
  function supportsEffort() {
    return !!effortSpec();
  }
  function positionEffort() {
    const picker = $('#modelPicker');
    if (panel !== 'modelPicker' || !picker.classList.contains('quick-effort')) return;
    const composer = $('#composer').getBoundingClientRect();
    const anchor = $('#btnModel').getBoundingClientRect();
    // Use the composer edge, even when a hardware keyboard or large draft changes its height.
    picker.style.setProperty('--anchor-x', (anchor.left + anchor.width / 2) + 'px');
    picker.style.setProperty('--anchor-bottom', (innerHeight - composer.top + 9) + 'px');
    picker.style.setProperty('--pivot', (anchor.left + anchor.width/2 - picker.offsetLeft) + 'px');
  }
  function setModelView(view) {
    const picker = $('#modelPicker');
    cancelDrag();
    restoreRangeFocus = false;
    modelView = view;
    const quick = view === 'quick';
    picker.classList.toggle('quick-effort',quick);
    picker.setAttribute('aria-labelledby',quick ? 'effortModel' : 'modelHeading');
    $('#pickerBack').hidden = view !== 'browse';
    $('#effortModel').hidden = !quick;
    $('#modelQuery').value = '';
    composing = false;
    picker.scrollTop = 0;
    if (panel === 'modelPicker') scheduleChrome();
  }
  function browseModels() {
    setModelView('browse');
    drawModels(true);
    revealView($('#modelList'));
    $('#pickerBack').focus({preventScroll:true});
  }
  function back() {
    if (panel === 'enginePicker' && switching) {
      const button = $('#engineChoices [aria-pressed=true]');
      switching = '';
      drawEngines();
      button?.focus({preventScroll:true});
      return true;
    }
    if (panel !== 'modelPicker') return false;
    if ($('#modelQuery').value) {
      $('#modelQuery').value = '';
      drawModels(true);
      return true;
    }
    if (modelView !== 'browse' || !supportsEffort()) return false;
    setModelView('quick');
    drawModels(true);
    revealView($('#reasonBar'),true);
    $('#effortModel').focus({preventScroll:true});
    return true;
  }

  // Build lightweight GPU-composited sparkle layers once.
  function prepareLights(level) {
    const orbit = level === 'persistent';
    if (!orbit && level !== 'ultra') return;
    const host = $(orbit ? '#effortOrbit' : '#effortStars');
    if (host.childElementCount) return;
    const dots = document.createDocumentFragment();
    const count = orbit ? 14 : 12;
    for (let i=0; i<count; i++) {
      const dot = document.createElement('i');
      const layer = i % 3;
      const period = orbit ? (3.2 + (i % 5) * .55) : [2.6,2.0,1.6][layer];
      const phase = orbit ? -period * i / count : [-.6,-2.4,-1.1][layer];
      dot.style.setProperty('--period',period+'s');
      dot.style.setProperty('--phase',phase+'s');
      dot.style.setProperty('--size',(.7 + layer*.2)+'px');
      dot.style.left = (6 + i * (88 / Math.max(1, count - 1))) + '%';
      dot.style.top = (50 + (orbit ? 22 : 24) * Math.sin(2.1 * i + 0.5)) + '%';
      dot.style.opacity = [.55,.78,.92][layer];
      dots.append(dot);
    }
    host.append(dots);
  }

  function showLevel(level, gesture) {
    const bar = $('#reasonBar'), track = $('#effortTrack'), burst = $('#effortBurst');
    if (bar.dataset.level === level) return;
    if (gesture && effortDrag) touchFeedback(true);
    bar.dataset.level = level;
    track.toggleAttribute('data-lit',level === 'ultra' || level === 'persistent');
    burst.replaceChildren();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    prepareLights(level);
    if (gesture && level === 'ultra') {
      const dots = document.createDocumentFragment();
      for (let i=0; i<16; i++) {
        const dot = document.createElement('i');
        const angle = i * Math.PI / 6 - 1.65 + (i>=12 ? .35 : 0);
        const radius = i<12 ? 32 + 4*Math.sin(i*2) : 22;
        dot.style.setProperty('--dx',Math.cos(angle)*radius+'px');
        dot.style.setProperty('--dy',Math.sin(angle)*radius+'px');
        dot.style.animationDelay = (i*8 % 19)+'ms';
        dots.append(dot);
      }
      burst.replaceChildren(dots);
    }
  }

  // A stable native range handles touch, keyboard and assistive technologies.
  let lastEffort = null;
  function drawEffort() {
    const spec = effortSpec();
    const infinity = $('#effortInfinity');
    const bar = $('#reasonBar'), track = $('#effortTrack'), range = $('#effortRange');
    const enabled = !!spec;
    const quick = modelView === 'quick';
    bar.classList.toggle('codex-effort',enabled);
    if (enabled) bar.hidden = modelView === 'browse';
    track.hidden = !enabled;
    if (!enabled) {
      infinity.hidden = true;
      bar.classList.remove('has-infinity');
      delete bar.dataset.level;
      track.removeAttribute('data-lit');
      $('#reasonTitle').textContent = '思考强度';
      cancelDrag();
      return;
    }
    const levelOf = spec.levelOf;
    const persistent = spec.options.find(o => levelOf(o) === 'persistent');
    const steps = spec.options.filter(o => o !== persistent);
    const strength = spec.current;
    const modelKey = spec.modelKey;
    if (steps.some(o => o.value === strength)) lastEffort = {model: modelKey, strength};
    const previous = lastEffort?.model === modelKey ? lastEffort.strength : (steps.find(o => levelOf(o) === 'high')?.value || steps[0].value);
    const selected = Math.max(0,steps.findIndex(o => o.value === previous));
    infinity.hidden = !persistent;
    bar.classList.toggle('has-infinity',!infinity.hidden);
    const marks = $('#effortMarks');
    if (marks.childElementCount !== steps.length) marks.innerHTML = '<i></i>'.repeat(steps.length);
    const pending = ACP.configPending;
    const current = pending?.id === spec.key ? pending.value : strength;
    const continuous = persistent && current === persistent.value;
    const target = steps.findIndex(o => o.value === current);
    infinity.disabled = !canSet();
    infinity.onclick = () => {
      if (!infinity.hidden && !effortDrag) set(spec.key, continuous ? steps[selected].value : persistent.value);
    };
    const currentName = spec.modelName || '选择模型';
    $('#effortName').textContent = currentName;
    $('#effortModel').title = '切换模型 · ' + currentName;
    range.max = String(steps.length - 1);
    if (target >= 0 && document.activeElement === range) restoreRangeFocus = true;
    range.disabled = !canSet();
    if (range.disabled) cancelDrag();
    if (restoreRangeFocus && !pending) {
      if (!range.disabled && document.activeElement === document.body) range.focus({preventScroll:true});
      restoreRangeFocus = false;
    }
    function stepLabel(step) {
      const lv = levelOf(step);
      return Object.prototype.hasOwnProperty.call(reasonNames, lv) ? reasonNames[lv] : reasonName(step);
    }
    function preview(index, active = false, gesture = false) {
      const step = active ? persistent : steps[index];
      if (!step) return;
      const label = stepLabel(step);
      showLevel(levelOf(step),gesture);
      infinity.setAttribute('aria-pressed',String(!!active));
      range.value = String(index);
      $('#effortLevel').textContent = label;
      $('#effortModel').setAttribute('aria-label','选择模型，当前为' + currentName + '，思考强度' + label);
      $('#reasonTitle').textContent = quick ? '思考强度' : '思考强度 · ' + label;
      range.setAttribute('aria-valuetext',label);
      if (!track.hasAttribute('data-dragging')) track.style.setProperty('--progress',index / (steps.length - 1));
      [...marks.children].forEach((mark,i) => mark.classList.toggle('filled',i < index));
    }
    // Capture the full rail on models with a separate persistent endpoint.
    // The native range remains keyboard accessible and keeps the engine's IDs.
    const last = steps.length - 1;
    const holdMs = 1000;
    function move(e) {
      const d = effortDrag;
      if (!d || d.pointer !== e.pointerId) return;
      const delta = e.clientX - d.start;
      if (d.button && delta > -15 && !d.moved) return;
      if (Math.abs(delta) >= 3) d.moved = true;
      if (d.moved && !d.locked) track.dataset.dragging = '';
      const offset = e.clientX - d.left;
      const progress = Math.max(0,Math.min(1,offset/d.width));
      const extra = offset - d.width;
      if (extra <= d.threshold - 7) {
        clearTimeout(d.timer);
        d.timer = null;
        d.locked = false;
        delete track.dataset.holding;
      } else if (extra >= d.threshold && !d.timer && !d.button) {
        track.dataset.holding = '';
        d.timer = setTimeout(() => {
          if (d !== effortDrag || panel !== 'modelPicker' || !canSet() || document.hidden) return;
          d.locked = true;
          touchFeedback();
          delete track.dataset.holding;
          delete track.dataset.dragging;
          preview(last,true);
        },holdMs);
      }
      if (d.locked) return;
      const pull = Math.max(0,Math.min(1,extra/d.threshold));
      track.style.setProperty('--pull',26*pull*(1-.44*pull)+'px');
      track.style.setProperty('--progress',progress);
      preview(Math.round(progress*last),false,true);
    }
    track.onpointerdown = e => {
      if (!persistent || range.disabled || !e.isPrimary || e.button !== 0 || effortDrag) return;
      const button = infinity.contains(e.target);
      if (button && !continuous) return;
      const rect = range.getBoundingClientRect();
      const thumb = parseFloat(getComputedStyle(track).getPropertyValue('--thumb'));
      const width = rect.width - thumb, left = rect.left + thumb/2;
      const delta = e.clientX - left - width*range.valueAsNumber/last;
      if (width <= 0) return;
      // On touch screens the infinity icon itself must be reachable as the target.
      const threshold = Math.min(80,track.clientWidth - rect.width);
      effortDrag = {pointer:e.pointerId,start:e.clientX,button,width,threshold,
        left:left + (!button && !continuous && Math.abs(delta)<thumb/2 ? delta : 0)};
      track.style.setProperty('--hold',holdMs+'ms');
      track.setPointerCapture(e.pointerId);
      e.preventDefault();
      move(e);
    };
    track.onpointermove = persistent ? move : null;
    track.onpointerup = e => {
      const d = effortDrag;
      if (!persistent || !d || d.pointer !== e.pointerId) return;
      const index = d.button && !d.moved ? selected : range.valueAsNumber;
      cancelDrag();
      preview(index,d.locked);
      set(spec.key,d.locked ? persistent.value : steps[index].value);
    };
    track.onpointercancel = track.onlostpointercapture = e => {
      if (!persistent || effortDrag?.pointer !== e.pointerId) return;
      cancelDrag();
      preview(selected,continuous);
    };
    // The native range owns the discrete value, keyboard steps and final change.
    // Only the paint follows the pointer between stops.
    range.onpointerdown = e => {
      if (persistent || range.disabled || !e.isPrimary || e.button !== 0) return;
      const rect = range.getBoundingClientRect();
      const thumb = parseFloat(getComputedStyle(track).getPropertyValue('--thumb'));
      const width = rect.width - thumb;
      if (width <= 0) return;
      const left = rect.left + thumb / 2;
      const delta = e.clientX - left - width * range.valueAsNumber / (steps.length - 1);
      effortDrag = {pointer:e.pointerId, start:e.clientX, width, left:left + (Math.abs(delta) < thumb / 2 ? delta : 0)};
    };
    range.onpointermove = e => {
      const d = effortDrag;
      if (!d || d.pointer !== e.pointerId || (!track.hasAttribute('data-dragging') && Math.abs(e.clientX-d.start)<3)) return;
      track.dataset.dragging = '';
      track.style.setProperty('--progress',Math.max(0,Math.min(1,(e.clientX-d.left)/d.width)));
    };
    range.onpointerup = range.onlostpointercapture = e => {
      if (effortDrag?.pointer !== e.pointerId) return;
      cancelDrag();
      preview(range.valueAsNumber,continuous && range.valueAsNumber === selected);
    };
    range.onpointercancel = e => {
      if (effortDrag?.pointer !== e.pointerId) return;
      cancelDrag();
      preview(selected,continuous);
    };
    range.oninput = () => preview(range.valueAsNumber,false,true);
    range.onchange = () => {
      cancelDrag();
      const step = steps[range.valueAsNumber];
      if (step && panel === 'modelPicker' && !track.hidden && !bar.hidden && !range.disabled) set(spec.key,step.value);
    };
    preview(effortDrag ? range.valueAsNumber : target < 0 ? selected : target, effortDrag ? effortDrag.locked : continuous);
    positionEffort();
  }
  function drawModels(reset=false) {
    if (panel!=='modelPicker') return;
    const input=$('#modelQuery'), list=$('#modelList'), reason=$('#reasonList');
    if (modelView !== 'list' && !supportsEffort()) setModelView('list');
    if (modelView === 'quick') {
      $('#providerTools').hidden = true;
      $('#reasonBar').hidden = false;
      $('#modelPicker').classList.remove('short-list','custom-models');
      const status=$('#pickerStatus');
      status.dataset.error=error?'1':'0';
      status.textContent=error || (state.busy?'本轮结束后可以调整思考强度':
        !canSet() && !ACP.configPending?'当前连接暂时无法切换配置':'');
      $('#effortTrack').setAttribute('aria-busy',String(!!ACP.configPending));
      drawEffort();
      return;
    }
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
    $('#modelPicker').classList.toggle('short-list',models.length>0 && models.length<=8);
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
    const unifiedEffort = supportsEffort();
    $('#reasonBar').hidden = unifiedEffort ? (modelView === 'browse') : !reasons.length;
    reason.innerHTML = unifiedEffort ? '' : reasons.map(o=>'<button data-value="'+safe(o.value)+'" aria-pressed="'+(o.value===strength)+'" title="'+safe(o.description||o.name||o.value)+'"'+blocked+'>'+safe(reasonName(o))+'</button>').join('');
    reason.scrollLeft=prevX;
    drawEffort();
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
    error = ''; pendingModel = ''; pinnedOnly = false;
    const quick = focusReason === true && supportsEffort();
    setModelView(quick ? 'quick' : 'list');
    showPanel('modelPicker');
    drawModels(true);
    if (quick) $('#effortModel').focus({preventScroll:true});
    else if (focusReason === true) $('#reasonList [aria-pressed=true]')?.focus({preventScroll:true});
    showStrength();
  }
  function showStrength() {
    const item=$('#reasonList [aria-pressed=true]');
    if(item && !$('#reasonBar').hidden) item.scrollIntoView({inline:'nearest',block:'nearest'});
  }
  function complete(problem) {
    const returnToEffort = panel === 'modelPicker' && modelView === 'browse' && requested &&
      !problem && requested === modelValue('model') && supportsEffort();
    if (returnToEffort) setModelView('quick');
    error = problem || '';
    requested = '';
    drawModels(!problem);
    if (returnToEffort) $('#effortModel').focus({preventScroll:true});
    if (panel === 'modelPicker') showStrength();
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
    $('#modelSelect').onclick = () => models();
    $('#btnModel').onclick = $('#reasonSelect').onclick = () => models(true);
    $('#effortModel').onclick = browseModels;
    $('#pickerBack').onclick = () => {
      $('#modelQuery').value = '';
      back();
    };
    if (typeof ResizeObserver === 'function') new ResizeObserver(positionEffort).observe($('#composer'));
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
      if (modelView === 'browse' && b.dataset.value === modelValue('model')) {
        $('#pickerBack').click();
        return;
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
  return {bind,cancelDrag,models,engines,label,option,choices,title,compactModelTitle,effortTitle,supportsEffort,anti,direct,hasDirect,refresh,complete,canSet,signIn,result,back,positionEffort};
})();
