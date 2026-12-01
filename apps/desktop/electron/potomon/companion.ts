// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 성장(컴패니언) 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// CompanionStore 핵심 게임플레이 포팅 (Swift: CompanionStore.swift / CompanionModel.swift).
// 상태 JSON 필드명은 PoTomon 의 companion-state.json(Codable)과 동일 — 그대로 import/export 가능.
//   - 날짜(caughtAt/releasedAt)는 Swift 기본 Date 인코딩(2001-01-01 기준 초, number)을 그대로 쓴다.
//   - Int 키 딕셔너리(dex[].names)는 Swift 가 [k, v, k, v ...] 배열로 저장 → 메모리에선 객체, 저장 시 배열로 복원.
//   - profile.seed 는 UInt64 라 JS number 로 못 읽는다 → 로드 시 문자열로 보존, 저장 시 다시 bare number.
// 규칙: 모든 비동기(네트워크) 경로는 직렬 큐 + 세대(_gen) 가드. 동기 변경은 즉시 반영.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomUUID, randomBytes } from 'node:crypto';
import * as P from './profile';
import * as megaMod from './mega';
import { resolveName } from './pokeapi';
import { isUsefulMove } from './battle';

const SWIFT_EPOCH = 978307200; // 2001-01-01 (Unix 초)
const EGG_HATCH_THRESHOLD = 5_000_000;
const REPEAT_GROWTH_MULTIPLIER = 2;
const SHINY_DENOM = 64;
const SHINY_CHARM_DENOM = 48; // 이로치 부적 보유 시
const FRESH_EGG_PRICE = 250_000_000; // Patchbay: 원작(1B)의 1/4 — 희귀·레어도 같은 비율로 내려간다
const EGG_TIERS = [null, 'uncommon', 'rare']; // 전설 전용 알은 팔지 않는다(capture_rate 로 표현 불가)
const DIFFICULTY = { min: 0.1, max: 2.0 };
const RARE_CANDY_XP = 50_000_000;
const ITEMS = { // 재화 = 사용한 토큰. passive = 1회 구매·영구
  rareCandy: { price: 500_000_000 },
  mint: { price: 100_000_000 },
  shinyCharm: { price: 3_000_000_000, passive: true },
  technicalMachine: { price: 200_000_000 }, // 기술 1개를 칸에 넣는다(민트의 2배)
  moveReset: { price: 50_000_000 },         // 직접 넣은 기술을 레벨업 기본 기술로 되돌린다
};
const MAX_PARTNERS = 2; // 파티 = 메인 + 동료 최대 2
// 체육관 8개 — 순서대로만 배지가 오른다. 새 배지마다 reward 아이템을 한 번 준다. 팀 종은 1~5세대, 마지막이 에이스.
// Patchbay: 원작 표(8~62)보다 레벨을 크게 올렸다(15~85) — 토큰으로 키운 포켓몬이 금방 다 깨지 않게.
const GYMS = [
  { id: 1, type: 'bug', level: 15, team: [48, 267], megaAce: null, reward: { moveReset: 1 } },
  { id: 2, type: 'rock', level: 25, team: [74, 299], megaAce: null, reward: { mint: 1 } },
  { id: 3, type: 'water', level: 35, team: [118, 183, 279], megaAce: null, reward: { technicalMachine: 1 } },
  { id: 4, type: 'electric', level: 45, team: [82, 125, 310], megaAce: null, reward: { rareCandy: 1 } },
  { id: 5, type: 'ghost', level: 55, team: [93, 429, 354], megaAce: 10056, reward: { technicalMachine: 2 } },
  { id: 6, type: 'steel', level: 65, team: [227, 208, 376], megaAce: null, reward: { rareCandy: 2 } },
  { id: 7, type: 'ice', level: 75, team: [365, 461, 473], megaAce: null, reward: { technicalMachine: 2, rareCandy: 2 } },
  { id: 8, type: 'dragon', level: 85, team: [334, 373, 445], megaAce: 10058, reward: { rareCandy: 3 } },
];
// 배지 8개 뒤: 챔피언 리그(전설 3마리, 에이스 메가 레쿠쟈). 이길 때마다 레벨 +step(최대 100), 보상은 하루 첫 승만.
const CHAMPION = { id: 9, team: [249, 250, 384], level: 90, step: 2, megaAce: 10079, reward: { rareCandy: 1 } };
// 야생 승리 재화 — 알값(2.5억)의 2%, 하루 WILD_DAILY 번까지(버튼만 누르면 끝나서 무한 반복을 막는다)
const WILD_REWARD = 5_000_000;
const WILD_DAILY = 10;
const nextGym = (badges) => GYMS[Math.min(Math.max(0, badges), GYMS.length - 1)];
const SPECIES_MAX = 649;

const clampDifficulty = (v) => (Number.isFinite(v) ? Math.min(Math.max(v, DIFFICULTY.min), DIFFICULTY.max) : 1);
const scaled = (base, diff) => Math.round(base * clampDifficulty(diff));
const clampToken = (v) => Math.min(Math.max(0, Number.isFinite(v) ? Math.trunc(v) : 0), P.MAX_TOKEN);
// 등급 알 가격 = 1B × (졸업 총량 비율) → 1B / 2.5B / 4B
const eggBasePrice = (tier) => (tier ? Math.round(FRESH_EGG_PRICE * (P.graduationTotal(tier) / P.graduationTotal('common'))) : FRESH_EGG_PRICE);

// ---- 부화 후보 가중 (순수) ----
// 가중치 = capture_rate, 이미 수집한 base 는 ½(최소 1). tier 가 있으면 capture_rate 상한으로 후보를 먼저 거른다.
function hatchCandidates(index, { tier = null, isCollected = () => false } = {}) {
  const pool = tier ? index.filter((e) => P.rarityIncludes(tier, e.captureRate)) : index;
  return pool.map((e) => ({ id: e.id, weight: isCollected(e.id) ? Math.max(1, Math.floor(e.captureRate / 2)) : Math.max(1, e.captureRate) }));
}
// r ∈ [0, total) 누적 가중 선택
function pickWeighted(cands, r) {
  for (const c of cands) { r -= c.weight; if (r < 0) return c.id; }
  return cands.length ? cands[cands.length - 1].id : null;
}

// 시드 가능한 PRNG (mulberry32) — createCompanion({ random: createRandom(7) })
function createRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- 상태 (CompanionState) ----
function newState() {
  return {
    installBaselineSet: false, usedSinceInstall: 0, spentTokens: 0, eggUsage: 0, eggTier: null, pendingHatchID: null,
    pendingForm: null, eggPrayers: null, claimedTodayTokensByProvider: null, lastDate: '', active: null,
    representativeSpeciesID: null, representativeForm: null, dex: [], collectedFinals: [], language: 'en',
    inventory: {}, candyGrantTier: {}, candyWindowEpoch: {}, candyFeatureSeeded: false, notifiedDexCompletions: [],
    dexCompletionsSeeded: false, battleWins: 0, battleLosses: 0, gymBadges: 0,
    earnedTokens: 0, wildDay: '', wildRewards: 0, championWins: 0, championDay: '', pvpRecord: true,
    partyIDs: [], hiddenInBattle: [], hiddenInWidget: [], eggSuspended: false,
  };
}

// 관대 디코드 — 손상 필드는 기본값으로 흡수(부분 복원 > 전면 리셋)
const isInt = (v) => Number.isInteger(v);
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const str = (v, d = '') => (typeof v === 'string' ? v : d);
const bool = (v) => v === true;
const rarityOr = (v) => (v in P.RARITY_RANK ? v : null);
const natureOr = (v) => (P.NATURES.includes(v) ? v : null);
const swiftDate = (v) => (typeof v === 'number' ? v : typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? Date.parse(v) / 1000 - SWIFT_EPOCH : undefined);
const dedupe = (ids) => [...new Set(ids)];
const isPlainObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function decodeProfile(p) {
  if (!isPlainObj(p) || !isPlainObj(p.ivs) || !/^\d+$/.test(String(p.seed ?? ''))) return null;
  const iv = (k) => (Number.isFinite(p.ivs[k]) ? p.ivs[k] : null);
  const keys = ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed'];
  if (keys.some((k) => iv(k) === null) || !Number.isFinite(p.level) || !Number.isFinite(p.growthTokens)) return null;
  const out = {
    instanceID: str(p.instanceID) || randomUUID(), seed: String(p.seed), gender: ['male', 'female', 'genderless'].includes(p.gender) ? p.gender : null,
    ivs: Object.fromEntries(keys.map((k) => [k, iv(k)])), abilitySlot: isInt(p.abilitySlot) ? p.abilitySlot : null,
    abilityName: str(p.abilityName) || null, abilityIsHidden: bool(p.abilityIsHidden), level: p.level, growthTokens: p.growthTokens,
    moves: (Array.isArray(p.moves) ? p.moves : []).filter((m) => m && typeof m.name === 'string').map((m) => ({ name: m.name, learnedAtLevel: num(m.learnedAtLevel) })),
  };
  if (p.movesCustomized === true) out.movesCustomized = true;
  if (isPlainObj(p.statOverride)) {
    const ov = {};
    for (const k of keys) {
      const v = Math.floor(Number(p.statOverride[k]));
      if (Number.isFinite(v)) ov[k] = Math.min(99_999, Math.max(1, v));
    }
    if (Object.keys(ov).length) out.statOverride = ov;
  }
  return P.sanitize(out);
}

function decodeMon(m) {
  if (!isPlainObj(m) || !isInt(m.baseID) || !Array.isArray(m.pathIDs) || !m.pathIDs.length || !m.pathIDs.every(isInt)) return null;
  const rarity = rarityOr(m.rarity);
  if (!rarity || !isInt(m.usedAtStage) || !isInt(m.totalForms)) return null;
  const planned = Array.isArray(m.plannedPathIDs) && m.plannedPathIDs.length && m.plannedPathIDs.every(isInt) ? m.plannedPathIDs : m.pathIDs;
  const out = {
    baseID: m.baseID, pathIDs: m.pathIDs, plannedPathIDs: planned,
    stageIndex: Math.min(Math.max(0, num(m.stageIndex)), m.pathIDs.length - 1), usedAtStage: m.usedAtStage, rarity, totalForms: m.totalForms,
    isShiny: bool(m.isShiny), nature: natureOr(m.nature), profile: decodeProfile(m.profile), hasGrowthBoost: bool(m.hasGrowthBoost),
    graduated: bool(m.graduated),
  };
  if (isPlainObj(m.prayers) && Number.isFinite(m.prayers.count)) out.prayers = { count: m.prayers.count };
  if (typeof m.form === 'string') out.form = m.form; // 폼 선택/렌더는 미지원 — 값만 보존
  // 메타몽 위장은 미지원 — 위장 해제(위장 종 그대로 일반 개체로 취급)
  return out;
}

function decodeNames(n) {
  const out = {};
  if (Array.isArray(n)) { for (let i = 0; i + 1 < n.length; i += 2) if (isInt(n[i]) && isPlainObj(n[i + 1])) out[n[i]] = n[i + 1]; }
  else if (isPlainObj(n)) for (const [k, v] of Object.entries(n)) if (isPlainObj(v)) out[Number(k)] = v;
  return Object.keys(out).length ? out : undefined;
}

function decodeDexEntry(e) {
  if (!isPlainObj(e) || !isInt(e.baseID) || !isInt(e.finalID) || !Array.isArray(e.chainOrder) || !e.chainOrder.every(isInt)) return null;
  const rarity = rarityOr(e.rarity);
  if (!rarity) return null;
  const out = {
    id: str(e.id) || randomUUID(), baseID: e.baseID, finalID: e.finalID, chainOrder: dedupe(e.chainOrder), rarity,
    isShiny: bool(e.isShiny), nature: natureOr(e.nature), profile: decodeProfile(e.profile),
  };
  const caught = swiftDate(e.caughtAt), released = swiftDate(e.releasedAt);
  if (caught !== undefined) out.caughtAt = caught;
  if (released !== undefined) out.releasedAt = released;
  const names = decodeNames(e.names);
  if (names) { out.names = names; if (isInt(e.namesVersion)) out.namesVersion = e.namesVersion; }
  if (isPlainObj(e.prayers) && Number.isFinite(e.prayers.count)) out.prayers = { count: e.prayers.count };
  if (typeof e.form === 'string') out.form = e.form;
  const stored = decodeMon(e.storedMon); // 보관 개체 — 다시 메인으로 꺼내면 이어 키운다
  if (stored) out.storedMon = stored;
  return out;
}

function decodeState(raw) {
  if (!isPlainObj(raw)) throw new Error('companion state is not a JSON object');
  const d = newState();
  const intMap = (v) => (isPlainObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => Number.isFinite(x))) : {});
  const strArr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  Object.assign(d, {
    installBaselineSet: bool(raw.installBaselineSet), usedSinceInstall: num(raw.usedSinceInstall), spentTokens: num(raw.spentTokens), eggUsage: num(raw.eggUsage),
    eggTier: rarityOr(raw.eggTier), pendingHatchID: isInt(raw.pendingHatchID) ? raw.pendingHatchID : null,
    pendingForm: typeof raw.pendingForm === 'string' ? raw.pendingForm : null,
    eggPrayers: isPlainObj(raw.eggPrayers) && Number.isFinite(raw.eggPrayers.count) ? { count: raw.eggPrayers.count } : null,
    claimedTodayTokensByProvider: isPlainObj(raw.claimedTodayTokensByProvider) ? intMap(raw.claimedTodayTokensByProvider) : null,
    lastDate: str(raw.lastDate), active: decodeMon(raw.active),
    representativeSpeciesID: isInt(raw.representativeSpeciesID) ? raw.representativeSpeciesID : null,
    representativeForm: typeof raw.representativeForm === 'string' ? raw.representativeForm : null,
    dex: (Array.isArray(raw.dex) ? raw.dex : []).map(decodeDexEntry).filter(Boolean),
    collectedFinals: dedupe(strArr(raw.collectedFinals)), language: str(raw.language, 'en'), inventory: intMap(raw.inventory),
    candyGrantTier: intMap(raw.candyGrantTier),
    candyWindowEpoch: isPlainObj(raw.candyWindowEpoch) ? Object.fromEntries(Object.entries(raw.candyWindowEpoch).filter(([, x]) => typeof x === 'string')) : {},
    candyFeatureSeeded: bool(raw.candyFeatureSeeded), notifiedDexCompletions: strArr(raw.notifiedDexCompletions),
    dexCompletionsSeeded: bool(raw.dexCompletionsSeeded), battleWins: num(raw.battleWins), battleLosses: num(raw.battleLosses),
    gymBadges: Math.min(8, Math.max(0, num(raw.gymBadges))),
    earnedTokens: num(raw.earnedTokens), wildDay: str(raw.wildDay), wildRewards: Math.max(0, num(raw.wildRewards)),
    championWins: Math.max(0, Math.floor(num(raw.championWins))), championDay: str(raw.championDay),
    // 전적이 원격 대전만 세게 바뀌기 전 저장본: 야생·체육관이 섞인 승·패는 나눌 수 없어 한 번 0 으로 시작한다
    ...(raw.pvpRecord === true ? {} : { battleWins: 0, battleLosses: 0 }), pvpRecord: true,
    partyIDs: strArr(raw.partyIDs).slice(0, MAX_PARTNERS), hiddenInBattle: strArr(raw.hiddenInBattle), hiddenInWidget: strArr(raw.hiddenInWidget), eggSuspended: bool(raw.eggSuspended),
  });
  return sanitizeState(d);
}

// SaveTransfer.sanitized 의 코어 — 극단값/모순 조합 정리
function sanitizeState(s) {
  for (const k of ['usedSinceInstall', 'spentTokens', 'eggUsage', 'earnedTokens']) s[k] = clampToken(s[k]);
  if (s.claimedTodayTokensByProvider) for (const k of Object.keys(s.claimedTodayTokensByProvider)) s.claimedTodayTokensByProvider[k] = clampToken(s.claimedTodayTokensByProvider[k]);
  // 알 보증은 "품고 있는 알"에만 — 활성 개체와 공존 불가(다음 알로 새면 영구 프리미엄)
  if (s.active && !s.eggSuspended) { s.eggTier = null; s.pendingHatchID = null; s.pendingForm = null; s.eggPrayers = null; }
  if (s.eggPrayers) s.eggPrayers.count = clampToken(s.eggPrayers.count);
  if (s.eggTier && P.CAPTURE_RATE_CEILING[s.eggTier] == null) s.eggTier = null; // 만족 불가 보증(전설)은 알이 영영 안 깨진다
  if (s.active) {
    const a = s.active;
    a.usedAtStage = clampToken(a.usedAtStage);
    a.totalForms = Math.min(Math.max(1, a.totalForms), 12);
    const cur = a.pathIDs[Math.min(Math.max(0, a.stageIndex), a.pathIDs.length - 1)];
    a.pathIDs = dedupe(a.pathIDs); a.plannedPathIDs = dedupe(a.plannedPathIDs);
    a.stageIndex = Math.min(Math.max(0, a.pathIDs.indexOf(cur)), a.pathIDs.length - 1);
    if (a.profile) P.sanitize(a.profile);
  }
  for (const e of s.dex) if (e.profile) P.sanitize(e.profile);
  return s;
}

// 저장용 직렬화 — Swift Codable 형태로 복원
function encodeState(state) {
  const clone = JSON.parse(JSON.stringify(state));
  for (const e of clone.dex) {
    if (e.names) e.names = Object.entries(e.names).flatMap(([k, v]) => [Number(k), v]);
  }
  const json = JSON.stringify(clone, (_, v) => (v === null ? undefined : v));
  return json.replace(/"seed":"(\d+)"/g, '"seed":$1'); // UInt64 → bare number
}
function parseStateText(text) {
  return decodeState(JSON.parse(text.replace(/("seed"\s*:\s*)(\d+)/g, '$1"$2"'))); // 2^53 초과 정밀도 보존
}

// ---- 진화 트리 (pokeapi.line 의 {speciesID, children}) ----
const nodeWithID = (n, id) => (n.speciesID === id ? n : n.children.map((c) => nodeWithID(c, id)).find(Boolean) || null);
const finalIDs = (n) => (n.children.length ? n.children.flatMap(finalIDs) : [n.speciesID]);

// Growth 재구성 — 완료한 단계들의 표준 임계 합
function reconstructedGrowth(rarity, totalForms, completedStages, currentStageUsage = 0) {
  const forms = Math.max(1, totalForms);
  const done = Math.min(Math.max(0, completedStages), forms);
  let sum = 0;
  for (let s = 0; s < done; s++) sum += P.phaseThreshold(rarity, forms, s);
  return Math.min(P.MAX_TOKEN, sum + Math.min(P.MAX_TOKEN, Math.max(0, currentStageUsage)));
}

class Companion extends EventEmitter {
  /**
   * @param {object} o
   * @param {object} o.provider pokeapi.createPokeAPI() 결과 (line, baseSpeciesIndex, baseSpecies, pokemonDetails, moveData)
   * @param {() => number} [o.now] ms (기본 Date.now)
   * @param {() => number} [o.random] [0,1) — createRandom(seed) 로 시드 가능
   * @param {string} [o.path] 지정하면 변경 때마다 자동 저장
   * @param {number} [o.growthDifficulty] 성장 난이도 배율 0.1~2.0 (임계에 곱함)
   * @param {number} [o.shopDifficulty] 상점 가격 배율
   * @param {boolean} [o.keepsGraduate] 졸업 개체가 알로 교체되지 않고 곁에 남는다
   * @param {{megaID:Function,isMega:Function}} [o.mega] 기본 ./mega
   */
  constructor({ provider, now = Date.now, random = Math.random, path: savePath = null, growthDifficulty = 1, shopDifficulty = 1, keepsGraduate = false, mega = null } = {}) {
    super();
    this.provider = provider;
    this._now = now;
    this._random = random;
    this.path = savePath;
    this.growthDifficulty = clampDifficulty(growthDifficulty);
    this.shopDifficulty = clampDifficulty(shopDifficulty);
    this.keepsGraduate = keepsGraduate;
    this._mega = mega;
    this.state = newState();
    this._line = null; // 활성 개체의 진화 라인(세션 캐시)
    this._details = new Map(); // speciesID → PokemonDetails
    this._gen = 0; // 활성 개체/알 교체 감지 — await 뒤 낡은 결과가 새 상태를 덮지 않게
    this._chain = Promise.resolve();
    if (savePath) this.load(savePath);
  }

  // ---- RNG (Swift: rng.next() % n) ----
  _next64() {
    const u32 = () => BigInt(Math.floor(this._random() * 4294967296));
    return (u32() << 32n) | u32();
  }
  _roll(n) { return Number(this._next64() % BigInt(n)); }
  _megaID(speciesID, seed) { const m = this._mega || megaMod; return m.megaID(speciesID, BigInt(seed)); }
  _swiftNow() { return this._now() / 1000 - SWIFT_EPOCH; }
  _serial(fn) { const p = this._chain.then(fn); this._chain = p.catch(() => {}); return p; }

  // ---- 영속 ----
  load(p = this.path) {
    let text;
    try { text = fs.readFileSync(p, 'utf8'); } catch { return false; } // 파일 없음 = 신규
    try {
      this.state = parseStateText(text);
    } catch {
      try { fs.renameSync(p, p + '.corrupt'); } catch { /* 백업 실패 무시 */ }
      this.state = newState();
      return false;
    }
    this._migrateProfiles();
    this._line = null; this._gen++;
    return true;
  }
  save(p = this.path) {
    if (!p) return;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, encodeState(this.state)); // 부분 쓰기 손상 방지: tmp → rename
    fs.renameSync(tmp, p);
  }
  // PoTomon companion-state.json(문자열 또는 파싱된 객체) 가져오기. 잔액 장부 등 진행 상태 전부 그대로 승계.
  importState(input) {
    this.state = typeof input === 'string' ? parseStateText(input) : decodeState(input) // 객체 입력은 seed 정밀도 손실 가능 — 문자열 권장;
    this._migrateProfiles();
    this._line = null; this._gen++;
    this._commit();
    return this.state;
  }
  exportState() { return encodeState(this.state); }
  _commit() { if (this.path) this.save(); this.emit('change', this.state); }

  // 구버전(프로필 없는) 저장 마이그레이션 — 결정적 시드
  _migrateProfiles() {
    const s = this.state;
    if (s.active && !s.active.profile) {
      s.active.profile = P.generate(P.seedHash(`active:${s.active.baseID}:${s.active.pathIDs.join(',')}:${s.lastDate}`));
    }
    for (const e of s.dex) {
      if (e.profile) continue;
      const grad = e.releasedAt === undefined;
      const growth = grad ? P.graduationTotal(e.rarity) : reconstructedGrowth(e.rarity, Math.max(1, e.chainOrder.length), Math.max(0, e.chainOrder.length - 1));
      e.profile = P.generate(P.seedHash(`dex:${e.id}:${e.finalID}`), { growthTokens: growth, instanceID: e.id });
      P.applyGrowth(e.profile, 0, e.rarity);
    }
    if (s.active) this._reconcileGrowth();
  }

  // ---- 파생값 ----
  get balance() { return Math.max(0, this.state.usedSinceInstall + this.state.earnedTokens - this.state.spentTokens); } // 상점 재화(쓴 토큰 + 야생 보상)
  get isEgg() { return this.state.active === null; }
  get hasActive() { return this.state.active !== null; }
  get eggHatchThreshold() { return scaled(EGG_HATCH_THRESHOLD, this.growthDifficulty); }
  get eggProgress() { return Math.min(1, Math.max(0, this.state.eggUsage / this.eggHatchThreshold)); }
  get currentSpeciesID() { const a = this.state.active; return a ? a.pathIDs[Math.min(a.stageIndex, a.pathIDs.length - 1)] : null; }
  stageThreshold(mon = this.state.active) {
    return scaled(P.phaseThreshold(mon.rarity, mon.totalForms, mon.stageIndex, mon.hasGrowthBoost ? REPEAT_GROWTH_MULTIPLIER : 1), this.growthDifficulty);
  }
  get threshold() { return this.state.active ? this.stageThreshold() : 1; }
  get progress() { const a = this.state.active; return a ? Math.min(1, Math.max(0, a.usedAtStage / this.threshold)) : 0; }
  get isFinalStage() {
    const a = this.state.active;
    if (!a || !this._line) return false;
    const n = nodeWithID(this._line.tree, this.currentSpeciesID);
    return n ? n.children.length === 0 : true;
  }
  // 졸업 후 곁에 남은 개체는 메가 폼으로 표시(메가 없는 종은 null)
  get currentMegaID() {
    const a = this.state.active;
    if (!a || !a.graduated || !a.profile) return null;
    return this._megaID(this.currentSpeciesID, a.profile.seed) ?? null;
  }
  get shinyDenominator() { return this.itemCount('shinyCharm') > 0 ? SHINY_CHARM_DENOM : SHINY_DENOM; }
  hasCollectedFinal(baseID) { return this.state.collectedFinals.some((k) => k.startsWith(`${baseID}:`)); }
  speciesName(id, lang = this.state.language) {
    const names = this._line && this._line.names[id];
    return (names && resolveName(names, lang)) || `#${id}`;
  }

  // ---- 사용량 ----
  /**
   * 새로 쓴 토큰 증분(delta)을 반영한다 — Swift update() 의 delta 경로:
   * usedSinceInstall(성장 미터 + 상점 재화 원천) += delta, 알 상태면 eggUsage 로, 아니면 활성 개체 성장으로.
   * 이후 tick() 으로 부화/진화/졸업까지 진행(네트워크 필요 시 대기). 누적 합계가 아니라 증분을 넘길 것.
   */
  async applyUsage(delta) {
    if (!(delta > 0)) return this.tick();
    const s = this.state;
    s.installBaselineSet = true;
    s.usedSinceInstall = clampToken(s.usedSinceInstall + delta);
    if (!s.active) s.eggUsage = clampToken(s.eggUsage + delta);
    else this._grow(delta);
    this._commit();
    return this.tick();
  }

  // 알 부화 / 라인 로드 / 진화 판정을 진행한다. 직렬 실행. 네트워크 실패는 삼키고 다음 tick 에 재시도.
  tick() {
    return this._serial(async () => {
      try {
        if (!this.state.active) {
          if (this.state.eggUsage >= this.eggHatchThreshold) await this._hatch();
          else await this._prefetch();
        } else {
          if (!this._line) await this._loadLine();
          if (this._line) this._evolveLoop();
        }
        await this._enrichAll();
      } catch { /* 네트워크/데이터 오류 — 상태 유지, 다음 tick 재시도 */ }
    });
  }

  // 활성 개체에 토큰 적립(진화 판정 제외) — 졸업 개체는 성장 제외
  _grow(delta) {
    const a = this.state.active;
    if (!a || a.graduated) return;
    a.usedAtStage += delta;
    this._reconcileGrowth();
    if (this._line) this._evolveLoop();
  }

  // 완료 단계 + 현재 단계 비율로 profile 레벨(성장 high-water mark)을 맞춘다
  _reconcileGrowth() {
    const a = this.state.active;
    if (!a || !a.profile) return;
    const completed = reconstructedGrowth(a.rarity, a.totalForms, a.stageIndex);
    const std = P.phaseThreshold(a.rarity, a.totalForms, a.stageIndex);
    const fraction = Math.min(1, Math.max(0, a.usedAtStage / Math.max(1, this.stageThreshold(a))));
    P.advanceGrowth(a.profile, Math.min(P.graduationTotal(a.rarity), completed + Math.floor(std * fraction)), a.rarity);
    const d = this._details.get(this.currentSpeciesID);
    if (d) P.enrich(a.profile, d);
  }

  _pickChild(node, baseID) {
    const fresh = node.children.filter((c) => finalIDs(c).some((f) => !this.state.collectedFinals.includes(`${baseID}:${f}`)));
    const pool = fresh.length ? fresh : node.children;
    return pool[this._roll(pool.length)];
  }
  _makePlan(root, baseID) {
    const plan = [root.speciesID];
    let n = root;
    while (n.children.length) { n = this._pickChild(n, baseID); plan.push(n.speciesID); }
    return plan;
  }

  // 임계 도달 시 진화/졸업 반복 (초과분 이월). 라인이 로드돼 있어야 한다.
  _evolveLoop() {
    const s = this.state;
    for (let guard = 0; s.active && guard < 50; guard++) {
      const a = s.active;
      const thr = this.stageThreshold(a);
      if (a.usedAtStage < thr) break;
      const cur = this.currentSpeciesID;
      const node = nodeWithID(this._line.tree, cur);
      if (!node) break;
      if (node.children.length === 0) {
        if (a.graduated) a.usedAtStage = thr; // 졸업 개체: 성장 정지
        else this._graduate();
        break;
      }
      const nextIndex = a.stageIndex + 1;
      let next = a.plannedPathIDs[nextIndex] != null ? node.children.find((c) => c.speciesID === a.plannedPathIDs[nextIndex]) : null;
      if (!next) { // 계획이 깨졌으면 복구
        next = this._pickChild(node, a.baseID);
        const route = [node.speciesID, ...this._makePlan(next, a.baseID)];
        const prefix = a.pathIDs.slice(0, a.stageIndex + 1);
        const plan = route[0] === prefix[prefix.length - 1] ? [...prefix, ...route.slice(1)] : prefix;
        a.plannedPathIDs = plan; a.totalForms = plan.length;
      }
      a.pathIDs = [...a.pathIDs.slice(0, a.stageIndex + 1), next.speciesID];
      a.stageIndex += 1;
      a.usedAtStage -= thr;
      const d = this._details.get(next.speciesID);
      if (d && a.profile) P.enrich(a.profile, d);
      this.emit('evolved', { from: cur, to: next.speciesID, fromName: this.speciesName(cur), toName: this.speciesName(next.speciesID), stageIndex: a.stageIndex });
      this._commit();
    }
    this._reconcileGrowth();
    this._commit();
  }

  _dexEntryFrom(a, chain, extra = {}) {
    const names = this._line ? Object.fromEntries(chain.filter((id) => this._line.names[id]).map((id) => [id, this._line.names[id]])) : undefined;
    const e = {
      id: (a.profile && a.profile.instanceID) || randomUUID(), baseID: a.baseID, finalID: chain[chain.length - 1], chainOrder: chain,
      rarity: a.rarity, caughtAt: this._swiftNow(), isShiny: a.isShiny, nature: a.nature, profile: a.profile ? JSON.parse(JSON.stringify(a.profile)) : null, ...extra,
    };
    if (names && Object.keys(names).length) { e.names = names; if (chain.every((id) => names[id] && Object.keys(names[id]).length)) e.namesVersion = 1; }
    if (a.prayers) e.prayers = a.prayers;
    if (a.form) e.form = a.form;
    return e;
  }

  _graduate() {
    const s = this.state;
    const a = s.active;
    if (a.profile) {
      P.advanceGrowth(a.profile, P.graduationTotal(a.rarity), a.rarity);
      const d = this._details.get(this.currentSpeciesID);
      if (d) P.enrich(a.profile, d);
    }
    const finalID = this.currentSpeciesID;
    const key = `${a.baseID}:${finalID}`;
    if (!s.collectedFinals.includes(key)) s.collectedFinals.push(key);
    const entry = this._dexEntryFrom(a, a.pathIDs);
    s.dex.push(entry);
    const megaID = a.profile ? (this._megaID(finalID, a.profile.seed) ?? null) : null;
    if (this.keepsGraduate) { // 곁에 남는다 — 새 알은 상점 구매로만
      a.graduated = true;
      a.usedAtStage = this.stageThreshold(a);
    } else {
      s.active = null; this._gen++; this._line = null;
      if (s.eggSuspended) s.eggSuspended = false; // 멈춰 둔 알이 있으면 그 알을 이어 품는다
      else { s.eggUsage = 0; s.eggPrayers = null; } // 새 알은 처음부터 인큐베이션 (eggTier 는 이미 nil)
    }
    this.emit('graduated', { speciesID: finalID, baseID: a.baseID, megaID, name: this.speciesName(finalID, 'en'), entry, keptActive: this.keepsGraduate });
  }

  // ---- 부화 ----
  async _chooseBase() {
    const tier = this.state.eggTier;
    let index = null;
    try { index = await this.provider.baseSpeciesIndex(); } catch { /* REST 폴백 */ }
    if (index && index.length) {
      const cands = hatchCandidates(index, { tier, isCollected: (id) => this.hasCollectedFinal(id) });
      if (!cands.length) return null; // 보증을 못 지키면 전체 풀로 폴백하지 않고 알 유지
      const total = cands.reduce((n, c) => n + c.weight, 0);
      return pickWeighted(cands, this._roll(total));
    }
    for (let i = 0; i < 16; i++) { // REST 폴백 rejection sampling(가중치 생략)
      const id = this._roll(SPECIES_MAX) + 1;
      let bs;
      try { bs = await this.provider.baseSpecies(id); } catch { return null; }
      if (!bs) continue;
      if (tier && !P.rarityIncludes(tier, bs.captureRate)) continue; // 보증은 가중 경로와 같은 기준
      return id;
    }
    return null;
  }

  async _prefetch() { // 알 상태: 종 pre-roll(영속) + 라인 예열
    const gen = this._gen;
    if (this.state.pendingHatchID == null) {
      const id = await this._chooseBase();
      if (gen !== this._gen || this.state.active || id == null) return;
      this.state.pendingHatchID = id;
      this._commit();
    }
    try { await this.provider.line(this.state.pendingHatchID); } catch { /* 다음 tick */ }
  }

  async _hatch() {
    const s = this.state;
    const gen = this._gen;
    const base = s.pendingHatchID ?? (await this._chooseBase());
    if (gen !== this._gen || s.active || base == null) return;
    let line;
    try { line = await this.provider.line(base); } catch { return; }
    if (gen !== this._gen || s.active) return; // 라인 fetch 중 교체됨(세이브 불러오기/알 구매)
    if (s.eggTier && P.RARITY_RANK[line.rarity] < P.RARITY_RANK[s.eggTier]) { // 산 보증을 지키는 마지막 관문
      s.pendingHatchID = null; s.pendingForm = null; this._commit(); return;
    }
    s.pendingHatchID = null; s.pendingForm = null;
    this._line = line;
    const overflow = Math.max(0, s.eggUsage - this.eggHatchThreshold); // 초과분은 부화체 성장에 이월
    s.eggUsage = 0; s.eggTier = null;
    const prayers = s.eggPrayers; s.eggPrayers = null;
    // 롤 순서는 Swift hatchCore 와 동일: shiny → 성격 → 진화 계획 → 프로필 시드
    const isShiny = this._next64() % BigInt(this.shinyDenominator) === 0n;
    const nature = P.NATURES[this._roll(P.NATURES.length)];
    const plan = this._makePlan(line.tree, line.baseID);
    const profile = P.generate(this._next64());
    const d = this._details.get(line.baseID);
    if (d) P.enrich(profile, d);
    this._gen++;
    s.active = {
      baseID: line.baseID, pathIDs: [line.baseID], plannedPathIDs: plan, stageIndex: 0, usedAtStage: 0, rarity: line.rarity,
      totalForms: plan.length, isShiny, nature, profile, hasGrowthBoost: this.hasCollectedFinal(line.baseID), graduated: false,
    };
    if (prayers && prayers.count > 0) s.active.prayers = prayers;
    this._commit();
    this.emit('hatched', { speciesID: line.baseID, rarity: line.rarity, shiny: isShiny, nature, totalForms: plan.length, name: this.speciesName(line.baseID, 'en'), prayers: prayers ? prayers.count : 0 });
    if (overflow > 0) this._grow(overflow);
  }

  async _loadLine() {
    const a = this.state.active;
    const gen = this._gen;
    const line = await this.provider.line(a.baseID);
    const latest = this.state.active;
    if (gen !== this._gen || !latest || latest.baseID !== a.baseID || this._line) return;
    this.state.active = this._normalizeEvolution(latest, line.tree); // 에셋 트리에 경로/계획 정렬
    this._line = line;
    this._commit();
    this._evolveLoop(); // 라인 미로딩 동안 쌓인 사용량 재평가
  }

  _longestValidPath(ids, root) {
    const path = [root.speciesID];
    let node = root;
    if (ids[0] !== root.speciesID) return { path, node };
    for (const id of ids.slice(1)) {
      const child = node.children.find((c) => c.speciesID === id);
      if (!child) break;
      path.push(id); node = child;
    }
    return { path, node };
  }
  _normalizeEvolution(saved, root) {
    const realized = this._longestValidPath(saved.pathIDs, root);
    const cand = this._longestValidPath(saved.plannedPathIDs, root);
    const same = cand.path.length === saved.plannedPathIDs.length && cand.path.every((v, i) => v === saved.plannedPathIDs[i]);
    const reuse = same && realized.path.every((v, i) => cand.path[i] === v) && cand.node.children.length === 0;
    const plan = reuse ? cand.path : [...realized.path, ...this._makePlan(realized.node, saved.baseID).slice(1)];
    return { ...saved, pathIDs: realized.path, plannedPathIDs: plan, stageIndex: realized.path.length - 1, totalForms: plan.length };
  }

  // 레벨업 기본 4기술 중 배틀에서 쓸모없는 것(효과 없음·손해)을 P.UNUSABLE 에 넣고 다시 뽑는다 — 그다음 기술이 들어온다. 새로 뺀 게 있으면 true
  async _pruneMoves(details, level) {
    let added = false;
    for (let i = 0; i < 16; i++) {
      const names = P.levelUpMoves(details, level).slice(-4).map((m) => m.name);
      const data = await Promise.all(names.map((n) => this.provider.moveData(n).catch(() => null)));
      const bad = names.filter((n, k) => data[k] && !isUsefulMove(data[k]));
      if (!bad.length) break;
      for (const n of bad) P.UNUSABLE.add(n);
      added = true;
    }
    return added;
  }

  // 종 데이터(성별/특성/기술) 보강 — 실패는 무시. 기본 기술(기술머신으로 바꾸지 않은 것)은 쓸모없는 기술을 뺀 목록으로
  async _enrichAll() {
    const s = this.state;
    const ids = new Set();
    if (s.active) ids.add(this.currentSpeciesID);
    for (const e of s.dex) if (e.profile && (!e.profile.abilityName || e.profile.movesCustomized !== true)) ids.add(e.finalID);
    let changed = false;
    for (const id of ids) {
      let d = this._details.get(id);
      if (!d) { try { d = await this.provider.pokemonDetails(id); } catch { continue; } this._details.set(id, d); }
      const targets = [];
      if (s.active && this.currentSpeciesID === id && s.active.profile) targets.push(s.active.profile);
      for (const e of s.dex) if (e.finalID === id && e.profile) targets.push(e.profile);
      for (const p of targets) {
        const before = JSON.stringify(p);
        if (p.movesCustomized !== true) await this._pruneMoves(d, p.level).catch(() => false);
        P.enrich(p, d);
        if (JSON.stringify(p) !== before) changed = true;
      }
    }
    if (changed) this._commit();
  }

  // ---- 상점 / 인벤토리 ----
  itemCount(kind) { return this.state.inventory[kind] || 0; }
  price(kind) { return ITEMS[kind] ? scaled(ITEMS[kind].price, this.shopDifficulty) : null; }
  eggPrice(tier = null) { return scaled(eggBasePrice(tier), this.shopDifficulty); }
  maxBuyCount(kind) {
    const price = this.price(kind);
    if (price == null || price <= 0) return 0;
    if (ITEMS[kind].passive && this.itemCount(kind) > 0) return 0;
    if (this.balance < price) return 0;
    return ITEMS[kind].passive ? 1 : Math.floor(this.balance / price);
  }
  canBuy(kind) { return this.maxBuyCount(kind) > 0; }
  // 잔액 부족/범위 밖이면 부분 구매 없이 false. 지출 원장만 증가(성장 미터 무영향).
  // 상점 밖에서 받은 아이템(사탕 이벤트 등) — 재화는 쓰지 않는다
  grantItem(kind, count = 1) {
    if (!Object.hasOwn(ITEMS, kind) || !Number.isInteger(count) || count < 1) return false;
    this.state.inventory[kind] = this.itemCount(kind) + count;
    this._commit();
    return true;
  }
  buy(kind, count = 1) {
    if (!(count >= 1) || count > this.maxBuyCount(kind)) return false;
    this.state.spentTokens += this.price(kind) * count;
    this.state.inventory[kind] = this.itemCount(kind) + count;
    this._commit();
    return true;
  }

  // 알 구매: 폐기할 활성 개체가 있고 판매 티어이며 잔액이 충분할 때. 종은 여기서 롤하지 않는다(보증만 기록).
  // 멈춘 알이 있으면 새 알이 그 진행을 덮어쓰므로 먼저 알로 돌아가 부화시켜야 한다
  canBuyEgg(tier = null) { return EGG_TIERS.includes(tier) && this.hasActive && !this.state.eggSuspended && this.balance >= this.eggPrice(tier); }
  buyEgg(tier = null) {
    if (!this.canBuyEgg(tier)) return false;
    const s = this.state;
    s.spentTokens += this.eggPrice(tier);
    const a = s.active;
    if (!a.graduated) s.dex.push(this._storedEntry(a)); // 성장 상태째 보관 — 언제든 메인으로 꺼낼 수 있다(졸업 개체는 이미 dex 에 있음)
    s.active = null; this._gen++; this._line = null;
    s.eggUsage = 0; s.eggPrayers = null; s.eggTier = tier; s.pendingHatchID = null; s.pendingForm = null;
    this._commit();
    this.emit('egg-bought', { tier });
    return true;
  }

  // 알 위에서 기도 — 카운트만 올리는 플라시보
  pray() {
    if (this.state.active) return;
    this.state.eggPrayers = { count: ((this.state.eggPrayers && this.state.eggPrayers.count) || 0) + 1 };
    this._commit();
  }

  // 이상한 사탕: 필요한 만큼만 소모, XP 는 usedAtStage 에만(사용 통계 무영향). 라인 미로딩이면 사용 불가.
  _candyStageCosts() {
    const a = this.state.active;
    if (!a || a.graduated || !this._line) return [];
    const mon = { ...a };
    const out = [];
    for (let st = a.stageIndex; st < a.totalForms; st++) { mon.stageIndex = st; out.push(this.stageThreshold(mon)); }
    return out;
  }
  get maxRareCandyUseCount() {
    const remaining = Math.max(0, this._candyStageCosts().reduce((n, c) => n + c, 0) - (this.state.active ? this.state.active.usedAtStage : 0));
    return Math.min(this.itemCount('rareCandy'), Math.ceil(remaining / RARE_CANDY_XP));
  }
  useRareCandy(count = 1) {
    const n = Math.min(Math.max(0, count), this.maxRareCandyUseCount);
    if (n <= 0) return 'unavailable';
    const before = this.state.active.stageIndex;
    this.state.inventory.rareCandy = this.itemCount('rareCandy') - n;
    this._grow(n * RARE_CANDY_XP);
    this._commit();
    if (this.state.active === null || this.state.active.graduated) return 'graduated';
    return this.state.active.stageIndex > before ? 'evolved' : 'progressed';
  }
  // 민트: 성격을 현재와 다른 무작위로(순수 코스메틱)
  useMint() {
    const a = this.state.active;
    if (!a || this.itemCount('mint') <= 0) return null;
    const pool = P.NATURES.filter((n) => n !== a.nature);
    a.nature = pool[this._roll(pool.length)];
    this.state.inventory.mint = this.itemCount('mint') - 1;
    this._commit();
    return a.nature;
  }

  // ---- 도감 ----
  // 졸업/놓아준 기록 + (졸업 전) 진행 중인 현재 개체의 합성 항목(도달한 단계까지)
  get dexEntries() {
    const a = this.state.active;
    if (!a || a.graduated) return [...this.state.dex];
    const chain = a.pathIDs.slice(0, Math.max(1, a.stageIndex + 1));
    const e = this._dexEntryFrom(a, chain, { id: `active-${a.baseID}-${this.currentSpeciesID}` });
    delete e.caughtAt;
    return [...this.state.dex, e];
  }
  dexEntryMegaID(entry) {
    if (entry.releasedAt !== undefined || entry.storedMon || !entry.profile) return null;
    return this._megaID(entry.finalID, entry.profile.seed) ?? null;
  }
  // 보유 종 id 집합(도감 번호 정렬) — 도달한 단계 전부
  get ownedSpeciesIDs() { return [...new Set(this.dexEntries.flatMap((e) => e.chainOrder))].sort((x, y) => x - y); }
  dexCount(rarity) { return this.dexEntries.filter((e) => e.rarity === rarity).length; }

  // ---- 보관 · 메인 교체 ----
  // 알 구매·메인 교체 때 키우던 개체를 성장 상태째 도감에 보관한다(놓아줌 아님 — 도달한 형태까지만 기록)
  _storedEntry(a) {
    const chain = a.pathIDs.slice(0, Math.max(1, a.stageIndex + 1));
    return this._dexEntryFrom(a, chain, { storedMon: JSON.parse(JSON.stringify(a)) });
  }
  get hasSuspendedEgg() { return this.state.eggSuspended; }
  get storedFighters() {
    const stored = new Set(this.state.dex.filter((e) => e.storedMon).map((e) => e.profile?.instanceID));
    return this._ownedFighters.filter((f) => stored.has(f.id));
  }
  // 보관 개체를 메인으로 — 지금 메인은 보관하고, 알이었다면 알을 멈춘다(알로 돌아가면 이어 품는다)
  makeMain(instanceID) {
    const s = this.state;
    const i = s.dex.findIndex((e) => e.storedMon && e.profile?.instanceID === instanceID);
    if (i < 0) return false;
    const [entry] = s.dex.splice(i, 1);
    const mon = entry.storedMon;
    if (entry.profile) mon.profile = entry.profile; // 보관 중 가르친 기술머신 반영
    if (s.active) { if (!s.active.graduated) s.dex.push(this._storedEntry(s.active)); } // 졸업 메인은 이미 도감에 있다
    else s.eggSuspended = true;
    s.active = mon;
    s.partyIDs = s.partyIDs.filter((id) => id !== instanceID);
    this._resetActive();
    return true;
  }
  // 멈춰 둔 알로 돌아간다 — 메인은 보관
  returnToEgg() {
    const s = this.state;
    if (!s.eggSuspended || !s.active) return false;
    if (!s.active.graduated) s.dex.push(this._storedEntry(s.active));
    s.active = null;
    s.eggSuspended = false;
    this._resetActive();
    return true;
  }
  _resetActive() {
    this._gen++; this._line = null;
    this._commit();
    this.tick(); // 진화 라인(메인) 또는 부화 예열(알)
  }

  // ---- 파티 · 배틀 ----
  // 보유 개체: 키우는 중(졸업 전) + 도감의 졸업·보관 개체(놓아준 기록 제외). 최신 순.
  get _ownedFighters() {
    const out = [];
    const a = this.state.active;
    if (a && !a.graduated && a.profile) out.push({ id: a.profile.instanceID, speciesID: this.currentSpeciesID, megaID: null, shiny: a.isShiny, nature: a.nature, profile: a.profile, isActive: true });
    for (const e of [...this.state.dex].reverse()) {
      if (e.releasedAt !== undefined || !e.profile) continue;
      out.push({ id: e.profile.instanceID, speciesID: e.finalID, megaID: this.dexEntryMegaID(e), shiny: e.isShiny, nature: e.nature, profile: e.profile, isActive: false, names: e.names?.[e.finalID] });
    }
    return out;
  }
  get _mainID() { return this.state.active?.profile?.instanceID ?? null; }
  // [메인, 동료…]. 메인이 알이면 fighter null. 놓아준·사라진 동료는 자연히 빠진다.
  get party() {
    const owned = this._ownedFighters;
    const main = { key: 'main', fighter: owned.find((f) => f.id === this._mainID) ?? null };
    return [main, ...this.state.partyIDs.filter((id) => id !== this._mainID)
      .map((id) => owned.find((f) => f.id === id)).filter(Boolean).map((f) => ({ key: f.id, fighter: f }))];
  }
  get partnerCandidates() {
    return this._ownedFighters.filter((f) => f.id !== this._mainID && !this.state.partyIDs.includes(f.id));
  }
  addToParty(id) {
    this.state.partyIDs = this.party.slice(1).map((p) => p.key); // 사라진 동료가 자리를 차지하지 않게 정리
    if (this.state.partyIDs.length >= MAX_PARTNERS || !this.partnerCandidates.some((f) => f.id === id)) return false;
    this.state.partyIDs.push(id);
    this._commit();
    return true;
  }
  removeFromParty(id) {
    this.state.partyIDs = this.state.partyIDs.filter((x) => x !== id);
    this.state.hiddenInBattle = this.state.hiddenInBattle.filter((x) => x !== id);
    this.state.hiddenInWidget = this.state.hiddenInWidget.filter((x) => x !== id);
    this._commit();
  }
  // 출전 고르기(배틀 직전): 메인은 늘 선봉, 같이 나갈 동료(보유 개체)를 순서대로 최대 MAX_PARTNERS.
  // 고른 팀이 그대로 다음 배틀의 기본값이 되고 보드 위젯에도 보인다(저장 칸은 PoTomon 과 같은 partyIDs).
  setTeam(ids) {
    const pool = new Set(this.partnerCandidates.concat(this.party.slice(1).map((p) => p.fighter)).map((f) => f.id));
    this.state.partyIDs = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => pool.has(id)).slice(0, MAX_PARTNERS);
    this.state.hiddenInBattle = [];
    this.state.hiddenInWidget = [];
    this._commit();
    return this.battleFighters.length > 0;
  }
  // 슬롯 표시: surface = 'battle'(출전) | 'widget'(보드 위젯). 기본은 전부 표시.
  isShown(key, surface) { return !this.state[surface === 'widget' ? 'hiddenInWidget' : 'hiddenInBattle'].includes(key); }
  setShown(key, surface, shown) {
    const k = surface === 'widget' ? 'hiddenInWidget' : 'hiddenInBattle';
    this.state[k] = this.state[k].filter((x) => x !== key);
    if (!shown) this.state[k].push(key);
    this._commit();
  }
  // 배틀에 나가는 개체 — 파티 중 배틀 표시를 켠 슬롯(최대 3, 앞이 선봉)
  get battleFighters() {
    return this.party.filter((p) => p.fighter && this.isShown(p.key, 'battle')).map((p) => p.fighter);
  }

  // 카드 조립 — 메가가 있으면 메가 폼의 타입·종족값, 기술은 원종 그대로
  async _card({ speciesID, megaID = null, shiny = false, profile, nature = null }) {
    const details = await this.provider.pokemonDetails(speciesID);
    const megaDetails = megaID != null ? await this.provider.pokemonDetails(megaID) : null;
    // 배틀 직전에도 확인 — 레벨업으로 새로 들어온 기본 기술이 쓸모없으면 빼고 다음 기술로(야생도 같은 규칙)
    if (profile.movesCustomized !== true && await this._pruneMoves(details, profile.level).catch(() => false) && profile.moves?.length) {
      profile.moves = P.levelUpMoves(details, profile.level).slice(-4);
      this._commit();
    }
    const moves = await Promise.all(P.cardMoveNames(details, profile).map((n) => this.provider.moveData(n)));
    return P.battleCard(details, profile, moves, { megaID, megaDetails, shiny, nature });
  }
  battleCard(fighter = this.battleFighters[0]) {
    if (!fighter) return Promise.reject(new Error('no fighter'));
    return this._card(fighter);
  }
  battleTeam() { return Promise.all(this.battleFighters.map((f) => this._card(f))); }

  // 같은 레벨의 무작위 야생 포켓몬(1~5세대). ponytail: 폼 있는 종도 기본 폼 데이터로 그대로 낸다.
  wildCard(level) {
    const profile = P.generate(this._next64());
    profile.level = level;
    return this._card({ speciesID: this._roll(SPECIES_MAX) + 1, shiny: this._roll(SHINY_DENOM) === 0, profile, nature: P.NATURES[this._roll(P.NATURES.length)] });
  }
  // 관장 팀 — 개체값 고정·무보정 성격·레벨업 기본 기술. 시드 고정이라 매번 같다.
  gymTeam(gym) {
    const iv = Math.min(31, 10 + gym.id * 3);
    return Promise.all(gym.team.map((speciesID, i) => {
      const profile = P.generate(BigInt(gym.id * 100 + i));
      profile.ivs = { hp: iv, attack: iv, defense: iv, specialAttack: iv, specialDefense: iv, speed: iv };
      const ace = i === gym.team.length - 1;
      profile.level = ace ? Math.min(100, gym.level + 2) : gym.level;
      return this._card({ speciesID, megaID: ace ? gym.megaAce : null, profile, nature: 'hardy' });
    }));
  }
  get gymBadges() { return this.state.gymBadges; }
  get nextGym() { return nextGym(this.state.gymBadges); }
  // 다음 순서 체육관을 이겼을 때만 배지가 오른다(재도전·건너뛰기 무효). 새 배지면 보상 아이템 {kind: n} 을 돌려준다
  recordGymWin(gymID) {
    if (gymID !== this.state.gymBadges + 1 || gymID > GYMS.length) return false;
    this.state.gymBadges = gymID;
    const reward = GYMS[gymID - 1].reward;
    this._grantAll(reward);
    return reward;
  }
  _grantAll(reward) { // 커밋 포함
    for (const [kind, n] of Object.entries(reward)) this.state.inventory[kind] = this.itemCount(kind) + n;
    this._commit();
  }
  _today() { const d = new Date(this._now()); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
  // 야생 보상 — 오늘 남은 횟수. 이기면 재화를 주고 준 만큼 돌려준다(오늘 다 받았으면 0)
  get wildRewardsLeft() { return this.state.wildDay === this._today() ? Math.max(0, WILD_DAILY - this.state.wildRewards) : WILD_DAILY; }
  get wildReward() { return scaled(WILD_REWARD, this.shopDifficulty); }
  recordWildWin() {
    if (!this.wildRewardsLeft) return 0;
    const today = this._today();
    if (this.state.wildDay !== today) { this.state.wildDay = today; this.state.wildRewards = 0; }
    this.state.wildRewards += 1;
    this.state.earnedTokens = clampToken(this.state.earnedTokens + this.wildReward);
    this._commit();
    return this.wildReward;
  }
  // 챔피언 리그 — 배지 8개 뒤에 열린다
  get championOpen() { return this.state.gymBadges >= GYMS.length; }
  get championLevel() { return Math.min(100, CHAMPION.level + CHAMPION.step * this.state.championWins); }
  get championRewardReady() { return this.state.championDay !== this._today(); }
  championTeam() { return this.gymTeam({ ...CHAMPION, level: this.championLevel }); }
  // 이기면 다음 레벨이 오르고, 하루 첫 승이면 보상 {kind: n}(아니면 null)
  recordChampionWin() {
    if (!this.championOpen) return null;
    this.state.championWins += 1;
    if (!this.championRewardReady) { this._commit(); return null; }
    this.state.championDay = this._today();
    this._grantAll(CHAMPION.reward);
    return CHAMPION.reward;
  }
  recordBattle(won) { // true=승, false=패, null=무승부(기록 안 함)
    if (won === null || won === undefined) return;
    if (won) this.state.battleWins += 1; else this.state.battleLosses += 1;
    this._commit();
  }

  // ---- 기술머신 · 리셋권 ----
  _fighter(id) { return this._ownedFighters.find((f) => f.id === id) ?? null; }
  // 배울 수 있는 기술 — 이 종의 습득 목록 전체(레벨업·기술머신·가르침·알 기술) 중 모르는 것
  async learnableMoves(fighterID) {
    const f = this._fighter(fighterID);
    if (!f) return [];
    const details = await this.provider.pokemonDetails(f.speciesID);
    const known = new Set(f.profile.moves.map((m) => m.name));
    return (details.moves || []).map((m) => m.name).filter((n) => !known.has(n));
  }
  // 기술 4칸이 차 있으면 slot(잊을 칸)이 필요하다. 조건이 안 맞으면 소모하지 않는다.
  async teachMove(fighterID, move, slot = null) {
    if (!(await this.learnableMoves(fighterID)).includes(move)) return false;
    const n = this._fighter(fighterID).profile.moves.length;
    if (n >= 4 && !(Number.isInteger(slot) && slot >= 0 && slot < n)) return false;
    return this._applyMoveItem('technicalMachine', fighterID, (p) => {
      const learned = { name: move, learnedAtLevel: p.level };
      if (Number.isInteger(slot) && slot < p.moves.length) p.moves[slot] = learned; else p.moves.push(learned);
      p.movesCustomized = true;
    });
  }
  async resetMoves(fighterID) {
    const f = this._fighter(fighterID);
    if (!f || f.profile.movesCustomized !== true) return false;
    const details = await this.provider.pokemonDetails(f.speciesID);
    return this._applyMoveItem('moveReset', fighterID, (p) => {
      delete p.movesCustomized;
      p.moves = P.levelUpMoves(details, p.level).slice(-4);
    });
  }
  // 졸업 후 곁에 남은 개체는 active 와 dex 가 같은 instanceID 를 공유 — 양쪽을 함께 고친다
  _applyMoveItem(kind, fighterID, body) {
    if (this.itemCount(kind) <= 0) return false;
    let applied = false;
    const a = this.state.active;
    if (a?.profile?.instanceID === fighterID) { body(a.profile); applied = true; }
    const e = this.state.dex.find((x) => x.profile?.instanceID === fighterID && x.releasedAt === undefined);
    if (e) { body(e.profile); applied = true; }
    if (!applied) return false;
    this.state.inventory[kind] = this.itemCount(kind) - 1;
    this._commit();
    return true;
  }

  // ── 치트: 원하는 종으로 바꾸기 · 레벨/개체값/실전 능력치 임의 수정 ──
  _pathToSpecies(node, target, acc = []) {
    const next = acc.concat(node.speciesID);
    if (node.speciesID === target) return next;
    for (const c of node.children || []) {
      const hit = this._pathToSpecies(c, target, next);
      if (hit) return hit;
    }
    return null;
  }
  /** 보유 개체를 놓아준다(도감에 놓아줌 기록). 메인이면 알 상태로 돌아간다. */
  cheatRelease(fighterID) {
    const id = String(fighterID || '');
    const s = this.state;
    const a = s.active;
    const dropParty = (key) => {
      s.partyIDs = s.partyIDs.filter((x) => x !== key);
      s.hiddenInBattle = s.hiddenInBattle.filter((x) => x !== key);
      s.hiddenInWidget = s.hiddenInWidget.filter((x) => x !== key);
    };
    if (a?.profile && (id === 'main' || id === a.profile.instanceID)) {
      const instanceID = a.profile.instanceID;
      const existing = s.dex.find((x) => x.profile?.instanceID === instanceID && x.releasedAt === undefined);
      if (existing) {
        existing.releasedAt = this._swiftNow();
        delete existing.storedMon;
      } else {
        const chain = a.pathIDs.slice(0, Math.max(1, a.stageIndex + 1));
        const e = this._dexEntryFrom(a, chain);
        e.releasedAt = this._swiftNow();
        s.dex.push(e);
      }
      dropParty(instanceID);
      dropParty('main');
      s.active = null;
      this._gen += 1;
      this._line = null;
      if (s.eggSuspended) s.eggSuspended = false;
      else {
        s.eggUsage = 0;
        s.eggTier = null;
        s.eggPrayers = null;
        s.pendingHatchID = null;
        s.pendingForm = null;
      }
      this._commit();
      this.tick();
      return true;
    }
    const e = s.dex.find((x) => x.profile?.instanceID === id && x.releasedAt === undefined);
    if (!e) return false;
    e.releasedAt = this._swiftNow();
    delete e.storedMon;
    dropParty(id);
    this._commit();
    return true;
  }
  /** 도감 번호로 새 동료를 보관 추가. 파티에 자리가 있으면 넣는다. */
  async cheatAdd(speciesID) {
    const id = Math.floor(Number(speciesID));
    if (!Number.isInteger(id) || id < 1 || id > 1025) return false;
    let line;
    try { line = await this.provider.line(id); } catch { return false; }
    const path = this._pathToSpecies(line.tree, id) || [id];
    const profile = P.generate(this._next64());
    let details = this._details.get(id);
    if (!details) {
      try { details = await this.provider.pokemonDetails(id); this._details.set(id, details); } catch { /* enrich later */ }
    }
    if (details) P.enrich(profile, details);
    const mon = {
      baseID: line.baseID,
      pathIDs: path,
      plannedPathIDs: path,
      stageIndex: path.length - 1,
      usedAtStage: 0,
      rarity: line.rarity,
      totalForms: Math.max(1, path.length),
      isShiny: false,
      nature: 'hardy',
      profile,
      hasGrowthBoost: false,
      graduated: false,
    };
    this.state.dex.push(this._dexEntryFrom(mon, path, { storedMon: JSON.parse(JSON.stringify(mon)) }));
    this.addToParty(profile.instanceID);
    this._commit();
    return true;
  }
  /** 메인(또는 알)을 도감 번호 speciesID 로 바꿈. 레벨·개체값·이로치는 유지 가능. */
  async cheatSetSpecies(speciesID, { keepProfile = true } = {}) {
    const id = Math.floor(Number(speciesID));
    if (!Number.isInteger(id) || id < 1 || id > 1025) return false;
    let line;
    try { line = await this.provider.line(id); } catch { return false; }
    const path = this._pathToSpecies(line.tree, id) || [id];
    const s = this.state;
    const prev = s.active;
    let profile;
    if (keepProfile && prev?.profile) {
      profile = JSON.parse(JSON.stringify(prev.profile));
      profile.moves = [];
      delete profile.movesCustomized;
      profile.abilitySlot = null;
      profile.abilityName = null;
      profile.abilityIsHidden = false;
      profile.gender = null;
    } else {
      profile = P.generate(this._next64());
    }
    let details = this._details.get(id);
    if (!details) {
      try { details = await this.provider.pokemonDetails(id); this._details.set(id, details); } catch { /* enrich later */ }
    }
    if (details) P.enrich(profile, details);
    s.eggUsage = 0;
    s.eggTier = null;
    s.eggPrayers = null;
    s.pendingHatchID = null;
    s.pendingForm = null;
    s.eggSuspended = false;
    s.active = {
      baseID: line.baseID,
      pathIDs: path,
      plannedPathIDs: path,
      stageIndex: path.length - 1,
      usedAtStage: 0,
      rarity: line.rarity,
      totalForms: Math.max(1, path.length),
      isShiny: prev?.isShiny === true,
      nature: prev?.nature && P.NATURES.includes(prev.nature) ? prev.nature : 'hardy',
      profile,
      hasGrowthBoost: false,
      graduated: false,
    };
    this._gen += 1;
    this._line = null;
    this._commit();
    await this.tick();
    return true;
  }
  /** 보유 개체(메인·도감)의 레벨·개체값·이로치·성격·실전 능력치 보정 */
  cheatEdit(fighterID, patch = {}) {
    const id = String(fighterID || '');
    const a = this.state.active;
    let mon = null;
    let profile = null;
    if (a?.profile && (id === 'main' || id === a.profile.instanceID)) {
      mon = a;
      profile = a.profile;
    } else {
      const e = this.state.dex.find((x) => x.profile?.instanceID === id && x.releasedAt === undefined);
      if (!e) return false;
      mon = e.storedMon || e;
      profile = e.profile;
      if (e.storedMon) e.storedMon.profile = profile;
    }
    if (!profile) return false;
    if (patch.level != null) {
      const lv = Math.floor(Number(patch.level));
      if (Number.isFinite(lv)) profile.level = Math.min(100, Math.max(1, lv));
    }
    if (patch.ivs && typeof patch.ivs === 'object') {
      for (const k of ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed']) {
        if (patch.ivs[k] == null) continue;
        const v = Math.floor(Number(patch.ivs[k]));
        if (Number.isFinite(v)) profile.ivs[k] = Math.min(31, Math.max(0, v));
      }
    }
    if (typeof patch.shiny === 'boolean') {
      if (mon === a) a.isShiny = patch.shiny;
      else if (mon && mon.isShiny !== undefined) mon.isShiny = patch.shiny;
      const e = this.state.dex.find((x) => x.profile?.instanceID === profile.instanceID);
      if (e) e.isShiny = patch.shiny;
    }
    if (typeof patch.nature === 'string' && P.NATURES.includes(patch.nature)) {
      if (mon === a) a.nature = patch.nature;
      else if (mon && mon.nature !== undefined) mon.nature = patch.nature;
      const e = this.state.dex.find((x) => x.profile?.instanceID === profile.instanceID);
      if (e) e.nature = patch.nature;
    }
    if (patch.statOverride === null) {
      delete profile.statOverride;
    } else if (patch.statOverride && typeof patch.statOverride === 'object') {
      const out = { ...(profile.statOverride || {}) };
      for (const k of ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed']) {
        if (patch.statOverride[k] == null || patch.statOverride[k] === '') {
          delete out[k];
          continue;
        }
        const v = Math.floor(Number(patch.statOverride[k]));
        if (Number.isFinite(v)) out[k] = Math.min(99_999, Math.max(1, v));
      }
      if (Object.keys(out).length) profile.statOverride = out;
      else delete profile.statOverride;
    }
    P.sanitize(profile);
    if (patch.level != null) {
      const lv = Math.floor(Number(patch.level));
      if (Number.isFinite(lv)) profile.level = Math.min(100, Math.max(1, lv));
    }
    this._commit();
    return true;
  }
}

const createCompanion = (opts) => new Companion(opts);

export {
  Companion, createCompanion, createRandom, hatchCandidates, pickWeighted, decodeState, parseStateText, encodeState, newState,
  eggBasePrice, scaled, clampDifficulty, reconstructedGrowth,
  EGG_TIERS, EGG_HATCH_THRESHOLD, ITEMS, RARE_CANDY_XP, SWIFT_EPOCH, GYMS, CHAMPION, WILD_REWARD, WILD_DAILY, nextGym, MAX_PARTNERS,
};
