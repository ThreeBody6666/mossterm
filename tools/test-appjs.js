#!/usr/bin/env node
/**
 * app.js 回归测试：优先回放本地 codex-acp 抓包，缺少抓包时使用合成报文。
 * 验证 hook 过滤 / 空收尾 chunk / acpMsg 归零 / 工具卡片。
 *
 * 做法：搭一个极简 DOM + Codex 桥桩，然后按 script 标签方式执行 app.js。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '..', 'src', 'www'), 'app.js');
const RAW = process.argv[2] || path.join(__dirname, '..', 'out', 'acp-raw.log');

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
  set className(v) { this.classes = new Set(v.split(/\s+/)); }
  appendChild(n) { n.parentElement = this; this.children.push(n); return n; }
  insertBefore(n, before) {
    n.parentElement = this;
    this.children.splice(this.children.indexOf(before),0,n);
  }
  remove() {
    const p = this.parentElement;
    if (p) p.children = p.children.filter(n => n !== this);
  }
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
  'tinp', 'btnTermClose', 'btnAbout', 'sessionList', 'tout', 'engineStatus', 'engineNotice',
  'engineDetail', 'btnRetry', 'modelValue', 'reasoningValue'];
for (const [,id] of fs.readFileSync(path.join(path.dirname(APP), 'index.html'), 'utf8').matchAll(/ id="([^"]+)"/g)) IDS.push(id);
const byId = {};
for (const id of IDS) byId[id] = new El('div', id);
const sgs = [new El('button'), new El('button')];
sgs.forEach((b, i) => { b.dataset.prompt = 'p' + i; });

const document = {
  documentElement:new El('html'),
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
for (const filename of ['conversation.js','workspace.js','project.js','workbench.js','library.js','picker.js','app.js']) {
  vm.runInContext(fs.readFileSync(path.join(path.dirname(APP),filename), 'utf8'), sandbox, { filename });
}

const st = vm.runInContext('state', sandbox);
const send = vm.runInContext('send', sandbox);
const newSession = vm.runInContext('newSession', sandbox);

/* ───────── 回放 ACP 报文 ───────── */
function syntheticLog() {
  return [
    { sessionUpdate: 'tool_call', toolCallId: 'codex-hook-start', title: '', status: 'running' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'codex-hook-start', status: 'completed' },
    ...['收', '到', ''].map(text => ({
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
      _meta: { 'codex-acp-bridge/completed': !text },
    })),
  ].map(update => JSON.stringify({
    jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update },
  })).join('\n');
}

function replay(logText) {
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

function testStorage() {
  console.log('=== 会话存储故障与重试 ===');
  const Conversations = vm.runInContext('Conversations', sandbox);
  const key = 'codex.chat.v2.';
  const chat = {id:'old',draft:'原草稿',cwd:'/root/A',channel:'local',restricted:true,messages:[]};
  const edit = {...chat,draft:'已更新'};
  function fixture() {
    const rows = new Map(), warnings = [];
    let denied = '';
    function guard(op,k) {
      if (denied === '*' || denied === op + ':' + k.slice(key.length)) throw Error('storage unavailable');
    }
    const disk = {
      getItem(k) { guard('get',k); return rows.get(k) ?? null; },
      setItem(k,v) { guard('set',k); rows.set(k,v); },
      removeItem(k) { guard('remove',k); rows.delete(k); },
    };
    const open = () => Conversations.open(disk,[],message=>warnings.push(message));
    const chats = open();
    chats.save(chat);
    return {chats,open,rows,disk,warnings,deny:op=>{denied=op;}};
  }
  const stateOf = c => JSON.stringify([c.items,c.active,c.cwd,c.channel,c.channelModel,c.restricted]);
  const guarded=fixture().chats;
  check('原草稿身份不可被其它模型、渠道或权限覆盖',
    !guarded.save({...chat,channelModel:'other'}) && !guarded.save({...chat,channel:'other'}) && !guarded.save({...chat,restricted:false}));
  const direct={id:'d',engine:'direct',cwd:'/root',channel:'local',channelModel:'team/large',messages:[]};
  check('纯聊天必须有合法的渠道和模型 ID，不携带编程权限',
    !guarded.save({...direct,channel:''}) && !guarded.save({...direct,channelModel:''}) &&
    !guarded.save({...direct,channelModel:'bad model'}) && !guarded.save({...direct,restricted:true}) && guarded.save(direct));
  check('纯聊天保存模型身份，切换时不能改写原模型',guarded.channelModel==='team/large' &&
    !guarded.activate('d','/root','local',false,'direct','other') && guarded.read('d').channelModel==='team/large');
  const directHistory=vm.runInContext('directHistory',sandbox);
  const pair=i=>[{role:'user',text:'问题'+i},{role:'assistant',engine:'direct',text:'回答'+i}];
  const history=Array.from({length:15},(_,i)=>pair(i)).flat();
  for (const flag of ['stopped','interrupted','tool','error','pending','streaming']) {
    const [q,a]=pair(flag);a[flag]=true;history.push(q,a);
  }
  history.push({role:'user',text:'不应包含'}, {role:'assistant',engine:'codex',text:'项目内容'});
  const compact=directHistory(history);
  check('只保留最近 12 轮完整文本，跳过失败、中断、工具和其他引擎',compact.length===12 && compact[0].q==='问题3' && compact[11].a==='回答14');
  const [q,a]=pair('long');a.text='长'.repeat(48000);
  check('超过 48000 字符不截断问答或跳到更早历史',directHistory([...history,q,a]).length===0);
  const savedEdit = c => c.read('old')?.draft === edit.draft && c.cwd === edit.cwd && c.restricted;
  const removed = (c,rows) => !c.active && !c.read('old') && !rows.has(key+'old');
  for (const [name,blocked,perform,verify] of [
    ['新增对话','set:index',c=>c.save({...edit,id:'new'}),c=>c.active==='new' && c.read('new')?.draft===edit.draft],
    ['覆盖草稿','set:index',c=>c.save(edit),savedEdit],
    ['备份原正文','get:old',c=>c.save(edit),savedEdit],
    ['写入正文','set:old',c=>c.save(edit),savedEdit],
    ['改名','set:index',c=>c.rename('old','新标题'),c=>c.read('old')?.title==='新标题'],
    ['归档','set:index',c=>c.flag('old','archived',true),c=>c.items[0]?.archived],
    ['切换项目和渠道','set:index',c=>c.activate('','/root/B','local',true),c=>!c.active && c.cwd==='/root/B' && c.channel==='local' && c.restricted],
    ['删除索引','set:index',c=>c.remove('old'),removed],
    ['删除正文','remove:old',c=>c.remove('old'),removed],
  ]) {
    const {chats,open,rows,warnings,deny} = fixture();
    const memory = stateOf(chats), before = JSON.stringify([...rows]);
    deny(blocked);
    const refused = perform(chats)===false && perform(chats)===false;
    deny('');
    const intact = warnings.length===1 && stateOf(chats)===memory && stateOf(open())===memory && JSON.stringify([...rows])===before;
    check(name+'失败保留旧记录，恢复后可直接重试', refused && intact && perform(chats) && verify(chats,rows) && verify(open(),rows));
  }
  const {chats,open,rows,disk,deny} = fixture();
  const setItem = disk.setItem;
  disk.setItem = (k,v) => { if (k===key+'index') deny('*'); setItem(k,v); };
  const blocked = !chats.save(edit) && chats.read('old')?.draft===chat.draft && !chats.remove('old');
  disk.setItem = setItem;
  deny('');
  check('回滚也遇到故障时，恢复后先修复原正文再接受其他修改',blocked && chats.rename('old','已恢复') &&
    open().read('old')?.draft===chat.draft && open().read('old')?.title==='已恢复');
  for (let i=0;i<39;i++) chats.save({...chat,id:'more'+i});
  deny('set:index');
  const intact = !chats.save({...chat,id:'last'}) && chats.items.length===40 && rows.has(key+'old') && !rows.has(key+'last');
  deny('');
  check('新增第 41 条记录时，提交成功后才清理被淘汰的正文',intact && chats.save({...chat,id:'last'}) &&
    open().items.length===40 && !rows.has(key+'old') && rows.has(key+'last'));
  const boot = fixture(), before = JSON.stringify([...boot.rows]);
  boot.deny('get:index');
  const cold = boot.open(), next = {...chat,id:'afterBoot'};
  check('启动时索引不可读，禁止用空列表覆盖已有记录', !cold.save(next) && !cold.activate('') &&
    !cold.folder('','新分类') && JSON.stringify([...boot.rows])===before);
  boot.deny('');
  check('恢复后重新读取旧索引，首次保存新对话时保留原草稿', cold.save(next) && cold.items.length===2 &&
    boot.open().read('old')?.draft===chat.draft && boot.open().active===next.id);
}
testStorage();

const useCapture = !!process.argv[2] || fs.existsSync(RAW);
console.log('=== round 1: ' + (useCapture ? '本地报文回放' : '合成报文回放（无本地抓包）') + ' ===');
const rawLog = useCapture ? fs.readFileSync(RAW, 'utf8') : syntheticLog();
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
send('运行工具');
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
sandbox.window.onNative('acp', 'acp_done', '{}');
send('需要登录');
sandbox.window.onNative('acp', 'acp_auth', 'Codex 未登录。请在 App 的终端里执行：\n\ncodex login');
check('auth 错误给出 codex login 指引', /codex login/.test(st.messages[st.messages.length - 1].error), JSON.stringify(st.messages[st.messages.length - 1].error.slice(0, 60)));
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

console.log('=== round 6: 预热、启动与断线 ===');
const acp = vm.runInContext('ACP', sandbox);
const event = (kind, text) => sandbox.window.onNative('acp', kind, text);
let retries = 0;
const startHttp = sandbox.startHttp;
sandbox.startHttp = () => { retries++; };
event('acp_runtime_error', 'Ubuntu 运行时安装失败');
check('预热错误不创建空回复', !st.busy && !st.acpMsg && st.messages.length === 0);
check('首屏显示安装错误和重试按钮', byId.engineDetail.textContent.includes('安装失败') && !byId.btnRetry.hidden);
byId.btnRetry.onclick();
check('重试会预热引擎，不发送任何指令', started === 2 && st.messages.length === 0 && byId.btnRetry.hidden);
event('acp_ready', JSON.stringify({ configOptions: [
  { id: 'model', currentValue: 'fixture-model' }, { id: 'reasoning_effort', currentValue: 'medium' },
] }));
check('首屏就绪后显示引擎配置', byId.engineStatus.textContent === '就绪' && byId.modelValue.textContent === 'fixture-model' && byId.reasoningValue.textContent === 'medium');
check('未发送消息时不切换通道', acp.mode === 'native' && retries === 0);
newSession();
sandbox.Codex.acpPrompt = () => 'queued';
send('安装中发出的消息');
event('acp_status', '正在安装 Ubuntu 运行时');
check('安装状态能显示在排队消息上', st.acpMsg.status.includes('安装 Ubuntu'));
event('acp_runtime_error', 'Ubuntu 运行时安装失败：存储空间不足');
check('运行时错误保留原因并停止等待', !st.busy && /空间不足/.test(st.messages[1]?.error));
check('运行时安装失败不会切到同样依赖 Ubuntu 的 HTTP 桥', retries === 0);
newSession();
retries = 0;
send('只执行一次');
event('acp_ready', '{}');
event('acp_update', chunk2);
event('acp_error', 'Codex 引擎连接已断开');
event('acp_error', 'Codex 引擎进程已退出');
check('已接收输出后断线不自动重发', retries === 0 && !st.busy && !st.job);
check('部分回复和断线原因均保留', st.messages.length === 2 && /第二轮回答/.test(st.messages[1].text) && /断开/.test(st.messages[1].error));
newSession();
retries = 0;
sandbox.Codex.acpPrompt = () => '9';
send('已提交但未返回内容');
event('acp_error', 'Codex 引擎进程已退出');
check('已分配请求 ID 的消息不自动重发', retries === 0 && !st.busy);
newSession();
event('acp_update', chunk2);
event('acp_error', '会话已关闭');
check('新建会话后忽略旧回调', st.messages.length === 0 && !st.busy && !st.acpMsg);
newSession();
retries = 0;
sandbox.Codex.acpPrompt = () => 'queued';
send('等待原生桥启动');
event('acp_start_error', '启动失败: ACP initialize 超时');
event('acp_error', '会话已关闭');
check('未提交的消息仅降级一次，不受残留原生回调影响', retries === 1 && acp.mode === 'http' && st.busy);

async function testFallback() {
  console.log('=== round 7: HTTP 回退与会话隔离 ===');
  const tick = () => new Promise(resolve => setImmediate(resolve));
  sandbox.startHttp = startHttp;
  let stream, posts = 0, killed = 0;
  sandbox.EventSource = function () { stream = this; this.close = () => { this.closed = true; }; };
  sandbox.loadLocalText = async () => fs.readFileSync(path.join(path.dirname(APP), 'acp-bridge.mjs'), 'utf8');
  sandbox.Codex.kill = () => { killed++; };
  sandbox.fetch = async () => {
    posts++;
    // 最快的情况，第一条消息在 POST 的响应头返回前已到达。
    for (const data of [{ type: 'chunk', text: '收到' }, { type: 'done' }]) {
      stream.onmessage({ data: JSON.stringify(data) });
    }
    return { ok: true };
  };
  const hello = JSON.stringify({ bridge: 'codex-mobile', port: 9000, accessKey: '0'.repeat(48) });
  newSession();
  send('回退'); event('acp_start_error', '握手失败'); await tick();
  sandbox.window.onNative('job1', 'out', hello); await tick();
  check('订阅握手前不提交消息', !!stream && posts === 0);
  stream.onmessage({ data: '{"type":"hello"}' }); await tick();
  check('立即回复也能完整收到', posts === 1 && !st.busy && st.messages[1]?.text === '收到');
  newSession();
  stream.onmessage({ data: '{"type":"chunk","text":"旧消息"}' });
  check('新会话结束旧连接并忽略它的事件', killed === 1 && stream.closed && !st.messages.length);
  send('不应发出'); event('acp_start_error', '握手失败'); await tick();
  sandbox.window.onNative('job1', 'out', hello); await tick();
  newSession(); stream.onmessage({ data: '{"type":"hello"}' }); await tick();
  check('握手时切换会话不提交旧请求', posts === 1 && !st.busy && !st.messages.length);
  send('连接失败'); event('acp_start_error', '握手失败'); await tick();
  sandbox.window.onNative('job1', 'out', hello); await tick();
  stream.onerror(); await tick();
  check('订阅失败退出等待，不重复发送', posts === 1 && !st.busy && !st.acpMsg && /断开/.test(st.messages[1]?.error));
}

testFallback().then(() => {
  console.log('\n' + (fail === 0 ? 'ALL PASS' : fail + ' FAILED'));
  process.exitCode = fail === 0 ? 0 : 1;
}).catch(e => { console.error(e); process.exitCode = 1; });
