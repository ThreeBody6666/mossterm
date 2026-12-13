import { CodexAppAdapter } from 'file:///C:/Users/Lenovo/.dsh/profiles/desktop/node_modules/dsh-codex-app-provider/lib/adapter.js'
import { CodexAppServer } from 'file:///C:/Users/Lenovo/.dsh/profiles/desktop/node_modules/dsh-codex-app-provider/lib/app-server.js'
import { createSessionLog } from 'file:///C:/Users/Lenovo/.dsh/profiles/desktop/node_modules/dsh-codex-app-provider/lib/binding.js'
import { probeCodexVersion, resolveCodexCommand } from 'file:///C:/Users/Lenovo/.dsh/profiles/desktop/node_modules/dsh-codex-app-provider/lib/codex-command.js'
import { CodexSupervisor } from 'file:///C:/Users/Lenovo/.dsh/profiles/desktop/node_modules/dsh-codex-app-provider/lib/supervisor.js'

const workspace = 'F:\\AI\\codexmobile-work\\src\\www-codex'
const codexHome = 'C:\\Users\\Lenovo\\.codex'
const model = 'xingchiapi/gpt-6.1-sol'

const prompt = `You are Codex working in this directory. Redesign the mobile WebView UI for "Codex Mobile".

Read index.html, app.css, and app.js first. You may edit only index.html and app.css. Do not edit app.js or acp-bridge.mjs.

Keep every id, class, and selector that app.js depends on. At minimum preserve:
#feed #hero #inp #btnSend #btnDrawer #btnNew #btnEngine #engName #btnNew2 #sessionList #btnTerm #btnAbout #btnCloseDrawer #btnTermClose #btnSheetDone #termwrap #tout #tinp #drawer #scrim #scrim2 #sheet #cnt; classes .msg .mhead .mava .mbody .tool .tool-h .tool-b .dots .sg .sgi .sgt .sgd; body[data-engine], [data-prompt], [aria-selected].

Design direction: "field notes / operator console". Warm paper light theme, graphite dark theme, one persimmon signal color, mono metadata labels, squared geometry, generous whitespace, no gradients, no emoji icons. It must look like a deliberate developer tool, not a generic AI chat skin.

Constraints:
- Mobile 390px baseline, safe-area bottom, no external fonts or libraries.
- 4 to 6 type sizes total, two weights max, one accent color, one border radius family.
- Tap targets at least 44px; contrast at least WCAG AA for body text.
- Make the empty state left-aligned and editorial; suggestion rows as a numbered/editorial list rather than generic cards.
- Style user messages as compact paper notes aligned right; assistant messages as open text.
- Tool calls should read as terminal/activity records with a signal-colored left rule.
- Composer should feel like a command line, not a pill.
- Terminal overlay stays dark and mono.
- Keep the existing Chinese copy or improve it; do not add new functionality.

After editing, inspect the result for consistency, then reply with a concise summary of the changes.`

const invocation = resolveCodexCommand('codex')
console.log('codex', invocation.command, invocation.source, probeCodexVersion('codex'))

const events = []
const session = {
  id: 'codex-ui-writer',
  header: { cwd: workspace },
  snapshotEvents: () => events.slice(),
  appendEvent(type, data) { events.push({ type, seq: events.length, time: Date.now(), data }) },
}

const sessionLog = createSessionLog({
  appendRecord: (s, type, data) => { s.appendEvent(type, data); return s.snapshotEvents().length - 1 },
  readRecord: event => (event?.type?.startsWith('plugin:') ? { type: event.type, data: event.data } : undefined),
  logger: { warn: m => console.warn('warn', m) },
})

const supervisor = new CodexSupervisor({
  logger: { debug: m => console.log('dbg', m), warn: m => console.warn('warn', m) },
  create: () => new CodexAppServer({
    command: invocation.command,
    prefixArgs: invocation.prefixArgs,
    shell: invocation.shell,
    cwd: workspace,
    env: { ...process.env, CODEX_HOME: codexHome },
    logger: { debug: m => console.log('dbg', m), warn: m => console.warn('warn', m) },
    startupTimeoutMs: 60000,
    requestTimeoutMs: 900000,
  }),
})

const config = {
  command: 'codex',
  codexHome,
  cwd: workspace,
  displayName: 'Codex (App Server)',
  defaultContextWindow: 200000,
  maxOutputTokens: 0,
  startupTimeoutMs: 60000,
  requestTimeoutMs: 900000,
  shutdownGraceMs: 3000,
  recordLimitBytes: 8192,
  sandboxMode: 'danger-full-access',
  approvalPolicy: 'never',
}

const adapter = new CodexAppAdapter({
  config,
  supervisor,
  sessionLog,
  logger: { debug: m => console.log('dbg', m), warn: m => console.warn('warn', m) },
  resolveSession: () => session,
  resolveAgent: () => undefined,
  describeSession: () => ({ events, sandboxMode: 'danger-full-access', approvalPolicy: 'never' }),
  resolveCwd: () => workspace,
})

const controller = new AbortController()
let text = ''
let reasoning = ''
let finish
let usage

for await (const chunk of adapter.stream({
  provider: 'codex-app',
  model,
  reasoningEffort: 'ultra',
  messages: [
    { role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'user' } },
  ],
  sessionId: 'codex-ui-writer',
  signal: controller.signal,
})) {
  if (chunk.type === 'text-delta') { text += chunk.text; process.stdout.write(chunk.text) }
  else if (chunk.type === 'reasoning-delta') reasoning += chunk.text
  else if (chunk.type === 'usage') usage = chunk.usage
  else if (chunk.type === 'finish') finish = chunk.reason
  else if (chunk.type === 'tool-call-delta') process.stdout.write('')
}

console.log('\n\n--- finish', JSON.stringify(finish), 'usage', JSON.stringify(usage))
console.log('--- text length', text.length, 'reasoning', reasoning.length)
await supervisor.dispose()