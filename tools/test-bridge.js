#!/usr/bin/env node
// Node 18+。启动真实 HTTP/SSE 桥，默认用本文件的子进程模拟 ACP。
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { Readable } = require('node:stream');
const path = require('node:path');

function fixture() {
  const out = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
  const emitUpdate = (update, sessionId = 'fixture') => out({ method: 'session/update', params: { sessionId, update } });
  const update = (text, sessionId = 'fixture') => emitUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }, sessionId);
  let pendingCancelId = null;
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') setTimeout(() => out({ id, result: { protocolVersion: 1 } }), 250);
    else if (method === 'session/new') out({
      id,
      result: {
        sessionId: 'fixture',
        modes: {
          currentModeId: 'ask',
          availableModes: [
            { id: 'read-only', name: 'Read Only', description: 'Inspect only' },
            { id: 'ask', name: 'Ask', description: 'Approve edits' },
          ],
        },
      },
    });
    else if (method === 'session/prompt') {
      if (params.prompt[0].text === 'exit') process.exit(1);
      if (params.prompt[0].text === '不响应取消') { update('开始等待'); return; }
      if (params.prompt[0].text === '等取消') { pendingCancelId = id; return; }
      if (params.prompt[0].text === '流式思考与命令') {
        emitUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '先检查目录结构' } });
        emitUpdate({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'ls -la', status: 'in_progress' });
        emitUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress', rawOutput: { stdout: 'README.md\n' }, delta: 'README.md\n' });
        emitUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: { stdout: 'README.md\n', exitCode: 0 } });
        emitUpdate({ sessionUpdate: 'current_mode_update', currentModeId: 'read-only' });
        update('完成');
        out({ id, result: { stopReason: 'end_turn' } });
        return;
      }
      assert.equal(params.sessionId, 'fixture');
      assert.equal(params.prompt[0].text, '只回复两个字：收到');
      update('不应显示', 'stale'); update('收'); update('到');
      out({ id, result: { stopReason: 'end_turn' } });
    }
    else if (method === 'session/cancel') {
      assert.equal(params.sessionId, 'fixture');
      if (pendingCancelId !== null) out({ id: pendingCancelId, result: { stopReason: 'cancelled' } });
      pendingCancelId = null;
    }
  });
}

async function test() {
  const useBin = process.argv[2];
  const env = { ...process.env, ACP_BRIDGE_PORT: '0', ACP_CWD: process.cwd(),
    CODEX_ACP_BIN: useBin || process.execPath,
    CODEX_ACP_ARGS: useBin ? '--message-streaming --sandbox=read-only' : 'test-bridge.js --fixture' };
  const assets = process.env.WEB_ASSETS || path.join(__dirname,'../src/www');
  const proc = spawn(process.execPath, [path.resolve(assets, 'acp-bridge.mjs')],
    { env, cwd: __dirname, stdio: ['ignore', 'pipe', 'inherit'] });
  const shutdown = once(proc, 'close');
  const timer = setTimeout(() => { proc.kill('SIGTERM'); }, 40000);
  const ok = (cond, name) => { assert.ok(cond, name); console.log('PASS  ' + name); };
  try {
    const output = createInterface({ input: proc.stdout });
    const hello = JSON.parse((await output[Symbol.asyncIterator]().next()).value);
    const base = 'http://127.0.0.1:' + hello.port;
    const endpoint = base + '/' + hello.accessKey;
    ok((await fetch(base + '/health')).status === 403, '只接受本次启动的连接');
    ok((await fetch(endpoint + '/health')).ok, '本地桥健康检查');
    const post = text => fetch(endpoint + '/prompt', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'null' }, body: JSON.stringify({ text }) });
    ok((await post('未连接')).status === 409, '事件流未连通时不执行请求');
    const response = await fetch(endpoint + '/events', { headers: { Origin: 'null' } });
    const events = createInterface({ input: Readable.fromWeb(response.body) })[Symbol.asyncIterator]();
    async function readEvent() {
      for (;;) {
        const { value, done } = await events.next();
        if (done) throw new Error('事件流提前结束');
        if (value.startsWith('data: ')) return JSON.parse(value.slice(6));
      }
    }
    ok((await readEvent()).type === 'hello', 'SSE 握手');
    async function round() {
      ok((await post('只回复两个字：收到')).status === 202, '消息提交成功');
      let answer = '';
      for (;;) {
        const msg = await readEvent();
        if (msg.type === 'error') throw new Error(msg.message);
        if (msg.type === 'chunk') answer += msg.text;
        if (msg.type === 'done') break;
      }
      ok(answer === '收到', '流式回复准确且无其他会话内容');
    }
    if (!useBin) {
      const state = async () => (await fetch(endpoint + '/state', { headers: { Origin: 'null' } })).json();
      ok((await state()).busy === false, '/state 初始不忙');
      const cancel = () => fetch(endpoint + '/cancel', {method:'POST',headers:{Origin:'null'}});
      ok((await post('不能提交给引擎')).status === 202, '启动时接受一条请求');
      ok((await state()).busy === true && (await post('重复请求')).status === 409, '引擎预热期间拒绝重复请求');
      ok((await cancel()).status === 202 && (await readEvent()).stopReason === 'cancelled','预热时可以立即停止');
      const start = await readEvent();
      ok(start.type==='ready' && start.sessionId==='fixture' && start.modes?.currentModeId === 'ask',
        '已取消的请求不发往引擎，会话仍然可用并透传官方 modes');
      ok((await state()).auth === 'unknown', '取消完成不标 logged_in');
      ok((await post('流式思考与命令')).status === 202, '提交思考与命令流式测试');
      const seen = [];
      for (;;) {
        const msg = await readEvent();
        seen.push(msg);
        if (msg.type === 'done') break;
      }
      ok(seen.some(e => e.type === 'thought' && e.text.includes('目录结构')), 'acp-bridge 实时透传 agent_thought_chunk');
      ok(seen.some(e => e.type === 'tool' && e.rawOutput?.stdout === 'README.md\n' && e.delta === 'README.md\n'),
        'acp-bridge 透传工具增量 rawOutput 与 delta');
      ok(seen.some(e => e.type === 'tool' && e.exitCode === 0), 'acp-bridge 提取并透传命令退出码 exitCode');
      ok(seen.some(e => e.type === 'mode' && e.currentModeId === 'read-only'), 'acp-bridge 透传 current_mode_update');
      ok((await post('等取消')).status === 202, '慢请求已提交');
      ok((await state()).busy === true, '/state busy=true');
      ok((await cancel()).status === 202, '取消已接受');
      let stopReason = '';
      for (;;) {
        const msg = await readEvent();
        if (msg.type === 'done') { stopReason = msg.stopReason; break; }
      }
      ok(stopReason === 'cancelled', '取消后 done stopReason=cancelled');
      ok((await state()).busy === false, '/state 回到不忙');
      ok((await state()).auth === 'logged_in', '取消不覆盖此前已确认的登录状态');
      await post('不响应取消');
      ok((await readEvent()).text==='开始等待','已把请求提交给测试引擎');
      await cancel();
      const failure = await readEvent();
      ok(failure.type==='error' && /取消超时/.test(failure.message) && !(await state()).ready, '取消无响应则断开，禁止伪造完成');
      await round();
      await post('exit');
      ok((await readEvent()).type === 'error', '子进程中断时报告错误');
      await round();
    }
    await round(); await round();
    ok((await fetch(endpoint + '/stop', { method: 'POST' })).ok, '正常停止');
    const [code] = await shutdown;
    ok(code === 0, '桥进程退出');
  } finally {
    clearTimeout(timer);
    if (proc.exitCode === null) proc.kill('SIGTERM');
    await shutdown;
  }
}
if (process.argv[2] === '--fixture') fixture();
else test().catch(err => { console.error(err); process.exitCode = 1; });
