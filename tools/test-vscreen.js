#!/usr/bin/env node
/** Offline Playwright test for MossTerm Virtual Screen Control Panel (Phase 3 + v0.9.3 polish). */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const home = pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '../src/www'), 'index.html')).href;
const engines = fs.readFileSync(path.join(__dirname, 'test-engines.js'), 'utf8');
const baseFixture = '(' + engines.slice(engines.indexOf('function install()'), engines.indexOf('async function main()')) + ')();';

const vsFixture = `
(() => {
  const v = window.vsLab = {
    enabled: false, state: 'IDLE', displayId: -1, width: 720, height: 1280, dpi: 320, orientation: 'portrait', trusted: false,
    modeNote: '未启动', privilege: { preferred: 'auto', active: 'shizuku', root: false, shizuku: true, adb: false, summary: 'Shizuku 可用' },
    actionsUsed: 0, maxActions: 200, allowlist: ['com.codexmobile.terminalapp'], auditLog: [],
    calls: [],
  };
  const snap = () => JSON.stringify({
    enabled: v.enabled, state: v.state, displayId: v.displayId, width: v.width, height: v.height, dpi: v.dpi,
    orientation: v.orientation, trusted: v.trusted, modeNote: v.modeNote, privilege: v.privilege, actionsUsed: v.actionsUsed,
    maxActions: v.maxActions, allowlist: v.allowlist, auditLog: v.auditLog,
  });
  Codex.vscreenState = () => snap();
  Codex.vscreenProbe = () => { v.calls.push('probe'); return JSON.stringify(v.privilege); };
  Codex.vscreenSetEnabled = e => { v.enabled = !!e; v.calls.push(['enable', v.enabled]); if (!v.enabled) { v.state = 'IDLE'; v.displayId = -1; } return snap(); };
  Codex.vscreenSetPrivilege = m => { v.privilege.preferred = m; v.calls.push(['priv', m]); return JSON.stringify(v.privilege); };
  Codex.vscreenSetAllowlist = csv => { v.allowlist = csv.split(/[,\\s]+/).filter(Boolean); return JSON.stringify({ ok: true, allowlist: v.allowlist }); };
  Codex.vscreenStart = (w, h, dpi, trusted) => {
    if (!v.enabled) return JSON.stringify({ ok: false, error: '未启用' });
    v.state = 'RUNNING'; v.displayId = 3; v.width = w; v.height = h; v.orientation = w > h ? 'landscape' : 'portrait';
    v.trusted = false; v.modeNote = '非特权虚拟屏，可自测本应用界面';
    v.auditLog.unshift('start display=3'); v.calls.push(['start', w, h, dpi, trusted]);
    return JSON.stringify({ ok: true, displayId: 3 });
  };
  Codex.vscreenRotate = (w, h) => {
    if (v.state !== 'RUNNING') return JSON.stringify({ ok: false, error: '未运行' });
    v.width = w; v.height = h; v.orientation = w > h ? 'landscape' : 'portrait';
    v.auditLog.unshift('rotate ' + w + 'x' + h); v.calls.push(['rotate', w, h]);
    return snap();
  };
  Codex.vscreenStop = () => { v.state = 'STOPPED'; v.displayId = -1; v.calls.push('stop'); return snap(); };
  Codex.vscreenEmergencyStop = () => { v.state = 'IDLE'; v.displayId = -1; v.auditLog.unshift('EMERGENCY STOP'); v.calls.push('estop'); return snap(); };
  Codex.vscreenLaunch = pkg => {
    v.calls.push(['launch', pkg]);
    if (pkg.includes('settings')) return JSON.stringify({ ok: false, error: '安全红线：禁止启动系统设置' });
    v.auditLog.unshift('launch ' + pkg);
    return JSON.stringify({ ok: true });
  };
  Codex.vscreenAction = (type, x, y, x2, y2, text) => {
    v.calls.push(['action', type, x, y, text]);
    v.actionsUsed++;
    v.auditLog.unshift(type + ' ' + x + ',' + y);
    return JSON.stringify({ ok: true });
  };
  Codex.vscreenCapture = () => {
    v.calls.push('capture');
    setTimeout(() => onNative('vscreen', 'frame', JSON.stringify({ ok: true, base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' })), 15);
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
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, locale: 'zh-CN', reducedMotion: 'reduce', colorScheme: 'light',
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith('file:')) errors.push(r.url()); });
  await page.addInitScript({ content: baseFixture + vsFixture + require("./test-hive").hiveFixture });

  try {
    await page.goto(home);
    await page.waitForFunction(() => window.__cmReady && ACP.phase === 'ready');
    const tap = s => page.locator(s).first().tap();
    const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    // 1. Open Virtual Screen Panel from Settings; verify disabled by default + quick-enable CTA + auto-collapsed ADB when Shizuku active
    await tap('#btnState');
    await tap('#btnVscreen');
    await page.waitForSelector('#vscreenPanel:not([hidden])');
    check(await page.evaluate(() => document.querySelector('#vsStart').disabled &&
      document.querySelector('#vsEnable').getAttribute('aria-pressed') === 'false' &&
      !!document.querySelector('[data-vs-quick-enable]') &&
      document.querySelector('#vscreenPanel .vs-adb-box').dataset.collapsed === 'true'),
      '虚拟屏默认未授权禁用、展示一键授权引导，且 Shizuku 就绪时自动折叠无线 ADB 表单');

    // 2. Probe 3-tier privilege & switch tier
    await tap('#vsProbe');
    await tap('#vsTiers [data-tier=shizuku]');
    check(await page.evaluate(() => document.querySelector('#vsProbeGrid').textContent.includes('Shizuku 可用') &&
      vsLab.privilege.preferred === 'shizuku'),
      '支持三档权限探测与手动切换通道');

    // 3. Authorize via empty-stage CTA & start VirtualDisplay, verify frame capture renders image
    await tap('[data-vs-quick-enable]');
    await tap('#vsStart');
    await page.waitForSelector('#vsStage img');
    check(await page.evaluate(() => document.querySelector('#vsStatus').dataset.state === 'RUNNING' &&
      document.querySelector('#vsStatus').textContent.includes('#3')),
      '授权后可启动虚拟屏并渲染捕获画面');

    check(await page.evaluate(()=>{
      const img=$('#vsStage img'),src=img.src;
      onNative('vscreen','frame',JSON.stringify({displayId:5,ok:false,error:'stale'}));
      onNative('vscreen','frame',JSON.stringify({displayId:5,ok:true,base64:'stale'}));
      return img.isConnected && img.src===src;
    }), '旧副屏画面与错误均不能覆盖当前帧');
    check(await page.evaluate(()=>{
      const stage=$('#vsStage'),r=stage.getBoundingClientRect();
      const point={bubbles:true,isPrimary:true,button:0,pointerId:17,clientX:r.left-2,clientY:r.top+6};
      for (const type of ['pointerdown','pointerup']) stage.dispatchEvent(new PointerEvent(type,point));
      return vsLab.actionsUsed===0;
    }), '画面以外的触摸不会投射到边缘像素');

    // 4. Touch-through tap on virtual screen stage & Back key
    const box = await page.locator('#vsStage').boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    check(await page.evaluate(() => {
      const before = document.querySelector('#vsStage img'), src = before.src;
      const base64 = document.createElement('canvas').toDataURL('image/png').split(',')[1];
      onNative('vscreen','frame',JSON.stringify({ok:true,base64}));
      return before.isConnected && before === document.querySelector('#vsStage img') && before.src !== src;
    }), '按住画面刷新时保留原图像节点和正在进行的手势');
    await page.mouse.up();
    check(await page.evaluate(() => {
      const stage = document.querySelector('#vsStage');
      const base64 = stage.querySelector('img').src.split(',')[1];
      const rect=stage.getBoundingClientRect();
      const event = { bubbles:true, pointerId:23, isPrimary:true, button:0,
        clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2 };
      stage.dispatchEvent(new PointerEvent('pointerdown', event));
      onNative('vscreen','frame',JSON.stringify({ok:false,secureBlocked:true}));
      onNative('vscreen','frame',JSON.stringify({ok:true,base64}));
      stage.dispatchEvent(new PointerEvent('pointerup', event));
      stage.dispatchEvent(new MouseEvent('click', {bubbles:true,detail:1}));
      return vsLab.actionsUsed === 1;
    }), '画面失效后，延迟抬手和兼容点击均不操作新画面');
    await tap('#vsBack');
    check(await page.evaluate(() => vsLab.actionsUsed === 2 &&
      vsLab.calls.some(c => Array.isArray(c) && c[0] === 'action' && c[1] === 'tap') &&
      vsLab.calls.some(c => Array.isArray(c) && c[0] === 'action' && c[1] === 'keyevent')),
      '点击预览画面可穿透虚拟屏坐标，返回键动作正常记录审计日志');

    // The preview is staged until Send. A model response cannot authorize input.
    await page.evaluate(() => {
      Codex.hiveScreenPrompt = (conn, local, turn, text, jpeg) => {
        vsLab.attached = jpeg.startsWith('/9j/');
        setTimeout(() => {
          const update = { sessionUpdate:'agent_message_chunk', content:{ type:'text', text:'MOSS TAP 500 250' } };
          onNative('acp', 'acp_update', JSON.stringify({update}), conn, turn);
          onNative('acp', 'acp_done', JSON.stringify({stopReason:'end_turn'}), conn, turn);
        }, 30);
        return '1';
      };
      const base64 = document.createElement('canvas').toDataURL('image/jpeg').split(',')[1];
      const frame = JSON.stringify({ok:true, base64, mime:'image/jpeg'});
      Codex.vscreenCapture = () => { onNative('vscreen','frame',frame); return '{}'; };
      Codex.vscreenCapture();
      document.querySelector('#vsToHive').click();
    });
    await page.waitForSelector('#hiveFrame');
    check(await page.evaluate(() => !vsLab.attached), '副屏截图等待蜂巢发送');
    await page.fill('#hiveInp','找到入口');
    await tap('#hiveSend');
    await page.waitForFunction(() => !document.querySelector('#vsSuggested').hidden);
    check(await page.evaluate(() => vsLab.attached && vsLab.actionsUsed===2), '收到建议后不自动执行');
    await tap('#hiveVscreen');
    page.once('dialog', d => d.accept());
    await tap('#vsSuggested');
    check(await page.evaluate(() => vsLab.calls.some(c => c[0]==='action' && c[1]==='tap' &&
      c[2]===360 && c[3]===320) && vsLab.actionsUsed===3), '确认后换算副屏坐标并只执行一次');
    check(await page.evaluate(()=>{
      const stage=$('#vsStage'),r=stage.getBoundingClientRect();
      const before = vsLab.actionsUsed;
      stage.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,isPrimary:true,button:0,pointerId:19,
        clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
      stage.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,isPrimary:true,button:0,pointerId:19,
        clientX:r.right+24,clientY:r.top+r.height/2}));
      const last = vsLab.calls.at(-1);
      return vsLab.actionsUsed === before + 1 && Array.isArray(last) && last[0]==='action' && last[1]==='swipe';
    }), '从画面内发起并滑出黑边时自动吸附边缘完成滑动');

    // Live in-place rotation while RUNNING without stopping
    await tap('#vsOrient');
    check(await page.evaluate(() =>
      vsLab.state === 'RUNNING' && vsLab.width === 1280 && vsLab.height === 720 &&
      document.querySelector('#vsDevice').dataset.orient === 'landscape' &&
      vsLab.calls.some(c => Array.isArray(c) && c[0] === 'rotate' && c[1] === 1280 && c[2] === 720)
    ), '运行中支持一键原地切换横竖屏并立即丢弃旧方向帧');
    await tap('#vsOrient');
    await page.waitForSelector('#vsStage img');

    // 5. Blocked sensitive package rejected cleanly
    await page.fill('#vsPkgInp', 'com.android.settings');
    await tap('#vsLaunch');
    check(await page.evaluate(() => document.querySelector('#toast').textContent.includes('安全红线')),
      '敏感包启动被安全红线拦截并提示');

    // 6. FLAG_SECURE black frame notice
    await page.evaluate(() => onNative('vscreen', 'frame', JSON.stringify({ ok: false, secureBlocked: true, error: '当前界面受 FLAG_SECURE 保护，已拒绝绕过' })));
    check(await page.evaluate(() => document.querySelector('#vsStage').textContent.includes('FLAG_SECURE')),
      '受 FLAG_SECURE 保护界面提示拒绝绕过');

    // 7. One-tap Emergency Stop & fatal disconnect notice preservation
    await tap('#vsEstop');
    check(await page.evaluate(() => vsLab.state === 'IDLE' && document.querySelector('#vsStatus').dataset.state === 'IDLE' &&
      document.querySelector('#vsStage').textContent.includes('一键急停')),
      '一键急停立即释放虚拟屏、回到 IDLE 并保留急停说明');
    await page.evaluate(() => onNative('vscreen', 'state', JSON.stringify({ state: 'ERROR', displayId: -1, modeNote: '虚拟屏连接已断开：Shizuku 已断开' })));
    check(await page.evaluate(() => document.querySelector('#vsStatus').dataset.state === 'ERROR' &&
      document.querySelector('#vsStage').textContent.includes('Shizuku 已断开')),
      '副屏掉权断线状态切回 ERROR 并展示断开原因');

    // 8. Responsive check at 320x568
    await page.setViewportSize({ width: 320, height: 568 });
    await frame();
    check(await page.evaluate(() => {
      const p = document.querySelector('#vscreenPanel');
      return p.scrollWidth <= p.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
    }), '虚拟屏面板窄屏 320×568 无横向溢出');

    await tap('#vsClose');
    check(!errors.length, '虚拟屏前端测试无页面异常或外部请求', errors);
    console.log('ALL PASS', passed);
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
