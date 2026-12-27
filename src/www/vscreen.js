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
  let autoRefresh = false, autoTimer = 0;
  let adbExpanded = null; // null = auto (collapse when root/shizuku active)
  let apps = [{ pkg: 'com.codexmobile.terminalapp', label: 'MossTerm 本应用' }];
  let dragStart = null, lastPointerAction = 0;

  function syncFromNative() {
    if (!has('vscreenState')) return;
    try {
      const next = json(Codex.vscreenState());
      if (next && typeof next === 'object' && 'state' in next) st = Object.assign({}, st, next);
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
    if (autoRefresh && st.state === 'RUNNING' && panel === 'vscreenPanel') {
      autoTimer = setInterval(() => {
        if (panel !== 'vscreenPanel' || st.state !== 'RUNNING') return stopAutoTimer();
        capture();
      }, 1200);
    }
  }

  function setTab(tab) {
    if (!['channel', 'apps', 'safety'].includes(tab)) return;
    activeTab = tab;
    render();
  }

  function toggleOrientation() {
    if (st.state === 'RUNNING') return toast('请先停止当前虚拟屏再切换横竖屏');
    desiredOrientation = desiredOrientation === 'portrait' ? 'landscape' : 'portrait';
    render();
  }

  function probe() {
    if (has('vscreenProbe')) {
      try {
        const res = json(Codex.vscreenProbe());
        if (res && typeof res === 'object') st.privilege = Object.assign({}, st.privilege, res);
      } catch (_) {}
    } else {
      st.privilege = { preferred: st.privilege.preferred || 'auto', active: 'none', root: false, shizuku: false, adb: false, adbTarget: '', summary: '浏览器预览无 Android 权限' };
    }
    render();
    toast('已完成权限检测');
  }

  function setEnabled(next) {
    st.enabled = !!next;
    if (has('vscreenSetEnabled')) {
      try {
        const r = json(Codex.vscreenSetEnabled(st.enabled));
        if (r && 'state' in r) st = Object.assign({}, st, r);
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

  function start() {
    if (!st.enabled) return toast('请先开启「启用虚拟屏控机」授权开关');
    const land = desiredOrientation === 'landscape';
    const w = land ? 1280 : 720;
    const h = land ? 720 : 1280;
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
    stopAutoTimer();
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
    stopAutoTimer();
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
    if (has('vscreenLaunch')) {
      try {
        const r = json(Codex.vscreenLaunch(pkg));
        if (r?.ok === false) return toast(r.error || '启动被拦截');
        syncFromNative();
        setTimeout(capture, 350);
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
    if (has('vscreenAction')) {
      try {
        const r = json(Codex.vscreenAction(type, x, y, x2, y2, text));
        if (r?.ok === false) return toast(r.error || '操作被拦截');
        syncFromNative();
        setTimeout(capture, 220);
      } catch (_) { return toast('执行动作失败'); }
    } else {
      st.actionsUsed++;
      st.auditLog.unshift(`${type} (${x},${y})${text ? ' ' + text : ''}`);
      frameDataUrl = makeSimFrame('虚拟屏 #' + st.displayId, `已执行 ${type} (${x}, ${y})`);
    }
    render();
  }

  function capture() {
    if (st.state !== 'RUNNING') return;
    if (has('vscreenCapture')) {
      try { Codex.vscreenCapture(); } catch (_) {}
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

  function sendToHive() {
    if (typeof Hive === 'undefined') return;
    const summary = `虚拟屏状态：${st.state}（displayId=${st.displayId}，内核=${st.coreMode || 'local'}，权限=${st.privilege?.active || 'none'}，已执行 ${st.actionsUsed}/${st.maxActions} 步）。请结合当前虚拟屏界面继续排查。`;
    Hive.open();
    const inp = $('#hiveInp');
    if (inp) { inp.value = summary; inp.focus(); }
  }

  function accept(id, kind, text) {
    if (id !== 'vscreen') return false;
    const data = json(text);
    if (kind === 'state') {
      st = Object.assign({}, st, data);
      if (st.state !== 'RUNNING') stopAutoTimer();
      render();
      renderSummary();
    } else if (kind === 'frame') {
      if (data.ok && data.unchanged) return true;
      if (data.ok && data.base64) {
        const mime = data.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        frameDataUrl = `data:${mime};base64,${data.base64}`;
        frameNote = '';
      } else if (data.secureBlocked) {
        frameDataUrl = '';
        frameNote = data.error || '当前界面受 FLAG_SECURE 保护，已拒绝绕过';
      } else if (data.error) {
        frameNote = data.error;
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
    const autoCollapse = (p.active === 'root' || p.active === 'shizuku') && p.preferred !== 'adb';
    const collapsed = adbExpanded === null ? autoCollapse : !adbExpanded;
    box.dataset.collapsed = String(collapsed);
    if (toggle) toggle.textContent = collapsed ? '展开' : '收起';
  }

  function render() {
    if (!$('#vscreenPanel')) return;
    renderSummary();
    const running = st.state === 'RUNNING';
    const badge = $('#vsStatus');
    badge.dataset.state = st.state;
    badge.textContent = running ? `运行中 #${st.displayId}` : st.state === 'ERROR' ? '异常' : '空闲';

    const orientBtn = $('#vsOrient');
    if (orientBtn) {
      const land = desiredOrientation === 'landscape';
      orientBtn.textContent = land ? '横屏' : '竖屏';
      orientBtn.setAttribute('aria-pressed', String(land));
      orientBtn.disabled = running;
    }
    const device = $('#vsDevice');
    if (device) device.dataset.orient = desiredOrientation;

    const p = st.privilege || {};
    const tierBadge = $('#vsTierBadge');
    if (tierBadge) tierBadge.textContent = p.active && p.active !== 'none' ? `通道：${p.active}` : '通道：本机自测';
    const coreBadge = $('#vsCoreBadge');
    if (coreBadge) {
      const isCore = st.coreMode === 'core';
      coreBadge.className = 'vs-badge' + (isCore ? ' core' : '');
      coreBadge.textContent = isCore ? `特权 Core · ${st.inputBackend || 'inject'}` : '进程内回退';
    }
    const budgetEl = $('#vsBudget');
    if (budgetEl) budgetEl.textContent = `${st.actionsUsed}/${st.maxActions} 步`;
    $('#vsModeNote').textContent = st.modeNote || (running ? `displayId=${st.displayId} · ${st.width}×${st.height}` : '独立后台虚拟屏，完全不抢占你的主屏');

    const toggle = $('#vsEnable');
    toggle.setAttribute('aria-pressed', String(st.enabled));
    toggle.textContent = st.enabled ? '已授权启用' : '点击授权启用';
    for (const b of $$('#vsTiers button[data-tier]')) {
      b.setAttribute('aria-pressed', String(b.dataset.tier === (p.preferred || 'auto')));
    }
    $('#vsProbeGrid').innerHTML =
      `<span class="vs-pill${p.root ? ' ok' : ''}">Root ${p.root ? '可用' : '不可用'}</span>` +
      `<span class="vs-pill${p.shizuku ? ' ok' : ''}">Shizuku ${p.shizuku ? '可用' : '未授权'}</span>` +
      `<span class="vs-pill${p.adb ? ' ok' : ''}">无线 ADB ${p.adb ? (p.adbTarget ? '已连 ' + esc(p.adbTarget) : '可用') : '未连'}</span>` +
      `<span class="vs-pill">当前：${esc(p.active || 'none')}</span>`;
    syncAdbBoxCollapse(p);

    $('#vsStart').disabled = !st.enabled || running;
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
      stage.innerHTML = `<img src="${frameDataUrl}" alt="虚拟屏画面">`;
    } else {
      const quickCta = !running && !st.enabled
        ? '<button type="button" class="vs-empty-cta" data-vs-quick-enable="1">立即授权启用</button>'
        : '';
      stage.innerHTML = `<div class="vs-stage-empty"><b>${running ? '等待首帧画面…' : '独立后台虚拟手机'}</b>${esc(frameNote || (running ? '点「刷新」捕获实时画面，直接点击或滑动即可操控' : st.enabled ? '已授权就绪，点下方「启动」即可开启独立后台屏幕' : '授权后选择 Root / Shizuku / 无线 ADB 启动，AI 在后台独立运行应用'))}${quickCta}</div>`;
    }

    const chips = $('#vsAppChips');
    if (chips) {
      chips.innerHTML = apps.slice(0, 12).map(a =>
        `<button type="button" class="vs-app-chip" data-launch-pkg="${esc(a.pkg)}"${running ? '' : ' disabled'}>${esc(a.label || a.pkg)}</button>`
      ).join('');
    }

    const allow = $('#vsAllowlist');
    if (allow && document.activeElement !== allow) allow.value = (st.allowlist || []).join(', ');
    const audit = $('#vsAudit');
    const logs = Array.isArray(st.auditLog) ? st.auditLog : [];
    audit.innerHTML = logs.length ? logs.slice(0, 20).map(l => `<div>${esc(formatAuditEntry(l))}</div>`).join('') : '<div>暂无操作记录</div>';
  }

  /** Map pointer coordinates against the actual object-fit:contain rendered frame rect. */
  function stageCoords(stage, clientX, clientY) {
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
    const rx = Math.max(0, Math.min(1, (clientX - left) / Math.max(1, w)));
    const ry = Math.max(0, Math.min(1, (clientY - top) / Math.max(1, h)));
    return [Math.round(rx * (st.width || 720)), Math.round(ry * (st.height || 1280))];
  }

  function bind() {
    if (!$('#vscreenPanel')) return;
    $('#vsClose').onclick = () => { stopAutoTimer(); closePanel(); };
    $('#vsEstop').onclick = emergencyStop;
    $('#vsEnable').onclick = () => setEnabled(!st.enabled);
    $('#vsProbe').onclick = probe;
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
      if (st.state !== 'RUNNING') return;
      try { stage.setPointerCapture?.(e.pointerId); } catch (_) {}
      dragStart = { id: e.pointerId, cx: e.clientX, cy: e.clientY, pt: stageCoords(stage, e.clientX, e.clientY) };
    };
    stage.onpointercancel = () => { dragStart = null; };
    stage.onpointerup = e => {
      if (st.state !== 'RUNNING' || !dragStart) return;
      const startPt = dragStart;
      dragStart = null;
      try { if (stage.hasPointerCapture?.(startPt.id)) stage.releasePointerCapture(startPt.id); } catch (_) {}
      lastPointerAction = Date.now();
      const dx = e.clientX - startPt.cx, dy = e.clientY - startPt.cy;
      showRipple(stage, e.clientX, e.clientY);
      if (Math.hypot(dx, dy) >= 18) {
        const endPt = stageCoords(stage, e.clientX, e.clientY);
        doAction('swipe', startPt.pt[0], startPt.pt[1], endPt[0], endPt[1]);
      } else {
        doAction('tap', startPt.pt[0], startPt.pt[1]);
      }
    };
    stage.onclick = e => {
      if (e.target.closest('[data-vs-quick-enable]')) {
        setEnabled(true);
        toast('已授权虚拟屏，点下方「启动」即可运行');
        return;
      }
      if (st.state !== 'RUNNING' || Date.now() - lastPointerAction < 350) return;
      const [x, y] = stageCoords(stage, e.clientX, e.clientY);
      showRipple(stage, e.clientX, e.clientY);
      doAction('tap', x, y);
    };
    $('#btnVscreen').onclick = open;
    const hv = $('#hiveVscreen');
    if (hv) hv.onclick = open;
    renderSummary();
  }

  return { open, bind, accept, renderSummary, setTab, emergencyStop, state: () => st };
})();
