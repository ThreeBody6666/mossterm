/* MossTerm Virtual Screen Console — Privileged app_process Core + Device-First UI. */
const VScreen = (() => {
  const has = m => hasBridge && typeof Codex[m] === 'function';
  let st = {
    enabled: false,
    state: 'IDLE',
    displayId: -1,
    width: 720,
    height: 1280,
    dpi: 320,
    orientation: 'portrait',
    coreMode: 'local',
    inputBackend: 'local',
    frameSeq: 0,
    trusted: false,
    modeNote: '未启动虚拟屏。严禁操作主屏幕。',
    privilege: { preferred: 'auto', active: 'none', root: false, shizuku: false, adb: false, adbTarget: '', summary: '尚未检测' },
    actionsUsed: 0,
    maxActions: 200,
    allowlist: ['com.codexmobile.terminalapp'],
    auditLog: [],
  };
  let frameDataUrl = '', frameNote = '', tryTrusted = true;
  let desiredOrientation = 'portrait';
  let activeTab = 'channel'; // 'channel' | 'apps' | 'safety'
  let starting = false, autoRefresh = true, autoTimer = 0, captureDelay = 0;
  let adbExpanded = null; // null = auto (collapse when root/shizuku active)
  let apps = [{ pkg: 'com.codexmobile.terminalapp', label: 'MossTerm 本应用' }];
  let dragStart = null;

  function discardFrame(note='') {
    session++;
    clearTimeout(captureDelay); captureDelay = 0;
    dragStart=null;
    frameDataUrl='';
    frameNote=note;
    clearProposal();
    if (typeof Hive!=='undefined') Hive.attachFrame?.(null);
  }

  function applyState(next) {
    if (!next || typeof next!=='object' || !('state' in next)) return;
    const merged = Object.assign({},st,next);
    if (merged.state!=='RUNNING' || ['displayId','width','height','orientation'].some(k=>merged[k]!==st[k])) {
      discardFrame();
    }
    st=merged;
  }

  function hide() {
    stopAutoTimer();
    clearTimeout(captureDelay); captureDelay = 0;
    dragStart=null;
  }

  function syncFromNative() {
    if (!has('vscreenState')) return;
    try {
      const next = json(Codex.vscreenState());
      applyState(next);
      if (st.orientation === 'landscape' || st.orientation === 'portrait') desiredOrientation = st.orientation;
    } catch (_) {}
  }

  function loadApps() {
    if (!has('vscreenApps')) return;
    try {
      const list = json(Codex.vscreenApps());
      if (Array.isArray(list) && list.length) apps = list;
    } catch (_) {}
  }

  function open() {
    syncFromNative();
    loadApps();
    if (has("vscreenAuthorize") && st.state!=="RUNNING" && ["auto","shizuku"].includes(st.privilege.preferred)) probe(true);
    activeTab = st.state === 'RUNNING' ? 'apps' : 'channel';
    showPanel('vscreenPanel');
    render();
    updateAutoTimer();
  }

  function stopAutoTimer() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = 0; }
  }

  function updateAutoTimer() {
    stopAutoTimer();
    if (!document.hidden && autoRefresh && st.state === 'RUNNING' && panel === 'vscreenPanel') {
      autoTimer = setInterval(() => {
        if (panel !== 'vscreenPanel' || st.state !== 'RUNNING') return stopAutoTimer();
        capture();
      }, 1200);
    }
  }

  function setTab(tab) {
    if (!['channel', 'apps', 'safety'].includes(tab)) return;
    if (activeTab === tab) return;
    const tabs = ['channel','apps','safety'];
    const back = tabs.indexOf(tab) < tabs.indexOf(activeTab);
    activeTab = tab;
    render();
    revealView($('[data-vs-pane="'+tab+'"]'),back);
  }

  function toggleOrientation() {
    if (starting) return;
    const prev = desiredOrientation;
    desiredOrientation = prev === 'portrait' ? 'landscape' : 'portrait';
    if (st.state !== 'RUNNING') {
      render();
      return;
    }
    const land = desiredOrientation === 'landscape';
    const w = land ? 1280 : 720, h = land ? 720 : 1280;
    discardFrame('正在切换横竖屏…');
    if (has('vscreenRotate')) {
      try {
        const r = json(Codex.vscreenRotate(w, h));
        if (r?.ok === false) {
          desiredOrientation = st.orientation || prev;
          render();
          return toast(r.error || '无法切换横竖屏');
        }
        applyState(r);
      } catch (_) {
        desiredOrientation = st.orientation || prev;
        render();
        return toast('切换横竖屏失败');
      }
    } else {
      st.width = w;
      st.height = h;
      st.orientation = desiredOrientation;
      st.auditLog.unshift('rotate ' + w + 'x' + h);
      if (!has('vscreenCapture')) {
        frameDataUrl = makeSimFrame('MossTerm 虚拟屏 #' + st.displayId, (land ? '横屏 ' : '竖屏 ') + w + '×' + h);
      }
    }
    render();
    clearTimeout(captureDelay);
    captureDelay = setTimeout(capture, 80);
  }

  function probe(quiet=false) {
    if (has('vscreenProbe')) {
      try {
        const res = json(Codex.vscreenProbe());
        if (res && typeof res === 'object') st.privilege = Object.assign({}, st.privilege, res);
      } catch (_) {}
    } else {
      st.privilege = { preferred: st.privilege.preferred || 'auto', active: 'none', root: false, shizuku: false, adb: false, adbTarget: '', summary: '浏览器预览无 Android 权限' };
    }
    render();
    if (quiet!==true) toast(st.privilege.summary || '已检测');
  }

  function setEnabled(next) {
    st.enabled = !!next;
    if (has('vscreenSetEnabled')) {
      try {
        const r = json(Codex.vscreenSetEnabled(st.enabled));
        applyState(r);
      } catch (_) {}
    } else if (!st.enabled) {
      st.state = 'IDLE';
      st.displayId = -1;
      frameDataUrl = '';
    }
    updateAutoTimer();
    render();
    renderSummary();
  }

  function setPrivilege(mode) {
    if (starting || st.state==="RUNNING") return toast("请先停止虚拟屏");
    st.privilege.preferred = mode;
    if (mode === 'adb') adbExpanded = true;
    if (has('vscreenSetPrivilege')) {
      try {
        const r = json(Codex.vscreenSetPrivilege(mode));
        if (r && typeof r === 'object') {
          if ('privilege' in r) st = Object.assign({}, st, r);
          else st.privilege = Object.assign({}, st.privilege, r);
        }
      } catch (_) {}
    }
    render();
  }

  function adbPair() {
    const host = ($('#vsAdbHost')?.value || '').trim();
    const code = ($('#vsAdbCode')?.value || '').trim();
    if (!host || !code) return toast('请填写 127.0.0.1:端口 和 6 位配对码');
    if (has('vscreenAdbPair')) {
      try {
        const r = json(Codex.vscreenAdbPair(host, code));
        syncFromNative();
        render();
        toast(r?.ok ? '无线 ADB 配对成功，请填入连接端口点「连接」' : (r?.error || '无线 ADB 配对失败'));
      } catch (_) { toast('无线 ADB 配对失败'); }
    } else {
      toast('离线预览无法执行无线 ADB 配对');
    }
  }

  function adbConnect() {
    const host = ($('#vsAdbHost')?.value || '').trim();
    if (!host) return toast('请填写无线调试连接地址（如 127.0.0.1:41234）');
    if (has('vscreenAdbConnect')) {
      try {
        const r = json(Codex.vscreenAdbConnect(host));
        syncFromNative();
        render();
        toast(r?.ok ? '已连接无线 ADB：' + host : (r?.error || '无线 ADB 连接失败'));
      } catch (_) { toast('无线 ADB 连接失败'); }
    } else {
      toast('离线预览无法连接无线 ADB');
    }
  }

  function saveAllowlist() {
    const raw = ($('#vsAllowlist')?.value || '').trim();
    if (has('vscreenSetAllowlist')) {
      try {
        const r = json(Codex.vscreenSetAllowlist(raw));
        if (r && Array.isArray(r.allowlist)) st.allowlist = r.allowlist;
        else if (r?.error) return toast(r.error);
      } catch (_) {}
    } else {
      st.allowlist = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    }
    render();
    toast('已更新包白名单');
  }

  function authorize() {
    if (!has('vscreenAuthorize')) return toast('请使用新版 Android 客户端');
    setPrivilege('shizuku');
    const status=Codex.vscreenAuthorize();
    probe(true);
    toast(({offline:'请先打开 Shizuku 启动服务，再回到这里授权',pending:'请在系统弹窗中确认',granted:'Shizuku 已授权'})[status] || '无法申请授权，请检查 Shizuku 版本');
  }

  function start() {
    if (!st.enabled) return toast('请先开启「启用虚拟屏控机」授权开关');
    const land = desiredOrientation === 'landscape';
    const w = land ? 1280 : 720;
    const h = land ? 720 : 1280;
    if (has('vscreenStartAsync')) {
      if (starting) return;
      if (['auto','shizuku'].includes(st.privilege.preferred)) probe(true);
      if (st.privilege.preferred==='shizuku' && !st.privilege.shizuku) return authorize();
      if (Codex.vscreenStartAsync(w,h,320,!!tryTrusted)==='starting') {
        starting=true; frameNote='正在连接副屏…'; render();
      }
      return;
    }
    if (has('vscreenStart')) {
      try {
        const r = json(Codex.vscreenStart(w, h, 320, !!tryTrusted));
        if (r?.ok === false) return toast(r.error || '无法启动虚拟屏');
        syncFromNative();
      } catch (_) { return toast('启动虚拟屏失败'); }
    } else {
      st.state = 'RUNNING';
      st.displayId = 2;
      st.width = w; st.height = h; st.orientation = desiredOrientation;
      st.trusted = false;
      st.coreMode = 'local';
      st.modeNote = '离线示例虚拟屏（displayId=2，未触碰主屏）';
      st.auditLog.unshift('start virtual display ' + w + 'x' + h + ' (sim)');
      frameDataUrl = makeSimFrame('MossTerm 虚拟屏 #2', '点按或拖动画面即可穿透触控');
    }
    activeTab = 'apps';
    updateAutoTimer();
    render();
    renderSummary();
    capture();
  }

  function stop() {
    hide(); discardFrame();
    if (has('vscreenStop')) {
      try { Codex.vscreenStop(); syncFromNative(); } catch (_) {}
    } else {
      st.state = 'STOPPED';
      st.displayId = -1;
      frameDataUrl = '';
      st.auditLog.unshift('stop virtual display');
    }
    render();
    renderSummary();
  }

  function emergencyStop() {
    hide(); discardFrame();
    if (has('vscreenEmergencyStop')) {
      try { Codex.vscreenEmergencyStop(); syncFromNative(); } catch (_) {}
    } else {
      st.state = 'IDLE';
      st.displayId = -1;
      frameDataUrl = '';
      st.auditLog.unshift('EMERGENCY STOP: released display');
    }
    frameNote = '已执行一键急停并释放虚拟屏';
    render();
    renderSummary();
    toast('已一键急停并释放虚拟屏');
  }

  function launchPkg(customPkg) {
    const pkg = String(customPkg || $('#vsPkgInp')?.value || '').trim();
    if (!pkg) return toast('请输入包名');
    if ($('#vsPkgInp') && customPkg) $('#vsPkgInp').value = pkg;
    if (st.state !== 'RUNNING') return toast('请先启动虚拟屏');
    if (/(settings|packageinstaller|permissioncontroller|systemui|alipay|wallet|bank|payment|wechatpay|unionpay)/i.test(pkg))
      return toast('安全红线：禁止启动系统设置、权限或支付类应用');
    if (has('vscreenLaunch') && !(st.allowlist || []).includes(pkg)) {
      if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(pkg)) return toast('包名无效');
      if (!confirm('允许在副屏启动 '+pkg+'？将加入当前白名单。')) return;
      $('#vsAllowlist').value=[...(st.allowlist||[]),pkg].join(', ');
      saveAllowlist();
      if (!st.allowlist.includes(pkg)) return toast('未能添加应用');
    }
    clearProposal();
    if (has('vscreenLaunch')) {
      try {
        const r = json(Codex.vscreenLaunch(pkg));
        if (r?.ok === false) return toast(r.error || '启动被拦截');
        syncFromNative();
        clearTimeout(captureDelay);
        captureDelay = setTimeout(capture, 350);
      } catch (_) { return toast('无法启动应用'); }
    } else {
      if (/(settings|packageinstaller|permissioncontroller|alipay|wallet|bank)/i.test(pkg)) {
        return toast('安全红线：禁止启动系统设置/权限/支付类敏感应用');
      }
      st.auditLog.unshift('launch ' + pkg + ' -> display ' + st.displayId);
      frameDataUrl = makeSimFrame(pkg, '已投屏到虚拟屏 #' + st.displayId);
    }
    render();
  }

  function doAction(type, x = 0, y = 0, x2 = 0, y2 = 0, text = '') {
    if (st.state !== 'RUNNING') return toast('虚拟屏未运行');
    clearProposal();
    if (has('vscreenAction')) {
      try {
        const r = json(Codex.vscreenAction(type, x, y, x2, y2, text));
        if (r?.ok === false) return toast(r.error || '操作被拦截');
        syncFromNative();
        clearTimeout(captureDelay);
        captureDelay = setTimeout(capture, 220);
      } catch (_) { return toast('执行动作失败'); }
    } else {
      st.actionsUsed++;
      st.auditLog.unshift(`${type} (${x},${y})${text ? ' ' + text : ''}`);
      frameDataUrl = makeSimFrame('虚拟屏 #' + st.displayId, `已执行 ${type} (${x}, ${y})`);
    }
    render();
  }

  function capture() {
    if (panel!=='vscreenPanel' || document.hidden || st.state !== 'RUNNING') return;
    if (has('vscreenCapture')) {
      try {
        const r=json(Codex.vscreenCapture());
        if (r?.error) { syncFromNative(); discardFrame(r.error); render(); }
      } catch (_) { discardFrame('无法刷新副屏'); render(); }
    } else {
      frameDataUrl = makeSimFrame('MossTerm 虚拟屏 #' + st.displayId, '动作数 ' + st.actionsUsed + '/' + st.maxActions);
      render();
    }
  }

  function makeSimFrame(title, sub) {
    const land = desiredOrientation === 'landscape';
    const vw = land ? 640 : 360, vh = land ? 360 : 640;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="0 0 ${vw} ${vh}"><rect width="${vw}" height="${vh}" fill="#0d1c17"/><rect x="20" y="24" width="${vw - 40}" height="${vh - 48}" rx="20" fill="#132922" stroke="#2c4e41" stroke-width="2"/><text x="${vw / 2}" y="${vh / 2 - 12}" fill="#9ee9c9" font-family="sans-serif" font-size="19" font-weight="700" text-anchor="middle">${esc(title)}</text><text x="${vw / 2}" y="${vh / 2 + 20}" fill="#8fb0a3" font-family="sans-serif" font-size="13" text-anchor="middle">${esc(sub)}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function showRipple(stage, clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    const dot = document.createElement('span');
    dot.className = 'vs-ripple';
    dot.style.left = Math.round(clientX - rect.left) + 'px';
    dot.style.top = Math.round(clientY - rect.top) + 'px';
    stage.appendChild(dot);
    setTimeout(() => dot.remove(), 420);
  }

  let proposal=null, session=0;
  function sendToHive() {
    if (typeof Hive === 'undefined') return;
    const jpeg=frameDataUrl.startsWith('data:image/jpeg;base64,') && !frameNote && st.state==='RUNNING'
      ? frameDataUrl.split(',')[1] : '';
    if (has('hiveScreenPrompt') && jpeg) {
      Hive.open();
      Hive.attachFrame({jpeg,session,display:st.displayId});
      return;
    }
    Hive.open();
    const inp=$('#hiveInp');
    if (!inp.value) inp.value='虚拟屏状态 '+st.state+'，通道 '+(st.privilege?.active || 'none')+'，'+(frameNote || st.modeNote)+'。请排查，未附截图。';
  }

  function suggest(frame,text) {
    if (!frame || frame.session!==session || frame.display!==st.displayId || st.state!=='RUNNING') return;
    const match=text.trim().match(/(?:^|\n)MOSS (TAP|SWIPE) (\d{1,3}) (\d{1,3})(?: (\d{1,3}) (\d{1,3}))?$/);
    if (!match || (match[1]==='SWIPE')!==!!match[4]) return;
    const coords=match.slice(2).filter(Boolean).map(Number);
    proposal={session,type:match[1].toLowerCase(),coords};
    $('#vsSuggested').hidden=false;
    $('#vsSuggested').textContent='执行建议 · '+(coords.length===2?'点按 ':'滑动 ')+coords.join('，')+'（千分比）';
    toast('已收到建议，请打开虚拟屏核对画面后执行');
  }

  function clearProposal() {
    proposal=null;
    $('#vsSuggested').hidden=true;
  }

  function accept(id, kind, text) {
    if (id !== 'vscreen') return false;
    if (kind==='permission') {
      probe(true);
      toast(text==='granted'?'授权成功，点启动打开副屏':'未授权，请在 Shizuku 中管理授权');
      return true;
    }
    const data=json(text);
    if (kind==='started') {
      starting=false;
      syncFromNative();
      if (data.error) { frameNote=data.error; toast(data.error); }
      else if (st.state==='RUNNING') { activeTab='apps'; updateAutoTimer(); capture(); }
      render();
      return true;
    }
    if (kind === 'state') {
      const prevNote = frameNote;
      applyState(data);
      if (st.state !== 'RUNNING') {
        frameDataUrl = '';
        frameNote = data.state === 'ERROR' && data.modeNote ? data.modeNote : prevNote;
        stopAutoTimer();
      }
      render();
      renderSummary();
    } else if (kind === 'frame') {
      if (st.state!=='RUNNING' || (data.displayId!=null && data.displayId!==st.displayId)) return true;
      if (data.ok && data.unchanged) return true;
      if (data.ok && data.base64) {
        const mime = data.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        frameDataUrl = `data:${mime};base64,${data.base64}`;
        frameNote = '';
      } else if (data.secureBlocked) {
        discardFrame(data.error || '当前界面受 FLAG_SECURE 保护');
      } else {
        discardFrame(data.error==='no frame'?'请选择下方应用投屏':data.error || '无法读取副屏画面');
      }
      render();
    }
    return true;
  }

  function renderSummary() {
    const el = $('#vscreenSummary');
    if (el) el.textContent = st.state === 'RUNNING' ? `运行中 · #${st.displayId}` : st.enabled ? '已授权 · 待机' : '未启用';
  }

  function formatAuditEntry(raw) {
    if (typeof raw !== 'string') return String(raw || '');
    if (raw.startsWith('{')) {
      try {
        const o = JSON.parse(raw);
        if (o && o.event) {
          const t = o.time ? new Date(o.time) : null;
          const ts = t ? `${String(t.getHours()).padStart(2,'0')}:${String(t.getMinutes()).padStart(2,'0')}:${String(t.getSeconds()).padStart(2,'0')} ` : '';
          return ts + o.event;
        }
      } catch (_) {}
    }
    return raw;
  }

  function syncAdbBoxCollapse(p) {
    const box = $('#vscreenPanel .vs-adb-box');
    if (!box) return;
    let toggle = box.querySelector('.vs-adb-toggle');
    if (!toggle) {
      const head = box.querySelector('.vs-row');
      if (head) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'vs-adb-toggle';
        toggle.onclick = () => {
          const curCollapsed = box.dataset.collapsed === 'true';
          adbExpanded = curCollapsed;
          render();
        };
        head.appendChild(toggle);
      }
    }
    const autoCollapse = p.preferred !== 'adb';
    const collapsed = adbExpanded === null ? autoCollapse : !adbExpanded;
    box.dataset.collapsed = String(collapsed);
    if (toggle) {
      toggle.textContent = collapsed ? '展开' : '收起';
      toggle.setAttribute('aria-expanded',String(!collapsed));
    }
  }

  // Status events can arrive between a touch and its release. Keep controls
  // mounted, and update the existing image so it retains its decoded frame.
  function updateMarkup(node, html) {
    if (node._markup === html) return;
    node.innerHTML = html;
    node._markup = html;
  }

  function render() {
    if (!$('#vscreenPanel')) return;
    renderSummary();
    const running = st.state === 'RUNNING';
    const badge = $('#vsStatus');
    badge.dataset.state = st.state;
    $('#vscreenPanel').dataset.display = running ? 'live' : starting ? 'starting' : st.enabled ? 'ready' : 'idle';
    if (!running) {
      frameDataUrl = '';
      dragStart = null;
    }
    badge.textContent = starting ? '连接中' : running ? `运行中 #${st.displayId}` : st.state === 'ERROR' ? '异常' : '空闲';

    const orientBtn = $('#vsOrient');
    if (orientBtn) {
      const land = desiredOrientation === 'landscape';
      orientBtn.textContent = land ? '横屏' : '竖屏';
      orientBtn.setAttribute('aria-pressed', String(land));
      orientBtn.disabled = starting;
    }
    const device = $('#vsDevice');
    if (device) device.dataset.orient = desiredOrientation;

    const p = st.privilege || {};
    const tierBadge = $('#vsTierBadge');
    if (tierBadge) tierBadge.textContent = p.active && p.active !== 'none' ? `通道：${p.active}` : '通道：本机自测';
    const coreBadge = $('#vsCoreBadge');
    if (coreBadge) {
      const isCore = st.coreMode === 'core';
      coreBadge.hidden = !running || (!isCore && (!p.active || p.active === 'none'));
      coreBadge.className = 'vs-badge' + (isCore ? ' core' : '');
      coreBadge.textContent = isCore ? `特权 Core · ${st.inputBackend || 'inject'}` : '本机自测';
    }
    const budgetEl = $('#vsBudget');
    if (budgetEl) budgetEl.textContent = `${st.actionsUsed}/${st.maxActions} 步`;
    $('#vsModeNote').textContent = st.modeNote || (running ? `displayId=${st.displayId} · ${st.width}×${st.height}` : '独立后台虚拟屏，完全不抢占你的主屏');

    const toggle = $('#vsEnable');
    toggle.setAttribute('aria-pressed', String(st.enabled));
    toggle.textContent = st.enabled ? '已启用' : '启用副屏';
    for (const b of $$('#vsTiers button[data-tier]')) {
      b.setAttribute('aria-pressed', String(b.dataset.tier === (p.preferred || 'auto')));
    }
    updateMarkup($('#vsProbeGrid'),
      `<span class="vs-pill${p.root ? ' ok' : ''}">Root ${p.root ? '可用' : '不可用'}</span>` +
      `<span class="vs-pill${p.shizuku ? ' ok' : ''}">Shizuku ${p.shizuku ? '可用' : '未授权'}</span>` +
      `<span class="vs-pill${p.adb ? ' ok' : ''}">无线 ADB ${p.adb ? (p.adbTarget ? '已连 ' + esc(p.adbTarget) : '可用') : '未连'}</span>` +
      (p.active && p.active!=='none' ? `<span class="vs-pill">当前 · ${esc(p.active)}</span>` : ''));
    syncAdbBoxCollapse(p);

    const auth=$('#vsAuth');
    auth.hidden=!has('vscreenAuthorize') || p.shizuku || running;
    auth.disabled=starting;
    $('#vsAuthNote').textContent=p.shizuku?'Shizuku 已连接并授权':p.shizukuRunning?'服务已启动，等待授权':'先在 Shizuku 中启动服务';
    $('#vsStart').disabled = starting || !st.enabled || running;
    $('#vsStart').textContent=starting?'连接中…':'启动';
    toggle.disabled=starting;
    $('#vsProbe').disabled=starting || running;
    $('#vsStop').disabled = !running;
    $('#vsRefresh').disabled = !running;
    $('#vsBack').disabled = !running;
    $('#vsHome').disabled = !running;
    $('#vsLaunch').disabled = !running;
    $('#vsSendText').disabled = !running;
    const autoBtn = $('#vsAutoRefresh');
    if (autoBtn) {
      autoBtn.setAttribute('aria-pressed', String(autoRefresh));
      autoBtn.disabled = !running;
    }

    // Tab switching
    for (const tb of $$('#vsTabs button[data-tab]')) {
      tb.setAttribute('aria-selected', String(tb.dataset.tab === activeTab));
    }
    for (const pane of $$('[data-vs-pane]')) {
      pane.hidden = pane.dataset.vsPane !== activeTab;
    }

    const stage = $('#vsStage');
    if (frameDataUrl) {
      let img = stage.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.alt = '虚拟屏画面';
        stage.replaceChildren(img);
        stage._markup = null;
      }
      if (img.getAttribute('src') !== frameDataUrl) img.src = frameDataUrl;
    } else {
      const quickCta = !running && !st.enabled
        ? '<button type="button" class="vs-empty-cta" data-vs-quick-enable="1">启用副屏</button>'
        : '';
      updateMarkup(stage, `<div class="vs-stage-empty"><div class="vs-glyph" aria-hidden="true">${icon('screen')}${icon('thought')}</div><b>${running ? (frameNote ? '暂无画面' : '等待首帧画面…') : starting ? '连接副屏中' : '独立副屏'}</b>${esc(frameNote || (running ? '点「刷新」捕获实时画面，直接点击或滑动即可操控' : st.enabled ? '完成通道授权后点「启动」' : '先启用副屏，再连接 Shizuku'))}${quickCta}</div>`);
    }

    const chips = $('#vsAppChips');
    if (chips) {
      updateMarkup(chips, apps.filter(a=>(a.pkg+' '+a.label).toLowerCase().includes($('#vsSearch').value.toLowerCase().trim())).slice(0, 24).map(a =>
        `<button type="button" class="vs-app-chip" data-launch-pkg="${esc(a.pkg)}"${running ? '' : ' disabled'}>${esc(a.label || a.pkg)}</button>`
      ).join(''));
    }

    const allow = $('#vsAllowlist');
    if (allow && document.activeElement !== allow) allow.value = (st.allowlist || []).join(', ');
    const audit = $('#vsAudit');
    const logs = Array.isArray(st.auditLog) ? st.auditLog : [];
    updateMarkup(audit, logs.length ? logs.slice(0, 20).map(l => `<div>${esc(formatAuditEntry(l))}</div>`).join('') : '<div>暂无操作记录</div>');
  }

  /** Map pointer coordinates against the actual object-fit:contain rendered frame rect. */
  function stageCoords(stage, clientX, clientY, clamp = false) {
    const rect = stage.getBoundingClientRect();
    let left = rect.left, top = rect.top, w = Math.max(1, rect.width), h = Math.max(1, rect.height);
    const img = stage.querySelector('img');
    const nw = img?.naturalWidth || st.width || 0;
    const nh = img?.naturalHeight || st.height || 0;
    if (img && nw > 0 && nh > 0 && w > 0 && h > 0) {
      const boxRatio = w / h;
      const imgRatio = nw / nh;
      if (imgRatio > boxRatio) {
        const drawH = w / imgRatio;
        top += (h - drawH) / 2;
        h = drawH;
      } else {
        const drawW = h * imgRatio;
        left += (w - drawW) / 2;
        w = drawW;
      }
    }
    if (!clamp && (clientX<left || clientY<top || clientX>left+w || clientY>top+h)) return null;
    const rx = Math.max(0, Math.min(1, (clientX - left) / Math.max(1, w)));
    const ry = Math.max(0, Math.min(1, (clientY - top) / Math.max(1, h)));
    return [Math.round(rx * (st.width-1)), Math.round(ry * (st.height-1))];
  }

  function bind() {
    if (!$('#vscreenPanel')) return;
    $('#vsSuggested').onclick=()=>{
      const p=proposal;
      clearProposal();
      if (!p || p.session!==session || !frameDataUrl || st.state!=='RUNNING') return toast('画面已失效');
      const args=p.coords.map((v,i)=>Math.floor(v*(i%2?st.height:st.width)/1000));
      if (confirm('在当前副屏执行'+(p.type==='tap'?'点按':'滑动')+' '+args.join(', ')+'？')) doAction(p.type,...args);
    };
    $('#vsClose').onclick = () => { stopAutoTimer(); closePanel(); };
    $('#vsEstop').onclick = emergencyStop;
    $('#vsEnable').onclick = () => setEnabled(!st.enabled);
    $('#vsProbe').onclick = probe;
    $('#vsAuth').onclick=authorize;
    $('#vsSearch').oninput=render;
    document.addEventListener('visibilitychange',()=>{
      if (panel!=='vscreenPanel') return;
      if (document.hidden) hide();
      else if (st.state==='RUNNING') { capture(); updateAutoTimer(); }
      else if (['auto','shizuku'].includes(st.privilege.preferred)) probe(true);
    });
    $('#vsOrient').onclick = toggleOrientation;
    $('#vsTiers').onclick = e => {
      const b = e.target.closest('button[data-tier]');
      if (b) setPrivilege(b.dataset.tier);
    };
    $('#vsTabs').onclick = e => {
      const b = e.target.closest('button[data-tab]');
      if (b) setTab(b.dataset.tab);
    };
    const tr = $('#vsTrusted');
    if (tr) tr.onchange = () => { tryTrusted = !!tr.checked; };
    $('#vsAdbPair').onclick = adbPair;
    $('#vsAdbConnect').onclick = adbConnect;
    const adbHost = $('#vsAdbHost');
    if (adbHost) adbHost.onkeydown = e => { if (e.key === 'Enter') adbConnect(); };
    const adbCode = $('#vsAdbCode');
    if (adbCode) adbCode.onkeydown = e => { if (e.key === 'Enter') adbPair(); };
    $('#vsStart').onclick = start;
    $('#vsStop').onclick = stop;
    $('#vsRefresh').onclick = capture;
    $('#vsAutoRefresh').onclick = () => { autoRefresh = !autoRefresh; updateAutoTimer(); render(); };
    $('#vsBack').onclick = () => doAction('keyevent', 0, 0, 0, 0, 'KEYCODE_BACK');
    $('#vsHome').onclick = () => doAction('keyevent', 0, 0, 0, 0, 'KEYCODE_HOME');
    $('#vsToHive').onclick = () => { stopAutoTimer(); sendToHive(); };
    $('#vsLaunch').onclick = () => launchPkg();
    $('#vsAppChips').onclick = e => {
      const b = e.target.closest('[data-launch-pkg]');
      if (b && !b.disabled) launchPkg(b.dataset.launchPkg);
    };
    $('#vsSendText').onclick = () => {
      const t = ($('#vsTextInp')?.value || '').trim();
      if (!t) return toast('请输入要发送的 ASCII 文本');
      doAction('text', 0, 0, 0, 0, t);
      $('#vsTextInp').value = '';
    };
    $('#vsSaveAllow').onclick = saveAllowlist;

    const stage = $('#vsStage');
    stage.onpointerdown = e => {
      if (e.target.closest('[data-vs-quick-enable]')) return;
      if (st.state !== 'RUNNING' || !frameDataUrl || !e.isPrimary || e.button!==0) return;
      const pt=stageCoords(stage,e.clientX,e.clientY);
      if (!pt || panel!=='vscreenPanel') return;
      try { stage.setPointerCapture?.(e.pointerId); } catch (_) {}
      dragStart = { id: e.pointerId, cx: e.clientX, cy: e.clientY, pt };
    };
    stage.onpointercancel = stage.onlostpointercapture = e => {
      if (dragStart?.id === e.pointerId) dragStart = null;
    };
    stage.onpointerup = e => {
      if (st.state !== 'RUNNING' || !frameDataUrl || dragStart?.id !== e.pointerId) return;
      const startPt = dragStart;
      dragStart = null;
      try { if (stage.hasPointerCapture?.(startPt.id)) stage.releasePointerCapture(startPt.id); } catch (_) {}
      const dx = e.clientX - startPt.cx, dy = e.clientY - startPt.cy;
      const isSwipe = Math.hypot(dx, dy) >= 18;
      // Swipes that began inside the frame clamp to the edge if the finger drifts into
      // the letterbox bar; taps lifted outside the frame stay cancelled.
      const endPt = stageCoords(stage, e.clientX, e.clientY, isSwipe);
      if (!endPt || panel!=='vscreenPanel') return;
      showRipple(stage, e.clientX, e.clientY);
      if (isSwipe) {
        doAction('swipe', startPt.pt[0], startPt.pt[1], endPt[0], endPt[1]);
      } else {
        doAction('tap', startPt.pt[0], startPt.pt[1]);
      }
    };
    stage.onclick = e => {
      if (e.target.closest('[data-vs-quick-enable]')) {
        setEnabled(true);
        if (st.enabled) $('#vsStart').focus({preventScroll:true});
        return;
      }
      // Pointer taps already went through pointerup. A delayed compatibility
      // click must never reapply a cancelled gesture to a replacement frame.
      if ((window.PointerEvent && e.detail) || st.state !== 'RUNNING' || !frameDataUrl) return;
      const rect = stage.getBoundingClientRect();
      const cx = e.detail ? e.clientX : rect.left + rect.width / 2;
      const cy = e.detail ? e.clientY : rect.top + rect.height / 2;
      const pt = stageCoords(stage, cx, cy);
      if (!pt || panel!=='vscreenPanel') return;
      const [x,y] = pt;
      showRipple(stage, cx, cy);
      doAction('tap', x, y);
    };
    stage.onkeydown = e => {
      if (e.target !== stage || e.repeat || !['Enter',' '].includes(e.key)) return;
      e.preventDefault();
      stage.click();
    };
    $('#btnVscreen').onclick = open;
    const hv = $('#hiveVscreen');
    if (hv) hv.onclick = open;
    renderSummary();
  }

  return { open, hide, bind, accept, suggest, renderSummary, setTab, emergencyStop, state: () => st };
})();
