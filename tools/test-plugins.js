#!/usr/bin/env node
/** Offline Playwright test for v0.9.3:
 *  - Plugin Center & toggles (incl. Prism theme single source of truth)
 *  - Model picker effort controls and composer mode selector
 *  - Official ACP Mode Selector (configOptions category='mode' & high-autonomy double confirmation)
 *  - Live Streaming Thinking (agent_thought_chunk) & Live Command Output (rawOutput/delta/exitCode + auto-collapse)
 *  - Antigravity Effort Slider Plugin (Low..Ultra/Persistent variant grouping + in-place smooth detent slider + Orchestrator locked + disable fallback)
 *  - Top-bar Quota Vial Pill (idle vs queried state) + Quick Sheet + scored Model Picker quota badges (no family-name cross-talk)
 *  - Obsidian Prism Optical Theme (Light & Dark)
 *  - Redesigned Virtual Screen Console (orientation, quick-enable CTA, wireless ADB auto-collapse & inputs, app chips)
 *  - Session Overview Sheet & In-App Update Checker (manual fetch with Lite APK & SHA-256)
 *  - Opt-in Tier-2 Plugins: Sandbox HTML/SVG Preview & Schedules Automation
 */
const { chromium } = require('playwright');
const {tapSessionTool} = require('./ui-session');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const home = pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '../src/www'), 'index.html')).href;
const engines = fs.readFileSync(path.join(__dirname, 'test-engines.js'), 'utf8');
const baseFixture = '(' + engines.slice(engines.indexOf('function install()'), engines.indexOf('async function main()')) + ')();';

const pluginFixture = `
(() => {
  const lab = window.pluginLab = { quotaCalls: [], adbCalls: [], swipeCalls: [], updateCalls: [], permissionCalls: [], fullAccess: false };
  Codex.acpPermissionOption = (id, optionId) => { lab.permissionCalls.push([id, optionId]); return true; };
  Codex.permissionFullAccess = () => lab.fullAccess;
  Codex.setPermissionFullAccess = on => { lab.fullAccess = !!on; return lab.fullAccess; };
  Codex.queryQuota = eng => {
    lab.quotaCalls.push(eng);
    setTimeout(() => {
      const items = eng === 'antigravity'
        ? [
            { label: 'Gemini Neon', remaining: 76, resetText: '2h 15m' },
            { label: 'Gemini Flash', remaining: 31, resetText: '1h' },
            { label: 'Orchestrator', remaining: 42, resetText: '5h' },
          ]
        : [{ label: '5小时额度', remaining: 84, resetText: '3h 10m' }, { label: '周额度', remaining: 91, resetText: '6d' }];
      onNative('quota', 'result', JSON.stringify({
        ok: true, engine: eng, plan: eng === 'antigravity' ? 'Ultra' : 'Plus',
        items, credits: '可用积分 1200', fetchedAt: Date.now(),
      }));
    }, 15);
    return 'started';
  };
  Codex.vscreenApps = () => JSON.stringify([
    { pkg: 'com.codexmobile.terminalapp', label: 'MossTerm 本应用' },
    { pkg: 'com.example.demo', label: '示例浏览器' },
  ]);
  Codex.vscreenAdbPair = (host, code) => {
    lab.adbCalls.push(['pair', host, code]);
    return JSON.stringify({ ok: true, output: 'paired' });
  };
  Codex.vscreenAdbConnect = host => {
    lab.adbCalls.push(['connect', host]);
    return JSON.stringify({ ok: true, adbTarget: host });
  };
  window.__mossUpdateFetch = async () => {
    lab.updateCalls.push(Date.now());
    return {
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v9.9.9',
        name: 'MossTerm v9.9.9',
        html_url: 'https://github.com/ThreeBody6666/mossterm/releases/tag/v9.9.9',
        published_at: '2026-12-28T00:00:00Z',
        body: 'MossTerm-9.9.9-preview-lite.apk SHA-256: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        assets: [
          { name: 'MossTerm-9.9.9-preview-lite.apk', size: 4510000, browser_download_url: 'https://example.invalid/lite.apk' },
          { name: 'MossTerm-9.9.9.apk', size: 242900000, browser_download_url: 'https://example.invalid/full.apk' },
        ],
      }),
    };
  };
  let customOpts = null;
  let rejectNextConfig = false;
  window.__rejectNextConfig = () => { rejectNextConfig = true; };
  const permittedConfig = opt => {
    if (!opt || !opt.id) return false;
    const id = opt.id, cat = opt.category || '';
    return ['model','reasoning_effort','thought_level','reasoningEffort','thinking_level','mode','approval_mode','approval_policy','permission_mode','review_mode','sandbox_mode'].includes(id)
      || ['model','thought_level','mode'].includes(cat);
  };
  const origConfigure = Codex.acpConfigure;
  Codex.acpConfigure = (conn, id, value) => {
    if (customOpts) {
      const target = customOpts.find(o => o.id === id && permittedConfig(o));
      if (!target) return 'noop';
      if (rejectNextConfig) {
        rejectNextConfig = false;
        setTimeout(() => onNative('acp', 'acp_config_error', '切换被引擎拒绝', conn), 15);
        return 'sent';
      }
      target.currentValue = value;
      setTimeout(() => onNative('acp', 'acp_config', JSON.stringify({ configOptions: customOpts }), conn), 15);
      return 'sent';
    }
    return origConfigure(conn, id, value);
  };
  window.__injectCodexModes = () => {
    const conn = ACP.connectionId;
    customOpts = [
      ...window.lab.options,
      {
        id: 'mode', category: 'mode', name: '审查模式', currentValue: 'ask',
        options: [
          { value: 'read-only', name: '只读分析', description: '仅读取和搜索，不修改文件' },
          { value: 'ask', name: '审查询问', description: '修改与命令按官方策略逐次确认' },
          { value: 'auto-edit', name: '自动编辑', description: '工作区内常规改动自动放行' },
          { value: 'full-access', name: '全自动', description: '官方全权限模式，不经询问执行' },
        ],
      },
    ];
    onNative('acp', 'acp_options', JSON.stringify({ configOptions: customOpts }), conn);
  };
  window.__injectAntigravityVariants = () => {
    const conn = ACP.connectionId;
    customOpts = [
      {
        id: 'model', category: 'model', currentValue: 'gemini-neon-high',
        options: [
          { value: 'gemini-neon-low', name: 'Gemini Neon (Low)', description: '快速轻量' },
          { value: 'gemini-neon-medium', name: 'Gemini Neon (Medium)', description: '均衡默认' },
          { value: 'gemini-neon-high', name: 'Gemini Neon (High)', description: '深度推理' },
          { value: 'gemini-neon-xhigh', name: 'Gemini Neon (XHigh)', description: '极限攻坚' },
          { value: 'gemini-neon-ultra', name: 'Gemini Neon (Ultra)', description: '旗舰委派' },
          { value: 'gemini-neon-persistent', name: 'Gemini Neon (Persistent)', description: '超长专注' },
          { value: 'gemini-custom', name: 'Gemini Custom', description: '无独立额度项' },
          { value: 'orchestrator-neon', name: 'Orchestrator', description: '多代理总控' },
        ],
      },
    ];
    onNative('acp', 'acp_options', JSON.stringify({ configOptions: customOpts }), conn);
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
  await page.addInitScript({ content: baseFixture + pluginFixture });

  try {
    await page.goto(home);
    await page.waitForFunction(() => window.__cmReady && ACP.phase === 'ready');
    const tap = s => page.locator(s).first().tap();
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    // 1. Top-bar Quota Vial Pill visible (idle before query) & opens Quota Quick-Glance Sheet
    check(await page.evaluate(() => !document.querySelector('#btnQuotaPill').hidden &&
      document.querySelector('#btnQuotaPill').dataset.level === 'idle'),
      '额度快捷入口默认展示且未查询前处于 idle 态');
    await tapSessionTool(page,'#btnQuotaPill');
    await page.waitForSelector('#quotaSheet:not([hidden])');
    await page.waitForFunction(() => document.querySelector('#quotaPillText').textContent.includes('84%'));
    check(await page.evaluate(() =>
      document.querySelector('#quotaSheetBody').textContent.includes('5小时额度') &&
      document.querySelector('#quotaSheetPlan').textContent === 'Plus' &&
      !!document.querySelector('#quotaHeadPlugins')),
      '点额度按钮查询并展示 Codex 官方额度、套餐与插件快捷入口');
    await tap('#quotaSheetClose');

    // 2. Effort lives in the picker. The adjacent composer control opens modes.
    check(await page.evaluate(() => !document.querySelector('#btnEffort') && !document.querySelector('#btnMode + #btnModel').hidden),
      '模型旁只有模式入口，不再重复显示思考强度');
    await tap('#btnModel');
    await page.waitForSelector('#modelPicker:not([hidden])');
    check(await page.evaluate(() => $('#effortMarks').children.length === 4 && !$('#modelList').getClientRects().length &&
      !$('#reasonList').getClientRects().length && $('#effortModel').title.includes($('#modelLabel').textContent)),
      'Codex 只显示一条原生强度滑块，模型列表按需展开');
    const effort = page.locator('#effortRange');
    const {x, y, width, height} = await effort.boundingBox();
    const radius = await effort.evaluate(el=>parseFloat(getComputedStyle(el).getPropertyValue('--thumb'))/2);
    const centerY = Math.round(y + height / 2);
    const point = ratio => ({x:Math.round(x+radius+(width-radius*2)*ratio), y:centerY});
    const touch = await page.context().newCDPSession(page);
    const drag = (type,ratio) => touch.send('Input.dispatchTouchEvent',{type,touchPoints:ratio==null?[]:[point(ratio)]});
    await drag('touchStart',2/3);
    await drag('touchMove',.89);await frame();
    check(await page.evaluate(() => Math.abs(Number($('#effortTrack').style.getPropertyValue('--progress'))-.89)<.02 &&
      $('#effortLevel').textContent==='超高' && !lab.config.length),'拖动时滑块跟随实际触点，强度就近预览');
    await drag('touchCancel');await frame();
    check(await page.evaluate(() => !lab.config.length && $('#effortLevel').textContent==='高' &&
      $('#effortRange').valueAsNumber===2),'取消手势后回到引擎确认的档位，不提交');
    await page.touchscreen.tap(point(1/3).x,centerY);
    await page.waitForFunction(() => !ACP.configPending && modelValue('reasoning_effort') === 'medium');
    check(await page.evaluate(() => $('#effortLevel').textContent === '中'),
      '点击轨道切换档位后同步标题');
    await drag('touchStart',1/3);
    await drag('touchMove',1);await frame();
    check(await page.evaluate(() => $('#effortLevel').textContent === '超高' &&
      lab.config.length === 1 && modelValue('reasoning_effort') === 'medium'),
      '拖动原生档位滑块即时预览，松手前不发送更改');
    await touch.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    await touch.detach();
    await page.waitForFunction(() => !ACP.configPending && modelValue('reasoning_effort') === 'xhigh');
    check(await page.evaluate(() => lab.config.length === 2 &&
      $('#effortRange').getAttribute('aria-valuetext') === '超高'), '松手后仅提交一次并同步当前档位');
    await tap('#effortModel');
    check(await page.isVisible('#modelList') && !await effort.isVisible(),'点击档位标题进入模型列表，不再重叠显示滑块');
    await tap('#pickerBack');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#modelPicker',{state:'hidden'});

    // 2a-2. 完全权限（官方 Codex danger-full-access + never）
    await tap('#btnMode');
    await tap('#modeSheetBody [data-mode-val="full-access"]');
    await page.waitForSelector('#modeConfirmOk');
    check(await page.evaluate(() => !pluginLab.fullAccess && document.querySelector('#modeSheetBody').textContent.includes('逐次确认')),
      '完全权限切换先显示风险确认');
    await page.evaluate(()=>onSystemBack());
    check(await page.evaluate(()=>panel==='modeSheet' && !$('#modeConfirmOk') && !pluginLab.fullAccess &&
      document.activeElement?.dataset.modeVal==='full-access'),'系统返回先取消完全权限确认并还原焦点');
    await tap('#modeSheetBody [data-mode-val="full-access"]');
    await tap('#modeConfirmOk');
    await page.waitForFunction(() => window.pluginLab.fullAccess === true && !state.restricted);
    check(await page.evaluate(() => LocalEngine.permissionLabel() === '完全权限' && !document.querySelector('#btnMode').hidden
      && document.querySelector('#btnMode').dataset.risk === 'danger' && document.querySelector('#modePillLabel').textContent === '完全权限'),
      '开启完全权限后显示常驻警示胶囊（引擎未下发官方模式时）');
    await tap('#btnMode');
    await tap('#modeSheetBody [data-mode-val="write"]');
    await page.waitForFunction(() => window.pluginLab.fullAccess === false && !state.restricted && ACP.phase === 'ready');

    // 2b. Official ACP choices replace startup presets when available.
    check(await page.evaluate(() => !document.querySelector('#btnMode').hidden && LocalEngine.permissionLabel() === '工作区可写'),
      '引擎未下发官方模式时仍能从输入栏切换本机权限');
    await page.evaluate(() => {
      pluginLab.modes={currentModeId:'read-only',availableModes:[
        {id:'read-only',name:'Read Only'},{id:'workspace-write',name:'Workspace Write'},{id:'agent-full-access',name:'Full Access'}]};
      pluginLab.modeCalls=[];
      Codex.acpSetMode=(connection,id)=>{pluginLab.modeCalls.push(id);return 'sent';};
      lab.emit('acp_options',{modes:pluginLab.modes});
    });
    await page.fill('#inp','权限确认前不发送');
    await tap('#btnMode');await tap('[data-mode-val="agent-full-access"]');
    await tap('#modeConfirmOk');
    await page.evaluate(()=>{lab.emit('acp_options',{modes:pluginLab.modes});$('#btnSend').click();});
    check(await page.evaluate(()=>ACP.configPending?.viaModes && $('#btnSend').disabled && $('#btnMode').disabled &&
      $('#modePillLabel').textContent==='只读' && !lab.prompts.length && pluginLab.modeCalls.length===1),
      'session/set_mode 等待目标模式回执，旧模式推送不会解锁发送');
    await page.evaluate(()=>lab.emit('acp_config_error','未获授权'));
    check(await page.evaluate(()=>!ACP.configPending && !$('#btnSend').disabled &&
      $('#inp').value==='权限确认前不发送' && $('#modePillLabel').textContent==='只读'),'原生模式切换失败保留旧权限和草稿');
    await tap('#btnMode');await tap('[data-mode-val="workspace-write"]');
    await page.evaluate(()=>lab.emit('acp_options',{modes:{...pluginLab.modes,currentModeId:'workspace-write'}}));
    check(await page.evaluate(()=>!ACP.configPending && !$('#btnMode').disabled &&
      $('#modePillLabel').textContent==='可写' && !lab.prompts.length),'收到匹配回执后才显示新模式，草稿保持未发送');
    await page.fill('#inp','');
    await page.evaluate(() => window.__injectCodexModes());
    await frame();
    check(await page.evaluate(() => !document.querySelector('#btnMode').hidden &&
      document.querySelector('#modePillLabel').textContent === '审查询问'),
      '引擎下发官方 ACP mode 后自动渲染模式胶囊');
    await tap('#btnMode');
    await page.waitForSelector('#modeSheet:not([hidden])');
    await page.locator('#modeSheetBody [data-mode-val="full-access"]').tap();
    await page.waitForSelector('#modeDangerConfirm');
    check(await page.evaluate(() => modelValue('mode') === 'ask'),
      '选择官方高权限全自动模式必须先经过二次确认才发送切换');
    await tap('#modeConfirmOk');
    await page.waitForFunction(() => !ACP.configPending && modelValue('mode') === 'full-access');
    check(await page.evaluate(() => document.querySelector('#btnMode').dataset.risk === 'danger' &&
      document.querySelector('#modePillLabel').textContent === '全自动' &&
      LocalEngine.permissionLabel() === '全自动'),
      '确认开启官方高权限模式后常驻警示胶囊且与运行权限入口统一文案');
    await page.evaluate(() => LocalEngine.permissions());
    await page.waitForSelector('#modeSheet:not([hidden])');
    check(await page.evaluate(() => !document.querySelector('#modeSheet').hidden),
      '存在官方 ACP 模式时，点击「运行权限」直达官方实时模式面板，原地切换不清空对话');
    // A rejected request must leave the confirmed mode visible.
    await page.evaluate(() => window.__rejectNextConfig());
    await page.locator('#modeSheetBody [data-mode-val="read-only"]').tap();
    await page.waitForFunction(() => !ACP.configPending);
    check(await page.evaluate(() => document.querySelector('#modePillLabel').textContent === '全自动' && modelValue('mode') === 'full-access'),
      '官方审查模式切换失败时自动回滚乐观状态，不残留假标签');
    // Keep room for the model alongside the mic and mode controls.
    await page.setViewportSize({ width: 360, height: 800 });
    await page.evaluate(() => { Codex.startVoiceInput = () => 'started'; Workbench.refresh(); });
    await frame();
    check(await page.evaluate(() => {
      const m = document.querySelector('#btnModel');
      const mic = document.querySelector('#btnMic');
      const mode = document.querySelector('#btnMode');
      const lbl = document.querySelector('#modelLabel');
      return !mic.hidden && !mode.hidden && mode.nextElementSibling === m && m.nextElementSibling === mic && m.getBoundingClientRect().width >= 105 && lbl.scrollWidth <= lbl.clientWidth + 1;
    }), '360px 窄屏同时开启语音和模式时，模型名称完整展示不被挤压');
    await page.setViewportSize({ width: 390, height: 844 });
    await frame();

    // 2c. Thought and tool cards
    await page.fill('#inp', '测试流式思考与命令');
    await tap('#btnSend');
    await page.evaluate(() => {
      const { turnId, sessionId } = window.lab.info;
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '正在定位关键模块…' } } });
    });
    await page.waitForSelector('.moss-thought[data-live="true"]');
    check(await page.evaluate(() =>
      document.querySelector('#i-thought path') &&
      document.querySelector('.moss-thought-glyph use')?.getAttribute('href') === '#i-thought' &&
      toolIcon({ kind: 'think' }) === 'thought' && toolIcon({ kind: 'fetch' }) === 'globe' &&
      document.querySelector('[data-engine="antigravity"] .engine-logo use')?.getAttribute('href') === '#i-orbit'
    ), '思考、网页读取和反重力引擎使用独立图标');
    check(await page.evaluate(() => {
      const t = document.querySelector('.moss-thought');
      return t && t.dataset.open === 'false' && document.querySelector('.moss-thought-title')?.textContent === '思考中…'
        && document.querySelector('.moss-thought-ticker')?.textContent.includes('正在定位关键模块');
    }), '收到 agent_thought_chunk 显示单行思考过程与实时窗口');

    await page.evaluate(() => {
      const { turnId, sessionId } = window.lab.info;
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call', toolCallId: 'stream-1', title: 'npm test', kind: 'execute', status: 'in_progress', rawInput: { command: 'npm test' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'stream-1', status: 'in_progress', rawOutput: { stdout: 'line 1\n' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'stream-1', status: 'in_progress', rawOutput: { stdout: 'line 1\nline 2\n' } } });
    });
    await frame();
    check(await page.evaluate(() => {
      const row = document.querySelector('.activity .tool');
      const tb = document.querySelector('.activity .tool-b');
      return row && document.querySelector('.tool-verb')?.textContent === '运行'
        && document.querySelector('.tool-sum')?.textContent === 'npm test'
        && document.querySelector('.activity .tool-st')?.textContent === '运行中'
        && tb && tb.hidden;
    }), '运行中工具以单行过程行显示（动词 + 摘要 + 状态），默认收起详情');
    check(await page.evaluate(() => {
      const thought = document.querySelector('.moss-thought');
      const tool = document.querySelector('.activity');
      return thought.nextElementSibling === tool && getComputedStyle(thought).borderTopWidth === '1px' &&
        getComputedStyle(tool).borderTopLeftRadius === '0px' && getComputedStyle(tool).borderBottomLeftRadius !== '0px' &&
        Math.abs(thought.getBoundingClientRect().bottom - tool.getBoundingClientRect().top) < 1;
    }), '相邻的思考和工具共用卡片外框，中间没有间隙');
    check(await page.evaluate(() =>
      document.querySelector('.activity')?.dataset.live === 'true' &&
      document.querySelectorAll('.turn-status.live .turn-bars > i').length === 4
    ), '执行中突出当前工具，标题显示四条波形');
    await tap('.activity .tool-h');
    await frame();
    check(await page.evaluate(() => {
      const tb = document.querySelector('.activity .tool-b');
      const txt = tb?.textContent || '';
      return tb && !tb.hidden && txt.includes('line 1') && txt.includes('line 2') && txt.split('line 1').length === 2;
    }), '点开工具行后展示去重后的实时输出');
    check(await page.evaluate(async () => {
      const { turnId, sessionId } = lab.info;
      const out = document.querySelector('.activity .tool-out');
      const button = document.querySelector('.activity .tool-h');
      const append = async delta => {
        lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: {
          sessionUpdate: 'tool_call_update', toolCallId: 'stream-1', delta,
        }});
        await new Promise(r => requestAnimationFrame(r));
      };
      button.focus();
      await append('test output\n'.repeat(60));
      if (out.scrollTop <= 0 || out.scrollHeight - out.clientHeight - out.scrollTop > 2) return false;
      out.scrollTop = 60;
      await append('last line\n');
      return out.isConnected && out.scrollTop === 60 && document.activeElement === button;
    }), '日志在底部时跟随输出，上翻时保持位置和焦点');
    await tap('.activity .tool-h');
    await frame();

    await page.evaluate(() => {
      const { turnId, sessionId } = window.lab.info;
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'stream-1', status: 'completed', rawOutput: { stdout: 'line 1\nline 2\n', exitCode: 0 } } });
      window.lab.done('全部测试通过');
    });
    await frame();
    check(await page.evaluate(() => {
      const g = document.querySelector('.step-group');
      const thought = document.querySelector('.moss-thought');
      const sum = g?.querySelector('summary')?.textContent || '';
      return !!g && !g.open && sum.includes('1 次工具调用') && sum.includes('1 段思考')
        && thought?.dataset.live === 'false' && thought?.dataset.open === 'false'
        && thought?.querySelector('.moss-thought-preview')?.textContent.includes('正在定位关键模块');
    }), '一轮结束后思考与工具折入过程组，思考收起为一行预览');
    check(await page.evaluate(() =>
      document.querySelector('.step-group .activity')?.dataset.live === 'false' &&
      !document.querySelector('.turn-bars')
    ), '整轮收起时取消活动高亮并移除波形');
    await tap('.step-group summary');
    await page.waitForSelector('.step-group[open] .activity .tool-h');
    check(await page.evaluate(() => {
      const tb = document.querySelector('.activity .tool-b');
      const st = document.querySelector('.activity .tool-st');
      return tb && tb.hidden && st?.textContent === '完成' && tb.textContent.includes('exit 0');
    }), '展开过程组可见工具行，完成后保持收起并显示 exit 0');

    // 2c-2. Multi-thought interleaved turn: readable model name, auto-collapse on tool_call, commentary split, all thoughts folded in order
    await page.fill('#inp', '测试交错执行流');
    await tap('#btnSend');
    await page.evaluate(() => {
      const { turnId, sessionId } = window.lab.info;
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'First thought inspecting auth.' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call', toolCallId: 'ix-1', title: 'read src/auth.js', kind: 'read', status: 'completed', rawInput: { path: '/root/src/auth.js' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '阶段说明：已定位问题。' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Second thought running test.' } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'tool_call', toolCallId: 'ix-2', title: 'shell', kind: 'execute', status: 'completed', rawInput: { command: '/bin/bash -lc "npm test"' }, rawOutput: { stdout: 'ok', exitCode: 0 } } });
      window.lab.emit('acp_update', { sessionId, mobileTurn: turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '最终回复：已修复完成。' } } });
      window.lab.info.busy = false;
      window.lab.emit('acp_done', { mobileTurn: turnId, stopReason: 'end_turn' });
    });
    await frame();
    check(await page.evaluate(() => {
      const heads = [...document.querySelectorAll('.agent-turn-head')];
      const headTxt = heads.at(-1)?.textContent || '';
      const groups = [...document.querySelectorAll('.step-group')];
      const g = groups.at(-1);
      const sum = g?.querySelector('summary')?.textContent || '';
      const items = g ? [...g.children].filter(el => el.tagName !== 'SUMMARY') : [];
      const orderOk = items.length === 5
        && items[0].classList.contains('moss-thought')
        && items[1].classList.contains('activity')
        && items[2].classList.contains('commentary')
        && items[3].classList.contains('moss-thought')
        && items[4].classList.contains('activity');
      const outsideThoughts = [...document.querySelectorAll('.moss-thought')].filter(n => !n.closest('.step-group')).length;
      const cmdText = g?.querySelector('.tool-cmd')?.textContent || '';
      return headTxt.includes('GPT-6.3-Astra') && !headTxt.includes('index-5')
        && sum.includes('2 次工具调用') && sum.includes('2 段思考')
        && orderOk && outsideThoughts === 0
        && !cmdText.includes('bash -lc');
    }), '多段思考交错回合全部按序折入过程组、显示模型可读名称且剥离展开命令 bash -lc 壳层');

    await page.evaluate(() => Workbench.go('appearance'));
    await page.selectOption('#pref-fold', 'no');
    check(await page.evaluate(() => !document.querySelector('.step-group') &&
      document.querySelectorAll('.moss-thought').length === 3), '始终展开保留已有思考和工具');
    await page.selectOption('#pref-fold', 'yes');
    await tap('#workClose');
    check(await page.evaluate(() => document.querySelectorAll('.step-group:not([open])').length === 2 &&
      document.querySelectorAll('.step-group .moss-thought').length === 3), '重新折叠不会丢失思考或合并不同回合');

    await page.fill('#inp', '检查日志滚动和视口定位');
    await tap('#btnSend');
    await page.evaluate(() => {
      const { sessionId, turnId } = lab.info;
      const emit = update => lab.emit('acp_update', { sessionId, mobileTurn: turnId, update });
      emit({ sessionUpdate:'tool_call', toolCallId:'read', kind:'read', title:'read',
        status:'in_progress', rawInput:{ path:'/root/src/cart.ts' } });
      emit({ sessionUpdate:'tool_call_update', toolCallId:'read', status:'completed', title:'read',
        rawOutput:{ stdout:'cart contents' } });
      emit({ sessionUpdate:'agent_message_chunk', content:{ type:'text', text:'说明段落。\n\n'.repeat(50) } });
    });
    await frame();
    check(await page.locator('#feed > .activity .tool-sum').textContent() === 'src/cart.ts',
      '延迟完成事件省略参数时保留实际文件路径');
    await page.evaluate(() => {
      document.querySelector('#feed > .activity .tool-h').click();
      const feed = document.querySelector('#feed');
      feed.scrollTop = document.querySelector('#feed > .assistant:last-child').offsetTop + 140;
    });
    await frame();
    const delta = await page.evaluate(async () => {
      const answer = document.querySelector('#feed > .assistant:last-child');
      const before = answer.getBoundingClientRect().top;
      if (stickBottom || before >= document.querySelector('#feed').getBoundingClientRect().top) return Infinity;
      lab.done('已完成');
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return Math.abs(answer.getBoundingClientRect().top - before);
    });
    check(delta < 2 && !await page.locator('.tool-h').last().isVisible(),
      '正在阅读长回复时也收起此前打开的工具，保持阅读位置', delta);

    // 2d. Official session/request_permission options rendered as buttons
    await page.evaluate(() => {
      state.busy = true;
      window.lab.emit('acp_permission', {
        requestId: 'perm-opt', title: '运行命令', command: 'ls -la', timeoutSeconds: 60,
        options: [
          { optionId: 'allow-once', name: '允许一次', kind: 'allow_once' },
          { optionId: 'allow-always', name: '本会话始终允许', kind: 'allow_always' },
          { optionId: 'reject-once', name: '拒绝', kind: 'reject_once' },
        ],
      });
    });
    await page.waitForSelector('#permission[open]');
    await page.waitForFunction(() => {
      const b = document.querySelector('#approvalOptionChoices button[data-approval-option="allow-always"]');
      return b && !b.disabled;
    });
    check(await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#approvalOptionChoices button')];
      const byId = id => btns.find(b => b.dataset.approvalOption === id);
      return btns.length === 3 && document.querySelector('#approvalChoices').hidden
        && byId('allow-once')?.classList.contains('action')
        && byId('allow-always')?.classList.contains('action-soft')
        && byId('reject-once')?.classList.contains('deny-opt');
    }), '权限弹窗按官方 options 渲染三级视觉层级按钮（允许一次/始终允许/拒绝）');
    await page.locator('#approvalOptionChoices button[data-approval-option="allow-always"]').tap();
    await page.waitForFunction(() => !document.querySelector('#permission').open);
    check(await page.evaluate(() => JSON.stringify(window.pluginLab.permissionCalls) === JSON.stringify([['perm-opt', 'allow-always']])),
      '点击官方选项后调用 acpPermissionOption 回传 optionId');
    await page.evaluate(() => { state.busy = false; });

    // 3. Switch to Antigravity & verify Effort Slider Plugin collapses Low..Persistent variants + scored quota badges
    await tap('#btnEngine');
    await tap('#engineChoices [data-engine=antigravity]');
    await page.waitForFunction(() => state.engine === 'antigravity' && ACP.phase === 'ready');
    await page.evaluate(() => window.__injectAntigravityVariants());
    await frame();
    // Query Antigravity quota so model picker shows inline % badges without cross-talk
    await tapSessionTool(page,'#btnQuotaPill');
    await page.waitForFunction(() => document.querySelector('#quotaPillText').textContent.includes('31%'));
    await tap('#quotaSheetClose');

    await tap('#btnModel');
    await page.waitForSelector('#modelPicker:not([hidden])');
    check(await page.evaluate(() =>
      document.querySelector('#modelPicker').classList.contains('quick-effort') &&
      document.querySelector('#effortName').textContent === 'Gemini Neon' &&
      document.querySelector('#effortLevel').textContent === '高' &&
      !document.querySelector('#effortInfinity').hidden &&
      !document.querySelector('#reasonList .prism-slider-wrap')
    ), 'Antigravity 与 Codex 共用紧凑松绿思考强度浮层（支持 Ultra 与持久模式）');

    // Slide to Ultra via unified range input
    await page.evaluate(() => {
      const range = document.querySelector('#effortRange');
      range.value = range.max;
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => !ACP.configPending && modelValue('model') === 'gemini-neon-ultra');
    check(await page.evaluate(() =>
      document.querySelector('#effortLevel').textContent === 'Ultra' &&
      document.querySelector('#reasonBar').dataset.level === 'ultra'
    ), 'Antigravity 统一滑条可切换到 Ultra 变体并点亮绿色流光');

    // Tap infinity button for Persistent mode without rebuilding track DOM
    const keptNode = await page.evaluate(async () => {
      const before = document.querySelector('#effortTrack');
      document.querySelector('#effortInfinity').click();
      await new Promise(r => setTimeout(r, 60));
      const after = document.querySelector('#effortTrack');
      return before && before === after && modelValue('model') === 'gemini-neon-persistent' &&
        document.querySelector('#reasonBar').dataset.level === 'persistent' &&
        document.querySelector('#effortLevel').textContent === '持续模式';
    });
    check(keptNode, 'Antigravity 统一浮层点击 ∞ 切换持续模式并就地更新 DOM');
    check(await page.evaluate(() =>
      document.querySelector('#modelLabel').textContent === 'Gemini Neon' &&
      document.querySelector('#modelValue').textContent === 'Gemini Neon' &&
      !document.querySelector('#reasonSelect').hidden &&
      document.querySelector('#reasoningValue').textContent === '持续模式'
    ), 'Antigravity 聚合变体时输入栏与设置页显示精简基础模型名并暴露思考强度行');
    check(await page.evaluate(() => {
      const mk = u => { const t = newTool(); mergeAcpTool(t, u); return [t.verb, t.summary, !!t.web]; };
      const r1 = mk({ title: 'run_command', rawInput: { CommandLine: 'npm test' } });
      const r2 = mk({ title: 'read_file', rawInput: { Path: '/root/src/index.ts' } });
      const r3 = mk({ title: 'grep_search', rawInput: { Query: 'effortSpec', SearchPath: '/root/src' } });
      const r4 = mk({ title: 'search_web', rawInput: { query: 'Android VirtualDisplay resize' } });
      return r1[0] === '运行' && r1[1] === 'npm test' &&
        r2[0] === '读取' && r2[1] === 'src/index.ts' &&
        r3[0] === '搜索' && r3[1] === 'effortSpec · src' &&
        r4[0] === '搜索网页' && r4[1] === 'Android VirtualDisplay resize' && r4[2] === true;
    }), 'Antigravity 原生工具名称与参数自动归一为中文动词、精简路径与网页搜索卡');

    // Enter grouped model list from floating effort popover
    await tap('#effortModel');
    await page.waitForSelector('#modelList .model-option');
    check(await page.evaluate(() => {
      const opts = [...document.querySelectorAll('#modelList .model-option')];
      const neon = opts.find(o => o.textContent.includes('Gemini Neon'));
      const custom = opts.find(o => o.textContent.includes('Gemini Custom'));
      const orch = opts.find(o => o.textContent.includes('Orchestrator'));
      return opts.length === 3 &&
        !!neon && neon.textContent.includes('6 档可调') && neon.textContent.includes('76%') &&
        !!custom && !custom.querySelector('.model-quota') &&
        !!orch && orch.textContent.includes('42%') &&
        !document.querySelector('#reasonList .prism-slider-wrap');
    }), 'Antigravity 列表聚合 6 档变体、保留额度角标且不再渲染旧 prism-slider');

    // Test Antigravity official ACP modes Chinese localization
    await tap('#modelClose');
    await page.evaluate(() => {
      pluginLab.antiModes = {
        currentModeId: 'auto_edit',
        availableModes: [
          { id: 'default', name: 'Default', description: 'Ask before edits and shell commands.' },
          { id: 'auto_edit', name: 'Auto-Edit', description: 'Approve edits automatically.' },
          { id: 'plan', name: 'Plan', description: 'Plan before making changes.' },
          { id: 'yolo', name: 'YOLO', description: 'Approve all tool calls automatically.' },
        ],
      };
      lab.emit('acp_options', { modes: pluginLab.antiModes });
    });
    await frame();
    check(await page.evaluate(() => document.querySelector('#modePillLabel').textContent === '自动编辑'),
      'Antigravity 官方模式胶囊自动中文化为「自动编辑」');
    await tap('#btnMode');
    await page.waitForSelector('#modeSheet:not([hidden])');
    check(await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#modeSheetBody .mode-card')];
      const names = cards.map(c => c.querySelector('b')?.textContent);
      const descs = cards.map(c => c.querySelector('small')?.textContent || '');
      return JSON.stringify(names) === JSON.stringify(['默认询问', '自动编辑', '规划模式', '完全权限']) &&
        descs.every(d => /[\u4e00-\u9fff]/.test(d));
    }), 'Antigravity 官方模式弹窗标题与说明全面中文化且保留原始模式顺序与 ID');
    await tap('#modeSheetClose');

    // Switch to Orchestrator -> no variants, clean model list without effort bar
    await tap('#btnModel');
    await tap('#effortModel');
    await page.locator('#modelList .model-option[data-value="orchestrator-neon"]').tap();
    await page.waitForFunction(() => !ACP.configPending && modelValue('model') === 'orchestrator-neon');
    check(await page.evaluate(() => !document.querySelector('#modelPicker').classList.contains('quick-effort') &&
      document.querySelector('#reasonBar').hidden),
      '不可调档模型（Orchestrator）自动收起思考强度栏并保持列表简洁');
    await tap('#modelClose');

    // 4. Open Plugin Center: toggle Obsidian Prism theme ON, toggle Effort Slider OFF
    await tapSessionTool(page,'#btnState');
    await tap('#btnPlugins');
    await page.waitForSelector('#pluginCatalog');
    await page.locator('[data-toggle-plugin="prismTheme"]').tap();
    check(await page.evaluate(() => document.documentElement.dataset.tone === 'prism' && Plugins.isEnabled('prismTheme')),
      '插件中心一键开启「黑曜棱镜」光学主题');
    await page.locator('[data-toggle-plugin="effortSlider"]').tap();
    await tap('#workClose');

    await tap('#btnModel');
    await page.waitForSelector('#modelPicker:not([hidden])');
    check(await page.evaluate(() =>
      document.querySelectorAll('#modelList .model-option').length === 8 &&
      !document.querySelector('#reasonList .prism-slider-wrap')),
      '关闭思考滑条插件后立即还原 Antigravity 原生 8 项列表');
    await tap('#modelClose');

    // 5. Session Overview & In-App Update Checker (manual trigger only)
    await page.evaluate(() => {
      state.messages.push(
        { role: 'user', text: '请修改 src/www/plugins.js 和 tools/test-plugins.js' },
        { role: 'assistant', text: '已更新 src/www/plugins.js：\n```js\nconst ok = true;\n```' }
      );
      Plugins.refreshAll();
    });
    await tapSessionTool(page,'#btnState');
    await tap('#btnOverview');
    await page.waitForSelector('#overviewSheet:not([hidden])');
    check(await page.evaluate(() => {
      const txt = document.querySelector('#overviewSheetBody').textContent;
      return txt.includes('src/www/plugins.js') && txt.includes('tools/test-plugins.js') && txt.includes('const ok = true;');
    }), '对话总览面板正确汇总涉及文件路径与代码块清单');
    await tap('#overviewSheetClose');

    await tapSessionTool(page,'#btnState');
    await tap('#btnUpdateCheck');
    await page.waitForSelector('#updateSheet:not([hidden])');
    check(await page.evaluate(() =>
      Plugins.compareSemver('v0.10.0','0.10.0-beta.1') > 0 &&
      Plugins.compareSemver('v0.10.0-beta.10','0.10.0-beta.2') > 0 &&
      Plugins.compareSemver('v0.9.9','0.10.0-beta.1') < 0
    ), '正式版可以升级同系列预览版，预览编号按数字排序');
    check(await page.evaluate(() => pluginLab.updateCalls.length === 0), '打开检查更新面板前绝不自动发起外网请求');
    await tap('#updateCheckNow');
    await page.waitForFunction(() => document.querySelector('#updateSheetBody').textContent.includes('v9.9.9'));
    check(await page.evaluate(() => {
      const txt = document.querySelector('#updateSheetBody').textContent;
      return txt.includes('MossTerm-9.9.9-preview-lite.apk') && txt.includes('0123456789abcdef') && txt.includes('有新版本可升级');
    }), '手动检查更新展示 Lite 升级包推荐与 SHA-256 校验值');
    await tap('#updateSheetClose');

    // 6. Opt-in Tier-2 Plugins: Sandbox HTML/SVG Preview & Schedules Automation
    await page.evaluate(() => {
      const feed = document.querySelector('.feed');
      const box = document.createElement('div');
      box.className = 'code';
      box.id = 'testSvgCodeBlock';
      box.innerHTML = '<div class="bar"><span>svg</span></div><pre><code>&lt;svg width="80" height="80" xmlns="http://www.w3.org/2000/svg"&gt;&lt;circle cx="40" cy="40" r="30" fill="#22c55e"/&gt;&lt;/svg&gt;</code></pre>';
      feed.appendChild(box);
    });
    check(await page.evaluate(() => !document.querySelector('#testSvgCodeBlock .sandbox-open-btn')),
      '沙盒预览插件默认关闭时对代码块零侵入');

    await tapSessionTool(page,'#btnState');
    await tap('#btnPlugins');
    await page.waitForSelector('#pluginCatalog');
    await page.locator('[data-toggle-plugin="sandboxPreview"]').tap();
    await page.locator('[data-toggle-plugin="schedules"]').tap();
    await tap('#workClose');
    await frame();

    check(await page.evaluate(() => !!document.querySelector('#testSvgCodeBlock .sandbox-open-btn')),
      '开启沙盒预览插件后为 SVG 代码块挂载一键预览按钮');
    await tap('#testSvgCodeBlock .sandbox-open-btn');
    await page.waitForSelector('#sandboxSheet:not([hidden])');
    check(await page.evaluate(() => {
      const f = document.querySelector('#sandboxFrame');
      const doc = f?.getAttribute('srcdoc') || '';
      return f && f.getAttribute('sandbox') === 'allow-scripts' &&
        doc.includes("default-src 'none'") && doc.includes('<circle');
    }), '沙盒预览使用严格隔离 iframe 与零外网 CSP 渲染 SVG');
    await tap('#sandboxSheetClose');

    await tapSessionTool(page,'#btnState');
    await tap('#btnSchedules');
    await page.waitForSelector('#schedulesSheet:not([hidden])');
    await page.fill('#schedTitleInp', '每日巡检');
    await page.fill('#schedPromptInp', '检查 git status');
    await tap('#schedAddBtn');
    check(await page.evaluate(() => document.querySelector('#schedulesSheetBody').textContent.includes('每日巡检')),
      '定时自动化插件支持新建周期任务并持久化展示');
    await page.locator('[data-sched-run]').first().tap();
    await frame();
    check(await page.evaluate(() => document.querySelector('#schedulesSheet').hidden),
      '点击立即运行后收起面板并触发定时任务指令');

    // Disable both opt-in plugins and verify zero leftover DOM
    await tapSessionTool(page,'#btnState');
    await tap('#btnPlugins');
    await page.locator('[data-toggle-plugin="sandboxPreview"]').tap();
    await page.locator('[data-toggle-plugin="schedules"]').tap();
    await tap('#workClose');
    check(await page.evaluate(() =>
      !document.querySelector('#testSvgCodeBlock .sandbox-open-btn') &&
      document.querySelector('#btnSchedules').hidden),
      '关闭沙盒预览与定时任务插件后立即清理按钮与入口');

    // 6b. Opt-in Tier-2 Plugin: Thought Process Translation
    await page.evaluate(() => { if (state.acpMsg) lab.done('检查完成'); });
    await page.fill('#inp', '测试思考翻译');
    await tap('#btnSend');
    await page.evaluate(() => {
      const { sessionId, turnId } = lab.info;
      const update = { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Inspecting repository architecture and planning the minimal safe patch.' } };
      lab.emit('acp_update', { sessionId, mobileTurn: turnId, update });
      lab.done('检查完成');
      lab.emit('acp_update', { sessionId, mobileTurn: turnId, update });
    });
    check(await page.evaluate(() => document.querySelector('.step-group:not([open]) .moss-thought') &&
      !document.querySelector('#feed > .moss-thought')), '仅有思考也会收起，迟到的事件不会露出新步骤');
    check(await page.evaluate(() => !document.querySelector('.moss-tr-bar')),
      '思考过程翻译插件默认关闭时对思考卡片零侵入');
    await tapSessionTool(page,'#btnState');
    await tap('#btnPlugins');
    await page.locator('[data-toggle-plugin="thoughtTranslate"]').tap();
    await tap('#workClose');
    await page.evaluate(() => {
      let calls = 0;
      window.__mossThoughtTranslate = async src => {
        calls++;
        window.__trCalls = calls;
        return '正在检查仓库架构并规划最小安全补丁。';
      };
      const cards = Array.from(document.querySelectorAll('.moss-thought'));
      const last = cards[cards.length - 1];
      last.closest('.step-group')?.setAttribute('open', '');
      last.querySelector('.moss-thought-head')?.click();
    });
    await page.waitForSelector('.moss-tr-bar .moss-tr-act');
    await tap('.moss-tr-bar .moss-tr-act');
    await page.waitForFunction(() => (document.querySelector('.moss-thought-tr')?.textContent || '').includes('最小安全补丁'));
    check(await page.evaluate(() =>
      document.querySelector('.moss-thought-tr')?.textContent.includes('最小安全补丁') &&
      document.querySelector('.moss-thought-full')?.hidden === true &&
      window.__trCalls === 1),
      '开启思考翻译后可手动译为中文并切换到译文视图');
    await page.locator('.moss-tr-modes button[data-tr-mode="both"]').tap();
    check(await page.evaluate(() =>
      document.querySelector('.moss-thought-full')?.hidden === false &&
      document.querySelector('.moss-thought-tr')?.hidden === false),
      '思考翻译支持双语对照视图切换');

    // Verify native Codex.translateThought bridge path (when __mossThoughtTranslate is absent)
    await page.fill('#inp', '测试原生翻译');
    await tap('#btnSend');
    await page.evaluate(() => {
      delete window.__mossThoughtTranslate;
      window.__nativeTrCalls = [];
      Codex.translateThought = (reqId, chId, text) => {
        window.__nativeTrCalls.push([reqId, chId, text]);
        setTimeout(() => onNative('translate', 'result', JSON.stringify({
          requestId: reqId, ok: true, text: '原生渠道译文：正在核验安全补丁。',
        })), 15);
        return 'started';
      };
      const { sessionId, turnId } = lab.info;
      lab.emit('acp_update', { sessionId, mobileTurn: turnId,
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Verifying native translation bridge callback.' } },
      });
      lab.done('原生翻译检查完成');
      const cards = Array.from(document.querySelectorAll('.moss-thought'));
      const last = cards[cards.length - 1];
      last.closest('.step-group')?.setAttribute('open', '');
      last.querySelector('.moss-thought-head')?.click();
    });
    await page.waitForFunction(() => {
      const cards = Array.from(document.querySelectorAll('.moss-thought'));
      return !!cards[cards.length - 1]?.querySelector('.moss-tr-bar .moss-tr-act');
    });
    await page.locator('.moss-thought').last().locator('.moss-tr-bar .moss-tr-act').tap();
    await page.waitForFunction(() => {
      const cards = Array.from(document.querySelectorAll('.moss-thought'));
      return (cards[cards.length - 1]?.querySelector('.moss-thought-tr')?.textContent || '').includes('原生渠道译文');
    });
    check(await page.evaluate(() => window.__nativeTrCalls.length === 1),
      '思考翻译支持走原生 Codex.translateThought 桥接并接收 translate/result 回传');

    await tapSessionTool(page,'#btnState');
    await tap('#btnPlugins');
    await page.locator('[data-toggle-plugin="thoughtTranslate"]').tap();
    await tap('#workClose');
    check(await page.evaluate(() => !document.querySelector('.moss-tr-bar') && !document.querySelector('.moss-thought-tr')),
      '关闭思考过程翻译插件后立即清理翻译条与译文节点');

    // 7. Narrow viewport 320x568 with Prism theme + Quota Vial + Effort Pill
    await page.setViewportSize({ width: 320, height: 568 });
    await frame();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      '320×568 窄屏下黑曜棱镜 + 额度胶囊 + 推理胶囊无横向溢出');

    // 8. Redesigned Virtual Screen Console: orientation + wireless ADB + app chips
    await page.setViewportSize({ width: 390, height: 844 });
    await tapSessionTool(page,'#btnState');
    await tap('#btnVscreen');
    await page.waitForSelector('#vscreenPanel:not([hidden])');
    await tap('#vsOrient');
    check(await page.evaluate(() => document.querySelector('#vsDevice').dataset.orient === 'landscape'),
      '虚拟屏支持竖屏与横屏机身切换');
    await tap('.vs-adb-toggle');
    await page.fill('#vsAdbHost', '127.0.0.1:41234');
    await page.fill('#vsAdbCode', '123456');
    await tap('#vsAdbPair');
    await tap('#vsAdbConnect');
    check(await page.evaluate(() =>
      pluginLab.adbCalls.some(c => c[0] === 'pair' && c[1] === '127.0.0.1:41234' && c[2] === '123456') &&
      pluginLab.adbCalls.some(c => c[0] === 'connect' && c[1] === '127.0.0.1:41234')),
      '虚拟屏通道面板支持无线 ADB 配对与直连');
    await page.locator('#vsTabs button[data-tab="apps"]').tap();
    check(await page.evaluate(() => document.querySelectorAll('#vsAppChips .vs-app-chip').length === 2),
      '虚拟屏「应用与输入」标签渲染快捷投屏应用芯片');
    await tap('#vsClose');

    check(!errors.length, '插件、官方模式、流式思考与命令、总览、检查更新、沙盒预览、定时任务与虚拟屏测试无异常', errors);
    console.log('ALL PASS', passed);
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
