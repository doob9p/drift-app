// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 성장(컴패니언) 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// PoTomon LocalUsageReader(Swift) 의 Claude Code / Codex CLI 부분 Node 포팅. 의존성 없음.
// 성장용 토큰 = input + output + cacheWrite + cacheRead (Swift Entry.total / DailyUsage.totalTokens 와 동일).
// Codex: input = max(0, input-cached), cacheRead = cached, output(=reasoning 포함), cacheWrite = 0.
// Patchbay: 성장에는 growthTokens(요금 비율 가중치)를 쓴다. 캐시 읽기가 합계의 대부분이라 그대로 세면 너무 빨리 큰다.
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

const CACHE_VERSION = 1;
const MAX_TOKEN = 1e15; // Swift maxParsedTokenValue — 비정상 큰 값 클램프
const CHUNK = 1024 * 1024;
const FORK_REPLAY_GAP_MS = 1000; // Swift forkReplayMaximumGap

// ---------- 루트 ----------
// ponytail: Swift 의 Claude Desktop 임베디드 세션 루트/사용자 지정 루트/Codex 커스텀은 미포팅.
// Swift 도 CODEX_HOME 은 지원하지 않는다(~/.codex/sessions, ~/.codex/archived_sessions 고정).
function defaultRoots({ env = process.env, homedir = os.homedir(), platform = process.platform } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const claude = [];
  for (const part of String(env.CLAUDE_CONFIG_DIR || '').split(',')) {
    const t = part.trim();
    if (!t) continue;
    const expanded = t === '~' || /^~[\\/]/.test(t) ? p.join(homedir, t.slice(1)) : t;
    claude.push(p.join(expanded, 'projects'));
  }
  claude.push(p.join(homedir, '.config', 'claude', 'projects'), p.join(homedir, '.claude', 'projects'));
  const codex = [p.join(homedir, '.codex', 'sessions'), p.join(homedir, '.codex', 'archived_sessions')];
  return { claude: [...new Set(claude)], codex };
}

// 심볼릭 링크 해소 + (win/mac) 대소문자 무시 중복 제거, 다른 루트의 하위 루트는 버린다(Swift normalizedRoots).
async function normalizeRoots(roots) {
  const ci = process.platform === 'win32' || process.platform === 'darwin';
  const key = (s) => (ci ? s.toLowerCase() : s);
  const real = [];
  for (const r of roots || []) {
    try { real.push(await fsp.realpath(r)); } catch { /* 없는 루트는 건너뜀 */ }
  }
  const uniq = [...new Map(real.map((r) => [key(r), r])).values()];
  return uniq.filter((r) => !uniq.some((o) => o !== r && key(r).startsWith(key(o) + path.sep)));
}

async function listJsonl(root) {
  const out = [];
  const walk = async (dir) => {
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue; // Swift skipsHiddenFiles
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(full);
    }
  };
  await walk(root);
  return out;
}

// ---------- 파싱 유틸 ----------
const intOrNil = (v) => (typeof v === 'number' && Number.isFinite(v) ? (v > 0 ? Math.min(Math.floor(v), MAX_TOKEN) : 0) : null);
const intVal = (v) => intOrNil(v) ?? 0;
const tsMs = (s) => { const t = typeof s === 'string' ? Date.parse(s) : NaN; return Number.isNaN(t) ? null : t; };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const NEEDLE = {
  usage: Buffer.from('"usage"'), assistant: Buffer.from('"assistant"'),
  meta: Buffer.from('session_meta'), token: Buffer.from('token_count'),
};
const tryJson = (buf) => { try { const o = JSON.parse(buf.toString('utf8')); return isObj(o) ? o : null; } catch { return null; } };

// Claude: (message.id | requestId) 키, 파일 내 keep-max(스트리밍 중간 기록은 output 이 작다).
function claudeLine(buf, st) {
  if (buf.indexOf(NEEDLE.usage) < 0 || buf.indexOf(NEEDLE.assistant) < 0) return;
  const o = tryJson(buf);
  if (!o || o.type !== 'assistant' || !isObj(o.message) || !isObj(o.message.usage) || tsMs(o.timestamp) === null) return;
  const u = o.message.usage;
  const id = (typeof o.message.id === 'string' ? o.message.id : '') + '|' + (typeof o.requestId === 'string' ? o.requestId : '');
  const e = [intVal(u.input_tokens), intVal(u.output_tokens), intVal(u.cache_creation_input_tokens), intVal(u.cache_read_input_tokens)];
  const prev = st.ents[id];
  if (!prev || sum(e) > sum(prev)) st.ents[id] = e;
}
const sum = (a) => a.reduce((x, y) => x + y, 0);
// 성장 가중치 [input, output, cacheWrite, cacheRead] — 요금 비율(출력 5배, 캐시 쓰기 1.25배)에 캐시 읽기만 0.25배로 완화(요금은 0.1배, 그러면 너무 느렸다)
const GROWTH_WEIGHT = [1, 5, 1.25, 0.25];
const weighted = (e) => e.reduce((x, y, i) => x + y * GROWTH_WEIGHT[i], 0);

// Codex 누적/턴 벡터: [input, cached, cacheWrite, output, reasoning, total]
const vec = (r) => [intVal(r.input_tokens), intVal(r.cached_input_tokens), intVal(r.cache_write_input_tokens),
  intVal(r.output_tokens), intVal(r.reasoning_output_tokens), intVal(r.total_tokens)];
const billable = (v) => Math.max(0, v[0] - v[1]) + v[1] + v[3];
const isLower = (a, b) => a.some((x, i) => x < b[i]);

function newCodexState(file) {
  return { file, sid: null, parent: null, sub: false, cur: null, prevFp: null, turn: 0, evN: 0, lastMs: 0,
    replayOpen: true, owner: undefined, epoch: 0, prevCum: null };
}

function codexLine(buf, st, ents) {
  if (buf.indexOf(NEEDLE.meta) >= 0) {
    const o = tryJson(buf);
    if (o && o.type === 'session_meta' && isObj(o.payload)) {
      const p = o.payload, s = (v) => (typeof v === 'string' && v ? v : null);
      const id = s(p.id) ?? s(p.session_id);
      if (st.sid === null) {
        st.sid = id; st.parent = s(p.forked_from_id) ?? s(p.parent_thread_id);
        st.sub = p.thread_source === 'subagent' || (isObj(p.source) && p.source.subagent != null);
      }
      if (id && id !== st.cur) { st.cur = id; st.prevFp = null; }
    }
  }
  if (buf.indexOf(NEEDLE.token) < 0) return;
  const o = tryJson(buf);
  if (!o || !isObj(o.payload) || o.payload.type !== 'token_count' || !isObj(o.payload.info)) return;
  const info = o.payload.info, ms = tsMs(o.timestamp);
  if (!isObj(info.last_token_usage) || ms === null) return;
  const last = vec(info.last_token_usage);
  const cum = isObj(info.total_token_usage) ? vec(info.total_token_usage) : null;
  const turn = st.turn++;
  // 구성요소가 0 이고 total 만 있는 턴(#278): total-only 세션이거나 last.total == cumulative.total 일 때만 신뢰
  const comps = Math.max(0, last[0] - last[1]) + last[1] + last[3];
  const trust = !cum || (billable(cum) === 0 && cum[5] > 0) || cum[5] === last[5];
  let ent = comps === 0 && last[5] > 0 && trust
    ? [last[5], 0, 0, 0] : [Math.max(0, last[0] - last[1]), last[3], 0, last[1]];
  let id = `codex|${path.basename(st.file)}|${turn}`;
  const fp = cum ? `${cum.join(',')}|${last.join(',')}` : null;

  // 같은 세션의 연속 동일 snapshot 재기록은 한 번만
  if (fp && st.cur) {
    if (st.prevFp === fp) return;
    st.prevFp = fp;
  } else st.prevFp = null;

  // fork replay 트리밍 (부모 파일 대조 없이 Swift 의 시간 fallback 만 적용: 첫 이벤트 + 1초 미만 간격의 연속분)
  const k = st.evN++, gap = ms - st.lastMs;
  st.lastMs = ms;
  if (st.parent && !st.sub && st.replayOpen) {
    if (k === 0 || gap < FORK_REPLAY_GAP_MS) return;
    st.replayOpen = false;
  }

  const owner = st.parent === null ? (st.cur ?? st.sid) : st.sid;
  if (owner !== st.owner) { st.epoch = 0; st.prevCum = null; st.owner = owner; }
  const prior = st.prevCum;
  if (cum) {
    if (prior && isLower(cum, prior)) st.epoch++;
    st.prevCum = cum;
  } else st.prevCum = null;

  if (owner && cum) {
    // 중간 세션 total-only 턴: last 구성요소 0 + cumulative.total 이 직전보다 증가
    if (sum(ent) === 0 && billable(last) === 0 && last[5] > 0 && prior && cum[5] > prior[5]) ent = [last[5], 0, 0, 0];
    id = `codex|${owner}|${st.epoch}|${fp}`;
  }
  const prev = ents[id];
  if (!prev || ms < prev[0]) ents[id] = [ms, ...ent]; // 파일 간 동일 canonical id 는 가장 이른 기록 유지
}

// ---------- 스캐너 ----------
function createUsageScanner({ roots, cachePath } = {}) {
  const rootsIn = roots || defaultRoots();
  let files = null; // 경로 -> 파일별 상태
  let chain = Promise.resolve();
  let dirty = false; // 이번 scan 에서 읽기/리셋/삭제가 있었는지

  async function load() {
    if (files) return;
    files = {};
    if (!cachePath) return;
    try {
      const j = JSON.parse(await fsp.readFile(cachePath, 'utf8'));
      if (j && j.v === CACHE_VERSION && isObj(j.files)) files = j.files;
    } catch { /* 캐시 없음/손상 → 전체 재스캔 */ }
  }

  async function save() {
    if (!cachePath) return;
    const tmp = `${cachePath}.${process.pid}.tmp`;
    try {
      await fsp.mkdir(path.dirname(cachePath), { recursive: true });
      await fsp.writeFile(tmp, JSON.stringify({ v: CACHE_VERSION, files }));
      await fsp.rename(tmp, cachePath);
    } catch { await fsp.rm(tmp, { force: true }).catch(() => {}); }
  }

  // [start, EOF) 를 스트림으로 읽어 완성된 줄마다 cb. 개행 없는 마지막 줄은 JSON 이 완결(parse 성공)일 때만 소비.
  // 반환: 다음 offset (미완성 줄 시작 위치)
  async function readLines(file, start, cb) {
    let rem = Buffer.alloc(0), base = start; // base = rem 의 파일 내 시작 offset
    const emit = (line) => { if (line.length) cb(line.at(-1) === 0x0d ? line.subarray(0, -1) : line); };
    for await (const chunk of fs.createReadStream(file, { start, highWaterMark: CHUNK })) {
      let buf = rem.length ? Buffer.concat([rem, chunk]) : chunk, from = 0, nl;
      while ((nl = buf.indexOf(0x0a, from)) >= 0) { emit(buf.subarray(from, nl)); base += nl + 1 - from; from = nl + 1; }
      rem = buf.subarray(from);
    }
    if (rem.length && tryJson(rem)) { emit(rem); base += rem.length; }
    return base;
  }

  async function scanFile(file, kind, st0) {
    let stat;
    try { stat = await fsp.stat(file, { bigint: true }); } catch { return null; }
    const size = Number(stat.size), ino = String(stat.ino);
    let st = st0;
    if (st && st.kind === kind && st.size === size && st.ino === ino) return st; // 변화 없음
    // 줄어듦(truncate) / inode 교체(rotate) → 0 부터 다시
    if (!st || st.kind !== kind || size < st.off || st.ino !== ino) {
      st = { kind, off: 0, size: 0, ino, ents: {}, ...(kind === 'codex' ? { cs: newCodexState(file) } : {}) };
    }
    dirty = true;
    try {
      st.off = await readLines(file, st.off, kind === 'claude' ? (b) => claudeLine(b, st) : (b) => codexLine(b, st.cs, st.ents));
    } catch { return st0 || null; }
    st.size = size;
    return st;
  }

  async function doScan() {
    await load();
    const seen = new Set(), next = {};
    dirty = false;
    for (const [kind, rs] of [['claude', rootsIn.claude], ['codex', rootsIn.codex]]) {
      for (const root of await normalizeRoots(rs)) {
        for (const f of await listJsonl(root)) {
          const key = kind + '\0' + f;
          if (seen.has(key)) continue;
          seen.add(key);
          const st = await scanFile(f, kind, files[f] && files[f].kind === kind ? files[f] : null);
          if (st) next[f] = st;
        }
      }
    }
    if (Object.keys(next).length !== Object.keys(files).length) dirty = true; // 삭제된 파일
    files = next; // 삭제된 파일은 여기서 빠진다
    if (dirty) await save();

    // 전역 dedup: claude keep-max(total), codex keep-earliest
    const cl = new Map(), cx = new Map();
    for (const st of Object.values(files)) {
      if (st.kind === 'claude') {
        for (const [id, e] of Object.entries(st.ents)) { const p = cl.get(id); if (!p || sum(e) > sum(p)) cl.set(id, e); }
      } else {
        for (const [id, e] of Object.entries(st.ents)) { const p = cx.get(id); if (!p || e[0] < p[0]) cx.set(id, e); }
      }
    }
    let claude = 0, codex = 0, growth = 0;
    for (const e of cl.values()) { claude += sum(e); growth += weighted(e); }
    for (const e of cx.values()) { codex += e[1] + e[2] + e[3] + e[4]; growth += weighted(e.slice(1, 5)); }
    return { totalTokens: claude + codex, growthTokens: Math.round(growth), byProvider: { claude, codex }, files: Object.keys(files).length };
  }

  return { scan: () => (chain = chain.then(doScan, doScan)) };
}

export { defaultRoots, createUsageScanner };
