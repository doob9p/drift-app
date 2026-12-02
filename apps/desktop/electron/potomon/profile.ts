// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 순수 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// PokemonProfile 포팅 (Swift: PokemonProfile.swift + CompanionModel.swift 일부 + CompanionStore+Battle.swift 의 makeCard).
// UInt64 연산은 전부 BigInt. profile.seed 는 JSON 안전을 위해 "10진 문자열"로 보관한다(Swift 저장본은 number).

import { randomUUID } from 'node:crypto';

const MASK = (1n << 64n) - 1n;
const MAX_TOKEN = 1_000_000_000_000_000; // SaveTransfer.maxTokenValue

// ---- Rarity / 밸런스 (CompanionModel.swift) ----
const RARITY_RANK = { common: 0, uncommon: 1, rare: 2, legendary: 3 };
const GRADUATION_TOTAL = { common: 750_000_000, uncommon: 1_875_000_000, rare: 3_000_000_000, legendary: 6_000_000_000 };
// 등급의 capture_rate 상한 — null = capture_rate 로 표현 불가(전설). 단일 소스.
const CAPTURE_RATE_CEILING = { rare: 45, uncommon: 120, common: 255, legendary: null };

const graduationTotal = (rarity) => GRADUATION_TOTAL[rarity];
const rarityIncludes = (rarity, captureRate) => {
  const c = CAPTURE_RATE_CEILING[rarity];
  return c != null && captureRate <= c;
};
function rarityFrom(captureRate, isLegendary, isMythical) {
  if (isLegendary || isMythical) return 'legendary';
  if (rarityIncludes('rare', captureRate)) return 'rare';
  if (rarityIncludes('uncommon', captureRate)) return 'uncommon';
  return 'common';
}

// 단계 임계 (growthMultiplier: 반복 부화 보너스 = 2)
function phaseThreshold(rarity, totalForms, stageIndex, growthMultiplier = 1) {
  const kk = Math.max(1, totalForms);
  const i = stageIndex + 1;
  const std = Math.round((GRADUATION_TOTAL[rarity] * i) / ((kk * (kk + 1)) / 2));
  return Math.max(1, Math.round(std / Math.max(1, growthMultiplier)));
}

const NATURES = ['hardy', 'lonely', 'brave', 'adamant', 'naughty', 'bold', 'docile', 'relaxed', 'impish', 'lax',
  'timid', 'hasty', 'serious', 'jolly', 'naive', 'modest', 'mild', 'quiet', 'bashful', 'rash',
  'calm', 'gentle', 'sassy', 'careful', 'quirky']; // CaseIterable 선언 순서 그대로(롤 인덱스에 쓰인다)
const NATURE_PAIRS = {
  lonely: ['attack', 'defense'], brave: ['attack', 'speed'], adamant: ['attack', 'special-attack'], naughty: ['attack', 'special-defense'],
  bold: ['defense', 'attack'], relaxed: ['defense', 'speed'], impish: ['defense', 'special-attack'], lax: ['defense', 'special-defense'],
  timid: ['speed', 'attack'], hasty: ['speed', 'defense'], jolly: ['speed', 'special-attack'], naive: ['speed', 'special-defense'],
  modest: ['special-attack', 'attack'], mild: ['special-attack', 'defense'], quiet: ['special-attack', 'speed'], rash: ['special-attack', 'special-defense'],
  calm: ['special-defense', 'attack'], gentle: ['special-defense', 'defense'], sassy: ['special-defense', 'speed'], careful: ['special-defense', 'special-attack'],
};
function natureModifier(nature, stat) {
  const p = NATURE_PAIRS[nature];
  if (!p) return 1;
  return stat === p[0] ? 1.1 : stat === p[1] ? 0.9 : 1;
}

// ---- 시드 / RNG ----
// FNV-1a 64bit over UTF-8 — 프로세스 간 안정(Swift PokemonProfileMigration.seed 와 bit-exact)
function seedHash(text) {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(String(text), 'utf8')) h = ((h ^ BigInt(b)) * 0x100000001b3n) & MASK;
  return h;
}

// splitmix64 — Swift ProfileRNG
function profileRng(seed) {
  let s = BigInt(seed) & MASK;
  let state = s === 0n ? 0x9e3779b97f4a7c15n : s;
  return () => {
    state = (state + 0x9e3779b97f4a7c15n) & MASK;
    let v = state;
    v = ((v ^ (v >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
    v = ((v ^ (v >> 27n)) * 0x94d049bb133111ebn) & MASK;
    return v ^ (v >> 31n);
  };
}

// ---- 프로필 ----
function generate(seed, { growthTokens = 0, instanceID = randomUUID() } = {}) {
  const next = profileRng(seed);
  const iv = () => Number(next() % 32n);
  const ivs = { hp: iv(), attack: iv(), defense: iv(), specialAttack: iv(), specialDefense: iv(), speed: iv() };
  return {
    instanceID, seed: (BigInt(seed) & MASK).toString(), gender: null, ivs,
    abilitySlot: null, abilityName: null, abilityIsHidden: false,
    level: 5, growthTokens: Math.max(0, growthTokens), moves: [],
  };
}

// 배틀 엔진에서 효과가 없거나 손해인 기술 이름 — companion 이 기술 데이터를 받아 채운다. 레벨업 기본 기술에서 뺀다
const UNUSABLE = new Set();

// 레벨업 습득 기술 (level <= level), 습득 레벨→이름 순. 쓸모없는 기술(UNUSABLE)은 빼서 그다음 기술이 들어온다
function levelUpMoves(details, level) {
  const best = new Map();
  for (const mv of details.moves || []) {
    if (UNUSABLE.has(mv.name)) continue;
    const ls = (mv.learnMethods || []).filter((m) => m.method === 'level-up' && m.level <= level).map((m) => m.level);
    if (!ls.length) continue;
    const at = Math.min(...ls);
    best.set(mv.name, Math.min(best.get(mv.name) ?? at, at));
  }
  return [...best].map(([name, learnedAtLevel]) => ({ name, learnedAtLevel }))
    .sort((a, b) => a.learnedAtLevel - b.learnedAtLevel || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// 종 데이터로 성별/특성/기술 채움 (이미 정해진 값은 유지). profile 을 직접 변경하고 반환.
function enrich(profile, details) {
  const next = profileRng(BigInt(profile.seed) ^ 0xa11b1e5d9eedn);
  if (profile.gender == null) {
    if (details.genderRate < 0) profile.gender = 'genderless';
    else profile.gender = Number(next() % 8n) < details.genderRate ? 'female' : 'male';
  }
  const bySlot = (a, b) => a.slot - b.slot;
  const abilities = details.abilities || [];
  const normal = abilities.filter((a) => !a.isHidden).sort(bySlot);
  const hidden = abilities.filter((a) => a.isHidden).sort(bySlot);
  if (profile.abilitySlot == null) {
    if (hidden.length && next() % 128n === 0n) { // 숨특은 의도적으로 희귀
      profile.abilitySlot = hidden[Number(next() % BigInt(hidden.length))].slot;
      profile.abilityIsHidden = true;
    } else if (normal.length) {
      profile.abilitySlot = normal[Number(next() % BigInt(normal.length))].slot;
      profile.abilityIsHidden = false;
    } else if (abilities.length) {
      const f = [...abilities].sort(bySlot)[0];
      profile.abilitySlot = f.slot; profile.abilityIsHidden = f.isHidden;
    }
  }
  const chosen = abilities.find((a) => a.slot === profile.abilitySlot && a.isHidden === profile.abilityIsHidden)
    || abilities.find((a) => a.slot === profile.abilitySlot) || normal[0] || hidden[0];
  profile.abilityName = chosen ? chosen.name : null;
  if (chosen) { profile.abilitySlot = chosen.slot; profile.abilityIsHidden = chosen.isHidden; }
  if (profile.movesCustomized !== true) profile.moves = levelUpMoves(details, profile.level).slice(-4);
  return profile;
}

// 이미 얻은 레벨은 되돌리지 않는다(high-water mark)
function advanceGrowth(profile, candidate, rarity) {
  profile.growthTokens = Math.min(MAX_TOKEN, Math.max(profile.growthTokens, Math.max(0, candidate)));
  const total = Math.max(1, GRADUATION_TOTAL[rarity]);
  const progress = Math.min(1, profile.growthTokens / total);
  profile.level = Math.min(100, Math.max(profile.level, Math.max(5, 5 + Math.floor(progress * 95))));
  return profile;
}
const applyGrowth = (profile, delta, rarity) => advanceGrowth(profile, profile.growthTokens + Math.max(0, delta), rarity);

function sanitize(profile) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
  profile.level = clamp(profile.level, 5, 100);
  profile.growthTokens = clamp(profile.growthTokens, 0, MAX_TOKEN);
  for (const k of ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed']) profile.ivs[k] = clamp(profile.ivs[k], 0, 31);
  profile.moves = (profile.moves || []).slice(0, 4).map((m) => ({ name: String(m.name).slice(0, 80), learnedAtLevel: clamp(m.learnedAtLevel, 0, 100) }));
  if (!profile.instanceID) profile.instanceID = randomUUID();
  return profile;
}

// ---- 능력치 ----
const STAT_ORDER = ['hp', 'attack', 'defense', 'special-attack', 'special-defense', 'speed'];
const SHEDINJA = 292;
const IV_KEY = { hp: 'hp', attack: 'attack', defense: 'defense', 'special-attack': 'specialAttack', 'special-defense': 'specialDefense', speed: 'speed' };

function computeStats(details, profile, nature) {
  const out = [];
  for (const name of STAT_ORDER) {
    const base = details.baseStats[name];
    if (base == null) continue;
    const iv = profile.ivs[IV_KEY[name]] ?? 0;
    const lv = profile.level;
    let value;
    if (name === 'hp') value = details.speciesID === SHEDINJA ? 1 : Math.floor(((2 * base + iv) * lv) / 100) + lv + 10;
    else value = Math.floor((Math.floor(((2 * base + iv) * lv) / 100) + 5) * (nature ? natureModifier(nature, name) : 1));
    out.push({ name, base, iv, value });
  }
  return out;
}

// ---- 배틀 카드 (CompanionStore+Battle.swift makeCard) ----
// 카드에 실릴 기술 이름 — 저장된 기술이 없으면 레벨업 기본 4기술. 호출부가 이 이름으로 moveData 를 가져온다.
function cardMoveNames(details, profile) {
  const names = profile.moves && profile.moves.length ? profile.moves.map((m) => m.name) : levelUpMoves(details, profile.level).slice(-4).map((m) => m.name);
  return names.slice(0, 4);
}

// moveData: MoveData[](cardMoveNames 순서) 또는 {name: MoveData}.
// opts.megaID 가 있으면 opts.megaDetails(메가 폼 pokemon details)의 타입·종족값을 쓰고 기술은 원종 그대로.
function battleCard(details, profile, moveData, { megaID = null, megaDetails = null, shiny = false, nature = null } = {}) {
  let src = details;
  if (megaID != null) {
    if (!megaDetails) throw new Error('battleCard: megaID requires megaDetails');
    src = megaDetails;
  }
  const names = cardMoveNames(details, profile);
  const moves = Array.isArray(moveData) ? moveData.slice(0, 4) : names.map((n) => moveData[n]).filter(Boolean);
  const stats = Object.fromEntries(computeStats(src, profile, nature).map((s) => [s.name, s.value]));
  const override = profile.statOverride && typeof profile.statOverride === 'object' ? profile.statOverride : null;
  const ovKey = {
    hp: 'hp', attack: 'attack', defense: 'defense',
    'special-attack': 'specialAttack', 'special-defense': 'specialDefense', speed: 'speed',
  };
  // 치트 보정도 Patchbay 와 같은 상한(999)까지만 — 넘으면 Patchbay 상대가 카드를 거부한다(isValidCard).
  const STAT_CAP = 999;
  const stat = (k) => {
    const o = override?.[ovKey[k]];
    if (Number.isFinite(o)) return Math.min(STAT_CAP, Math.max(1, Math.floor(o)));
    return Math.min(999, Math.max(1, stats[k] ?? 1));
  };
  return {
    speciesID: details.speciesID, spriteID: megaID ?? details.speciesID, shiny: !!shiny, level: profile.level,
    types: [...src.types], hp: stat('hp'), attack: stat('attack'), defense: stat('defense'),
    specialAttack: stat('special-attack'), specialDefense: stat('special-defense'), speed: stat('speed'), moves,
  };
}

export {
  MAX_TOKEN, RARITY_RANK, GRADUATION_TOTAL, CAPTURE_RATE_CEILING, NATURES,
  graduationTotal, rarityIncludes, rarityFrom, phaseThreshold, natureModifier,
  seedHash, profileRng, generate, levelUpMoves, UNUSABLE, enrich, advanceGrowth, applyGrowth, sanitize,
  computeStats, cardMoveNames, battleCard,
};
