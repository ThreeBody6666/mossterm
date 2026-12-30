/* MossTerm SSH Remote Host Manager — 100% original MIT code.
 * Private keys are write-only to native 0600 storage and never echoed back into JS. */
const SshManager = (() => {
  let cache = { ok: true, hosts: [] };
  let confirmDeleteId = '';
  const probeStatus = new Map(); // id -> { state:'running'|'ok'|'bad', detail, agents:[] }
  const activeJobs = new Map();  // execId -> { onOut, onErr, onExit }
  let activeConsole = null;      // { hostId, lines:[], runningId:'' }

  function supported() {
    return typeof hasBridge !== 'undefined' && hasBridge && typeof Codex !== 'undefined' && typeof Codex.sshList === 'function';
  }

  function callJson(fn, ...args) {
    if (!supported() || typeof Codex[fn] !== 'function') {
      return { ok: false, error: '当前预览模式不支持 SSH 远程主机' };
    }
    try {
      return JSON.parse(Codex[fn](...args) || '{}');
    } catch (e) {
      return { ok: false, error: String(e?.message || e || 'SSH 操作异常') };
    }
  }

  function reload() {
    if (!supported()) {
      cache = { ok: false, hosts: [] };
      return cache;
    }
    const r = callJson('sshList');
    if (r && r.ok) cache = { ok: true, hosts: Array.isArray(r.hosts) ? r.hosts : [] };
    return r;
  }

  function refreshSummary() {
    const btn = $('#btnSsh');
    if (!btn) return;
    btn.hidden = !supported();
    if (btn.hidden) return;
    reload();
    const el = $('#sshSummary');
    if (el) el.textContent = cache.hosts.length ? `${cache.hosts.length} 台主机` : '未配置';
  }

  function accept(id, kind, text) {
    const job = activeJobs.get(id);
    if (!job) return false;
    if (kind === 'out') job.onOut?.(String(text || ''));
    else if (kind === 'err' || kind === 'error') job.onErr?.(String(text || ''));
    else if (kind === 'exit') {
      activeJobs.delete(id);
      job.onExit?.(Number(text));
    }
    return true;
  }

  function agentLabel(a) {
    if (a === 'antigravity') return 'Antigravity';
    if (a === 'shell') return 'Shell';
    return 'Codex';
  }

  function renderHostCard(h) {
    const st = probeStatus.get(h.id);
    const confirming = confirmDeleteId === h.id;
    const isCurrent = typeof state !== 'undefined' && state.sshHost && state.sshHost.id === h.id;
    const canChat = typeof Codex !== 'undefined' && typeof Codex.openSshSession === 'function';
    const statusChip = st
      ? `<span class="ssh-chip ${st.state === 'ok' ? 'ok' : st.state === 'bad' ? 'bad' : ''}">${esc(st.detail)}</span>`
      : '';
    return `<article class="ssh-card${isCurrent ? ' active' : ''}" data-ssh-id="${esc(h.id)}">
      <div class="ssh-card-top">
        <span class="ssh-card-name">${esc(h.name || h.host)}</span>
        ${isCurrent ? '<span class="ssh-badge">当前会话</span>' : ''}
        <span class="ssh-badge">${esc(agentLabel(h.remoteAgent))}</span>
        <span class="ssh-badge muted">:${esc(String(h.port || 22))}</span>
      </div>
      <div class="ssh-addr">${esc(`${h.user}@${h.host}`)} · ${esc(h.remoteWorkdir || '~')}</div>
      <div class="ssh-meta">
        <span class="ssh-chip ${h.hasKey ? 'ok' : ''}">${h.hasKey ? '私钥 ' + esc(h.keyFingerprint || '已保存') : h.authType === 'agent' ? 'Agent 认证' : '未配置私钥'}</span>
        ${statusChip}
      </div>
      <div class="ssh-actions">
        ${canChat ? `<button type="button" class="primary" data-ssh-act="chat">${isCurrent ? '重新连接会话' : '启动远程会话'}</button>` : ''}
        <button type="button" ${canChat ? '' : 'class="primary" '}data-ssh-act="console">远程命令</button>
        <button type="button" data-ssh-act="probe" ${st?.state === 'running' ? 'disabled' : ''}>${st?.state === 'running' ? '测试中…' : '测试连接'}</button>
        <button type="button" data-ssh-act="edit">编辑</button>
        <button type="button" class="danger" data-ssh-act="delete">${confirming ? '确认删除？' : '删除'}</button>
      </div>
    </article>`;
  }

  function runProbe(host, back) {
    if (typeof Codex.sshProbe !== 'function') return toast('当前环境不支持 SSH 连通性测试');
    const execId = Codex.sshProbe(host.id);
    if (!execId) return toast('无法启动 SSH 探测');
    const lines = [];
    probeStatus.set(host.id, { state: 'running', detail: '正在连接…', agents: [] });
    open(back, true);
    activeJobs.set(execId, {
      onOut: line => lines.push(line),
      onErr: line => lines.push(line),
      onExit: code => {
        const out = lines.join('\n');
        const ok = code === 0 && out.includes('MOSSTERM_SSH_OK');
        const agents = [];
        if (out.includes('AGENT:codex')) agents.push('Codex');
        if (out.includes('AGENT:antigravity')) agents.push('Antigravity');
        const osLine = lines.find(l => l && !l.startsWith('MOSSTERM_SSH_OK') && !l.startsWith('AGENT:')) || '';
        const detail = ok
          ? `已连通${osLine ? ' · ' + osLine.slice(0, 28) : ''}${agents.length ? ' · ' + agents.join('/') : ''}`
          : `连接失败 (exit ${code})`;
        probeStatus.set(host.id, { state: ok ? 'ok' : 'bad', detail, agents });
        toast(ok ? `${host.name} 连接成功` : `${host.name} 连接失败`);
        if (panel === 'work' && $('#workTitle')?.textContent === 'SSH 远程主机') open(back, true);
      },
    });
  }

  function open(back = typeof openSettings === 'function' ? openSettings : Workbench.features, keepConfirm = false) {
    if (!supported()) return toast('请在 Android 应用内或离线演示中管理 SSH 远程主机');
    if (!keepConfirm) confirmDeleteId = '';
    const r = reload();
    if (r && r.ok === false && r.error) toast(r.error);

    Workbench.page('SSH 远程主机', {
      body: (cache.hosts.length
        ? `<div class="ssh-list">${cache.hosts.map(renderHostCard).join('')}</div>`
        : Workbench.empty('尚未添加 SSH 远程主机')) +
        Workbench.note('私钥以 0600 权限仅写入本机 /root/.ssh/，页面只展示 SHA-256 指纹摘要、绝不回显明文；删除主机时同步彻底销毁对应私钥。'),
      foot: `<div class="ssh-foot-row"><button type="button" class="action" id="sshAddBtn">添加远程主机</button></div>`,
      back,
    });

    const addBtn = $('#sshAddBtn');
    if (addBtn) addBtn.onclick = () => openEditor(null, back);

    const bodyEl = $('#workBody');
    if (bodyEl) bodyEl.onclick = e => {
      const btn = e.target.closest('[data-ssh-act]');
      if (!btn) return;
      const card = btn.closest('.ssh-card');
      const id = card?.dataset.sshId;
      const host = cache.hosts.find(h => h.id === id);
      if (!host) return;
      const act = btn.dataset.sshAct;
      if (act === 'chat') return typeof openSshChat === 'function' && openSshChat(host);
      if (act === 'console') return openConsole(host, back);
      if (act === 'probe') return runProbe(host, back);
      if (act === 'edit') return openEditor(host, back);
      if (act === 'delete') {
        if (confirmDeleteId !== id) {
          confirmDeleteId = id;
          open(back, true);
          return;
        }
        confirmDeleteId = '';
        const del = callJson('sshDelete', id);
        if (!del.ok) return toast(del.error || '删除失败');
        probeStatus.delete(id);
        toast(`已删除 ${host.name}`);
        refreshSummary();
        open(back);
      }
    };
  }

  function openEditor(existing, listBack) {
    const isEdit = !!existing;
    Workbench.page(isEdit ? `编辑 ${existing.name}` : '新增 SSH 远程主机', {
      body: `<div class="ssh-form">
        <label class="ssh-field">主机备注名
          <input id="sshNameInp" value="${esc(existing?.name || '')}" placeholder="例如 办公室 Mac / 云服务器" autocomplete="off">
        </label>
        <div class="ssh-grid2">
          <label class="ssh-field">主机地址（域名或 IP）
            <input id="sshHostInp" value="${esc(existing?.host || '')}" placeholder="192.168.1.42 或 dev.example.com" autocomplete="off" autocapitalize="off" spellcheck="false">
          </label>
          <label class="ssh-field">端口
            <input id="sshPortInp" type="number" min="1" max="65535" value="${esc(String(existing?.port || 22))}">
          </label>
        </div>
        <div class="ssh-grid2">
          <label class="ssh-field">用户名
            <input id="sshUserInp" value="${esc(existing?.user || '')}" placeholder="例如 root 或 ubuntu" autocomplete="off" autocapitalize="off" spellcheck="false">
          </label>
          <label class="ssh-field">默认远端引擎
            <select id="sshAgentSel">
              <option value="codex" ${(existing?.remoteAgent || 'codex') === 'codex' ? 'selected' : ''}>Codex</option>
              <option value="antigravity" ${existing?.remoteAgent === 'antigravity' ? 'selected' : ''}>Antigravity</option>
              <option value="shell" ${existing?.remoteAgent === 'shell' ? 'selected' : ''}>纯 Shell</option>
            </select>
          </label>
        </div>
        <label class="ssh-field">远端工作目录（~ 或绝对路径）
          <input id="sshDirInp" value="${esc(existing?.remoteWorkdir || '~')}" placeholder="~/workspace 或 /srv/app" autocomplete="off" autocapitalize="off" spellcheck="false">
        </label>
        ${existing?.hasKey ? `<div class="ssh-key-status"><span>已安全保存私钥 · ${esc(existing.keyFingerprint || '0600')}</span><label><input type="checkbox" id="sshClearKey"> 清除已有私钥</label></div>` : ''}
        <label class="ssh-field">${existing?.hasKey ? '更换私钥（留空则自动保留已有私钥）' : 'OpenSSH / PEM 私钥（仅写入 0600 文件，不回显）'}
          <textarea id="sshKeyInp" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----" autocapitalize="off" spellcheck="false"></textarea>
        </label>
      </div>`,
      foot: `<div class="ssh-foot-row"><button type="button" id="sshCancelBtn">取消</button><button type="button" class="action" id="sshSaveBtn">保存主机</button></div>`,
      back: () => open(listBack),
    });

    const cancelBtn = $('#sshCancelBtn');
    if (cancelBtn) cancelBtn.onclick = () => open(listBack);
    const saveBtn = $('#sshSaveBtn');
    if (saveBtn) saveBtn.onclick = () => {
      const payload = {
        id: existing?.id || '',
        name: ($('#sshNameInp')?.value || '').trim(),
        host: ($('#sshHostInp')?.value || '').trim(),
        port: Number($('#sshPortInp')?.value || 22),
        user: ($('#sshUserInp')?.value || '').trim(),
        remoteWorkdir: ($('#sshDirInp')?.value || '~').trim() || '~',
        remoteAgent: $('#sshAgentSel')?.value || 'codex',
        authType: 'key',
        privateKey: $('#sshKeyInp')?.value || '',
        clearKey: !!$('#sshClearKey')?.checked,
      };
      if (!payload.host || !payload.user) return toast('请填写主机地址和用户名');
      const r = callJson('sshUpsert', JSON.stringify(payload));
      if (!r.ok) return toast(r.error || '保存失败');
      toast(`已保存 ${r.host?.name || payload.host}`);
      refreshSummary();
      open(listBack);
    };
  }

  function openConsole(host, listBack) {
    activeConsole = { hostId: host.id, lines: [`# ${host.user}@${host.host}:${host.port} (${host.remoteWorkdir || '~'})`], runningId: '' };
    const quickCmds = [
      ['git status', 'git status -sb'],
      ['系统信息', 'uname -a'],
      ['目录文件', 'ls -la'],
      ['检查 Agent', 'command -v codex antigravity || true'],
    ];

    function renderOut() {
      const box = $('#sshConsoleOut');
      if (box && activeConsole && activeConsole.hostId === host.id) {
        box.textContent = activeConsole.lines.join('\n');
        box.scrollTop = box.scrollHeight;
      }
      const runBtn = $('#sshConsoleRun');
      if (runBtn) runBtn.disabled = !!activeConsole?.runningId;
    }

    function runRemote(cmd) {
      const clean = String(cmd || '').trim();
      if (!clean) return;
      if (activeConsole.runningId) return toast('上一条远程命令仍在运行');
      if (typeof Codex.sshExec !== 'function') return toast('当前环境不支持远程执行');
      const execId = Codex.sshExec(host.id, clean);
      if (!execId) return toast('无法启动远程命令');
      activeConsole.runningId = execId;
      activeConsole.lines.push(`\n$ ${clean}`);
      renderOut();
      activeJobs.set(execId, {
        onOut: line => { activeConsole.lines.push(line); renderOut(); },
        onErr: line => { activeConsole.lines.push('[stderr] ' + line); renderOut(); },
        onExit: code => {
          activeConsole.lines.push(`[exit ${code}]`);
          if (activeConsole.runningId === execId) activeConsole.runningId = '';
          renderOut();
        },
      });
    }

    Workbench.page(`远程 · ${host.name}`, {
      head: `<div class="ssh-console-quick" id="sshQuickCmds">${quickCmds.map(([label, cmd]) =>
        `<button type="button" data-ssh-cmd="${esc(cmd)}">${esc(label)}</button>`).join('')}</div>`,
      body: `<pre class="ssh-console-out" id="sshConsoleOut"></pre>`,
      foot: `<div class="ssh-console-in"><input id="sshCmdInp" placeholder="在远端执行命令…" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="action" id="sshConsoleRun">执行</button></div>`,
      back: () => open(listBack),
    });

    renderOut();
    const quickEl = $('#sshQuickCmds');
    if (quickEl) quickEl.onclick = e => {
      const cmd = e.target.closest('[data-ssh-cmd]')?.dataset.sshCmd;
      if (cmd) runRemote(cmd);
    };
    const runBtn = $('#sshConsoleRun');
    const inp = $('#sshCmdInp');
    if (runBtn) runBtn.onclick = () => {
      const cmd = inp?.value || '';
      if (inp) inp.value = '';
      runRemote(cmd);
    };
    if (inp) inp.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); runBtn?.click(); }
    };
  }

  return { open, refreshSummary, accept, reload };
})();
