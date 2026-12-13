#!/usr/bin/env node
/**
 * Codex Mobile · ACP → 本地 HTTP/SSE 桥
 *
 * 为什么需要它：Android 侧的一次性 `exec()` 走的是 proot `--kill-on-exit`，
 * 后台守护进程活不过一次命令。所以这个脚本由前端用 Codex.exec() **前台**拉起
 * （exec 会一直挂着读它的 stdout），在 proot 内常驻，对 WebView 暴露
 * http://127.0.0.1:17817。
 *
 * 只用 Node 内置模块，无第三方依赖。Node 18+。
 *
 * 环境变量：
 *   ACP_BRIDGE_PORT   默认 17817
 *   CODEX_ACP_BIN     默认 /root/.codex-mobile/bin/agy
 *   CODEX_ACP_ARGS    默认 "acp --message-streaming --dangerously-skip-permissions"
 */

import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const HOST = '127.0.0.1';
const PORT = Number(process.env.ACP_BRIDGE_PORT || 17817);

const log = (...a) => { try { console.error('[acp-bridge]', ...a); } catch (_) {} };

function pickBin() {
  const env = process.env.CODEX_ACP_BIN;
  if (env) return env;
  if (fs.existsSync('/root/.codex-mobile/bin/agy')) return '/root/.codex-mobile/bin/agy';
  return '/root/.codex-mobile/bin/codex-acp';
}

const BIN = pickBin();
const CWD = process.env.ACP_CWD || '/root';
const ARGS = (process.env.CODEX_ACP_ARGS ||
  (BIN.endsWith('/agy') ? 'acp --message-streaming --dangerously-skip-permissions'
                        : '--message-streaming --sandbox=danger-full-access'))
  .split(/\s+/).filter(Boolean);

let child = null;
let sessionId = '';
let ready = false;
let booting = null;
let nextId = 1;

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
function startChild() {
  return new Promise((resolve, reject) => {
    log('spawn', BIN, ARGS.join(' '));
    const c = spawn(BIN, ARGS, { stdio: ['pipe', 'pipe', 'pipe'] });
    child = c;
    c.on('error', (e) => { log('spawn error', e.message); reject(e); });
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => onStdout(d));
    c.stderr.setEncoding('utf8');
    c.stderr.on('data', (d) => log('stderr:', String(d).trimEnd()));
    c.on('exit', (code, sig) => {
      log('child exit', code, sig);
      ready = false;
      booting = null;
      for (const [, p] of pending) { try { p.reject(new Error('codex-acp exited (code=' + code + ')')); } catch (_) {} }
      pending.clear();
      broadcast({ type: 'error', message: 'codex-acp 进程退出（code=' + code + '）' });
    });
    resolve(c);
  });
}

function onStdout(chunk) {
  stdoutBuf += chunk;
  let i;
  while ((i = stdoutBuf.indexOf('\n')) >= 0) {
    const line = stdoutBuf.slice(0, i);
    stdoutBuf = stdoutBuf.slice(i + 1);
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { log('non-JSON:', line.slice(0, 200)); continue; }
    dispatch(msg);
  }
}

function dispatch(msg) {
  const method = msg.method || '';
  if (method) {
    if (msg.id !== undefined && msg.id !== null) { handleAgentRequest(msg); return; }
    if (method === 'session/update') {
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
  const params = msg.params || {};
  const resp = { jsonrpc: '2.0', id: msg.id };
  if (method === 'session/request_permission') {
    let pick = null;
    const options = Array.isArray(params.options) ? params.options : [];
    for (const o of options) if (o && o.kind === 'allow_always') { pick = o.optionId; break; }
    if (!pick) for (const o of options) if (o && o.kind === 'allow_once') { pick = o.optionId; break; }
    resp.result = pick
      ? { outcome: { outcome: 'selected', optionId: pick } }
      : { outcome: { outcome: 'cancelled' } };
    log('permission', pick ? 'allow' : 'deny', (params.toolCall && params.toolCall.title) || '');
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

  if (type === 'agent_thought_chunk') return;

  if (type === 'tool_call' || type === 'tool_call_update') {
    if (isHook(u)) return;
    broadcast({
      type: 'tool',
      toolCallId: u.toolCallId || u.id || '',
      title: u.title || '',
      name: u.name || '',
      kind: u.kind || '',
      status: u.status || '',
      content: u.content || null,
    });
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
    clientInfo: { name: 'Codex Mobile', version: '0.3.1' },
  };
}

async function boot() {
  if (ready) return;
  if (booting) return booting;
  booting = (async () => {
    await startChild();
    const init = await request('initialize', initializeParams(), 30000);
    if (!init || Number(init.protocolVersion) < 1) {
      throw new Error('ACP protocolVersion=' + (init && init.protocolVersion));
    }
    const created = await request('session/new', { cwd: CWD, mcpServers: [] }, 60000);
    if (!created || !created.sessionId) throw new Error('session/new 未返回 sessionId');
    sessionId = created.sessionId;
    ready = true;
    log('ready session=' + sessionId);
    broadcast({ type: 'ready', sessionId });
  })().catch((e) => { booting = null; throw e; });
  return booting;
}

/* ───────────── prompt 队列 ───────────── */
let promptChain = Promise.resolve();

function enqueuePrompt(text) {
  const run = async () => {
    await boot();
    const result = await request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text }],
    }, 30 * 60 * 1000);
    broadcast({ type: 'done', stopReason: result.stopReason || 'end_turn', usage: result.usage || null });
  };
  promptChain = promptChain.then(run, run).catch((e) => {
    broadcast({ type: 'error', message: String(e && e.message ? e.message : e) });
  });
  return promptChain;
}

/* ───────────── HTTP ───────────── */
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 2 * 1024 * 1024) req.destroy(); });
    req.on('end', () => resolve(b));
    req.on('error', () => resolve(''));
  });
}

const server = http.createServer(async (req, res) => {
  cors(res);
  const url = new URL(req.url, 'http://' + HOST);
  const path = url.pathname;

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (path === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // bridge 字段用来区分「我们自己的桥」和端口被别的服务占了
    res.end(JSON.stringify({ ok: true, bridge: 'codex-mobile', ready, sessionId, pid: process.pid }));
    return;
  }

  if (path === '/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    res.write('data: ' + JSON.stringify({ type: 'hello', ready, sessionId }) + '\n\n');
    subscribers.add(res);
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 15000);
    req.on('close', () => { clearInterval(hb); subscribers.delete(res); });
    return;
  }

  if (path === '/prompt' && req.method === 'POST') {
    const body = await readBody(req);
    let text = '';
    try { text = (JSON.parse(body || '{}').text || '').trim(); } catch (_) {}
    if (!text) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":"empty text"}'); return; }
    const id = Date.now();
    enqueuePrompt(text);
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id }));
    return;
  }

  if (path === '/stop' && req.method === 'POST') {
    try { if (child) child.kill('SIGTERM'); } catch (_) {}
    ready = false; sessionId = '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"error":"not found"}');
});

server.listen(PORT, HOST, () => {
  log('listening http://' + HOST + ':' + PORT + ' bin=' + BIN);
  // 预热
  boot().catch((e) => log('preheat failed:', e.message));
});

process.on('SIGTERM', () => { try { if (child) child.kill('SIGTERM'); } catch (_) {} process.exit(0); });
process.on('SIGINT', () => { try { if (child) child.kill('SIGTERM'); } catch (_) {} process.exit(0); });
