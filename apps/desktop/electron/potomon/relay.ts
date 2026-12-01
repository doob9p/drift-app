// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 순수 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// 원격 실시간 배틀 (lockstep) + 관전. WannaSsong 소켓(/patchbay 네임스페이스) 위에서 돌린다.
// 서버는 게임을 모른다 — 팀(카드 1~3장)·nonce·"고른 기술 칸 번호"만 중계하고, 양쪽이 같은 시드의 LiveSession 을 각자 돌린다.
// 본가처럼 1:1 릴레이: 필드에는 한 마리씩, 쓰러지면 파티 순서대로 다음 포켓몬이 나온다(엔진의 send 이벤트).
// 관전자는 서버에서 양쪽 팀·nonce·지금까지의 선택을 받아 같은 경기를 재생하고, 이후 선택은 ptm:wpick 으로 받는다.

import * as crypto from 'node:crypto';

const PROTOCOL_VERSION = 3; // 2 = card 대신 team(1~3장) + 관전, 3 = 번갈아 하는 턴(TurnSession). 다르면 같은 경기를 못 돌린다
const MAX_TEAM = 3;
const MAX_TURNS = 100; // BattleEngine.maxTurns 와 같아야 한다
const PICK_TIMEOUT_MS = 90_000; // 상대가 이 시간 안에 안 고르면 끊긴 것으로 본다
const CHAT_MAX = 120; // 채팅 한 줄 최대 글자(서버도 자른다)
const CHAT_KEEP = 50;
const CHAT_GAP_MS = 700; // 서버 PatchbayPotomonRelay.CHAT_GAP_MS 와 같아야 한다
const INVITE_MS = 60_000; // 보낸 도전은 이 시간 안에 답이 없으면 취소한다

// 두 nonce 로 시드와 내 편을 정한다. 작은 nonce 가 'a'. (NearbyMessage.pairing 이식)
function pairing(myNonce, theirNonce, hashSeed) {
  const mine = BigInt(myNonce), theirs = BigInt(theirNonce);
  if (mine === theirs) return null;
  const [lo, hi] = mine < theirs ? [mine, theirs] : [theirs, mine];
  return { seed: hashSeed(`${lo}|${hi}`), mySide: mine === lo ? 'a' : 'b' };
}

const randomNonce = () => crypto.randomBytes(8).readBigUInt64BE().toString();
const other = (side) => (side === 'a' ? 'b' : 'a');

// 받은 메시지 검사 — 상대 앱이 무엇을 보내든 여기서 걸러진다
const validPick = (m) => m && Number.isInteger(m.turn) && m.turn >= 0 && m.turn < MAX_TURNS * 2 // turn = 행동 번호(라운드 × 2)
  && Number.isInteger(m.move) && m.move >= 0 && m.move < 4;
const validNonce = (n) => typeof n === 'string' && /^\d{1,20}$/.test(n) && BigInt(n) < 2n ** 64n;
const validTeam = (t, deps) => Array.isArray(t) && t.length >= 1 && t.length <= MAX_TEAM && t.every(deps.isValidCard);

// 화면은 엔진을 모른다 — 이벤트마다 양쪽 HUD 스냅샷을 만들어 넘기고, 화면은 순서대로 재생만 한다.
// r = { state: createReplayState(teamA, teamB), frames: [] } — 이미 만든 프레임 뒤부터 이어 붙인다.
function buildFrames(deps, r, events) {
  const hud = (side) => {
    const c = deps.replayCard(r.state, side);
    const alive = deps.replayRemaining(r.state, side);
    return { speciesID: c.speciesID, spriteID: deps.replaySpriteID(r.state, side), shiny: c.shiny, level: c.level, types: c.types ?? [],
      hp: deps.replayHP(r.state, side), maxHp: c.hp, status: deps.replayStatus(r.state, side) ?? null,
      left: alive.filter(Boolean).length, size: alive.length };
  };
  for (const e of events.slice(r.frames.length)) {
    deps.applyEvent(r.state, e);
    r.frames.push({ event: e, a: hud('a'), b: hud('b') });
  }
  return r.frames;
}

/**
 * @param sock     socket.io-client 소켓 (Patchbay 의 mailSock). 연결은 호출부가 관리한다.
 * @param deps     battle.js 모듈 그대로 (LiveSession, isValidCard, hashSeed, createReplayState, applyEvent, replay*)
 * @param notify   (event, payload) => void — 화면(renderer)으로 상태 전달
 */
function createRelay(sock, deps, notify) {
  // { id, side, watch, names:{a,b}, session, picks:{a:Map,b:Map}, replay, timer, dropped }
  let match = null;
  let lives = []; // 서버의 진행 중 경기 [{id, a, b}] — a=도전자 이름, b=상대 이름

  const view = () => match && {
    id: match.id,
    side: match.side,
    watch: match.watch,
    names: match.names,
    foeName: match.names[other(match.side)],
    events: match.session.events,
    winner: match.surrendered ? other(match.surrendered) : match.session.winner ?? null, // 항복하면 상대가 이긴다
    over: match.session.isOver || !!match.dropped || !!match.surrendered,
    dropped: match.dropped || null, // 'left' | 'timeout' | 'disconnected' — 끊긴 경기는 전적에 넣지 않는다
    surrendered: match.surrendered || null, // 항복한 쪽 — 전적에 넣는다(항복한 쪽 패배)
    turn: match.session.turns,
    first: match.session.first,   // 선공한 쪽
    toMove: match.session.isOver || match.surrendered ? null : match.session.toMove, // 지금 차례인 쪽
    waiting: !match.watch && match.session.toMove !== match.side, // 상대 차례
    moves: match.watch ? [] : match.session.moves(match.side).map((m) => ({ ...m })), // 화면이 위력·효과 설명을 만든다(검증된 카드 데이터)
    frames: buildFrames(deps, match.replay, match.session.events),
    chat: match.chat.slice(-CHAT_KEEP), // [{name, text, mine}]
    species: { a: match.replay.state.teams[0].map((c) => c.speciesID), b: match.replay.state.teams[1].map((c) => c.speciesID) }, // 화면이 이름을 미리 받게
  };
  const push = () => notify('potomon:battle', view());

  function armTimer() {
    clearTimeout(match?.timer);
    if (match && !match.watch) match.timer = setTimeout(() => end('timeout'), PICK_TIMEOUT_MS);
  }

  // by = 항복한 쪽('a'|'b'). 항복은 끊김이 아니라 승패가 난 것
  function end(reason, by = null) {
    if (!match) return;
    clearTimeout(match.timer);
    if (reason === 'surrender' && by) match.surrendered = by;
    else if (!match.session.isOver) match.dropped = reason;
    push();
    match = null;
  }

  // 차례인 쪽의 선택이 와 있으면 행동을 차례로 진행(관전자는 따라잡기 위해 여러 번을 한 번에)
  function advance() {
    const s = match.session;
    let t;
    while (!s.isOver && match.picks[s.toMove].has(t = s.turns)) {
      const side = s.toMove;
      s.act(match.picks[side].get(t));
      match.picks[side].delete(t);
    }
    if (match.session.isOver) {
      // 서버에 끝을 알린다 — 안 하면 서버의 "진행 중" 목록에 계속 남는다. 상대는 마지막 선택을 먼저 받으므로(같은 소켓 순서) 끊김으로 처리되지 않는다
      if (!match.watch) sock.emit('ptm:end', { id: match.id });
      clearTimeout(match.timer); push(); match = null; return;
    }
    armTimer();
    push();
  }

  function begin({ id, side, watch = false, teamA, teamB, seed, names }) {
    match = { id, side, watch, names, chat: [], session: new deps.TurnSession(teamA, teamB, seed), picks: { a: new Map(), b: new Map() },
      replay: { state: deps.createReplayState(teamA, teamB), frames: [] } };
  }

  function beginPlay({ id, myTeam, myNonce, foeTeam, foeNonce, foeName }) {
    if (!validTeam(foeTeam, deps) || !validNonce(foeNonce)) return notify('potomon:battle-error', '상대 데이터가 올바르지 않습니다');
    const p = pairing(myNonce, foeNonce, deps.hashSeed);
    if (!p) return notify('potomon:battle-error', '같은 nonce — 다시 시도하세요');
    const [teamA, teamB] = p.mySide === 'a' ? [myTeam, foeTeam] : [foeTeam, myTeam];
    begin({ id, side: p.mySide, teamA, teamB, seed: p.seed, names: { [p.mySide]: '나', [other(p.mySide)]: foeName } });
    armTimer();
    push();
  }

  // ── 서버 → 나 ──
  let pendingInvite = null; // 받은 도전 { id, from, fromName, team, nonce }
  let outgoing = null;      // 보낸 도전 { id, team, nonce, foeName, until, timer }
  // 보낸 도전을 바꿀 때는 늘 이걸로 — 시간 제한 타이머와 화면의 남은 초를 같이 맞춘다
  const setOutgoing = (o) => {
    clearTimeout(outgoing?.timer);
    outgoing = o;
    notify('potomon:outgoing', o && { foeName: o.foeName, until: o.until });
  };

  sock.on('ptm:invite', (m) => {
    if ((match && !match.watch) || pendingInvite || outgoing || !m?.id) return sock.emit('ptm:answer', { id: m?.id, accept: false, busy: true });
    // 진행 방식이 다른 앱끼리는 같은 경기를 못 돌린다(서버가 v 를 넘긴다)
    if (m.v !== PROTOCOL_VERSION) {
      sock.emit('ptm:answer', { id: m.id, accept: false, version: true });
      return notify('potomon:battle-error', `${m.fromName ?? '상대'} 님 앱 버전이 달라 도전을 받을 수 없습니다 (둘 다 최신으로 업데이트)`);
    }
    pendingInvite = m;
    // 보낸 쪽이 예전 앱이라 취소를 안 보내도 60초 뒤 거절하고 닫는다
    setTimeout(() => {
      if (pendingInvite !== m) return;
      pendingInvite = null;
      sock.emit('ptm:answer', { id: m.id, accept: false });
      notify('potomon:invite', null);
      notify('potomon:battle-error', '도전 유효시간(60초)이 지났습니다');
    }, INVITE_MS);
    notify('potomon:invite', { id: m.id, fromName: m.fromName, size: Array.isArray(m.team) ? m.team.length : 1, until: Date.now() + INVITE_MS });
  });
  sock.on('ptm:declined', (m) => { if (outgoing?.id === m?.id) { setOutgoing(null); notify('potomon:battle-error', m.version ? '상대 앱 버전이 달라 대전할 수 없습니다 (둘 다 최신으로 업데이트)' : m.busy ? '상대가 다른 대전·도전 중이라 받을 수 없습니다' : '상대가 거절했습니다'); } });
  sock.on('ptm:start', (m) => {
    if (outgoing?.id !== m?.id) return;
    const o = outgoing; setOutgoing(null);
    if (m.v !== PROTOCOL_VERSION) { // 예전 앱이 받았다 — 진행 방식이 달라 경기가 어긋난다
      sock.emit('ptm:end', { id: o.id });
      return notify('potomon:battle-error', '상대 앱이 예전 버전이라 대전할 수 없습니다 (업데이트 필요)');
    }
    if (match?.watch) unwatch();
    beginPlay({ id: o.id, myTeam: o.team, myNonce: o.nonce, foeTeam: m.team, foeNonce: m.nonce, foeName: o.foeName });
  });
  sock.on('ptm:pick', (m) => {
    if (!match || match.watch || m?.id !== match.id || !validPick(m) || m.turn < match.session.turns) return;
    match.picks[other(match.side)].set(m.turn, m.move);
    advance();
  });
  // 채팅: 상대가 보낸 것(관전 중이면 두 사람 것)을 받는다. 이름은 서버가 붙인다.
  sock.on('ptm:chat', (m) => {
    if (!match || m?.id !== match.id || typeof m.text !== 'string' || !m.text.trim()) return;
    match.chat.push({ name: String(m.name ?? '').slice(0, 30) || match.names[other(match.side)] || '상대', text: m.text.slice(0, CHAT_MAX), mine: false });
    if (match.chat.length > CHAT_KEEP) match.chat.splice(0, match.chat.length - CHAT_KEEP);
    push();
  });
  sock.on('ptm:end', (m) => {
    // 수락 전에 도전자가 취소·끊김: 받은 도전을 지워야 다음 도전이 자동 거절되지 않는다
    if (pendingInvite && pendingInvite.id === m?.id) { pendingInvite = null; notify('potomon:invite', null); notify('potomon:battle-error', '상대가 도전을 취소했습니다'); return; }
    if (match && !match.watch && match.id === m?.id) end(m.reason || 'left', m.reason === 'surrender' ? other(match.side) : null);
  });
  // 끊기면 서버가 도전을 지운다 → 여기서도 지워야 다시 붙은 뒤 오는 도전이 자동 거절되지 않는다
  sock.on('disconnect', () => {
    end('disconnected');
    if (pendingInvite) { pendingInvite = null; notify('potomon:invite', null); }
    if (outgoing) setOutgoing(null);
    lives = []; notify('potomon:live', lives);
  });

  // 관전
  sock.on('ptm:live', (m) => { lives = Array.isArray(m?.matches) ? m.matches : []; notify('potomon:live', lives); });
  sock.on('ptm:wpick', (m) => {
    if (!match?.watch || m?.id !== match.id || !validPick(m) || !match.sideOf[m.by]) return;
    match.picks[match.sideOf[m.by]].set(m.turn, m.move);
    advance();
  });
  sock.on('ptm:wend', (m) => { if (match?.watch && match.id === m?.id) end(m.reason || 'left', m.reason === 'surrender' ? match.sideOf?.[m.by] ?? null : null); });
  sock.on('connect', () => ask('ptm:lives', {}).then((r) => { if (Array.isArray(r?.matches)) { lives = r.matches; notify('potomon:live', lives); } }));

  const ask = (ev, data) => new Promise((resolve) => {
    if (!sock.connected) return resolve({ error: '서버에 연결되어 있지 않습니다' });
    sock.timeout(8000).emit(ev, data, (err, r) => resolve(err ? { error: '서버가 답하지 않습니다' } : r ?? { ok: true }));
  });

  function unwatch() {
    if (!match?.watch) return;
    sock.emit('ptm:unwatch', { id: match.id });
    clearTimeout(match.timer);
    match = null;
  }

  return {
    // 접속자 목록(presence)의 socket id 에게 도전. team = 내 카드 1~3장(앞이 선봉)
    async challenge(to, foeName, team) {
      if ((match && !match.watch) || outgoing) return { error: '이미 대전 중입니다' };
      if (!validTeam(team, deps)) return { error: '출전할 포켓몬이 없습니다' };
      const nonce = randomNonce();
      const r = await ask('ptm:challenge', { to, team, nonce, v: PROTOCOL_VERSION });
      if (r.id) {
        const o = { id: r.id, team, nonce, foeName, until: Date.now() + INVITE_MS };
        o.timer = setTimeout(() => { // 상대가 답하지 않음 → 서버·상대에게도 취소를 알린다
          if (outgoing !== o) return;
          sock.emit('ptm:end', { id: o.id });
          setOutgoing(null);
          notify('potomon:battle-error', `${foeName} 님이 60초 안에 답하지 않았습니다`);
        }, INVITE_MS);
        setOutgoing(o);
      }
      return r;
    },
    async respond(accept, team) {
      const inv = pendingInvite; pendingInvite = null;
      // 배너·상단 알람·레일 뱃지가 바로 내려가게 — 응답 직후 invite 를 비운다
      notify('potomon:invite', null);
      if (!inv) return { error: '받은 도전이 없습니다' };
      if (!accept || !validTeam(team, deps) || !validTeam(inv.team, deps)) return ask('ptm:answer', { id: inv.id, accept: false });
      const nonce = randomNonce();
      const r = await ask('ptm:answer', { id: inv.id, accept: true, team, nonce, v: PROTOCOL_VERSION });
      if (!r.error) {
        if (match?.watch) unwatch();
        beginPlay({ id: inv.id, myTeam: team, myNonce: nonce, foeTeam: inv.team, foeNonce: inv.nonce, foeName: inv.fromName });
      }
      return r;
    },
    choose(move) {
      if (!match || match.watch || match.session.isOver || !Number.isInteger(move) || move < 0 || move > 3) return;
      const t = match.session.turns;
      if (match.session.toMove !== match.side || match.picks[match.side].has(t)) return; // 내 차례에만
      match.picks[match.side].set(t, move);
      sock.emit('ptm:pick', { id: match.id, turn: t, move });
      advance();
    },
    chat(text, myName = '나') { // myName: 내 줄에 붙일 이름(승인된 기기 이름)
      if (!match || match.session.isOver || typeof text !== 'string') return; // 관전자도 보낸다
      const line = text.trim().slice(0, CHAT_MAX);
      if (!line) return;
      // 서버는 CHAT_GAP_MS 안의 두 번째 줄을 말없이 버린다 → 여기서도 안 보내야 내 화면과 상대 화면이 같다
      if (Date.now() - (match.lastChatAt ?? 0) < CHAT_GAP_MS) return;
      match.lastChatAt = Date.now();
      sock.emit('ptm:chat', { id: match.id, text: line });
      match.chat.push({ name: String(myName).slice(0, 30) || '나', text: line, mine: true });
      if (match.chat.length > CHAT_KEEP) match.chat.splice(0, match.chat.length - CHAT_KEEP);
      push();
    },
    // 항복: 서버·상대·관전자에게 알리고(ptm:end surrender) 내 패배로 끝낸다
    surrender() {
      if (!match || match.watch || match.session.isOver) return;
      sock.emit('ptm:end', { id: match.id, surrender: true });
      end('surrender', match.side);
    },
    leave() {
      if (match?.watch) { const id = match.id; unwatch(); return notify('potomon:battle', { id, watch: true, closed: true }); }
      if (outgoing) { sock.emit('ptm:end', { id: outgoing.id }); setOutgoing(null); }
      if (match) { sock.emit('ptm:end', { id: match.id }); end('left'); }
    },
    // 진행 중인 경기 관전 — 서버가 준 양쪽 팀·nonce·선택 기록으로 처음부터 재생한다
    async watch(id) {
      if (match && !match.watch) return { error: '대전 중에는 관전할 수 없습니다' };
      unwatch();
      const r = await ask('ptm:watch', { id });
      if (r.error) return r;
      if (r.v !== PROTOCOL_VERSION) return { error: '다른 버전 앱끼리 하는 경기라 관전할 수 없습니다' };
      if (!validTeam(r.cTeam, deps) || !validTeam(r.tTeam, deps) || !validNonce(r.cNonce) || !validNonce(r.tNonce)) return { error: '경기 데이터가 올바르지 않습니다' };
      const p = pairing(r.cNonce, r.tNonce, deps.hashSeed);
      if (!p) return { error: '경기 데이터가 올바르지 않습니다' };
      const cSide = p.mySide;
      const [teamA, teamB] = cSide === 'a' ? [r.cTeam, r.tTeam] : [r.tTeam, r.cTeam];
      begin({ id, side: 'a', watch: true, teamA, teamB, seed: p.seed,
        names: { [cSide]: String(r.cName ?? ''), [other(cSide)]: String(r.tName ?? '') } });
      match.sideOf = { c: cSide, t: other(cSide) };
      for (const pk of Array.isArray(r.picks) ? r.picks : []) if (validPick(pk) && match.sideOf[pk.by]) match.picks[match.sideOf[pk.by]].set(pk.turn, pk.move);
      advance();
      return { ok: true };
    },
    get lives() { return lives; },
    state: view,
  };
}

export { createRelay, pairing, buildFrames, PROTOCOL_VERSION, MAX_TEAM };
export { validPick as _validPick, validNonce as _validNonce };
