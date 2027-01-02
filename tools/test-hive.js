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
  const h = window.hiveLab = { opens: [], prompts: [], cancels: [], closes: [], chairs: [], dispatches: [], boards: [], worktrees: [], perm: [], seq: 0, rev: 0, rounds: 0, hops: 0, paused: false };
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
  Codex.acpPermissionOption = (requestId, optionId) => { h.perm.push({ requestId, optionId }); return true; };
  Codex.acpPermission = (requestId, allow) => { h.perm.push({ requestId, allow }); return true; };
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

    await page.setViewportSize({ width: 320, height: 568 });
    await frame();
    check(await page.evaluate(() => {
      const feed = document.querySelector('#hiveFeed').getBoundingClientRect();
      const presets = Array.from(document.querySelectorAll('#hiveFeed .hive-preset'));
      return presets.length === 3 && presets.every(button => {
        const rect = button.getBoundingClientRect();
        return rect.top >= feed.top && rect.bottom <= feed.bottom && rect.height >= 44;
      });
    }), '320×568 首屏完整显示三个可点按的分工预设');
    await page.setViewportSize({ width: 390, height: 844 });
    await frame();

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
    await page.evaluate(({p1,p2})=>{
      for (const [p,cmd] of [[p1,'git status'],[p2,'git diff']]) {
        const emit=(kind,data)=>onNative('acp',kind,JSON.stringify({mobileTurn:p.turnId,...data}),p.conn);
        emit('acp_update',{update:{sessionUpdate:'tool_call',kind:'execute',toolCallId:'same-id',rawInput:{command:cmd},status:'in_progress'}});
        emit('acp_update',{mobileTurn:'old-turn',update:{sessionUpdate:'tool_call_update',toolCallId:'same-id',rawOutput:{stdout:'STALE'}}});
        emit('acp_permission',{requestId:'perm-'+p.turnId,title:'查看当前改动',command:cmd});
      }
    },{p1,p2});
    check(await page.evaluate(()=>document.querySelectorAll('.hive-pk-card .hive-perm').length===2 &&
      [...document.querySelectorAll('.hive-pk-card .tool-sum')].map(n=>n.textContent).join(',')==='git status,git diff' &&
      !document.querySelector('#hiveFeed').textContent.includes('STALE') && !state.messages.length),
      '双答按席位和轮次隔离同名调用，权限卡独立显示');
    await tap('.hive-pk-card .hive-receipts summary');
    await tap('.hive-pk-card .hive-perm [data-allow="0"]');
    check(await page.evaluate(id=>hiveLab.perm.at(-1)?.requestId==='perm-'+id && !hiveLab.perm.at(-1)?.allow &&
      document.querySelectorAll('.hive-pk-card .hive-perm').length===1,p1.turnId),'收起工具仍可独立拒绝该席位的权限');
    await page.evaluate(({p1,p2})=>{
      for (const p of [p1,p2]) {
        onNative('acp','acp_update',JSON.stringify({mobileTurn:p.turnId,update:{sessionUpdate:'tool_call_update',
          toolCallId:'same-id',status:'completed',rawOutput:{exitCode:p===p1 ? 2 : 0,stdout:'result'}}}),p.conn);
      }
    },{p1,p2});
    check(await page.evaluate(()=>!document.querySelector('.hive-receipts').open &&
      document.querySelector('.hive-receipts .step-bad').textContent==='1 项失败' &&
      document.querySelectorAll('.hive-tool .tool-fix').length===0),'失败回执保留手动收起状态，不会向主对话填入草稿');

    await page.evaluate(({ p1, p2 }) => {
      onNative('acp', 'acp_update', JSON.stringify({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Codex 方案：SQLite WAL 增量落盘' } } }), p1.conn, p1.turnId);
      onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn' }), p1.conn, p1.turnId);
      onNative('acp', 'acp_update', JSON.stringify({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '反重力方案：分层索引 + 内存 LRU' } } }), p2.conn, p2.turnId);
      onNative('acp', 'acp_done', JSON.stringify({ stopReason: 'end_turn' }), p2.conn, p2.turnId);
    }, { p1, p2 });
    await page.waitForSelector('.hive-pk-card');
    check(await page.evaluate(()=>document.querySelectorAll('.hive-receipts:not([open])').length===2 &&
      !document.querySelector('.hive-perm') && document.querySelectorAll('.hive-receipts .tool-out').length===2),
      '两席结束后各自折叠，回执保留且权限卡清空');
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
    // 9. Incremental feed rendering: streaming chunks keep node identity, focus, permission buttons and scroll
    await page.evaluate(() => Hive.open());
    await page.waitForSelector('#hivePanel:not([hidden])');
    await page.evaluate(() => {
      window.__perf = { feed: document.querySelector('#hiveFeed'), old: [...document.querySelectorAll('#hiveFeed > *')] };
    });
    const beforeRenderPrompts = await page.evaluate(() => hiveLab.prompts.length);
    await page.fill('#hiveInp', '@Codex 渲染性能测试');
    await tap('#hiveSend');
    check(await page.evaluate(() => {
      const msgs = [...document.querySelectorAll('#hiveFeed > .hive-msg')];
      const user = msgs.filter(e => e.classList.contains('user')).at(-1);
      const assistant = msgs.filter(e => e.classList.contains('assistant')).at(-1);
      return !!(user && assistant && user.classList.contains('hive-enter') && assistant.classList.contains('hive-enter'));
    }), '真实新增的消息才带短入场标记');
    await page.waitForFunction(n => hiveLab.prompts.length > n, beforeRenderPrompts);
    await page.waitForTimeout(320);
    const probe = await page.evaluate(() => {
      const feed = document.querySelector('#hiveFeed');
      const target = [...feed.children].filter(e => e.classList.contains('hive-msg') && e.classList.contains('assistant')).at(-1);
      window.__perf.target = target;
      window.__perf.targetId = target.dataset.msg;
      window.__perf.others = [...feed.children].filter(e => e !== target);
      window.__perf.stopBtn = target.querySelector('[data-stop-msg]');
      return {
        enter: target.classList.contains('hive-enter'),
        oldOk: window.__perf.old.every(n => n.isConnected && n.parentNode === feed),
        stop: !!window.__perf.stopBtn,
      };
    });
    check(!probe.enter && probe.oldOk && probe.stop, '入场标记结束后清除，原有节点保持连接', probe);
    await page.evaluate(() => {
      const feed = document.querySelector('#hiveFeed');
      window.__perf.stopBtn.focus();
      window.__perf.feedChildMutations = 0;
      window.__perf.obs = new MutationObserver(muts => {
        for (const m of muts) if (m.target === feed && m.type === 'childList') window.__perf.feedChildMutations++;
      });
      window.__perf.obs.observe(feed, { childList: true });
    });
    const pNow = await page.evaluate(() => hiveLab.prompts.at(-1));
    await page.evaluate(p => {
      onNative('acp', 'acp_update', JSON.stringify({ mobileTurn: p.turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '流式片段一' } } }), p.conn, p.turnId);
    }, pNow);
    await page.waitForFunction(() => document.querySelector('#hiveFeed').textContent.includes('流式片段一'));
    const chunk1 = await page.evaluate(() => {
      const feed = document.querySelector('#hiveFeed');
      const target = window.__perf.target;
      const stop = window.__perf.stopBtn;
      return {
        sameRoot: document.querySelector('.hive-msg[data-msg="' + window.__perf.targetId + '"]') === target,
        oldOk: window.__perf.old.every(n => n.isConnected),
        othersOk: window.__perf.others.every(n => n.parentNode === feed),
        focused: document.activeElement === stop && stop.isConnected,
        enter: target.classList.contains('hive-enter'),
        childMutations: window.__perf.feedChildMutations,
        stopSame: target.querySelector('[data-stop-msg]') === stop,
        text: target.textContent.includes('流式片段一'),
      };
    });
    check(chunk1.sameRoot && chunk1.oldOk && chunk1.othersOk && chunk1.focused && !chunk1.enter &&
      chunk1.childMutations === 0 && chunk1.stopSame && chunk1.text,
      '流式增量保留消息根节点、焦点、其余消息与停止按钮，且不重排 feed', chunk1);

    await page.evaluate(p => {
      onNative('acp', 'acp_permission', JSON.stringify({
        requestId: 'perm-1', title: '运行命令', command: 'ls -la /root',
        options: [
          { optionId: 'allow-1', name: '允许一次', kind: 'allow_once' },
          { optionId: 'deny-1', name: '拒绝', kind: 'reject_once' },
        ],
      }), p.conn, p.turnId);
    }, pNow);
    await page.waitForSelector('.hive-perm');
    await page.evaluate(() => {
      window.__perf.allow = document.querySelector('.hive-perm [data-option="allow-1"]');
      window.__perf.allowBlock = document.querySelector('.hive-perm');
      window.__perf.allow.focus();
    });
    await page.evaluate(p => {
      onNative('acp', 'acp_update', JSON.stringify({ mobileTurn: p.turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '，片段二' } } }), p.conn, p.turnId);
    }, pNow);
    await page.waitForFunction(() => document.querySelector('#hiveFeed').textContent.includes('片段二'));
    const permChunk = await page.evaluate(() => {
      const allow = window.__perf.allow;
      return {
        same: document.querySelector('.hive-perm [data-option="allow-1"]') === allow && allow.isConnected,
        blockSame: document.querySelector('.hive-perm') === window.__perf.allowBlock,
        focused: document.activeElement === allow,
        rootSame: document.querySelector('.hive-msg[data-msg="' + window.__perf.targetId + '"]') === window.__perf.target,
        childMutations: window.__perf.feedChildMutations,
      };
    });
    check(permChunk.same && permChunk.blockSame && permChunk.focused && permChunk.rootSame && permChunk.childMutations === 0,
      '流式增量不重建权限按钮、权限块与消息根节点', permChunk);

    await page.evaluate(p => {
      onNative('acp', 'acp_permission', JSON.stringify({
        requestId: 'perm-2', title: '写入文件', command: 'echo hi > a.txt',
        options: [
          { optionId: 'allow-2', name: '允许一次', kind: 'allow_once' },
          { optionId: 'deny-2', name: '拒绝', kind: 'reject_once' },
        ],
      }), p.conn, p.turnId);
    }, pNow);
    await page.waitForFunction(() => document.querySelectorAll('.hive-perm').length === 2);
    check(await page.evaluate(() => {
      window.__perf.block2 = [...document.querySelectorAll('.hive-perm')].find(el => el !== window.__perf.allowBlock);
      return document.activeElement === window.__perf.allow &&
        document.querySelector('.hive-perm [data-option="allow-1"]') === window.__perf.allow &&
        !!window.__perf.block2;
    }), '新增权限请求不打断已有权限按钮的焦点与节点');
    await page.locator('.hive-perm [data-option="allow-1"]').tap();
    await page.waitForFunction(() => document.querySelectorAll('.hive-perm').length === 1);
    check(await page.evaluate(() => hiveLab.perm.some(x => x.requestId === 'perm-1' && x.optionId === 'allow-1') &&
      window.__perf.block2.isConnected && document.querySelector('.hive-perm') === window.__perf.block2 &&
      document.querySelector('.hive-msg[data-msg="' + window.__perf.targetId + '"]') === window.__perf.target), '回答单个权限请求只移除对应权限块，保留其余权限与消息根节点');
    await page.locator('.hive-perm [data-option="deny-2"]').tap();
    await page.waitForFunction(() => document.querySelectorAll('.hive-perm').length === 0);
    await page.evaluate(p => {
      onNative('acp', 'acp_done', JSON.stringify({ mobileTurn: p.turnId, stopReason: 'end_turn' }), p.conn);
    }, pNow);
    await page.waitForFunction(() => window.__perf.target.dataset.status === 'done');
    check(await page.evaluate(() => {
      window.__perf.obs.disconnect();
      return document.querySelector('.hive-msg[data-msg="' + window.__perf.targetId + '"]') === window.__perf.target &&
        window.__perf.target.isConnected && !window.__perf.target.querySelector('.hive-msg-error') &&
        hiveLab.perm.some(x => x.requestId === 'perm-2' && x.optionId === 'deny-2');
    }), '收尾状态更新仍复用同一消息根节点，拒绝权限正确回传');

    // 10. Board input, task rows and seat buttons survive unrelated bar/board updates
    await tap('#hiveBoardToggle');
    await page.waitForSelector('#hiveTaskInp');
    await page.evaluate(() => {
      window.__ui = {
        input: document.querySelector('#hiveTaskInp'),
        addBtn: document.querySelector('#hiveTaskAdd'),
        wtBtn: document.querySelector('#hiveWtBtn'),
        taskRow: document.querySelector('.hive-task'),
        seatBtns: [...document.querySelectorAll('#hiveSeats > button')],
      };
      window.__ui.input.focus();
    });
    await page.fill('#hiveTaskInp', '未提交草稿');
    await page.evaluate(() => Hive.setChair('codex'));
    const draft = await page.evaluate(() => {
      const u = window.__ui;
      return {
        inputSame: document.querySelector('#hiveTaskInp') === u.input && u.input.isConnected,
        value: u.input.value === '未提交草稿',
        focused: document.activeElement === u.input,
        addSame: document.querySelector('#hiveTaskAdd') === u.addBtn,
        wtSame: document.querySelector('#hiveWtBtn') === u.wtBtn,
        rowSame: document.querySelector('.hive-task') === u.taskRow,
        seatsSame: [...document.querySelectorAll('#hiveSeats > button')].every((b, i) => b === u.seatBtns[i]),
      };
    });
    check(draft.inputSame && draft.value && draft.focused && draft.addSame && draft.wtSame && draft.rowSame && draft.seatsSame,
      '无关 renderBar/renderBoard 更新保留草稿、输入焦点、任务行与席位按钮节点', draft);
    await page.evaluate(() => {
      window.__ui.seat0 = document.querySelector('#hiveSeats .hive-seat:not(.mode-chip)');
      window.__ui.seat0.focus();
      Hive.togglePause(true);
    });
    await page.evaluate(() => Hive.togglePause(false));
    check(await page.evaluate(() => {
      const seat = document.querySelector('#hiveSeats .hive-seat:not(.mode-chip)');
      return seat === window.__ui.seat0 && seat.isConnected && document.activeElement === seat &&
        window.__ui.addBtn.isConnected && [...document.querySelectorAll('#hiveSeats > button')].every((b, i) => b === window.__ui.seatBtns[i]);
    }), '席位按钮焦点在无关状态刷新后保持');
    await page.fill('#hiveTaskInp', '第二个任务');
    await page.locator('#hiveTaskAdd').tap();
    await page.waitForFunction(() => document.querySelectorAll('.hive-task').length === 2);
    check(await page.evaluate(() => (
      document.querySelector('.hive-task') === window.__ui.taskRow && window.__ui.taskRow.isConnected &&
      document.querySelector('#hiveTaskInp') === window.__ui.input && document.querySelector('#hiveTaskAdd') === window.__ui.addBtn &&
      [...document.querySelectorAll('.hive-task')].some(r => r.textContent.includes('第二个任务'))
    )), '新增任务只插入新行，不重建已有任务行、输入框与添加按钮');
    await page.evaluate(() => {
      const r = Hive.state();
      r.board.push({ id: 't-ext', title: '外部同步任务', owner: 'Codex', status: 'todo' });
      document.querySelector('#hiveTaskAdd').focus();
      Hive.togglePause(true);
    });
    await page.evaluate(() => Hive.togglePause(false));
    check(await page.evaluate(() => (
      document.activeElement === window.__ui.addBtn && window.__ui.addBtn.isConnected &&
      document.querySelectorAll('.hive-task').length === 3 &&
      document.querySelector('.hive-task') === window.__ui.taskRow
    )), '任务板外部同步保留添加按钮焦点与已有任务行');
    await page.fill('#hiveTaskInp', '草稿二');
    await page.locator('.hive-task button').first().tap();
    check(await page.evaluate(() => (
      window.__ui.taskRow.isConnected && window.__ui.taskRow.dataset.status === 'review' &&
      window.__ui.input.value === '草稿二' && document.querySelector('#hiveTaskInp') === window.__ui.input
    )), '任务状态流转原地更新且不丢输入框草稿');

    // 11. History load is quiet; user reading up keeps scroll position and node identity
    await tap('#hiveBoardToggle');
    const hist = await page.evaluate(() => {
      const r = Hive.state();
      const feed = document.querySelector('#hiveFeed');
      delete feed.__hiveRender;
      feed.innerHTML = '';
      for (let i = 0; i < 36; i++) {
        r.messages.push({
          id: 'hist-' + i, role: i % 2 ? 'assistant' : 'user', seatId: 'codex', engine: 'codex',
          label: 'Codex', roleTag: '开发', text: '历史消息 ' + i, status: 'done', streaming: false,
        });
      }
      Hive.open();
      const msgs = [...feed.querySelectorAll('.hive-msg')];
      window.__hist = {
        feed,
        hist0: msgs.find(e => e.dataset.msg === 'hist-0'),
        nodes: [...feed.children],
        childCount: feed.children.length,
      };
      feed.scrollTop = 180;
      window.__hist.scroll = feed.scrollTop;
      return {
        enter: feed.querySelectorAll('.hive-enter').length,
        count: msgs.length,
        overflow: feed.scrollHeight - feed.clientHeight > 300,
        readingUp: feed.scrollHeight - feed.clientHeight - feed.scrollTop > 90,
        firstSame: !!window.__hist.hist0,
      };
    });
    check(hist.enter === 0 && hist.count >= 36 && hist.overflow && hist.readingUp && hist.firstSame,
      '历史加载安静渲染：不加入场动画，且可上翻阅读', hist);
    const beforeScrollPrompts = await page.evaluate(() => hiveLab.prompts.length);
    await page.fill('#hiveInp', '滚动测试新消息');
    await tap('#hiveSend');
    const scrollCheck = await page.evaluate(() => {
      const f = window.__hist.feed;
      const added = [...f.children].slice(window.__hist.childCount);
      window.__hist.newTarget = added.find(e => e.classList.contains('assistant'));
      return {
        added: added.length,
        allEnter: added.length >= 2 && added.every(e => e.classList.contains('hive-msg') && e.classList.contains('hive-enter')),
        scroll: f.scrollTop,
        before: window.__hist.scroll,
        nodesStable: window.__hist.nodes.every(n => n.parentNode === f && n.isConnected),
        histStable: window.__hist.hist0.parentNode === f,
      };
    });
    check(scrollCheck.added >= 2 && scrollCheck.allEnter && Math.abs(scrollCheck.scroll - scrollCheck.before) <= 1 &&
      scrollCheck.nodesStable && scrollCheck.histStable,
      '上翻阅读时新增消息正常入场，不回滚阅读位置也不重建历史节点', scrollCheck);
    await page.waitForFunction(n => hiveLab.prompts.length > n, beforeScrollPrompts);
    const pScroll = await page.evaluate(() => hiveLab.prompts.at(-1));
    await page.evaluate(p => {
      onNative('acp', 'acp_update', JSON.stringify({ mobileTurn: p.turnId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '正在复核接口边界' } } }), p.conn, p.turnId);
    }, pScroll);
    check(await page.evaluate(() =>
      window.__hist.newTarget.textContent.includes('思考 · 正在复核接口边界') &&
      document.querySelector('#hiveJump').classList.contains('unread')
    ), '蜂巢席位实时展示思考摘要，且上翻时右下角出现新消息提示胶囊');
    await page.evaluate(p => {
      onNative('acp', 'acp_update', JSON.stringify({ mobileTurn: p.turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '滚动流式片段' } } }), p.conn, p.turnId);
    }, pScroll);
    await page.waitForFunction(() => document.querySelector('#hiveFeed').textContent.includes('滚动流式片段'));
    const scrollStream = await page.evaluate(() => {
      const f = window.__hist.feed;
      return {
        scroll: f.scrollTop,
        before: window.__hist.scroll,
        targetSame: window.__hist.newTarget.isConnected && window.__hist.newTarget.querySelector('.hive-body').textContent.includes('滚动流式片段'),
        nodesStable: window.__hist.nodes.every(n => n.parentNode === f && n.isConnected),
      };
    });
    check(Math.abs(scrollStream.scroll - scrollStream.before) <= 1 && scrollStream.targetSame && scrollStream.nodesStable,
      '上翻阅读时流式增量保持滚动位置与历史节点', scrollStream);
    await tap('#hiveJump');
    check(await page.evaluate(() => !document.querySelector('#hiveJump').classList.contains('show') &&
      !document.querySelector('#hiveJump').classList.contains('unread')),
      '点击蜂巢回到底部胶囊后平滑跳转至最新消息并收起提示');
    await page.evaluate(p => {
      onNative('acp', 'acp_done', JSON.stringify({ mobileTurn: p.turnId, stopReason: 'end_turn' }), p.conn);
    }, pScroll);
    await page.waitForFunction(() => window.__hist.newTarget.dataset.status === 'done');
    check(await page.evaluate(() => window.__hist.newTarget.isConnected && window.__hist.nodes.every(n => n.parentNode === window.__hist.feed) && !Hive.hasBusy()),
      '流式收尾后新消息与历史节点身份保持稳定，且 hasBusy 归零');

    await page.setViewportSize({ width: 320, height: 640 });
    check(await page.evaluate(() => {
      const p = document.querySelector('#hivePanel');
      return p.scrollWidth <= p.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
    }), '蜂巢面板在 320px 窄屏无横向溢出');

    check(!errors.length, '蜂巢测试无页面异常或外部请求', errors);
    console.log('ALL PASS', passed);
  } finally {
    await browser.close();
  }
}

module.exports = { hiveFixture };
if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
