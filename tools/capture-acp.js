#!/usr/bin/env node
/* 直连 codex-acp，抓原始 ACP 报文，用于回归测试 app.js / acp-bridge.mjs */
const { spawn } = require('child_process');
const fs = require('fs');

const BIN = process.argv[2];
const OUT = process.argv[3] || 'acp-raw.log';
const PROMPT = process.argv[4] || '只回复两个字：收到';

const c = spawn(BIN, ['--message-streaming', '--sandbox=danger-full-access'], { stdio: ['pipe', 'pipe', 'pipe'] });
const lines = [];
let buf = '';
let sid = '';
let id = 1;

function send(method, params) {
  const req = { jsonrpc: '2.0', id: id++, method, params };
  lines.push(JSON.stringify(req));
  c.stdin.write(JSON.stringify(req) + '\n');
}

c.stdout.setEncoding('utf8');
c.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    lines.push(line);
    let m; try { m = JSON.parse(line); } catch (_) { continue; }
    if (m.id === 1 && m.result) send('session/new', { cwd: process.cwd(), mcpServers: [] });
    else if (m.id === 2 && m.result) { sid = m.result.sessionId; send('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: PROMPT }] }); }
    else if (m.id === 3) { fs.writeFileSync(OUT, lines.join('\n') + '\n'); console.log('done, lines=' + lines.length); process.exit(0); }
    else if (m.method && m.id !== undefined) {
      const resp = { jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'cancelled' } } };
      lines.push(JSON.stringify(resp));
      c.stdin.write(JSON.stringify(resp) + '\n');
    }
  }
});
c.stderr.on('data', () => {});
send('initialize', {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, auth: { terminal: false } },
  clientInfo: { name: 'Codex Mobile', version: '0.3.1' },
});
setTimeout(() => { fs.writeFileSync(OUT, lines.join('\n') + '\n'); console.log('timeout, lines=' + lines.length); process.exit(0); }, 120000);
