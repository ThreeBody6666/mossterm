/* MossTerm Virtual Screen Control — Root / Shizuku / ADB privilege + VirtualDisplay preview & guardrails. */
const VScreen = (() => {
  const has = m => hasBridge && typeof Codex[m] === 'function';
  let st = {
    enabled: false,
    state: 'IDLE',
    displayId: -1,
    width: 720,
    height: 1280,
    dpi: 320,
    trusted: false,
    modeNote: '未启动虚拟屏。严禁操作主屏幕。',
    privilege: { preferred: 'auto', active: 'none', root: false, shizuku: false, adb: false, summary: '尚未检测' },
    actionsUsed: 0,
    maxActions: 200,
    allowlist: ['com.codexmobile.terminalapp'],
    auditLog: [],
  };
  let frameDataUrl = '', frameNote = '', tryTrusted = true;

  function syncFromNative() {
    if (!has('vscreenState')) return;
    try {
      const next = json(Codex.vscreenState());
      if (next && typeof next === 'object' && 'state' in next) st = Object.assign({}, st, next);
    } catch (_) {}
  }

  function open() {
    syncFromNative();
    showPanel('vscreenPanel');
    render();
  }

  function probe() {
    if (has('vscreenProbe')) {
      try {
        const res = json(Codex.vscreenProbe());
        if (res && typeof res === 'object') st.privilege = Object.assign({}, st.privilege, res);
      } catch (_) {}
    } else {
      st.privilege = { preferred: st.privilege.preferred || 'auto', active: 'none', root: false, shizuku: false, adb: false, summary: '浏览器预览无 Android 权限' };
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
    render();
    renderSummary();
  }

  function setPrivilege(mode) {
    st.privilege.preferred = mode;
    if (has('vscreenSetPrivilege')) {
      try {
        const r = json(Codex.vscreenSetPrivilege(mode));
        if (r && typeof r === 'object') st.privilege = Object.assign({}, st.privilege, r);
      } catch (_) {}
    }
    render();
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
    if (has('vscreenStart')) {
      try {
        const r = json(Codex.vscreenStart(720, 1280, 320, !!tryTrusted));
        if (r?.ok === false) return toast(r.error || '无法启动虚拟屏');
        syncFromNative();
      } catch (_) { return toast('启动虚拟屏失败'); }
    } else {
      st.state = 'RUNNING';
      st.displayId = 2;
      st.trusted = false;
      st.modeNote = '离线示例虚拟屏（displayId=2，未触碰主屏）';
      st.auditLog.unshift('start virtual display 720x1280 (sim)');
      frameDataUrl = makeSimFrame('MossTerm 虚拟屏 #2', '点击画面任意位置测试穿透坐标');
    }
    render();
    renderSummary();
    capture();
  }

  function stop() {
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

  function launchPkg() {
    const pkg = ($('#vsPkgInp')?.value || '').trim();
    if (!pkg) return toast('请输入包名');
    if (st.state !== 'RUNNING') return toast('请先启动虚拟屏');
    if (has('vscreenLaunch')) {
      try {
        const r = json(Codex.vscreenLaunch(pkg));
        if (r?.ok === false) return toast(r.error || '启动被拦截');
        syncFromNative();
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
        setTimeout(capture, 250);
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
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640" viewBox="0 0 360 640"><rect width="360" height="640" fill="#0d1c17"/><rect x="24" y="48" width="312" height="544" rx="22" fill="#132922" stroke="#2c4e41" stroke-width="2"/><text x="180" y="290" fill="#9ee9c9" font-family="sans-serif" font-size="20" font-weight="700" text-anchor="middle">${esc(title)}</text><text x="180" y="328" fill="#8fb0a3" font-family="sans-serif" font-size="13" text-anchor="middle">${esc(sub)}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function sendToHive() {
    if (typeof Hive === 'undefined') return;
    const summary = `虚拟屏状态：${st.state}（displayId=${st.displayId}，权限=${st.privilege?.active || 'none'}，已执行 ${st.actionsUsed}/${st.maxActions} 步）。请结合当前虚拟屏界面继续排查。`;
    Hive.open();
    const inp = $('#hiveInp');
    if (inp) { inp.value = summary; inp.focus(); }
  }

  function accept(id, kind, text) {
    if (id !== 'vscreen') return false;
    const data = json(text);
    if (kind === 'state') {
      st = Object.assign({}, st, data);
      render();
      renderSummary();
    } else if (kind === 'frame') {
      if (data.ok && data.base64) {
        frameDataUrl = 'data:image/png;base64,' + data.base64;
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

  function render() {
    if (!$('#vscreenPanel')) return;
    renderSummary();
    const badge = $('#vsStatus');
    badge.dataset.state = st.state;
    badge.textContent = st.state === 'RUNNING' ? `运行中 #${st.displayId}` : st.state === 'ERROR' ? '异常' : '空闲';
    const toggle = $('#vsEnable');
    toggle.setAttribute('aria-pressed', String(st.enabled));
    toggle.textContent = st.enabled ? '已授权启用' : '点击授权启用';
    for (const b of $$('#vsTiers button')) {
      b.setAttribute('aria-pressed', String(b.dataset.tier === (st.privilege?.preferred || 'auto')));
    }
    const p = st.privilege || {};
    $('#vsProbeGrid').innerHTML =
      `<span class="vs-pill${p.root ? ' ok' : ''}">Root ${p.root ? '可用' : '不可用'}</span>` +
      `<span class="vs-pill${p.shizuku ? ' ok' : ''}">Shizuku ${p.shizuku ? '可用' : '未授权'}</span>` +
      `<span class="vs-pill${p.adb ? ' ok' : ''}">无线 ADB ${p.adb ? '可用' : '未连'}</span>` +
      `<span class="vs-pill">当前：${esc(p.active || 'none')}</span>`;
    $('#vsModeNote').textContent = `${st.modeNote || ''} · 预算 ${st.actionsUsed}/${st.maxActions} 步`;
    const running = st.state === 'RUNNING';
    $('#vsStart').disabled = !st.enabled || running;
    $('#vsStop').disabled = !running;
    $('#vsRefresh').disabled = !running;
    $('#vsBack').disabled = !running;
    $('#vsHome').disabled = !running;
    $('#vsLaunch').disabled = !running;
    $('#vsSendText').disabled = !running;
    const stage = $('#vsStage');
    if (frameDataUrl) stage.innerHTML = `<img src="${frameDataUrl}" alt="虚拟屏画面">`;
    else stage.innerHTML = `<div class="vs-stage-empty">${esc(frameNote || (running ? '虚拟屏已运行，点「刷新画面」捕获帧' : '启动虚拟屏后，AI 将在独立后台屏幕中运行，完全不抢占你的主屏'))}</div>`;
    const allow = $('#vsAllowlist');
    if (allow && document.activeElement !== allow) allow.value = (st.allowlist || []).join(', ');
    const audit = $('#vsAudit');
    const logs = Array.isArray(st.auditLog) ? st.auditLog : [];
    audit.innerHTML = logs.length ? logs.slice(0, 20).map(l => `<div>${esc(l)}</div>`).join('') : '<div>暂无操作记录</div>';
  }

  function bind() {
    $('#btnVscreen')?.addEventListener('click', open);
    $('#hiveVscreen')?.addEventListener('click', open);
    $('#vsClose')?.addEventListener('click', closePanel);
    $('#vsEstop')?.addEventListener('click', emergencyStop);
    $('#vsEnable')?.addEventListener('click', () => setEnabled(!st.enabled));
    $('#vsProbe')?.addEventListener('click', probe);
    $('#vsTiers')?.addEventListener('click', e => {
      const b = e.target.closest('button[data-tier]');
      if (b) setPrivilege(b.dataset.tier);
    });
    $('#vsTrusted')?.addEventListener('change', e => { tryTrusted = !!e.target.checked; });
    $('#vsStart')?.addEventListener('click', start);
    $('#vsStop')?.addEventListener('click', stop);
    $('#vsRefresh')?.addEventListener('click', capture);
    $('#vsBack')?.addEventListener('click', () => doAction('keyevent', 0, 0, 0, 0, '4'));
    $('#vsHome')?.addEventListener('click', () => doAction('keyevent', 0, 0, 0, 0, '3'));
    $('#vsToHive')?.addEventListener('click', sendToHive);
    $('#vsLaunch')?.addEventListener('click', launchPkg);
    $('#vsSaveAllow')?.addEventListener('click', saveAllowlist);
    $('#vsSendText')?.addEventListener('click', () => {
      const inp = $('#vsTextInp');
      const v = (inp?.value || '').trim();
      if (!v) return;
      inp.value = '';
      doAction('text', 0, 0, 0, 0, v);
    });
    $('#vsStage')?.addEventListener('click', e => {
      if (st.state !== 'RUNNING') return;
      const r = e.currentTarget.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = Math.round(((e.clientX - r.left) / r.width) * (st.width || 720));
      const y = Math.round(((e.clientY - r.top) / r.height) * (st.height || 1280));
      doAction('tap', x, y);
    });
    renderSummary();
  }

  return { open, bind, accept, emergencyStop, state: () => st };
})();
