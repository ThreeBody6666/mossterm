/* MossTerm Modular Plugin Center, Antigravity Effort Slider & Quota Vial.
 * 100% original MIT code — zero overhead when a plugin is toggled off. */
const Plugins = (() => {
  const KEY = 'mossterm.plugins.v1';
  const CATALOG = [
    {
      id: 'effortSlider',
      name: 'Antigravity 思考强度滑条',
      scope: 'Antigravity 插件',
      defaultOn: true,
      desc: '自动聚合 Antigravity 的 Low / Medium / High / XHigh 模型变体为单行，在模型列表与输入框提供触感刻度滑条；关闭后立即还原原生列表。',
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
    ultra: { label: 'Ultra', en: '', desc: '旗舰推理深度 + 自动任务委派' },
    persistent: { label: 'Persistent', en: '', desc: '持续专注，适合超长周期任务' },
  };

  let flags = loadFlags();
  let optimisticVal = '';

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

  function isEnabled(id) {
    if (id === 'prismTheme') return document.documentElement.dataset.tone === 'prism' || !!flags.prismTheme;
    return !!flags[id];
  }

  function setEnabled(id, next) {
    const on = !!next;
    flags[id] = on;
    saveFlags();
    if (id === 'prismTheme' && typeof Workbench !== 'undefined' && typeof Workbench.setTone === 'function') {
      Workbench.setTone(on ? 'prism' : 'forest');
    }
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

  /* ===== Antigravity Model Variant Grouping & Effort Slider Logic ===== */
  const VARIANT_RE = /^(.*?)\s*[\(\[（]\s*(minimal|low|medium|med|high|xhigh|extra\s*high|max)\s*[\)\]）]\s*$/i;
  const SLUG_RE = /^(.*?)[-_](minimal|low|medium|high|xhigh|max)$/i;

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

  /**
   * For Antigravity with effortSlider plugin ON, collapse multi-tier model variants
   * (e.g. "Gemini Neon (Low/Medium/High/XHigh)") into clean base-model rows.
   */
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

  /**
   * Resolve active effort descriptor for the current engine:
   * - kind: 'config' (sets reasoning_effort/thought_level), 'variant' (sets model variant), 'locked' (Antigravity single-tier model), or 'none'
   */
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
    optimisticVal = value;
    if (info.kind === 'variant') setConfig('model', value);
    else if (info.kind === 'config') setConfig('reasoning_effort', value);
    try { if (navigator.vibrate) navigator.vibrate(8); } catch (_) {}
  }

  function thumbLeftCss(pct) {
    return `calc(10px + (100% - 20px) * ${pct} / 100)`;
  }

  function buildSliderHtml(info, idPrefix, disabled) {
    if (info.kind === 'locked') {
      return `<div class="prism-locked"><span><b>${esc(info.baseName || '当前模型')}</b> · 固定调度档位</span><span>自动</span></div>`;
    }
    const idx = Math.max(0, info.steps.findIndex(s => s.value === info.current?.value));
    const max = Math.max(1, info.steps.length - 1);
    const pct = info.steps.length > 1 ? Math.round((idx / max) * 100) : 100;
    const cur = info.steps[idx] || info.steps[0];
    const pendingTag = ACP.configPending ? ' · 应用中' : '';
    return `<div class="prism-slider-wrap" data-tier="${esc(cur.tier)}" data-effort-kind="${esc(info.kind)}">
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

  function wireSlider(container, info) {
    if (!container || !info || !info.steps.length) return;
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
      body.innerHTML = buildSliderHtml(info, 'sheetEffort', disabled);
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
        applyStep(info, card.dataset.effortVal);
        closePanel();
      };
    }
    if (foot) foot.textContent = Picker.anti() ? '可在「扩展插件」开启滑条模式' : '即时生效于下一轮对话';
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
      btn.dataset.level = 'ok';
      if (fill) fill.style.height = '76%';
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
  }

  function matchModelQuota(modelName, modelVal) {
    if (!isEnabled('quotaVial')) return null;
    const q = currentQuotaData();
    const items = Array.isArray(q?.data?.items) ? q.data.items : [];
    if (!q?.data?.ok || !items.length) return null;
    const hay = (String(modelName || '') + ' ' + String(modelVal || '')).toLowerCase();
    for (const it of items) {
      const label = String(it.label || '').toLowerCase();
      if (!label) continue;
      const tokens = label.split(/[\s/_()-]+/).filter(t => t.length >= 3);
      if (hay.includes(label) || (tokens.length && tokens.some(t => hay.includes(t)))) {
        const rem = Math.max(0, Math.min(100, Number(it.remaining) || 0));
        return { rem, cls: rem <= 10 ? 'low' : rem <= 30 ? 'warn' : 'ok' };
      }
    }
    return null;
  }

  function refreshAll(fromPicker = false) {
    if (!ACP.configPending) optimisticVal = '';
    renderSummary();
    renderQuotaPill();
    renderEffortPill();
    if (panel === 'quotaSheet') renderQuotaSheet();
    if (panel === 'effortSheet') renderEffortSheet();
    if (!fromPicker && typeof Picker !== 'undefined' && panel === 'modelPicker') Picker.refresh();
  }

  function bind() {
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
    buildSliderHtml, wireSlider, renderEffortPill, openEffortSheet, renderEffortSheet,
    renderQuotaPill, openQuotaSheet, renderQuotaSheet, matchModelQuota, refreshAll, bind,
  };
})();
