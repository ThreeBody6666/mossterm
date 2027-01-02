/* Local transcript and message formatting. No terminal output, tool bodies or login codes
 * are pulled from the terminal into chat storage. A transcript never stands in for an ACP session. */
// A queued draft is data, never authority to send. Activation lives only in the current page.
function promptParts(src = {}) {
  const paths = Array.isArray(src.refs) ? src.refs : [src.ref];
  const refs = [...new Set(paths.filter(s => typeof s === 'string' && s.startsWith('/') && s.length <= 4096 &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s)))].slice(0,9);
  const images = refs.filter(p => Array.isArray(src.images) && src.images.includes(p));
  return {refs, images, goal:typeof src.goal === 'string' ? src.goal.trim().slice(0,500) : '', plan:src.plan === true};
}
function attachmentPrompt(item) {
  if(!item.refs?.length)return '';
  return item.images?.length===item.refs.length?'请描述所附图片。':'请概述所附内容，先不要修改文件。';
}
function formatPrompt(item) {
  const {refs,images,goal,plan} = promptParts(item);
  const paths = refs.filter(p => !images.includes(p));
  return [goal && '本对话的目标：' + goal,
    plan && '请先只读分析并给出计划，等待我确认后再做修改。', item.text,
    paths.length && '引用的工作区路径：' + JSON.stringify(paths.length === 1 ? paths[0] : paths),
  ].filter(Boolean).join('\n\n');
}
// Build pairs only from complete turns in this text conversation. Imported transcripts,
// tool results, drafts, errors and interrupted answers are never used as implicit context.
function contextLimit(value) {
  return [0,4,12].includes(value)?value:12;
}
function directContext(messages,limit=12) {
  const turns=[];
  let length=0, limited=false;
  for (let i=messages.length-1;i>0;i--) {
    const a=messages[i], q=messages[i-1];
    if (a.role!=='assistant' || a.engine!=='direct' || a.art || a.tool || a.commentary || a.stopped || a.interrupted ||
        a.pending || a.streaming || a.error || !a.text || q.role!=='user' || !q.text ||
        q.refs?.length || q.images?.length || q.ref) continue;
    if (turns.length>=contextLimit(limit) || a.truncated || q.truncated) {limited=true;break;}
    const size=Array.from(q.text).length+Array.from(a.text).length;
    if (length+size>48000) {limited=true;break;}
    turns.push({q:q.text,a:a.text});
    length+=size;
    i--;
  }
  return {turns:turns.reverse(),length,limited};
}
function directHistory(messages,limit) { return directContext(messages,limit).turns; }
const Conversations = (() => {
  const prefix = 'codex.chat.v2.';
  const limit = 40;
  const maxLength = 120000;
  const maxTotal = 1800000;
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id);
  const text = s => typeof s === 'string' ? s : '';
  // Legacy transcripts used Codex. A session may never inherit another engine's options.
  function route({engine='codex',channel='',restricted,channelModel=''}) {
    if (channel && !validId(channel)) return null;
    if (typeof channelModel!=='string' || (channelModel && (!channel || !/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,139}$/.test(channelModel)))) return null;
    if (engine==='direct') {
      if (!channel || !channelModel || restricted) return null;
    } else if (engine!=='codex' && (engine!=='antigravity' || channel || restricted)) return null;
    return {engine,channel:channel||'',channelModel,restricted:restricted===true};
  }
  function sameRoute(item,target) {
    // Older records have no per-conversation model and use their immutable channel default.
    return target.engine===item.engine && (item.channel||'')===target.channel &&
      (item.channelModel||'')===target.channelModel && !!item.restricted===target.restricted;
  }
  function snapshot(chat) {
    const target = route(chat);
    if (!target) return null;
    const messages = [];
    let left = maxLength;
    const draft = text(chat.draft).slice(0, 24000);
    const parts = promptParts(chat);
    const queue = Array.isArray(chat.queue) ? chat.queue.slice(0,8).filter(q => q && text(q.text).trim() && q.text.length <= 24000)
      .map(q => ({text:q.text, ...promptParts(q)})) : [];
    const origin = validId(chat.origin) ? chat.origin : '';
    left -= draft.length + JSON.stringify(queue).length + JSON.stringify(parts).length;
    let clipped = !!chat.clipped || draft !== (chat.draft || '');
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      if (left < 120 || messages.length >= 240) { clipped = true; break; }
      const src = chat.messages[i];
      const m = { role: src.role === 'user' ? 'user' : 'assistant' };
      if (src.tool) {
        // ACP titles can contain an entire command. Keep only the status on disk.
        m.tool = { name:'工具调用', status:src.tool.status, archived:true };
      } else {
        m.text = text(src.text);
        if (src.truncated) m.truncated=true;
        if (m.text.length > left) {
          let start=m.text.length-left;
          if (/[\uDC00-\uDFFF]/.test(m.text[start])) start++;
          m.text = '…' + m.text.slice(start); m.truncated = clipped = true;
        }
        if (m.role === 'user' && (src.ref || src.refs?.length || src.goal || src.plan)) Object.assign(m,promptParts(src));
        if (src.art && typeof src.art==='string' && /^\/root\/generated_images\/[a-f0-9-]{36}\.(jpeg|png|webp)$/.test(src.art)) m.art=src.art;
        if (src.commentary) m.commentary = true;
        if (src.starred) m.starred = true;
        if (src.error) m.error = text(src.error).slice(0, 900);
        if (src.auth === true) m.auth = true;
        if (src.stopped) m.stopped = text(src.stopped);
        if (src.pending || src.streaming) m.interrupted = true;
        if (src.interrupted) m.interrupted = true;
        if (m.interrupted && validId(src.turnId)) m.turnId = src.turnId;
        if (src.model) m.model = text(src.model).slice(0, 140);
      }
      left -= JSON.stringify(m).length;
      messages.push(m);
    }
    return { id:chat.id, sid:validId(chat.sid) ? chat.sid : '', draft, cwd:text(chat.cwd) || '/root',
      ...target, ...parts, ref:parts.refs[0] || '', queue, origin, historyLimit:contextLimit(chat.historyLimit), messages:messages.reverse(), clipped };
  }

  function open(storage, legacy, warn, channelName=()=>null) {
    let index = { items:[], active:'', cwd:'', ...route({}), folders:[] };
    const validFolder = s=>typeof s==='string' && s.trim()===s && s.length>0 && s.length<=36 && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s);
    let failed = false;
    function failedToSave() {
      if (!failed) warn('本地存储不可用，本次对话可能无法保存');
      failed = true;
    }
    // Storage has no multi-key transaction. Keep the exact old value until both writes
    // succeed. If storage becomes unavailable even for rollback, retry before the next edit.
    let undo = null;
    function put(key, raw) {
      if (raw == null) storage.removeItem(prefix + key);
      else storage.setItem(prefix + key, raw);
    }
    function stage(key, raw) {
      const previous = storage.getItem(prefix + key);
      put(key, raw);
      undo = { key, raw:previous };
    }
    function rollback() {
      if (!undo) return;
      put(undo.key, undo.raw);
      undo = null;
    }
    function commit(changes, id, body) {
      const next = { ...index, ...changes };
      try {
        rollback();
        const raw = JSON.stringify(next);
        if (!id) put('index', raw);
        else if (body === null) {
          // Keep the transcript intact until the removal is listed in the index.
          stage('index', raw);
          put(id, null);
        } else {
          stage(id, body);
          put('index', raw);
        }
        undo = null;
        index = next;
        failed = false;
        return true;
      } catch (_) {
        try { rollback(); } catch (_) { /* Keep undo until storage recovers. */ }
        failedToSave();
        return false;
      }
    }
    function read(key) {
      try { return JSON.parse((undo?.key === key ? undo.raw : storage.getItem(prefix + key)) || 'null'); }
      catch (_) { failedToSave(); return undefined; }
    }
    // Missing storage and an unreadable index are different. Never overwrite existing
    // history with an empty list just because the WebView could not read it at startup.
    let loaded = false;
    function loadIndex() {
      if (loaded) return true;
      const saved = read('index');
      if (saved === undefined) return false;
      if (Array.isArray(saved?.items)) {
        index.items = saved.items.filter(e => validId(e?.id) && e.id !== 'index' && typeof e.title === 'string').slice(0, limit);
        index.active = validId(saved.active) ? saved.active : '';
        index.cwd = text(saved.cwd);
        Object.assign(index,route(saved));
        if (Array.isArray(saved.folders)) index.folders=[...new Set(saved.folders.filter(validFolder))].slice(0,30);
        for (const item of index.items) {
          if (item.engine===undefined) item.engine='codex';
          if (!index.folders.includes(item.folder)) item.folder='';
        }
      } else if (Array.isArray(legacy)) {
        // Older builds stored only a title. Don't invent a recoverable conversation.
        index.items = legacy.filter(s => s && text(s.title)).slice(0,limit).map((s,i) => ({
          id: 'old-' + i, title: s.title.slice(0,80), engine:'codex', legacy:true, updated:Number(s.id) || 0,
        }));
      }
      loaded = true;
      return true;
    }
    loadIndex();
    // Folder edits are metadata-only. Do not touch the backing transcripts, project paths or remote IDs.
    function organize(folders,items) {
      return commit({folders,items});
    }
    function updateItem(id, changes) {
      if (!loadIndex()) return false;
      const item = index.items.find(e => e.id === id);
      if (!item) return false;
      const items = index.items.map(e => e === item ? {...e,...changes} : e);
      if (!commit({items})) return false;
      // The open management sheet still holds a reference to this row.
      Object.assign(item, changes);
      return true;
    }
    function erase(id) {
      try { storage.removeItem(prefix + id); }
      catch (_) { failedToSave(); }
    }
    return {
      get items() { loadIndex(); return index.items; },
      get active() { loadIndex(); return index.active; },
      get cwd() { loadIndex(); return index.cwd; },
      get engine() { loadIndex(); return index.engine; },
      get channel() { loadIndex(); return index.channel; },
      get channelModel() { loadIndex(); return index.channelModel; },
      get restricted() { loadIndex(); return index.restricted; },
      get folders() { loadIndex(); return index.folders.slice(); },
      folder(old,name) {
        if (!loadIndex()) return false;
        if (old===name || (old && !index.folders.includes(old))) return false;
        if (name && (!validFolder(name) || index.folders.includes(name) || (!old && index.folders.length>=30))) return false;
        if (!old) return !!name && organize([...index.folders,name],index.items);
        return organize(index.folders.map(f=>f===old?name:f).filter(Boolean),
          index.items.map(item=>item.folder===old?{...item,folder:name}:item));
      },
      move(ids,folder) {
        if (!loadIndex()) return false;
        if (!Array.isArray(ids) || !ids.length || (folder!=='' && !index.folders.includes(folder))) return false;
        const target=new Set(ids);
        if (index.items.filter(item=>target.has(item.id)).length!==target.size) return false;
        return organize(index.folders,index.items.map(item=>target.has(item.id)?{...item,folder}:item));
      },
      activate(id, cwd, channel, restricted, engine, channelModel) {
        if (!loadIndex()) return false;
        const item = id && index.items.find(e => e.id===id);
        const defaults = item || index;
        const target = route({engine:engine ?? defaults.engine,channel:channel ?? defaults.channel,restricted:restricted ?? defaults.restricted,
          channelModel:channelModel ?? (channel==null || channel===defaults.channel ? defaults.channelModel : '')});
        if (!target || (item && !sameRoute(item,target))) return false;
        return commit({active:id,cwd:cwd ?? defaults.cwd ?? index.cwd,...target});
      },
      read(id) {
        if (!loadIndex()) return null;
        const meta = index.items.find(e => e.id === id);
        if (!meta || meta.legacy) return null;
        const chat = read(id);
        if (!chat || chat.id !== id || !Array.isArray(chat.messages)) return null;
        const data = snapshot({ ...chat, messages:chat.messages.filter(m => m && (m.role === 'user' || m.role === 'assistant')) });
        if (!data || !sameRoute(meta,data)) return null;
        // A message can be selected for sharing while a different conversation is open.
        for (const message of data.messages) if (message.role==='assistant') message.engine=data.engine;
        return { ...data, title:meta.title,folder:meta.folder || '' };
      },
      save(chat) {
        if (!validId(chat.id) || chat.id === 'index' || !loadIndex()) return false;
        const snap = snapshot(chat);
        const prior = index.items.find(m => m.id === chat.id);
        if (!snap || (prior && !sameRoute(prior,snap))) return false;
        const body = JSON.stringify(snap);
        const user = chat.messages.find(m => m.role === 'user');
        const short = s => text(s).replace(/\s+/g, ' ').trim().slice(0, 64);
        const meta = { id:chat.id, title:text(chat.title).slice(0,80) || short(user?.text) || short(chat.draft) || short(snap.goal) || '草稿',
          folder:prior ? prior.folder || '' : index.folders.includes(chat.folder) ? chat.folder : '',engine:snap.engine,restricted:snap.restricted,
          pinned:!!prior?.pinned, archived:!!prior?.archived, stars:snap.messages.filter(m=>m.starred).length,channel:snap.channel,channelModel:snap.channelModel,
          updated:Date.now(), size:body.length, draft:!chat.messages.length, cwd:snap.cwd,
          renamed:!!chat.title, clipped:snap.clipped };
        const other = index.items.filter(m => m.id !== chat.id).sort((a,b) => Number(!!b.pinned)-Number(!!a.pinned));
        let total = meta.size;
        const prune = [], items = [meta];
        for (const item of other) {
          const size = Number(item.size) || 0;
          if (items.length < limit && total + size <= maxTotal) { items.push(item); total += size; }
          else prune.push(item.id);
        }
        if (!commit({items,active:chat.id,cwd:snap.cwd,...route(snap)},chat.id,body)) return false;
        prune.forEach(erase);
        return true;
      },
      flag(id, key, value) {
        return ['pinned','archived'].includes(key) && updateItem(id,{[key]:!!value});
      },
      search(input, filter = 'all', folder = null, live = null) {
        if (!loadIndex()) return [];
        const q = String(input || '').trim().toLowerCase();
        const hits = [];
        for (const item of index.items) {
          if (folder!==null && (item.folder||'')!==folder) continue;
          if (!!item.archived !== (filter === 'archive') || (filter === 'drafts' && !item.draft) ||
              (filter === 'stars' && !item.stars)) continue;
          let excerpt = '', at = -1;
          if (q) {
            const data = !item.legacy && read(item.id);
            // The current page may show more messages than its clipped, on-disk snapshot.
            const msgs = item.id===live?.id && Array.isArray(live.messages) ? live.messages : Array.isArray(data?.messages) ? data.messages : [];
            for (let i = msgs.length; i >= 0; i--) {
              const raw = text(i === msgs.length ? data?.draft : msgs[i]?.text);
              const pos = raw.toLowerCase().indexOf(q);
              if (pos === -1) continue;
              at = i === msgs.length ? -1 : i;
              excerpt = (pos > 12 ? '…' : '') + raw.slice(Math.max(0,pos-12),pos+55).replace(/\s+/g,' ');
              break;
            }
            if (!excerpt && ![item.title,item.engine==='direct'?'纯聊天':item.cwd,item.folder,item.channelModel,
              item.channel && channelName(item.channel),data?.goal].some(x=>text(x).toLowerCase().includes(q))) continue;
          }
          hits.push({...item,excerpt,at});
        }
        return hits.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned) || b.updated-a.updated);
      },
      rename(id, title) {
        return !!title.trim() && updateItem(id,{title:title.trim().slice(0,80),renamed:true});
      },
      remove(id) {
        if (!loadIndex() || !index.items.some(e => e.id === id)) return false;
        const items = index.items.filter(e => e.id !== id);
        return commit({items, active:index.active === id ? '' : index.active},id,null);
      },
    };
  }
  return { open };
})();

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[c]);
}
function icon(name) { return `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`; }

// Never parse or embed raw HTML from the engine. Fence handling also works mid-stream.
const MD_MAX_DEPTH = 6;
const MD_ESCAPABLE = new Set(['\\', '`', '*', '[', ']', '|', '~', '>']);

function mdFindClosingTicks(memo, line, from, tickLen) {
  if (!memo.ticks) {
    const ticks = new Map();
    for (let i = 0; i < line.length;) {
      if (line[i] !== '`') { i++; continue; }
      let end = i;
      while (end < line.length && line[end] === '`') end++;
      const len = end - i;
      let list = ticks.get(len);
      if (!list) ticks.set(len, list = []);
      list.push(i);
      i = end;
    }
    memo.ticks = ticks;
  }
  const list = memo.ticks.get(tickLen);
  if (!list) return -1;
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < list.length ? list[lo] : -1;
}

function mdFindDelim(line, from, marker, memo) {
  const miss = memo.no[marker];
  if (miss !== undefined && from >= miss) return -1;
  const ch = marker[0];
  const mLen = marker.length;
  for (let j = from; j < line.length;) {
    const c = line[j];
    if (c === '\\' && j + 1 < line.length && MD_ESCAPABLE.has(line[j + 1])) {
      j += 2;
      continue;
    }
    if (c === '`') {
      let end = j;
      while (end < line.length && line[end] === '`') end++;
      const close = mdFindClosingTicks(memo, line, end, end - j);
      j = close !== -1 ? close + (end - j) : end;
      continue;
    }
    if (c === ch) {
      let end = j;
      while (end < line.length && line[end] === ch) end++;
      const runLen = end - j;
      if (j > from && !/\s/.test(line[j - 1])) {
        if (marker === '**' && runLen >= 2) {
          return runLen >= 3 && runLen % 2 === 1 ? end - 2 : j;
        }
        if (marker === '*' && (runLen === 1 || (runLen >= 3 && runLen % 2 === 1))) {
          return runLen >= 3 ? end - 1 : j;
        }
        if (marker === '~~' && runLen === mLen) {
          return j;
        }
      }
      j = end;
      continue;
    }
    j++;
  }
  memo.no[marker] = miss === undefined ? from : Math.min(miss, from);
  return -1;
}

function mdParseLink(line, start, memo, depth) {
  if (memo.noLink !== undefined && start >= memo.noLink) return null;
  const hint = line.indexOf('](', start + 1);
  if (hint < 0) {
    memo.noLink = start;
    return null;
  }
  if (hint - start > 257) return null;
  const labelEnd = Math.min(line.length, start + 1 + 256);
  let closeBracket = -1;
  for (let j = start + 1; j <= labelEnd; j++) {
    const c = line[j];
    if (c === '\\' && j + 1 < line.length && MD_ESCAPABLE.has(line[j + 1])) {
      j++;
      continue;
    }
    if (c === '`') {
      let end = j;
      while (end < line.length && line[end] === '`') end++;
      const close = mdFindClosingTicks(memo, line, end, end - j);
      j = (close !== -1 ? close + (end - j) : end) - 1;
      continue;
    }
    if (c === ']') {
      closeBracket = j;
      break;
    }
  }
  if (closeBracket <= start + 1 || line[closeBracket + 1] !== '(') return null;
  const uStart = closeBracket + 2;
  if (!/^https?:\/\//i.test(line.slice(uStart, uStart + 8))) return null;
  const protoEnd = line.indexOf('://', uStart) + 3;
  let parens = 0, uEnd = -1;
  for (let p = uStart; p < line.length; p++) {
    const c = line[p];
    if (c === '(') {
      if (parens === 0) parens = 1;
      else return null;
    } else if (c === ')') {
      if (parens === 1) parens = 0;
      else { uEnd = p; break; }
    } else if (/[\s<>"'\u0000-\u001f\u007f]/.test(c)) {
      return null;
    }
  }
  if (uEnd <= protoEnd || parens !== 0) return null;
  const label = line.slice(start + 1, closeBracket);
  const url = line.slice(uStart, uEnd);
  return {
    html: `<a rel="noreferrer noopener" href="${esc(url)}">${mdInline(label, false, depth + 1)}</a>`,
    next: uEnd + 1,
  };
}

function mdInline(line, allowLink = true, depth = 0) {
  const s = String(line || '');
  const len = s.length;
  const memo = { ticks: null, no: Object.create(null), noLink: undefined };
  let out = '', plainStart = 0, i = 0;
  const flush = end => {
    if (end > plainStart) out += esc(s.slice(plainStart, end));
  };
  while (i < len) {
    const c = s[i];
    if (c === '\\' && i + 1 < len && MD_ESCAPABLE.has(s[i + 1])) {
      flush(i);
      out += esc(s[i + 1]);
      i += 2;
      plainStart = i;
      continue;
    }
    if (c === '`') {
      let end = i;
      while (end < len && s[end] === '`') end++;
      const tickLen = end - i;
      const close = mdFindClosingTicks(memo, s, end, tickLen);
      flush(i);
      if (close !== -1) {
        let code = s.slice(end, close);
        if (code.length >= 2 && code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)) {
          code = code.slice(1, -1);
        }
        out += '<code>' + esc(code) + '</code>';
        i = close + tickLen;
      } else {
        out += esc(s.slice(i, end));
        i = end;
      }
      plainStart = i;
      continue;
    }
    if (c === '[' && allowLink && depth < MD_MAX_DEPTH) {
      const link = mdParseLink(s, i, memo, depth);
      if (link) {
        flush(i);
        out += link.html;
        i = link.next;
        plainStart = i;
        continue;
      }
    }
    if (c === '*' && depth < MD_MAX_DEPTH) {
      if (s[i + 1] === '*') {
        flush(i);
        const close = i + 2 < len && !/\s/.test(s[i + 2]) ? mdFindDelim(s, i + 2, '**', memo) : -1;
        if (close !== -1) {
          out += '<strong>' + mdInline(s.slice(i + 2, close), allowLink, depth + 1) + '</strong>';
          i = close + 2;
        } else {
          out += '**';
          i += 2;
        }
        plainStart = i;
        continue;
      }
      const close = i + 1 < len && !/\s/.test(s[i + 1]) ? mdFindDelim(s, i + 1, '*', memo) : -1;
      if (close !== -1) {
        flush(i);
        out += '<em>' + mdInline(s.slice(i + 1, close), allowLink, depth + 1) + '</em>';
        i = close + 1;
        plainStart = i;
        continue;
      }
    }
    if (c === '~' && s[i + 1] === '~' && depth < MD_MAX_DEPTH) {
      flush(i);
      const close = i + 2 < len && !/\s/.test(s[i + 2]) ? mdFindDelim(s, i + 2, '~~', memo) : -1;
      if (close !== -1) {
        out += '<del>' + mdInline(s.slice(i + 2, close), allowLink, depth + 1) + '</del>';
        i = close + 2;
      } else {
        out += '~~';
        i += 2;
      }
      plainStart = i;
      continue;
    }
    i++;
  }
  flush(len);
  return out;
}

function mdHasTablePipe(line) {
  const s = line.trim();
  if (!s || !s.includes('|')) return false;
  let inTick = 0;
  const memo = { ticks: null };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && (s[i + 1] === '|' || (!inTick && s[i + 1] === '\\'))) {
      i++;
      continue;
    }
    if (c === '`') {
      let end = i;
      while (end < s.length && s[end] === '`') end++;
      const runLen = end - i;
      if (inTick === 0) {
        if (mdFindClosingTicks(memo, s, end, runLen) !== -1) inTick = runLen;
      } else if (runLen === inTick) {
        inTick = 0;
      }
      i = end - 1;
      continue;
    }
    if (c === '|' && inTick === 0) return true;
  }
  return false;
}

function mdSplitTableRow(line) {
  const s = line.trim();
  if (!s) return [];
  const cells = [];
  let cur = '', i = 0, inTick = 0, hasOuterStart = false, lastUnescapedPipeEnd = false;
  const memo = { ticks: null };
  if (s[0] === '|') { hasOuterStart = true; i = 1; }
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      if (s[i + 1] === '|') {
        cur += '|';
        lastUnescapedPipeEnd = false;
        i += 2;
        continue;
      }
      if (!inTick && s[i + 1] === '\\') {
        cur += '\\\\';
        lastUnescapedPipeEnd = false;
        i += 2;
        continue;
      }
    }
    if (c === '`') {
      let end = i;
      while (end < s.length && s[end] === '`') end++;
      const runLen = end - i;
      if (inTick === 0) {
        if (mdFindClosingTicks(memo, s, end, runLen) !== -1) inTick = runLen;
      } else if (runLen === inTick) {
        inTick = 0;
      }
      cur += s.slice(i, end);
      lastUnescapedPipeEnd = false;
      i = end;
      continue;
    }
    if (c === '|' && inTick === 0) {
      cells.push(cur.trim());
      cur = '';
      lastUnescapedPipeEnd = true;
      i++;
      continue;
    }
    cur += c;
    lastUnescapedPipeEnd = false;
    i++;
  }
  if (!lastUnescapedPipeEnd) cells.push(cur.trim());
  if (hasOuterStart && cells.length === 1 && cells[0] === '' && !lastUnescapedPipeEnd) return [];
  return cells;
}

function mdTableAlign(headerLine, sepLine) {
  if (sepLine === undefined || !mdHasTablePipe(headerLine) || !mdHasTablePipe(sepLine)) return null;
  const head = mdSplitTableRow(headerLine);
  const sep = mdSplitTableRow(sepLine);
  if (!head.length || head.length !== sep.length) return null;
  const aligns = [];
  for (const cell of sep) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) aligns.push('center');
    else if (cell.endsWith(':')) aligns.push('right');
    else if (cell.startsWith(':')) aligns.push('left');
    else aligns.push('');
  }
  return { head, aligns };
}

function mdFenceOpen(line) {
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  if (m[1][0] === '`' && m[2].includes('`')) return null;
  return { char: m[1][0], len: m[1].length, lang: m[2].trim().split(/\s+/)[0].slice(0, 32) || '代码' };
}

function mdFenceClose(line, open) {
  const m = line.match(/^\s{0,3}(`+|~+)\s*$/);
  return !!m && m[1][0] === open.char && m[1].length >= open.len;
}

function mdIndent(line) {
  let cols = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === ' ') cols++;
    else if (line[i] === '\t') cols += 2;
    else break;
  }
  return cols;
}

function mdStripIndent(line, cols) {
  let used = 0, i = 0;
  while (i < line.length && used < cols) {
    if (line[i] === ' ') { used++; i++; }
    else if (line[i] === '\t') { used += 2; i++; }
    else break;
  }
  return line.slice(i);
}

function mdHeading(line) {
  const m = line.match(/^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
  return m ? { level: m[1].length, text: m[2] } : null;
}

function mdIsRule(line) {
  return /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function mdIsQuote(line) {
  return /^\s{0,3}>/.test(line);
}

function mdStripQuote(line) {
  return line.replace(/^\s{0,3}>\s?/, '');
}

function mdParseListItem(line) {
  const m = line.match(/^([ \t]*)([-+*]|\d+[.)])[ \t]+(.*)$/);
  if (!m) return null;
  const indent = mdIndent(m[1]);
  const ord = /^\d/.test(m[2]);
  const body = m[3];
  const tm = body.match(/^\[([ xX])\](?:\s+(.*)|\s*)$/);
  if (tm) return { indent, ord, task: tm[1] !== ' ', text: tm[2] || '' };
  return { indent, ord, task: null, text: body };
}

function mdRenderTable(tbl, lines, start) {
  const colCount = tbl.head.length;
  const renderRow = (cells, tag) => {
    let html = '<tr>';
    for (let c = 0; c < colCount; c++) {
      const align = tbl.aligns[c];
      const attr = align ? ` style="text-align:${align}"` : '';
      html += `<${tag}${attr}>${mdInline(c < cells.length ? cells[c] : '')}</${tag}>`;
    }
    return html + '</tr>';
  };
  const head = renderRow(tbl.head, 'th');
  const body = [];
  let i = start;
  while (i < lines.length) {
    const cur = lines[i];
    if (!cur.trim() || mdFenceOpen(cur) || mdHeading(cur) || mdIsQuote(cur) || mdIsRule(cur) || !mdHasTablePipe(cur)) break;
    body.push(renderRow(mdSplitTableRow(cur), 'td'));
    i++;
  }
  return { html: `<div class="table-scroll"><table><thead>${head}</thead><tbody>${body.join('')}</tbody></table></div>`, next: i };
}

function mdRenderList(lines, start, depth) {
  const first = mdParseListItem(lines[start]);
  const baseIndent = first.indent;
  const ord = first.ord;
  const isTask = first.task !== null;
  const tag = ord ? 'ol' : 'ul';
  const items = [];
  let i = start;
  while (i < lines.length && lines[i].trim()) {
    const item = mdParseListItem(lines[i]);
    if (!item || item.indent !== baseIndent || item.ord !== ord || (item.task !== null) !== isTask) break;
    i++;
    const childLines = [];
    while (i < lines.length && lines[i].trim() && mdIndent(lines[i]) > baseIndent) {
      childLines.push(lines[i++]);
    }
    let childHtml = '';
    if (childLines.length) {
      let minCols = Infinity;
      for (const cl of childLines) minCols = Math.min(minCols, mdIndent(cl));
      const stripped = childLines.map(cl => mdStripIndent(cl, minCols));
      if (depth >= MD_MAX_DEPTH) {
        childHtml = '<br>' + stripped.map(s => mdInline(s)).join('<br>');
      } else {
        childHtml = mdBlocks(stripped, depth + 1);
      }
    }
    if (isTask) {
      const done = item.task;
      const checked = done ? ' checked' : '';
      const label = done ? '已完成' : '未完成';
      items.push(`<li class="task-item${done ? ' done' : ''}"><input class="task-box" type="checkbox"${checked} disabled aria-label="${label}"><span class="task-text">${mdInline(item.text)}</span>${childHtml}</li>`);
    } else {
      items.push(`<li>${mdInline(item.text)}${childHtml}</li>`);
    }
  }
  return { html: `<${tag}${isTask ? ' class="task-list"' : ''}>${items.join('')}</${tag}>`, next: i };
}

function mdBlocks(lines, depth, starts, offset = 0) {
  if (depth > MD_MAX_DEPTH) {
    const text = lines.filter(s => s.trim()).map(s => mdInline(s)).join('<br>');
    return text ? '<p>' + text + '</p>' : '';
  }
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (starts) starts.push(i + offset);
    const f = mdFenceOpen(line);
    if (f) {
      const code = [];
      i++;
      while (i < lines.length && !mdFenceClose(lines[i], f)) code.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push(`<div class="code"><div class="bar"><span>${esc(f.lang)}</span><button data-action="wrapCode" aria-label="自动换行" aria-pressed="false">${icon('wrap')}</button><button data-action="saveCode" aria-label="另存为项目文件">${icon('file')}另存</button><button data-action="code">${icon('copy')}复制</button></div><pre><code>${esc(code.join('\n'))}</code></pre></div>`);
      continue;
    }
    const h = mdHeading(line);
    if (h) {
      const tag = h.level > 2 ? 'h4' : 'h3';
      blocks.push(`<${tag}>${mdInline(h.text)}</${tag}>`);
      i++;
      continue;
    }
    const tbl = mdTableAlign(line, lines[i + 1]);
    if (tbl) {
      const rendered = mdRenderTable(tbl, lines, i + 2);
      blocks.push(rendered.html);
      i = rendered.next;
      continue;
    }
    if (mdIsRule(line)) {
      blocks.push('<hr>');
      i++;
      continue;
    }
    if (mdParseListItem(line)) {
      const rendered = mdRenderList(lines, i, depth);
      blocks.push(rendered.html);
      i = rendered.next;
      continue;
    }
    if (mdIsQuote(line)) {
      const inner = [];
      while (i < lines.length && mdIsQuote(lines[i])) inner.push(mdStripQuote(lines[i++]));
      if (depth >= MD_MAX_DEPTH) {
        const content = inner.filter(s => s.trim()).map(s => mdInline(s)).join('<br>');
        blocks.push('<blockquote>' + (content ? '<p>' + content + '</p>' : '') + '</blockquote>');
      } else {
        blocks.push('<blockquote>' + mdBlocks(inner, depth + 1) + '</blockquote>');
      }
      continue;
    }
    const text = [mdInline(line)];
    i++;
    while (i < lines.length && lines[i].trim() && !mdFenceOpen(lines[i]) && !mdHeading(lines[i]) &&
           !mdIsQuote(lines[i]) && !mdTableAlign(lines[i], lines[i + 1]) &&
           !mdIsRule(lines[i]) && !mdParseListItem(lines[i])) {
      text.push(mdInline(lines[i++]));
    }
    blocks.push('<p>' + text.join('<br>') + '</p>');
  }
  return starts ? blocks : blocks.join('');
}

// A trailing table separator can reinterpret the preceding line. Reparse the
// last two blocks together, keeping earlier, already escaped markup intact.
function streamMarkdown(raw, previous) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const keep = previous && text.startsWith(previous.text) ? Math.max(0, previous.starts.length - 2) : 0;
  const from = keep ? previous.starts[keep] : 0;
  const starts = keep ? previous.starts.slice(0,keep) : [];
  const blocks = keep ? previous.blocks.slice(0,keep) : [];
  const tail = mdBlocks(lines.slice(from), 0, starts, from);
  return {text, starts, blocks:blocks.concat(tail), keep};
}

function md(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  if (!text) return '';
  return mdBlocks(text.split('\n'), 0);
}
