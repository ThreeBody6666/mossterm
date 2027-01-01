#!/usr/bin/env node
/** Offline Playwright test for MossTerm Hive Mode (multi-agent group chat & per-connection routing). */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const home = pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '../src/www'), 'index.html')).href;
const engines = fs.readFileSync(path.join(__dirname, 'test-engines.js'), 'utf8');
const baseFixture = '(' + engines.slice(engines.indexOf('function install()'), engines.indexOf('async function main()')) + ')();';

const hiveFixture = `
(() => {
  const h = window.hiveLab = { opens: [], prompts: [], cancels: [], closes: [], chairs: [], dispatches: [], boards: [], worktrees: [], seq: 0, rev: 0, rounds: 0, hops: 0, paused: false };
  Codex.acpSessionOpen = (cwd, sid, channel, restricted, engine, focus) => {
    const conn = 'hive-conn-' + (++h.seq);
    h.opens.push({ cwd, sid, channel, restricted, engine, focus, conn });
    setTimeout(() => window.onNative('acp', 'acp_ready', JSON.stringify({ engine, configOptions: [] }), conn), 10);
    return JSON.stringify({ status: 'starting', connectionId: conn });
  };
  Codex.acpSessionClose = conn => { h.closes.push(conn); return 'ok'; };
  Codex.acpCancelFor = conn => { h.cancels.push(conn); return 'sent'; };
  const origPromptFor = Codex.acpPromptFor;
  Codex.acpPromptFor = (conn, localId, turnId, text) => {
    if (String(conn).startsWith('hive-conn-')) {
      h.prompts.push({ conn, localId, turnId, text });
      return '1';
    }
    return origPromptFor(conn, localId, turnId, text);
  };
  Codex.hiveInit = (goal, maxRounds) => { h.rounds = 0; h.hops = 0; h.rev = 0; return JSON.stringify({ hiveId: 'hive-test', boardRevision: 0 }); };
  Codex.hiveClose = () => JSON.stringify({ ok: true });
  Codex.hiveSeatAdd = () => JSON.stringify({ ok: true });
  Codex.hiveSetChair = chair => { h.chairs.push(chair); return JSON.stringify({ ok: true, chair }); };
  Codex.hiveSetPaused = paused => { h.paused = !!paused; return JSON.stringify({ ok: true, paused: h.paused }); };
  Codex.hiveDispatch = (fromId, toSeatId, isAutoHop) => {
    h.dispatches.push({ fromId, toSeatId, isAutoHop });
    if (fromId === 'user') h.hops = 0; else if (isAutoHop) h.hops++;
    h.rounds++;
    return JSON.stringify({ ok: true, dispatchId: 'd-' + h.rounds, roundsUsed: h.rounds, currentHops: h.hops });
  };
  Codex.hiveRollback = () => JSON.stringify({ ok: true });
  Codex.hiveBoardUpdate = (exp, tasks) => { h.boards.push({ exp, tasks }); h.rev++; return JSON.stringify({ ok: true, revision: h.rev }); };
  Codex.hiveWorktreeCreate = (repo, hiveId, seatId) => {
    h.worktrees.push({ repo, hiveId, seatId });
    setTimeout(() => window.onNative('hive', 'worktree', JSON.stringify({ ok: true, seatId, path: '/root/worktrees/' + hiveId + '/' + seatId })), 15);
    return 'started';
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
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith('file:')) errors.push(r.url()); });
  await page.addInitScript({ content: baseFixture + hiveFixture });

  try {
    await page.goto(home);
    await page.waitForFunction(() => window.__cmReady && ACP.phase === 'ready');
    const tap = s => page.locator(s).first().tap();
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    // 1. Open Hive from Engine Picker; verify non-focused dual sessions open cleanly
    await tap('#btnEngine');
    await tap('#engineHive');
    await page.waitForSelector('#hivePanel:not([hidden])');
    await page.waitForFunction(() => hiveLab.opens.length === 2);
    check(await page.evaluate(() => hiveLab.opens.every(o => o.focus === false) &&
      hiveLab.opens.map(o => o.engine).sort().join(',') === 'antigravity,codex'),
      '蜂巢房间以非聚焦方式并发拉起 Codex 和反重力两个独立席位');

    // 2. Switch chair (User -> Codex -> Antigravity -> User)
    await tap('#hiveChairBar [data-chair=codex]');
    await tap('#hiveChairBar [data-chair=antigravity]');
    check(await page.evaluate(() => hiveLab.chairs.slice(-2).join(',') === 'codex,antigravity' &&
      document.querySelector('#hiveChairBar [data-chair=antigravity]').getAttribute('aria-pressed') === 'true'),
      '支持在用户、Codex、反重力之间切换指挥权');

    // 3. Collapsible Blackboard + Task Cycle + Git Worktree isolation
    await tap('#hiveBoardToggle');
    await page.fill('#hiveTaskInp', '实现蜂巢并发路由');
    await tap('#hiveTaskAdd');
    await tap('.hive-task button');
    check(await page.evaluate(() => hiveLab.boards.length >= 2 &&
      document.querySelector('.hive-task').dataset.status === 'doing'),
      '共享任务黑板支持新增任务与状态流转并同步 CAS 版本');
    await tap('#hiveWtBtn');
    await page.waitForFunction(() => document.querySelector('#hiveSeats').textContent.includes('WT'));
    check(await page.evaluate(() => hiveLab.worktrees.length === 2 &&
      document.querySelector('#hiveFeed').textContent.includes('/root/worktrees/')),
      '启用 Git Worktree 隔离后为各成员创建独立工作树并显示标识');
    await tap('#hiveBoardToggle');

    // 4. Dual PK comparison & adopt winner without polluting single-chat transcript
    await tap('#hivePkToggle');
    await page.fill('#hiveInp', '设计离线缓存方案');
    await tap('#hiveSend');
    await page.waitForFunction(() => hiveLab.prompts.length === 2);
    const [p1, p2] = await page.evaluate(() => hiveLab.prompts.slice(-2));
    await page.evaluate(({ p1, p2 }) => {
      onNative('acp', 'acp_update', JSON.stringify({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Codex 方案：SQLite WAL 增量落盘' } } }), p1.conn, p1.turnId);
      onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn' }), p1.conn, p1.turnId);
      onNative('acp', 'acp_update', JSON.stringify({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '反重力方案：分层索引 + 内存 LRU' } } }), p2.conn, p2.turnId);
      onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn' }), p2.conn, p2.turnId);
    }, { p1, p2 });
    await page.waitForSelector('.hive-pk-card');
    await tap('.hive-pk-pick');
    check(await page.evaluate(() => document.querySelectorAll('.hive-pk-card').length === 2 &&
      document.querySelector('.hive-pk-card.picked') !== null && state.messages.length === 0),
      '双人 PK 并行流式渲染对比卡片、支持一键采纳且不污染单聊记录');

    // 5. Writer -> Reviewer auto-handoff via @反重力
    await tap('#hivePkToggle'); // turn off PK
    await tap('#hiveChairBar [data-chair=codex]');
    await page.fill('#hiveInp', '@Codex 修复边界条件');
    await tap('#hiveSend');
    await page.waitForFunction(() => hiveLab.prompts.length === 3);
    const p3 = await page.evaluate(() => hiveLab.prompts.at(-1));
    await page.evaluate(p => {
      onNative('acp', 'acp_update', JSON.stringify({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '已修复并跑通测试。@反重力 请复核 diff。' } } }), p.conn, p.turnId);
      onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn' }), p.conn, p.turnId);
    }, p3);
    await page.waitForFunction(() => hiveLab.prompts.length === 4);
    check(await page.evaluate(() => hiveLab.dispatches.at(-1).isAutoHop === true &&
      hiveLab.dispatches.at(-1).toSeatId === 'antigravity'),
      '写手完成后 @反重力 自动触发审稿人接力交接');

    // 6. User Interject while Antigravity seat is busy
    await page.fill('#hiveInp', '@Codex 先停一下，改用方案 B');
    await tap('#hiveSend');
    await page.waitForFunction(() => hiveLab.cancels.length >= 1 && hiveLab.prompts.length === 5);
    check(await page.evaluate(() => document.querySelector('#hiveFeed').textContent.includes('老板插话接管')),
      '成员运行中用户随时插话可中止旧轮次并立刻转向');

    // 7. Pause cancels active seat & prevents auto-handoff
    await tap('#hivePause');
    check(await page.evaluate(() => hiveLab.paused === true && hiveLab.cancels.length >= 2),
      '暂停按钮中止当前席位并锁定自动接力');

    // 8. Responsive viewports (320x568 & 390x844, light & dark)
    for (const [w, h] of [[320, 568], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await frame();
      check(await page.evaluate(() => {
        const p = document.querySelector('#hivePanel');
        return p.scrollWidth <= p.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
      }), '蜂巢群聊无横向溢出 ' + w + '×' + h);
    }
    await page.evaluate(() => applyTheme('dark'));
    await frame();
    check(await page.evaluate(() => document.documentElement.dataset.theme === 'dark'), '深色主题正常渲染');
    await tap('#hiveClose');
    check(await page.evaluate(() => document.querySelector('#hivePanel').hidden), '关闭蜂巢后平滑回到主界面');
    check(!errors.length, '蜂巢测试无页面异常或外部请求', errors);
    console.log('ALL PASS', passed);
  } finally {
    await browser.close();
  }
}

module.exports = { hiveFixture };
if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
