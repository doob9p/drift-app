// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 순수 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// PoTomon 배틀 엔진 — Swift Battle.swift / BattleEngine.swift 포팅 (결정적, Swift 와 비트 단위 동일).
// 카드(BattleCard)는 profile.js 가 포켓몬 프로필에서 만들어 넘긴다(여기서는 만들지 않는다).
// BattleSide 는 문자열 'a' | 'b'. 시드는 UInt64 → BigInt (십진 문자열·안전한 정수 number 도 허용).
// 이벤트는 Swift BattleEvent 와 1:1 일반 객체: {type:'send', side, index} 등 (아래 EVENTS 참고).
//   send{side,index} megaEvolve{side} use{side,move} miss{side} noEffect{side} failed{side}
//   damage{side,amount,hp,effectiveness,critical} hits{count} heal{side,amount,hp} recoil{side,amount,hp}
//   stat{side,stat,delta} ailment{side,ailment} ailmentDamage{side,ailment,amount,hp}
//   cantMove{side,reason:'asleep'|'frozen'|'paralyzed'|'flinched'} cured{side,ailment} faint{side}

import { isMega, speciesIDOfMega } from './mega';

const MAX_TURNS = 100;
const MAX_STAGE = 6;
const STAGED = new Set(['attack', 'defense', 'special-attack', 'special-defense', 'speed']);
const AILMENTS = ['burn', 'poison', 'paralysis', 'sleep', 'freeze'];

const opp = (side) => (side === 'a' ? 'b' : 'a');
const idx = (side) => (side === 'a' ? 0 : 1);

// ---------- 타입 상성 ----------
const TYPES = new Set(['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground',
  'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy']);

// 1배는 생략
const CHART = {
  normal: { rock: 0.5, ghost: 0, steel: 0.5 },
  fire: { fire: 0.5, water: 0.5, grass: 2, ice: 2, bug: 2, rock: 0.5, dragon: 0.5, steel: 2 },
  water: { fire: 2, water: 0.5, grass: 0.5, ground: 2, rock: 2, dragon: 0.5 },
  electric: { water: 2, electric: 0.5, grass: 0.5, ground: 0, flying: 2, dragon: 0.5 },
  grass: { fire: 0.5, water: 2, grass: 0.5, poison: 0.5, ground: 2, flying: 0.5, bug: 0.5, rock: 2, dragon: 0.5, steel: 0.5 },
  ice: { fire: 0.5, water: 0.5, grass: 2, ice: 0.5, ground: 2, flying: 2, dragon: 2, steel: 0.5 },
  fighting: { normal: 2, ice: 2, poison: 0.5, flying: 0.5, psychic: 0.5, bug: 0.5, rock: 2, ghost: 0, dark: 2, steel: 2, fairy: 0.5 },
  poison: { grass: 2, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0, fairy: 2 },
  ground: { fire: 2, electric: 2, grass: 0.5, poison: 2, flying: 0, bug: 0.5, rock: 2, steel: 2 },
  flying: { electric: 0.5, grass: 2, fighting: 2, bug: 2, rock: 0.5, steel: 0.5 },
  psychic: { fighting: 2, poison: 2, psychic: 0.5, dark: 0, steel: 0.5 },
  bug: { fire: 0.5, grass: 2, fighting: 0.5, poison: 0.5, flying: 0.5, psychic: 2, ghost: 0.5, dark: 2, steel: 0.5, fairy: 0.5 },
  rock: { fire: 2, ice: 2, fighting: 0.5, ground: 0.5, flying: 2, bug: 2, steel: 0.5 },
  ghost: { normal: 0, psychic: 2, ghost: 2, dark: 0.5 },
  dragon: { dragon: 2, steel: 0.5, fairy: 0 },
  dark: { fighting: 0.5, psychic: 2, ghost: 2, dark: 0.5, fairy: 0.5 },
  steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 2, rock: 2, steel: 0.5, fairy: 2 },
  fairy: { fire: 0.5, fighting: 2, poison: 0.5, dragon: 2, dark: 2, steel: 0.5 },
};

function effectiveness(attackType, defenderTypes) {
  const row = Object.prototype.hasOwnProperty.call(CHART, attackType) ? CHART[attackType] : {};
  return defenderTypes.reduce((acc, t) => acc * (row[t] ?? 1), 1);
}

// 타입으로 막히는 상태이상
function isImmune(types, ailment) {
  switch (ailment) {
    case 'burn': return types.includes('fire');
    case 'poison': return types.includes('poison') || types.includes('steel');
    case 'paralysis': return types.includes('electric');
    case 'freeze': return types.includes('ice');
    default: return false;
  }
}

const TypeChart = { types: TYPES, effectiveness, isImmune };

// ---------- 기술 / 카드 ----------
// 공격 기술이 없을 때 쓰는 발버둥
const STRUGGLE = Object.freeze({ name: 'struggle', type: '', power: 50, accuracy: null, damageClass: 'physical', priority: 0 });

const isDamaging = (m) => (m.power ?? 0) > 0 && m.damageClass !== 'status';

// 이 엔진에서 쓸모 있는 기술인가 — 변화기 중 효과가 없거나(헤롱헤롱: 매혹 없음) 손해인 것(뽐내기: 혼란 없이 상대 공격만 오름)은 거짓
function isUsefulMove(m) {
  if (isDamaging(m) || (m.healing ?? 0) > 0 || m.ailment != null) return true;
  return (m.statChanges ?? []).some((c) => (m.statsOnUser === true ? c.change > 0 : c.change < 0));
}

// 정수 범위 검사 (Swift Int 디코딩처럼 비정수는 거부)
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// 외부 입력 검증 — Swift MoveData.isValid
function isValidMove(m) {
  if (m == null || typeof m !== 'object') return false;
  const sc = m.statChanges ?? [];
  const minH = m.minHits ?? 1, maxH = m.maxHits ?? 1;
  return typeof m.name === 'string' && /^[a-z0-9-]+$/.test(m.name)
    && typeof m.type === 'string' && (m.type === '' || TYPES.has(m.type))
    && inRange(m.power ?? 0, 0, 250)
    && inRange(m.accuracy ?? 100, 0, 100)
    && ['physical', 'special', 'status'].includes(m.damageClass)
    && inRange(m.priority, -7, 5)
    && (m.ailment == null || AILMENTS.includes(m.ailment))
    && inRange(m.ailmentChance ?? 0, 0, 100)
    && Array.isArray(sc) && sc.length <= 5
    && sc.every((c) => c != null && STAGED.has(c.stat) && inRange(c.change, -6, 6))
    && inRange(m.statChance ?? 0, 0, 100)
    && inRange(m.drain ?? 0, -100, 100)
    && inRange(m.healing ?? 0, 0, 100)
    && inRange(m.critRate ?? 0, 0, 6)
    && inRange(m.flinchChance ?? 0, 0, 100)
    && inRange(minH, 1, 10) && inRange(maxH, 1, 10) && minH <= maxH;
}

// 외부 입력 검증 — Swift BattleCard.isValid (부분 보정 없이 카드 전체 거부)
function isValidCard(c) {
  if (c == null || typeof c !== 'object') return false;
  return inRange(c.speciesID, 1, 1025)
    && (c.spriteID === c.speciesID || speciesIDOfMega(c.spriteID) === c.speciesID)
    && typeof c.shiny === 'boolean'
    && inRange(c.level, 1, 100)
    && Array.isArray(c.types) && c.types.length >= 1 && c.types.length <= 2 && c.types.every((t) => TYPES.has(t))
    && [c.hp, c.attack, c.defense, c.specialAttack, c.specialDefense, c.speed].every((v) => inRange(v, 1, 99_999))
    && Array.isArray(c.moves) && c.moves.length <= 4 && c.moves.every(isValidMove);
}

function cardStat(card, name) {
  switch (name) {
    case 'attack': return card.attack;
    case 'defense': return card.defense;
    case 'special-attack': return card.specialAttack;
    case 'special-defense': return card.specialDefense;
    case 'speed': return card.speed;
    default: return card.hp;
  }
}

// ---------- RNG (SplitMix64, BigInt) ----------
const M64 = (1n << 64n) - 1n;
const toU64 = (seed) => BigInt.asUintN(64, BigInt(seed));

function createRNG(seed) {
  let state = toU64(seed);
  const next = () => {
    state = (state + 0x9E3779B97F4A7C15n) & M64;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64;
    return z ^ (z >> 31n);
  };
  // 0..<n 정수(n>0). n<=0 은 Swift 처럼 1 로 취급
  const below = (n) => Number(next() % BigInt(Math.max(1, n)));
  return { next, below, chance: (percent) => below(100) < percent };
}

// ---------- Fighter / 데미지 ----------
function createFighter(card) {
  return { card, hp: card.hp, status: null, sleepTurns: 0, stages: {}, flinched: false };
}

// 랭크·마비 반영 실능력치. 급소는 공격 측 하락/방어 측 상승 랭크를 무시.
function effective(f, stat, ignoreNegative = false, ignorePositive = false) {
  let stage = f.stages[stat] ?? 0;
  if (ignoreNegative) stage = Math.max(0, stage);
  if (ignorePositive) stage = Math.min(0, stage);
  const base = cardStat(f.card, stat);
  let value = stage >= 0 ? (base * (2 + stage)) / 2 : (base * 2) / (2 - stage);
  if (stat === 'speed' && f.status === 'paralysis') value *= 0.5;
  return Math.max(1, Math.trunc(value));
}

function damage(move, attacker, defender, critical, roll) {
  const eff = effectiveness(move.type, defender.card.types);
  const power = move.power;
  if (!(eff > 0) || power == null || power <= 0) return 0;
  const special = move.damageClass === 'special';
  const atk = effective(attacker, special ? 'special-attack' : 'attack', critical);
  const def = effective(defender, special ? 'special-defense' : 'defense', false, critical);
  const base = Math.floor(Math.floor((Math.floor((2 * attacker.card.level) / 5) + 2) * power * atk / Math.max(1, def)) / 50) + 2;
  const stab = attacker.card.types.includes(move.type) ? 1.5 : 1;
  const burn = !special && attacker.status === 'burn' ? 0.5 : 1;
  const modifier = (stab * eff * (critical ? 1.5 : 1) * burn * roll) / 100;
  return Math.max(1, Math.trunc(base * modifier));
}

// 급소 확률 분모 — 랭크 0: 1/16, 1: 1/8, 2: 1/2, 3+: 확정
function critDenominator(stage) {
  if (stage <= 0) return 16;
  if (stage === 1) return 8;
  if (stage === 2) return 2;
  return 1;
}

// FNV-1a 64 (UTF-8 바이트) — Swift PokemonProfileMigration.seed
function hashSeed(text) {
  let h = 0xcbf29ce484222325n;
  for (const byte of Buffer.from(text, 'utf8')) h = ((h ^ BigInt(byte)) * 0x100000001B3n) & M64;
  return h;
}

// 두 초대코드로 만드는 순서 무관 시드. 주의: Swift sorted() 는 유니코드 순서, JS 는 UTF-16 순서 (ASCII 코드에선 동일).
const seed = (codeA, codeB) => hashSeed([codeA, codeB].sort().join('|'));

// ---------- 시뮬레이션 ----------
function createSim(teamA, teamB, rngSeed) {
  return {
    teams: [teamA.map(createFighter), teamB.map(createFighter)],
    active: [0, 0], rng: createRNG(rngSeed), events: [], decided: null,
  };
}

const cur = (sim, side) => sim.teams[idx(side)][sim.active[idx(side)]];

function start(sim) { sendIn(sim, 'a', 0); sendIn(sim, 'b', 0); }

function sendIn(sim, side, index) {
  sim.active[idx(side)] = index;
  sim.events.push({ type: 'send', side, index });
  if (isMega(cur(sim, side).card.spriteID)) sim.events.push({ type: 'megaEvolve', side });
}

// 턴 상한 판정 — 정수 교차곱(동률 null)
function hpWinner(sim) {
  const [na, da] = hpRatio(sim, 'a'), [nb, db] = hpRatio(sim, 'b');
  const lhs = na * db, rhs = nb * da;
  return lhs === rhs ? null : (lhs > rhs ? 'a' : 'b');
}

function hpRatio(sim, side) {
  const team = sim.teams[idx(side)];
  return [team.reduce((s, f) => s + f.hp, 0), Math.max(1, team.reduce((s, f) => s + f.card.hp, 0))];
}

// 플레이어 선택 → 기술. 공격기가 없으면 발버둥, 범위 밖 번호는 첫 기술.
function pickMove(sim, side, index) {
  const moves = cur(sim, side).card.moves;
  if (!moves.some(isDamaging)) return STRUGGLE;
  return Number.isInteger(index) && index >= 0 && index < moves.length ? moves[index] : moves[0];
}

function handleFaint(sim, side) {
  sim.events.push({ type: 'faint', side });
  const team = sim.teams[idx(side)];
  const next = team.findIndex((f, i) => i > sim.active[idx(side)] && f.hp > 0);
  if (next >= 0) sendIn(sim, side, next); else sim.decided = opp(side);
}

function runTurn(sim, forced) {
  const picks = forced ?? [choose(sim, 'a'), choose(sim, 'b')];
  const starters = sim.active.slice();
  order(sim, picks).forEach((side, n) => {
    if (sim.decided != null) return;
    // 이번 턴에 쓰러져 교체된 쪽은 행동하지도, 맞지도 않는다
    if (sim.active[0] !== starters[0] || sim.active[1] !== starters[1] || cur(sim, side).hp === 0) return;
    act(sim, side, picks[idx(side)], n === 0);
  });
  if (sim.decided != null) return;
  endOfTurn(sim);
  for (const team of sim.teams) for (const f of team) f.flinched = false;
}

function order(sim, picks) {
  if (picks[0].priority !== picks[1].priority) return picks[0].priority > picks[1].priority ? ['a', 'b'] : ['b', 'a'];
  const sa = effective(cur(sim, 'a'), 'speed'), sb = effective(cur(sim, 'b'), 'speed');
  if (sa !== sb) return sa > sb ? ['a', 'b'] : ['b', 'a'];
  return sim.rng.below(2) === 0 ? ['a', 'b'] : ['b', 'a'];
}

function act(sim, side, move, movedFirst) {
  const f = cur(sim, side), ev = sim.events, rng = sim.rng;
  if (f.status === 'sleep') {
    if (f.sleepTurns > 0) { f.sleepTurns -= 1; ev.push({ type: 'cantMove', side, reason: 'asleep' }); return; }
    f.status = null;
    ev.push({ type: 'cured', side, ailment: 'sleep' });
  } else if (f.status === 'freeze') {
    if (!rng.chance(20)) { ev.push({ type: 'cantMove', side, reason: 'frozen' }); return; }
    f.status = null;
    ev.push({ type: 'cured', side, ailment: 'freeze' });
  } else if (f.status === 'paralysis') {
    if (rng.chance(25)) { ev.push({ type: 'cantMove', side, reason: 'paralyzed' }); return; }
  }
  if (f.flinched) { ev.push({ type: 'cantMove', side, reason: 'flinched' }); return; }
  ev.push({ type: 'use', side, move: move.name });
  if (move.accuracy != null && !rng.chance(move.accuracy)) { ev.push({ type: 'miss', side }); return; }
  if (isDamaging(move)) attack(sim, side, move, movedFirst); else statusMove(sim, side, move);
}

// 확률 필드: nil/0 → 100% (공격기 부가효과 규약)
const chanceOr100 = (v) => (v == null ? 100 : (v === 0 ? 100 : v));

function attack(sim, side, move, movedFirst) {
  const rng = sim.rng, ev = sim.events, target = opp(side);
  const me = cur(sim, side), foe = cur(sim, target);
  const eff = effectiveness(move.type, foe.card.types);
  if (!(eff > 0)) { ev.push({ type: 'noEffect', side: target }); return; }
  const lo = move.minHits ?? 1, hi = Math.max(lo, move.maxHits ?? lo);
  const hits = lo + rng.below(hi - lo + 1);
  let total = 0, landed = 0;
  for (let i = 0; i < hits; i++) {
    const critical = rng.below(critDenominator(move.critRate ?? 0)) === 0;
    const raw = damage(move, me, foe, critical, 85 + rng.below(16));
    const dealt = Math.min(foe.hp, raw);
    foe.hp -= dealt;
    total += dealt;
    landed += 1;
    ev.push({ type: 'damage', side: target, amount: dealt, hp: foe.hp, effectiveness: eff, critical });
    if (foe.hp === 0) break;
  }
  if (hits > 1) ev.push({ type: 'hits', count: landed });
  const targetFainted = foe.hp === 0;

  const drain = move.drain;
  if (drain != null && drain !== 0 && total > 0) {
    const amount = Math.max(1, Math.floor((total * Math.abs(drain)) / 100));
    if (drain > 0) heal(sim, side, amount); else recoil(sim, side, amount);
  }
  if (move.name === STRUGGLE.name) recoil(sim, side, Math.max(1, Math.floor(me.card.hp / 4)));

  if (!targetFainted) {
    if (move.ailment != null && rng.chance(chanceOr100(move.ailmentChance))) inflict(sim, target, move.ailment);
    if (movedFirst && move.flinchChance != null && move.flinchChance > 0 && rng.chance(move.flinchChance)) foe.flinched = true;
  }
  if (move.statChanges != null && move.statChanges.length > 0 && rng.chance(chanceOr100(move.statChance))) {
    const onUser = move.statsOnUser === true;
    if (onUser ? me.hp !== 0 : !targetFainted) changeStats(sim, onUser ? side : target, move.statChanges);
  }
  if (targetFainted) {
    handleFaint(sim, target);
    if (sim.decided != null) return;
  }
  if (me.hp === 0) handleFaint(sim, side);
}

function statusMove(sim, side, move) {
  const rng = sim.rng, me = cur(sim, side);
  let worked = false;
  if (move.healing != null && move.healing > 0 && me.hp < me.card.hp) {
    heal(sim, side, Math.max(1, Math.floor((me.card.hp * move.healing) / 100)));
    worked = true;
  }
  // 변화기: 확률 0(또는 nil) = 항상 — 이때 RNG 를 소모하지 않는다(단락 평가)
  if (move.ailment != null && ((move.ailmentChance ?? 0) === 0 || rng.chance(move.ailmentChance ?? 0))) {
    worked = inflict(sim, opp(side), move.ailment) || worked;
  }
  if (move.statChanges != null && move.statChanges.length > 0 && ((move.statChance ?? 0) === 0 || rng.chance(move.statChance ?? 0))) {
    worked = changeStats(sim, move.statsOnUser === true ? side : opp(side), move.statChanges) || worked;
  }
  if (!worked) sim.events.push({ type: 'failed', side });
}

function inflict(sim, side, ailment) {
  const f = cur(sim, side);
  if (f.status != null || isImmune(f.card.types, ailment)) return false;
  f.status = ailment;
  if (ailment === 'sleep') f.sleepTurns = 1 + sim.rng.below(3);
  sim.events.push({ type: 'ailment', side, ailment });
  return true;
}

function changeStats(sim, side, changes) {
  const f = cur(sim, side);
  let changed = false;
  for (const c of changes) {
    if (!STAGED.has(c.stat)) continue;
    const current = f.stages[c.stat] ?? 0;
    const next = Math.min(MAX_STAGE, Math.max(-MAX_STAGE, current + c.change));
    if (next === current) continue;
    f.stages[c.stat] = next;
    sim.events.push({ type: 'stat', side, stat: c.stat, delta: next - current });
    changed = true;
  }
  return changed;
}

function heal(sim, side, amount) {
  const f = cur(sim, side), before = f.hp;
  f.hp = Math.min(f.card.hp, before + amount);
  if (f.hp > before) sim.events.push({ type: 'heal', side, amount: f.hp - before, hp: f.hp });
}

function recoil(sim, side, amount) {
  const f = cur(sim, side), dealt = Math.min(f.hp, amount);
  f.hp -= dealt;
  sim.events.push({ type: 'recoil', side, amount: dealt, hp: f.hp });
}

function endOfTurn(sim) {
  for (const side of ['a', 'b']) ailmentTick(sim, side);
}

// 화상·독 피해 한 번(한쪽)
function ailmentTick(sim, side) {
  const f = cur(sim, side), status = f.status;
  if (sim.decided != null || f.hp === 0 || (status !== 'burn' && status !== 'poison')) return;
  const amount = Math.min(f.hp, Math.max(1, Math.floor(f.card.hp / (status === 'burn' ? 16 : 8))));
  f.hp -= amount;
  sim.events.push({ type: 'ailmentDamage', side, ailment: status, amount, hp: f.hp });
  if (f.hp === 0) handleFaint(sim, side);
}

// ---------- AI ----------
// 점수 최고 기술. ±15% 흔들림(시드 결정적). 공격기가 없으면 발버둥.
function choose(sim, side) {
  const me = cur(sim, side), foe = cur(sim, opp(side));
  if (!me.card.moves.some(isDamaging)) return STRUGGLE;
  let best = me.card.moves[0], bestScore = -Infinity;
  for (const move of me.card.moves) {
    const jitter = 0.85 + sim.rng.below(31) / 100;
    const value = score(move, me, foe) * jitter;
    if (value > bestScore) { best = move; bestScore = value; }
  }
  return best;
}

// 점수 단위 = 상대 HP 로 환산한 기대 이득
function score(move, me, foe) {
  const foeMax = foe.card.hp;
  const accuracy = (move.accuracy ?? 100) / 100;
  if (isDamaging(move)) {
    const lo = move.minHits ?? 1, hi = move.maxHits ?? move.minHits ?? 1;
    let expected = damage(move, me, foe, false, 92) * ((lo + hi) / 2) * accuracy;
    if (expected >= foe.hp) expected += foeMax; // 막타 보너스
    if (move.drain != null && move.drain < 0) expected *= 0.85;
    return expected;
  }
  let value = 0;
  if (move.healing != null && move.healing > 0 && me.hp * 2 < me.card.hp) {
    value += (Math.floor((me.card.hp * move.healing) / 100) * foeMax) / me.card.hp;
  }
  if (move.ailment != null && foe.status == null && !isImmune(foe.card.types, move.ailment) && foe.hp * 10 > foe.card.hp * 4) {
    value += foeMax * (move.ailment === 'sleep' || move.ailment === 'freeze' ? 0.5 : 0.3);
  }
  if (move.statChanges != null && move.statChanges.length > 0 && me.hp * 2 > me.card.hp) {
    const onUser = move.statsOnUser === true;
    const target = onUser ? me : foe;
    const useful = move.statChanges.some((c) => {
      const stage = target.stages[c.stat] ?? 0;
      return onUser ? c.change > 0 && stage < 2 : c.change < 0 && stage > -2;
    });
    if (useful) value += foeMax * (onUser ? 0.3 : 0.15);
  }
  return value * accuracy;
}

// ---------- 공개 API ----------
// 팀 전체 자동 배틀 → {events, winner('a'|'b'|null)}. 1v1: simulate([a], [b], seed).
function simulate(teamA, teamB, rngSeed) {
  if (!teamA.length || !teamB.length) return { events: [], winner: null };
  const sim = createSim(teamA, teamB, rngSeed);
  start(sim);
  for (let i = 0; i < MAX_TURNS; i++) {
    runTurn(sim);
    if (sim.decided != null) return { events: sim.events, winner: sim.decided };
  }
  return { events: sim.events, winner: hpWinner(sim) };
}

// 실시간(lockstep) 대전 — 같은 (카드, 시드, 선택열)이면 양쪽 이벤트가 정확히 같다.
class LiveSession {
  constructor(teamA, teamB, rngSeed) {
    this._sim = createSim(teamA, teamB, rngSeed);
    this.turns = 0;
    this.isOver = false;
    start(this._sim);
  }
  get events() { return this._sim.events; }
  get winner() { return this._sim.decided; }
  // 지금 나와 있는 포켓몬의 기술 — 선택 UI 용
  moves(side) { return cur(this._sim, side).card.moves; }
  // 기술 칸 번호로 한 턴 진행. 범위 밖 번호는 첫 기술, 공격기가 없으면 발버둥.
  play(pickA, pickB) {
    if (this.isOver) return;
    runTurn(this._sim, [pickMove(this._sim, 'a', pickA), pickMove(this._sim, 'b', pickB)]);
    this.turns += 1;
    if (this._sim.decided != null) this.isOver = true;
    else if (this.turns >= MAX_TURNS) { this._sim.decided = hpWinner(this._sim); this.isOver = true; }
  }
}

// 원격 대전(번갈아 하는 턴) — 시작할 때 선봉 스피드로 선공을 정하고(같으면 시드로 동전), 그 뒤로 한 번씩 번갈아 행동한다.
// 같은 (카드, 시드, 선택열)이면 양쪽 이벤트가 정확히 같다. turns = 지금까지 행동 수, 상한은 MAX_TURNS 라운드(× 2 행동).
class TurnSession {
  constructor(teamA, teamB, rngSeed) {
    this._sim = createSim(teamA, teamB, rngSeed);
    this.turns = 0;
    this.isOver = false;
    start(this._sim);
    const tie = effective(cur(this._sim, 'a'), 'speed') === effective(cur(this._sim, 'b'), 'speed');
    this.first = order(this._sim, [{ priority: 0 }, { priority: 0 }])[0];
    this.toMove = this.first;
    this._sim.events.push({ type: 'first', side: this.first, by: tie ? 'coin' : 'speed' }); // 화면이 이유를 보여 준다
  }
  get events() { return this._sim.events; }
  get winner() { return this._sim.decided; }
  moves(side) { return cur(this._sim, side).card.moves; }
  // 차례인 쪽이 기술 칸 번호로 한 번 행동. 범위 밖 번호는 첫 기술, 공격기가 없으면 발버둥.
  act(pick) {
    if (this.isOver) return;
    const sim = this._sim, side = this.toMove, f = cur(sim, side);
    act(sim, side, pickMove(sim, side, pick), true); // 풀죽음은 상대의 다음 행동을 막는다
    f.flinched = false;
    if (sim.decided == null) ailmentTick(sim, side);
    this.turns += 1;
    this.toMove = opp(side);
    if (sim.decided != null) this.isOver = true;
    else if (this.turns >= MAX_TURNS * 2) { sim.decided = hpWinner(sim); this.isOver = true; }
  }
}

// ---------- 연출용 상태 재구성 (BattleReplayState) ----------
function createReplayState(teamA, teamB) {
  const teams = [teamA, teamB];
  return {
    teams, active: [0, 0], hp: teams.map((t) => t.map((c) => c.hp)),
    status: teams.map((t) => t.map(() => null)), megaShown: [false, false], fainted: [false, false],
  };
}

const replayCard = (s, side) => s.teams[idx(side)][s.active[idx(side)]];
const replayHP = (s, side) => s.hp[idx(side)][s.active[idx(side)]];
const replayStatus = (s, side) => s.status[idx(side)][s.active[idx(side)]];
// 메가진화 연출 전에는 원래 모습
const replaySpriteID = (s, side) => (s.megaShown[idx(side)] ? replayCard(s, side).spriteID : replayCard(s, side).speciesID);
const replayRemaining = (s, side) => s.hp[idx(side)].map((h) => h > 0);

// 이벤트 하나를 적용(state 를 제자리 갱신, 같은 객체 반환)
function applyEvent(s, e) {
  const i = e.side == null ? -1 : idx(e.side);
  switch (e.type) {
    case 'send': s.active[i] = e.index; s.megaShown[i] = false; s.fainted[i] = false; break;
    case 'megaEvolve': s.megaShown[i] = true; break;
    case 'damage': case 'heal': case 'recoil': case 'ailmentDamage': s.hp[i][s.active[i]] = e.hp; break;
    case 'ailment': s.status[i][s.active[i]] = e.ailment; break;
    case 'cured': s.status[i][s.active[i]] = null; break;
    case 'faint': s.hp[i][s.active[i]] = 0; s.fainted[i] = true; break;
    default: break;
  }
  return s;
}

export {
  MAX_TURNS, MAX_STAGE, TypeChart, STRUGGLE, isDamaging, isUsefulMove, isValidMove, isValidCard,
  createRNG, createFighter, effective, damage, critDenominator, hashSeed, seed,
  simulate, LiveSession, TurnSession,
  createReplayState, applyEvent, replayCard, replayHP, replayStatus, replaySpriteID, replayRemaining,
};
