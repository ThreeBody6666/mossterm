/* ═══════════════════════════════════════════════════
   Codex UI · 应用逻辑
   原生侧通过 window.onNative(id, kind, text) 回推命令输出。

   两条 ACP 通道：
   1) 原生（首选）：CodexShellXX 的 acpStart/acpPrompt/acpStop，持久 codex-acp 子进程；
   2) HTTP 降级：assets/www/acp-bridge.mjs 在 proot 内跑 Node，暴露
      http://127.0.0.1:17817 的 /health /prompt /events(SSE) /stop。
      只有在原生桥不存在或启动失败时才会启用。
   ═══════════════════════════════════════════════════ */

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const ENGINE = {
  codex:       { name: 'Codex',  ph: '给 Codex 发消息…' },
  antigravity: { name: '反重力',  ph: '给反重力发消息…' },
  both:        { name: '双引擎',  ph: '发给双引擎…' },
};

const state = {
  engine: 'codex',
  messages: [],          // {role, text, tool?, pending?, status?}
  sessions: [],
  busy: false,
  job: null,             // 当前命令 id
  acpMsg: null,          // 当前 ACP 流式消息
  acpTools: {},          // toolCallId -> 消息对象
};

const hasBridge = typeof Codex !== 'undefined';
let acpReady = false;

/* ACP 传输状态 */
const ACP = {
  mode: 'native',        // native | http | none
  nativeBroken: false,
  httpTried: false,
  lastPrompt: '',
};

const HTTP_BASE = 'http://127.0.0.1:17817';

/* ─────────── 启动 ─────────── */
function boot() {
  bindUI();
  loadEngine();
  loadSessions();
  autosize();
  render();
  if (hasBridge) {
    try {
      const info = JSON.parse(Codex.info());
      if (!info.runtime || !info.launcher) {
        toast('运行时未就绪，命令可能无法执行');
      }
      if (typeof Codex.acpStart !== 'function') {
        ACP.mode = 'http';     // 旧版 Java 桥：直接走 HTTP
      } else {
        // 预热：异步起 codex-acp，不阻塞 UI
        try { Codex.acpStart(); } catch (_) {}
      }
    } catch (_) {}
  }
}

/* ─────────── 引擎 ─────────── */
function loadEngine() {
  let e = 'codex';
  if (hasBridge) { try { e = Codex.getEngine() || 'codex'; } catch (_) {} }
  setEngine(e, false);
}

function setEngine(e, persist = true) {
  if (!ENGINE[e]) e = 'codex';
  state.engine = e;
  document.body.dataset.engine = e;
  $('#engName').textContent = ENGINE[e].name;
  $('#inp').placeholder = ENGINE[e].ph;
  $$('.opt').forEach(o => o.setAttribute('aria-selected', String(o.dataset.eng === e)));
  if (persist && hasBridge) { try { Codex.setEngine(e); } catch (_) {} }
}

/* ─────────── 会话 ─────────── */
function loadSessions() {
  if (!hasBridge) return;
  try {
    const raw = Codex.prefs('sessions', null);
    if (raw) state.sessions = JSON.parse(raw) || [];
  } catch (_) { state.sessions = []; }
}

function saveSessions() {
  if (!hasBridge) return;
  try { Codex.prefs('sessions', JSON.stringify(state.sessions.slice(0, 40))); } catch (_) {}
}

/** 新对话：真正丢掉旧的 codex session，下次 acpStart 会重新 session/new。 */
function newSession() {
  if (state.messages.length) {
    state.sessions.unshift({
      id: Date.now(),
      title: (state.messages[0]?.text || '新对话').slice(0, 26),
    });
    saveSessions();
  }
  if (hasBridge) {
    if (typeof Codex.acpStop === 'function') {
      try { Codex.acpStop(); } catch (_) {}
    }
    if (ACP.mode === 'http') stopHttpBridge();
  }
  state.messages = [];
  state.busy = false;
  state.job = null;
  state.acpMsg = null;
  state.acpTools = {};
  acpReady = false;
  ACP.nativeBroken = false;
  ACP.httpTried = false;
  ACP.mode = (hasBridge && typeof Codex.acpStart === 'function') ? 'native' : 'http';
  ACP.lastPrompt = '';
  render();
  renderSessions();
  closeDrawer();
  // 立刻重开一个干净的 codex-acp 会话（失败也不吵，下一条消息会再试）
  if (hasBridge) {
    if (typeof Codex.acpStart === 'function' && ACP.mode === 'native') {
      try { Codex.acpStart(); } catch (_) {}
    }
  }
  $('#inp').focus();
}

/* ─────────── 渲染 ─────────── */
function render() {
  const feed = $('#feed');
  const hero = $('#hero');
  const empty = state.messages.length === 0;
  hero.classList.toggle('hide', !empty);

  $$('.msg', feed).forEach(n => n.remove());
  for (const m of state.messages) feed.appendChild(messageNode(m));
  scrollBottom();
}

/** 只更新一条消息的 DOM，避免每个 chunk 都全量重建（长对话会卡）。 */
function patchMsg(m) {
  const idx = state.messages.indexOf(m);
  if (idx < 0) return;
  const node = $$('.msg', $('#feed'))[idx];
  if (!node) { render(); return; }
  const body = node.querySelector('.mbody');
  if (body) body.innerHTML = msgBodyHTML(m);
  if (m.tool) {
    const h = node.querySelector('.tool-h');
    if (h) h.onclick = () => h.parentElement.classList.toggle('open');
  }
  scrollBottom();
}

function msgBodyHTML(m) {
  if (m.tool) return toolHTML(m.tool);
  if (m.pending) return (m.status ? `<div class="mstat">${esc(m.status)}</div>` : '') + dotsHTML();
  return md(m.text);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 极轻量 markdown：代码块、行内代码、粗体、列表、段落 */
function md(s) {
  const blocks = [];
  let t = String(s ?? '').replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });

  t = esc(t);
  t = t.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

  const lines = t.split('\n');
  let out = '', list = null;
  for (const ln of lines) {
    const ul = ln.match(/^\s*[-*]\s+(.*)$/);
    const ol = ln.match(/^\s*\d+\.\s+(.*)$/);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (list !== tag) { if (list) out += `</${list}>`; out += `<${tag}>`; list = tag; }
      out += `<li>${(ul || ol)[1]}</li>`;
      continue;
    }
    if (list) { out += `</${list}>`; list = null; }
    out += ln + '\n';
  }
  if (list) out += `</${list}>`;

  out = out.split(/\n{2,}/).map(p =>
    /^<(ul|ol|pre|h[1-6]|\u0000)/.test(p.trim()) || !p.trim() ? p : `<p>${p.replace(/\n/g, '<br>')}</p>`
  ).join('');

  out = out.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[+i]);
  return out;
}

function messageNode(m) {
  const d = document.createElement('div');
  d.className = `msg ${m.role}`;

  const isUser = m.role === 'user';
  const who = isUser ? '你' : ENGINE[state.engine].name;
  const ava = isUser ? '你' : (state.engine === 'antigravity' ? 'A' : state.engine === 'both' ? '⇄' : 'C');

  d.innerHTML = `
    <div class="mhead"><span class="mava">${esc(ava)}</span>${esc(who)}</div>
    <div class="mbody">${msgBodyHTML(m)}</div>
  `;
  if (m.tool) {
    const h = $('.tool-h', d);
    if (h) h.onclick = () => h.parentElement.classList.toggle('open');
  }
  return d;
}

function dotsHTML() {
  return '<span class="dots"><i></i><i></i><i></i></span>';
}

function toolHTML(t) {
  const st = t.status === 'run' ? 'run' : t.status === 'ok' ? 'ok' : 'bad';
  const label = { run: '运行中', ok: '完成', bad: '失败' }[st];
  const out = t.output || '';
  return `
    <div class="tool ${t.open ? 'open' : ''}">
      <div class="tool-h">
        <span class="tool-ic">
          <svg viewBox="0 0 24 24"><path d="M8 10l4 3-4 3M13 16h4"/></svg>
        </span>
        <span class="tool-nm">${esc(t.name || 'exec')}</span>
        <span class="tool-st ${st}">${label}</span>
      </div>
      <div class="tool-b"><div class="tool-cmd">$ ${esc(t.cmd || '')}</div>${esc(out)}</div>
    </div>`;
}

function scrollBottom() {
  const f = $('#feed');
  requestAnimationFrame(() => { f.scrollTop = f.scrollHeight; });
}

/* ─────────── 发送 ─────────── */
function send(text) {
  text = (text ?? '').trim();
  if (!text || state.busy) return;

  state.messages.push({ role: 'user', text });
  $('#inp').value = '';
  autosize();
  updateSendState();
  render();

  callEngine(text);
}

/** 把输入交给引擎：Codex 走 ACP；其他引擎保留 shell 通道。 */
function callEngine(prompt) {
  state.busy = true;
  state.acpTools = {};

  const ph = { role: 'assistant', text: '', pending: true, status: '' };
  state.messages.push(ph);
  state.acpMsg = ph;
  render();

  if (!hasBridge) {
    setTimeout(() => {
      ph.pending = false;
      ph.status = '';
      ph.text = `当前在浏览器预览模式，没有原生桥。\n\n收到：**${prompt}**\n\n装进 APK 后会由 \`codex-acp\` 真正执行。`;
      state.busy = false;
      render(); updateSendState();
    }, 600);
    return;
  }

  if (state.engine !== 'antigravity') {
    ACP.lastPrompt = prompt;
    if (ACP.mode === 'native' && !ACP.nativeBroken && typeof Codex.acpPrompt === 'function') {
      startNative(prompt, ph);
    } else {
      startHttp(prompt, ph);
    }
    return;
  }

  // 反重力/双引擎的旧通道：一次性 shell 验证链路
  const cmd = `agy --version 2>&1 | head -1`;
  const id = Codex.exec(cmd);
  state.job = id;

  ph.tool = {
    name: `agy · ${ENGINE[state.engine].name}`,
    cmd,
    status: 'run',
    output: '',
    open: false,
  };
  render();
}

function startNative(prompt, ph) {
  try {
    acpReady = false;
    ph.status = '正在连接 Codex…';
    const id = Codex.acpPrompt(prompt);
    if (id === '-1') {
      // Java 侧已 emit acp_error，这里不重复报错
      state.job = 'acp:' + id;
      return;
    }
    state.job = 'acp:' + id;
    patchMsg(ph);
  } catch (err) {
    escalateToHttp(ph, String(err));
  }
}

/** 原生桥起不来时，自动切到 Node HTTP 桥并重发当前这条消息。 */
function escalateToHttp(ph, reason, retry = true) {
  if (!ph || state.messages.indexOf(ph) < 0) {
    ph = { role: 'assistant', text: '', pending: true, status: '' };
    state.messages.push(ph);
    state.acpMsg = ph;
  }
  if (ACP.httpTried) {
    ph.pending = false;
    ph.status = '';
    ph.text = `**Codex 连接失败**\n\n\`${reason}\``;
    state.busy = false;
    state.acpMsg = null;
    render(); updateSendState();
    return;
  }
  ACP.httpTried = true;
  ACP.nativeBroken = true;
  ACP.mode = 'http';
  try { if (typeof Codex.acpStop === 'function') Codex.acpStop(); } catch (_) {}
  ph.pending = true;
  ph.status = '原生 ACP 桥不可用，切换本地 HTTP 桥…';
  patchMsg(ph);
  const prompt = ACP.lastPrompt;
  if (retry && prompt) startHttp(prompt, ph);
}

/* ─────────── 原生 ACP 事件 ─────────── */
function handleAcpEvent(kind, text) {
  const m = state.acpMsg;

  if (kind === 'acp_status') {
    if (m && m.pending) { m.status = text; patchMsg(m); }
    return;
  }
  if (kind === 'acp_ready') {
    acpReady = true;
    if (m && m.pending) { m.status = 'Codex 已就绪，正在思考…'; patchMsg(m); }
    return;
  }
  if (kind === 'acp_auth') {
    acpReady = false;
    finishWithError(text);
    return;
  }
  if (kind === 'acp_error') {
    acpReady = false;
    const startupFailure = /启动失败|未就绪|连接已断开|进程已退出|会话已关闭/.test(text);
    if (startupFailure && state.engine !== 'antigravity') {
      escalateToHttp(m || { role: 'assistant', text: '', pending: true }, text, true);
      return;
    }
    finishWithError(text);
    return;
  }
  if (kind === 'acp_done') {
    let result = {};
    try { result = JSON.parse(text || '{}'); } catch (_) {}
    if (m) {
      m.pending = false;
      m.status = '';
      if (!m.text) {
        m.text = result.stopReason === 'cancelled'
          ? '（已取消）'
          : '（本轮结束，没有文本输出）';
      }
      patchMsg(m);
    }
    state.busy = false;
    state.job = null;
    state.acpMsg = null;          // 关键：不归零的话下一轮会续写到上一轮
    state.acpTools = {};
    updateSendState(); scrollBottom();
    return;
  }
  if (kind === 'acp_update') {
    handleAcpUpdate(text);
  }
}

function finishWithError(text) {
  const m = state.acpMsg;
  if (m) {
    m.pending = false;
    m.status = '';
    m.text = (m.text ? m.text + '\n\n' : '') + `**Codex 出错**\n\n${text}`;
    patchMsg(m);
  } else {
    state.messages.push({ role: 'assistant', text: `**Codex 出错**\n\n${text}` });
    render();
  }
  state.busy = false;
  state.job = null;
  state.acpMsg = null;
  state.acpTools = {};
  updateSendState();
  scrollBottom();
}

function handleAcpUpdate(raw) {
  let payload;
  try { payload = JSON.parse(raw); } catch (_) { return; }
  const u = payload.update || {};
  const type = u.sessionUpdate || '';

  if (type === 'agent_message_chunk') {
    const c = u.content || {};
    const meta = u._meta || {};
    // 空收尾 chunk（codex-acp-bridge/completed=true，text 为空）不追加
    if (c.type === 'text' && typeof c.text === 'string' && c.text.length > 0) {
      let m = state.acpMsg;
      if (!m) { m = { role: 'assistant', text: '' }; state.messages.push(m); state.acpMsg = m; render(); }
      m.pending = false;
      m.status = '';
      m.text = (m.text || '') + c.text;
      patchMsg(m);
    } else if (meta['codex-acp-bridge/completed'] === true) {
      if (state.acpMsg) { state.acpMsg.pending = false; state.acpMsg.status = ''; patchMsg(state.acpMsg); }
    }
    return;
  }

  if (type === 'agent_thought_chunk') return;

  if (type === 'tool_call' || type === 'tool_call_update') {
    if (isHookNoise(u)) return;
    upsertAcpTool(u);
    render(); scrollBottom();
  }
}

/** Codex 的 hook 事件（sessionStart / userPromptSubmit / stop …）会被投影成
 *  tool_call。实测 title 常常为空，稳定标识是 toolCallId 前缀 `codex-hook-`
 *  （形如 codex-hook-user-prompt-submit:0:/root/.codex/hooks.json）。 */
function isHookNoise(u) {
  const title = String(u.title || u.name || '');
  if (/^\s*hook\b/i.test(title)) return true;
  const tid = String(u.toolCallId || u.id || '');
  if (/^codex-hook[-:]/i.test(tid)) return true;
  if (/hook/i.test(tid) && /sessionStart|userPromptSubmit|SessionStart|UserPromptSubmit/i.test(tid)) return true;
  const raw = u.rawInput;
  if (raw && typeof raw === 'object') {
    try {
      const s = JSON.stringify(raw);
      if (/hook/i.test(s) && /sessionStart|userPromptSubmit|SessionStart|UserPromptSubmit/.test(s)) return true;
    } catch (_) {}
  }
  return false;
}

function upsertAcpTool(u) {
  const id = u.toolCallId || u.id || ('tool-' + Date.now());
  let m = state.acpTools[id];
  if (!m) {
    m = {
      role: 'assistant',
      tool: {
        name: u.title || u.name || '工具',
        cmd: u.title || u.toolCallId || '',
        status: 'run',
        output: '',
        open: false,
      },
    };
    state.acpTools[id] = m;
    state.messages.push(m);
  } else {
    if (u.title) m.tool.name = u.title;
    if (u.name) m.tool.name = u.name;
    if (u.title) m.tool.cmd = u.title;
  }
  if (u.status) {
    m.tool.status = u.status === 'completed' ? 'ok'
      : (u.status === 'failed' || u.status === 'cancelled') ? 'bad' : 'run';
  }
  if (u.content) {
    const extra = toolContentText(u.content);
    if (extra) m.tool.output = (m.tool.output || '') + extra;
  }
  if (m.tool.output.length > 8000) m.tool.output = m.tool.output.slice(-8000);
}

function toolContentText(content) {
  if (!Array.isArray(content)) return '';
  let out = '';
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'content' && item.content) {
      if (item.content.type === 'text') out += item.content.text || '';
      else out += '\n' + JSON.stringify(item.content) + '\n';
    } else if (item.type === 'text') {
      out += item.text || '';
    } else if (item.type === 'diff') {
      out += `\n--- ${item.path || ''}\n${item.oldText || ''}\n+++\n${item.newText || ''}\n`;
    }
  }
  return out;
}

/* ─────────── HTTP 降级桥（Node acp-bridge.mjs） ─────────── */
let httpBridge = null;     // { ready:boolean }
let es = null;
let httpBridgeStarting = null;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }

/** 读同目录的 acp-bridge.mjs：先同步 XHR（file:// 下 status 为 0 也算成功），
 *  失败再退回 fetch。两条都失败才报错。 */
async function loadLocalText(name) {
  try {
    const x = new XMLHttpRequest();
    x.open('GET', name, false);
    x.send(null);
    if ((x.status === 200 || x.status === 0) && x.responseText && x.responseText.length > 200) {
      return x.responseText;
    }
  } catch (_) {}
  try {
    const r = await fetch(name, { cache: 'no-store' });
    if (r.ok) {
      const t = await r.text();
      if (t && t.length > 200) return t;
    }
  } catch (_) {}
  return null;
}

/* exec 等待器：给 Codex.exec 套一层 Promise */
const execWaiters = {};

function runExec(cmd, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (!hasBridge) return reject(new Error('无原生桥'));
    let id;
    const timer = setTimeout(() => {
      delete execWaiters[id];
      try { Codex.kill(id); } catch (_) {}
      reject(new Error('命令超时: ' + cmd.slice(0, 60)));
    }, timeoutMs);
    id = Codex.exec(cmd);
    execWaiters[id] = {
      out: '',
      resolve: (r) => { clearTimeout(timer); resolve(r); },
    };
  });
}

async function health() {
  try {
    const r = await fetch(HTTP_BASE + '/health', { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    // 端口可能被别的服务占着，必须确认是我们自己的桥
    return j && j.bridge === 'codex-mobile' ? j : null;
  } catch (_) { return null; }
}

async function ensureHttpBridge() {
  if (httpBridge && httpBridge.ready) return;
  if (httpBridgeStarting) return httpBridgeStarting;

  httpBridgeStarting = (async () => {
    if ((await health())?.ok) { httpBridge = { ready: true }; return; }

    const src = await loadLocalText('acp-bridge.mjs');
    if (!src || src.length < 200) throw new Error('assets/www/acp-bridge.mjs 缺失或为空');

    const b64 = b64utf8(src);
    // 分两步：先落盘。exec 走的是 proot --kill-on-exit，一次性命令的子进程会
    // 随命令结束被回收，所以落盘和启动必须分成两次 exec。
    const w = await runExec(`mkdir -p /root/.codex-mobile && printf '%s' '${b64}' | base64 -d > /root/.codex-mobile/acp-bridge.mjs && wc -c < /root/.codex-mobile/acp-bridge.mjs`, 30000);
    if (w.code !== 0) throw new Error('写入 acp-bridge.mjs 失败: ' + w.out.trim());

    // 再前台启动 Node：这条 exec 会一直挂着读 stdout，进程随 proot 存活。
    // 启动失败时把 stderr 落到 acp-bridge.log，方便终端排查。
    if (hasBridge) {
      try {
        Codex.exec('exec /opt/node/bin/node /root/.codex-mobile/acp-bridge.mjs 2>/root/.codex-mobile/acp-bridge.log');
      } catch (_) {}
    }

    for (let i = 0; i < 80; i++) {
      await sleep(400);
      const h = await health();
      if (h && h.ok) { httpBridge = { ready: true }; return; }
    }
    throw new Error('本地 ACP 桥 30s 内没起来（终端里看：cat /root/.codex-mobile/acp-bridge.log）');
  })();

  try {
    return await httpBridgeStarting;
  } finally {
    httpBridgeStarting = null;
  }
}

async function startHttp(prompt, ph) {
  ph.pending = true;
  ph.status = '正在启动本地 ACP 桥…';
  patchMsg(ph);
  try {
    await ensureHttpBridge();
    const r = await fetch(HTTP_BASE + '/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: prompt }),
    });
    if (!r.ok) throw new Error('POST /prompt ' + r.status);
    openEventStream();
    ph.status = 'Codex 已就绪，正在思考…';
    patchMsg(ph);
  } catch (e) {
    ph.pending = false;
    ph.status = '';
    ph.text = `**本地 ACP 桥启动失败**\n\n${String(e)}\n\n可在终端手动排查：\n\`\`\`\n/opt/node/bin/node /root/.codex-mobile/acp-bridge.mjs\n\`\`\``;
    state.busy = false;
    state.acpMsg = null;
    patchMsg(ph);
    updateSendState();
  }
}

function openEventStream() {
  if (es) return;
  try {
    es = new EventSource(HTTP_BASE + '/events');
    es.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      onBridgeEvent(msg);
    };
    es.onerror = () => { /* EventSource 自动重连 */ };
  } catch (_) {}
}

function closeEventStream() {
  if (es) { try { es.close(); } catch (_) {} es = null; }
}

function stopHttpBridge() {
  closeEventStream();
  httpBridge = null;
  try { fetch(HTTP_BASE + '/stop', { method: 'POST' }); } catch (_) {}
}

function onBridgeEvent(ev) {
  const m = state.acpMsg;
  switch (ev.type) {
    case 'ready':
      acpReady = true;
      if (m && m.pending) { m.status = 'Codex 已就绪，正在思考…'; patchMsg(m); }
      break;
    case 'chunk':
      if (typeof ev.text === 'string' && ev.text.length > 0) {
        let t = state.acpMsg;
        if (!t) { t = { role: 'assistant', text: '' }; state.messages.push(t); state.acpMsg = t; render(); }
        t.pending = false; t.status = '';
        t.text = (t.text || '') + ev.text;
        patchMsg(t);
      }
      break;
    case 'tool':
      if (isHookNoise(ev)) break;
      upsertAcpTool({
        toolCallId: ev.toolCallId, title: ev.title, name: ev.name,
        kind: ev.kind, status: ev.status, content: ev.content,
      });
      render(); scrollBottom();
      break;
    case 'done':
      if (m) {
        m.pending = false; m.status = '';
        if (!m.text) m.text = ev.stopReason === 'cancelled' ? '（已取消）' : '（本轮结束，没有文本输出）';
        patchMsg(m);
      }
      state.busy = false;
      state.job = null;
      state.acpMsg = null;
      state.acpTools = {};
      updateSendState(); scrollBottom();
      break;
    case 'error':
      finishWithError(ev.message || '未知错误');
      break;
  }
}

/* ─────────── 原生回调 ─────────── */
window.onNative = function (id, kind, text) {
  if (id === 'acp') {
    handleAcpEvent(kind, text);
    return;
  }
  if (id !== state.job) return;
  const m = state.messages[state.messages.length - 1];
  if (!m || !m.tool) return;

  if (kind === 'out' || kind === 'err') {
    m.tool.output += text + '\n';
    if (m.tool.output.length > 8000) m.tool.output = m.tool.output.slice(-8000);
  } else if (kind === 'exit') {
    const code = parseInt(text, 10);
    m.tool.status = code === 0 ? 'ok' : 'bad';
    m.pending = false;
    m.text = code === 0
      ? `引擎已就绪：\n\n\`\`\`\n${m.tool.output.trim()}\n\`\`\``
      : `执行失败（退出码 ${code}）。\n\n\`\`\`\n${m.tool.output.trim()}\n\`\`\``;
    if (code === 0) delete m.tool;   // 成功就把工具卡收进结果里
    state.busy = false;
    state.job = null;
    render(); updateSendState(); scrollBottom();
    return;
  }
  render();
};

/* ─────────── 终端 ─────────── */
let termJob = null;

function termExec(cmd) {
  const out = $('#tout');
  const line = document.createElement('div');
  line.innerHTML = `<span class="tc">$ ${esc(cmd)}</span>`;
  out.appendChild(line);

  if (!hasBridge) {
    const r = document.createElement('div');
    r.className = 'tx';
    r.textContent = '（预览模式，无原生桥）';
    out.appendChild(r);
    out.scrollTop = out.scrollHeight;
    return;
  }
  termJob = Codex.exec(cmd);
  out.scrollTop = out.scrollHeight;
}

window.onNative = new Proxy(window.onNative, {
  apply(target, thisArg, args) {
    const [id, kind, text] = args;

    // exec 等待器（HTTP 桥落盘/启动用）
    const w = execWaiters[id];
    if (w) {
      if (kind === 'out' || kind === 'err') { w.out += text + '\n'; return; }
      if (kind === 'exit') {
        delete execWaiters[id];
        const code = parseInt(text, 10);
        w.resolve({ code, out: w.out });
        return;
      }
    }

    // 终端通道
    if (id === termJob && (kind === 'out' || kind === 'err' || kind === 'exit')) {
      const out = $('#tout');
      if (kind === 'exit') {
        const d = document.createElement('div');
        d.className = 'tx';
        d.textContent = `[退出 ${text}]`;
        out.appendChild(d);
        termJob = null;
      } else {
        const d = document.createElement('div');
        if (kind === 'err') d.className = 'te';
        d.textContent = text;
        out.appendChild(d);
      }
      out.scrollTop = out.scrollHeight;
      return;
    }
    return Reflect.apply(target, thisArg, args);
  }
});

/* ─────────── UI 绑定 ─────────── */
function bindUI() {
  const inp = $('#inp'), sendBtn = $('#btnSend');

  inp.addEventListener('input', () => { autosize(); updateSendState(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(inp.value); }
  });
  sendBtn.addEventListener('click', () => send(inp.value));

  $$('.sg').forEach(b => b.onclick = () => send(b.dataset.prompt));

  $('#btnDrawer').onclick = openDrawer;
  $('#btnCloseDrawer').onclick = closeDrawer;
  $('#scrim').onclick = closeDrawer;
  $('#btnNew').onclick = newSession;
  $('#btnNew2').onclick = newSession;

  $('#btnEngine').onclick = openSheet;
  $('#scrim2').onclick = closeSheet;
  $('#btnSheetDone').onclick = closeSheet;
  $$('.opt').forEach(o => o.onclick = () => { setEngine(o.dataset.eng); closeSheet(); });

  $('#btnTerm').onclick = () => { $('#termwrap').classList.add('on'); closeDrawer(); $('#tinp').focus(); };
  $('#btnTermClose').onclick = () => $('#termwrap').classList.remove('on');
  $('#tinp').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const v = e.target.value.trim();
      if (v) { termExec(v); e.target.value = ''; }
    }
  });

  $('#btnAbout').onclick = () => { closeDrawer(); showAbout(); };

  updateSendState();
}

function autosize() {
  const t = $('#inp');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 132) + 'px';
}

function updateSendState() {
  const v = $('#inp').value.trim();
  $('#btnSend').disabled = !v || state.busy;
  $('#cnt').textContent = v ? `${v.length}` : '';
}

function openDrawer() { $('#drawer').classList.add('on'); $('#scrim').classList.add('on'); renderSessions(); }
function closeDrawer() { $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on'); }
function openSheet() { $('#sheet').classList.add('on'); $('#scrim2').classList.add('on'); }
function closeSheet() { $('#sheet').classList.remove('on'); $('#scrim2').classList.remove('on'); }

function renderSessions() {
  const box = $('#sessionList');
  if (!state.sessions.length) {
    box.innerHTML = '<div class="dempty">还没有历史会话<br>发一条消息就会记在这里</div>';
    return;
  }
  box.innerHTML = state.sessions.map(s =>
    `<button class="ditem" data-id="${s.id}">
      <svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>
      <span class="dtxt">${esc(s.title)}</span>
    </button>`
  ).join('');
  $$('.ditem[data-id]', box).forEach(b => {
    b.onclick = () => { toast('历史会话回放即将接入'); closeDrawer(); };
  });
}

function showAbout() {
  state.messages.push({
    role: 'assistant',
    text: `**Codex Mobile** · 自研界面\n\n` +
          `- 引擎：${ENGINE[state.engine].name}\n` +
          `- 运行时：proot Ubuntu ARM64\n` +
          `- 界面：WebView + 本地 HTML\n` +
          `- ACP：原生长连接（失败自动切本地 HTTP 桥）\n\n` +
          `引擎可在顶栏切换，两个引擎共用同一个工作区与终端。`,
  });
  render();
}

/* 轻提示 */
let toastT = null;
function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.style.cssText = 'position:fixed;left:50%;bottom:88px;transform:translateX(-50%);' +
      'background:var(--text);color:var(--bg);font-size:12.5px;padding:8px 14px;' +
      'border-radius:999px;z-index:99;opacity:0;transition:opacity .2s;pointer-events:none;' +
      'max-width:80vw;text-align:center';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(toastT);
  toastT = setTimeout(() => el.style.opacity = '0', 1900);
}

/* 窗口尺寸变化时保持底部可见 */
window.addEventListener('resize', () => { autosize(); scrollBottom(); });

boot();
