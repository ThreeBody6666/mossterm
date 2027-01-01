#!/usr/bin/env node
/** Offline Playwright test for SSH Remote Host Manager & v0.9.5 Toolchain UI upgrades. */
const { chromium } = require('playwright');
const {tapSessionTool} = require('./ui-session');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const home = pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '../src/www'), 'index.html')).href;
const engines = fs.readFileSync(path.join(__dirname, 'test-engines.js'), 'utf8');
const baseFixture = '(' + engines.slice(engines.indexOf('function install()'), engines.indexOf('async function main()')) + ')();';

const sshFixture = `
(() => {
  const lab = window.sshLab = { hosts: [], seq: 0, probes: [], execs: [] };
  const pub = h => ({
    id: h.id, name: h.name, host: h.host, port: h.port, user: h.user,
    authType: h.authType, hasKey: !!h.privateKey,
    keyFingerprint: h.privateKey ? 'SHA256:9f8e7d6c…1a2b3c' : '',
    remoteWorkdir: h.remoteWorkdir, remoteAgent: h.remoteAgent, updatedAt: Date.now(),
  });
  Codex.sshList = () => JSON.stringify({ ok: true, hosts: lab.hosts.map(pub) });
  Codex.sshUpsert = jsonStr => {
    const inObj = JSON.parse(jsonStr || '{}');
    if (inObj.privateKey && !inObj.privateKey.includes('PRIVATE KEY')) {
      return JSON.stringify({ ok: false, error: '仅支持标准 PEM / OpenSSH 私钥格式' });
    }
    const id = inObj.id || ('host-' + (++lab.seq));
    const idx = lab.hosts.findIndex(x => x.id === id);
    const prev = idx >= 0 ? lab.hosts[idx] : null;
    const rec = {
      id, name: inObj.name || (inObj.user + '@' + inObj.host),
      host: inObj.host, port: Number(inObj.port) || 22, user: inObj.user,
      authType: inObj.authType || 'key',
      remoteWorkdir: inObj.remoteWorkdir || '~',
      remoteAgent: inObj.remoteAgent || 'codex',
      privateKey: inObj.clearKey ? '' : (inObj.privateKey || prev?.privateKey || ''),
    };
    if (idx >= 0) lab.hosts[idx] = rec; else lab.hosts.push(rec);
    return JSON.stringify({ ok: true, host: pub(rec) });
  };
  Codex.sshDelete = id => {
    const idx = lab.hosts.findIndex(x => x.id === id);
    if (idx < 0) return JSON.stringify({ ok: false, error: '未找到主机' });
    lab.hosts.splice(idx, 1);
    return JSON.stringify({ ok: true, deleted: id });
  };
  Codex.sshProbe = id => {
    lab.probes.push(id);
    const jobId = 'ssh-probe-' + (++lab.seq);
    setTimeout(() => {
      onNative(jobId, 'out', 'MOSSTERM_SSH_OK');
      onNative(jobId, 'out', 'Linux 6.8 x86_64');
      onNative(jobId, 'out', 'AGENT:codex');
      onNative(jobId, 'exit', '0');
    }, 20);
    return jobId;
  };
  Codex.sshExec = (id, cmd) => {
    lab.execs.push([id, cmd]);
    const jobId = 'ssh-exec-' + (++lab.seq);
    setTimeout(() => {
      onNative(jobId, 'out', 'remote output for: ' + cmd);
      onNative(jobId, 'exit', '0');
    }, 20);
    return jobId;
  };
  Codex.openSshSession = (id, eng, restricted) => {
    const h = lab.hosts.find(x => x.id === id);
    if (!h) return 'invalid';
    lab.openedSsh = { id, eng, restricted };
    const conn = 'ssh-conn-' + (++lab.seq);
    window.lab.info.connectionId = conn;
    window.lab.info.engine = eng;
    window.lab.info.channel = '';
    window.lab.info.restricted = !!restricted;
    window.lab.info.ready = false;
    setTimeout(() => {
      window.lab.info.ready = true;
      onNative('acp', 'acp_ready', JSON.stringify({
        engine: eng,
        sshHostId: h.id,
        sshHostLabel: h.name,
        sshRemoteWorkdir: h.remoteWorkdir,
        configOptions: window.lab.options,
      }), conn);
    }, 25);
    return 'starting';
  };
})();
`;

async function main() {
  const browser = await chromium.launch({ args: ['--disable-gpu', '--disable-dev-shm-usage'] });
  const errors = [];
  let passed = 0;
  const check = (ok, title, detail = '') => {
    assert.ok(ok, title + ' ' + JSON.stringify(detail));
    passed++;
    console.log('PASS ', title);
  };
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, locale: 'zh-CN', reducedMotion: 'reduce', colorScheme: 'light',
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith('file:')) errors.push(r.url()); });
  await page.addInitScript({ content: baseFixture + sshFixture });

  try {
    await page.goto(home);
    await page.waitForFunction(() => window.__cmReady && ACP.phase === 'ready');
    const tap = s => page.locator(s).first().tap();

    // 1. Settings grouped cards render SSH entry
    await tapSessionTool(page,'#btnState');
    check(await page.evaluate(() =>
      document.querySelectorAll('#settingsBody .settings-group').length === 4 &&
      !document.querySelector('#btnSsh').hidden),
      '设置页按 4 组圆角卡片渲染并展示 SSH 远程主机入口');

    // 2. Open SSH manager & add host with write-only private key
    await tap('#btnSsh');
    await page.waitForSelector('#sshAddBtn');
    await tap('#sshAddBtn');
    await page.fill('#sshNameInp', 'Dev Box');
    await page.fill('#sshHostInp', '10.0.0.8');
    await page.fill('#sshPortInp', '2222');
    await page.fill('#sshUserInp', 'dev');
    await page.fill('#sshDirInp', '/srv/project');
    await page.fill('#sshKeyInp', '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET_KEY_BODY\n-----END OPENSSH PRIVATE KEY-----');
    await tap('#sshSaveBtn');
    await page.waitForSelector('.ssh-card');
    check(await page.evaluate(() => {
      const txt = document.querySelector('#workBody').textContent;
      return txt.includes('Dev Box') && txt.includes('dev@10.0.0.8') && txt.includes('SHA256:') && !txt.includes('SECRET_KEY_BODY');
    }), '新增 SSH 主机展示 SHA-256 指纹且不回显私钥明文');

    // 3. Probe connectivity & detect remote Codex agent
    await page.locator('[data-ssh-act="probe"]').tap();
    await page.waitForFunction(() => document.querySelector('#workBody').textContent.includes('已连通'));
    check(await page.evaluate(() =>
      document.querySelector('#workBody').textContent.includes('Linux 6.8') &&
      document.querySelector('#workBody').textContent.includes('Codex')),
      '一键测试连接成功展示远端系统与已检测 Agent');

    // 4. Remote console executes quick command & streams output
    await page.locator('[data-ssh-act="console"]').tap();
    await page.waitForSelector('#sshConsoleOut');
    await page.locator('[data-ssh-cmd="git status -sb"]').tap();
    await page.waitForFunction(() => document.querySelector('#sshConsoleOut').textContent.includes('remote output for: git status -sb'));
    check(await page.evaluate(() => document.querySelector('#sshConsoleOut').textContent.includes('[exit 0]')),
      '远程命令面板可一键执行并回显远端输出与退出码');
    await tap('#workBack');
    await page.waitForSelector('.ssh-card');

    // 4b. Start direct remote SSH ACP session & switch back to local
    await page.locator('[data-ssh-act="chat"]').tap();
    await page.waitForFunction(() => ACP.phase === 'ready' && state.sshHost?.id === sshLab.openedSsh?.id);
    check(await page.evaluate(() => {
      const bar = document.querySelector('#threadBar');
      return bar && !bar.hidden && bar.textContent.includes('SSH · Dev Box') && bar.textContent.includes('/srv/project');
    }), '一键启动 SSH 远程 Agent 会话并在线程条展示远端主机与工作目录');
    await tap('#threadBar [data-go="sshLeave"]');
    await page.waitForFunction(() => !state.sshHost && ACP.phase === 'ready');
    check(await page.evaluate(() => !document.querySelector('#threadBar [data-go="sshLeave"]')),
      '点击线程条可一键切回本机环境');

    // Re-open SSH panel to test double-confirm delete
    await tapSessionTool(page,'#btnState');
    await tap('#btnSsh');
    await page.waitForSelector('.ssh-card');

    // 5. Double-confirm delete removes host
    await page.locator('[data-ssh-act="delete"]').tap();
    check(await page.evaluate(() => document.querySelector('[data-ssh-act="delete"]').textContent.includes('确认删除')),
      '删除 SSH 主机触发二次确认');
    await page.locator('[data-ssh-act="delete"]').tap();
    check(await page.evaluate(() => !document.querySelector('.ssh-card')),
      '二次确认后删除主机并刷新列表');
    await tap('#workClose');

    // 6. Verify upgraded toolchain logic (live tail line, shell unwrap, MCP recognition, diff stats, step-group bad badge, AI fix CTA)
    await page.fill('#inp', '测试工具链升级');
    await tap('#btnSend');
    await page.evaluate(() => {
      const { turnId, sessionId } = window.lab.info;
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call', toolCallId: 'm2', title: 'shell', kind: 'execute', status: 'in_progress', rawInput: { command: '/bin/bash -lc "npm test"' }, rawOutput: { stdout: 'running tests...\nPASS 12/13\n' } } });
    });
    await page.waitForSelector('.tool-live-line');
    check(await page.evaluate(() =>
      document.querySelector('.tool-live-line')?.textContent.includes('PASS 12/13')),
      '运行中工具行在折叠态下展示单行实时输出尾行');

    await page.evaluate(() => {
      const { turnId, sessionId } = window.lab.info;
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Checking MCP docs and running tests.' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call', toolCallId: 'm1', title: 'mcp__context7__query-docs', status: 'completed', rawOutput: { output: 'ok' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'm2', status: 'failed', exitCode: 1, rawOutput: { stdout: 'running tests...\nFAIL test/app.test.js' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call', toolCallId: 'm3', title: 'file change', kind: 'edit', status: 'completed', rawInput: { changes: [{ path: '/root/src/app.js', diff: '@@ -1,2 +1,3 @@\n-old\n+new1\n+new2' }] } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '处理完成。' } } });
      window.lab.emit('acp_done', { mobileTurn: turnId, stopReason: 'end_turn' });
    });
    await page.waitForSelector('.step-group[data-has-bad="true"]:not([open]) > summary');
    check(!await page.isVisible('.tool[data-status="bad"]'),'失败工具默认收起，只在标题提示失败');
    await tap('.step-group summary');
    check(await page.evaluate(() => {
      const sum = document.querySelector('.step-group summary')?.textContent || '';
      const execSum = document.querySelector('.step-group .tool[data-kind="execute"] .tool-sum')?.textContent || '';
      const txt = document.querySelector('.step-group')?.textContent || '';
      return sum.includes('1 项失败') &&
        txt.includes('MCP') && txt.includes('context7 · query-docs') &&
        execSum === 'npm test' &&
        txt.includes('+2') && txt.includes('-1') &&
        !document.querySelector('.tool-live-line');
    }), '工具链正确识别 MCP、剥离 bash -lc 壳层、统计 Diff +2/-1、结束后收起尾行并在过程组保留「1 项失败」');

    await page.waitForSelector('.tool[data-status="bad"] .tool-fix');
    check(await page.evaluate(() => {
      const head = document.querySelector('.agent-turn-head');
      const group = document.querySelector('.step-group');
      const tb = document.querySelector('.tool[data-status="bad"] .tool-b');
      return !!head && group?.querySelector('summary .agent-turn-head') === head && tb && !tb.hidden;
    }), '点开 Agent 身份栏可直接查看失败详情并修复');
    await tap('.tool[data-status="bad"] .tool-fix');
    check(await page.evaluate(() => {
      const v = document.querySelector('#inp')?.value || '';
      return v.includes('npm test') && v.includes('exit 1') && v.includes('FAIL test/app.test.js');
    }), '失败工具点击「让 AI 修复」自动把命令、退出码与尾部报错填入输入框');

    // 7. Narrow 320px viewport overflow check
    await page.setViewportSize({ width: 320, height: 568 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      '320×568 窄屏下升级后的工具链与设置界面无横向溢出');

    check(!errors.length, 'SSH 远程主机与工具链升级测试无异常且零外部网络请求', errors);
    console.log('ALL PASS', passed);
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
