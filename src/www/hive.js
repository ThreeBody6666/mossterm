/* MossTerm Hive Mode — Codex + Antigravity + User collaborative group chat. */
const Hive = (() => {
  const has = m => hasBridge && typeof Codex[m] === 'function';
  const MAX_ROUNDS = 12, MAX_HOPS = 3;
  let room = null, boardOpen = false, pkMode = false, autoReview = true, useWorktree = false;
  let seq = 0, pkSeq = 0;

  function defaultRoom() {
    return {
      hiveId: 'hive-' + Date.now().toString(36),
      active: true,
      chair: 'user',
      goal: '',
      maxRounds: MAX_ROUNDS,
      roundsUsed: 0,
      maxHops: MAX_HOPS,
      currentHops: 0,
      paused: false,
      boardRevision: 0,
      board: [],
      seats: [
        { seatId: 'codex', engine: 'codex', label: 'Codex', role: 'writer', connectionId: '', cwd: state.cwd || '/root', worktree: '', state: 'idle', busy: false, activeMsg: null, turnId: '' },
        { seatId: 'antigravity', engine: 'antigravity', label: 'Antigravity', role: 'reviewer', connectionId: '', cwd: state.cwd || '/root', worktree: '', state: 'idle', busy: false, activeMsg: null, turnId: '' },
      ],
      messages: [],
    };
  }

  function seatById(id) { return room?.seats.find(s => s.seatId === id) || null; }
  function seatByConn(conn) { return conn && room ? room.seats.find(s => s.connectionId === conn) || null : null; }
  const anyBusy = () => !!room && room.seats.some(s => s.busy);

  function syncNativeInit() {
    if (!room) return;
    if (has('hiveInit')) {
      try {
        const res = json(Codex.hiveInit(room.goal || '蜂巢协作', room.maxRounds));
        if (res.hiveId) room.hiveId = res.hiveId;
        if (Number.isFinite(res.boardRevision)) room.boardRevision = res.boardRevision;
      } catch (_) {}
    }
    for (const s of room.seats) ensureSeatConnection(s);
  }

  function ensureSeatConnection(seat) {
    if (!room || !seat) return;
    if (!has('acpSessionOpen')) {
      seat.connectionId = 'sim-' + seat.seatId;
      seat.state = 'ready';
      return;
    }
    if (seat.connectionId && seat.state !== 'error') return;
    seat.state = 'starting';
    const cwd = seat.worktree || seat.cwd || state.cwd || '/root';
    // Keep reviewer read-only for Codex; Antigravity uses role-layer review prompt (not restricted flag).
    const restricted = seat.engine === 'codex' && seat.role === 'reviewer';
    try {
      const res = json(Codex.acpSessionOpen(cwd, '', '', restricted, seat.engine, false));
      if (res.connectionId) {
        seat.connectionId = res.connectionId;
        if (has('hiveSeatAdd')) {
          try { Codex.hiveSeatAdd(seat.seatId, seat.engine, seat.label, seat.role, seat.connectionId, cwd, seat.worktree || ''); } catch (_) {}
        }
      } else {
        seat.state = 'error';
      }
    } catch (_) {
      seat.state = 'error';
    }
    renderBar();
  }

  function open(preset = '') {
    if (!room) {
      room = defaultRoom();
      syncNativeInit();
    }
    showPanel('hivePanel');
    if (preset) applyPreset(preset);
    renderAll();
    $('#hiveInp')?.focus({ preventScroll: true });
  }

  function resetRoom() {
    closeSeats();
    room = defaultRoom();
    pkMode = false;
    autoReview = true;
    syncNativeInit();
    renderAll();
    toast('已新建蜂巢房间');
  }

  function closeSeats() {
    if (!room) return;
    if (has('acpSessionClose')) {
      for (const s of room.seats) {
        if (s.connectionId && !s.connectionId.startsWith('sim-')) {
          try { Codex.acpSessionClose(s.connectionId); } catch (_) {}
        }
      }
    }
    if (has('hiveClose')) {
      try { Codex.hiveClose(); } catch (_) {}
    }
  }

  function applyPreset(kind) {
    if (!room) return;
    if (kind === 'review') {
      pkMode = false;
      autoReview = true;
      setChair('codex');
      room.board = [
        { id: 't1', title: 'Codex 实现改动并跑测试', owner: 'Codex', status: 'todo' },
        { id: 't2', title: 'Antigravity 只读审查 git diff', owner: 'Antigravity', status: 'todo' },
        { id: 't3', title: '修复审查意见并复测', owner: 'Codex', status: 'todo' },
      ];
      syncBoard();
      pushSystem('已启用「写手 + 只读审稿闭环」：Codex 改码，Antigravity 自动审查 diff（最多 ' + room.maxHops + ' 跳 / ' + room.maxRounds + ' 轮）。');
    } else if (kind === 'pk') {
      pkMode = true;
      autoReview = false;
      setChair('user');
      pushSystem('已启用「双人背靠背 PK」：下条消息将同时发给 Codex 和 Antigravity 独立作答，支持一键采纳。');
    } else if (kind === 'free') {
      pkMode = false;
      autoReview = false;
      setChair('user');
      pushSystem('已切换为「我当老板」模式：用 @Codex、@Antigravity 或 @全员 自由分工。');
    }
    renderAll();
  }

  function setChair(next) {
    if (!room) return;
    if (next !== 'user' && !seatById(next)) return;
    if (has('hiveSetChair')) {
      try {
        const r = json(Codex.hiveSetChair(next));
        if (r.ok === false) return toast(r.error || '无法切换指挥权');
      } catch (_) {}
    }
    room.chair = next;
    const names = { user: '我指挥', codex: 'Codex 带队', antigravity: 'Antigravity 带队' };
    pushSystem('指挥权已切换为：' + (names[next] || next));
    renderAll();
  }

  function togglePause(force) {
    if (!room) return;
    const next = typeof force === 'boolean' ? force : !room.paused;
    room.paused = next;
    if (has('hiveSetPaused')) {
      try { Codex.hiveSetPaused(next); } catch (_) {}
    }
    if (next) {
      for (const s of room.seats) {
        if (s.busy) cancelSeat(s);
      }
      pushSystem('已暂停自动接力。你可以直接发消息插话或接管指挥。');
    } else {
      pushSystem('已恢复蜂巢协作。');
    }
    renderAll();
  }

  function cancelSeat(seat) {
    if (!seat) return;
    if (seat.connectionId && !seat.connectionId.startsWith('sim-') && has('acpCancelFor')) {
      try { Codex.acpCancelFor(seat.connectionId); } catch (_) {}
    }
    seat.busy = false;
    seat.state = 'ready';
    if (seat.activeMsg) {
      seat.activeMsg.streaming = false;
      if (!seat.activeMsg.text) seat.activeMsg.text = '（已暂停）';
      seat.activeMsg = null;
    }
  }

  function syncBoard() {
    if (!room) return;
    if (has('hiveBoardUpdate')) {
      try {
        const res = json(Codex.hiveBoardUpdate(room.boardRevision, JSON.stringify(room.board)));
        if (res.ok && Number.isFinite(res.revision)) room.boardRevision = res.revision;
      } catch (_) {}
    } else {
      room.boardRevision++;
    }
  }

  function addTask(title) {
    if (!room || !title.trim()) return;
    room.board.push({ id: 't' + (++seq), title: title.trim().slice(0, 80), owner: room.chair === 'antigravity' ? 'Antigravity' : 'Codex', status: 'todo' });
    syncBoard();
    renderBoard();
  }

  function cycleTask(id) {
    if (!room) return;
    const t = room.board.find(x => x.id === id);
    if (!t) return;
    const order = ['todo', 'doing', 'review', 'done'];
    t.status = order[(order.indexOf(t.status) + 1) % order.length];
    syncBoard();
    renderBoard();
  }

  function toggleWorktree() {
    if (!room) return;
    useWorktree = !useWorktree;
    if (useWorktree && has('hiveWorktreeCreate')) {
      for (const s of room.seats) {
        try { Codex.hiveWorktreeCreate(state.cwd || '/root', room.hiveId, s.seatId); } catch (_) {}
      }
      pushSystem('正在为各成员创建独立 Git Worktree 分支，避免并发修改冲突…');
    } else if (useWorktree) {
      for (const s of room.seats) s.worktree = '/root/worktrees/' + room.hiveId + '/' + s.seatId;
      pushSystem('已启用模拟 Git Worktree 隔离路径（真机 Git 仓库中将创建独立分支）。');
    } else {
      for (const s of room.seats) s.worktree = '';
      pushSystem('已关闭 Worktree 隔离，各成员共享当前目录 ' + (state.cwd || '/root') + '。');
    }
    renderAll();
  }

  function parseTargets(text) {
    const lower = String(text || '').toLowerCase();
    if (/@(?:all|全员|全部)\b/i.test(text) || text.includes('@全员') || text.includes('@全部')) {
      return room.seats.map(s => s.seatId);
    }
    const hits = [];
    if (/@codex\b/i.test(lower)) hits.push('codex');
    if (/@antigravity\b/i.test(lower) || text.includes('@反重力')) hits.push('antigravity');
    if (hits.length) return hits;
    if (pkMode) return room.seats.map(s => s.seatId);
    if (room.chair !== 'user' && seatById(room.chair)) return [room.chair];
    return ['codex'];
  }

  function pushSystem(text) {
    if (!room) return;
    room.messages.push({ id: 'm' + (++seq), role: 'system', text });
  }

  function checkDispatch(fromId, toSeatId, isAutoHop) {
    if (!room || !room.active) return { ok: false, error: '房间未激活' };
    if (isAutoHop && room.paused) return { ok: false, error: '已暂停自动接力' };
    if (fromId === toSeatId) return { ok: false, error: '不能派发给自己' };
    if (fromId !== 'user' && fromId !== room.chair && !(autoReview && (fromId === 'codex' || fromId === 'antigravity'))) {
      return { ok: false, error: '仅指挥者或用户可调度' };
    }
    if (room.roundsUsed >= room.maxRounds) return { ok: false, error: '已达最大轮次上限 (' + room.maxRounds + ')，请人工确认后继续' };
    if (isAutoHop && room.currentHops >= room.maxHops) return { ok: false, error: '已达自动交接跳数上限 (' + room.maxHops + ')，等待你拍板' };
    if (has('hiveDispatch')) {
      try {
        const res = json(Codex.hiveDispatch(fromId, toSeatId, !!isAutoHop));
        if (res.ok) {
          if (Number.isFinite(res.roundsUsed)) room.roundsUsed = res.roundsUsed;
          if (Number.isFinite(res.currentHops)) room.currentHops = res.currentHops;
          return res;
        }
        return res;
      } catch (_) {}
    }
    if (fromId === 'user') room.currentHops = 0;
    else if (isAutoHop) room.currentHops++;
    room.roundsUsed++;
    return { ok: true, dispatchId: 'd-' + (++seq) };
  }

  function buildPrompt(seat, text, fromId) {
    const recent = room.messages.filter(m => m.role !== 'system').slice(-6)
      .map(m => (m.role === 'user' ? '用户' : (m.label || m.seatId)) + ': ' + (m.text || '').slice(0, 600)).join('\n');
    const roleNote = seat.role === 'reviewer'
      ? '你是蜂巢里的独立只读审稿人。只检查方案/diff/潜在 bug，不要直接改写文件；若发现问题可在回复末尾用 @Codex 指明修改点，通过则写「审查通过」。'
      : '你是蜂巢里的主力开发成员。请给出清晰可执行的结果；完成后可 @反重力 请其审查。';
    const leaderNote = room.chair === seat.seatId
      ? '当前你是指挥官，可以拆解任务并用 @队友 分工。' : '';
    return `[MossTerm 蜂巢协作 | 席位:${seat.label} | 指挥:${room.chair}]\n${roleNote} ${leaderNote}\n\n最近对话：\n${recent}\n\n来自 ${fromId === 'user' ? '用户' : fromId} 的指令：\n${text}`;
  }

  function dispatchToSeat(seat, text, fromId, isAutoHop, pkGroup = '') {
    const gate = checkDispatch(fromId, seat.seatId, isAutoHop);
    if (!gate.ok) {
      pushSystem(gate.error || '调度已拦截');
      renderAll();
      return false;
    }
    ensureSeatConnection(seat);
    seat.busy = true;
    seat.state = 'busy';
    seat.turnId = 'hive-turn-' + (++seq);
    const msg = {
      id: 'm' + (++seq),
      role: 'assistant',
      seatId: seat.seatId,
      engine: seat.engine,
      label: seat.label,
      roleTag: seat.role === 'reviewer' ? '审稿' : '开发',
      text: '',
      streaming: true,
      pkGroup,
      dispatchId: gate.dispatchId || '',
    };
    seat.activeMsg = msg;
    if (!pkGroup) room.messages.push(msg);
    else {
      let group = room.messages.find(m => m.role === 'pk' && m.pkGroup === pkGroup);
      if (!group) {
        group = { id: 'm' + (++seq), role: 'pk', pkGroup, prompt: text, picked: '', cards: [] };
        room.messages.push(group);
      }
      group.cards.push(msg);
    }
    renderAll();

    const prompt = buildPrompt(seat, text, fromId);
    if (seat.connectionId && !seat.connectionId.startsWith('sim-') && has('acpPromptFor')) {
      const r = Codex.acpPromptFor(seat.connectionId, room.hiveId + ':' + seat.seatId, seat.turnId, prompt);
      if (String(r) === '-1') {
        if (gate.dispatchId && has('hiveRollback')) { try { Codex.hiveRollback(gate.dispatchId); } catch (_) {} }
        seat.busy = false;
        seat.state = 'error';
        msg.streaming = false;
        msg.text = '该席位尚未就绪，请确认已登录并连接对应引擎。';
        seat.activeMsg = null;
        renderAll();
        return false;
      }
      return true;
    }

    // Browser preview / offline demo simulation
    const reply = simulateReply(seat, text, pkGroup);
    setTimeout(() => {
      if (!room || seat.activeMsg !== msg) return;
      msg.text = reply;
      finishSeatTurn(seat);
    }, seat.seatId === 'codex' ? 180 : 280);
    return true;
  }

  function simulateReply(seat, text, pkGroup) {
    if (pkGroup) {
      return seat.seatId === 'codex'
        ? `**Codex 方案**：围绕「${text.slice(0, 32)}」建议先补齐核心状态机与单元测试，确保改动最小且可回归验证。`
        : `**反重力方案**：围绕「${text.slice(0, 32)}」建议先梳理交互边界与错误提示，同步核对移动端布局与可读性。`;
    }
    if (seat.role === 'reviewer') {
      return `已只读复核当前方案：边界条件清晰、未越权修改文件。**审查通过**。`;
    }
    return `已收到「${text.slice(0, 40)}」，已完成实现与本地自检。` + (autoReview ? ' @Antigravity 请只读复核改动。' : '');
  }

  function finishSeatTurn(seat) {
    if (!room || !seat) return;
    const msg = seat.activeMsg;
    seat.busy = false;
    seat.state = 'ready';
    seat.activeMsg = null;
    if (msg) msg.streaming = false;
    renderAll();
    if (!msg || room.paused || msg.pkGroup) return;

    // Auto-handoff: only when chair or writer/reviewer loop explicitly @mentions another seat
    const mentions = [];
    if (/@codex\b/i.test(msg.text) && seat.seatId !== 'codex') mentions.push('codex');
    if ((/@antigravity\b/i.test(msg.text) || msg.text.includes('@反重力')) && seat.seatId !== 'antigravity') mentions.push('antigravity');
    const canHandoff = room.chair === seat.seatId || (autoReview && seat.role === 'writer');
    if (canHandoff && mentions.length) {
      const target = seatById(mentions[0]);
      if (target && !target.busy) {
        pushSystem(`${seat.label} → @${target.label}（自动交接 · 第 ${room.currentHops + 1}/${room.maxHops} 跳）`);
        dispatchToSeat(target, msg.text, seat.seatId, true);
      }
    }
  }

  function send() {
    if (!room) return;
    const inp = $('#hiveInp');
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    inp.style.height = 'auto';

    // User interjection while agents are running
    if (anyBusy()) {
      for (const s of room.seats) if (s.busy) cancelSeat(s);
      room.paused = false;
      if (has('hiveSetPaused')) { try { Codex.hiveSetPaused(false); } catch (_) {} }
      pushSystem('老板插话接管：已中止上一轮并按新指令继续。');
    } else if (room.paused) {
      room.paused = false;
      if (has('hiveSetPaused')) { try { Codex.hiveSetPaused(false); } catch (_) {} }
    }

    room.messages.push({ id: 'm' + (++seq), role: 'user', text });
    const targets = parseTargets(text);
    if (pkMode && targets.length > 1) {
      const group = 'pk-' + (++pkSeq);
      for (const tid of targets) {
        const s = seatById(tid);
        if (s) dispatchToSeat(s, text, 'user', false, group);
      }
    } else {
      for (const tid of targets) {
        const s = seatById(tid);
        if (s) dispatchToSeat(s, text, 'user', false);
      }
    }
    renderAll();
  }

  function adoptPk(pkGroup, seatId) {
    if (!room) return;
    const group = room.messages.find(m => m.role === 'pk' && m.pkGroup === pkGroup);
    if (!group) return;
    group.picked = seatId;
    const card = group.cards.find(c => c.seatId === seatId);
    pushSystem(`已采纳 ${card?.label || seatId} 的 PK 方案作为当前基准。`);
    renderAll();
  }

  /** Route native events belonging to Hive seats without disturbing single-chat ACP. */
  function accept(id, kind, text, connectionId, turnId) {
    if (id === 'hive' && kind === 'worktree') {
      const data = json(text);
      const s = seatById(data.seatId);
      if (s && data.ok && data.path) {
        s.worktree = data.path;
        pushSystem(`${s.label} 已隔离到 Worktree：${data.path}`);
        renderAll();
      } else if (data.error) {
        pushSystem(`Worktree 未启用：${data.error}`);
        renderAll();
      }
      return true;
    }
    if (id !== 'acp' || !connectionId || !room) return false;
    const seat = seatByConn(connectionId);
    if (!seat) return false;
    if (kind === 'acp_ready') {
      seat.state = seat.busy ? 'busy' : 'ready';
      renderBar();
      return true;
    }
    if (kind === 'acp_update') {
      if (turnId && seat.turnId && turnId !== seat.turnId) return true;
      const ev = json(text);
      const u = ev?.update || ev;
      if (u?.sessionUpdate === 'agent_message_chunk' && u?.content?.text && seat.activeMsg) {
        seat.activeMsg.text += u.content.text;
        renderFeed();
      }
      return true;
    }
    if (kind === 'acp_done') {
      if (turnId && seat.turnId && turnId !== seat.turnId) return true;
      finishSeatTurn(seat);
      return true;
    }
    if (kind === 'acp_error' || kind === 'acp_auth') {
      seat.state = 'error';
      if (seat.activeMsg) {
        seat.activeMsg.text = (seat.activeMsg.text ? seat.activeMsg.text + '\n\n' : '') + (text || '连接异常');
      }
      finishSeatTurn(seat);
      return true;
    }
    return true;
  }

  function renderBar() {
    if (!room) return;
    for (const b of $$('#hiveChairBar button')) {
      b.setAttribute('aria-pressed', String(b.dataset.chair === room.chair));
    }
    const pause = $('#hivePause');
    if (pause) {
      pause.setAttribute('aria-pressed', String(room.paused));
      pause.setAttribute('aria-label', room.paused ? '恢复蜂巢协作' : '暂停蜂巢协作');
    }
    const statusText = room.seats.map(s => `${s.label} ${s.busy ? '工作中' : s.state === 'error' ? '待登录' : '空闲'}`).join(' · ');
    const doneCount = room.board.filter(t => t.status === 'done').length;
    $('#hiveBoardSummary').textContent = `${statusText}${room.board.length ? ` · 任务 ${doneCount}/${room.board.length}` : ''}`;
    $('#hiveRounds').textContent = `轮次 ${room.roundsUsed}/${room.maxRounds}`;
    $('#hiveSeats').innerHTML = room.seats.map(s =>
      `<button class="hive-seat" data-mention="@${esc(s.label)} " data-state="${esc(s.state)}"><i class="dot"></i><b>${esc(s.label)}</b><small>${s.role === 'reviewer' ? '审稿' : '开发'}${s.worktree ? ' · WT' : ''}</small></button>`
    ).join('') +
      `<button class="hive-seat mode-chip" id="hivePkToggle" aria-pressed="${pkMode}">双人 PK</button>` +
      `<button class="hive-seat mode-chip" id="hiveAutoReview" aria-pressed="${autoReview}">自动互审</button>`;
    const badge = $('#hiveModeBadge');
    if (badge) badge.textContent = pkMode ? 'PK 对比' : autoReview ? '互审闭环' : '自由群聊';
  }

  function renderBoard() {
    if (!room) return;
    const body = $('#hiveBoardBody');
    const toggle = $('#hiveBoardToggle');
    toggle.setAttribute('aria-expanded', String(boardOpen));
    body.hidden = !boardOpen;
    if (!boardOpen) return;
    const labels = { todo: '待办', doing: '进行中', review: '待审', done: '完成' };
    const rows = room.board.length
      ? room.board.map(t => `<div class="hive-task" data-status="${esc(t.status)}"><span class="hive-task-title">${esc(t.title)}</span><span class="hive-task-owner">${esc(t.owner)}</span><button data-task="${esc(t.id)}">${labels[t.status] || '待办'}</button></div>`).join('')
      : '<div class="note">暂无任务。可在下方添加共享待办，全队可见。</div>';
    body.innerHTML = rows +
      `<div class="hive-board-add"><input id="hiveTaskInp" placeholder="添加共享任务…" maxlength="80"><button id="hiveTaskAdd">添加</button></div>` +
      `<div class="hive-wt-row"><span>Git Worktree 平行分支防冲突</span><button id="hiveWtBtn" aria-pressed="${useWorktree}">${useWorktree ? '已隔离' : '未启用'}</button></div>`;
  }

  function renderFeed() {
    if (!room) return;
    const feed = $('#hiveFeed');
    if (!room.messages.length) {
      feed.innerHTML = `<div class="hive-empty">
        <h3>MossTerm 蜂巢协作室</h3>
        <p>让 Codex 与 Antigravity 在同一个房间分工协作，你随时切换主帅或插话拍板。</p>
        <button class="hive-preset" data-preset="review"><b>写手 + 只读审稿闭环</b><small>Codex 改代码跑测试，Antigravity 只读审查 diff 挑刺，不通过自动打回重修</small></button>
        <button class="hive-preset" data-preset="pk"><b>双人背靠背 PK</b><small>同一问题同时交给 Codex 和 Antigravity 独立给方案，对比后一键采纳</small></button>
        <button class="hive-preset" data-preset="free"><b>我当老板 · 自由群聊</b><small>随时 @Codex、@Antigravity 或 @全员，支持随时插话改向</small></button>
      </div>`;
      return;
    }
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
    feed.innerHTML = room.messages.map(m => {
      if (m.role === 'system') return `<div class="hive-msg system"><span class="hive-sys-pill">${esc(m.text)}</span></div>`;
      if (m.role === 'user') return `<div class="hive-msg user"><div class="hive-bubble">${esc(m.text)}</div></div>`;
      if (m.role === 'pk') {
        return `<div class="hive-pk" data-pk="${esc(m.pkGroup)}">${m.cards.map(c => `
          <div class="hive-pk-card${m.picked === c.seatId ? ' picked' : ''}">
            <div class="hive-speaker"><span class="hive-avatar">${c.engine === 'antigravity' ? '◎' : '>_'}</span><span>${esc(c.label)}</span></div>
            <div class="hive-pk-body">${c.text ? md(c.text) : '<div class="mstat">思考中…</div>'}</div>
            <button class="hive-pk-pick" data-adopt="${esc(m.pkGroup)}" data-seat="${esc(c.seatId)}">${m.picked === c.seatId ? '已采纳 ✓' : '采纳此方案'}</button>
          </div>`).join('')}</div>`;
      }
      return `<div class="hive-msg assistant" data-engine="${esc(m.engine || 'codex')}">
        <div class="hive-speaker"><span class="hive-avatar">${m.engine === 'antigravity' ? '◎' : '>_'}</span><span>${esc(m.label || '成员')}</span><span class="hive-role-tag">${esc(m.roleTag || '成员')}</span></div>
        <div class="hive-bubble">${m.text ? md(m.text) : '<div class="mstat">正在处理…</div>'}</div>
      </div>`;
    }).join('');
    if (atBottom) feed.scrollTop = feed.scrollHeight;
  }

  function renderAll() {
    renderBar();
    renderBoard();
    renderFeed();
  }

  function insertMention(tag) {
    const inp = $('#hiveInp');
    if (!inp) return;
    if (!inp.value.startsWith(tag)) inp.value = tag + inp.value;
    inp.focus();
  }

  function bind() {
    $('#engineHive')?.addEventListener('click', () => open());
    $('#btnHive')?.addEventListener('click', () => open());
    $('#hiveClose')?.addEventListener('click', closePanel);
    $('#hivePause')?.addEventListener('click', () => togglePause());
    $('#hiveReset')?.addEventListener('click', resetRoom);
    $('#hiveChairBar')?.addEventListener('click', e => {
      const b = e.target.closest('button[data-chair]');
      if (b) setChair(b.dataset.chair);
    });
    $('#hiveBoardToggle')?.addEventListener('click', () => { boardOpen = !boardOpen; renderBoard(); });
    $('#hiveBoardBody')?.addEventListener('click', e => {
      const taskBtn = e.target.closest('button[data-task]');
      if (taskBtn) return cycleTask(taskBtn.dataset.task);
      if (e.target.closest('#hiveTaskAdd')) {
        const inp = $('#hiveTaskInp');
        if (inp) { addTask(inp.value); inp.value = ''; }
      }
      if (e.target.closest('#hiveWtBtn')) toggleWorktree();
    });
    $('#hiveSeats')?.addEventListener('click', e => {
      if (e.target.closest('#hivePkToggle')) { pkMode = !pkMode; renderBar(); return; }
      if (e.target.closest('#hiveAutoReview')) { autoReview = !autoReview; renderBar(); return; }
      const b = e.target.closest('button[data-mention]');
      if (b) insertMention(b.dataset.mention);
    });
    $('#hiveFeed')?.addEventListener('click', e => {
      const pre = e.target.closest('button[data-preset]');
      if (pre) return applyPreset(pre.dataset.preset);
      const adopt = e.target.closest('button[data-adopt]');
      if (adopt) return adoptPk(adopt.dataset.adopt, adopt.dataset.seat);
    });
    $('#hiveMentions')?.addEventListener('click', e => {
      const b = e.target.closest('button[data-mention]');
      if (b) insertMention(b.dataset.mention);
    });
    $('#hiveSend')?.addEventListener('click', send);
    $('#hiveInp')?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        send();
      }
    });
  }

  return { open, bind, accept, setChair, togglePause, resetRoom, state: () => room };
})();
