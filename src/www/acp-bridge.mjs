#!/usr/bin/env node
/**
 * Codex Mobile · ACP → 本地 HTTP/SSE 桥
 *
 * 为什么需要它：Android 侧的一次性 `exec()` 走的是 proot `--kill-on-exit`，
 * 后台守护进程活不过一次命令。所以这个脚本由前端用 Codex.exec() **前台**拉起
 * 由 stdout 首行把随机端口和本进程的访问凭据交给原生启动者。每次启动独立，
 * 同机多个版本不会共享会话。只使用 Node 18+ 内置模块。
 */

import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';

const HOST = '127.0.0.1';
const PORT = Number(process.env.ACP_BRIDGE_PORT || 0);
const accessKey = randomBytes(24).toString('hex');

const log = (...a) => { try { console.error('[acp-bridge]', ...a); } catch (_) {} };

// This transport is only available for default Codex sessions. Never follow agy's global engine file.
const BIN = process.env.CODEX_ACP_BIN || '/root/.codex-mobile/bin/codex-acp';
const CWD = process.env.ACP_CWD || '/root';
const ARGS = (process.env.CODEX_ACP_ARGS || '--message-streaming --sandbox=workspace-write')
  .split(/\s+/).filter(Boolean);

let child = null;
let sessionId = '';
let ready = false;
let booting = null;
let nextId = 1;
let turn = null;  // one accepted prompt, including handshake time
let auth = 'unknown';
let authDetail = '';

const pending = new Map();      // id -> {resolve, reject, timer}
const subscribers = new Set();  // res
let stdoutBuf = '';

/* ───────────── SSE ───────────── */
function broadcast(obj) {
  const line = 'data: ' + JSON.stringify(obj) + '\n\n';
  for (const res of subscribers) {
    try { res.write(line); } catch (_) { subscribers.delete(res); }
  }
}

/* ───────────── 子进程 ───────────── */
function resetChild(reason) {
  const old = child;
  child = null;
  ready = false;
  sessionId = '';
  stdoutBuf = '';
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(reason);
  }
  pending.clear();
  if (old && !old.killed && old.exitCode === null) old.kill();
}

function startChild() {
  const proc = spawn(BIN, ARGS, { stdio: ['pipe', 'pipe', 'pipe'] });
  child = proc;
  const fail = error => {
    if (child !== proc) return;
    const idle = ready && !turn;
    resetChild(error);
    if (idle) broadcast({ type:'error', message:'本地引擎已断开，请重新连接。' });
  };
  proc.once('error', fail);
  proc.stdin.on('error', fail);
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { if (child === proc) onStdout(d); });
  proc.stderr.resume();
  proc.once('close', code => fail(new Error('codex-acp 进程退出（code=' + code + '）')));
}

function onStdout(chunk) {
  stdoutBuf += chunk;
  let i;
  while ((i = stdoutBuf.indexOf('\n')) >= 0) {
    const line = stdoutBuf.slice(0, i);
    stdoutBuf = stdoutBuf.slice(i + 1);
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { log('ignoring non-JSON output'); continue; }
    dispatch(msg);
  }
}

function dispatch(msg) {
  const method = msg.method || '';
  if (method) {
    if (msg.id !== undefined && msg.id !== null) { handleAgentRequest(msg); return; }
    if (method === 'session/update' && turn?.sent && !turn.cancelling && ready && msg.params?.sessionId === sessionId) {
      projectUpdate(msg.params || {});
    }
    return;
  }
  if (msg.id === undefined || msg.id === null) return;
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  clearTimeout(p.timer);
  if (msg.error) p.reject(new Error(errorText(msg.error)));
  else p.resolve(msg.result || {});
}

function errorText(err) {
  if (!err) return 'unknown';
  if (typeof err === 'string') return err;
  return err.message || JSON.stringify(err);
}

function handleAgentRequest(msg) {
  const method = msg.method;
  const resp = { jsonrpc: '2.0', id: msg.id };
  if (method === 'session/request_permission') {
    // 备用通道不能替用户授权。
    resp.result = { outcome: { outcome: 'cancelled' } };
  } else {
    resp.error = { code: -32601, message: 'codex-mobile bridge 不支持: ' + method };
  }
  try { child.stdin.write(JSON.stringify(resp) + '\n'); } catch (e) { log('write resp failed', e.message); }
}

/* ───────────── ACP 投影 ───────────── */
/** Codex 的 hook 事件被投影成 tool_call：title 常为空，
 *  真正稳定可用的标识是 toolCallId 前缀 `codex-hook-`（实测形如
 *  codex-hook-user-prompt-submit:0:/root/.codex/hooks.json）。 */
function isHook(u) {
  const title = String(u.title || u.name || '');
  if (/^\s*hook\b/i.test(title)) return true;
  const tid = String(u.toolCallId || u.id || '');
  if (/^codex-hook[-:]/i.test(tid)) return true;
  if (/hook/i.test(tid) && /sessionStart|userPromptSubmit|SessionStart|UserPromptSubmit/i.test(tid)) return true;
  return false;
}

function thoughtText(u) {
  const c = u.content;
  if (typeof c === 'string') return c;
  if (c && typeof c === 'object' && typeof c.text === 'string') return c.text;
  if (typeof u.delta === 'string') return u.delta;
  if (typeof u.chunk === 'string') return u.chunk;
  if (typeof u.text === 'string') return u.text;
  return '';
}

function extractExitCode(u) {
  const raw = u.rawOutput && typeof u.rawOutput === 'object' ? u.rawOutput : null;
  for (const cand of [u.exitCode, u.exit_code, raw?.exitCode, raw?.exit_code, raw?.code]) {
    if (typeof cand === 'number' && Number.isFinite(cand)) return cand;
  }
  return null;
}

function projectUpdate(params) {
  const u = params.update || {};
  const type = u.sessionUpdate || '';

  if (type === 'agent_message_chunk') {
    const c = u.content || {};
    const meta = u._meta || {};
    if (c.type === 'text' && typeof c.text === 'string' && c.text.length > 0) {
      broadcast({ type: 'chunk', text: c.text });
    } else if (meta['codex-acp-bridge/completed'] === true) {
      // 空收尾 chunk：只作为边界信号，不产生内容
      broadcast({ type: 'chunk_end' });
    }
    return;
  }

  if (type === 'agent_thought_chunk' || type === 'thought_chunk' || type === 'reasoning_chunk') {
    const text = thoughtText(u);
    if (text) broadcast({ type: 'thought', text });
    return;
  }

  if (type === 'current_mode_update') {
    const modeId = u.currentModeId || u.modeId || '';
    if (modeId) broadcast({ type: 'mode', currentModeId: modeId });
    return;
  }

  if (type === 'config_option_update' && Array.isArray(u.configOptions)) {
    broadcast({ type: 'config', configOptions: u.configOptions });
    return;
  }

  if (type === 'tool_call' || type === 'tool_call_update') {
    if (isHook(u)) return;
    const payload = {
      type: 'tool',
      toolCallId: u.toolCallId || u.id || '',
      title: u.title || '',
      name: u.name || '',
      kind: u.kind || '',
      status: u.status || '',
      content: u.content || null,
    };
    if (u.rawOutput !== undefined) payload.rawOutput = u.rawOutput;
    if (u.rawInput !== undefined) payload.rawInput = u.rawInput;
    if (u.delta !== undefined) payload.delta = u.delta;
    if (u.chunk !== undefined) payload.chunk = u.chunk;
    const exitCode = extractExitCode(u);
    if (exitCode !== null) payload.exitCode = exitCode;
    broadcast(payload);
  }
}

/* ───────────── JSON-RPC 客户端 ───────────── */
function request(method, params, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!child || child.killed) return reject(new Error('codex-acp 未运行'));
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('请求超时: ' + method));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    const line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    try { child.stdin.write(line); } catch (e) { pending.delete(id); clearTimeout(timer); reject(e); }
  });
}

function initializeParams() {
  return {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      auth: { terminal: false },
    },
    clientInfo: { name: 'Codex Mobile', version: process.env.ACP_CLIENT_VERSION || 'unknown' },
  };
}

async function boot() {
  if (ready) return;
  if (booting) return booting;
  booting = (async () => {
    startChild();
    const init = await request('initialize', initializeParams(), 30000);
    if (!init || !(Number(init.protocolVersion) >= 1)) {
      throw new Error('ACP protocolVersion=' + (init && init.protocolVersion));
    }
    const created = await request('session/new', { cwd: CWD, mcpServers: [] }, 60000);
    if (!created || !created.sessionId) throw new Error('session/new 未返回 sessionId');
    sessionId = created.sessionId;
    ready = true;
    broadcast({ type: 'ready', sessionId, configOptions: created.configOptions, modes: created.modes || null });
  })().finally(() => { booting = null; });
  return booting;
}

/* The UI owns one active turn. Never queue a duplicate behind a slow startup. */
async function runPrompt(text) {
  const current = turn = { sent:false, cancelling:false, timer:null };
  try {
    await boot();
    if (turn !== current || current.cancelling) return;
    if (!subscribers.size) throw new Error('事件流已关闭，未提交请求');
    current.sent = true;
    const result = await request('session/prompt', {
      sessionId, prompt: [{ type: 'text', text }],
    }, 30 * 60 * 1000);
    const stopReason = result.stopReason || 'end_turn';
    if (stopReason !== 'cancelled') { auth = 'logged_in'; authDetail = ''; }
    broadcast({ type: 'done', stopReason, usage: result.usage || null });
  } catch (e) {
    if (turn !== current) return;
    const msg = String(e && e.message ? e.message : e);
    if (/auth|login|log in|401|unauthorized|not logged/i.test(msg)) {
      auth = 'logged_out';
      authDetail = msg;
    }
    resetChild(e);
    broadcast({ type: 'error', message: msg });
  } finally {
    clearTimeout(current.timer);
    if (turn === current) turn = null;
  }
}

function cancelPrompt() {
  const current = turn;
  if (!current) return false;
  if (current.cancelling) return true;
  current.cancelling = true;
  if (!current.sent) {
    // During boot there is no agent request to cancel. Let initialization finish for the next turn.
    turn = null;
    broadcast({ type:'done', stopReason:'cancelled' });
    return true;
  }
  try {
    child.stdin.write(JSON.stringify({ jsonrpc:'2.0', method:'session/cancel', params:{sessionId} }) + '\n');
    current.timer = setTimeout(() => {
      if (turn === current) resetChild(new Error('取消超时，已断开该会话，请检查执行结果。'));
    }, 2500);
  } catch (e) { resetChild(e); }
  return true;
}

/* ───────────── HTTP ───────────── */
function cors(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin || 'null');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { b += d; if (b.length > 2 * 1024 * 1024) req.destroy(); });
    req.on('end', () => resolve(b));
    req.on('error', () => resolve(''));
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && origin !== 'null' && origin !== 'file://') {
    res.writeHead(403); res.end(); return;
  }
  cors(res, origin);
  const prefix = '/' + accessKey + '/';
  if (!req.url.startsWith(prefix)) { res.writeHead(403); res.end(); return; }
  const path = req.url.slice(prefix.length - 1);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (path === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, bridge: 'codex-mobile', ready }));
    return;
  }

  if (path === '/state' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ busy:!!turn, auth, authDetail, ready, sessionId }));
    return;
  }

  if (path === '/cancel' && req.method === 'POST') {
    if (!cancelPrompt()) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"reason":"noop"}');
      return;
    }
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }

  if (path === '/events' && req.method === 'GET') {
    try { req.socket?.setNoDelay?.(true); } catch (_) {}
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    try { res.flushHeaders?.(); } catch (_) {}
    res.write('retry: 1000\n\n');
    res.write('data: ' + JSON.stringify({ type: 'hello', ready, sessionId }) + '\n\n');
    subscribers.add(res);
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 15000);
    res.on('close', () => { clearInterval(hb); subscribers.delete(res); });
    return;
  }

  if (path === '/prompt' && req.method === 'POST') {
    const body = await readBody(req);
    let text = '';
    try { text = (JSON.parse(body || '{}').text || '').trim(); } catch (_) {}
    if (!text) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":"empty text"}'); return; }
    if (!subscribers.size) { res.writeHead(409); res.end('no event stream'); return; }
    if (turn) { res.writeHead(409); res.end('already running'); return; }
    const id = Date.now();
    runPrompt(text);
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id }));
    return;
  }

  if (path === '/stop' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}', shutdown);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"error":"not found"}');
});

function shutdown() {
  for (const res of subscribers) res.end();
  subscribers.clear();
  resetChild(new Error('本地桥已关闭'));
  server.close();
  process.exit(0);
}

server.listen(PORT, HOST, () => {
  // 只走启动者的 stdout，不能写入日志。
  console.log(JSON.stringify({ bridge: 'codex-mobile', port: server.address().port, accessKey }));
});

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
