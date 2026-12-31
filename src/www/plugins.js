/* MossTerm Modular Plugin Center, Antigravity Effort Slider, Quota Vial,
 * Official ACP Mode Selector, Live Thought & Tool Streaming,
 * Session Overview, In-App Update Checker, Sandbox Preview & Schedules.
 * 100% original MIT code — zero overhead when a plugin is toggled off. */
const Plugins = (() => {
  const KEY = 'mossterm.plugins.v1';
  const SCHED_KEY = 'mossterm.schedules.v1';
  const REPO_API = 'https://api.github.com/repos/ThreeBody6666/mossterm/releases/latest';
  const REPO_RELEASES_URL = 'https://github.com/ThreeBody6666/mossterm/releases';
  const CATALOG = [
    {
      id: 'effortSlider',
      name: 'Antigravity 思考强度滑条',
      scope: 'Antigravity 插件',
      defaultOn: true,
      desc: '自动聚合 Antigravity 的 Low / Medium / High / XHigh / Ultra / Persistent 变体为单行，在模型列表与输入框提供触感刻度滑条；关闭后立即还原原生列表。',
    },
    {
      id: 'quotaVial',
      name: '顶栏额度液位胶囊',
      scope: '效率插件',
      defaultOn: true,
      desc: '在主界面顶栏常驻迷你额度液位，点一下直接查看官方剩余配额与重置时间，并在模型列表右侧展示对应余量角标。',
    },
    {
      id: 'prismTheme',
      name: '黑曜棱镜光学主题',
      scope: '外观插件',
      defaultOn: false,
      desc: '深邃黑曜玻璃质感 + 棱镜微光配色（支持浅色水晶与深色黑曜，与「外观与输入」配色联动，零模糊卡顿）。',
    },
    {
      id: 'sessionOverview',
      name: '对话总览面板',
      scope: '效率插件',
      defaultOn: true,
      desc: '汇总当前对话的产出代码块、涉及文件路径、工具执行记录与改动审查入口，一键回跳对应消息。',
    },
    {
      id: 'sandboxPreview',
      name: 'HTML / SVG 沙盒预览',
      scope: '预览插件',
      defaultOn: false,
      desc: '为回答中的 HTML / SVG 代码块挂载一键「预览」按钮，在严格隔离沙盒（零外网、零权限桥接）内渲染图表与网页片段；关闭零侵入。',
    },
    {
      id: 'schedules',
      name: '定时自动化任务',
      scope: '自动化插件',
      defaultOn: false,
      desc: '在设置页增加定时任务入口，支持周期触发常用指令（前台运行时自动执行）或随时一键手动触发；关闭立即停表零开销。',
    },
    {
      id: 'thoughtTranslate',
      name: '思考过程翻译',
      scope: '效率插件',
      defaultOn: false,
      desc: '在英文思考过程展开区提供「翻译」与「原文 / 译文 / 双语」视图切换，仅手动触发、内存缓存且零自动外网请求；关闭零侵入。',
    },
  ];

  const TIER_ORDER = ['minimal', 'none', 'low', 'medium', 'auto', 'high', 'xhigh', 'max', 'ultra', 'persistent'];
  const TIER_META = {
    minimal: { label: '极低', en: 'Minimal', desc: '最短思考链，极速回复' },
    none: { label: '关闭', en: 'Off', desc: '直接输出，不额外消耗思考预算' },
    low: { label: '低', en: 'Low', desc: '轻量快速，适合日常问答与简单修改' },
    medium: { label: '中', en: 'Medium', desc: '速度与深度均衡（推荐默认）' },
    auto: { label: '自动', en: 'Auto', desc: '按任务复杂度自动分配思考深度' },
    high: { label: '高', en: 'High', desc: '深度推理，适合架构设计与复杂排错' },
    xhigh: { label: '超高', en: 'Extra High', desc: '超高思考预算，攻克复杂难题' },
    max: { label: '最高', en: 'Max', desc: '极限推理深度与多轮自检' },
    ultra: { label: '极致', en: 'Ultra', desc: '旗舰推理深度 + 自动任务委派' },
    persistent: { label: '持久', en: 'Persistent', desc: '持续专注，适合超长周期任务' },
  };
  const GENERIC_QUOTA_TOKENS = new Set([
    'gemini', 'claude', 'gpt', 'openai', 'anthropic', 'google', 'model', 'models', 'codex', 'antigravity',
  ]);

  let flags = loadFlags();
  let optimisticVal = '';
  let optimisticMode = '';
  let pendingDangerMode = '';
  let officialModes = null; // { currentModeId, availableModes:[{id,name,description}] }
  let nativeWrapped = false;
  const updateState = { checking: false, data: null, error: '', checkedAt: 0 };
  const sandboxState = { kind: 'html', code: '', dark: false, observer: null, raf: 0 };
  let schedules = loadSchedules();
  let schedTimer = 0;

  // Live streaming thought & tool tracking (memory-only, never persisted to storage)
  const thoughtState = { active: false, text: '', startedAt: 0, elapsedMs: 0, open: true, userToggled: false, node: null, turnId: '', timer: 0 };
  let turnThoughtNodes = [];
  const thoughtTrCache = new Map();
  const thoughtCardMeta = new WeakMap();
  const thoughtTrPending = new Map();
  let thoughtTrSeq = 0;

  function loadFlags() {
    const out = {};
    for (const p of CATALOG) out[p.id] = p.defaultOn;
    try {
      const saved = JSON.parse(storage.getItem(KEY) || '{}');
      if (saved && typeof saved === 'object') {
        for (const p of CATALOG) if (typeof saved[p.id] === 'boolean') out[p.id] = saved[p.id];
      }
    } catch (_) {}
    return out;
  }

  function saveFlags() {
    try { storage.setItem(KEY, JSON.stringify(flags)); } catch (_) {}
  }

  function loadSchedules() {
    try {
      const raw = JSON.parse(storage.getItem(SCHED_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter(x => x && typeof x.prompt === 'string' && x.prompt.trim()) : [];
    } catch (_) { return []; }
  }

  function saveSchedules() {
    try { storage.setItem(SCHED_KEY, JSON.stringify(schedules)); } catch (_) {}
  }

  function isEnabled(id) {
    if (id === 'prismTheme') {
      const tone = document.documentElement?.dataset?.tone;
      if (tone) return tone === 'prism';
      return !!flags.prismTheme;
    }
    return !!flags[id];
  }

  function setEnabled(id, next) {
    const on = !!next;
    flags[id] = on;
    saveFlags();
    if (id === 'prismTheme' && typeof Workbench !== 'undefined' && typeof Workbench.setTone === 'function') {
      Workbench.setTone(on ? 'prism' : 'forest');
    }
    if (id === 'sandboxPreview') syncSandboxObserver();
    if (id === 'schedules') syncScheduleTimer();
    if (id === 'thoughtTranslate') syncAllThoughtTranslateBars();
    refreshAll();
  }

  function syncToneFromPrefs(tone) {
    const on = tone === 'prism';
    if (flags.prismTheme !== on) {
      flags.prismTheme = on;
      saveFlags();
    }
  }

  function countEnabled() {
    return CATALOG.filter(p => isEnabled(p.id)).length;
  }

  function renderSummary() {
    const el = $('#pluginsSummary');
    if (el) el.textContent = `已启用 ${countEnabled()}/${CATALOG.length}`;
    const ovBtn = $('#btnOverview');
    if (ovBtn) {
      ovBtn.hidden = !isEnabled('sessionOverview');
      const ovSub = $('#overviewSummary');
      if (ovSub && !ovBtn.hidden) {
        const stats = collectOverview();
        ovSub.textContent = stats.turns ? `${stats.turns} 轮 · ${stats.files.length} 文件 · ${stats.blocks.length} 代码块` : '当前对话暂无记录';
      }
    }
    const scBtn = $('#btnSchedules');
    if (scBtn) {
      scBtn.hidden = !isEnabled('schedules');
      const scSub = $('#schedulesSummary');
      if (scSub && !scBtn.hidden) {
        const activeCount = schedules.filter(s => s.enabled).length;
        scSub.textContent = schedules.length ? `${activeCount}/${schedules.length} 项启用` : '暂无定时任务';
      }
    }
    const upSub = $('#updateCheckSummary');
    if (upSub) {
      const curVer = (typeof appInfo !== 'undefined' && appInfo?.version) ? 'v' + appInfo.version : '本地版本';
      upSub.textContent = updateState.data?.hasUpdate
        ? `发现新版本 ${updateState.data.tag}`
        : `${curVer} · 检查更新`;
    }
  }

  function open() {
    if (typeof Workbench === 'undefined' || typeof Workbench.openPlugins !== 'function') return;
    Workbench.openPlugins();
  }

  function renderCatalogHtml() {
    return '<div class="plugin-list">' + CATALOG.map(p => {
      const on = isEnabled(p.id);
      return `<div class="plugin-card" data-plugin="${p.id}" data-on="${on}">
        <div class="pl-body">
          <div class="pl-title"><b>${esc(p.name)}</b><span class="pl-tag">${esc(p.scope)} · ${on ? '已启用' : '已停用'}</span></div>
          <p>${esc(p.desc)}</p>
        </div>
        <button class="plugin-switch" data-toggle-plugin="${p.id}" aria-pressed="${on}">${on ? '已开启' : '开启'}</button>
      </div>`;
    }).join('') + '</div>';
  }

  /* ===== Official ACP Mode Selector (Codex & Antigravity native modes only) ===== */
  function normalizeModes(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const list = Array.isArray(raw.availableModes) ? raw.availableModes
      : Array.isArray(raw.modes) ? raw.modes : [];
    const availableModes = list
      .filter(m => m && typeof (m.id || m.value) === 'string' && (m.id || m.value).trim())
      .map(m => ({
        id: String(m.id || m.value).trim(),
        name: String(m.name || m.label || m.id || m.value).trim(),
        description: String(m.description || '').trim(),
      }));
    if (!availableModes.length) return null;
    const currentModeId = String(raw.currentModeId || raw.currentValue || availableModes[0].id).trim();
    return { currentModeId, availableModes };
  }

  function modeRisk(item) {
    const hay = (String(item?.value || item?.id || '') + ' ' + String(item?.name || '') + ' ' + String(item?.description || '')).toLowerCase();
    if (/(full[-_\s]?access|danger|yolo|unrestricted|bypass|never[-_\s]?ask|skip[-_\s]?perm)/i.test(hay)) return 'danger';
    if (/(read[-_\s]?only|plan|review[-_\s]?only|inspect|只读)/i.test(hay)) return 'safe';
    if (/(auto[-_\s]?edit|full[-_\s]?auto|auto[-_\s]?approve|workspace[-_\s]?write|自动)/i.test(hay)) return 'auto';
    return 'normal';
  }

  function resolveOfficialModes() {
    if (typeof Picker === 'undefined' || state.channel || Picker.direct()) return null;
    const opt = typeof Picker.option === 'function' ? Picker.option('mode') : null;
    if (opt && Array.isArray(Picker.choices('mode')) && Picker.choices('mode').length >= 2) {
      const items = Picker.choices('mode').map(o => ({
        value: o.value,
        name: (o.name || o.value).trim(),
        desc: typeof o.description === 'string' ? o.description.trim() : '',
        risk: modeRisk(o),
      }));
      const rawCur = modelValue('mode') || opt.currentValue || items[0].value;
      const want = (ACP.configPending && optimisticMode) ? optimisticMode : rawCur;
      const current = items.find(i => i.value === want) || items.find(i => i.value === rawCur) || items[0];
      const rawTitle = (opt.name || '').trim();
      const title = (!rawTitle || /^modes?$/i.test(rawTitle)) ? '官方审查模式' : rawTitle;
      return { source: 'config', optionId: opt.id, title, items, current };
    }
    const rawModes = officialModes || normalizeModes(ACP?.modes);
    if (rawModes && rawModes.availableModes.length >= 2) {
      const items = rawModes.availableModes.map(m => ({
        value: m.id,
        name: m.name,
        desc: m.description,
        risk: modeRisk(m),
      }));
      const want = optimisticMode || rawModes.currentModeId;
      const current = items.find(i => i.value === want) || items.find(i => i.value === rawModes.currentModeId) || items[0];
      return { source: 'acp_modes', optionId: 'mode', title: '官方审查模式', items, current };
    }
    return null;
  }

  function hasOfficialModes() {
    const info = resolveOfficialModes();
    return !!(info && info.items.length >= 2);
  }
  function officialModeLabel() {
    const info = resolveOfficialModes();
    return (info && info.current?.name) ? info.current.name : '';
  }

  function appPermission() {
    if (typeof LocalEngine === 'undefined' || typeof LocalEngine.permissionValue !== 'function') return null;
    return { value: LocalEngine.permissionValue(), label: LocalEngine.permissionLabel ? LocalEngine.permissionLabel() : '' };
  }

  function applyOfficialMode(info, value) {
    if (!info || !value) return;
    if (value === info.current?.value && !ACP.configPending) return;
    if (info.source === 'config') {
      if (!Picker.canSet()) return;
      optimisticMode = value;
      setConfig('mode', value);
    } else if (info.source === 'acp_modes') {
      if (hasBridge && typeof Codex.acpSetMode === 'function') {
        optimisticMode = value;
        const r = Codex.acpSetMode(ACP.connectionId || '', value);
        if (r === 'sent' || r === 'ok') {
          if (officialModes) officialModes.currentModeId = value;
        } else {
          optimisticMode = '';
          if (typeof toast === 'function') toast('未能切换官方模式');
        }
      } else if (typeof toast === 'function') {
        toast('需更新原生桥以支持 session/set_mode');
      }
    }
    renderModePill();
    try { if (navigator.vibrate) navigator.vibrate(8); } catch (_) {}
  }

  function renderModePill() {
    const btn = $('#btnMode');
    if (!btn) return;
    const info = resolveOfficialModes();
    const appPerm = !info ? appPermission() : null;
    const show = (!!info && info.items.length >= 2) || !!(appPerm && appPerm.value === 'full-access');
    btn.hidden = !show;
    if (!show) return;
    if (!info && appPerm) {
      btn.dataset.risk = 'danger';
      btn.disabled = false;
      const lbl = $('#modePillLabel');
      if (lbl) lbl.textContent = appPerm.label || '完全权限';
      btn.setAttribute('aria-label', '运行权限：' + (appPerm.label || '完全权限'));
      return;
    }
    const cur = info.current || info.items[0];
    btn.dataset.risk = cur.risk || 'normal';
    btn.disabled = info.source === 'config' ? !Picker.canSet() : (state.busy || state.readOnly || ACP.phase !== 'ready');
    const lbl = $('#modePillLabel');
    if (lbl) lbl.textContent = cur.name;
    btn.setAttribute('aria-label', `${info.title}：${cur.name}`);
  }

  function openModeSheet() {
    const info = resolveOfficialModes();
    if (!info) {
      const appPerm = appPermission();
      if (appPerm && appPerm.value === 'full-access' && typeof LocalEngine !== 'undefined'
          && typeof LocalEngine.permissions === 'function') LocalEngine.permissions();
      return;
    }
    pendingDangerMode = '';
    ensureAuxSheets();
    showPanel('modeSheet');
    renderModeSheet();
  }

  function renderModeSheet() {
    if (panel !== 'modeSheet') return;
    const info = resolveOfficialModes();
    const title = $('#modeSheetTitle');
    const body = $('#modeSheetBody');
    const foot = $('#modeSheetFoot');
    if (!body) return;
    if (!info) {
      body.innerHTML = '<div class="note">当前引擎会话未提供可切换的官方模式选项。</div>';
      if (foot) foot.textContent = '';
      return;
    }
    const engName = typeof Picker !== 'undefined' ? Picker.label() : '官方引擎';
    if (title) title.textContent = `${engName} · ${info.title}`;
    const disabled = info.source === 'config' ? !Picker.canSet() : (state.busy || state.readOnly || ACP.phase !== 'ready');
    const listHtml = '<div class="effort-list">' + info.items.map(item => {
      const active = item.value === info.current?.value;
      return `<button class="effort-card" data-mode-val="${esc(item.value)}" data-risk="${esc(item.risk)}" aria-pressed="${active}"${disabled ? ' disabled' : ''}>
        <span class="ec-dot"></span>
        <span class="ec-text"><b>${esc(item.name)}</b>${item.desc ? `<small>${esc(item.desc)}</small>` : ''}</span>
        ${active ? `<i class="selected-tick">${icon('check')}</i>` : ''}
      </button>`;
    }).join('') + '</div>';
    const dangerTarget = pendingDangerMode ? info.items.find(i => i.value === pendingDangerMode) : null;
    const confirmHtml = dangerTarget ? `<div class="mode-confirm-box" id="modeDangerConfirm">
      <div>即将切换到官方高权限模式「${esc(dangerTarget.name)}」，该模式可能不经逐次确认直接执行命令或修改文件。虚拟屏安全红线仍独立生效不受影响。</div>
      <div class="mode-confirm-actions">
        <button type="button" id="modeConfirmCancel">取消</button>
        <button type="button" class="danger-confirm" id="modeConfirmOk">确认开启</button>
      </div>
    </div>` : '';
    body.innerHTML = listHtml + confirmHtml;
    body.onclick = e => {
      if (e.target.closest('#modeConfirmCancel')) {
        pendingDangerMode = '';
        renderModeSheet();
        return;
      }
      if (e.target.closest('#modeConfirmOk')) {
        const val = pendingDangerMode;
        pendingDangerMode = '';
        if (val) applyOfficialMode(info, val);
        closePanel();
        return;
      }
      const card = e.target.closest('[data-mode-val]');
      if (!card || card.disabled) return;
      const val = card.dataset.modeVal;
      const picked = info.items.find(i => i.value === val);
      if (!picked) return;
      if (val === info.current?.value) return closePanel();
      if (picked.risk === 'danger') {
        pendingDangerMode = val;
        renderModeSheet();
        return;
      }
      pendingDangerMode = '';
      applyOfficialMode(info, val);
      closePanel();
    };
    if (foot) foot.textContent = '选项由官方引擎 ACP 协议直接提供 · 虚拟屏安全红线独立保护';
  }

  /* ===== Antigravity Model Variant Grouping & Effort Slider Logic ===== */
  const VARIANT_RE = /^(.*?)\s*[\(\[（]\s*(minimal|low|medium|med|high|xhigh|extra\s*high|max|ultra|persistent)\s*[\)\]）]\s*$/i;
  const SLUG_RE = /^(.*?)[-_](minimal|low|medium|high|xhigh|max|ultra|persistent)$/i;

  function normTier(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
    if (s === 'med') return 'medium';
    if (s === 'extrahigh') return 'xhigh';
    return s;
  }

  function parseVariant(model) {
    const name = (typeof model?.name === 'string' && model.name.trim()) ? model.name.trim() : String(model?.value || '');
    const m1 = name.match(VARIANT_RE);
    if (m1) return { base: m1[1].trim(), tier: normTier(m1[2]) };
    const m2 = String(model?.value || '').match(SLUG_RE);
    if (m2) return { base: name.replace(VARIANT_RE, '$1').replace(SLUG_RE, '$1').trim() || m2[1], tier: normTier(m2[2]) };
    return null;
  }

  function tierRank(tier) {
    const idx = TIER_ORDER.indexOf(normTier(tier));
    return idx >= 0 ? idx : 99;
  }

  function tierMeta(tier, fallbackName) {
    const key = normTier(tier);
    if (Object.prototype.hasOwnProperty.call(TIER_META, key)) return { key, ...TIER_META[key] };
    const clean = (fallbackName || String(tier || '')).trim();
    return { key, label: clean, en: '', desc: '' };
  }
  function formatTierTitle(s) {
    if (!s.en || s.en.toLowerCase() === s.label.toLowerCase()) return s.label;
    return s.label + ' · ' + s.en;
  }
  function friendlyDesc(tierKey, rawDesc, metaDesc) {
    if (metaDesc && (!rawDesc || /^[A-Za-z0-9\s,.;:'"()/+-]+$/.test(rawDesc.trim()))) return metaDesc;
    return rawDesc || metaDesc || '';
  }

  function groupAntigravityModels(models, currentValue) {
    if (!Array.isArray(models) || !models.length) return { items: [], activeGroup: null };
    const byBase = new Map();
    const order = [];
    for (const m of models) {
      const parsed = parseVariant(m);
      if (parsed && parsed.base) {
        if (!byBase.has(parsed.base)) {
          const g = { base: parsed.base, variants: [], isGroup: true };
          byBase.set(parsed.base, g);
          order.push(g);
        }
        byBase.get(parsed.base).variants.push({ ...m, tier: parsed.tier });
      } else {
        order.push({ base: (m.name || m.value || '').trim(), single: m, isGroup: false });
      }
    }
    const items = [];
    let activeGroup = null;
    for (const entry of order) {
      if (!entry.isGroup || entry.variants.length < 2) {
        const list = entry.isGroup ? entry.variants : [entry.single];
        for (const m of list) items.push({ model: m, grouped: false, variants: null });
      } else {
        entry.variants.sort((a, b) => tierRank(a.tier) - tierRank(b.tier));
        const active = entry.variants.find(v => v.value === currentValue);
        const preferred = active || entry.variants.find(v => v.tier === 'medium') || entry.variants.find(v => v.tier === 'high') || entry.variants[0];
        const row = {
          model: { ...preferred, name: entry.base, _variantCount: entry.variants.length, _activeTier: active ? active.tier : preferred.tier },
          grouped: true,
          variants: entry.variants,
          selected: !!active,
        };
        if (active) activeGroup = row;
        items.push(row);
      }
    }
    return { items, activeGroup };
  }

  function resolveEffort() {
    if (typeof Picker === 'undefined' || state.channel || Picker.direct()) return { kind: 'none', steps: [] };
    const anti = Picker.anti();
    const sliderOn = anti && isEnabled('effortSlider');
    const reasons = Picker.choices('reasoning_effort');
    if (sliderOn) {
      const models = Picker.choices('model');
      const curModel = modelValue('model');
      const grouped = groupAntigravityModels(models, curModel);
      if (grouped.activeGroup && grouped.activeGroup.variants.length >= 2) {
        const steps = grouped.activeGroup.variants.map(v => {
          const meta = tierMeta(v.tier, v.name);
          return { value: v.value, tier: meta.key, label: meta.label, en: meta.en, desc: friendlyDesc(meta.key, v.description, meta.desc) };
        });
        const want = (ACP.configPending && optimisticVal) ? optimisticVal : curModel;
        const active = steps.find(s => s.value === want) || steps.find(s => s.value === curModel) || steps[0];
        return { kind: 'variant', mode: 'slider', baseName: grouped.activeGroup.model.name, steps, current: active };
      }
      if (reasons.length) {
        const cur = modelValue('reasoning_effort');
        const steps = reasons.map(r => {
          const meta = tierMeta(r.value, r.name);
          return { value: r.value, tier: meta.key, label: meta.label, en: meta.en, desc: friendlyDesc(meta.key, r.description, meta.desc) };
        });
        const want = (ACP.configPending && optimisticVal) ? optimisticVal : cur;
        const active = steps.find(s => s.value === want) || steps.find(s => s.value === cur) || steps[0];
        return { kind: 'config', mode: 'slider', baseName: Picker.title('model'), steps, current: active };
      }
      if (models.length && curModel) {
        return { kind: 'locked', mode: 'slider', baseName: Picker.title('model'), steps: [], current: null };
      }
      return { kind: 'none', steps: [] };
    }
    if (!reasons.length) return { kind: 'none', steps: [] };
    const cur = modelValue('reasoning_effort');
    const steps = reasons.map(r => {
      const meta = tierMeta(r.value, r.name);
      return { value: r.value, tier: meta.key, label: meta.label, en: meta.en, desc: friendlyDesc(meta.key, r.description, meta.desc) };
    });
    const want = (ACP.configPending && optimisticVal) ? optimisticVal : cur;
    const active = steps.find(s => s.value === want) || steps.find(s => s.value === cur) || steps[0];
    return { kind: 'config', mode: anti ? 'native' : 'codex', baseName: Picker.title('model'), steps, current: active };
  }

  function applyStep(info, value) {
    if (!info || !value || !Picker.canSet()) return;
    if (value === info.current?.value && !ACP.configPending) return;
    optimisticVal = value;
    if (info.kind === 'variant') setConfig('model', value);
    else if (info.kind === 'config') setConfig('reasoning_effort', value);
    renderEffortPill();
    try { if (navigator.vibrate) navigator.vibrate(8); } catch (_) {}
  }

  function thumbLeftCss(pct) {
    return `calc(10px + (100% - 20px) * ${pct} / 100)`;
  }

  function stepsSig(info) {
    if (!info || info.kind === 'locked') return 'locked:' + (info?.baseName || '');
    return [info.kind, info.baseName || '', ...(info.steps || []).map(s => s.value)].join('|');
  }

  function buildSliderHtml(info, idPrefix, disabled) {
    if (info.kind === 'locked') {
      return `<div class="prism-locked" data-steps-sig="${esc(stepsSig(info))}"><span><b>${esc(info.baseName || '当前模型')}</b> · 固定调度档位</span><span>自动</span></div>`;
    }
    const idx = Math.max(0, info.steps.findIndex(s => s.value === info.current?.value));
    const max = Math.max(1, info.steps.length - 1);
    const pct = info.steps.length > 1 ? Math.round((idx / max) * 100) : 100;
    const cur = info.steps[idx] || info.steps[0];
    const pendingTag = ACP.configPending ? ' · 应用中' : '';
    return `<div class="prism-slider-wrap" data-tier="${esc(cur.tier)}" data-effort-kind="${esc(info.kind)}" data-steps-sig="${esc(stepsSig(info))}">
      <div class="prism-slider-head">
        <b>${esc(info.baseName || 'Antigravity')}</b>
        <span class="prism-slider-badge">${esc(formatTierTitle(cur))}${pendingTag}</span>
      </div>
      <div class="prism-track-box">
        <div class="prism-track"><div class="prism-track-fill" style="width:${pct}%"></div></div>
        <div class="prism-detents" aria-hidden="true">${info.steps.map((_, i) => `<i class="${i <= idx ? 'passed' : ''}"></i>`).join('')}</div>
        <div class="prism-thumb" style="left:${thumbLeftCss(pct)}"></div>
        <input class="prism-range" id="${idPrefix}Range" type="range" min="0" max="${max}" step="1" value="${idx}" aria-label="思考强度滑条"${disabled ? ' disabled' : ''}>
      </div>
      <div class="prism-ticks">${info.steps.map((s, i) =>
        `<button type="button" data-value="${esc(s.value)}" data-step-value="${esc(s.value)}" data-step-index="${i}" aria-pressed="${i === idx}"${disabled ? ' disabled' : ''}>${esc(s.label)}</button>`
      ).join('')}</div>
      ${cur.desc ? `<div class="prism-slider-desc">${esc(cur.desc)}</div>` : ''}
    </div>`;
  }

  function syncSliderDom(container, info, disabled) {
    const wrap = container?.querySelector('.prism-slider-wrap');
    if (!wrap || !info || !info.steps?.length || wrap.dataset.stepsSig !== stepsSig(info)) return false;
    const idx = Math.max(0, info.steps.findIndex(s => s.value === info.current?.value));
    const max = Math.max(1, info.steps.length - 1);
    const pct = info.steps.length > 1 ? Math.round((idx / max) * 100) : 100;
    const cur = info.steps[idx] || info.steps[0];
    const pendingTag = ACP.configPending ? ' · 应用中' : '';
    wrap.dataset.tier = cur.tier;
    const fill = wrap.querySelector('.prism-track-fill');
    const thumb = wrap.querySelector('.prism-thumb');
    const badge = wrap.querySelector('.prism-slider-badge');
    const desc = wrap.querySelector('.prism-slider-desc');
    const range = wrap.querySelector('.prism-range');
    if (fill) fill.style.width = pct + '%';
    if (thumb) thumb.style.left = thumbLeftCss(pct);
    if (badge) badge.textContent = formatTierTitle(cur) + pendingTag;
    if (desc && cur.desc) desc.textContent = cur.desc;
    if (range) { range.value = String(idx); range.disabled = !!disabled; }
    wrap.querySelectorAll('.prism-detents i').forEach((d, di) => d.classList.toggle('passed', di <= idx));
    wrap.querySelectorAll('.prism-ticks button').forEach((b, bi) => {
      b.setAttribute('aria-pressed', String(bi === idx));
      b.disabled = !!disabled;
    });
    return true;
  }

  function wireSlider(container, info) {
    if (!container || !info || !info.steps.length) return;
    const trackBox = container.querySelector('.prism-track-box');
    if (trackBox) trackBox.onpointerdown = e => e.stopPropagation();
    const range = container.querySelector('.prism-range');
    const updateVisual = i => {
      const s = info.steps[i]; if (!s) return;
      const pct = info.steps.length > 1 ? Math.round((i / Math.max(1, info.steps.length - 1)) * 100) : 100;
      const wrap = container.querySelector('.prism-slider-wrap');
      if (wrap) wrap.dataset.tier = s.tier;
      const fill = container.querySelector('.prism-track-fill');
      const thumb = container.querySelector('.prism-thumb');
      const badge = container.querySelector('.prism-slider-badge');
      const desc = container.querySelector('.prism-slider-desc');
      if (fill) fill.style.width = pct + '%';
      if (thumb) thumb.style.left = thumbLeftCss(pct);
      if (badge) badge.textContent = formatTierTitle(s);
      if (desc && s.desc) desc.textContent = s.desc;
      if (range) range.value = String(i);
      container.querySelectorAll('.prism-detents i').forEach((d, di) => d.classList.toggle('passed', di <= i));
      container.querySelectorAll('.prism-ticks button').forEach((b, bi) => b.setAttribute('aria-pressed', String(bi === i)));
    };
    if (range) {
      range.oninput = e => updateVisual(Number(e.target.value));
      range.onchange = e => {
        const i = Number(e.target.value);
        updateVisual(i);
        const s = info.steps[i];
        if (s) applyStep(info, s.value);
      };
    }
    container.querySelectorAll('.prism-ticks button').forEach(btn => {
      btn.onclick = () => {
        const i = Number(btn.dataset.stepIndex);
        if (!Number.isNaN(i)) updateVisual(i);
        const val = btn.dataset.stepValue;
        if (val) applyStep(info, val);
      };
    });
  }

  /* ===== Composer Effort Pill & Effort Sheet ===== */
  function renderEffortPill() {
    const btn = $('#btnEffort');
    if (!btn) return;
    const info = resolveEffort();
    const show = info.kind === 'config' || info.kind === 'variant';
    btn.hidden = !show;
    if (!show) return;
    const cur = info.current || info.steps[0];
    btn.dataset.tier = cur?.tier || 'medium';
    btn.disabled = !Picker.canSet();
    const labelEl = $('#effortPillLabel');
    if (labelEl) labelEl.textContent = cur?.label || '均衡';
    btn.setAttribute('aria-label', '思考强度：' + (cur?.label || ''));
  }

  function openEffortSheet() {
    const info = resolveEffort();
    if (info.kind === 'none') return Picker.models(true);
    showPanel('effortSheet');
    renderEffortSheet();
  }

  function renderEffortSheet() {
    if (panel !== 'effortSheet') return;
    const info = resolveEffort();
    const title = $('#effortSheetTitle');
    const body = $('#effortSheetBody');
    const foot = $('#effortSheetFoot');
    const headPl = $('#effortHeadPlugins');
    if (!body) return;
    const disabled = !Picker.canSet();
    if (headPl) {
      headPl.hidden = info.mode !== 'slider';
      headPl.onclick = () => open();
    }
    if (info.mode === 'slider') {
      title.textContent = 'Antigravity 思考强度';
      if (!syncSliderDom(body, info, disabled)) {
        body.innerHTML = buildSliderHtml(info, 'sheetEffort', disabled);
      }
      wireSlider(body, info);
      if (foot) foot.textContent = '拖动滑条或点按档位即刻切换';
      return;
    }
    title.textContent = Picker.anti() ? 'Antigravity 思考强度' : 'Codex 推理强度';
    if (!info.steps.length) {
      body.innerHTML = '<div class="note">当前模型暂无可调的推理强度档位。</div>';
    } else {
      body.innerHTML = '<div class="effort-list">' + info.steps.map(s => {
        const active = s.value === info.current?.value;
        return `<button class="effort-card" data-tier="${esc(s.tier)}" data-effort-val="${esc(s.value)}" aria-pressed="${active}"${disabled ? ' disabled' : ''}>
          <span class="ec-dot"></span>
          <span class="ec-text"><b>${esc(formatTierTitle(s))}</b>${s.desc ? `<small>${esc(s.desc)}</small>` : ''}</span>
          ${active ? `<i class="selected-tick">${icon('check')}</i>` : ''}
        </button>`;
      }).join('') + '</div>';
      body.onclick = e => {
        const card = e.target.closest('[data-effort-val]');
        if (!card || card.disabled) return;
        const val = card.dataset.effortVal;
        if (val !== info.current?.value) applyStep(info, val);
        closePanel();
      };
    }
    if (foot) foot.textContent = Picker.anti() ? '可在「扩展插件」开启滑条模式' : '即时生效于下一轮对话';
  }

  /* ===== Live Streaming Thinking (dsh-Go style process row) ===== */
  function extractThoughtChunkText(u) {
    const c = u?.content;
    if (typeof c === 'string') return c;
    if (c && typeof c === 'object' && typeof c.text === 'string') return c.text;
    if (typeof u?.delta === 'string') return u.delta;
    if (typeof u?.chunk === 'string') return u.chunk;
    if (typeof u?.text === 'string') return u.text;
    return '';
  }

  function thoughtPreview(text) {
    const line = String(text || '').trimStart().split('\n')[0] || '';
    return line.replace(/\*\*/g, '').trim();
  }

  function ensureThoughtCard() {
    const feed = $('#feed');
    if (!feed) return null;
    if (thoughtState.node && thoughtState.node.isConnected) return thoughtState.node;
    const card = document.createElement('div');
    card.className = 'moss-thought';
    card.dataset.live = 'true';
    card.dataset.open = 'false';
    card.innerHTML = `<button type="button" class="moss-thought-head" aria-expanded="false">
      <span class="moss-thought-glyph" aria-hidden="true">${icon('orbit')}</span>
      <span class="moss-thought-title">思考中…</span>
      <span class="moss-thought-preview"></span>
      <span class="moss-thought-chev" aria-hidden="true">${icon('down')}</span>
    </button>
    <div class="moss-thought-body">
      <div class="moss-thought-ticker"></div>
      <div class="moss-thought-full"></div>
    </div>`;
    card.querySelector('.moss-thought-head').onclick = () => {
      if (card === thoughtState.node) {
        thoughtState.userToggled = true;
        thoughtState.open = !thoughtState.open;
        updateThoughtDom();
      } else {
        const nextOpen = card.dataset.open !== 'true';
        const meta = getThoughtMeta(card);
        const src = meta.source || card.querySelector('.moss-thought-ticker')?.textContent || '';
        card.dataset.open = String(nextOpen);
        const head = card.querySelector('.moss-thought-head');
        const preview = card.querySelector('.moss-thought-preview');
        const full = card.querySelector('.moss-thought-full');
        if (head) head.setAttribute('aria-expanded', String(nextOpen));
        if (preview) preview.textContent = nextOpen ? '' : thoughtPreview(src);
        if (full) full.textContent = nextOpen ? src : '';
        syncThoughtTranslateCard(card, src, nextOpen, false);
      }
    };
    const msgNodes = $$('.msg', feed);
    const activeIdx = state?.acpMsg ? state.messages.indexOf(state.acpMsg) : -1;
    const anchor = activeIdx >= 0 ? msgNodes[activeIdx] : null;
    if (anchor && anchor.parentElement === feed) feed.insertBefore(card, anchor);
    else feed.appendChild(card);
    thoughtState.node = card;
    if (!turnThoughtNodes.includes(card)) turnThoughtNodes.push(card);
    return card;
  }

  function updateThoughtDom() {
    const card = thoughtState.node;
    if (!card || !card.isConnected) return;
    const active = thoughtState.active, open = thoughtState.open;
    card.dataset.live = String(active);
    card.dataset.open = String(open);
    const head = card.querySelector('.moss-thought-head');
    const title = card.querySelector('.moss-thought-title');
    const preview = card.querySelector('.moss-thought-preview');
    const ticker = card.querySelector('.moss-thought-ticker');
    const full = card.querySelector('.moss-thought-full');
    if (head) head.setAttribute('aria-expanded', String(open));
    if (title) title.textContent = active ? '思考中…' : '思考';
    if (preview) preview.textContent = (!active && !open) ? thoughtPreview(thoughtState.text) : '';
    if (ticker) {
      ticker.textContent = thoughtState.text;
      if (active && !open) ticker.scrollTop = ticker.scrollHeight;
    }
    if (full) full.textContent = open ? thoughtState.text : '';
    syncThoughtTranslateCard(card, thoughtState.text, open, active);
  }

  function needsThoughtTranslation(text) {
    const s = String(text || '').trim();
    if (s.length < 16) return false;
    const latin = (s.match(/[A-Za-z]/g) || []).length;
    const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    return latin >= 16 && (cjk === 0 || latin > cjk * 3);
  }

  function getThoughtMeta(card) {
    let m = thoughtCardMeta.get(card);
    if (!m) {
      m = { source: '', translated: '', mode: 'orig', busy: false, error: '' };
      thoughtCardMeta.set(card, m);
    }
    return m;
  }

  async function translateThoughtText(text) {
    const src = String(text || '').trim();
    if (!src) return '';
    if (thoughtTrCache.has(src)) return thoughtTrCache.get(src);
    let translated = '';
    if (typeof window.__mossThoughtTranslate === 'function') {
      translated = String(await window.__mossThoughtTranslate(src) || '').trim();
    } else if (hasBridge && typeof Codex !== 'undefined' && typeof Codex.translateThought === 'function') {
      const reqId = 'tr-' + (++thoughtTrSeq) + '-' + Date.now();
      translated = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          thoughtTrPending.delete(reqId);
          reject(new Error('翻译请求超时'));
        }, 22000);
        thoughtTrPending.set(reqId, {
          resolve: val => { clearTimeout(timer); resolve(val); },
          reject: err => { clearTimeout(timer); reject(err); },
        });
        let status = '';
        try { status = Codex.translateThought(reqId, state?.channel || '', src); }
        catch (_) { status = 'error'; }
        if (status !== 'started') {
          clearTimeout(timer);
          thoughtTrPending.delete(reqId);
          reject(new Error(status === 'no_channel'
            ? '请先在「模型渠道」解锁任意自定义 HTTPS 渠道'
            : '当前环境暂不支持原生翻译'));
        }
      });
    } else {
      throw new Error('请先在「模型渠道」解锁任意自定义 HTTPS 渠道');
    }
    if (!translated) throw new Error('翻译结果为空');
    if (thoughtTrCache.size >= 32) thoughtTrCache.delete(thoughtTrCache.keys().next().value);
    thoughtTrCache.set(src, translated);
    return translated;
  }

  function syncThoughtTranslateCard(card, sourceText, open, active) {
    if (!card || !card.isConnected) return;
    const body = card.querySelector('.moss-thought-body');
    const full = card.querySelector('.moss-thought-full');
    if (!body || !full) return;

    const meta = getThoughtMeta(card);
    if (typeof sourceText === 'string') {
      if (meta.source !== sourceText) {
        meta.source = sourceText;
        if (!thoughtTrCache.has(sourceText.trim())) {
          meta.translated = '';
          meta.error = '';
          if (meta.mode !== 'orig') meta.mode = 'orig';
        }
      }
    }

    const enabled = isEnabled('thoughtTranslate');
    if (!enabled) {
      body.querySelector('.moss-tr-bar')?.remove();
      body.querySelector('.moss-thought-tr')?.remove();
      full.hidden = false;
      return;
    }

    const showBar = open && !active && needsThoughtTranslation(meta.source);
    let bar = body.querySelector('.moss-tr-bar');
    let trBox = body.querySelector('.moss-thought-tr');
    if (!showBar) {
      if (bar) bar.hidden = true;
      if (trBox) trBox.hidden = true;
      full.hidden = false;
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'moss-tr-bar';
      body.insertBefore(bar, full);
    }
    if (!trBox) {
      trBox = document.createElement('div');
      trBox.className = 'moss-thought-tr';
      body.appendChild(trBox);
    }
    bar.hidden = false;

    const hasTr = !!meta.translated;
    bar.innerHTML = `<button type="button" class="moss-tr-act" ${meta.busy ? 'disabled' : ''}>${meta.busy ? '翻译中…' : hasTr ? '重译' : '译为中文'}</button>` +
      (hasTr ? `<div class="moss-tr-modes" role="group" aria-label="思考翻译视图">
        <button type="button" data-tr-mode="orig" aria-pressed="${meta.mode === 'orig'}">原文</button>
        <button type="button" data-tr-mode="zh" aria-pressed="${meta.mode === 'zh'}">译文</button>
        <button type="button" data-tr-mode="both" aria-pressed="${meta.mode === 'both'}">双语</button>
      </div>` : '') +
      (meta.error ? `<span class="moss-tr-err">${esc(meta.error)}</span>` : '');

    bar.onclick = async e => {
      const modeBtn = e.target.closest('[data-tr-mode]');
      if (modeBtn) {
        meta.mode = modeBtn.dataset.trMode;
        syncThoughtTranslateCard(card, meta.source, card.dataset.open === 'true', card.dataset.live === 'true');
        return;
      }
      if (e.target.closest('.moss-tr-act')) {
        if (meta.busy) return;
        meta.busy = true;
        meta.error = '';
        syncThoughtTranslateCard(card, meta.source, card.dataset.open === 'true', card.dataset.live === 'true');
        try {
          meta.translated = await translateThoughtText(meta.source);
          if (meta.mode === 'orig') meta.mode = 'zh';
        } catch (err) {
          meta.error = String(err?.message || err || '翻译失败').slice(0, 80);
        } finally {
          meta.busy = false;
          syncThoughtTranslateCard(card, meta.source, card.dataset.open === 'true', card.dataset.live === 'true');
        }
      }
    };

    if (hasTr && meta.mode === 'zh') {
      full.hidden = true;
      trBox.hidden = false;
      trBox.textContent = meta.translated;
    } else if (hasTr && meta.mode === 'both') {
      full.hidden = false;
      trBox.hidden = false;
      trBox.textContent = meta.translated;
    } else {
      full.hidden = false;
      trBox.hidden = true;
      trBox.textContent = '';
    }
  }

  function syncAllThoughtTranslateBars() {
    $$('.moss-thought').forEach(card => {
      const meta = getThoughtMeta(card);
      const src = meta.source || card.querySelector('.moss-thought-full')?.textContent || card.querySelector('.moss-thought-ticker')?.textContent || '';
      syncThoughtTranslateCard(card, src, card.dataset.open === 'true', card.dataset.live === 'true');
    });
  }

  function handleThoughtChunk(u) {
    const piece = extractThoughtChunkText(u);
    if (!piece) return;
    const curTurn = state?.acpMsg?.turnId || '';
    if (curTurn !== thoughtState.turnId || !turnThoughtNodes.some(n => n && n.isConnected)) {
      turnThoughtNodes = turnThoughtNodes.filter(n => n && n.isConnected && curTurn === thoughtState.turnId);
      thoughtState.turnId = curTurn;
      thoughtState.active = false;
      thoughtState.node = null;
    }
    if (!thoughtState.active) {
      if (typeof splitInterimCommentary === 'function' && state?.acpMsg?.text) splitInterimCommentary();
      thoughtState.active = true;
      thoughtState.text = '';
      thoughtState.open = false;
      thoughtState.userToggled = false;
      thoughtState.node = null;
    }
    thoughtState.text = (thoughtState.text + piece).slice(-12000);
    ensureThoughtCard();
    updateThoughtDom();
    if (typeof syncTurnHead === 'function' && state?.acpMsg) syncTurnHead(state.acpMsg, '思考中…');
  }

  function finishThought(collapse = true) {
    if (!thoughtState.active && !collapse) return;
    thoughtState.active = false;
    if (collapse && !thoughtState.userToggled) thoughtState.open = false;
    updateThoughtDom();
  }

  function foldThoughtWithSteps(thoughts, toolNodes, toolMsgs = [], preOrder = []) {
    const liveThoughts = (Array.isArray(thoughts) ? thoughts : [thoughts]).filter(n => n && n.isConnected);
    if (!liveThoughts.length) return;
    if (typeof Workbench !== 'undefined' && typeof Workbench.foldEnabled === 'function' && !Workbench.foldEnabled()) return;
    const feed = $('#feed');
    if (!feed) return;
    const liveTools = toolNodes.filter(n => n && n.isConnected);
    const existingGroups = [...new Set(liveTools.map(n => n.closest && n.closest('.step-group')).filter(Boolean))];
    const orderMap = new Map(preOrder.map((n, i) => [n, i]));
    const docOrder = (a, b) => {
      if (a === b) return 0;
      const ai = orderMap.has(a) ? orderMap.get(a) : -1;
      const bi = orderMap.has(b) ? orderMap.get(b) : -1;
      if (ai >= 0 && bi >= 0) return ai - bi;
      return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
    };
    const pool = [...new Set([...liveThoughts, ...liveTools])].sort(docOrder);
    if (!pool.length) return;
    const firstAnchor = existingGroups.reduce((best, g) => (!best || docOrder(g, best) < 0 ? g : best), pool[0]);
    const lastItem = pool[pool.length - 1];
    // Include any inline commentary between firstAnchor and lastItem of this same turn.
    for (const c of $$('.msg.commentary', feed)) {
      if (orderMap.has(c) && orderMap.has(firstAnchor) && orderMap.has(lastItem)) {
        const ci = orderMap.get(c);
        if (ci >= Math.min(...pool.map(x => orderMap.get(x) ?? Infinity)) && ci <= Math.max(...pool.map(x => orderMap.get(x) ?? -1)) && !pool.includes(c)) pool.push(c);
      } else if (docOrder(firstAnchor, c) <= 0 && docOrder(c, lastItem) <= 0 && !pool.includes(c)) pool.push(c);
    }
    pool.sort(docOrder);
    const msgBad = toolMsgs.filter(m => m?.tool?.status === 'bad').length;
    const domBad = pool.filter(n => n.querySelector && n.querySelector('.tool[data-status="bad"]')).length;
    const bad = Math.max(domBad, msgBad);
    const toolCount = Math.max(pool.filter(n => n.classList && n.classList.contains('activity')).length, toolMsgs.length);
    const thoughtCount = liveThoughts.length;
    const section = document.createElement('details');
    section.className = 'step-group';
    if (bad) section.dataset.hasBad = 'true';
    const parts = [];
    if (toolCount) parts.push(`${toolCount} 次工具调用`);
    if (thoughtCount) parts.push(`${thoughtCount} 段思考`);
    const label = parts.length ? `已完成 · ${parts.join(' · ')}` : '已完成';
    const badge = bad ? `<span class="step-bad">${bad} 项失败</span>` : '<span></span>';
    section.innerHTML = `<summary>${icon(bad ? 'info' : 'check')}<span>${label}</span>${badge}${icon('down')}</summary>`;
    section.open = !!bad;
    const anchorParent = existingGroups.includes(firstAnchor) || firstAnchor.parentElement === feed ? firstAnchor : existingGroups[0];
    if (anchorParent && anchorParent.parentElement === feed) feed.insertBefore(section, anchorParent);
    else feed.appendChild(section);
    pool.forEach(n => section.appendChild(n));
    existingGroups.forEach(g => { if (g !== section && g.isConnected && !g.querySelector('.tool,.moss-thought,.commentary')) g.remove(); });
  }

  function wrapNativeStreaming() {
    if (nativeWrapped || typeof window.onNative !== 'function') return;
    nativeWrapped = true;
    const orig = window.onNative;
    window.onNative = function (id, kind, text, connectionId, turnId) {
      if (id === 'translate' && kind === 'result') {
        const data = json(text);
        const pending = data?.requestId ? thoughtTrPending.get(data.requestId) : null;
        if (pending) {
          thoughtTrPending.delete(data.requestId);
          if (data.ok && data.text) pending.resolve(String(data.text).trim());
          else pending.reject(new Error(data.error || '翻译失败'));
        }
        return;
      }
      if (id === 'acp') {
        const connOk = !connectionId || !ACP.connectionId || connectionId === ACP.connectionId;
        if (connOk && (kind === 'acp_ready' || kind === 'acp_config' || kind === 'acp_options')) {
          const data = json(text);
          if (data && data.modes) {
            const parsed = normalizeModes(data.modes);
            if (parsed) officialModes = parsed;
          } else if (kind === 'acp_ready') {
            officialModes = null;
            optimisticMode = '';
          }
          const res = orig.apply(this, arguments);
          renderModePill();
          if (panel === 'modeSheet') renderModeSheet();
          return res;
        }
        if (connOk && kind === 'acp_config_error') {
          optimisticVal = '';
          optimisticMode = '';
          const res = orig.apply(this, arguments);
          renderEffortPill();
          renderModePill();
          if (panel === 'effortSheet') renderEffortSheet();
          if (panel === 'modeSheet') renderModeSheet();
          return res;
        }
        if (connOk && kind === 'acp_update') {
          const turnOk = !turnId || !state.acpMsg?.turnId || turnId === state.acpMsg.turnId;
          if (turnOk) {
            const payload = json(text);
            const u = payload?.update || {};
            const type = u.sessionUpdate || '';
            if (type === 'current_mode_update') {
              const nextId = u.currentModeId || u.modeId || '';
              if (nextId) {
                if (officialModes) officialModes.currentModeId = nextId;
                const opt = typeof Picker !== 'undefined' && typeof Picker.option === 'function' ? Picker.option('mode') : null;
                if (opt) opt.currentValue = nextId;
              }
              optimisticMode = '';
              renderModePill();
              if (panel === 'modeSheet') renderModeSheet();
              return;
            }
            if (type === 'agent_thought_chunk' || type === 'thought_chunk' || type === 'reasoning_chunk') {
              handleThoughtChunk(u);
              return;
            }
            if (type === 'tool_call' || type === 'tool_call_update') {
              if (thoughtState.active) finishThought(true);
              return orig.apply(this, arguments);
            }
            if (type === 'agent_message_chunk') {
              const c = u.content || {};
              if (c.type === 'text' && typeof c.text === 'string' && c.text.length > 0) finishThought(true);
              return orig.apply(this, arguments);
            }
          }
        }
        if (connOk && (kind === 'acp_done' || kind === 'acp_error' || kind === 'acp_auth')) {
          const thoughts = turnThoughtNodes.slice();
          if (thoughtState.node && !thoughts.includes(thoughtState.node)) thoughts.push(thoughtState.node);
          const preOrder = kind === 'acp_done' && $('#feed') ? $$('.msg.activity, .msg.commentary, .moss-thought', $('#feed')) : [];
          const toolMsgs = kind === 'acp_done' ? Object.values(state.acpTools || {}) : [];
          const toolNodes = toolMsgs.map(m => messageNodes.get(m)).filter(n => n && n.isConnected);
          finishThought(true);
          turnThoughtNodes = [];
          thoughtState.node = null;
          thoughtState.turnId = '';
          const res = orig.apply(this, arguments);
          if (kind === 'acp_done' && thoughts.length) foldThoughtWithSteps(thoughts, toolNodes, toolMsgs, preOrder);
          return res;
        }
      }
      return orig.apply(this, arguments);
    };
  }

  /* ===== Quota Vial Top Pill, Quick Sheet & Model Picker Badges ===== */
  function currentQuotaData() {
    if (typeof quotaState === 'undefined' || typeof Picker === 'undefined') return null;
    const eng = Picker.anti() ? 'antigravity' : 'codex';
    return { eng, loading: quotaState.loading && quotaState.engine === eng, data: quotaState.byEngine[eng] || null };
  }

  function renderQuotaPill() {
    const btn = $('#btnQuotaPill');
    if (!btn) return;
    const canQuery = hasBridge && !Picker.direct() && !state.channel && typeof Codex.queryQuota === 'function';
    const show = isEnabled('quotaVial') && canQuery;
    btn.hidden = !show;
    if (!show) return;
    const q = currentQuotaData();
    btn.dataset.loading = String(!!q.loading);
    const fill = $('#quotaVialFill');
    const txt = $('#quotaPillText');
    if (q.loading) {
      btn.dataset.level = 'ok';
      if (fill) fill.style.height = '60%';
      if (txt) txt.textContent = '…';
      return;
    }
    const items = Array.isArray(q.data?.items) ? q.data.items : [];
    if (q.data?.ok && items.length) {
      const minRem = Math.max(0, Math.min(100, Math.min(...items.map(it => Number(it.remaining) || 0))));
      btn.dataset.level = minRem <= 10 ? 'low' : minRem <= 30 ? 'warn' : 'ok';
      if (fill) fill.style.height = Math.max(8, minRem) + '%';
      if (txt) txt.textContent = minRem + '%';
    } else if (q.data && !q.data.ok) {
      btn.dataset.level = 'low';
      if (fill) fill.style.height = '18%';
      if (txt) txt.textContent = '额度';
    } else {
      btn.dataset.level = 'idle';
      if (fill) fill.style.height = '36%';
      if (txt) txt.textContent = '额度';
    }
  }

  function openQuotaSheet() {
    if (typeof renderQuota === 'function') renderQuota();
    showPanel('quotaSheet');
    renderQuotaSheet();
    const q = currentQuotaData();
    if (q && !q.data && !q.loading && typeof queryOfficialQuota === 'function') {
      queryOfficialQuota();
    }
  }

  function formatClock(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderQuotaSheet() {
    if (panel !== 'quotaSheet') return;
    const q = currentQuotaData();
    if (!q) return;
    $('#quotaSheetTitle').textContent = q.eng === 'antigravity' ? 'Antigravity 官方额度' : 'Codex 订阅额度';
    const planEl = $('#quotaSheetPlan');
    planEl.hidden = !(q.data?.ok && q.data.plan);
    planEl.textContent = q.data?.plan || '';
    const refBtn = $('#quotaSheetRefresh');
    refBtn.disabled = !!q.loading;
    refBtn.textContent = q.loading ? '刷新中…' : '刷新额度';
    const body = $('#quotaSheetBody');
    const src = $('#quotaBody');
    body.innerHTML = src && src.innerHTML ? src.innerHTML : '<div class="note">点「刷新额度」查询当前官方账号余量。</div>';
    const footNote = $('#quotaSheet .quota-sheet-foot .note');
    if (footNote) {
      const clock = formatClock(q.data?.fetchedAt);
      footNote.textContent = q.loading ? '正在查询官方额度…' : clock ? `最近更新于 ${clock}` : '点右侧按钮查询最新官方余量';
    }
  }

  function matchModelQuota(modelName, modelVal) {
    if (!isEnabled('quotaVial')) return null;
    const q = currentQuotaData();
    const items = Array.isArray(q?.data?.items) ? q.data.items : [];
    if (!q?.data?.ok || !items.length) return null;
    const hay = (String(modelName || '') + ' ' + String(modelVal || '')).toLowerCase();
    const hayTokens = new Set(hay.split(/[\s/_()\[\]-]+/).filter(t => t.length >= 2));
    let best = null;
    let bestScore = 0;
    for (const it of items) {
      const label = String(it.label || '').trim().toLowerCase();
      if (!label) continue;
      let score = 0;
      if (hay.includes(label)) {
        score = 100 + label.length;
      } else {
        const tokens = label.split(/[\s/_()\[\]-]+/).filter(t => t.length >= 2);
        let specHits = 0;
        let genHits = 0;
        for (const t of tokens) {
          const hit = hayTokens.has(t) || (t.length >= 4 && hay.includes(t));
          if (!hit) continue;
          if (GENERIC_QUOTA_TOKENS.has(t)) genHits++;
          else specHits++;
        }
        if (specHits >= 1) score = specHits * 20 + genHits * 2;
      }
      if (score > bestScore) {
        bestScore = score;
        best = it;
      }
    }
    if (!best) return null;
    const rem = Math.max(0, Math.min(100, Number(best.remaining) || 0));
    return { rem, cls: rem <= 10 ? 'low' : rem <= 30 ? 'warn' : 'ok' };
  }

  /* ===== Session Overview Panel (MIT Original) ===== */
  const FILE_PATH_RE = /(?:^|[\s`"'(（\[])((?:src|tools|docs|app|lib|pkg|cmd|tests?)\/[A-Za-z0-9_.\-\/]+\.[A-Za-z0-9]{1,8}|[A-Za-z0-9_.-]+\.(?:java|js|mjs|ts|tsx|css|html|json|md|py|sh|kt|go|rs|xml|yml|yaml|toml))(?=$|[\s`"')）\].,:;!?])/g;
  const CODE_BLOCK_RE = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;

  function collectOverview() {
    const msgs = Array.isArray(state?.messages) ? state.messages : [];
    const fileMap = new Map();
    const blocks = [];
    const tools = [];
    let userCount = 0, assistantCount = 0, chars = 0;
    msgs.forEach((m, idx) => {
      if (!m) return;
      const text = typeof m.text === 'string' ? m.text : '';
      chars += text.length;
      if (m.tool) {
        const label = (m.title || m.name || text.split('\n')[0] || '工具调用').trim().slice(0, 64);
        tools.push({ label, idx, status: m.pending ? '进行中' : '完成' });
        return;
      }
      if (m.role === 'user') userCount++;
      else if (m.role === 'assistant') assistantCount++;
      let fm;
      FILE_PATH_RE.lastIndex = 0;
      while ((fm = FILE_PATH_RE.exec(text)) !== null) {
        const fp = fm[1];
        if (!fp || fp.length > 96 || /^\d+\.\d+$/.test(fp)) continue;
        if (!fileMap.has(fp)) fileMap.set(fp, { path: fp, idx, count: 1 });
        else { const cur = fileMap.get(fp); cur.count++; cur.idx = idx; }
      }
      let cm;
      CODE_BLOCK_RE.lastIndex = 0;
      while ((cm = CODE_BLOCK_RE.exec(text)) !== null) {
        const lang = (cm[1] || 'text').toLowerCase();
        const body = cm[2] || '';
        const lines = body ? body.trimEnd().split('\n').length : 0;
        const firstLine = (body.trim().split('\n')[0] || '').slice(0, 48);
        blocks.push({ lang, lines, firstLine, idx });
      }
    });
    return {
      turns: Math.max(userCount, assistantCount),
      userCount,
      assistantCount,
      chars,
      files: [...fileMap.values()].slice(0, 24),
      blocks: blocks.slice(-16).reverse(),
      tools: tools.slice(-12).reverse(),
    };
  }

  function jumpToMessageIndex(idx) {
    closePanel();
    const nodes = $$('#feed .msg, .feed .msg');
    const target = nodes[idx];
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function openOverview() {
    ensureAuxSheets();
    showPanel('overviewSheet');
    renderOverviewSheet();
  }

  function renderOverviewSheet() {
    if (panel !== 'overviewSheet') return;
    const body = $('#overviewSheetBody');
    if (!body) return;
    const ov = collectOverview();
    const eng = typeof Picker !== 'undefined' ? Picker.label() : (state?.engine || 'Codex');
    const mod = typeof Picker !== 'undefined' ? Picker.title('model') : '';
    const cwd = state?.cwd || '/root';
    const filesHtml = ov.files.length
      ? ov.files.map(f => `<button class="ov-item" type="button" data-ov-jump="${f.idx}"><code>${esc(f.path)}</code><small>${f.count > 1 ? f.count + ' 次 · ' : ''}定位</small></button>`).join('')
      : '<div class="note">当前对话尚未提及或产出文件。</div>';
    const blocksHtml = ov.blocks.length
      ? ov.blocks.map(b => `<button class="ov-item" type="button" data-ov-jump="${b.idx}"><code>${esc(b.lang)} · ${esc(b.firstLine || '代码片段')}</code><small>${b.lines} 行</small></button>`).join('')
      : '<div class="note">当前对话暂无代码块。</div>';
    const toolsHtml = ov.tools.length
      ? `<div class="ov-section"><div class="ov-section-head"><b>工具与命令记录</b><span>${ov.tools.length} 条</span></div><div class="ov-list">${ov.tools.map(t =>
          `<button class="ov-item" type="button" data-ov-jump="${t.idx}"><code>${esc(t.label)}</code><small>${esc(t.status)}</small></button>`
        ).join('')}</div></div>`
      : '';
    body.innerHTML = `
      <div class="ov-metrics">
        <div class="ov-metric"><b>${ov.turns}</b><span>对话轮次</span></div>
        <div class="ov-metric"><b>${ov.files.length}</b><span>涉及文件</span></div>
        <div class="ov-metric"><b>${ov.blocks.length}</b><span>代码块</span></div>
      </div>
      <div class="ov-section">
        <div class="ov-section-head"><b>当前工作上下文</b><span>${esc(eng)}</span></div>
        <div class="note">${mod ? '模型：' + esc(mod) + ' · ' : ''}工作区：<code>${esc(cwd)}</code> · 共 ${ov.chars} 字</div>
        <div class="ov-actions">
          <button type="button" data-ov-go="git">Git 改动汇总</button>
          <button type="button" data-ov-go="files">项目文件</button>
          <button type="button" data-ov-go="export">导出对话</button>
        </div>
      </div>
      <div class="ov-section">
        <div class="ov-section-head"><b>产出与提及的文件</b><span>${ov.files.length} 项</span></div>
        <div class="ov-list">${filesHtml}</div>
      </div>
      <div class="ov-section">
        <div class="ov-section-head"><b>代码块清单</b><span>${ov.blocks.length} 项</span></div>
        <div class="ov-list">${blocksHtml}</div>
      </div>
      ${toolsHtml}
    `;
    body.onclick = e => {
      const jump = e.target.closest('[data-ov-jump]');
      if (jump) return jumpToMessageIndex(Number(jump.dataset.ovJump));
      const goBtn = e.target.closest('[data-ov-go]');
      if (goBtn && typeof Workbench !== 'undefined' && typeof Workbench.go === 'function') {
        Workbench.go(goBtn.dataset.ovGo);
      }
    };
  }

  /* ===== In-App Update Checker (Manual trigger only — zero automatic network calls) ===== */
  function parseSemver(v) {
    const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  }

  function compareSemver(a, b) {
    const pa = parseSemver(a), pb = parseSemver(b);
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    return 0;
  }

  function formatBytesMB(bytes) {
    const n = Number(bytes) || 0;
    if (!n) return '';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function extractSha256(body, filename) {
    if (!body) return '';
    const escName = String(filename || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escName) {
      const near = new RegExp(escName + '[\\s\\S]{0,160}?([a-f0-9]{64})', 'i').exec(body);
      if (near) return near[1];
    }
    const any = /\b([a-f0-9]{64})\b/i.exec(body);
    return any ? any[1] : '';
  }

  function normalizeRelease(raw) {
    const tag = String(raw?.tag_name || raw?.name || '').trim();
    const curVer = (typeof appInfo !== 'undefined' && appInfo?.version) ? appInfo.version : '0.0.0';
    const assets = Array.isArray(raw?.assets) ? raw.assets : [];
    const apks = assets.filter(a => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk'));
    const lite = apks.find(a => /lite/i.test(a.name)) || null;
    const full = apks.find(a => !/lite/i.test(a.name)) || null;
    const body = String(raw?.body || '').trim();
    return {
      tag,
      name: String(raw?.name || tag).trim(),
      htmlUrl: String(raw?.html_url || REPO_RELEASES_URL),
      publishedAt: raw?.published_at ? String(raw.published_at).slice(0, 10) : '',
      notes: body.slice(0, 900),
      curVer,
      hasUpdate: !!tag && compareSemver(tag, curVer) > 0,
      lite: lite ? {
        name: lite.name,
        size: formatBytesMB(lite.size),
        url: lite.browser_download_url || REPO_RELEASES_URL,
        sha256: extractSha256(body, lite.name),
      } : null,
      full: full ? {
        name: full.name,
        size: formatBytesMB(full.size),
        url: full.browser_download_url || REPO_RELEASES_URL,
        sha256: extractSha256(body, full.name),
      } : null,
    };
  }

  async function checkUpdates() {
    if (updateState.checking) return;
    updateState.checking = true;
    updateState.error = '';
    renderUpdateSheet();
    const fetcher = typeof window.__mossUpdateFetch === 'function' ? window.__mossUpdateFetch : window.fetch;
    if (typeof fetcher !== 'function') {
      updateState.checking = false;
      updateState.error = '当前环境不支持网络请求，请前往 GitHub Releases 手动查看。';
      renderUpdateSheet();
      return;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : 0;
    try {
      const resp = await fetcher(REPO_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!resp || !resp.ok) throw new Error('HTTP ' + (resp ? resp.status : 'ERR'));
      const data = await resp.json();
      updateState.data = normalizeRelease(data);
      updateState.checkedAt = Date.now();
    } catch (err) {
      updateState.error = err?.name === 'AbortError'
        ? '检查更新超时，请确认网络连通 GitHub 后重试。'
        : '暂时无法连接 GitHub Releases，请稍后重试。';
    } finally {
      if (timer) clearTimeout(timer);
      updateState.checking = false;
      renderSummary();
      renderUpdateSheet();
    }
  }

  function openUpdater() {
    ensureAuxSheets();
    showPanel('updateSheet');
    renderUpdateSheet();
  }

  function renderUpdateSheet() {
    if (panel !== 'updateSheet') return;
    const body = $('#updateSheetBody');
    const btn = $('#updateCheckNow');
    const footNote = $('#updateSheetNote');
    if (!body) return;
    const curVer = (typeof appInfo !== 'undefined' && appInfo?.version) ? 'v' + appInfo.version : '本地预览';
    const curVc = (typeof appInfo !== 'undefined' && appInfo?.versionCode) ? ` · vc${appInfo.versionCode}` : '';
    if (btn) {
      btn.disabled = updateState.checking;
      btn.textContent = updateState.checking ? '检查中…' : (updateState.data ? '重新检查' : '立即检查更新');
    }
    if (footNote) {
      const clock = formatClock(updateState.checkedAt);
      footNote.textContent = clock ? `上次检查 ${clock} · 仅点击时联网` : '仅在点击按钮时请求 GitHub Releases';
    }
    let detailHtml = '<div class="note">点击下方「立即检查更新」获取最新正式版与约 4.3 MB 的 Lite 轻量升级包（保留已有 Ubuntu 运行时）。</div>';
    if (updateState.checking) {
      detailHtml = '<div class="mstat">正在向 GitHub Releases 查询最新版本…</div>';
    } else if (updateState.error) {
      detailHtml = `<div class="quota-err">${esc(updateState.error)}</div>`;
    } else if (updateState.data) {
      const d = updateState.data;
      const assets = [];
      if (d.lite) {
        assets.push(`<div class="upd-asset lite"><div class="upd-asset-info"><b>推荐 · ${esc(d.lite.name)}</b><small>${esc(d.lite.size || '约 4.3 MB')} · 老用户秒速覆盖升级</small></div><a class="upd-dl" href="${esc(d.lite.url)}" target="_blank" rel="noopener noreferrer">下载 Lite</a></div>`);
        if (d.lite.sha256) assets.push(`<div class="upd-sha">Lite SHA-256: ${esc(d.lite.sha256)}</div>`);
      }
      if (d.full) {
        assets.push(`<div class="upd-asset"><div class="upd-asset-info"><b>完整包 · ${esc(d.full.name)}</b><small>${esc(d.full.size || '含 Ubuntu rootfs')} · 首次安装本机编程</small></div><a class="upd-dl" href="${esc(d.full.url)}" target="_blank" rel="noopener noreferrer">下载完整包</a></div>`);
      }
      detailHtml = `
        <div class="upd-row">
          <b>最新正式版 ${esc(d.tag || d.name)}</b>
          <span class="upd-badge${d.hasUpdate ? ' new' : ''}">${d.hasUpdate ? '有新版本可升级' : '已是最新版本'}</span>
        </div>
        ${d.publishedAt ? `<div class="note">发布日期：${esc(d.publishedAt)}</div>` : ''}
        ${assets.join('')}
        ${d.notes ? `<div class="upd-notes">${esc(d.notes)}</div>` : ''}
      `;
    }
    body.innerHTML = `
      <div class="upd-card">
        <div class="upd-row"><b>当前安装版本</b><span class="upd-badge">${esc(curVer + curVc)}</span></div>
        ${detailHtml}
      </div>
    `;
  }

  /* ===== Sandbox HTML / SVG Preview Plugin (Opt-in MIT, Strict CSP, Zero Network) ===== */
  const SANDBOX_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;">`;

  function detectPreviewableBlock(block) {
    if (!block) return null;
    const codeEl = block.querySelector('pre code, code');
    const raw = (codeEl?.textContent || '').trim();
    if (!raw) return null;
    const bar = block.querySelector('.bar');
    const langNode = bar ? (bar.querySelector('span, b') || bar.firstChild) : null;
    const langText = ((langNode?.textContent || '') + ' ' + (codeEl?.className || '')).toLowerCase();
    const isSvg = /^<svg\b/i.test(raw) || /\bsvg\b/.test(langText);
    const isHtml = /^(?:<!doctype\s+html|<html\b|<body\b|<div\b|<canvas\b|<style\b)/i.test(raw) || /\bhtml?\b/.test(langText);
    if (!isSvg && !isHtml) return null;
    return { kind: isSvg ? 'svg' : 'html', code: raw };
  }

  function buildSandboxSrcdoc(kind, code, dark) {
    const bg = dark ? '#0d111a' : '#ffffff';
    const fg = dark ? '#e6ecff' : '#141824';
    if (kind === 'svg' && !/<html\b/i.test(code)) {
      return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${SANDBOX_CSP}<style>html,body{margin:0;height:100%;display:grid;place-items:center;background:${bg};color:${fg}}svg{max-width:100%;max-height:100%;height:auto}</style></head><body>${code}</body></html>`;
    }
    if (/<head\b[^>]*>/i.test(code)) {
      return code.replace(/<head\b[^>]*>/i, m => `${m}${SANDBOX_CSP}`);
    }
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${SANDBOX_CSP}<style>body{margin:12px;font-family:system-ui,sans-serif;background:${bg};color:${fg}}</style></head><body>${code}</body></html>`;
  }

  function openSandbox(kind, code) {
    ensureAuxSheets();
    sandboxState.kind = kind === 'svg' ? 'svg' : 'html';
    sandboxState.code = String(code || '');
    sandboxState.dark = document.documentElement?.dataset?.theme === 'dark';
    showPanel('sandboxSheet');
    renderSandboxSheet();
  }

  function renderSandboxSheet() {
    if (panel !== 'sandboxSheet') return;
    const title = $('#sandboxSheetTitle');
    const frame = ensureSandboxFrame();
    const themeBtn = $('#sandboxToggleTheme');
    if (title) title.textContent = sandboxState.kind === 'svg' ? 'SVG 沙盒预览' : 'HTML 沙盒预览';
    if (themeBtn) themeBtn.textContent = sandboxState.dark ? '浅色画布' : '深色画布';
    if (frame) {
      frame.dataset.dark = String(sandboxState.dark);
      frame.setAttribute('srcdoc', buildSandboxSrcdoc(sandboxState.kind, sandboxState.code, sandboxState.dark));
    }
  }

  function ensureSandboxFrame() {
    const sheet = $('#sandboxSheet');
    if (!sheet) return null;
    let frame = $('#sandboxFrame');
    if (!frame) {
      frame = document.createElement('iframe');
      frame.id = 'sandboxFrame';
      frame.className = 'sandbox-frame';
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('title', '代码沙盒预览');
      const foot = sheet.querySelector('.effort-sheet-foot');
      sheet.insertBefore(frame, foot || null);
    }
    return frame;
  }

  function scanSandboxBlocks() {
    if (!isEnabled('sandboxPreview')) {
      document.querySelectorAll('.sandbox-open-btn').forEach(b => b.remove());
      return;
    }
    const feed = document.querySelector('.feed');
    if (!feed) return;
    feed.querySelectorAll('.code').forEach(block => {
      const bar = block.querySelector('.bar');
      if (!bar || bar.querySelector('.sandbox-open-btn')) return;
      const info = detectPreviewableBlock(block);
      if (!info) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sandbox-open-btn';
      btn.textContent = '预览';
      btn.onclick = e => {
        e.stopPropagation();
        const latest = detectPreviewableBlock(block) || info;
        openSandbox(latest.kind, latest.code);
      };
      bar.appendChild(btn);
    });
  }

  function syncSandboxObserver() {
    if (sandboxState.observer) {
      sandboxState.observer.disconnect();
      sandboxState.observer = null;
    }
    if (!isEnabled('sandboxPreview')) {
      scanSandboxBlocks();
      return;
    }
    scanSandboxBlocks();
    const feed = document.querySelector('.feed');
    if (!feed || typeof MutationObserver === 'undefined') return;
    sandboxState.observer = new MutationObserver(() => {
      if (sandboxState.raf) return;
      sandboxState.raf = requestAnimationFrame(() => {
        sandboxState.raf = 0;
        scanSandboxBlocks();
      });
    });
    sandboxState.observer.observe(feed, { childList: true, subtree: true });
  }

  /* ===== Schedules Automation Plugin (Opt-in MIT, Foreground Timer + Manual Trigger) ===== */
  function addSchedule(title, prompt, intervalMin) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) return null;
    const mins = Math.max(1, Math.min(1440, Number(intervalMin) || 30));
    const item = {
      id: 'sc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      title: String(title || '').trim() || cleanPrompt.slice(0, 18),
      prompt: cleanPrompt,
      intervalMin: mins,
      enabled: true,
      lastRunAt: 0,
    };
    schedules.unshift(item);
    saveSchedules();
    syncScheduleTimer();
    renderSummary();
    renderSchedulesSheet();
    return item;
  }

  function runScheduleTask(id, auto = false) {
    const task = schedules.find(s => s.id === id);
    if (!task) return false;
    const inp = $('#inp');
    const send = $('#btnSend');
    if (!inp) return false;
    if (auto && (ACP.phase !== 'ready' || state?.streaming || (send && send.disabled && !inp.value))) return false;
    task.lastRunAt = Date.now();
    saveSchedules();
    if (!auto && panel === 'schedulesSheet') closePanel();
    inp.value = task.prompt;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    if (send && !send.disabled) {
      send.click();
      if (typeof toast === 'function') toast((auto ? '定时触发：' : '已执行任务：') + task.title);
    } else if (!auto && typeof toast === 'function') {
      toast('已填入任务指令，请确认后发送');
    }
    renderSummary();
    return true;
  }

  function syncScheduleTimer() {
    if (schedTimer) { clearInterval(schedTimer); schedTimer = 0; }
    if (!isEnabled('schedules') || !schedules.some(s => s.enabled)) return;
    schedTimer = setInterval(() => {
      if (!isEnabled('schedules')) return syncScheduleTimer();
      const now = Date.now();
      for (const s of schedules) {
        if (!s.enabled) continue;
        const due = !s.lastRunAt || (now - s.lastRunAt >= s.intervalMin * 60 * 1000);
        if (due && runScheduleTask(s.id, true)) break;
      }
    }, 30000);
  }

  function openSchedules() {
    ensureAuxSheets();
    showPanel('schedulesSheet');
    renderSchedulesSheet();
  }

  function renderSchedulesSheet() {
    if (panel !== 'schedulesSheet') return;
    const body = $('#schedulesSheetBody');
    if (!body) return;
    const listHtml = schedules.length
      ? schedules.map(s => {
          const clock = formatClock(s.lastRunAt);
          return `<div class="sched-item" data-sched-id="${esc(s.id)}">
            <div class="sched-item-head">
              <b>${esc(s.title)}</b>
              <span class="upd-badge">${s.enabled ? `每 ${s.intervalMin} 分钟` : '已暂停'}</span>
            </div>
            <p>${esc(s.prompt)}</p>
            <div class="note">${clock ? `上次运行 ${clock}` : '尚未运行'}</div>
            <div class="sched-item-actions">
              <button type="button" class="primary" data-sched-run="${esc(s.id)}">立即运行</button>
              <button type="button" data-sched-toggle="${esc(s.id)}">${s.enabled ? '暂停' : '启用'}</button>
              <button type="button" class="danger" data-sched-del="${esc(s.id)}">删除</button>
            </div>
          </div>`;
        }).join('')
      : '<div class="note">暂无定时任务，可在上方添加常用巡检指令（如定期检查 git status 或构建状态）。</div>';
    body.innerHTML = `
      <div class="sched-form">
        <div class="sched-row">
          <input id="schedTitleInp" placeholder="任务名称（可选）" autocomplete="off">
          <select id="schedIntervalSel" aria-label="执行间隔">
            <option value="5">每 5 分钟</option>
            <option value="15">每 15 分钟</option>
            <option value="30" selected>每 30 分钟</option>
            <option value="60">每 60 分钟</option>
          </select>
        </div>
        <div class="sched-row">
          <input id="schedPromptInp" placeholder="输入要自动发送的指令…" autocomplete="off">
          <button type="button" class="action" id="schedAddBtn">添加</button>
        </div>
        <div class="note">定时任务在应用前台运行时自动触发，也可随时点「立即运行」手动发送。</div>
      </div>
      ${listHtml}
    `;
    const addBtn = $('#schedAddBtn');
    if (addBtn) addBtn.onclick = () => {
      const t = ($('#schedTitleInp')?.value || '').trim();
      const p = ($('#schedPromptInp')?.value || '').trim();
      const mins = Number($('#schedIntervalSel')?.value || 30);
      if (!p) return typeof toast === 'function' && toast('请输入指令内容');
      addSchedule(t, p, mins);
    };
    body.onclick = e => {
      const run = e.target.closest('[data-sched-run]');
      if (run) return runScheduleTask(run.dataset.schedRun, false);
      const tog = e.target.closest('[data-sched-toggle]');
      if (tog) {
        const s = schedules.find(x => x.id === tog.dataset.schedToggle);
        if (s) { s.enabled = !s.enabled; saveSchedules(); syncScheduleTimer(); renderSummary(); renderSchedulesSheet(); }
        return;
      }
      const del = e.target.closest('[data-sched-del]');
      if (del) {
        schedules = schedules.filter(x => x.id !== del.dataset.schedDel);
        saveSchedules(); syncScheduleTimer(); renderSummary(); renderSchedulesSheet();
      }
    };
  }

  function ensureAuxSheets() {
    if (!$('#modeSheet')) {
      const ms = document.createElement('section');
      ms.id = 'modeSheet';
      ms.className = 'sheet panel picker effort-sheet';
      ms.setAttribute('role', 'dialog');
      ms.setAttribute('aria-modal', 'true');
      ms.setAttribute('aria-labelledby', 'modeSheetTitle');
      ms.hidden = true;
      ms.innerHTML = `
        <div class="pick-head">
          <h2 id="modeSheetTitle">官方审查模式</h2>
          <button class="icon" id="modeSheetClose" aria-label="关闭审查模式">${icon('close')}</button>
        </div>
        <div id="modeSheetBody"></div>
        <div class="effort-sheet-foot" id="modeSheetFoot"></div>
      `;
      document.body.appendChild(ms);
      $('#modeSheetClose').onclick = closePanel;
    }
    if (!$('#overviewSheet')) {
      const ov = document.createElement('section');
      ov.id = 'overviewSheet';
      ov.className = 'sheet panel picker moss-aux-sheet';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.setAttribute('aria-labelledby', 'overviewSheetTitle');
      ov.hidden = true;
      ov.innerHTML = `
        <div class="pick-head">
          <h2 id="overviewSheetTitle">对话总览</h2>
          <button class="effort-head-link" id="overviewHeadPlugins" type="button">插件</button>
          <button class="icon" id="overviewSheetClose" aria-label="关闭对话总览">${icon('close')}</button>
        </div>
        <div id="overviewSheetBody" class="moss-aux-body"></div>
      `;
      document.body.appendChild(ov);
      $('#overviewSheetClose').onclick = closePanel;
      $('#overviewHeadPlugins').onclick = () => open();
    }
    if (!$('#updateSheet')) {
      const up = document.createElement('section');
      up.id = 'updateSheet';
      up.className = 'sheet panel picker moss-aux-sheet';
      up.setAttribute('role', 'dialog');
      up.setAttribute('aria-modal', 'true');
      up.setAttribute('aria-labelledby', 'updateSheetTitle');
      up.hidden = true;
      up.innerHTML = `
        <div class="pick-head">
          <h2 id="updateSheetTitle">检查更新</h2>
          <button class="icon" id="updateSheetClose" aria-label="关闭检查更新">${icon('close')}</button>
        </div>
        <div id="updateSheetBody" class="moss-aux-body"></div>
        <div class="upd-foot">
          <span class="note" id="updateSheetNote">仅在点击按钮时请求 GitHub Releases</span>
          <button class="action" id="updateCheckNow" type="button">立即检查更新</button>
        </div>
      `;
      document.body.appendChild(up);
      $('#updateSheetClose').onclick = closePanel;
      $('#updateCheckNow').onclick = checkUpdates;
    }
    if (!$('#sandboxSheet')) {
      const sb = document.createElement('section');
      sb.id = 'sandboxSheet';
      sb.className = 'sheet panel picker moss-aux-sheet';
      sb.setAttribute('role', 'dialog');
      sb.setAttribute('aria-modal', 'true');
      sb.setAttribute('aria-labelledby', 'sandboxSheetTitle');
      sb.hidden = true;
      sb.innerHTML = `
        <div class="pick-head">
          <h2 id="sandboxSheetTitle">沙盒预览</h2>
          <button class="effort-head-link" id="sandboxToggleTheme" type="button">深色画布</button>
          <button class="icon" id="sandboxSheetClose" aria-label="关闭沙盒预览">${icon('close')}</button>
        </div>
        <div class="effort-sheet-foot">隔离沙盒运行（禁止外网请求与原生桥接访问）</div>
      `;
      document.body.appendChild(sb);
      $('#sandboxSheetClose').onclick = closePanel;
      $('#sandboxToggleTheme').onclick = () => {
        sandboxState.dark = !sandboxState.dark;
        renderSandboxSheet();
      };
    }
    if (!$('#schedulesSheet')) {
      const sc = document.createElement('section');
      sc.id = 'schedulesSheet';
      sc.className = 'sheet panel picker moss-aux-sheet';
      sc.setAttribute('role', 'dialog');
      sc.setAttribute('aria-modal', 'true');
      sc.setAttribute('aria-labelledby', 'schedulesSheetTitle');
      sc.hidden = true;
      sc.innerHTML = `
        <div class="pick-head">
          <h2 id="schedulesSheetTitle">定时自动化任务</h2>
          <button class="effort-head-link" id="schedulesHeadPlugins" type="button">插件</button>
          <button class="icon" id="schedulesSheetClose" aria-label="关闭定时任务">${icon('close')}</button>
        </div>
        <div id="schedulesSheetBody" class="moss-aux-body"></div>
      `;
      document.body.appendChild(sc);
      $('#schedulesSheetClose').onclick = closePanel;
      $('#schedulesHeadPlugins').onclick = () => open();
    }
  }

  function injectAuxControls() {
    const comp = $('#composer');
    const att = $('#attachment');
    if (comp && !$('#btnMode')) {
      let ctx = $('#composerCtx');
      if (!ctx) {
        ctx = document.createElement('div');
        ctx.id = 'composerCtx';
        ctx.className = 'composer-ctx';
        if (att && att.parentElement === comp) comp.insertBefore(ctx, att);
        else comp.prepend(ctx);
      }
      const mBtn = document.createElement('button');
      mBtn.id = 'btnMode';
      mBtn.type = 'button';
      mBtn.className = 'mode-pill-btn';
      mBtn.setAttribute('aria-label', '官方审查模式');
      mBtn.setAttribute('aria-haspopup', 'dialog');
      mBtn.setAttribute('aria-controls', 'modeSheet');
      mBtn.hidden = true;
      mBtn.innerHTML = `<svg class="mode-shield" aria-hidden="true"><use href="#i-shield"/></svg><i class="mode-dot" aria-hidden="true"></i><span class="mode-kicker">权限 ·</span><span id="modePillLabel">默认</span><svg class="mode-chev" aria-hidden="true"><use href="#i-down"/></svg>`;
      mBtn.onclick = openModeSheet;
      ctx.appendChild(mBtn);
    }
    const qHead = $('#quotaSheet .pick-head');
    const qClose = $('#quotaSheetClose');
    if (qHead && qClose && !$('#quotaHeadPlugins')) {
      const btn = document.createElement('button');
      btn.id = 'quotaHeadPlugins';
      btn.type = 'button';
      btn.className = 'effort-head-link';
      btn.textContent = '插件';
      btn.onclick = () => open();
      qHead.insertBefore(btn, qClose);
    }
    const plRow = $('#btnPlugins');
    if (plRow && plRow.parentElement) {
      if (!$('#btnOverview')) {
        const ovRow = document.createElement('button');
        ovRow.className = 'row';
        ovRow.id = 'btnOverview';
        ovRow.innerHTML = `${icon('plan')}对话总览<span id="overviewSummary"></span>${icon('right')}`;
        ovRow.onclick = openOverview;
        plRow.insertAdjacentElement('afterend', ovRow);
      }
      if (!$('#btnSchedules')) {
        const scRow = document.createElement('button');
        scRow.className = 'row';
        scRow.id = 'btnSchedules';
        scRow.hidden = !isEnabled('schedules');
        scRow.innerHTML = `${icon('clock')}定时任务<span id="schedulesSummary"></span>${icon('right')}`;
        scRow.onclick = openSchedules;
        const anchor = $('#btnOverview') || plRow;
        anchor.insertAdjacentElement('afterend', scRow);
      }
      if (!$('#btnUpdateCheck')) {
        const upRow = document.createElement('button');
        upRow.className = 'row';
        upRow.id = 'btnUpdateCheck';
        upRow.innerHTML = `${icon('update')}检查更新<span id="updateCheckSummary">检查新版本</span>${icon('right')}`;
        upRow.onclick = openUpdater;
        const anchor = $('#btnSchedules') || $('#btnOverview') || plRow;
        anchor.insertAdjacentElement('afterend', upRow);
      }
    }
  }

  function refreshAll(fromPicker = false) {
    if (!ACP.configPending) {
      optimisticVal = '';
      optimisticMode = '';
    }
    renderSummary();
    renderQuotaPill();
    renderEffortPill();
    renderModePill();
    if (panel === 'quotaSheet') renderQuotaSheet();
    if (panel === 'effortSheet') renderEffortSheet();
    if (panel === 'modeSheet') renderModeSheet();
    if (panel === 'overviewSheet') renderOverviewSheet();
    if (panel === 'updateSheet') renderUpdateSheet();
    if (panel === 'schedulesSheet') renderSchedulesSheet();
    if (!fromPicker && typeof Picker !== 'undefined' && panel === 'modelPicker') Picker.refresh();
  }

  function bind() {
    syncToneFromPrefs(document.documentElement?.dataset?.tone || 'forest');
    injectAuxControls();
    ensureAuxSheets();
    wrapNativeStreaming();
    syncSandboxObserver();
    syncScheduleTimer();
    const qPill = $('#btnQuotaPill');
    if (qPill) qPill.onclick = openQuotaSheet;
    const qClose = $('#quotaSheetClose');
    if (qClose) qClose.onclick = closePanel;
    const qRef = $('#quotaSheetRefresh');
    if (qRef) qRef.onclick = () => { if (typeof queryOfficialQuota === 'function') queryOfficialQuota(); };
    const eBtn = $('#btnEffort');
    if (eBtn) eBtn.onclick = openEffortSheet;
    const eClose = $('#effortSheetClose');
    if (eClose) eClose.onclick = closePanel;
    const plBtn = $('#btnPlugins');
    if (plBtn) plBtn.onclick = open;
    refreshAll();
  }

  return {
    CATALOG, isEnabled, setEnabled, syncToneFromPrefs, countEnabled,
    open, renderCatalogHtml, groupAntigravityModels, resolveEffort,
    buildSliderHtml, syncSliderDom, wireSlider, renderEffortPill, openEffortSheet, renderEffortSheet,
    resolveOfficialModes, hasOfficialModes, officialModeLabel, renderModePill, openModeSheet, renderModeSheet,
    renderQuotaPill, openQuotaSheet, renderQuotaSheet, matchModelQuota,
    collectOverview, openOverview, renderOverviewSheet,
    compareSemver, checkUpdates, openUpdater, renderUpdateSheet,
    scanSandboxBlocks, openSandbox, buildSandboxSrcdoc,
    addSchedule, runScheduleTask, openSchedules, renderSchedulesSheet,
    needsThoughtTranslation, syncAllThoughtTranslateBars,
    refreshAll, bind,
  };
})();
