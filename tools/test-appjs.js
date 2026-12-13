#!/usr/bin/env node
/**
 * app.js 回归测试：用真实 codex-acp 抓下来的报文回放，
 * 验证 hook 过滤 / 空收尾 chunk / acpMsg 归零 / 工具卡片。
 *
 * 做法：搭一个极简 DOM + Codex 桥桩，然后按 script 标签方式执行 app.js。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'src', 'www', 'app.js');
const RAW = path.join(__dirname, '..', 'out', 'acp-raw.log');

/* ───────── 极简 DOM ───────── */
class El {
  constructor(tag = 'div', id = '') {
    this.tagName = tag; this.id = id;
    this.children = []; this._parts = {};
    this.classes = new Set();
    this.style = {}; this.dataset = {}; this.value = '';
    this._html = ''; this.textContent = '';
    this.disabled = false;
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) => { if (on === undefined) { this.classes.has(c) ? this.classes.delete(c) : this.classes.add(c); } else { on ? this.classes.add(c) : this.classes.delete(c); } },
      contains: (c) => this.classes.has(c),
    };
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); }
  appendChild(n) { this.children.push(n); return n; }
  remove() { }
  focus() { }
  addEventListener() { }
  setAttribute() { }
  querySelector(sel) { return this._parts[sel] || (this._parts[sel] = new El('div', sel)); }
  querySelectorAll(sel) {
    if (sel === '.msg') return this.children.filter((c) => c.classes.has('msg'));
    return [];
  }
  get scrollHeight() { return 100; }
  get scrollTop() { return 0; }
  set scrollTop(_) { }
}

const IDS = ['feed', 'hero', 'inp', 'btnSend', 'cnt', 'engName', 'drawer', 'scrim', 'btnDrawer',
  'btnCloseDrawer', 'btnNew', 'btnNew2', 'btnEngine', 'scrim2', 'btnSheetDone', 'termwrap',
  'tinp', 'btnTermClose', 'btnAbout', 'sessionList', 'tout'];
const byId = {};
for (const id of IDS) byId[id] = new El('div', id);
const sgs = [new El('button'), new El('button')];
sgs.forEach((b, i) => { b.dataset.prompt = 'p' + i; });

const document = {
  querySelector(sel) {
    if (sel.startsWith('#')) return byId[sel.slice(1)] || new El('div', sel);
    if (sel === '.sg') return sgs[0];
    return new El('div', sel);
  },
  querySelectorAll(sel) {
    if (sel === '.sg') return sgs;
    if (sel === '.opt') return [];
    return [];
  },
  createElement(tag) { return new El(tag); },
  body: Object.assign(new El('body'), { dataset: {} }),
  addEventListener() { },
};

/* ───────── Codex 桥桩 ───────── */
const emitted = [];
const sandbox = {
  document,
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (f) => f(),
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  unescape: global.unescape,
  encodeURIComponent: global.encodeURIComponent,
  fetch: async () => { throw new Error('no http bridge in test'); },
  EventSource: function () { this.close = () => {}; },
  XMLHttpRequest: function () { this.open = () => {}; this.send = () => {}; this.status = 0; this.responseText = ''; },
  Proxy, Promise, JSON, Date, Math, String, Number, Array, Object, RegExp, Error,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = () => { };
sandbox.removeEventListener = () => { };
sandbox.Codex = {
  info: () => JSON.stringify({ runtime: true, launcher: true, engine: 'codex', acp: false, acpSupported: true }),
  getEngine: () => 'codex',
  setEngine: () => true,
  prefs: (k, v) => (v === null ? null : v),
  acpStart: () => 'starting',
  acpPrompt: () => '1',
  acpStop: () => { },
  acpState: () => '{}',
  exec: () => 'job1',
  kill: () => { },
  log: () => { },
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(APP, 'utf8'), sandbox, { filename: 'app.js' });

const st = vm.runInContext('state', sandbox);
const send = vm.runInContext('send', sandbox);
const newSession = vm.runInContext('newSession', sandbox);

/* ───────── 回放真实报文 ───────── */
function replay(logText, expectHookToolCalls) {
  const lines = logText.split('\n').filter(Boolean);
  for (const line of lines) {
    let m; try { m = JSON.parse(line); } catch (_) { continue; }
    if (m.method === 'session/update') {
      sandbox.window.onNative('acp', 'acp_update', JSON.stringify(m.params));
    }
  }
}

let fail = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra ? '   ' + extra : ''));
  if (!cond) fail++;
}

console.log('=== round 1: 真实报文回放 ===');
const rawLog = fs.readFileSync(RAW, 'utf8');
send('只回复两个字：收到');

// acp_status 由原生推，这里直接喂 update
replay(rawLog);

const r1 = st.messages.filter((m) => m.role === 'assistant' && !m.tool);
check('回复文本拼接正确', r1[0] && r1[0].text === '收到', JSON.stringify(r1[0] && r1[0].text));
check('没有把空收尾 chunk 当内容', r1[0] && !r1[0].text.includes('\u0000') && r1[0].text.length === 2);
check('hook 噪音没有生成工具卡片', Object.keys(st.acpTools).length === 0, 'tools=' + JSON.stringify(Object.keys(st.acpTools)));
const hookCards = st.messages.filter((m) => m.tool && /hook/i.test(m.tool.name));
check('hook 卡片数量为 0', hookCards.length === 0);

// 一轮结束
sandbox.window.onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn', usage: { totalTokens: 21288 } }));
check('acp_done 后 acpMsg 归零', st.acpMsg === null, 'acpMsg=' + st.acpMsg);
check('acp_done 后 busy=false', st.busy === false);
check('acp_done 后 acpTools 清空', Object.keys(st.acpTools).length === 0);

console.log('\n=== round 2: 第二轮不能续写到第一轮 ===');
const beforeCount = st.messages.length;
send('第二个问题');
// 第二轮只有一条新的 agent_message_chunk
const chunk2 = JSON.stringify({
  sessionId: 's2',
  update: { sessionUpdate: 'agent_message_chunk', _meta: { 'codex-acp-bridge/completed': false }, content: { type: 'text', text: '第二轮回答' } },
});
sandbox.window.onNative('acp', 'acp_update', chunk2);
sandbox.window.onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn' }));

const assistantTexts = st.messages.filter((m) => m.role === 'assistant' && !m.tool).map((m) => m.text);
check('第一轮消息未被追加', assistantTexts.includes('收到'), JSON.stringify(assistantTexts));
check('第二轮是独立消息', assistantTexts.includes('第二轮回答'), JSON.stringify(assistantTexts));
check('消息条数正确（2 问 + 2 答）', st.messages.length === beforeCount + 2, 'len=' + st.messages.length + ' before=' + beforeCount);

console.log('\n=== round 3: hook 过滤边界 ===');
st.acpMsg = { role: 'assistant', text: '', pending: true };
const cases = [
  ['title 以 hook 开头', { sessionUpdate: 'tool_call', toolCallId: 'x1', title: 'hook sessionStart', status: 'running' }, true],
  ['toolCallId 前缀 codex-hook-', { sessionUpdate: 'tool_call', toolCallId: 'codex-hook-user-prompt-submit:0:/root/.codex/hooks.json', title: '', status: 'running' }, true],
  ['普通工具调用要保留', { sessionUpdate: 'tool_call', toolCallId: 'call_abc', title: 'shell', status: 'running' }, false],
  ['文件改动要保留', { sessionUpdate: 'tool_call', toolCallId: 'call_def', title: 'apply_patch', status: 'running' }, false],
];
for (const [name, update, shouldFilter] of cases) {
  st.acpTools = {};
  st.messages = st.messages.filter((m) => !m.tool);
  sandbox.window.onNative('acp', 'acp_update', JSON.stringify({ update }));
  const got = Object.keys(st.acpTools).length;
  check(name, shouldFilter ? got === 0 : got === 1, 'tools=' + got);
}

console.log('\n=== round 4: 错误态可读 ===');
st.acpMsg = { role: 'assistant', text: '', pending: true };
st.messages.push(st.acpMsg);
sandbox.window.onNative('acp', 'acp_auth', 'Codex 未登录。请在 App 的终端里执行：\n\ncodex login');
check('auth 错误给出 codex login 指引', /codex login/.test(st.messages[st.messages.length - 1].text), JSON.stringify(st.messages[st.messages.length - 1].text.slice(0, 60)));
check('auth 错误后 busy 复位', st.busy === false);

console.log('\n=== round 5: newSession 真正重开 ===');
let stopped = 0, started = 0;
sandbox.Codex.acpStop = () => { stopped++; };
sandbox.Codex.acpStart = () => { started++; return 'starting'; };
st.messages.push({ role: 'user', text: 'x' });
newSession();
check('newSession 调用了 acpStop', stopped === 1, 'stopped=' + stopped);
check('newSession 重新 acpStart', started === 1, 'started=' + started);
check('newSession 清空消息', st.messages.length === 0);
check('newSession 清空 acpMsg', st.acpMsg === null);

console.log('\n' + (fail === 0 ? 'ALL PASS' : fail + ' FAILED'));
process.exit(fail === 0 ? 0 : 1);
