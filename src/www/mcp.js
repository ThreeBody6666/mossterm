/* MossTerm Visual MCP Server Manager (Codex config.toml + Antigravity mcp_config.json)
 * 100% original MIT code. Sensitive env/header values remain masked on read and stay in native layer on sync. */
const McpManager = (() => {
  const PRESETS = [
    {
      id: 'context7',
      label: 'Context7 文档',
      name: 'context7',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@upstash/context7-mcp'],
      envHint: 'CONTEXT7_API_KEY=',
    },
    {
      id: 'filesystem',
      label: '本地文件',
      name: 'filesystem',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '/root'],
      envHint: '',
    },
    {
      id: 'fetch',
      label: '网页抓取',
      name: 'fetch',
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-fetch'],
      envHint: '',
    },
    {
      id: 'github',
      label: 'GitHub',
      name: 'github',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      envHint: 'GITHUB_PERSONAL_ACCESS_TOKEN=',
    },
    {
      id: 'remote',
      label: 'HTTPS 远端',
      name: 'remote-mcp',
      transport: 'http',
      url: 'https://example.com/mcp',
      headerHint: 'Authorization=Bearer ',
    },
  ];

  let activeTarget = 'codex';
  let cache = { ok: true, codexPath: '/root/.codex/config.toml', antigravityPath: '/root/.gemini/antigravity/mcp_config.json', servers: [] };
  let confirmDeleteKey = '';

  function supported() {
    return typeof hasBridge !== 'undefined' && hasBridge && typeof Codex !== 'undefined' && typeof Codex.mcpList === 'function';
  }

  function callJson(fn, ...args) {
    if (!supported() || typeof Codex[fn] !== 'function') {
      return { ok: false, error: '当前预览模式不支持原生 MCP 管理' };
    }
    try {
      return JSON.parse(Codex[fn](...args) || '{}');
    } catch (e) {
      return { ok: false, error: String(e?.message || e || 'MCP 操作异常') };
    }
  }

  function reload() {
    if (!supported()) {
      cache = { ok: false, codexPath: '/root/.codex/config.toml', antigravityPath: '/root/.gemini/antigravity/mcp_config.json', servers: [] };
      return cache;
    }
    const res = callJson('mcpList');
    if (res && res.ok) {
      cache = {
        ok: true,
        codexPath: res.codexPath || '/root/.codex/config.toml',
        antigravityPath: res.antigravityPath || '/root/.gemini/antigravity/mcp_config.json',
        servers: Array.isArray(res.servers) ? res.servers : [],
      };
    }
    return res;
  }

  function countFor(target) {
    return cache.servers.filter(s => s.target === target).length;
  }

  function count() {
    return cache.servers.length;
  }

  function refreshSummary() {
    const btn = $('#btnMcp');
    if (!btn) return;
    btn.hidden = !supported();
    if (btn.hidden) return;
    reload();
    const sum = $('#mcpSummary');
    if (!sum) return;
    const total = cache.servers.length;
    const enabled = cache.servers.filter(s => s.enabled !== false).length;
    sum.textContent = total ? `已启用 ${enabled}/${total}` : '未配置';
  }

  function targetLabel(t) {
    return t === 'antigravity' ? 'Antigravity' : 'Codex';
  }

  function otherTarget(t) {
    return t === 'antigravity' ? 'codex' : 'antigravity';
  }

  function endpointText(s) {
    if (s.transport === 'http') return s.url || '';
    const args = Array.isArray(s.args) && s.args.length ? ' ' + s.args.join(' ') : '';
    return (s.command || '') + args;
  }

  function parseKvLines(text) {
    const map = {};
    const lines = String(text || '').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx <= 0) return { error: `格式应为 KEY=VALUE：${line.slice(0, 32)}` };
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(k)) return { error: `无效键名：${k}` };
      if (!v) continue; // skip blank template placeholders
      map[k] = v;
    }
    return { map };
  }

  function renderServerCard(s) {
    const isHttp = s.transport === 'http';
    const enabled = s.enabled !== false;
    const pairs = isHttp ? (s.headerKeys || []) : (s.envKeys || []);
    const delKey = `${s.target}:${s.name}`;
    const confirming = confirmDeleteKey === delKey;
    const other = otherTarget(s.target);
    return `<article class="mcp-card" data-mcp-name="${esc(s.name)}" data-mcp-target="${esc(s.target)}" data-enabled="${enabled}">
      <div class="mcp-card-top">
        <span class="mcp-card-name">${esc(s.name)}</span>
        <span class="mcp-pill ${isHttp ? 'http' : 'stdio'}">${isHttp ? 'HTTPS' : 'STDIO'}</span>
        <button type="button" class="mcp-switch" data-mcp-act="toggle" aria-pressed="${enabled}">${enabled ? '已启用' : '已停用'}</button>
      </div>
      <div class="mcp-endpoint">${esc(endpointText(s) || '未配置命令或地址')}</div>
      ${pairs.length ? `<div class="mcp-secrets">${pairs.map(p =>
        `<span class="mcp-secret-chip">${esc(p.key)}=${esc(p.masked || '••••')}</span>`).join('')}</div>` : ''}
      <div class="mcp-card-actions">
        <button type="button" data-mcp-act="edit">编辑</button>
        <button type="button" data-mcp-act="sync">同步到 ${targetLabel(other)}</button>
        <button type="button" class="danger" data-mcp-act="delete">${confirming ? '确认删除？' : '删除'}</button>
      </div>
    </article>`;
  }

  function open(back = typeof openSettings === 'function' ? openSettings : Workbench.features, preferTarget, keepConfirm = false) {
    if (!supported()) return toast('请在 Android 应用内或离线演示中管理 MCP 服务器');
    if (preferTarget === 'codex' || preferTarget === 'antigravity') activeTarget = preferTarget;
    else if (typeof state !== 'undefined' && (state.engine === 'codex' || state.engine === 'antigravity')) activeTarget = state.engine;
    if (!keepConfirm) confirmDeleteKey = '';
    const res = reload();
    if (res && res.ok === false && res.error) toast(res.error);

    const list = cache.servers.filter(s => s.target === activeTarget);
    const cfgPath = activeTarget === 'antigravity' ? cache.antigravityPath : cache.codexPath;
    Workbench.page('MCP 服务器', {
      head: `<div class="mcp-tabs" role="group" aria-label="切换引擎 MCP 配置">
        <button type="button" data-mcp-tab="codex" aria-pressed="${activeTarget === 'codex'}">Codex <span class="mcp-cnt">${countFor('codex')}</span></button>
        <button type="button" data-mcp-tab="antigravity" aria-pressed="${activeTarget === 'antigravity'}">Antigravity <span class="mcp-cnt">${countFor('antigravity')}</span></button>
      </div>`,
      body: `<div class="mcp-path">${esc(cfgPath)}</div>` +
        (list.length
          ? `<div class="mcp-list">${list.map(renderServerCard).join('')}</div>`
          : Workbench.empty(`当前 ${targetLabel(activeTarget)} 尚未配置 MCP 服务器`)) +
        Workbench.note('环境变量与请求头密钥在页面中仅脱敏展示；跨引擎同步在原生层直接完成，明文密钥不会进入前端缓存。修改配置后新建会话生效。'),
      foot: `<div class="mcp-foot-row"><button type="button" class="action" id="mcpAddBtn">添加 MCP 服务器</button></div>`,
      back,
    });

    const headEl = $('#workHead');
    if (headEl) headEl.onclick = e => {
      const tab = e.target.closest('[data-mcp-tab]')?.dataset.mcpTab;
      if (tab && tab !== activeTarget) open(back, tab);
    };
    const addBtn = $('#mcpAddBtn');
    if (addBtn) addBtn.onclick = () => openEditor(null, back);

    const bodyEl = $('#workBody');
    if (bodyEl) bodyEl.onclick = e => {
      const btn = e.target.closest('[data-mcp-act]');
      if (!btn) return;
      const card = btn.closest('.mcp-card');
      if (!card) return;
      const name = card.dataset.mcpName;
      const target = card.dataset.mcpTarget;
      const act = btn.dataset.mcpAct;
      const item = cache.servers.find(s => s.target === target && s.name === name);
      if (act === 'toggle' && item) {
        const next = item.enabled === false;
        const r = callJson('mcpToggle', target, name, next);
        if (!r.ok) return toast(r.error || '切换失败');
        toast(next ? `已启用 ${name}` : `已停用 ${name}`);
        refreshSummary();
        open(back, activeTarget);
      } else if (act === 'edit' && item) {
        openEditor(item, back);
      } else if (act === 'sync' && item) {
        const dst = otherTarget(target);
        const r = callJson('mcpSync', target, dst, name);
        if (!r.ok) return toast(r.error || '同步失败');
        toast(`已将 ${name} 同步到 ${targetLabel(dst)}`);
        refreshSummary();
        open(back, activeTarget);
      } else if (act === 'delete') {
        const key = `${target}:${name}`;
        if (confirmDeleteKey !== key) {
          confirmDeleteKey = key;
          open(back, activeTarget, true);
          return;
        }
        confirmDeleteKey = '';
        const r = callJson('mcpDelete', target, name);
        if (!r.ok) return toast(r.error || '删除失败');
        toast(`已删除 ${name}`);
        refreshSummary();
        open(back, activeTarget);
      }
    };
  }

  function openEditor(existing, listBack) {
    const isEdit = !!existing;
    const target = existing ? existing.target : activeTarget;
    let transport = existing ? (existing.transport === 'http' ? 'http' : 'stdio') : 'stdio';
    const keepEnv = new Set((existing?.envKeys || []).map(x => x.key));
    const keepHeaders = new Set((existing?.headerKeys || []).map(x => x.key));

    function renderForm() {
      const isHttp = transport === 'http';
      const keptList = isHttp
        ? (existing?.headerKeys || []).filter(x => keepHeaders.has(x.key))
        : (existing?.envKeys || []).filter(x => keepEnv.has(x.key));

      Workbench.page(isEdit ? `编辑 ${existing.name}` : `新增 ${targetLabel(target)} MCP`, {
        head: isEdit ? '' : `<div class="mcp-presets" id="mcpPresets">${PRESETS.map(p =>
          `<button type="button" data-mcp-preset="${esc(p.id)}">${esc(p.label)}</button>`).join('')}</div>`,
        body: `<div class="mcp-form">
          <label class="mcp-field">服务器名称（字母/数字/._-）
            <input id="mcpNameInp" value="${esc(existing?.name || '')}" ${isEdit ? 'readonly' : ''} placeholder="例如 context7" autocomplete="off" autocapitalize="off" spellcheck="false">
          </label>
          <div class="mcp-transport-row" role="group" aria-label="传输协议">
            <button type="button" data-mcp-tr="stdio" aria-pressed="${!isHttp}">本地进程 (STDIO)</button>
            <button type="button" data-mcp-tr="http" aria-pressed="${isHttp}">远端接口 (HTTPS / SSE)</button>
          </div>
          <div id="mcpStdioFields" ${isHttp ? 'hidden' : ''}>
            <label class="mcp-field">执行命令（Command）
              <input id="mcpCmdInp" value="${esc(existing?.command || '')}" placeholder="例如 npx 或 uvx 或 python3" autocomplete="off" autocapitalize="off" spellcheck="false">
            </label>
            <label class="mcp-field" style="margin-top:8px">启动参数（每行一个参数）
              <textarea id="mcpArgsInp" placeholder="-y&#10;@upstash/context7-mcp" autocapitalize="off" spellcheck="false">${esc((existing?.args || []).join('\n'))}</textarea>
            </label>
          </div>
          <div id="mcpHttpFields" ${isHttp ? '' : 'hidden'}>
            <label class="mcp-field">服务器地址（仅限 https:// 或本机 127.0.0.1 / localhost）
              <input id="mcpUrlInp" value="${esc(existing?.url || '')}" placeholder="https://example.com/mcp" autocomplete="off" autocapitalize="off" spellcheck="false">
            </label>
          </div>
          ${keptList.length ? `<div class="mcp-field"><span style="font-size:12px;color:var(--sub)">已保存的${isHttp ? '请求头' : '环境变量'}（点 × 移除，不改则自动保留原值）</span>
            <div class="mcp-secrets" id="mcpKeptSecrets">${keptList.map(p =>
              `<span class="mcp-secret-chip">${esc(p.key)}=${esc(p.masked || '••••')}<button type="button" data-mcp-drop-key="${esc(p.key)}" aria-label="移除 ${esc(p.key)}">×</button></span>`).join('')}</div></div>` : ''}
          <label class="mcp-field">${isHttp ? '新增或覆盖请求头（每行 KEY=VALUE，留空行忽略）' : '新增或覆盖环境变量（每行 KEY=VALUE，留空行忽略）'}
            <textarea id="mcpKvInp" placeholder="${isHttp ? 'Authorization=Bearer ...' : 'API_KEY=...'}" autocapitalize="off" spellcheck="false"></textarea>
          </label>
        </div>`,
        foot: `<div class="mcp-foot-row"><button type="button" id="mcpCancelBtn">取消</button><button type="button" class="action" id="mcpSaveBtn">保存配置</button></div>`,
        back: () => open(listBack, target),
      });

      const presetsEl = $('#mcpPresets');
      if (presetsEl) presetsEl.onclick = e => {
        const pid = e.target.closest('[data-mcp-preset]')?.dataset.mcpPreset;
        const p = PRESETS.find(x => x.id === pid);
        if (!p) return;
        transport = p.transport;
        renderForm();
        $('#mcpNameInp').value = p.name;
        if (p.transport === 'http') {
          $('#mcpUrlInp').value = p.url || '';
          $('#mcpKvInp').value = p.headerHint || '';
        } else {
          $('#mcpCmdInp').value = p.command || '';
          $('#mcpArgsInp').value = (p.args || []).join('\n');
          $('#mcpKvInp').value = p.envHint || '';
        }
      };

      const bodyEl = $('#workBody');
      if (bodyEl) bodyEl.onclick = e => {
        const tr = e.target.closest('[data-mcp-tr]')?.dataset.mcpTr;
        if (tr && tr !== transport) {
          const curName = $('#mcpNameInp')?.value || '';
          const curCmd = $('#mcpCmdInp')?.value || '';
          const curArgs = $('#mcpArgsInp')?.value || '';
          const curUrl = $('#mcpUrlInp')?.value || '';
          transport = tr;
          renderForm();
          if (!isEdit && $('#mcpNameInp')) $('#mcpNameInp').value = curName;
          if ($('#mcpCmdInp') && curCmd) $('#mcpCmdInp').value = curCmd;
          if ($('#mcpArgsInp') && curArgs) $('#mcpArgsInp').value = curArgs;
          if ($('#mcpUrlInp') && curUrl) $('#mcpUrlInp').value = curUrl;
          return;
        }
        const dropKey = e.target.closest('[data-mcp-drop-key]')?.dataset.mcpDropKey;
        if (dropKey) {
          if (transport === 'http') keepHeaders.delete(dropKey);
          else keepEnv.delete(dropKey);
          renderForm();
        }
      };

      const cancelBtn = $('#mcpCancelBtn');
      if (cancelBtn) cancelBtn.onclick = () => open(listBack, target);
      const saveBtn = $('#mcpSaveBtn');
      if (saveBtn) saveBtn.onclick = () => {
        const name = ($('#mcpNameInp')?.value || '').trim();
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(name) || name === '.' || name === '..') {
          return toast('服务器名称仅支持 1-64 位字母、数字、._-');
        }
        const kvParsed = parseKvLines($('#mcpKvInp')?.value || '');
        if (kvParsed.error) return toast(kvParsed.error);

        const spec = {
          transport,
          enabled: existing ? existing.enabled !== false : true,
        };
        if (transport === 'http') {
          const url = ($('#mcpUrlInp')?.value || '').trim();
          if (!url) return toast('请填写 HTTPS 或本机回环地址');
          spec.url = url;
          spec.headers = kvParsed.map;
          spec.keepHeaderKeys = Array.from(keepHeaders);
        } else {
          const cmd = ($('#mcpCmdInp')?.value || '').trim();
          if (!cmd) return toast('请填写执行命令');
          spec.command = cmd;
          spec.args = ($('#mcpArgsInp')?.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
          spec.env = kvParsed.map;
          spec.keepEnvKeys = Array.from(keepEnv);
        }

        const r = callJson('mcpUpsert', target, name, JSON.stringify(spec));
        if (!r.ok) return toast(r.error || '保存失败');
        toast(`已保存 ${name}`);
        refreshSummary();
        open(listBack, target);
      };
    }

    renderForm();
  }

  return {
    open,
    refreshSummary,
    count,
    presets: () => PRESETS.slice(),
    reload,
  };
})();
