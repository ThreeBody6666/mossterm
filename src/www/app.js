/* Codex Mobile. Keep local transcripts, native ACP context and live transport separate. */
const $ = (s, parent = document) => parent.querySelector(s);
const $$ = (s, parent = document) => [...parent.querySelectorAll(s)];
const hasBridge = typeof Codex !== 'undefined';
function json(s) { try { return JSON.parse(s) || {}; } catch (_) { return {}; } }
function nativeState() { try { return json(Codex.acpState()); } catch (_) { return {}; } }
function localId() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,12); }
const appInfo = { root:'/root' };
const ACP = { mode:'native', phase:'idle', status:'', queuedPrompt:null, options:[], modes:null, auth:'unknown', configPending:false };
const state = {
  messages:[], sessions:[], id:'', sid:'', title:'', cwd:'/root', clipped:false,
  refs:[], images:[], queue:[], goal:'', plan:false, origin:'', engine:'codex', channel:'', channelModel:'',folder:'',
  busy:false, stopping:false, restricted:false, job:null, acpMsg:null, acpTools:Object.create(null),
  resuming:false, readOnly:false, usage:null, historyLimit:12,
};
let store, files, panel = '', previousFocus, selectedId, toastT, draftT, checkpointT, cancelT, configT, httpBridge = null;
let firstOpen=true;
let conversationEpoch=0;
let stickBottom = true;
const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');
const preferences = {
  getItem(key) { return hasBridge ? Codex.prefs(key,null) : null; },
  setItem(key,value) { if (hasBridge) Codex.prefs(key,value); },
  removeItem(key) { if (hasBridge) Codex.prefs(key,''); },
};
let storage = preferences;
try { if (window.localStorage) storage = window.localStorage; } catch (_) {}

function boot() {
  if (hasBridge) {
    try { Object.assign(appInfo,json(Codex.info())); } catch (_) {}
    try {
      if (typeof Codex.windowInsets==='function') window.onWindowEdges(json(Codex.windowInsets()));
    } catch (_) { /* Older versions still use the viewport safe area. */ }
    if (!appInfo.root || typeof appInfo.root !== 'string') appInfo.root = '/root';
  }
  let theme = 'auto', legacy;
  try { legacy = json(preferences.getItem('sessions')); } catch (_) {}
  try { theme = storage.getItem('codex.theme') || theme; } catch (_) {}
  applyTheme(theme);
  selectProject(appInfo.root);
  $('#version').textContent = 'MossTerm' + (appInfo.version ? ' · ' + appInfo.version : '') +
    (appInfo.pkg?.endsWith('.preview') ? ' Preview' : '') + (appInfo.versionCode ? ' · vc' + appInfo.versionCode : '') +
    (hasBridge ? (appInfo.nativeAbi?' · '+appInfo.nativeAbi:' · Ubuntu ARM64') : ' · 浏览器预览');
  store = Conversations.open(storage,legacy,toast,id=>Workbench.profile(id)?.name);
  state.sessions = store.items;
  files = createBrowser();
  Workbench.bind();
  bindUI();
  const info = nativeState();
  const live = !info.closed && (info.busy || info.queued);
  const liveId = live && typeof info.localId === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(info.localId) ? info.localId : '';
  let saved = store.read(liveId || store.active);
  // An activity can be recreated after session/new, but before the first acp_ready reaches the page.
  // Never stop a live turn or attach its output to a different local transcript.
  if (live && saved && ((info.cwd || appInfo.root) !== saved.cwd ||
      (info.engine||'codex')!==saved.engine || (info.channel||'')!==saved.channel || !!info.restricted!==saved.restricted ||
      !matchesChannelModel(info,saved) ||
      (saved.sid && info.sessionId && saved.sid !== info.sessionId) ||
      (!liveId && !(saved.sid && saved.sid === info.sessionId) && !(info.queued && saved.messages.some(m => m.interrupted))))) saved = null;
  if (saved) restore(saved, info);
  else {
    const cwd = live ? info.cwd : store.cwd || info.cwd;
    state.engine = (live?info.engine:store.engine) || 'codex';
    state.channel = live ? info.channel||'' : store.channel;
    state.channelModel = live ? info.channelModel||'' : store.channelModel||'';
    state.restricted = live ? !!info.restricted : store.restricted;
    if (cwd) selectProject(cwd);
    if (live) {
      if (liveId && !store.items.some(chat => chat.id === liveId)) state.id = liveId;
      state.sid = info.sessionId || '';
      const last = {role:'assistant', engine:state.engine, text:'', interrupted:true, turnId:info.turnId};
      state.messages.push(last);
      if (!recoverReply(info,last)) reattach(info);
      else saveCurrent();
    }
    render(); warmUp({reset:!live && (!!info.localId || !matchesProject(info))});
  }
  firstOpen=false;autosize(); updateSendState();
}

function applyTheme(value) {
  const choice = ['light','dark'].includes(value) ? value : 'auto';
  $('#theme').value = choice;
  const dark=typeof appInfo.systemDark==='boolean' ? appInfo.systemDark : systemDark?.matches;
  document.documentElement.dataset.theme = choice === 'auto' ? (dark ? 'dark' : 'light') : choice;
  syncChrome();
}
// The Android view and its scrim extend under the system icons. Only interactive
// content needs an inset. Use one source of pixels, even on WebViews with env().
let windowEdges;
function setEdgeMetrics() {
  if (!windowEdges) return;
  const scale=window.devicePixelRatio || 1;
  const style=document.documentElement.style;
  ['left','top','right','bottom'].forEach((side,i)=>{
    style.setProperty('--edge-'+side,Math.ceil(windowEdges[i]/scale)+'px');
  });
}
window.onWindowEdges = edges => {
  if (!Array.isArray(edges) || edges.length!==4 || !edges.every(v=>Number.isFinite(v) && v>=0)) return;
  if (windowEdges && edges.every((v,i)=>v===windowEdges[i])) return;
  windowEdges=edges.slice();
  setEdgeMetrics();
  if (window.__cmReady) {
    resetDrawerDrag();
    autosize();
    Picker.positionEffort();
    if (stickBottom && state.messages.length) scrollBottom();
  }
};
// These colors control icon contrast. The WebView paints both bar backgrounds,
// including different shades along the same edge and the transition between them.
let chromeFrame = 0;
function scheduleChrome() {
  if (!hasBridge || chromeFrame) return;
  chromeFrame = requestAnimationFrame(() => { chromeFrame = 0; syncChrome(); });
}
function syncChrome() {
  if (!hasBridge) return;
  try {
    const dark=document.documentElement.dataset.theme==='dark';
    if(typeof Codex.setChromeStyle!=='function') {Codex.setChromeTheme?.(dark);return;}
    const paper=getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
    const mix=(base,overlay,opacity)=>'#'+overlay.map((channel,i)=>Math.round(channel*opacity+
      parseInt(base.slice(1+2*i,3+2*i),16)*(1-opacity)).toString(16).padStart(2,'0')).join('');
    let top=paper,bottom=paper;
    if(panel && !(panel === 'modelPicker' && $('#modelPicker').classList.contains('quick-effort'))) {
      const sheet=$('#'+panel).classList.contains('sheet'), wide=innerWidth>=760;
      const shade=mix(paper,[8,30,26],87/255);
      if (panel==='drawer' || (wide && (sheet || innerHeight>440))) top=bottom=shade;
      else if(sheet)top=shade;
      else if(panel==='termwrap') top=bottom=getComputedStyle($('#termwrap')).getPropertyValue('--paper').trim();
    }
    if ($('#permission').open) {
      top=mix(top,[0,0,0],.20);bottom=mix(bottom,[0,0,0],.20);
    }
    Codex.setChromeStyle($('#theme').value==='auto'?'system':$('#theme').value,top,bottom);
  } catch (_) { /* Older shells keep their default window colors. */ }
}


/* A saved conversation can be opened for reading even when its ACP session is gone. */
function saveCurrent() {
  clearTimeout(draftT); clearTimeout(checkpointT); checkpointT = null;
  const draft = $('#inp').value;
  if (draft.length>24000) {toast('草稿超过 24,000 个字符，未保存。请先缩短或复制内容');return false;}
  if (!draft.trim() && !state.messages.length && !state.refs.length && !state.queue.length && !state.goal) {
    if (state.id && store.items.find(s => s.id === state.id)?.draft && !store.remove(state.id))return false;
    if (store.active && !store.activate(''))return false;
    state.id = '';
  } else {
    if (!state.id) state.id = localId();
    if (!store.save({ ...state, draft }))return false;
  }
  state.sessions = store.items;
  return true;
}
function scheduleDraft() {
  clearTimeout(draftT); draftT = setTimeout(saveCurrent,360);
}
function checkpoint() {
  if (!checkpointT) checkpointT = setTimeout(saveCurrent,1800);
}
function resetChat() {
  conversationEpoch++;
  clearApprovals();
  clearTimeout(cancelT); clearTimeout(configT); clearTimeout(checkpointT); clearTimeout(draftT);
  checkpointT = null;
  stopHttpBridge();
  Object.assign(ACP, { mode:'native', status:'', queuedPrompt:null, options:[], modes:null, configPending:false, images:false, auth:'unknown', connectionId:'' });
  Object.assign(state, { messages:[], id:'', sid:'', title:'', folder:'', refs:[], images:[], queue:[], goal:'', plan:false, origin:'', clipped:false, busy:false,
    stopping:false, job:null, acpMsg:null, acpTools:Object.create(null), resuming:false, readOnly:false, usage:null, historyLimit:12 });
  $('#historyNotice').hidden = true;
  $('#configHint').textContent = '';
  $('#inp').value = '';
  $('#attachment').hidden = true;
  setJumpVisible(false);
  stickBottom = true;
  Workbench.reset();
}
function selectProject(cwd) {
  state.cwd = cwd;
  $('#workspaceName').textContent = cwd === appInfo.root ? '工作区根目录' : cwd.split('/').pop() || cwd;
  $('#btnWorkspace').title = cwd;
  $('#settingsPath').textContent = cwd;
  $('#termRoot').textContent = termJob?.cwd || cwd;
  if(termDraftCwd && termDraftCwd!==cwd) {
    if ($('#tinp').value)termDrafts.set(termDraftCwd,$('#tinp').value);
    else termDrafts.delete(termDraftCwd);
    $('#tinp').value=termDrafts.get(cwd)||'';
  }
  termDraftCwd=cwd;
  $('#projectTitle').hidden = cwd === appInfo.root;
  $('#projectTitle').textContent = cwd.split('/').pop();
  $('#btnEngine').setAttribute('aria-label','切换引擎，当前为'+Picker.label()+'，工作区 '+cwd);
  $('#btnWorkspace').setAttribute('aria-label','切换项目，当前目录 '+cwd);
}
function execInProject(cmd) {
  if (state.cwd === appInfo.root) return Codex.exec(cmd);
  if (typeof Codex.execIn !== 'function') throw Error('此版本无法在选定的项目中执行命令');
  return Codex.execIn(cmd,state.cwd);
}
function newSession(cwd = state.cwd, channel = state.channel, restricted=state.restricted, engine=state.engine,
    channelModel=channel ? (channel===state.channel && state.channelModel) ||
      (hasBridge && typeof Codex.openChannel==='function' && Workbench.profile(channel)?.model) || '' : '', forceNew=false) {
  const changing=forceNew || engine!==state.engine || channel!==state.channel || channelModel!==state.channelModel || restricted!==state.restricted;
  if (changing && (!canSwitch() || state.resuming)) return false;
  if (channel && hasBridge && typeof Codex.openChannel==='function' && !Workbench.profile(channel)?.unlocked) {
    if (Workbench.profile(channel)) Workbench.channelDetail(channel,channelModel,engine);
    else Workbench.go(engine==='direct'?'direct':'channels');
    toast(Workbench.profile(channel)?'请先输入渠道密钥':'原渠道已移除，请选择可用渠道');
    return false;
  }
  const keptDraft=changing && !!$('#inp').value.trim();
  if (!saveCurrent() || !store.activate('',cwd,channel,restricted,engine,channelModel)) {
    if(changing)toast('未能保存当前对话，已取消切换');
    return false;
  }
  // The bridge can refuse the operation synchronously. Keep the original conversation and
  // its exact unsent draft visible until the replacement is accepted, and launch only once.
  let prepared;
  if ((changing || channel) && hasBridge) {
    try {
      prepared=launchConnection({engine,cwd,channel,restricted,channelModel},true,'');
    } catch(e) {
      store.activate(state.id,state.cwd,state.channel,state.restricted,state.engine,state.channelModel);
      toast(e.message || '引擎未能切换，已保留原对话');
      return false;
    }
  }
  resetChat();
  state.sshHost = null;
  state.engine=engine; state.channel=channel;state.channelModel=channelModel;
  state.restricted=restricted;
  selectProject(cwd);
  closePanel(); render(); autosize(); warmUp({reset:true,prepared}); updateSendState();
  if (keptDraft) toast('已新建对话，原草稿保留在原会话中');
  return true;
}
function openSshChat(host, engineOverride) {
  if (!host || !host.id) return false;
  if (!hasBridge || typeof Codex.openSshSession !== 'function') {
    toast('当前环境不支持 SSH 远程会话'); return false;
  }
  if (!canSwitch() || state.resuming) return false;
  const eng = (engineOverride === 'antigravity' || engineOverride === 'codex')
    ? engineOverride
    : (host.remoteAgent === 'antigravity' ? 'antigravity' : 'codex');
  const effRestricted = eng === 'codex' && state.restricted;
  if (!saveCurrent() || !store.activate('', appInfo.root, '', effRestricted, eng, '')) {
    toast('未能保存当前对话，已取消连接'); return false;
  }
  let res = '';
  try { res = Codex.openSshSession(host.id, eng, effRestricted); } catch (_) { res = 'error'; }
  if (res !== 'starting' && res !== 'ready') {
    store.activate(state.id, state.cwd, state.channel, state.restricted, state.engine, state.channelModel);
    toast(res === 'busy' ? '当前任务尚未结束' : res === 'unsupported' ? '本机运行时未就绪，无法启动 SSH' : '无法建立 SSH 远程会话');
    return false;
  }
  resetChat();
  state.engine = eng;
  state.channel = '';
  state.channelModel = '';
  state.restricted = effRestricted;
  state.sshHost = { id: host.id, name: host.name || host.host, workdir: host.remoteWorkdir || '~' };
  selectProject(appInfo.root);
  ACP.mode = 'native';
  ACP.connectionId = nativeState().connectionId || '';
  closePanel(); render(); autosize();
  engineStatus('starting', `正在通过 SSH 连接 ${state.sshHost.name}…`, []);
  Workbench.renderThread(); renderSettings(); updateSendState();
  toast(`正在连接远程主机 ${state.sshHost.name}`);
  return true;
}
function disconnectSshSession() {
  if (!state.sshHost) return;
  if (!canSwitch() || state.resuming) return;
  state.sshHost = null;
  if (newSession(state.cwd, '', state.restricted, state.engine, '', true)) {
    toast('已切回本机环境');
  }
}
function canSwitch() {
  if (ACP.configPending) { toast('请等待本次设置完成'); return false; }
  if (!state.busy) return true;
  toast('请先停止当前任务，或等它完成'); return false;
}
function historyNotice(reason = '') {
  state.readOnly = !!reason;
  $('#historyDetail').textContent = reason || (state.clipped ? '仅展示最近的本地记录' : '');
  $('#historyNotice').hidden = !reason && !state.clipped;
  $('#btnContinue').hidden = !reason;
  updateSendState();
}
// The native process may already have emitted part or all of a reply while no WebView existed.
function recoverReply(info, m) {
  if (!m?.interrupted || !m.turnId || m.turnId !== info.turnId || info.localId !== state.id || !info.connectionId) return false;
  let snapshot;
  try { snapshot = json(Codex.acpReply(info.connectionId,state.id,m.turnId)); } catch (_) { return false; }
  if (snapshot.turnId !== m.turnId || typeof snapshot.text !== 'string') return false;
  m.text = snapshot.text; m.boundary = !!snapshot.boundary; m.sequence = Number(snapshot.sequence) || 0;
  if (snapshot.clipped) m.truncated = state.clipped = true;
  if (!snapshot.stopReason) return false;
  m.interrupted = false;
  if (snapshot.stopReason === 'failed') {
    m.error = snapshot.error || '本轮未完成';
    m.auth = !!state.channel && /未授权|401|403/.test(m.error);
  }
  else if (snapshot.stopReason === 'cancelled') m.stopped = '已停止';
  else if (!m.text) m.text = '本轮已结束，没有文本输出。';
  return true;
}
function reattach(info) {
  const last = state.messages[state.messages.length - 1];
  if (last?.role === 'assistant' && last.interrupted && (!info.turnId || last.turnId === info.turnId)) state.acpMsg = last;
  else { state.acpMsg = { role:'assistant', engine:state.engine, text:'' }; state.messages.push(state.acpMsg); }
  if (info.turnId) state.acpMsg.turnId = info.turnId;
  Object.assign(state.acpMsg,{ interrupted:false, pending:!state.acpMsg.text, streaming:true, status:'已接回运行中的任务…' });
  state.busy = true;
  if (info.cancelling) {
    const active = state.acpMsg;
    active.status = '正在停止…'; state.stopping = true;
    cancelT = setTimeout(() => disconnectTurn(active),5000);
  }
}
function restore(saved, info = {}) {
  // If storage is full at startup, still show the saved transcript and reattach a live turn.
  // Later, a failed switch must never clear the draft or restart the current engine.
  if (!store.activate(saved.id,saved.cwd || appInfo.root,saved.channel || '',saved.restricted===true,saved.engine||'codex',saved.channelModel||'') && !firstOpen)return false;
  resetChat();
  state.engine=saved.engine||'codex';
  selectProject(saved.cwd || appInfo.root);
  Object.assign(state, { id:saved.id, sid:saved.sid, messages:saved.messages, title:saved.title,
    clipped:saved.clipped, ...promptParts(saved), queue:saved.queue || [], origin:saved.origin || '', channel:saved.channel || '',folder:saved.folder||'',
    channelModel:saved.channelModel||'', restricted:saved.restricted===true,historyLimit:contextLimit(saved.historyLimit) });
  const meta = store.items.find(s => s.id === state.id);
  if (meta?.draft) {
    // A never-submitted draft has no provider history, even if warmup allocated an ID.
    state.sid = '';
    if (!meta.renamed) state.title = '';
  }
  $('#inp').value = saved.draft;
  renderRef();
  const sameProject = matchesProject(info);
  const sameLocal = sameProject && !info.closed && !!info.localId && info.localId === state.id;
  if (sameLocal && !state.sid && info.sessionId) state.sid = info.sessionId;
  const match = !!state.sid && state.sid === info.sessionId && !info.closed && sameProject && (!info.localId || sameLocal);
  const reconnect = (match && info.busy) || (sameLocal && (info.busy || info.queued)) ||
    (sameProject && !info.localId && !state.sid && info.queued && state.messages.some(m => m.interrupted));
  const completed = sameLocal && recoverReply(info,state.messages[state.messages.length - 1]);
  if (reconnect && !completed) reattach(info);
  state.messages.forEach(m => { if (m.tool?.status === 'run') m.tool.status = 'stopped'; });
  render(); autosize(); historyNotice();
  if (completed) saveCurrent();
  if (!hasBridge || match || reconnect) warmUp();
  else if (state.sid) warmUp({ resume:state.sid });
  else if (state.messages.length) {
    try { Codex.acpStop?.(); } catch (_) {}
    engineStatus('idle'); historyNotice('当前仅有本地记录，无法恢复模型上下文。');
  } else warmUp({ reset:true });
  return true;
}
function switchChat(id, at = -1) {
  if (id === state.id) { closePanel(); Workbench.locate(at); return; }
  if (!canSwitch()) return;
  const saved = store.read(id);
  if (!saved) return toast('此记录仅保留了标题，没有对话正文');
  if(!saveCurrent() || !restore(saved))return;
  closePanel();
  revealView($('#feed'));
  Workbench.locate(at);
}
let sessionTab = 'all';
function selectTab(value) {
  const order = $$('#sessionTabs button').map(b=>b.dataset.filter);
  const previous = sessionTab;
  sessionTab = value;
  $$('#sessionTabs button').forEach((b,i)=>{
    const selected=b.dataset.filter===value;
    b.classList.toggle('on',selected);
    b.setAttribute('aria-pressed',String(selected));
    if (selected) $('#sessionTabs').style.setProperty('--tab-offset',i*100+'%');
  });
  renderSessions();
  if (panel==='drawer' && previous!==value) revealView($('#sessionList'),order.indexOf(value)<order.indexOf(previous));
}
function renderSessions() {
  const query = $('#sessionSearch').value.toLowerCase().trim();
  const box = $('#sessionList');
  const rows = store.search(query,sessionTab,ChatLibrary.filter(),state);
  ChatLibrary.refresh(rows.length);
  if (!rows.length) {
    box.innerHTML = '<div class="dempty">' + (query ? '没有匹配的会话' : ({stars:'在消息下点星标即可收藏',archive:'暂无归档会话',drafts:'暂无草稿'})[sessionTab] || '还没有会话<br>发送消息后会保存在这里') + '</div>';
    return;
  }
  box.innerHTML = rows.map(item => {
    const current = state.id === item.id;
    const date = new Date(item.updated);
    const when = item.updated ? (date.getMonth()+1) + ' 月 ' + date.getDate() + ' 日' : '';
    const detail = item.legacy ? '旧版仅保留标题' : current && state.busy ? '运行中' : item.draft ? '草稿' : current ? '当前对话' : when;
    const project = (item.engine==='direct'?' · 纯聊天':item.engine==='antigravity'?' · Antigravity':'')+
      (item.channel?' · '+(Workbench.profile(item.channel)?.name || '已移除渠道'):'')+
      (item.channelModel?' · '+item.channelModel:'')+(item.restricted?' · 只读':'')+(item.folder?' · '+item.folder:'')+
      (item.engine!=='direct' && item.cwd && item.cwd !== appInfo.root ? ' · ' + String(item.cwd).split('/').pop() : '');
    return `<div class="ditem ${current ? 'active' : ''}">
      <button class="row" data-chat="${item.id}" data-at="${item.at}">${icon(item.pinned ? 'pin' : item.archived ? 'archive' : 'chat')}<span class="dtxt">${esc(item.title)}<small>${esc(item.excerpt || (detail + project + (item.stars ? ' · ★ ' + item.stars : '')))}</small></span></button>
      <button class="icon" data-more="${item.id}" aria-label="管理会话">${icon('more')}</button></div>`;
  }).join('');
}
function openDrawer() {
  saveCurrent(); $('#sessionSearch').value = ''; selectTab('all'); showPanel('drawer');
}
function manageChat(id) {
  const item = store.items.find(m => m.id === id);
  if (!item) return;
  selectedId = id;
  $('#settingsBody').hidden = true; $('#sessionActions').hidden = false;
  $('#sheetTitle').textContent = '管理会话';
  $('#titleInput').value = item.title;
  $('#deleteDetail').hidden = true;
  $('#btnDelete').innerHTML = icon('trash') + '删除本地记录';
  $('#btnShareChat').hidden = item.legacy || item.draft;
  $('#btnMoveChat span').textContent = item.folder || '未分类';
  $('#btnMoveChat').onclick = () => ChatLibrary.move([id]);
  $('#btnShareChat').onclick = () => Workbench.share(id === state.id ? state : store.read(id));
  for (const [key,sel,symbol,label] of [['pinned','#btnPin','pin',item.pinned ? '取消置顶':'置顶会话'],['archived','#btnArchive','archive',item.archived ? '移出归档':'归档会话']]) {
    $(sel).innerHTML = icon(symbol) + label;
    $(sel).onclick = () => {
      if (key === 'archived' && id === state.id && !canSwitch()) return;
      if (!store.flag(id,key,!item[key])) return toast('保存失败');
      if (key === 'archived' && id === state.id && item.archived) newSession();
      else { renderSessions(); showPanel('drawer'); }
      toast('已' + label);
    };
  }
  showPanel('sheet');
}
function deleteChat() {
  if (selectedId === state.id && !canSwitch()) return;
  if ($('#deleteDetail').hidden) {
    $('#deleteDetail').hidden = false;
    $('#btnDelete').innerHTML = icon('trash') + '确认删除'; return;
  }
  if (!store.remove(selectedId)) return toast('删除失败');
  if (selectedId === state.id) {
    resetChat(); render(); autosize(); warmUp({ reset:true });
  }
  state.sessions = store.items;
  $('#sessionSearch').value = ''; renderSessions(); showPanel('drawer');
}

/* Connection, startup and configuration. The engine supplies the available choices. */
function matchesChannelModel(info, chat) {
  if (!chat.channel) return !info.channelModel;
  const expected=chat.channelModel || Workbench.profile(chat.channel)?.model;
  if (chat.engine!=='direct' && info.channelModel==null && (!hasBridge || typeof Codex.openChannel!=='function')) return true;
  return !!expected && info.channelModel===expected;
}
function matchesProject(info) {
  return (info.engine || 'codex')===state.engine && (info.cwd || appInfo.root)===state.cwd && (info.channel||'')===state.channel &&
    !!info.restricted===state.restricted && matchesChannelModel(info,state);
}
function engineStatus(phase, detail = '', options) {
  const labels = { setup:'待选择', starting:'启动中', ready:'就绪', error:'未连接', preview:'预览', idle:'待连接', auth:'待登录', stopped:'已停止' };
  LocalEngine.record(labels[phase]);
  ACP.phase = phase;
  ACP.status = phase === 'starting' ? detail : '';
  if (Array.isArray(options)) ACP.options = options;
  if (phase === 'auth') ACP.auth = 'logged_out';
  document.body.dataset.phase = phase;
  $('#engineStatus').textContent = labels[phase];
  $('#engineNotice').hidden = !detail;
  $('#engineDetail').textContent = phase === 'auth' ? (state.channel ? '请检查当前渠道的密钥和权限' : Picker.anti()?'Antigravity 需要单独登录 Google':'需要登录 Codex 才能继续对话') : detail;
  $('#btnRetry').hidden = !['error','auth','stopped','setup'].includes(phase);
  const setup=Picker.hasDirect() && !Picker.direct() && (phase==='setup' || phase==='error' || (phase==='auth' && !Picker.anti()));
  $('#btnProviderSetup').hidden=!setup || (!!state.channel && (!Workbench.profile()?.unlocked || phase==='auth'));
  $('#btnProviderSetup').textContent=phase==='auth'?'模型渠道':'纯聊天';
  $('#btnRetry').textContent = phase==='setup' ? '启动编程' : phase==='stopped' ? '启动' : state.channel ? (Workbench.profile()?'查看渠道':'选择渠道') :
    phase === 'auth' ? '去登录' : appInfo.runtimeIssue?'详情':'重试';
  renderSettings(); updateSendState();
}
function launchConnection({engine,cwd,channel,restricted,channelModel}, reset, resume) {
  let result;
  if (engine==='direct' && (!channel || !channelModel || restricted || !Picker.hasDirect())) throw Error('此版本无法使用纯聊天。');
  if (channel && (reset || resume) && typeof Codex.openChannel==='function') {
    const saved=Workbench.profile(channel);
    if (!saved) throw Error('原渠道已移除，保留本地对话。');
    result=Codex.openChannel(cwd,resume,channel,channelModel || saved.model,restricted,engine);
  } else if (channel && channelModel && channelModel!==Workbench.profile(channel)?.model) {
    throw Error('此版本无法切换渠道模型。');
  } else if (engine==='antigravity' && (reset || resume)) {
    if (channel || restricted || typeof Codex.acpEngine!=='function') throw Error('当前版本无法使用此 Antigravity 会话。');
    result=Codex.acpEngine(cwd,resume,'antigravity');
  }
  else if (restricted && (reset || resume)) result=Codex.acpScoped?.(cwd,resume,channel,true) || 'unsupported';
  else if (channel && (reset || resume)) result = Codex.acpWithChannel?.(cwd,resume,channel) || 'unsupported';
  else if (cwd !== appInfo.root && (reset || resume)) result = Codex.acpProject?.(cwd,resume) || 'unsupported';
  else if (resume) result = Codex.acpResume?.(resume) || 'unsupported';
  else if (reset && typeof Codex.acpNewSession === 'function') result = Codex.acpNewSession();
  else {
    if (reset) Codex.acpStop?.();
    result = Codex.acpStart();
  }
  if (result === 'missing') throw Error('当前运行时未包含 Antigravity，请检查安装包。');
  if (result === 'busy') throw Error('上一项任务仍在运行，请稍后重试。');
  if (result === 'locked') throw Error('需要重新输入此渠道的 API Key。');
  if (result === 'invalid') throw Error('无法打开此项目目录，请重新选择工作区。');
  if (result === 'unsupported') throw Error(appInfo.runtimeIssue || (resume ? '引擎不支持恢复此会话。' : '未找到 Ubuntu 运行时启动器。'));
  if (result!=='ready' && result!=='starting') throw Error('没有收到引擎的启动确认。');
  return result;
}
function warmUp({ reset=false, resume='', prepared, start=false } = {}) {
  if (!hasBridge) return engineStatus('preview');
  // On a fresh ARM64 installation, let the user choose text chat before the
  // first local engine launch starts extracting Ubuntu. Never block a live turn.
  if (!start && !prepared && !resume && (firstOpen || ACP.phase==='setup') &&
      !state.busy && !state.channel && state.engine==='codex' && !state.restricted &&
      state.cwd===appInfo.root && !state.messages.length && !state.sid && Picker.hasDirect() &&
      appInfo.launcher===true && appInfo.ubuntu===false && !appInfo.runtimeIssue && LocalEngine.askBeforeInstall()) {
    const prior=nativeState();
    if (!prior.ready && !prior.starting && !prior.queued && !prior.busy && !prior.connectionId) {
      state.readOnly=true;
      return engineStatus('setup','纯聊天只需模型渠道。首次编程需解压 Ubuntu，预留约 1.25 GB。');
    }
  }
  if (firstOpen && !Picker.direct() && !state.busy && typeof Codex.acpStopIdle==='function' && !LocalEngine.autoStart()) {
    const prior=nativeState();
    if (!prior.busy && !prior.queued && !(prior.ready && matchesProject(prior) && !resume && !reset)) return LocalEngine.stopped();
  }
  state.resuming = !!resume;
  if (typeof Codex.acpStart !== 'function') {
    if (Picker.anti() || state.channel || state.restricted) {state.resuming=false;state.readOnly=true;return engineStatus('error','所选权限或渠道需要原生引擎');}
    ACP.mode = 'http'; state.resuming = false;
    if (resume) historyNotice('备用连接不支持恢复旧会话。');
    return engineStatus('idle');
  }
  ACP.mode = 'native';
  ACP.connectionId = '';
  try {
    if (!reset && !resume) {
      const prior = nativeState();
      if (!matchesProject(prior) || ((Picker.anti() || state.channel || state.restricted) && prior.closed)) reset=true;
    }
    if (reset || resume) { ACP.options=[]; ACP.modes=null; ACP.images=false; }
    engineStatus('starting', resume ? '正在恢复会话…' : '');
    const result=prepared || launchConnection(state,reset,resume);
    const info = nativeState();
    if (!matchesProject(info)) throw Error('当前引擎、工作区、权限或渠道已更改，未发送消息。');
    ACP.connectionId=info.connectionId || '';
    if (info.auth && info.auth !== 'unknown') ACP.auth = info.auth;
    if (result === 'ready') {
      if (Picker.direct()) {
        state.sid=info.sessionId || state.sid;
        state.resuming=false;
        historyNotice();
      }
      return engineStatus('ready');
    }
    if (info.status) engineStatus('starting', info.status);
  } catch (e) {
    state.resuming = false;
    if (state.channel && (!Workbench.profile()?.unlocked || Picker.direct())) {
      $('#historyNotice').hidden=true;
      state.readOnly=true;
    } else if (resume) historyNotice('恢复失败，已保留本地记录。');
    else state.readOnly = true;
    engineStatus('error', e.message || String(e));
  }
}
function reconnect() {
  if (state.busy || state.resuming) return toast('请等待当前任务结束');
  stopHttpBridge();
  if (state.sid && state.messages.length) warmUp({resume:state.sid});
  else if (state.messages.some(m => m.role === 'assistant' && !m.error && !m.tool && m.text)) historyNotice('当前会话没有可恢复的上下文。');
  else warmUp({reset:true,start:true});
}
function modelValue(id) {
  if (state.channel) return id==='model' ? state.channelModel || Workbench.profile()?.model || '自定义模型' : '';
  return Picker.option(id)?.currentValue || '';
}
const quotaState = { loading:false, engine:'', byEngine:Object.create(null) };
function formatResetTime(sec, text) {
  if (sec && Number.isFinite(sec)) {
    const d = new Date(sec * 1000);
    if (!Number.isNaN(d.getTime())) {
      const now = new Date();
      const sameDay = d.getFullYear()===now.getFullYear() && d.getMonth()===now.getMonth() && d.getDate()===now.getDate();
      const hh = String(d.getHours()).padStart(2,'0'), mm = String(d.getMinutes()).padStart(2,'0');
      return sameDay ? `今天 ${hh}:${mm} 重置` : `${d.getMonth()+1}/${d.getDate()} ${hh}:${mm} 重置`;
    }
  }
  return text ? `重置：${text}` : '';
}
function renderQuota() {
  const card = $('#quotaCard');
  if (!card) return;
  const eng = Picker.anti() ? 'antigravity' : 'codex';
  const show = hasBridge && !Picker.direct() && !state.channel && typeof Codex.queryQuota === 'function';
  card.hidden = !show;
  if (!show) return;
  const loading = quotaState.loading && quotaState.engine === eng;
  const data = quotaState.byEngine[eng];
  $('#quotaTitle').textContent = Picker.anti() ? 'Antigravity 官方额度' : 'Codex 订阅额度';
  const planEl = $('#quotaPlan');
  planEl.hidden = !(data?.ok && data.plan);
  planEl.textContent = data?.plan || '';
  const btn = $('#btnQuota');
  btn.disabled = loading;
  btn.textContent = loading ? '查询中…' : (data ? '刷新' : '查询额度');
  const body = $('#quotaBody');
  const finishQuota = () => {
    if (typeof Plugins !== 'undefined') {
      Plugins.renderQuotaPill();
      if (panel === 'quotaSheet') Plugins.renderQuotaSheet();
    }
  };
  if (loading) {
    body.innerHTML = '<div class="mstat">正在向官方 CLI 查询当前账号额度…</div>';
    return finishQuota();
  }
  if (!data) {
    body.textContent = '点「查询额度」查看当前官方账号的剩余配额与重置时间。';
    return finishQuota();
  }
  if (!data.ok) {
    body.innerHTML = `<div class="quota-err">${esc(data.error || '未能获取额度')}</div>`;
    return finishQuota();
  }
  const parts = [];
  for (const item of (Array.isArray(data.items) ? data.items : [])) {
    const rem = Math.max(0, Math.min(100, Number(item.remaining) || 0));
    const cls = rem <= 10 ? 'low' : rem <= 30 ? 'warn' : '';
    const reset = formatResetTime(item.resetAt, item.resetText);
    parts.push(`<div class="quota-item"><div class="quota-row"><span>${esc(item.label || '配额')}</span><span>剩余 ${rem}%${reset ? ' · ' + esc(reset) : ''}</span></div><div class="quota-bar"><div class="quota-fill ${cls}" style="width:${rem}%"></div></div></div>`);
  }
  if (Array.isArray(data.lines) && data.lines.length) {
    parts.push(...data.lines.map(l => `<div>${esc(l)}</div>`));
  }
  if (!parts.length && data.note) parts.push(`<div>${esc(data.note)}</div>`);
  const meta = [];
  if (data.credits) meta.push(esc(data.credits));
  if (data.fetchedAt) {
    const t = new Date(data.fetchedAt);
    meta.push(`更新于 ${String(t.getHours()).padStart(2,'0')}:${String(t.getMinutes()).padStart(2,'0')}`);
  }
  if (meta.length) parts.push(`<div class="quota-meta">${meta.map(m => `<span>${m}</span>`).join('')}</div>`);
  body.innerHTML = parts.join('');
  finishQuota();
}
function queryOfficialQuota() {
  if (!hasBridge || Picker.direct() || state.channel || typeof Codex.queryQuota !== 'function') return;
  const eng = Picker.anti() ? 'antigravity' : 'codex';
  if (quotaState.loading) return;
  try {
    const r = Codex.queryQuota(eng);
    if (r === 'started') {
      quotaState.loading = true;
      quotaState.engine = eng;
      renderQuota();
    } else if (r === 'busy') toast('额度查询进行中');
    else toast('请先等待本机运行时就绪');
  } catch (_) { toast('无法查询额度'); }
}
function handleQuotaResult(data) {
  quotaState.loading = false;
  const eng = data?.engine === 'antigravity' ? 'antigravity' : 'codex';
  quotaState.byEngine[eng] = data;
  renderQuota();
  if (typeof Plugins !== 'undefined') Plugins.refreshAll();
}
// Home shows only this project's local tasks. Don't read transcripts or change the drawer's filters.
function renderHomeTasks() {
  if ($('#hero').hidden || Picker.direct()) return;
  const list = $('#recentTasks');
  const rows = state.sshHost ? [] : store.items.filter(t =>
    t.id !== state.id && !t.archived && !t.legacy && !t.draft && t.cwd === state.cwd &&
    (t.engine || 'codex') === state.engine && (t.channel || '') === (state.channel || '') &&
    (t.channelModel || '') === (state.channelModel || '') &&
    !!t.restricted === !!state.restricted
  ).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned) || b.updated-a.updated).slice(0,6);
  list.hidden = !rows.length;
  const today = new Date().setHours(0,0,0,0);
  const groups = [['pinned','置顶'],['today','今天'],['earlier','更早']];
  const sections = groups.map(([id,label]) => {
    const tasks = rows.filter(t => (t.pinned ? 'pinned' : t.updated >= today ? 'today' : 'earlier') === id);
    if (!tasks.length) return '';
    const open = !list.querySelector('#tasks-'+id)?.hidden;
    return '<button class="task-heading" aria-controls="tasks-'+id+'" aria-expanded="'+open+'">'+label+icon('down')+'</button>'+
      '<div id="tasks-'+id+'"'+(open?'':' hidden')+'>'+tasks.map(t=>
        '<button class="task-link" data-task="'+esc(t.id)+'"><span>'+esc(t.title)+'</span>'+
        (t.pinned ? icon('pin') : t.stars ? icon('star') : '')+'</button>').join('')+'</div>';
  }).join('');
  if (list._html !== sections) { list.innerHTML=sections; list._html=sections; }
  let preference;
  try { preference=storage.getItem('codex.showSuggestions'); } catch (_) {}
  const expand = preference == null ? !rows.length : preference === 'yes';
  $('#suggestList').hidden=!expand;
  $('#suggestToggle').setAttribute('aria-expanded',String(expand));
}
function placeSessionTools(direct) {
  const home = !direct && !state.messages.length;
  const target = $(home ? '#homeTools' : '#threadTools');
  const tools = $('#launchRow');
  if (tools.parentElement !== target) target.appendChild(tools);
  $('#btnSearch').hidden = !home;
  $('#btnThreadActions').hidden = home;
  $('#projectTitle').hidden = direct || home || state.cwd === appInfo.root;
  $('#hostName').textContent = state.sshHost?.name || '本机';
  $('#btnState').setAttribute('aria-label','会话设置，'+(direct ? '纯聊天' : $('#hostName').textContent)+'，'+$('#engineStatus').textContent);
  $('#btnWorkspace').hidden = !home || !!state.sshHost;
  $('#btnTerm').hidden = direct && !termJob;
}
function renderSettings() {
  const canSet = Picker.canSet();
  const direct=Picker.direct();
  document.body.classList.toggle('direct-chat',direct);
  $('#directIntro').hidden=!direct;
  if (direct) $('#directModel span').textContent=modelValue('model');
  for (const id of ['#suggests','#settingsWorkspace','#settingsTerm','#btnFiles']) $(id).hidden=direct;
  if (direct) $('#recentTasks').hidden=true;
  placeSessionTools(direct);
  renderHomeTasks();
  const account = ACP.auth === 'logged_in' ? '已登录' : ACP.auth === 'logged_out' ? '待登录' : '登录状态未知';
  $('#engName').textContent=$('#engineValue').textContent=Picker.label();
  const both=!Picker.direct() && hasBridge && typeof Codex.acpEngine==='function';
  $('#btnEngine').setAttribute('aria-label',(both?'切换 Codex 与 Antigravity':'切换引擎')+'，当前为'+Picker.label()+(direct?'':'，工作区 '+state.cwd));
  $('#authTitle').textContent = hasBridge ? Picker.label()+' · ' + account : 'MossTerm';
  $('#termLogin').textContent=Picker.anti()?'Antigravity 登录':'设备码登录';
  $('#termBrowser').hidden=$('#termApiKey').hidden=Picker.anti();
  $('.account .mark').innerHTML=icon(Picker.direct()?'chat':Picker.anti()?'orbit':'run');
  $('#authDetail').textContent = !hasBridge ? '预览模式，无法连接本地引擎' :
    (ACP.mode === 'http' ? '备用连接' : '原生连接') + ' · ' + $('#engineStatus').textContent;
  $('#btnLogin').hidden = !hasBridge;
  $('#btnLogin').textContent = ACP.auth === 'logged_in' ? '检查' : '登录';
  const displayModel=Picker.compactModelTitle() || '模型';
  $('#modelLabel').textContent = displayModel;
  $('#modelLabel').title=modelValue('model');
  $('#btnModel').setAttribute('aria-label',(state.channel?'选择渠道模型，':'模型与思考强度，')+displayModel);
  $('#btnChannels').hidden=Picker.anti() || !(hasBridge && typeof Codex.channelList==='function');
  if (typeof McpManager !== 'undefined') McpManager.refreshSummary();
  if (typeof SshManager !== 'undefined') SshManager.refreshSummary();
  $('#btnRuntime').hidden=!(hasBridge && typeof Codex.acpStopIdle==='function');
  $('#btnScope').hidden=Picker.direct() || !hasBridge;
  $('#runtimeSummary').textContent=$('#engineStatus').textContent;
  $('#scopeSummary').textContent=typeof LocalEngine!=='undefined' && typeof LocalEngine.permissionLabel==='function'
    ? LocalEngine.permissionLabel() : (state.restricted?'只读分析':'工作区可写');
  $('#activeChannel').textContent=state.channel ? Workbench.profile()?.name || '已移除':'Codex 默认';
  $('#configOptions').hidden=!!state.channel && !Workbench.profile();
  $('#modelValue').textContent=Picker.compactModelTitle()||'查看模型';
  $('#reasoningValue').textContent=Picker.effortTitle()||'未设置';
  $('#reasonSelect').hidden=!!state.channel || (!Picker.supportsEffort() && !Picker.choices('reasoning_effort').length);
  if (!ACP.configPending) $('#configHint').textContent = state.busy ? '本轮结束后可调整配置' :
    !canSet || !ACP.options.length ? '模型设置需要原生引擎就绪' : '';
  $('#usageValue').hidden = !state.usage;
  if (state.usage) $('#usageValue').textContent = '上下文用量 ' + state.usage.used.toLocaleString() + ' / ' + state.usage.size.toLocaleString() + ' tokens';
  if (direct) {
    const {turns,length,limited}=directContext(state.messages,state.historyLimit);
    $('#usageValue').hidden=false;
    $('#usageValue').textContent=state.historyLimit?'下次附带 '+turns.length+' 轮问答 · '+length.toLocaleString()+' / 48,000 字符'+
      (limited || state.clipped?'，已省略较早内容':''):'下次只发送当前消息';
  }
  if (state.channel) {
    const profile=Workbench.profile();
    $('#authTitle').textContent=profile?.name || '渠道已移除';
    $('#authDetail').textContent=profile?modelValue('model'):'此对话保留在本地';
    $('#btnLogin').textContent='管理';
    $('#configHint').textContent=profile?.base || '';
  }
  renderQuota();
  Picker.refresh();
  const inp = $('#inp');
  if (inp && !state.busy) {
    inp.placeholder = state.readOnly
      ? (ACP.phase==='auth'?'登录后可以发送，草稿会保留':'连接后可发送，草稿会保留')
      : attachmentPrompt(state) || (Picker.direct()?'输入消息，只发送文字…':'给 '+Picker.label()+' 发消息…');
  }
}
function setConfig(id, value) {
  if (!Picker.canSet() || !value || value === modelValue(id)) return;
  const actualId=Picker.option(id)?.id;
  applyConfig({id,value},()=>actualId && (typeof Codex.acpConfigure==='function'
    ? Codex.acpConfigure(ACP.connectionId,actualId,value) : Codex.acpSetConfig(actualId,value)));
}
// session/set_mode acknowledges through acp_options. Both routes must block
// sending, model changes and session switching until the engine confirms.
function applyConfig(request, send) {
  if (ACP.configPending) return;
  ACP.configPending = request;
  try {
    const result = send();
    if (ACP.configPending !== request) return;
    if (result !== 'sent' && !(request.viaModes && result === 'ok')) throw Error('引擎暂时不可用');
    $('#configHint').textContent = '正在更改…';
    renderSettings(); updateSendState();
    configT = setTimeout(() => finishConfig('设置超时，请检查当前配置'), 18000);
  } catch (e) { finishConfig(e.message); }
}
function finishConfig(error, options) {
  const request=ACP.configPending;
  clearTimeout(configT); ACP.configPending = false;
  if (Array.isArray(options)) ACP.options = options;
  if (!error && request) {
    const actual = request.viaModes ? Plugins.resolveOfficialModes()?.current?.value : modelValue(request.id);
    if (actual !== request.value) error='引擎未确认这次更改，请重新选择';
  }
  renderSettings(); updateSendState();
  Picker.complete(error);
  if (error) { $('#configHint').textContent = error; if(panel!=='modelPicker')toast('未能应用设置'); }
  else if(panel!=='modelPicker') toast('已更新会话设置');
}
function openSettings() {
  Workbench.alertSummary();
  $('#settingsBody').hidden = false; $('#sessionActions').hidden = true;
  $('#sheetTitle').textContent = '会话设置';
  renderSettings(); showPanel('sheet');
}

/* Message rendering. Update only the active row at most once per frame. */
const messageNodes = new WeakMap();
let scrollQueued = false;
function showNewContent(unread) {
  const jump = $('#jump');
  if (jump.classList.contains('unread') === unread) return;
  jump.classList.toggle('unread',unread);
  jump.setAttribute('aria-label',unread ? '有新内容，回到最新消息' : '回到最新消息');
}
function setJumpVisible(show) {
  const j = $('#jump');
  if (!show) showNewContent(false);
  j.classList.toggle('show', !!show);
  j.setAttribute('aria-hidden', String(!show));
  j.tabIndex = show ? 0 : -1;
}
function scrollBottom(force = false) {
  if (force) { stickBottom = true; setJumpVisible(false); }
  if (!stickBottom || scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    if (stickBottom) { const feed = $('#feed'); feed.scrollTop = feed.scrollHeight; }
  });
}
function stripShellWrapper(cmd, compact = true) {
  let s = String(cmd || '').trim();
  const m = s.match(/^(?:\/usr\/bin\/env\s+)?(?:\/bin\/|\/usr\/bin\/)?(?:ba|z|da)?sh\s+-[a-z]*c\s+([\s\S]+)$/);
  if (m) {
    let inner = m[1].trim();
    if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
      inner = inner.slice(1, -1);
    }
    if (inner) s = inner;
  }
  return compact ? s.replace(/\s+/g, ' ') : s;
}
function commandSummary(command) {
  const text = stripShellWrapper(command,false);
  // Skip only a plain PATH prefix. The disclosure and copy action keep the full command.
  const prefix = /^export[ \t]+PATH=(?:"[a-zA-Z0-9_~+.$/:{} -]+"|'[a-zA-Z0-9_~+.$/:{} -]+'|[a-zA-Z0-9_~+.$/:{}-]+)[ \t]*(?:&&|;|\r?\n)\s*(?=[a-zA-Z0-9_./-])/;
  return text.replace(prefix,'').replace(/\s+/g,' ');
}
function shortenToolPath(p) {
  let s = String(p || '').trim();
  if (!s) return '';
  const cwd = typeof state !== 'undefined' && state.cwd ? state.cwd.replace(/\/+$/, '') : '';
  if (cwd && s.startsWith(cwd + '/')) s = s.slice(cwd.length + 1);
  else if (s.startsWith('/root/')) s = s.slice(6);
  return s;
}
function diffStats(text) {
  if (!text) return null;
  let add = 0, del = 0;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) add++;
    else if (line.startsWith('-') && !line.startsWith('---')) del++;
  }
  return (add || del) ? { add, del } : null;
}
function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return Math.round(ms) + 'ms';
  const sec = ms / 1000;
  if (sec < 60) return (sec < 10 ? sec.toFixed(1) : Math.round(sec)) + 's';
  const min = Math.floor(sec / 60), rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}
function displayDuration(ms, minMs = 50) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < minMs) return '';
  return formatDuration(ms);
}
function displayModelName(raw) {
  if (!raw) return '';
  const id = String(raw);
  if (state.channel) return id;
  try {
    const match = Picker.choices('model').find(o => o.value === id);
    if (match && typeof match.name === 'string' && match.name.trim()) return match.name.trim();
  } catch (_) {}
  return id;
}
function toolStatusLabel(status) {
  return { run:'运行中', ok:'完成', bad:'失败', stopped:'已停止' }[status] || '已结束';
}
function toolLiveTail(text) {
  const last = String(text || '').trimEnd().split(/[\r\n]/).pop();
  return last.length > 160 ? last.slice(0, 160) + '…' : last;
}
function toolHTML(t) {
  const header = `<button type="button" class="tool-h" data-action="tool">
    <span class="tool-ic" aria-hidden="true"></span>
    <span class="tool-nm"><b class="tool-verb"></b><span class="tool-sum"></span></span>
    <span class="tool-diff-stat"></span><span class="tool-st"></span>${icon('down')}
  </button>`;
  const detail = t.archived ? '<p class="note">本地记录只保留工具的执行状态。</p>' :
    `<div class="tool-cmd"><span class="tool-prompt">$</span><span class="tool-command"></span></div>
     <div class="tool-web" hidden></div><pre class="tool-diff"></pre><pre class="tool-out"></pre>
     <div class="tool-foot">
       <div class="tool-meta-left"><span class="tool-exit"></span><span class="tool-dur"></span></div>
       <div class="tool-meta-right"></div>
     </div>`;
  return `<div class="tool">${header}<div class="tool-slot"><div class="tool-b" hidden>${detail}</div></div><div class="tool-tail" hidden></div></div>`;
}

// Keep the disclosure, focus and scrolling output mounted across stream updates.
function updateTool(node, t) {
  const tool = $('.tool', node);
  const setText = (selector, value) => {
    const el = $(selector, tool);
    if (el.textContent !== value) el.textContent = value;
    el.hidden = !value;
    return el;
  };
  const status = t.status || 'ended';
  const open = !!t.open;
  const body = $('.tool-b', tool);
  const opening = open && body.hidden;
  tool.dataset.kind = t.kind || '';
  tool.dataset.status = status;
  node.dataset.live = String(status === 'run');
  $('.tool-h',tool).setAttribute('aria-expanded',String(open));
  const glyph = $('.tool-ic', tool);
  const name = toolIcon(t);
  if (glyph.dataset.icon !== name) {
    glyph.dataset.icon = name;
    glyph.innerHTML = icon(name);
  }
  setText('.tool-verb', t.archived ? '工具调用' : t.verb || '工具');
  setText('.tool-sum', t.archived ? '' : t.summary || (t.web ? '' : t.name || ''));
  const label = toolStatusLabel(status);
  setText('.tool-st', label).className = 'tool-st ' + status;
  const stats = t.diffStats;
  const stat = $('.tool-diff-stat', tool);
  stat.hidden = !stats;
  if (stats && stat.dataset.counts !== stats.add + '/' + stats.del) {
    stat.dataset.counts = stats.add + '/' + stats.del;
    stat.innerHTML = (stats.add ? `<i class="add">+${stats.add}</i>` : '') +
      (stats.del ? `<i class="del">-${stats.del}</i>` : '');
  }
  const tail = setText('.tool-tail', status === 'run' && !open ? toolLiveTail(t.output) : '');
  tail.classList.toggle('tool-live-line', !tail.hidden);
  tail.classList.toggle('has-tick', /^[✓✔]/.test(tail.textContent));
  body.hidden = !open && !body._closing;
  body.inert = !open;
  if (t.archived) return;
  const cmd = stripShellWrapper(t.cmd,false);
  $('.tool-cmd',tool).hidden = !cmd;
  setText('.tool-command',cmd);
  const diff = $('.tool-diff',tool);
  diff.hidden = !t.diff;
  if (diff.textContent !== (t.diff || '')) diff.innerHTML = diffHTML(t.diff || '');
  const output = $('.tool-out',tool);
  const web = $('.tool-web',tool);
  renderWebReceipt(web,t);
  const value = t.output || (t.web ? !web.hidden ? '' : status === 'run' ? '正在查询…' :
    status === 'bad' ? '网页请求失败' : status === 'stopped' ? '已停止查询' : '引擎未提供查询详情' :
    !t.diff && status === 'run' ? '等待输出…' : !t.diff && !cmd ? '无输出' : '');
  if (opening || output.textContent !== value) {
    const atEnd = open && (opening || output.scrollHeight - output.clientHeight - output.scrollTop <= 2);
    setText('.tool-out', value);
    if (atEnd) output.scrollTop = output.scrollHeight;
  }
  const exit = Number.isFinite(t.exitCode) ? 'exit ' + t.exitCode : '';
  setText('.tool-exit',exit).classList.toggle('bad',!!exit && t.exitCode !== 0);
  const duration = status === 'run' ? '' : displayDuration(t.durationMs);
  setText('.tool-dur',duration);
  const actions = $('.tool-meta-right',tool);
  const copy = !!(t.output || t.diff);
  const controls = [status === 'bad',copy,!!cmd].join('/');
  if (actions.dataset.controls !== controls) {
    actions.dataset.controls = controls;
    actions.innerHTML = (status === 'bad' && !node.classList.contains('hive-tool') ? '<button type="button" class="tool-fix" data-action="fixTool">让 AI 修复</button>' : '') +
      (cmd ? '<button type="button" class="tool-copy" data-action="copyCommand">复制命令</button>' : '') +
      (copy ? '<button type="button" class="tool-copy" data-action="copyTool">复制输出</button>' : '');
  }
  $('.tool-foot',tool).hidden = !exit && !copy && !cmd && status !== 'bad' && !duration;
}
// Only the tapped receipt moves. Preserve its header and let a new touch take over scrolling.
function toggleTool(node,t,feed) {
  const slot = $('.tool-slot',node), body = $('.tool-b',slot);
  const before = slot.offsetHeight;
  const animate = !!slot.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const alpha = Number(getComputedStyle(slot).opacity);
  slot._motion?.cancel();
  t.open = !t.open;
  body._closing = !t.open && animate;
  updateTool(node,t);
  const height = t.open ? slot.offsetHeight : 0;
  const scroll = feed.scrollTop;
  let touched = false;
  const interrupt = ()=>{ touched = true; };
  const cleanup = () => {
    feed.removeEventListener('pointerdown',interrupt);
    feed.removeEventListener('wheel',interrupt);
  };
  const done = () => {
    cleanup();
    slot._motion = null;
    body._closing = false;
    body.hidden = !t.open;
    if (!t.open || touched || Math.abs(feed.scrollTop-scroll)>2 || !node.isConnected) return;
    const viewport = feed.getBoundingClientRect(), card = node.getBoundingClientRect();
    const space = card.top - viewport.top - 8;
    const clearance = feed.id === 'feed' && feed.scrollHeight - feed.scrollTop - feed.clientHeight >= 85 ? 58 : 12;
    const overflow = card.bottom - viewport.bottom + clearance;
    const shift = Math.min(space, Math.max(0,overflow));
    if (Math.abs(shift)>1) feed.scrollBy({top:shift,behavior:animate?'smooth':'instant'});
  };
  if (!animate || before === height) return done();
  feed.addEventListener('pointerdown',interrupt,{passive:true});
  feed.addEventListener('wheel',interrupt,{passive:true});
  const motion = slot._motion = slot.animate([
    {height:before+'px',opacity:before ? alpha : 0},
    {height:height+'px',opacity:t.open ? 1 : 0}
  ], {duration:t.open ? 200 : 155,easing:'cubic-bezier(.2,.75,.24,1)'});
  motion.onfinish = () => {
    if (slot._motion === motion) done();
    else cleanup();
  };
  motion.oncancel = cleanup;
}
function toolIcon(t) {
  if (t.isMcp) return 'code';
  const k = String(t.kind || '').toLowerCase();
  if (k === 'execute') return 'term';
  if (k === 'edit' || k === 'delete' || k === 'move') return 'diff';
  if (k === 'read') return 'file';
  if (k === 'search') return 'search';
  if (k === 'fetch') return 'globe';
  if (k === 'think') return 'thought';
  return 'gear';
}
function diffHTML(text) {
  const lines = String(text).split('\n');
  return lines.map((line, i) => {
    const next = lines[i + 1] || '';
    if (!line.startsWith('+') && !line.startsWith('-') && !line.startsWith('@@') && !line.startsWith(' ') &&
        line.trim() && (next.startsWith('@@') || next.startsWith('---') || next.startsWith('+++'))) {
      return `<span class="diff-file">${esc(line.trim())}</span>`;
    }
    const cls = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
    return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
  }).join('\n');
}
function msgBodyHTML(m) {
  if (m.tool) return toolHTML(m.tool);
  const user = m.role === 'user';
  let content = user ? Workbench.messageExtras(m) + esc(m.text) : md(m.text);
  if (m.art) content += Artwork.card(m);
  if (m.error) content += `<div class="failure">${esc(m.error)}${m.auth ? '<button data-action="login">'+(state.channel?'查看渠道':'去登录')+'</button>' : ''}</div>`;
  if (m.stopped || m.interrupted) content += `<p class="interrupted">${esc(m.stopped || '上次连接中断，本地回复可能不完整')}</p>`;
  if (m.pending && !m._hasTurnHead) content += `<div class="mstat">${esc(m.status || '正在思考…')}</div>`;
  return content;
}
function turnHeadHTML(m, liveText) {
  const live = !!(m.pending || m.streaming);
  const doneDur = !live ? displayDuration(m.turnDurationMs, 100) : '';
  const status = live
    ? `<span class="turn-status live mstat"><i class="turn-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></i><span>${esc(liveText || m.status || '思考中…')}</span></span>`
    : (doneDur ? `<span class="turn-status done">${esc(doneDur)}</span>` : '');
  const mark = icon(Picker.direct() ? 'chat' : Picker.anti() ? 'orbit' : 'run');
  return `<div class="mhead"><span class="mark">${mark}</span><span class="turn-agent">${Picker.label()}</span><span class="stamp">${esc(displayModelName(m.model))}</span>${status}</div>`;
}
const turnHeads = new WeakMap();
function ensureTurnHead(m, beforeNode) {
  if (!m || m.tool || m.role === 'user') return null;
  const feed = $('#feed');
  if (!feed) return null;
  let head = turnHeads.get(m);
  if (!head || !head.isConnected) {
    head = document.createElement('div');
    head.className = 'agent-turn-head';
    turnHeads.set(m, head);
    const anchor = beforeNode && beforeNode.parentElement === feed ? beforeNode : messageNodes.get(m);
    if (anchor && anchor.parentElement === feed) feed.insertBefore(head, anchor);
    else feed.appendChild(head);
  }
  m._hasTurnHead = true;
  head.dataset.live = String(!!(m.pending || m.streaming));
  head.innerHTML = turnHeadHTML(m, m._liveLabel || m.status);
  return head;
}
function syncTurnHead(m, liveLabel) {
  if (!m || m.tool || m.role === 'user') return;
  if (typeof liveLabel === 'string') m._liveLabel = liveLabel;
  const head = turnHeads.get(m);
  if (!head || !head.isConnected) return;
  const live = !!(m.pending || m.streaming);
  const status = live && $('.turn-status.live span',head);
  if (status) {
    const label = m._liveLabel || m.status || '思考中…';
    if (status.textContent !== label) status.textContent = label;
    return;
  }
  head.dataset.live = String(live);
  head.innerHTML = turnHeadHTML(m, m._liveLabel || m.status);
}
function messageHTML(m) {
  const user = m.role === 'user';
  const head = m.tool || m.commentary || user || m._hasTurnHead ? '' : `<div class="mhead"><span class="mark">${icon(Picker.direct()?'chat':Picker.anti()?'orbit':'run')}</span>${Picker.label()}<span class="stamp">${esc(displayModelName(m.model))}</span></div>`;
  return head + '<div class="mbody">' + msgBodyHTML(m) + '</div>' + messageActionsHTML(m);
}
function messageActionsHTML(m) {
  const user = m.role === 'user';
  let actions = '';
  if (!m.tool && !m.commentary && !m.pending && !m.streaming) {
    if (m.text) actions += `<button data-action="copy" aria-label="复制消息">${icon('copy')}</button>`;
    if (user) actions += `<button data-action="edit" aria-label="编辑后再发">${icon('new')}</button>`;
    if (m.text) actions += Workbench.messageActions(m);
    if (!user && (m.error || m.stopped || m.interrupted)) actions += '<button data-action="restore">重新编辑问题</button>';
  }
  return actions ? '<div class="macts">' + actions + '</div>' : '';
}
function messageNode(m) {
  const node = document.createElement('article');
  node.className = 'msg ' + (m.tool ? 'activity' : m.commentary ? 'commentary' : m.role);
  node.innerHTML = messageHTML(m);
  if (m.art) Artwork.watch(node);
  if (m.tool) updateTool(node,m.tool);
  node.onclick = ev => {
    const button = ev.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action?.startsWith('art')) return Artwork.action(button.dataset.action,m);
    switch (button.dataset.action) {
      case 'wrapCode': {
        const block = button.closest('.code');
        const wrap = block.classList.toggle('wrap');
        button.setAttribute('aria-pressed',String(wrap));
        break;
      }
      case 'code': copyText(button.closest('.code').querySelector('code').textContent); break;
      case 'copy': copyText(m.text); break;
      case 'edit': editPrompt(m); break;
      case 'restore': {
        const user = state.messages.slice(0,state.messages.indexOf(m)).reverse().find(item => item.role === 'user');
        if (user) editPrompt(user);
        break;
      }
      case 'tool': toggleTool(node,m.tool,$('#feed')); break;
      case 'copyCommand': copyText(stripShellWrapper(m.tool.cmd,false)); break;
      case 'copyTool': copyText(m.tool.output || m.tool.diff || m.tool.cmd || ''); break;
      case 'fixTool': {
        const t = m.tool;
        const head = t.cmd ? `命令 \`${stripShellWrapper(t.cmd)}\`` : `工具「${t.summary || t.name}」`;
        const codeTxt = Number.isFinite(t.exitCode) ? `（exit ${t.exitCode}）` : '';
        const tail = String(t.output || t.diff || '').trim().slice(-800);
        const prompt = `${head} 执行失败${codeTxt}，请结合报错定位原因并修复：` + (tail ? `\n\`\`\`\n${tail}\n\`\`\`` : '');
        Workbench.inputText(prompt);
        toast('已将报错摘要填入输入框');
        break;
      }
      case 'login': state.channel ? Workbench.channelDetail(state.channel) : Picker.signIn(); break;
      default: Workbench.messageAction(button.dataset.action,m,button);
    }
  };
  messageNodes.set(m, node);
  return node;
}
function render() {
  const feed = $('#feed');
  $('#hero').hidden = !!state.messages.length;
  $$('.agent-turn-head',feed).forEach(el => el.remove());
  $$('.step-group, .moss-thought',feed).forEach(el => el.remove());
  $$('.msg',feed).forEach(el => el.remove());
  let firstStepNode = null;
  for (const m of state.messages) {
    if (!m.tool && !m.commentary && m.role === 'assistant') {
      m._hasTurnHead = !!firstStepNode;
      const node = messageNode(m);
      feed.appendChild(node);
      if (firstStepNode) ensureTurnHead(m, firstStepNode);
      firstStepNode = null;
    } else {
      const node = messageNode(m);
      feed.appendChild(node);
      if ((m.tool || m.commentary) && !firstStepNode) firstStepNode = node;
      else if (m.role === 'user') firstStepNode = null;
    }
  }
  Workbench.foldSteps();
  if (state.messages.length) scrollBottom(true);
  else feed.scrollTop = 0;
}
const scheduled = new WeakSet(), renderedAt = new WeakMap(), deferredRender = new WeakMap();
// Preserve selection, focus, horizontal scroll and per-block wrapping during a
// stream. Only parse changed HTML into DOM nodes. Keep one cache per live body.
const liveMarkdown = new WeakMap();
function patchBlock(old, fresh) {
  if (old.nodeType === 3 && fresh.nodeType === 3 && fresh.data.startsWith(old.data)) {
    old.appendData(fresh.data.slice(old.length));
    return;
  }
  const wrapped = old.nodeType === 1 && fresh.nodeType === 1 &&
    old.matches('.code.wrap') && fresh.matches('.code');
  if (old.nodeType !== 1 || fresh.nodeType !== 1 || old.tagName !== fresh.tagName ||
      (!wrapped && (old.attributes.length !== fresh.attributes.length ||
       Array.from(fresh.attributes).some(attr => old.getAttribute(attr.name) !== attr.value)))) {
    old.replaceWith(fresh);
    return;
  }
  if (old.matches('.code')) {
    const lang = $('.bar span',fresh);
    if ($('.bar span',old).textContent !== lang.textContent) $('.bar span',old).replaceWith(lang);
    patchBlock($('code',old),$('code',fresh));
    return;
  }
  const nodes = Array.from(fresh.childNodes);
  while (old.childNodes.length > nodes.length) old.lastChild.remove();
  for (let i=0;i<nodes.length;i++) {
    const current = old.childNodes[i];
    if (!current) old.appendChild(nodes[i]);
    else if (!current.isEqualNode(nodes[i])) patchBlock(current,nodes[i]);
  }
}
function patchAnswer(node,m) {
  const body = $('.mbody',node);
  const prev = liveMarkdown.get(body);
  const next = streamMarkdown(m.text,prev);
  const fragment = document.createElement('template');
  if (!prev) body.replaceChildren();
  while (body.children.length > next.blocks.length) body.lastElementChild.remove();
  for (let i=next.keep;i<next.blocks.length;i++) {
    if (prev?.blocks[i] === next.blocks[i]) continue;
    fragment.innerHTML = next.blocks[i];
    const fresh = fragment.content.firstElementChild;
    if (!body.children[i]) body.appendChild(fresh);
    else patchBlock(body.children[i],fresh);
  }
  if (m.streaming) liveMarkdown.set(body,next);
  else {
    liveMarkdown.delete(body);
    node.insertAdjacentHTML('beforeend',messageActionsHTML(m));
  }
}
function patchMsg(m, follow = true) {
  // Long streams should leave room for touch input. Always flush a completed turn immediately.
  if (!m.streaming && deferredRender.has(m)) {
    clearTimeout(deferredRender.get(m));
    deferredRender.delete(m);
  }
  if (scheduled.has(m)) return;
  if (m.streaming && m.text?.length>8000 && renderedAt.has(m)) {
    const remaining=(m.text.length>40000?220:100)-(Date.now()-renderedAt.get(m));
    if (remaining>0) {
      if (!deferredRender.has(m)) deferredRender.set(m,setTimeout(()=>{
        deferredRender.delete(m);
        patchMsg(m,follow);
      },remaining));
      return;
    }
  }
  scheduled.add(m);
  requestAnimationFrame(() => {
    scheduled.delete(m);
    const node = messageNodes.get(m);
    if (!node || !state.messages.includes(m)) return;
    if (m.tool) {
      updateTool(node,m.tool);
      if (follow) scrollBottom();
      return;
    }
    if (m._hasTurnHead && !m.error && !m.stopped && !m.interrupted && !m.art &&
        (m.streaming || liveMarkdown.has($('.mbody',node))) && node.insertAdjacentHTML) {
      patchAnswer(node,m);
    } else {
      node.innerHTML = messageHTML(m);
      if (m.art) Artwork.watch(node);
    }
    if (m._hasTurnHead) {
      node.classList.toggle('empty-turn', !String(m.text || '').trim() && !m.error && !m.stopped && !m.interrupted);
      syncTurnHead(m);
    }
    if (m._webCalls) {
      linkAnswerToSearch(m._webCalls.map(a=>a.tool),$('.mbody',node));
      for (const item of m._webCalls) {
        const row = messageNodes.get(item);
        if (row) updateTool(row,item.tool);
      }
      delete m._webCalls;
    }
    renderedAt.set(m,Date.now());
    if (follow) scrollBottom();
  });
}
async function copyText(value) {
  try { await navigator.clipboard.writeText(value); toast('已复制'); return; } catch (_) {}
  const area = document.createElement('textarea');
  area.value = value; area.readOnly = true; area.style.cssText = 'position:fixed;top:0;left:-200vw;opacity:0';
  document.body.appendChild(area); area.select(); area.setSelectionRange(0, value.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) {}
  area.remove(); toast(ok ? '已复制' : '请长按文本复制');
}
function editPrompt(m) {
  const inp = $('#inp');
  if (inp.value.trim() && inp.value.trim() !== m.text.trim()) return toast('请先处理输入框中的草稿');
  const {refs,images} = promptParts(m);
  if (refs.length && state.refs.length && JSON.stringify(state.refs) !== JSON.stringify(refs)) return toast('请先移除当前引用');
  if (refs.length) { state.refs = refs; state.images = images; renderRef(); }
  inp.value = m.text;
  autosize(); updateSendState(); scheduleDraft(); inp.focus();
}
function renderRef() {
  Workbench.renderRefs();
}
function attach(path) { return Workbench.attach(path); }

/* Chat transport. Only a prompt still waiting for the initial handshake may fall back. */
function send(text, queued = null) {
  text = (text ?? '').trim() || attachmentPrompt(queued || state);
  if (!text || state.busy || state.resuming || state.readOnly || ACP.configPending) return;
  if (queued && state.queue[0] !== queued) return;
  const user = { role:'user', text, ...promptParts(queued || state) };
  if (Picker.direct() && (user.refs.length || !state.sid || !Picker.hasDirect())) {
    toast(user.refs.length?'纯聊天只发送文字，请先移除附件':'纯聊天未就绪，请重新连接'); return;
  }
  if ((Picker.anti() || state.channel || state.restricted) && (ACP.mode !== 'native' || !hasBridge || typeof Codex.acpPromptFor !== 'function')) {
    state.readOnly=true; engineStatus('error','所选权限或渠道需要原生引擎，消息未发送。'); return;
  }
  if (user.images.length && !(hasBridge && ACP.mode === 'native' && ACP.phase === 'ready' && ACP.images && typeof Codex.acpPromptImages === 'function')) {
    toast('当前引擎无法接收图片，请等待就绪或改为引用路径'); return;
  }
  let connectionId;
  if (hasBridge && ACP.mode === 'native') {
    const info = nativeState();
    connectionId = info.connectionId;
    if ((ACP.connectionId && connectionId!==ACP.connectionId) || !matchesProject(info) || (state.sid && info.sessionId && state.sid !== info.sessionId) ||
        (info.localId && info.localId !== state.id) || (typeof Codex.acpPromptFor === 'function' && !connectionId && !info.closed)) {
      state.readOnly = true;
      engineStatus('error','工作区或会话已变更，消息未发送。请先重新连接。');
      saveCurrent(); return;
    }
    if (info.busy || info.queued) return toast('已有任务正在运行，已保留输入内容');
    if (info.closed) {
      state.readOnly = true;
      if (ACP.phase !== 'auth') engineStatus('error',info.startupDiagnostic || '连接已断开，消息未发送。请先重新连接。');
      saveCurrent(); updateSendState(); return;
    }
  }
  const prompt = formatPrompt(user);
  const turns=Picker.direct() ? directHistory(state.messages,state.historyLimit) : null;
  if (queued) state.queue.shift();
  else {
    state.refs = []; state.images = []; renderRef();
    $('#inp').value = ''; autosize();
  }
  const ph = { role:'assistant', engine:state.engine, text:'', pending:true, streaming:true, status:'', model:modelValue('model'), startedAt:Date.now(), _hasTurnHead:true };
  if (connectionId && typeof Codex.acpPromptFor === 'function') ph.turnId = localId();
  state.acpMsg = ph; state.acpTools = Object.create(null); state.busy = true;
  state.messages.push(user,ph);
  $('#hero').hidden = true;
  const userNode = messageNode(user);
  userNode.classList.add('msg-enter');
  $('#feed').appendChild(userNode);
  const phNode = messageNode(ph);
  phNode.classList.add('msg-enter', 'empty-turn');
  $('#feed').appendChild(phNode);
  ensureTurnHead(ph, phNode);
  scrollBottom(true); updateSendState(); renderSettings(); saveCurrent();
  if (!hasBridge) {
    setTimeout(() => {
      if (state.acpMsg !== ph) return;
      ph.text = '浏览器预览没有连接本地引擎，消息未发送。';
      finishTurn();
    }, 420);
    return;
  }
  if (ACP.mode === 'native' && (ph.turnId || typeof Codex.acpPrompt === 'function')) {
    try {
      ph.status = ACP.status || '思考中…';
      const id = turns ? Codex.directPrompt(connectionId,state.id,ph.turnId,prompt,JSON.stringify({
          channel:state.channel,model:state.channelModel,session:state.sid,local:state.id,turns
        })) : user.images.length ? Codex.acpPromptImages(connectionId,state.id,ph.turnId,prompt,JSON.stringify(user.images)) :
        ph.turnId ? Codex.acpPromptFor(connectionId,state.id,ph.turnId,prompt) : Codex.acpPrompt(prompt);
      if (String(id) === '-1') {
        // A synchronous refusal is a definite non-submit. Preserve the exact references and
        // queued item, distinct from errors after an engine has already accepted the turn.
        if (queued)state.queue.unshift(queued);
        else {
          $('#inp').value=user.text;state.refs=user.refs;state.images=user.images;renderRef();autosize();
        }
        Workbench.pauseQueue();
        const reason=nativeState().lastError || '未能发送，请检查连接。';
        return finishWithError(reason+(queued?' 待发消息已保留，队列已暂停。':' 已保留草稿。'));
      }
      ACP.queuedPrompt = id === 'queued' && !user.images.length ? prompt : null;
      state.job = 'acp:' + id;
      patchMsg(ph);
    } catch (e) { finishWithError(String(e)); }
  } else {
    ACP.mode = 'http'; startHttp(prompt, ph);
  }
}
function finishTurn(result = {}) {
  const m = state.acpMsg;
  if (!m) return;
  if (typeof Plugins !== 'undefined') Plugins.finishTurnThoughts?.();
  const stopping = state.stopping;
  clearApprovals();
  clearTimeout(cancelT);
  const cancelled = result.stopReason === 'cancelled';
  if (cancelled) m.stopped = result.notice || '已停止';
  if (!m.text && !m.error && !cancelled) m.text = '本轮已结束，没有文本输出。';
  for (const activity of Object.values(state.acpTools)) {
    if (activity.tool.status === 'run') {
      activity.tool.status = cancelled || m.error ? 'stopped' : 'ended'; patchMsg(activity);
    }
  }
  if (!cancelled && !m.error) {
    const searches = Object.values(state.acpTools).filter(a=>a.tool.web);
    if (searches.length) m._webCalls = searches;
  }
  if (m.startedAt && !m.turnDurationMs) m.turnDurationMs = Math.max(0, Date.now() - m.startedAt);
  Object.assign(m,{ pending:false, streaming:false, status:'', _liveLabel:'' });
  Object.assign(state,{ busy:false, stopping:false, job:null, acpMsg:null, acpTools:Object.create(null) });
  ACP.queuedPrompt = null;
  // The feed has overflow-anchor disabled. Preserve the visible answer when the
  // steps above it disappear, or show their summary if the reader was inside them.
  const feed = $('#feed');
  const answer = messageNodes.get(m);
  const head = turnHeads.get(m);
  const anchor = !stickBottom && head?.parentElement === feed && answer?.parentElement === feed;
  const top = anchor && feed.getBoundingClientRect().top;
  const before = anchor && answer.getBoundingClientRect().top;
  Workbench.foldSteps(stickBottom ? m : null);
  syncTurnHead(m);
  if (anchor && head.closest('.step-group')) {
    if (before <= top) feed.scrollTop += answer.getBoundingClientRect().top - before;
    else feed.scrollTop += Math.min(0, head.closest('summary').getBoundingClientRect().top - top);
  }
  patchMsg(m); updateSendState(); renderSettings(); saveCurrent(); scrollBottom();
  if (panel === 'drawer') renderSessions();
  Workbench.afterTurn(m,result,stopping);
}
function finishWithError(text, auth = false) {
  if (!state.acpMsg) return;
  state.acpMsg.error = String(text || '连接异常');
  state.acpMsg.auth = auth;
  finishTurn();
}
function disconnectTurn(m) {
  if (m !== state.acpMsg) return;
  if (ACP.mode === 'http') stopHttpBridge();
  else if (hasBridge) { try { Codex.acpStop?.(); } catch (_) {} }
  if (hasBridge) engineStatus('idle');
  finishTurn({stopReason:'cancelled',notice:hasBridge ? '已断开连接，请检查任务执行结果' : '已停止'});
  if (state.sid && hasBridge) warmUp({ resume:state.sid });
  else if (hasBridge && state.messages.some(x => x.role === 'assistant' && x.text)) historyNotice('连接已断开，原会话仅可查看。');
}
async function stopTurn() {
  const m = state.acpMsg;
  if (!m || state.stopping) return;
  if (m.artJob) {
    Codex.imageCancel(m.turnId);
    return finishTurn({stopReason:'cancelled',notice:'已停止等待，渠道可能仍会完成请求'});
  }
  state.stopping = true; ACP.queuedPrompt = null;
  clearApprovals();
  m.status = '正在停止…'; patchMsg(m); updateSendState();
  cancelT = setTimeout(() => disconnectTurn(m),5000);
  try {
    if (!hasBridge) return disconnectTurn(m);
    if (ACP.mode === 'native') {
      const result = Codex.acpCancel?.();
      if (result === 'sent') return;
      if (result === 'noop') {
        // A completion event might already be on its way from the reader thread.
        clearTimeout(cancelT); cancelT = setTimeout(() => disconnectTurn(m),350); return;
      }
    } else if (httpBridge?.submitted) {
      const bridge = httpBridge;
      const r = await fetch(bridge.base + '/cancel', { method:'POST' });
      if (bridge !== httpBridge || state.acpMsg !== m) return;
      if (r.ok && (await r.json()).ok) return;
    }
  } catch (_) {}
  disconnectTurn(m);
}
function escalateToHttp(ph) {
  const prompt = ACP.queuedPrompt;
  ACP.queuedPrompt = null; ACP.mode = 'http'; state.job = null;
  try { Codex.acpStop?.(); } catch (_) {}
  engineStatus('starting', '正在连接备用通道…', []);
  startHttp(prompt, ph);
}
let installDismissed = false;
function updateInstallProgress(data) {
  const overlay = $('#installOverlay');
  if (!overlay) return;
  const pct = Math.max(0, Math.min(100, Math.round(Number(data?.percent) || 0)));
  const done = !!data?.done || pct >= 100;
  $('#installPct').textContent = pct + '%';
  $('#installStep').textContent = data?.step || (done ? 'Ubuntu 运行时已就绪' : '正在安装 Ubuntu 运行环境…');
  const circ = 263.9;
  $('#installArc').style.strokeDashoffset = String((circ * (1 - pct / 100)).toFixed(1));
  $('#installBarFill').style.width = pct + '%';
  $('#installDirect').hidden = !Picker.hasDirect();
  if (done) {
    setTimeout(() => { overlay.hidden = true; installDismissed = false; }, 320);
  } else if (!installDismissed) {
    overlay.hidden = false;
  }
}
function hideInstallOverlay() {
  const overlay = $('#installOverlay');
  if (overlay) overlay.hidden = true;
  installDismissed = false;
}
function handleAcpEvent(kind, text) {
  if (ACP.mode !== 'native') return;
  if (kind === 'acp_install') return updateInstallProgress(json(text));
  if (kind === 'acp_permission') return requestApproval(json(text));
  if (kind === 'acp_permission_clear') return removeApproval(json(text).requestId);
  const m = state.acpMsg;
  if (kind === 'acp_status') {
    engineStatus('starting', text);
    if (m?.pending && !state.stopping) { m.status = text; patchMsg(m); }
  } else if (kind === 'acp_ready') {
    hideInstallOverlay();
    const info = nativeState();
    const capabilities = json(text);
    if (!matchesProject(info) || (capabilities.engine && capabilities.engine!==state.engine) ||
        (ACP.connectionId && info.connectionId!==ACP.connectionId) || (info.localId && info.localId!==state.id)) return;
    if (state.resuming && state.sid && info.sessionId && state.sid !== info.sessionId) return;
    state.sid = info.sessionId || state.sid;
    state.resuming = false;
    ACP.queuedPrompt = null;
    if (info.auth && info.auth !== 'unknown') ACP.auth = info.auth;
    historyNotice();
    if (capabilities.sshHostId || info.sshHostId) {
      state.sshHost = {
        id: capabilities.sshHostId || info.sshHostId,
        name: capabilities.sshHostLabel || info.sshHostLabel || capabilities.sshHostId || info.sshHostId,
        workdir: capabilities.sshRemoteWorkdir || info.sshRemoteWorkdir || '~',
      };
    }
    ACP.images = capabilities.agentCapabilities?.promptCapabilities?.image === true;
    ACP.modes = capabilities.modes || null;
    engineStatus('ready', '', capabilities.configOptions);
    Workbench.renderThread();
    if (m?.pending && !state.stopping) { m.status = '正在思考…'; m.model = modelValue('model'); patchMsg(m); }
    if (state.messages.length) saveCurrent();
  } else if (kind === 'acp_options') {
    const update=json(text);
    if (update.modes) ACP.modes=update.modes;
    if (Array.isArray(update.configOptions)) ACP.options=update.configOptions;
    if (ACP.configPending?.viaModes && update.modes && Plugins.resolveOfficialModes()?.current?.value === ACP.configPending.value) {
      return finishConfig();
    }
    renderSettings();
  } else if (kind === 'acp_config') {
    const update=json(text);
    if (update.modes) ACP.modes=update.modes;
    if (ACP.configPending?.viaModes) {
      if (Array.isArray(update.configOptions)) ACP.options=update.configOptions;
      return renderSettings();
    }
    finishConfig('',update.configOptions);
  } else if (kind === 'acp_config_error') {
    finishConfig(text || '未能更改配置');
  } else if (['acp_auth','acp_error','acp_start_error','acp_runtime_error'].includes(kind)) {
    hideInstallOverlay();
    const auth = kind === 'acp_auth';
    const info = nativeState();
    if (Picker.direct() && kind==='acp_error' && !info.closed && info.ready &&
        info.connectionId===ACP.connectionId && matchesProject(info)) {
      if (!m || (info.turnId && info.turnId!==m.turnId)) return;
      engineStatus('ready');
      finishWithError(text,/未授权|401|403/.test(text));
      return;
    }
    if (auth || info.closed) {
      ACP.options=[]; ACP.modes=null; ACP.images=false;
      if (ACP.configPending) finishConfig('连接中断，请重新检查会话设置');
    }
    if (auth) state.readOnly=true;
    if (state.resuming) {
      state.resuming = false; historyNotice('恢复失败，已保留本地记录。');
    } else if (state.sid && state.messages.length && (auth || info.closed)) {
      state.readOnly = true;
    }
    if (m && kind === 'acp_start_error' && ACP.queuedPrompt && !state.sid && !state.stopping && !Picker.anti() && !state.channel && !state.restricted) return escalateToHttp(m);
    const diagnostic = info.connectionId === ACP.connectionId && info.startupDiagnostic;
    const detail = text || '连接异常，请重新连接或重试';
    engineStatus(auth ? 'auth' : 'error', diagnostic || (m && !auth ? '本轮未完成，请检查下方详情' : detail));
    if (m) finishWithError(detail, auth);
  } else if (m && kind === 'acp_done') {
    const result = json(text);
    if (result.mobileTurn && result.mobileTurn !== m.turnId) return;
    if (result.stopReason !== 'cancelled') {
      if (!state.channel) ACP.auth = 'logged_in';
      if (ACP.phase !== 'ready') engineStatus('ready');
    }
    finishTurn(result);
  } else if (kind === 'acp_update' && !state.stopping) {
    if (m) ACP.queuedPrompt = null;
    handleAcpUpdate(text);
  }
}
function appendChunk(text) {
  const m = state.acpMsg;
  if (!m || state.stopping || typeof text !== 'string' || !text) return;
  if (!stickBottom) showNewContent(true);
  const firstDirectChunk = !m.text && m.engine === 'direct';
  if (m.boundary && m.text) m.text += '\n\n';
  m.boundary = false; m.pending = false; m.status = ''; m.text += text;
  syncTurnHead(m, '正在回复…');
  patchMsg(m);
  // Preserve the first visible words even if Android reclaims the process before
  // the first periodic checkpoint. Later deltas share the existing write timer.
  if (firstDirectChunk) saveCurrent();
  else checkpoint();
}
function handleAcpUpdate(raw) {
  const payload = json(raw);
  if (payload.sessionId && state.sid && payload.sessionId !== state.sid) return;
  if (payload.mobileTurn && payload.mobileTurn !== state.acpMsg?.turnId) return;
  // Mode changes can arrive while idle. Apply only after the connection and session checks.
  const u = payload.update || {};
  if (u.sessionUpdate === 'current_mode_update') {
    const value = u.currentModeId || u.modeId;
    if (value) {
      if (ACP.modes) ACP.modes.currentModeId = value;
      const option = Picker.option('mode');
      if (option) option.currentValue = value;
      renderSettings();
    }
    return;
  }
  if (!state.acpMsg) return;
  if (payload.mobileTurn && Number.isInteger(payload.mobileSequence)) {
    if (payload.mobileSequence <= (state.acpMsg.sequence || 0)) return;
    state.acpMsg.sequence = payload.mobileSequence;
  }
  if (typeof Plugins !== 'undefined') Plugins.handleThoughtUpdate?.(u);
  switch (u.sessionUpdate) {
    case 'agent_message_chunk':
      if (u.content?.type === 'text') appendChunk(u.content.text);
      if (u._meta?.['codex-acp-bridge/completed']) state.acpMsg.boundary = true;
      break;
    case 'tool_call': case 'tool_call_update':
      if (!isHookNoise(u)) upsertAcpTool(u);
      break;
    case 'usage_update':
      if (Number.isFinite(u.used) && Number.isFinite(u.size) && u.size > 0) state.usage = {used:u.used, size:u.size};
      break;
    case 'config_option_update':
      if (Array.isArray(u.configOptions)) { ACP.options = u.configOptions; renderSettings(); }
      break;
  }
}
function isHookNoise(u) {
  const title = String(u.title || u.name || '');
  if (/^\s*hook\b/i.test(title)) return true;
  const tid = String(u.toolCallId || u.id || '');
  if (/^codex-hook[-:]/i.test(tid)) return true;
  if (/hook/i.test(tid) && /sessionStart|userPromptSubmit|SessionStart|UserPromptSubmit/i.test(tid)) return true;
  const raw = u.rawInput;
  if (raw && typeof raw === 'object') {
    try {
      const s = JSON.stringify(raw);
      if (/hook/i.test(s) && /sessionStart|userPromptSubmit|SessionStart|UserPromptSubmit/.test(s)) return true;
    } catch (_) {}
  }
  return false;
}

function splitInterimCommentary() {
  const cur = state.acpMsg;
  if (!cur || !cur.text || !cur.text.trim()) return null;
  const idx = state.messages.indexOf(cur);
  if (idx < 0) return null;
  const note = { role:'assistant', engine:cur.engine, text:cur.text.trim(), commentary:true };
  state.messages.splice(idx, 0, note);
  cur.text = '';
  cur.boundary = false;
  const noteNode = messageNode(note);
  noteNode.classList.add('msg-enter');
  const anchor = messageNodes.get(cur);
  if (anchor && anchor.parentElement === $('#feed')) $('#feed').insertBefore(noteNode, anchor);
  else $('#feed').appendChild(noteNode);
  const curNode = messageNodes.get(cur);
  if (curNode) curNode.classList.add('empty-turn');
  patchMsg(cur, false);
  return noteNode;
}
function upsertAcpTool(u) {
  const id = u.toolCallId || u.id || 'tool-' + Date.now();
  let m = Object.hasOwn(state.acpTools,id) && state.acpTools[id];
  if (!m) {
    splitInterimCommentary();
    m = { role:'assistant', tool:newTool() };
    state.acpTools[id] = m;
    const idx = state.messages.indexOf(state.acpMsg);
    if (idx < 0) return;
    state.messages.splice(idx,0,m);
    const node = messageNode(m);
    node.classList.add('msg-enter');
    $('#feed').insertBefore(node,messageNodes.get(state.acpMsg));
  }
  const t = m.tool;
  if (!stickBottom) showNewContent(true);
  mergeAcpTool(t,u);
  if (state.acpMsg) {
    const running = Object.values(state.acpTools).filter(item => item.tool.status === 'run').length;
    const label = running
      ? running > 1 ? '正在执行 ' + running + ' 项' : '执行中'
      : t.status === 'bad' ? '工具失败' : '处理中…';
    syncTurnHead(state.acpMsg, label);
  }
  patchMsg(m); checkpoint();
}
// The main chat and each Hive turn own separate records. Never put commands or logs in history.
function newTool() {
  return {name:'工具',cmd:'',status:'run',output:'',open:false,verb:'工具',summary:'',kind:'',
    exitCode:null,diff:'',diffStats:null,startedAt:Date.now(),durationMs:null,isMcp:false};
}
function inferToolKind(name, explicitKind) {
  const k = String(explicitKind || '').toLowerCase();
  if (k && k !== 'other' && k !== 'tool') return k;
  const n = String(name || '').trim().toLowerCase();
  if (/^(?:run_command|execute_command|shell|bash|sh|terminal|exec|command_status)$/.test(n)) return 'execute';
  if (/^(?:read_file|view_file|view_file_outline|view_code_item|list_dir|list_directory)$/.test(n)) return 'read';
  if (/^(?:write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content|apply_patch|create_file)$/.test(n)) return 'edit';
  if (/^(?:delete_file|remove_file)$/.test(n)) return 'delete';
  if (/^(?:move_file|rename_file)$/.test(n)) return 'move';
  if (/^(?:grep_search|find_by_name|codebase_search|file_search|ripgrep)$/.test(n)) return 'search';
  if (/^(?:search_web|web_search|websearch|read_url_content|fetch_url|open_url)$/.test(n)) return 'fetch';
  return k;
}
function rawToolPath(raw) {
  if (!raw || typeof raw !== 'object') return '';
  return raw.path || raw.file_path || raw.Path || raw.TargetFile || raw.AbsolutePath || raw.DirectoryPath || raw.SearchPath || '';
}
function rawToolQuery(raw) {
  if (!raw || typeof raw !== 'object') return '';
  return raw.query || raw.pattern || raw.Query || raw.Pattern || '';
}
function rawToolUrl(raw) {
  if (!raw || typeof raw !== 'object') return '';
  return raw.url || raw.Url || raw.URI || raw.uri || '';
}
function mergeAcpTool(t,u) {
  const prevStatus = t.status;
  const inferred = inferToolKind(u.title || u.name || t.name, u.kind || t.kind);
  if (inferred) t.kind = inferred;
  const raw = u.rawInput || u.rawOutput;
  const cmd = raw?.command || raw?.cmd || raw?.CommandLine;
  if (cmd) {
    t.cmd = Array.isArray(cmd) ? cmd.join(' ') : String(cmd);
    // A single parsed command preserves the original newlines and embedded quotes.
    const actions = raw.commandActions;
    const inner = actions?.length === 1 && actions[0]?.command;
    const unwrapped = stripShellWrapper(t.cmd,false);
    if (typeof inner === 'string' && inner && (inner === unwrapped ||
        inner.replace(/"/g,'\\"') === unwrapped)) t.cmd = inner;
  }
  const shown = toolDisplay(u, t);
  if (u.title || u.name) t.name = String(u.title || u.name);
  if (shown.verb) t.verb = shown.verb;
  if (shown.summary) t.summary = shown.summary;
  if (shown.isMcp) t.isMcp = true;
  if (u.status) t.status = ({ completed:'ok', ok:'ok', failed:'bad', error:'bad', cancelled:'stopped', stopped:'stopped' })[u.status] || 'run';
  mergeToolOutput(t, toolContentText(u.content));
  mergeToolOutput(t, toolRawText(u));
  const diff = toolChangesText(u);
  if (diff) { t.diff = diff; t.diffStats = diffStats(diff); }
  const code = toolExitCode(u);
  if (code !== null) t.exitCode = code;
  // ACP completion acknowledges the call. A command may still exit unsuccessfully.
  if (t.status === 'ok' && t.kind === 'execute' && Number.isFinite(t.exitCode) && t.exitCode !== 0) t.status = 'bad';
  const duration = u.rawOutput?.durationMs ?? u.rawInput?.durationMs;
  if (typeof duration === 'number' && Number.isFinite(duration)) t.durationMs = duration;
  else if (prevStatus === 'run' && t.status !== 'run' && t.startedAt && t.durationMs == null) t.durationMs = Math.max(0, Date.now() - t.startedAt);
  mergeWebReceipt(t,u);
  if (t.status === 'bad' && prevStatus !== 'bad') t.open = true;
}
function webTarget(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https?:\/\/[^\s<>]+$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.hostname ? url : null;
  } catch (_) { return null; }
}
function webLinks(entries) {
  const links = new Map();
  for (const item of entries) {
    const url = webTarget(typeof item === 'string' ? item : item?.url);
    if (!url || links.has(url.href)) continue;
    links.set(url.href, {url:url.href,host:url.host,title:typeof item.title === 'string' ? item.title.trim().slice(0,150) : ''});
    if (links.size >= 6) break;
  }
  return [...links.values()];
}
function mergeWebReceipt(t,u) {
  const raw = u.rawOutput || u.rawInput;
  const toolName = String(u.title || u.name || t.name || '').trim();
  const isUrlRead = /^(?:read_url_content|fetch_url|open_url)$/i.test(toolName);
  if (!(t.web || u.rawInput?.type === 'webSearch' || raw?.type === 'webSearch' || isUrlRead ||
      (t.kind === 'fetch' && /^(?:web_?search|search_web)$/i.test(toolName)))) return;
  const web = t.web ||= {queries:[],links:[]};
  if (isUrlRead && !web.action) web.action = 'openPage';
  const action = raw?.action || u.rawInput?.action;
  const terms = [rawToolQuery(u.rawInput), rawToolQuery(raw), action?.query, action?.pattern];
  if (Array.isArray(action?.queries)) terms.push(...action.queries.slice(0,8));
  for (const term of terms) {
    if (typeof term !== 'string' || !term.trim()) continue;
    const q = term.trim().slice(0,512);
    if (web.queries.length < 8 && !web.queries.includes(q)) web.queries.push(q);
  }
  const target = webTarget(action?.url || rawToolUrl(raw) || rawToolUrl(u.rawInput));
  if (target) web.target = target.href;
  if (action?.type && action.type !== 'other') web.action = action.type;
  const sources = [raw?.results,raw?.sources,action?.sources].flatMap(a=>Array.isArray(a)?a.slice(0,20):[]);
  if (sources.length) web.links = webLinks([...web.links,...sources]);
  t.kind = 'fetch';
  t.verb = web.action === 'openPage' ? '打开网页' : web.action === 'findInPage' ? '页内查找' : '搜索网页';
  t.summary = web.queries[0] || webTarget(web.target)?.host || '';
  // codex-acp can send in_progress even on the final webSearch receipt.
  if (Number.isFinite(raw?.completedAtMs)) {
    if (t.status === 'run') t.status = 'ended';
    if (Number.isFinite(raw.startedAtMs) && raw.completedAtMs >= raw.startedAtMs)
      t.durationMs = raw.completedAtMs - raw.startedAtMs;
  }
}
function linkAnswerToSearch(tools,body) {
  // Links in the reply belong to the whole turn. Never present them as search results.
  const web = tools.filter(t=>t.web && t.status !== 'bad' && t.status !== 'stopped');
  if (web.length !== 1 || !body) return;
  const receipt = web[0].web;
  if (receipt.links.length || receipt.target || receipt.answer) return;
  receipt.answer = webLinks($$('a[href]',body).map(a=>({url:a.getAttribute('href'),title:a.textContent})));
}
function renderWebReceipt(box,t) {
  if (!t.web) return;
  const web = t.web;
  const sig = JSON.stringify(web);
  if (box._web === sig) return;
  box._web = sig;
  const lines = web.queries.map(q=>'<div class="tool-query">'+icon('search')+'<span>'+esc(q)+'</span></div>');
  const links = web.target ? webLinks([web.target]) : web.links.length ? web.links : web.answer || [];
  if (links.length) {
    lines.push('<div class="tool-source-label">'+(web.target?'访问地址':web.links.length?'工具返回的来源':'回答中的链接')+'</div>');
    const rows = links.map(({url,host,title}) =>
      '<a href="'+esc(url)+'" rel="noreferrer noopener">'+icon('globe')+'<span><b>'+esc(host)+'</b><small>'+
      esc(title || url)+'</small></span>'+icon('right')+'</a>');
    lines.push(...rows.slice(0,2));
    if (rows.length > 2) {
      const open = box.querySelector('.tool-more')?.open ? ' open' : '';
      const label = web.links.length ? '来源' : '链接';
      lines.push('<details class="tool-more"'+open+'><summary><span>查看其余 '+(rows.length-2)+' 条'+label+'</span>'+
        '<span>收起更多'+label+'</span>'+icon('down')+'</summary>'+rows.slice(2).join('')+'</details>');
    }
  }
  box.hidden = !lines.length;
  box.innerHTML = lines.join('');
}
function toolChangeList(u) {
  const raw = u.rawInput && typeof u.rawInput === 'object' ? u.rawInput : null;
  const out = u.rawOutput && typeof u.rawOutput === 'object' ? u.rawOutput : null;
  const list = Array.isArray(raw?.changes) ? raw.changes : Array.isArray(out?.changes) ? out.changes : null;
  return Array.isArray(list) ? list : [];
}
function toolChangePaths(u) {
  const paths = toolChangeList(u).map(c => c && shortenToolPath(c.path || c.file_path || '')).filter(Boolean);
  if (!paths.length) return '';
  return paths.slice(0, 2).join('、') + (paths.length > 2 ? ` 等 ${paths.length} 个文件` : '');
}
function toolChangesText(u) {
  const list = toolChangeList(u);
  if (!list.length) return '';
  return list.map(c => {
    const path = shortenToolPath(c.path || c.file_path || '');
    const diff = c.diff || c.patch || '';
    return (path ? path + '\n' : '') + diff;
  }).filter(Boolean).join('\n');
}
function toolDisplay(u, t) {
  const title = String(u.title || u.name || t.name || '').trim();
  const kind = inferToolKind(title, u.kind || t.kind);
  const raw = u.rawInput && typeof u.rawInput === 'object' ? u.rawInput : null;
  const mcpMatch = title.match(/^mcp(?:__|[:/])([A-Za-z0-9._-]+)(?:__|[:/])(.+)$/i) ||
    title.match(/^([A-Za-z0-9_-]+):([A-Za-z0-9_.-]+)$/);
  if (mcpMatch && !/^(?:https?|file)$/i.test(mcpMatch[1])) {
    return { verb: 'MCP', summary: `${mcpMatch[1]} · ${mcpMatch[2]}`, isMcp: true };
  }
  const map = { execute:'运行', edit:'编辑', read:'读取', delete:'删除', move:'移动', search:'搜索', fetch:'网页', think:'思考', switch_mode:'模式' };
  let verb = map[kind] || '';
  let summary = '';
  const pathArg = shortenToolPath(rawToolPath(raw));
  const queryArg = rawToolQuery(raw);
  const urlArg = rawToolUrl(raw);
  const genericName = /^[a-z]+(?:_[a-z0-9]+)+$/i.test(title);
  const cleanTitle = genericName ? '' : title;
  if (kind === 'execute') summary = commandSummary(t.cmd || cleanTitle || '终端命令');
  else if (kind === 'edit' || kind === 'delete' || kind === 'move') summary = toolChangePaths(u) || pathArg || (title === 'file change' || genericName ? '文件改动' : title);
  else if (kind === 'read') summary = pathArg || shortenToolPath(cleanTitle.replace(/^(?:read|view|open)\s+/i, '')) || '文件';
  else if (kind === 'fetch') summary = urlArg || queryArg || cleanTitle || '网页请求';
  else if (kind === 'search') summary = (queryArg && pathArg ? `${queryArg} · ${pathArg}` : queryArg || pathArg) || cleanTitle || '项目内容';
  else if (title) summary = title;
  if (!verb) {
    const m = title.match(/^(读取|编辑|写入|运行|搜索|查找|查看|执行|修改|创建|删除|网页|思考)\s*(.*)$/);
    if (m) { verb = m[1]; summary = m[2] || title; }
    else { verb = '工具'; summary = title; }
  }
  // A status-only update may repeat the generic title but omit the original target.
  if (t.summary && title === t.name && !toolChangeList(u).length &&
      !(pathArg || urlArg || queryArg || raw?.cmd || raw?.command || raw?.CommandLine)) {
    summary = t.summary;
  }
  if (!summary) summary = cleanTitle || '工具调用';
  return { verb, summary, isMcp: false };
}
function toolRawText(u) {
  const parts = [];
  const push = s => { if (typeof s === 'string' && s) parts.push(s); };
  if (typeof u.delta === 'string') push(u.delta);
  else if (u.delta && typeof u.delta === 'object') push(u.delta.text || u.delta.output || u.delta.stdout || u.delta.stderr || '');
  if (typeof u.chunk === 'string') push(u.chunk);
  else if (u.chunk && typeof u.chunk === 'object') push(u.chunk.text || u.chunk.output || u.chunk.stdout || u.chunk.stderr || '');
  const raw = u.rawOutput;
  if (typeof raw === 'string') push(raw);
  else if (raw && typeof raw === 'object') {
    if (typeof raw.aggregatedOutput === 'string') push(raw.aggregatedOutput);
    else if (typeof raw.formatted_output === 'string') push(raw.formatted_output);
    else if (typeof raw.output === 'string') push(raw.output);
    else {
      if (typeof raw.stdout === 'string') push(raw.stdout);
      if (typeof raw.stderr === 'string') push((raw.stdout ? '\n' : '') + raw.stderr);
    }
  }
  return parts.join('');
}
function mergeToolOutput(t, text) {
  if (!text) return;
  if (text === t.output) return;
  if (t.output && text.startsWith(t.output)) t.output = text;
  else if (t.output && t.output.endsWith(text)) return;
  else t.output += text;
  if (t.output.length > 12000) t.output = t.output.slice(-12000);
}
function toolExitCode(u) {
  const raw = u.rawOutput && typeof u.rawOutput === 'object' ? u.rawOutput : null;
  for (const cand of [u.exitCode, u.exit_code, raw?.exitCode, raw?.exit_code, raw?.code]) {
    if (typeof cand === 'number' && Number.isFinite(cand)) return cand;
  }
  return null;
}
function toolContentText(content) {
  if (!Array.isArray(content)) return '';
  let out = '';
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'content' && item.content) {
      if (item.content.type === 'text') out += item.content.text || '';
      else out += '\n' + JSON.stringify(item.content) + '\n';
    } else if (item.type === 'text') {
      out += item.text || '';
    } else if (item.type === 'diff') {
      out += `\n--- ${item.path || ''}\n${item.oldText || ''}\n+++\n${item.newText || ''}\n`;
    }
  }
  return out;
}

function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }

/** 读同目录的 acp-bridge.mjs：先同步 XHR（file:// 下 status 为 0 也算成功），
 *  失败再退回 fetch。两条都失败才报错。 */
async function loadLocalText(name) {
  try {
    const x = new XMLHttpRequest();
    x.open('GET', name, false);
    x.send(null);
    if ((x.status === 200 || x.status === 0) && x.responseText && x.responseText.length > 200) {
      return x.responseText;
    }
  } catch (_) {}
  try {
    const r = await fetch(name, { cache: 'no-store' });
    if (r.ok) {
      const t = await r.text();
      if (t && t.length > 200) return t;
    }
  } catch (_) {}
  return null;
}

// 端口和会话凭据只从本次启动的子进程读取，不能连接意外占用端口的服务。
function acceptBridgeOutput(bridge, kind, text) {
  if (kind === 'exit' || kind === 'error') {
    bridge.fail(new Error('本地桥已退出，请检查 Ubuntu 运行时和 Node。'));
    return;
  }
  if (kind !== 'out' || bridge.stream) return;
  let hello;
  try { hello = JSON.parse(text); } catch (_) { return; }
  if (hello?.bridge !== 'codex-mobile' || !Number.isInteger(hello.port) || hello.port < 1 ||
      hello.port > 65535 || !/^[0-9a-f]{48}$/.test(hello.accessKey)) return;
  bridge.base = 'http://127.0.0.1:' + hello.port + '/' + hello.accessKey;
  try {
    const stream = bridge.stream = new EventSource(bridge.base + '/events');
    stream.onmessage = ev => {
      if (httpBridge !== bridge) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (msg?.type === 'hello') bridge.connected();
      else if (msg) onBridgeEvent(msg);
    };
    // SSE 重连不能补齐漏掉的操作结果，断开后由用户决定是否重试。
    stream.onerror = () => bridge.fail(new Error('本地连接已断开，请检查执行结果后再重试。'));
  } catch (e) { bridge.fail(e); }
}

async function ensureHttpBridge(ph) {
  if (httpBridge) return httpBridge.ready;
  const src = await loadLocalText('acp-bridge.mjs');
  if (state.acpMsg !== ph) return;
  if (!src || src.length < 200) throw new Error('assets/www/acp-bridge.mjs 缺失或为空');
  const bridge = httpBridge = {};
  bridge.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => bridge.fail(new Error('本地连接启动超时。')), 30000);
    bridge.connected = () => { clearTimeout(timer); resolve(bridge); };
    bridge.reject = e => { clearTimeout(timer); reject(e); };
    bridge.fail = e => {
      if (httpBridge !== bridge) return;
      stopHttpBridge();
      if (ACP.mode !== 'http') return;
      if (state.sid) state.readOnly = true;
      engineStatus('error',e.message);
      if (state.acpMsg) finishWithError(e.message);
    };
    // 直接把脚本交给 Node。避免并发写临时文件，也不把访问凭据传入命令行。
    const version = String(JSON.parse(Codex.info()).version || 'unknown').replace(/[^a-z0-9.-]/gi, '');
    const cmd = `export ACP_CLIENT_VERSION='${version}' ACP_CWD="$PWD"; exec /opt/node/bin/node --input-type=module -e "$(printf '%s' '${b64utf8(src)}' | base64 -d)"`;
    bridge.job = execInProject(cmd);
    if (!bridge.job) throw Error('未能在此目录启动本地桥');
  });
  return bridge.ready;
}

async function startHttp(prompt, ph) {
  ph.pending = true;
  ph.status = '正在连接本地 ACP 桥…';
  patchMsg(ph);
  try {
    const bridge = await ensureHttpBridge(ph);
    if (!bridge || httpBridge !== bridge || state.acpMsg !== ph) return;
    if (state.stopping) return;
    bridge.submitted = true;
    const r = await fetch(bridge.base + '/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: prompt }),
    });
    if (httpBridge !== bridge || state.acpMsg !== ph) return;
    if (!r.ok) throw new Error('本地桥提交失败，HTTP ' + r.status);
    if (ph.pending) { ph.status = '思考中…'; patchMsg(ph); }
  } catch (e) {
    if (state.acpMsg !== ph) return;
    stopHttpBridge();
    if (state.sid) state.readOnly = true;
    engineStatus('error','本地 ACP 连接失败。' + String(e));
    finishWithError('本地 ACP 连接失败。' + String(e));
  }
}

function stopHttpBridge() {
  const bridge = httpBridge;
  httpBridge = null;
  if (!bridge) return;
  bridge.reject(new Error('本地桥已关闭'));
  if (bridge.stream) bridge.stream.close();
  // exec 的进程属于这个会话。关闭它会连同 proot 子树退出。
  try { if (bridge.job) Codex.kill(bridge.job); } catch (_) {}
}


function onBridgeEvent(ev) {
  const m = state.acpMsg;
  if (ACP.mode !== 'http' || (!m && ev.type !== 'ready' && ev.type !== 'error')) return;
  switch (ev.type) {
    case 'ready':
      engineStatus('ready','',ev.configOptions);
      if (m?.pending && !state.stopping) { m.status = '正在思考…'; m.model = modelValue('model'); patchMsg(m); }
      if (ev.sessionId) {
        state.sid = ev.sessionId;
        saveCurrent();
      } else if (httpBridge) {
        const bridge = httpBridge;
        fetch(bridge.base + '/state').then(r => r.json()).then(info => {
          if (bridge !== httpBridge || !info.ready) return;
          if (info.sessionId) { state.sid = info.sessionId; saveCurrent(); }
          if (info.auth && info.auth !== 'unknown') ACP.auth = info.auth;
        }).catch(() => {});
      }
      break;
    case 'chunk': appendChunk(ev.text); break;
    case 'chunk_end': m.boundary = true; break;
    case 'tool': if (!state.stopping && !isHookNoise(ev)) upsertAcpTool(ev); break;
    case 'done':
      if (ev.stopReason !== 'cancelled') { ACP.auth = 'logged_in'; engineStatus('ready'); }
      finishTurn(ev); break;
    case 'error': {
      const msg = ev.message || '连接异常';
      const auth = /auth|log ?in|401|未登录/i.test(msg);
      if (state.sid) state.readOnly = true;
      engineStatus(auth ? 'auth':'error', m && !auth ? '本轮未完成，请检查下方详情' : msg);
      finishWithError(msg, auth); break;
    }
  }
}

/* Terminal output is transient. Only a direct user action can submit a command. */
let termJob = null, codexApiLogin = null;
let termDraftCwd='';
const termDrafts=new Map();
const LOGIN = 'codex login --device-auth', BROWSER_LOGIN = 'codex login', CHECK = 'codex login status';
const isLoginCmd = cmd => cmd === LOGIN || cmd === BROWSER_LOGIN;
function terminalLine(text, cls = '', login = false) {
  const out = $('#tout');
  const div = document.createElement('div');
  div.className = cls;
  const value = String(text).replace(/\x1b\[[\d;?]*[a-zA-Z]/g, '');
  if (login) {
    const match = value.match(/https:\/\/(?:auth\.openai\.com|(?:www\.)?openai\.com|chatgpt\.com)\/[^\s<>"']*/);
    if (match) {
      const url = match[0].replace(/[.,)]+$/, '');
      div.innerHTML = esc(value.slice(0,match.index)) + `<a href="${esc(url)}" rel="noopener noreferrer">${esc(url)}</a>` + esc(value.slice(match.index + url.length));
    } else div.textContent = value;
  } else div.textContent = value;
  const follow = out.scrollHeight - out.scrollTop - out.clientHeight < 70;
  out.appendChild(div);
  while (out.children.length > 1000) out.firstChild.remove();
  if (follow || cls === 'tc') out.scrollTop = out.scrollHeight;
}
function termButtons() {
  $('#termRoot').textContent=termJob?.cwd || state.cwd;
  $('#termRun').innerHTML = icon(termJob ? 'stop':'up');
  $('#termRun').setAttribute('aria-label',termJob ? '停止命令':'执行命令');
  const locked = !!termJob || !!codexApiLogin;
  $('#termLogin').disabled = $('#termBrowser').disabled = $('#termApiKey').disabled = $('#termCheck').disabled = locked;
  $('#termReconnect').disabled = locked || state.busy;
}
function termExec(cmd) {
  if (!cmd || termJob || codexApiLogin) return;
  terminalLine(state.cwd + ' $ ' + cmd, 'tc');
  if (!hasBridge) return terminalLine('浏览器预览无法执行命令','tx');
  try {
    const id = execInProject(cmd);
    if (!id) throw Error('未能启动命令');
    const browserLogin = cmd === BROWSER_LOGIN, deviceLogin = cmd === LOGIN;
    termJob = { id, login:isLoginCmd(cmd), browserLogin, deviceLogin, check:cmd === CHECK, signedOut:false, stopping:false,
      epoch:conversationEpoch,cwd:state.cwd,connection:ACP.connectionId,channel:state.channel };
    if (browserLogin) terminalLine('如未自动打开浏览器，请点击下方 auth.openai.com 链接完成授权；回调本机后会自动重连。','tx');
    termButtons();
  } catch (e) { terminalLine(e.message || String(e),'te'); }
}
function startCodexApiKeyLogin() {
  if (Picker.anti() || termJob || codexApiLogin) return;
  if (!hasBridge || typeof Codex.codexApiKeyLogin !== 'function') {
    terminalLine('当前版本不支持原生 API Key 登录弹窗，请更新应用。','tx');
    return;
  }
  try {
    const res = Codex.codexApiKeyLogin();
    if (res === 'started') {
      codexApiLogin = { epoch:conversationEpoch, cwd:state.cwd, id:state.id, connection:ACP.connectionId, channel:state.channel };
      terminalLine('请在安全弹窗中输入 OpenAI API Key（不会出现在终端或网页记录中）。','tx');
      termButtons();
    } else if (res === 'busy') toast('登录窗口已打开');
    else terminalLine('请先等待 Ubuntu 运行时就绪后再使用 API Key 登录。','tx');
  } catch (_) { terminalLine('无法打开 API Key 登录窗口','te'); }
}
function handleCodexSignIn(data) {
  if (!codexApiLogin) return;
  const current = codexApiLogin;
  codexApiLogin = null;
  termButtons();
  if (data.cancelled) return;
  if (Picker.anti() || current.channel || state.channel || current.epoch !== conversationEpoch ||
      current.cwd !== state.cwd || current.id !== state.id || current.connection !== ACP.connectionId) {
    terminalLine('此登录结果来自其他会话或渠道，当前对话未重新连接。','tx');
    return;
  }
  if (data.ok) {
    ACP.auth = 'logged_in';
    if (!state.busy) {
      terminalLine('API Key 登录成功，正在重新连接。原消息不会自动重发。','tx');
      if (state.messages.every(m => m.role === 'user' || m.error || m.tool || m.stopped)) state.sid = '';
      reconnect();
    }
    toast('Codex 已登录');
    renderSettings();
  } else {
    const msg = data.error || 'API Key 登录失败，请检查密钥后重试。';
    terminalLine(msg, 'te');
    toast(msg);
  }
}
function submitTerm() {
  if (termJob) {
    if (!termJob.stopping) {
      try { Codex.kill(termJob.id); termJob.stopping = true; terminalLine('正在停止命令…','tx'); }
      catch (_) { terminalLine('无法停止命令','te'); }
    }
    return;
  }
  const input = $('#tinp'), value = input.value.trim();
  if (value) { input.value = ''; termExec(value); }
}
function handleTerm(kind, text) {
  if (termJob.check && /not logged in/i.test(text)) termJob.signedOut = true;
  if (kind === 'out' || kind === 'err') terminalLine(text, kind === 'err' && !termJob.login ? 'te':'',termJob.login);
  if (kind !== 'exit' && kind !== 'error') return;
  const { login, browserLogin, deviceLogin, check, signedOut, stopping,epoch,cwd,connection,channel } = termJob;
  const ok = kind === 'exit' && String(text) === '0';
  terminalLine(kind === 'error' ? text : '[退出 ' + text + ']',ok || stopping ? 'tx':'te');
  termJob = null; termButtons();
  if (cwd!==state.cwd) terminalLine('以上输出来自 '+cwd+'，下条命令将在 '+state.cwd+' 中执行。','tx');
  if (stopping || kind === 'error') return;
  if ((login || check) && (Picker.anti() || channel || state.channel || epoch!==conversationEpoch || cwd!==state.cwd || connection!==ACP.connectionId)) {
    terminalLine('此命令来自其他会话或渠道，当前对话未重新连接。','tx');return;
  }
  if ((login || check) && ok) {
    ACP.auth = 'logged_in';
    if (!state.busy && (login || ACP.phase === 'auth')) {
      terminalLine('登录成功，正在重新连接。原消息不会自动重发。','tx');
      // An auth failure before the first reply can leave an unsaved, empty provider session.
      if (state.messages.every(m => m.role === 'user' || m.error || m.tool || m.stopped)) state.sid = '';
      reconnect();
    }
    renderSettings();
  } else if (deviceLogin && !ok) {
    terminalLine('设备码登录未完成。若团队/Business 工作区未启用设备码，可点下方「浏览器登录」或「API Key 登录」。','tx');
  } else if (browserLogin && !ok) {
    terminalLine('浏览器登录未完成。请确认授权已完成并回调本机（127.0.0.1:1455），或改用「API Key 登录」。','tx');
  } else if (check && signedOut) {
    ACP.auth = 'logged_out'; renderSettings();
    terminalLine('尚未登录。可点「设备码登录」「浏览器登录」或「API Key 登录」。','tx');
  } else if (check && !ok) terminalLine('未能确认登录状态，请查看上方输出。','tx');
}
function openTerminal(mode) {
  showPanel('termwrap'); termButtons();
  if (mode === 'login' && !termJob) {
    $('#tinp').value = LOGIN;
    terminalLine('点击上箭头启动设备码登录。只在官方授权页输入设备码；团队账号不支持设备码时，可点「浏览器登录」或「API Key 登录」。','tx');
  } else if (mode === 'browser' && !termJob) {
    $('#tinp').value = BROWSER_LOGIN;
    terminalLine('点击上箭头启动浏览器登录。只在 auth.openai.com 完成授权，回调本机后自动重连。','tx');
  } else if (mode === 'check' && !termJob) {
    $('#tinp').value = CHECK;
  } else if (!termJob) $('#tinp').focus();
  const out = $('#tout'); out.scrollTop = out.scrollHeight;
}
window.onNative = function (id,kind,text,connectionId,turnId) {
  if (id==='art') return Artwork.receive(kind,json(text));
  if (id==='acp' && state.acpMsg?.artJob && (!connectionId || connectionId===ACP.connectionId) && !['acp_ready','acp_status'].includes(kind)) return;
  if (id==='window' && kind==='theme') {
    appInfo.systemDark=text==='dark';
    return applyTheme($('#theme').value);
  }
  if (id==='antigravity' && kind==='signin') return Picker.result(json(text));
  if (id==='codex' && kind==='signin') return handleCodexSignIn(json(text));
  if (id==='quota' && kind==='result') return handleQuotaResult(json(text));
  if (typeof Hive !== 'undefined' && Hive.accept(id, kind, text, connectionId, turnId)) return;
  if (typeof VScreen !== 'undefined' && VScreen.accept(id, kind, text)) return;
  if (typeof SshManager !== 'undefined' && SshManager.accept(id, kind, text)) return;
  if (id === 'acp' && (connectionId || ACP.connectionId) && connectionId !== ACP.connectionId) return;
  if (id === 'acp' && turnId && turnId !== state.acpMsg?.turnId) return;
  if (id === 'acp') return handleAcpEvent(kind,text);
  if (LocalEngine.acceptCheck(id,kind,text)) return;
  if (Workbench.native(id,kind,text) || Project.accept(id,kind,text)) return;
  if (httpBridge && id === httpBridge.job) return acceptBridgeOutput(httpBridge,kind,text);
  if (files?.accept(id,kind,text)) return;
  if (termJob && termJob.id === id) handleTerm(kind,text);
};

/* Closing releases focus and input immediately. Only the painted surface stays
   mounted for the exit, so a fast reversal can pick up its current position. */
let panelExit = null, panelBackPending = false;
function presentPanel(node, swap, returning) {
  const shade=$('#scrim');
  if (panelExit) {
    if (panelExit.node!==node) panelExit.finish();
    else panelExit=null;
  }
  const fresh=node.hidden;
  node.hidden=false; shade.hidden=false; node.inert=false;
  if (fresh) {
    if (swap) node.dataset.arrive = returning ? 'back' : 'next';
    else shade.dataset.parked='';
    node.dataset.parked='';
    delete node.dataset.pulled;
    if (node.dataset.add !== undefined) {
      const anchor=$('#btnAdd').getBoundingClientRect();
      // Anchor the reveal to the real plus, including keyboard and landscape insets.
      const x=anchor.left+anchor.width/2-node.offsetLeft;
      const y=anchor.top+anchor.height/2-node.offsetTop;
      node.style.setProperty('--from-x',Math.max(22,Math.min(x,node.offsetWidth-22))+'px');
      node.style.setProperty('--from-y',Math.max(22,Math.min(y,node.offsetHeight-22))+'px');
    }
    // Establish a start position on the first mount only. A reversal is already painted.
    void node.offsetWidth;
  }
  delete node.dataset.arrive;
  delete node.dataset.parked; delete shade.dataset.parked;
}
function retirePanel(node, clear, swap) {
  const shade=$('#scrim');
  node.inert=true;
  if (swap) {
    node.hidden=true; delete node.dataset.add; clear?.();
    return;
  }
  node.dataset.parked=shade.dataset.parked='';
  const finish=()=>{
    if (panelExit?.finish!==finish) return;
    panelExit=null;
    node.hidden=shade.hidden=true; delete node.dataset.add;
    delete node.dataset.parked; delete shade.dataset.parked;
    clear?.();
  };
  panelExit={node,finish};
  const animations=(node.getAnimations?.()||[]).filter(a=>a.transitionProperty);
  if (!animations.length || document.hidden) return finish();
  Promise.all(animations.map(a=>a.finished.catch(()=>{}))).then(finish);
}

// Drag only the list and header. Leave search selection, buttons, vertical
// scrolling and Android's system back gesture to their normal handlers.
let drawerDrag=null, sheetDrag=null;
function resetDrawerDrag() {
  const d=drawerDrag;
  drawerDrag=null;
  if (!d?.tracking) return;
  const drawer=$('#drawer'), shade=$('#scrim');
  if (drawer.hasPointerCapture?.(d.id)) drawer.releasePointerCapture(d.id);
  delete drawer.dataset.dragging; delete shade.dataset.dragging;
  drawer.style.removeProperty('transform'); shade.style.removeProperty('opacity');
}
function resetSheetDrag() {
  const d=sheetDrag;
  sheetDrag=null;
  if (!d?.tracking) return;
  const sheet=d.node, shade=$('#scrim');
  if (sheet.hasAttribute('data-add')) {
    sheet.style.removeProperty('opacity');
  }
  if (sheet.hasPointerCapture?.(d.id)) sheet.releasePointerCapture(d.id);
  delete sheet.dataset.dragging; delete shade.dataset.dragging;
  sheet.style.removeProperty('transform'); shade.style.removeProperty('opacity');
}
function bindDrawerDrag() {
  const drawer=$('#drawer'), shade=$('#scrim');
  let draggedPointer;
  function track(d,offset) {
    if (!d.tracking) {
      d.tracking=true;
      drawer.dataset.dragging=shade.dataset.dragging='';
    }
    d.offset=Math.max(-d.travel,Math.min(0,offset));
    const ratio=1+d.offset/d.travel;
    drawer.style.transform='translateX('+d.offset+'px)';
    shade.style.opacity=String(ratio);
  }
  drawer.addEventListener('pointerdown',e=>{
    draggedPointer=null;
    if (!e.isPrimary) return resetDrawerDrag();
    if (panel!=='drawer' || e.button!==0 || e.pointerType==='mouse' ||
        !e.target.closest('#sessionList,.heading') || e.target.closest('button:not([data-chat]),input,select')) return;
    const rect=drawer.getBoundingClientRect(), inset=drawer.offsetLeft;
    if (!rect.width) return;
    const d=drawerDrag={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,last:e.clientX,velocity:0,
      start:rect.left-inset,travel:rect.width+inset};
    // Hold the exact onscreen position if this contact catches a moving panel.
    if (d.start<-.5) track(d,d.start);
  });
  drawer.addEventListener('pointermove',e=>{
    const d=drawerDrag;
    if (!d || e.pointerId!==d.id) return;
    const x=e.clientX-d.x,y=e.clientY-d.y;
    if (!d.moving) {
      if (Math.max(Math.abs(x),Math.abs(y))<7) return;
      if (Math.abs(y)>=Math.abs(x)) return resetDrawerDrag();
      if (x>0 && d.start>=-.5) return resetDrawerDrag();
      d.moving=true;
      if (e.isTrusted && !drawer.hasPointerCapture(d.id)) drawer.setPointerCapture(d.id);
    }
    d.velocity=(e.clientX-d.last)/Math.max(8,e.timeStamp-d.time);
    d.time=e.timeStamp; d.last=e.clientX;
    track(d,d.start+x);
  });
  drawer.addEventListener('pointerup',e=>{
    const d=drawerDrag;
    if (!d || d.id!==e.pointerId) return;
    if (!d.moving) return resetDrawerDrag();
    draggedPointer=d.id;
    const velocity=e.timeStamp-d.time>50?0:d.velocity;
    // Velocity is in CSS pixels/ms. A deliberate flick back overrides the distance.
    const dismiss=velocity < -0.5 || (velocity < 0.2 && -d.offset >= d.travel*0.4);
    if (dismiss) closePanel(); else resetDrawerDrag();
  });
  const cancel=e=>{if (e.pointerId===drawerDrag?.id) resetDrawerDrag();};
  drawer.addEventListener('pointercancel',cancel);
  drawer.addEventListener('lostpointercapture',e=>{if(e.target===drawer)cancel(e);});
  drawer.addEventListener('click',e=>{
    if (draggedPointer!=null && e.detail && (e.pointerId==null || e.pointerId===draggedPointer)) {
      draggedPointer=null;e.preventDefault();e.stopPropagation();
    }
  },true);
}
function bindSheetDrag() {
  const shade=$('#scrim');
  for (const sheet of $$('.sheet')) {
    // A pseudo-element cannot claim the vertical pan from the scroll container.
    const grip=document.createElement('div');
    grip.className='sheet-grip';
    grip.setAttribute('aria-hidden','true');
    sheet.prepend(grip);
    let draggedPointer;
    function track(d,offset) {
      if (!d.tracking) {
        d.tracking=true;
        sheet.dataset.dragging=shade.dataset.dragging='';
      }
      d.offset=offset<0 ? offset*0.16 : Math.min(d.travel,offset);
      // The scrim and sheet have different easing curves. Start at the painted
      // opacity and interpolate to the correct endpoint in either direction.
      const ratio=d.offset<d.start ?
        d.opacity+(1-d.opacity)*(d.start-d.offset)/Math.max(.01,d.start) :
        d.opacity*(d.travel-d.offset)/Math.max(.01,d.travel-d.start);
      sheet.style.transform='translate3d(0,'+d.offset.toFixed(1)+'px,0)'+d.scale;
      const progress=Math.max(0,Math.min(1,ratio));
      shade.style.opacity=String(progress);
      if (d.reveal && d.alpha) {
        sheet.style.opacity=d.alpha;
      }
    }
    sheet.addEventListener('pointerdown',e=>{
      draggedPointer=null;
      if (!e.isPrimary) return resetSheetDrag();
      if (panel!==sheet.id || sheet.classList.contains('quick-effort') || window.innerWidth>=760 || e.button!==0 || e.pointerType==='mouse' ||
          e.target.closest('input,select,textarea')) return;
      const inHead=!!e.target.closest('.heading,.pick-head,.sheet-grip');
      const scroller=sheet.querySelector('#modelList') || sheet;
      if (!inHead && (sheet.scrollTop>0 || (scroller!==sheet && scroller.scrollTop>0))) return;
      const rect=sheet.getBoundingClientRect();
      if (!rect.height) return;
      const painted=getComputedStyle(sheet);
      const matrix=new DOMMatrixReadOnly(painted.transform==='none' ? undefined : painted.transform);
      const start=Math.max(0,matrix.m42);
      const reveal=sheet.hasAttribute('data-add') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      const catching=reveal && sheet.getAnimations?.().some(a=>a.transitionProperty==='transform' || a.transitionProperty==='opacity');
      sheetDrag={node:sheet,id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,last:e.clientY,velocity:0,
        reveal,alpha:catching?painted.opacity:'',scale:catching && matrix.a<0.999?' scale('+matrix.a.toFixed(4)+')':'',
        start,offset:start,travel:rect.height+20,opacity:+getComputedStyle(shade).opacity};
      if (start>.5 || catching) track(sheetDrag,start);
    });
    sheet.addEventListener('pointermove',e=>{
      const d=sheetDrag;
      if (!d || d.node!==sheet || e.pointerId!==d.id) return;
      const x=e.clientX-d.x,y=e.clientY-d.y;
      if (!d.moving) {
        if (Math.max(Math.abs(x),Math.abs(y))<8) return;
        if (Math.abs(x)>=Math.abs(y) || (d.start<=.5 && y<0)) return resetSheetDrag();
        d.moving=true;
        if (e.isTrusted && !sheet.hasPointerCapture(d.id)) sheet.setPointerCapture(d.id);
      }
      d.velocity=(e.clientY-d.last)/Math.max(8,e.timeStamp-d.time);
      d.time=e.timeStamp; d.last=e.clientY;
      track(d,d.start+y);
    });
    sheet.addEventListener('pointerup',e=>{
      const d=sheetDrag;
      if (!d || d.node!==sheet || d.id!==e.pointerId) return;
      if (!d.moving) return resetSheetDrag();
      draggedPointer=d.id;
      const velocity=e.timeStamp-d.time>50?0:d.velocity;
      const dismiss=velocity>0.5 || (velocity>-0.2 && d.offset>=Math.min(120,d.travel*0.32));
      if (dismiss) closePanel(); else resetSheetDrag();
    });
    const cancel=e=>{if (e.pointerId===sheetDrag?.id && sheetDrag?.node===sheet) resetSheetDrag();};
    sheet.addEventListener('pointercancel',cancel);
    sheet.addEventListener('lostpointercapture',e=>{if(e.target===sheet)cancel(e);});
    sheet.addEventListener('click',e=>{
      if (draggedPointer!=null && e.detail && (e.pointerId==null || e.pointerId===draggedPointer)) {
        draggedPointer=null;e.preventDefault();e.stopPropagation();
      }
    },true);
  }
}

/* The Android host calls onSystemBack directly. Browser previews use history. */
// Keep only panels whose contents survive a swap. File and work views have
// separate navigation and unsaved-edit guards.
const panelParents = [];
function rememberPanel(next) {
  const returning = panelParents.findIndex(entry => entry.id === next);
  if (returning >= 0) return panelParents.splice(returning)[0];
  const child = {
    drawer:['sheet'],
    threadMenu:['sheet','termwrap','quotaSheet'],
    sheet:['modelPicker','enginePicker','modeSheet','termwrap'],
    modelPicker:['enginePicker','sheet'],
    enginePicker:['sheet']
  };
  if (!child[panel]?.includes(next) || (panel === 'sheet' && $('#settingsBody').hidden)) {
    panelParents.length = 0;
    return null;
  }
  const area = panel === 'modelPicker' ? $('#modelList') : panel === 'drawer' ? $('#sessionList') : $('#'+panel);
  panelParents.push({id:panel, area, scroll:area.scrollTop, focus:document.activeElement});
}
function showPanel(id) {
  const swap=!!panel && panel!==id;
  const restored=swap && rememberPanel(id);
  if (swap) hidePanel(true);
  if (!panel) {
    if (!swap) previousFocus = document.activeElement;
    if (!appInfo.nativeBack && !panelBackPending && !window.history?.state?.codexPanel) {
      try { window.history?.pushState({codexPanel:true},''); } catch (_) {}
    }
  }
  panel = id;
  document.body.dataset.panel = id;
  $('#app').inert = true;
  const node = $('#' + id);
  presentPanel(node,swap,!!restored);
  if (restored) {
    if (id==='modelPicker' || id==='enginePicker') Picker.refresh();
    restored.area.scrollTop=restored.scroll;
  } else if (id==='sheet' && !swap) node.scrollTop=0;
  $('#btnDrawer').setAttribute('aria-expanded',String(id==='drawer'));
  scheduleChrome();
  const target=restored?.focus;
  if (target && node.contains(target) && !target.disabled && target.getClientRects().length) {
    target.focus({preventScroll:true});
  } else {
    $$('button:enabled',node).find(button=>button.getClientRects().length)?.focus({preventScroll:true});
  }
}
function hidePanel(swap=false) {
  if (panel==='modelPicker') Picker.cancelDrag();
  if (!panel) return;
  if (panel==='drawer') resetDrawerDrag();
  if (panel==='vscreenPanel') VScreen.hide();
  if (sheetDrag?.moving) sheetDrag.node.dataset.pulled='';
  if (sheetDrag) resetSheetDrag();
  const clear=panel==='files' ? files.close() :
    panel==='work'||panel==='actions' ? Workbench.hidden(panel,true) : null;
  retirePanel($('#'+panel),clear,swap);
  panel = '';
  if (swap) return;
  panelParents.length=0;
  renderHomeTasks();
  delete document.body.dataset.panel;
  $('#app').inert = false;
  $('#btnDrawer').setAttribute('aria-expanded','false');
  scheduleChrome();
  if (previousFocus?.tagName==='BUTTON' && previousFocus.isConnected) previousFocus.focus({preventScroll:true});
  previousFocus=null;
}
function closePanel() {
  if (!panel) return;
  if (panel === 'work' && !Workbench.canLeave()) return;
  dismissPanel();
}
function dismissPanel() {
  hidePanel();
  if (!appInfo.nativeBack && !panelBackPending && window.history?.state?.codexPanel) {
    panelBackPending=true;
    window.history.back();
  }
}
function backInPanel() {
  if (panel === 'modeSheet' && $('#modeConfirmCancel')) {
    $('#modeConfirmCancel').click();
    return true;
  }
  if (panel==='drawer' && $('#sessionSearch').value) {
    $('#sessionSearch').value='';
    renderSessions();
    return true;
  }
  if ((panel === 'files' && files.back()) || Picker.back() || Workbench.back()) return true;
  if (!panelParents.length) return false;
  const parent = panelParents[panelParents.length-1].id;
  if (parent==='sheet') openSettings();
  else showPanel(parent);
  return true;
}
// Only a settled home screen may delegate Back to Android. A second press
// during the exit transition must not take the user out of the application.
// While an active turn is running, require a second Back press within 2.5s so
// accidental edge swipes or keyboard-dismiss taps do not kill the live turn.
let backConfirmUntil = 0;
window.onSystemBack = function () {
  if (pendingApproval) { answerApproval(false); return true; }
  if (!panel) {
    if (!$('#commandList').hidden) { Workbench.dismissCommands(); return true; }
    if (panelExit || panelBackPending) return true;
    const activeTurn = state.busy || (typeof Hive !== 'undefined' && Hive.hasBusy?.());
    if (activeTurn && Date.now() > backConfirmUntil) {
      backConfirmUntil = Date.now() + 2500;
      toast('回复进行中，再按一次返回将退出并中断当前任务');
      return true;
    }
    backConfirmUntil = 0;
    return false;
  }
  backConfirmUntil = 0;
  if (backInPanel()) return true;
  dismissPanel();
  return true;
};
function autosize() {
  const inp = $('#inp');
  inp.style.height = 'auto';
  inp.style.height = Math.min(inp.scrollHeight,155) + 'px';
}
function updateSendState() {
  const btn = $('#btnSend'), inp = $('#inp');
  if (ACP.phase === 'ready') $('#engineStatus').textContent = state.stopping ? '停止中' : state.busy ? '生成中' : '就绪';
  const mode = state.busy ? 'stop':'up';
  if (btn.dataset.mode !== mode) { btn.dataset.mode = mode; btn.innerHTML = icon(mode); }
  btn.setAttribute('aria-label', state.stopping ? '正在停止' : state.busy ? '停止生成' : '发送');
  btn.disabled = state.busy ? state.stopping : (!inp.value.trim() && !state.refs.length) || state.resuming || state.readOnly || ACP.configPending;
  inp.placeholder = state.readOnly ? (ACP.phase==='auth'?'登录后可以发送，草稿会保留':'连接后可发送，草稿会保留') : attachmentPrompt(state) || (state.busy ? '写下一个问题…' : Picker.direct()?'输入消息，只发送文字…':'给 '+Picker.label()+' 发消息…');
  Workbench.refresh();
  if (panel === 'termwrap') termButtons();
}
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show'); el.style.opacity = '1';
  clearTimeout(toastT); toastT = setTimeout(() => { el.classList.remove('show'); el.style.opacity = '0'; }, 2200);
}
function touchFeedback(step = false) {
  if (!hasBridge || document.hidden || document.documentElement.dataset.haptics==='off') return;
  try { Codex.touchFeedback?.(step); } catch (_) {}
}

// Paint a down state even when Android delivers down and up within one frame.
// Never postpone a click, capture a pointer or prevent the browser from scrolling.
function bindPressFeedback() {
  let held;
  const releases = new WeakMap();
  function end(cancel) {
    if (!held) return;
    const {node, start} = held;
    held = null;
    const release = () => { node.removeAttribute('data-press'); releases.delete(node); };
    const left = 100 - (performance.now() - start);
    if (cancel || left <= 0 || !node.isConnected) release();
    else releases.set(node, setTimeout(release, left));
  }
  const passive = {capture:true, passive:true};
  document.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    end(true);
    const node = e.target.closest?.('button,summary,[role=button]:not(#vsStage)');
    if (!node || node.matches('#effortInfinity,:disabled,[aria-disabled=true]') || node.closest('[inert]')) return;
    clearTimeout(releases.get(node));
    releases.delete(node);
    held = {node, id:e.pointerId, x:e.clientX, y:e.clientY, start:performance.now()};
    node.dataset.press = '';
  }, passive);
  document.addEventListener('pointermove', e => {
    if (held?.id !== e.pointerId) return;
    if (Math.abs(e.clientX-held.x)>8 || Math.abs(e.clientY-held.y)>8) end(true);
  }, passive);
  for (const name of ['pointerup','pointercancel','lostpointercapture'])
    document.addEventListener(name, e => {
      if (held?.id === e.pointerId) end(name!=='pointerup');
    }, passive);
  document.addEventListener('click', e => {
    if (!e.isTrusted || !e.detail) return;
    if (e.target.closest?.('#btnAdd,#btnModel,#btnSend,#btnMode,#hiveSend,#hiveChairBar button,#vsTabs button,#sessionTabs button,#effortInfinity')) touchFeedback();
  }, passive);
  document.addEventListener('visibilitychange', () => end(true));
  window.addEventListener?.('blur', () => end(true));
}

// Only animate a change of destination. Streaming and form updates stay in place.
const viewMotions = new WeakMap();
function revealView(node, back = false) {
  if (!node?.animate || node.hidden || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const last = viewMotions.get(node);
  const alpha = last?.playState==='running' ? Number(getComputedStyle(node).opacity) : 0;
  last?.cancel();
  const easing = getComputedStyle(node).getPropertyValue('--ease-out').trim() || 'ease-out';
  viewMotions.set(node,node.animate([
    {opacity:alpha, transform:'translate3d('+(back ? -16 : 22)+'px,0,0)'},
    {opacity:1, transform:'none'}
  ],{duration:220, easing}));
}

function bindUI() {
  bindPressFeedback();
  $('#homeHive').onclick = () => Hive.open();
  $('#homeScreen').onclick = () => VScreen.open();
  $('#btnDeny').onclick = () => answerApproval(false);
  $('#btnApprove').onclick = () => answerApproval(true);
  $('#approvalOptionChoices').onclick = ev => {
    const button = ev.target.closest('button[data-approval-option]');
    if (button) answerApprovalOption(button.dataset.approvalOption);
  };
  $('#permission').addEventListener('cancel', ev => { ev.preventDefault(); answerApproval(false); });
  const inp = $('#inp');
  inp.addEventListener('input', () => { autosize(); updateSendState(); scheduleDraft(); Workbench.suggest(); });
  // Keep focus after the first Escape. A key held down, IME composition or closing a command
  // list must never stop a turn, and a new turn cannot inherit the previous shortcut.
  let escapeTurn=null, escapeAt=0;
  const clearEscape=()=>{escapeTurn=null;escapeAt=0;};
  inp.addEventListener('blur',clearEscape);
  inp.addEventListener('input',clearEscape);
  inp.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || Workbench.commandKey(e)) return clearEscape();
    if (e.key==='Escape' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && state.busy && !state.stopping && !panel && !pendingApproval) {
      e.preventDefault();
      if (e.repeat) return;
      const now=performance.now();
      if (escapeTurn && escapeTurn===state.acpMsg && now-escapeAt<=500) {clearEscape();stopTurn();}
      else {escapeTurn=state.acpMsg;escapeAt=now;}
      return;
    }
    clearEscape();
    if (e.key !== 'Enter' || e.shiftKey || (!Workbench.enterSends() && !e.ctrlKey && !e.metaKey)) return;
    e.preventDefault(); Workbench.submit();
  });
  $('#btnSend').onclick = () => state.busy ? stopTurn() : Workbench.submit();
  $$('.sg').forEach(b => b.onclick = () => editPrompt({ text:b.dataset.prompt }));
  for (const btn of $$('[data-sample]')) btn.onclick=()=>editPrompt({text:btn.dataset.sample});
  $('#directModel').onclick=()=>Picker.models();
  $('#btnProviderSetup').onclick=()=>ACP.phase==='auth'?Workbench.go('channels'):
    state.channel && Workbench.profile()?Workbench.channelDetail(state.channel,modelValue('model'),'direct'):Workbench.go('direct');
  $('#btnRetry').onclick = () => ACP.phase==='stopped' ? reconnect() : state.channel ? Workbench.channelDetail(state.channel) :
    ACP.phase === 'auth' ? Picker.signIn() : appInfo.runtimeIssue ? LocalEngine.open() : reconnect();
  $('#btnScope').onclick=()=>LocalEngine.permissions(openSettings);
  $('#btnRuntime').onclick=()=>LocalEngine.open(openSettings);
  if ($('#btnMcp')) $('#btnMcp').onclick=()=>typeof McpManager!=='undefined' && McpManager.open(openSettings);
  if ($('#btnSsh')) $('#btnSsh').onclick=()=>typeof SshManager!=='undefined' && SshManager.open(openSettings);
  $('#btnDrawer').onclick = openDrawer;
  $('#btnThreadActions').onclick = () => showPanel('threadMenu');
  $('#btnThreadClose').onclick = closePanel;
  $('#btnSearch').onclick = () => { openDrawer(); $('#sessionSearch').focus({preventScroll:true}); };
  $('#hero').addEventListener('click',e=>{
    const task=e.target.closest('[data-task]');
    if (task) return switchChat(task.dataset.task);
    const heading=e.target.closest('.task-heading');
    if (!heading) return;
    const body=$('#'+heading.getAttribute('aria-controls'));
    body.hidden=!body.hidden;
    if (!body.hidden) revealView(body);
    heading.setAttribute('aria-expanded',String(!body.hidden));
    if (heading.id==='suggestToggle') {
      try { storage.setItem('codex.showSuggestions',body.hidden?'no':'yes'); } catch (_) {}
    }
  });
  bindDrawerDrag();
  bindSheetDrag();
  $('#btnCloseDrawer').onclick = $('#scrim').onclick = $('#btnSheetDone').onclick = $('#btnTermClose').onclick = closePanel;
  ChatLibrary.bind();
  $('#btnNew').onclick = $('#btnNew2').onclick = $('#btnContinue').onclick = e => {
    if (!canSwitch()) return;
    const folder=e?.currentTarget?.id==='btnNew2' ? ChatLibrary.filter() : null;
    if(newSession()) {state.folder=folder || ''; $('#inp').focus();}
  };
  $('#sessionSearch').addEventListener('input',renderSessions);
  $('#sessionList').onclick = ev => {
    const b = ev.target.closest('button');
    if (b?.dataset.chat) switchChat(b.dataset.chat,Number(b.dataset.at));
    if (b?.dataset.more) manageChat(b.dataset.more);
  };
  $('#btnRename').onclick = () => {
    const title = $('#titleInput').value.trim();
    if (!title) return toast('请输入会话名称');
    if (!store.rename(selectedId,title)) return toast('未能更新名称');
    if (selectedId === state.id) state.title = title;
    $('#sessionSearch').value = ''; renderSessions(); showPanel('drawer');
  };
  $('#btnDelete').onclick = deleteChat;
  $('#sessionTabs').onclick = e => { const b = e.target.closest('[data-filter]'); if (b) selectTab(b.dataset.filter); };
  $('#btnState').onclick = $('#btnAbout').onclick = openSettings;
  Picker.bind();
  if (typeof Plugins !== 'undefined') Plugins.bind();
  if (typeof Hive !== 'undefined') Hive.bind();
  if (typeof VScreen !== 'undefined') VScreen.bind();
  $('#theme').onchange = e => {
    applyTheme(e.target.value);
    try { storage.setItem('codex.theme',e.target.value); } catch (_) { toast('未能保存外观偏好'); }
  };
  systemDark?.addEventListener?.('change', () => applyTheme($('#theme').value));
  $('#btnFiles').onclick = () => files.open();
  $('#btnWorkspace').onclick = $('#settingsWorkspace').onclick = () => Project.recent();
  $('#btnTerm').onclick = $('#settingsTerm').onclick = () => openTerminal();
  $('#btnLogin').onclick = () => state.channel ? Workbench.go('channels') : Picker.signIn(ACP.auth==='logged_in');
  $('#btnQuota').onclick = queryOfficialQuota;
  $('#installHide').onclick = () => { installDismissed = true; $('#installOverlay').hidden = true; };
  $('#installDirect').onclick = () => { hideInstallOverlay(); Workbench.go('direct'); };
  $('#btnTermClear').onclick = () => { $('#tout').textContent = ''; };
  $('#termLogin').onclick = () => { if (Picker.anti())return Picker.signIn(); if ($('#tinp').value === LOGIN || $('#tinp').value === BROWSER_LOGIN) $('#tinp').value = ''; termExec(LOGIN); };
  $('#termBrowser').onclick = () => { if (Picker.anti())return; if ($('#tinp').value === LOGIN || $('#tinp').value === BROWSER_LOGIN) $('#tinp').value = ''; termExec(BROWSER_LOGIN); };
  $('#termApiKey').onclick = () => { if (Picker.anti())return; startCodexApiKeyLogin(); };
  $('#termCheck').onclick = () => { if (Picker.anti())return Picker.signIn(true); if ($('#tinp').value === CHECK) $('#tinp').value = ''; termExec(CHECK); };
  $('#termReconnect').onclick = () => { if (!state.busy) { closePanel(); reconnect(); } };
  $('#termRun').onclick = submitTerm;
  $('#tinp').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && !termJob) { e.preventDefault(); submitTerm(); }
  });
  const feed = $('#feed');
  feed.addEventListener('scroll', () => {
    stickBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 85;
    setJumpVisible(!stickBottom && !!state.messages.length);
  });
  $('#jump').onclick = () => scrollBottom(true);
  window.addEventListener('resize', () => {
    resetDrawerDrag(); resetSheetDrag(); setEdgeMetrics(); syncChrome(); autosize();
    Picker.positionEffort();
    if (stickBottom && state.messages.length) scrollBottom();
  });
  window.addEventListener('pagehide', () => { clearApprovals(); Workbench.pauseQueue(); saveCurrent(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { resetDrawerDrag(); resetSheetDrag(); panelExit?.finish(); saveCurrent(); }
  });
  document.addEventListener('keydown', e => {
    if ($('#permission').open) return;
    if (e.key === 'Escape' && panel && !e.isComposing && e.keyCode!==229 && !e.defaultPrevented) {
      e.preventDefault();
      if (e.repeat) return;
      window.onSystemBack();
    }
  });
  window.addEventListener('popstate', () => {
    if (appInfo.nativeBack) return;
    // A click may have opened another panel before the preceding back() returned.
    if (panelBackPending) {
      panelBackPending=false;
      if (panel && !window.history.state?.codexPanel) window.history.pushState({codexPanel:true},'');
      return;
    }
    if (pendingApproval) {
      answerApproval(false);
      if (panel) window.history.pushState({codexPanel:true},'');
      return;
    }
    if (backInPanel()) {
      window.history.pushState({codexPanel:true},''); return;
    }
    hidePanel();
  });
}

/* Permission requests live in memory only. Never apply a choice to a later request. */
const approvals = new Map();
let pendingApproval = '', approvalTimer = 0;
function requestApproval(req) {
  const id = req.requestId;
  if (typeof id !== 'string' || !id || approvals.has(id)) return;
  if (state.restricted || !state.busy || state.stopping || (!req.title && !req.command) || !$('#permission').showModal) {
    try { Codex.acpPermission(id,false); } catch (_) {}
    return;
  }
  req.deadline = Date.now() + (Number(req.timeoutSeconds) || 60) * 1000;
  approvals.set(id, req);
  showApproval();
}
function approvalOptions(req) {
  if (!req || !Array.isArray(req.options)) return [];
  return req.options.filter(o => o && typeof o.optionId === 'string' && o.optionId);
}
function approvalKindLabel(kind) {
  if (kind === 'allow_once') return '允许一次';
  if (kind === 'allow_always') return '本会话始终允许';
  if (kind === 'reject_once') return '拒绝';
  if (kind === 'reject_always') return '始终拒绝';
  return '选择';
}
function showApproval() {
  if (pendingApproval || !approvals.size) return;
  const [id, req] = approvals.entries().next().value;
  const dialog = $('#permission');
  const show = value => String(value || '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '�');
  pendingApproval = id;
  $('#approvalHeading').textContent = req.command ? '允许执行这条命令吗？' : '允许这次操作吗？';
  $('#approvalTitle').hidden = !req.title || req.title === req.command;
  $('#approvalTitle').textContent = show(req.title || '');
  $('#approvalCommand').hidden = !req.command;
  $('#approvalCommand').textContent = show(req.command);
  $('#approvalNote').textContent = '超时自动拒绝';
  const official = approvalOptions(req);
  const defaultChoices = $('#approvalChoices');
  const optionChoices = $('#approvalOptionChoices');
  if (defaultChoices) defaultChoices.hidden = official.length > 0;
  if (optionChoices) {
    optionChoices.hidden = !official.length;
    if (official.length) {
      optionChoices.innerHTML = official.map(o => {
        const label = show(o.name || approvalKindLabel(o.kind));
        const kind = String(o.kind || '');
        const cls = kind === 'allow_once' ? 'action' : kind.startsWith('allow') ? 'action-soft' : 'deny-opt';
        return `<button type="button" data-approval-option="${esc(o.optionId)}" class="${cls}">${esc(label)}</button>`;
      }).join('');
      for (const button of $$('button', optionChoices)) button.disabled = true;
    } else {
      optionChoices.innerHTML = '';
    }
  }
  $('#btnApprove').disabled = true;
  if (state.acpMsg) syncTurnHead(state.acpMsg, '等待你的授权…');
  try { dialog.showModal(); syncChrome(); } catch (_) { return answerApproval(false); }
  // Each request starts at the top, even after scrolling a long command.
  $('#approvalDetail').scrollTop = dialog.scrollTop = 0;
  if (optionChoices) optionChoices.scrollTop = 0;
  // Brief guard against ghost double-tap from the preceding control without feeling frozen.
  approvalTimer = setTimeout(() => {
    if (pendingApproval === id && Date.now() < req.deadline) {
      $('#btnApprove').disabled = false;
      if (optionChoices) for (const button of $$('button', optionChoices)) button.disabled = false;
    }
  },180);
}
function answerApproval(allow) {
  const id = pendingApproval;
  const req = approvals.get(id);
  if (!req || (allow && $('#btnApprove').disabled)) return;
  const accept = allow && !document.hidden && Date.now() < req.deadline && state.busy && !state.stopping;
  try { if (!Codex.acpPermission(id,accept)) toast('请求已失效'); }
  catch (_) { toast('无法提交决定，未授权'); }
  removeApproval(id);
}
function answerApprovalOption(optionId) {
  const id = pendingApproval;
  const req = approvals.get(id);
  if (!req || !optionId) return;
  const option = approvalOptions(req).find(o => o.optionId === optionId);
  if (!option) return;
  const choices = $('#approvalOptionChoices');
  if (choices && $('button:disabled', choices)) return;
  const isAllow = String(option.kind || '').startsWith('allow');
  const accept = isAllow && !document.hidden && Date.now() < req.deadline && state.busy && !state.stopping;
  try {
    if (typeof Codex.acpPermissionOption === 'function') {
      const sent = isAllow && !accept ? Codex.acpPermission(id, false)
        : Codex.acpPermissionOption(id, option.optionId);
      if (!sent) toast('请求已失效');
    } else {
      if (!Codex.acpPermission(id, accept)) toast('请求已失效');
    }
  } catch (_) { toast('无法提交决定，未授权'); }
  removeApproval(id);
}
function removeApproval(id) {
  approvals.delete(id);
  if (pendingApproval !== id) return;
  clearTimeout(approvalTimer); pendingApproval = '';
  $('#permission').close();syncChrome();
  $('#approvalTitle').textContent = $('#approvalCommand').textContent = '';
  const defaultChoices = $('#approvalChoices'), optionChoices = $('#approvalOptionChoices');
  if (defaultChoices) defaultChoices.hidden = false;
  if (optionChoices) { optionChoices.hidden = true; optionChoices.innerHTML = ''; }
  showApproval();
}
function clearApprovals() {
  for (const id of approvals.keys()) { try { Codex.acpPermission(id,false); } catch (_) {} }
  approvals.clear();
  if (pendingApproval) removeApproval(pendingApproval);
}

boot();
window.__cmReady = true;
