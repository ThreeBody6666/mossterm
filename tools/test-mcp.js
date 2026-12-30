#!/usr/bin/env node
/** Offline Playwright test for Visual MCP Server Manager (Codex TOML + Antigravity JSON UI). */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const home = pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '../src/www'), 'index.html')).href;
const engines = fs.readFileSync(path.join(__dirname, 'test-engines.js'), 'utf8');
const baseFixture = '(' + engines.slice(engines.indexOf('function install()'), engines.indexOf('async function main()')) + ')();';

const mcpFixture = `
(() => {
  const mask = v => !v ? '' : v.length <= 6 ? '••••' : v.slice(0, 3) + '•••' + v.slice(-4);
  const store = window.mcpLab = {
    servers: [
      {
        target: 'codex', name: 'context7', transport: 'stdio', enabled: true,
        command: 'npx', args: ['-y', '@upstash/context7-mcp'], url: '',
        env: { CONTEXT7_API_KEY: 'ctx7sk-secret-998877' }, headers: {},
      },
    ],
    calls: [],
  };
  const viewOf = s => ({
    target: s.target, name: s.name, transport: s.transport, enabled: s.enabled !== false,
    command: s.command || '', args: s.args || [], url: s.url || '',
    envKeys: Object.entries(s.env || {}).map(([key, v]) => ({ key, masked: mask(v), hasValue: !!v })),
    headerKeys: Object.entries(s.headers || {}).map(([key, v]) => ({ key, masked: mask(v), hasValue: !!v })),
  });
  Codex.mcpList = () => {
    store.calls.push(['list']);
    return JSON.stringify({
      ok: true,
      codexPath: '/root/.codex/config.toml',
      antigravityPath: '/root/.gemini/antigravity/mcp_config.json',
      servers: store.servers.map(viewOf),
    });
  };
  Codex.mcpUpsert = (target, name, specJson) => {
    store.calls.push(['upsert', target, name]);
    const spec = JSON.parse(specJson || '{}');
    if (spec.transport === 'http' && !/^https:\\/\\/|^http:\\/\\/(127\\.0\\.0\\.1|localhost)(:|\\/|$)/.test(spec.url || '')) {
      return JSON.stringify({ ok: false, error: '远端地址仅支持 https:// 或本机回环 http://127.0.0.1 / localhost' });
    }
    const idx = store.servers.findIndex(x => x.target === target && x.name === name);
    const prev = idx >= 0 ? store.servers[idx] : null;
    const merge = (m, ks, old) => {
      const o = {};
      (ks || []).forEach(k => { if (old && Object.hasOwn(old, k)) o[k] = old[k]; });
      Object.assign(o, m || {});
      return o;
    };
    const rec = {
      target, name, transport: spec.transport === 'http' ? 'http' : 'stdio', enabled: spec.enabled !== false,
      command: spec.command || '', args: spec.args || [], url: spec.url || '',
      env: merge(spec.env, spec.keepEnvKeys, prev?.env),
      headers: merge(spec.headers, spec.keepHeaderKeys, prev?.headers),
    };
    if (idx >= 0) store.servers[idx] = rec; else store.servers.push(rec);
    return JSON.stringify({ ok: true, server: viewOf(rec) });
  };
  Codex.mcpToggle = (target, name, enabled) => {
    store.calls.push(['toggle', target, name, !!enabled]);
    const s = store.servers.find(x => x.target === target && x.name === name);
    if (!s) return JSON.stringify({ ok: false, error: '未找到该 MCP 服务器' });
    s.enabled = !!enabled;
    return JSON.stringify({ ok: true, server: viewOf(s) });
  };
  Codex.mcpDelete = (target, name) => {
    store.calls.push(['delete', target, name]);
    const idx = store.servers.findIndex(x => x.target === target && x.name === name);
    if (idx < 0) return JSON.stringify({ ok: false, error: '未找到该 MCP 服务器' });
    store.servers.splice(idx, 1);
    return JSON.stringify({ ok: true, deleted: name });
  };
  Codex.mcpSync = (from, to, name) => {
    store.calls.push(['sync', from, to, name]);
    const src = store.servers.find(x => x.target === from && x.name === name);
    if (!src) return JSON.stringify({ ok: false, error: '源引擎中不存在该 MCP 服务器' });
    const copy = JSON.parse(JSON.stringify(src));
    copy.target = to;
    const idx = store.servers.findIndex(x => x.target === to && x.name === name);
    if (idx >= 0) store.servers[idx] = copy; else store.servers.push(copy);
    return JSON.stringify({ ok: true, server: viewOf(copy) });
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
  await page.addInitScript({ content: baseFixture + mcpFixture });

  try {
    await page.goto(home);
    await page.waitForFunction(() => window.__cmReady && ACP.phase === 'ready');
    const tap = s => page.locator(s).first().tap();

    // 1. Settings shows MCP entry with count summary
    await tap('#btnState');
    check(await page.evaluate(() => {
      const btn = document.querySelector('#btnMcp');
      const sum = document.querySelector('#mcpSummary')?.textContent || '';
      return btn && !btn.hidden && sum.includes('1/1');
    }), '设置页显示 MCP 服务器入口与已启用计数');

    // 2. Open MCP manager -> Codex tab shows masked secret (no plaintext)
    await tap('#btnMcp');
    await page.waitForSelector('.mcp-card[data-mcp-name="context7"]');
    check(await page.evaluate(() => {
      const txt = document.querySelector('#workBody').textContent;
      return txt.includes('context7') && txt.includes('CONTEXT7_API_KEY=ctx•••8877') && !txt.includes('secret-998877');
    }), 'Codex MCP 列表正确展示服务器卡片且密钥脱敏无明文');

    // 3. Edit existing server without re-entering secret -> preserves raw secret via keepEnvKeys
    await page.locator('.mcp-card[data-mcp-name="context7"] [data-mcp-act="edit"]').tap();
    await page.waitForSelector('#mcpKeptSecrets');
    await page.fill('#mcpArgsInp', '-y\n@upstash/context7-mcp@latest');
    await tap('#mcpSaveBtn');
    await page.waitForSelector('.mcp-card[data-mcp-name="context7"]');
    check(await page.evaluate(() => {
      const s = mcpLab.servers.find(x => x.target === 'codex' && x.name === 'context7');
      return s && s.args[1] === '@upstash/context7-mcp@latest' && s.env.CONTEXT7_API_KEY === 'ctx7sk-secret-998877';
    }), '编辑已有 MCP 修改 args 时自动保留磁盘原密钥');

    // 4. Sync Codex -> Antigravity & verify Antigravity tab receives full server + secret
    await page.locator('.mcp-card[data-mcp-name="context7"] [data-mcp-act="sync"]').tap();
    await page.locator('[data-mcp-tab="antigravity"]').tap();
    await page.waitForSelector('.mcp-card[data-mcp-target="antigravity"][data-mcp-name="context7"]');
    check(await page.evaluate(() => {
      const s = mcpLab.servers.find(x => x.target === 'antigravity' && x.name === 'context7');
      return !!s && s.env.CONTEXT7_API_KEY === 'ctx7sk-secret-998877';
    }), '一键同步 Codex -> Antigravity 在原生层完整保留密钥');

    // 5. Add HTTPS server via preset in Antigravity tab
    await tap('#mcpAddBtn');
    await page.waitForSelector('#mcpPresets');
    await page.locator('[data-mcp-preset="remote"]').tap();
    await page.fill('#mcpNameInp', 'docs-sse');
    await page.fill('#mcpUrlInp', 'https://mcp.example.com/sse');
    await page.fill('#mcpKvInp', 'Authorization=Bearer tok-abc12345');
    await tap('#mcpSaveBtn');
    await page.waitForSelector('.mcp-card[data-mcp-name="docs-sse"]');
    check(await page.evaluate(() => {
      const card = document.querySelector('.mcp-card[data-mcp-name="docs-sse"]');
      return card && card.textContent.includes('HTTPS') && card.textContent.includes('Authorization=') && !card.textContent.includes('tok-abc12345');
    }), '通过预设新增 HTTPS MCP 服务器并脱敏展示请求头');

    // 6. Toggle disable + double-confirm delete
    await page.locator('.mcp-card[data-mcp-name="docs-sse"] [data-mcp-act="toggle"]').tap();
    check(await page.evaluate(() =>
      document.querySelector('.mcp-card[data-mcp-name="docs-sse"]')?.dataset.enabled === 'false'),
      '一键停用 MCP 服务器立即更新状态');

    await page.locator('.mcp-card[data-mcp-name="docs-sse"] [data-mcp-act="delete"]').tap();
    check(await page.evaluate(() =>
      document.querySelector('.mcp-card[data-mcp-name="docs-sse"] [data-mcp-act="delete"]')?.textContent.includes('确认删除')),
      '删除 MCP 服务器触发二次确认');
    await page.locator('.mcp-card[data-mcp-name="docs-sse"] [data-mcp-act="delete"]').tap();
    check(await page.evaluate(() => !document.querySelector('.mcp-card[data-mcp-name="docs-sse"]')),
      '二次确认后删除 MCP 服务器并刷新列表');

    // 7. Narrow viewport check (320x568)
    await page.setViewportSize({ width: 320, height: 568 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      '320×568 窄屏下 MCP 管理页面无横向溢出');

    check(!errors.length, 'MCP 管理界面测试无异常且零外部网络请求', errors);
    console.log('ALL PASS', passed);
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
