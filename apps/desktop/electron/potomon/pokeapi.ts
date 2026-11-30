// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 순수 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// PokeAPIClient 포팅(필요한 부분만): species / 진화 라인 / pokemon details / 기술 데이터 / 스프라이트 URL.
// 메모리 캐시 + (선택) 디스크 JSON 캐시. fetch·now 주입 가능(테스트는 네트워크 없이 가짜 fetch).

import * as fs from 'node:fs';
import * as path from 'node:path';
import { rarityFrom } from './profile';
import { isMega as megaIsMega } from './mega';

const API = 'https://pokeapi.co/api/v2';
const GRAPHQL = 'https://graphql.pokeapi.co/v1beta2';
const SPRITES = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites';
const MAX_SPECIES = 649; // Gen-V 애니메이션 스프라이트 상한 = 부화 후보 상한
const DITTO = 132; // 위장 리빌 전용 — 일반 부화 풀 제외
const TTL_MS = 30 * 86400 * 1000;
const PREFERRED_VERSION_GROUP = 'black-2-white-2';
const AILMENTS = new Set(['burn', 'poison', 'paralysis', 'sleep', 'freeze']);
const STAGED = new Set(['attack', 'defense', 'special-attack', 'special-defense', 'speed']);
const NAME_RE = /^[a-z0-9-]+$/;

const idFromURL = (url) => Number(String(url || '').split('/').filter(Boolean).pop()) || 0;
// SSRF 가드 — 서버가 준 URL 은 https + pokeapi.co 만 허용
function validatedChainURL(raw) {
  try { const u = new URL(raw); return u.protocol === 'https:' && u.host === 'pokeapi.co' ? u.href : null; } catch { return null; }
}

// 스프라이트 URL (SpriteLoader.spriteURL). 폼 없는 종 기준. 메가는 showdown GIF.
function spriteURL(id, { animated = false, shiny = false, back = false, isMega = false } = {}) {
  const dir = !animated ? '' : isMega ? 'other/showdown/' : 'versions/generation-v/black-white/animated/';
  return `${SPRITES}/pokemon/${dir}${back ? 'back/' : ''}${shiny ? 'shiny/' : ''}${id}.${animated ? 'gif' : 'png'}`;
}
const eggSpriteURL = () => `${SPRITES}/pokemon/egg.png`;
const itemSpriteURL = (name) => `${SPRITES}/items/${name}.png`;

// 다국어 이름 수집 (PokemonNameLocalization.collect)
function collectNames(entries) {
  const out = {};
  for (const e of entries || []) {
    const code = String(e.language.name).trim().toLowerCase().replace(/_/g, '-');
    const name = String(e.name).trim();
    if (code && name) out[code] = name;
  }
  return out;
}
// langCodes 우선순위 → 영어 폴백 (AppLanguage.resolveName). ko:['ko'] en:['en'] ja:['ja-hrkt','ja']
const LANG_CODES = { ko: ['ko'], en: ['en'], ja: ['ja-hrkt', 'ja'], es: ['es'], fr: ['fr'], pt: ['pt-br', 'pt'], de: ['de'], ru: ['ru'] };
function resolveName(byLang, lang = 'en') {
  const norm = {};
  for (const k of Object.keys(byLang || {}).sort()) { const v = String(byLang[k]).trim(); if (v) norm[k.toLowerCase().replace(/_/g, '-')] = v; }
  for (const c of [...(LANG_CODES[lang] || [lang]), 'en']) if (norm[c]) return norm[c];
  return null;
}

// 진화 트리: {speciesID, children}
const treeDepth = (n) => 1 + Math.max(0, ...n.children.map(treeDepth));
const treeNode = (n, id) => (n.speciesID === id ? n : n.children.map((c) => treeNode(c, id)).find(Boolean) || null);
const treeFinals = (n) => (n.children.length ? n.children.flatMap(treeFinals) : [n.speciesID]);
const treeIDs = (n) => [n.speciesID, ...n.children.flatMap(treeIDs)];

function createPokeAPI({ fetch: fetchFn = globalThis.fetch, cacheDir = null, now = Date.now, isMega = null, timeoutMs = 15000 } = {}) {
  const mem = { species: new Map(), lines: new Map(), details: new Map(), moves: new Map(), baseIndex: null };
  const megaCheck = (id) => (isMega || megaIsMega)(id);
  const hasAnimated = (id) => (id >= 1 && id <= MAX_SPECIES) || megaCheck(id);

  // 서비스에 애니메이션 에셋이 있는 종만 남긴 트리 (EvoNode.keepingAnimatedSprites)
  const keepAnimated = (n) => (hasAnimated(n.speciesID)
    ? { speciesID: n.speciesID, children: n.children.map(keepAnimated).filter(Boolean) } : null);

  async function http(url, init) {
    const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return res.json();
  }

  // ---- 디스크 캐시 (선택) ----
  const file = (...p) => path.join(cacheDir, ...p);
  function readCache(rel) {
    if (!cacheDir) return null;
    try { return JSON.parse(fs.readFileSync(file(rel), 'utf8')); } catch { return null; }
  }
  function writeCache(rel, value) {
    if (!cacheDir) return;
    try {
      fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
      const tmp = file(rel) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(value));
      fs.renameSync(tmp, file(rel));
    } catch { /* 캐시 실패는 무시 */ }
  }

  async function species(id) {
    if (mem.species.has(id)) return mem.species.get(id);
    const dto = await http(`${API}/pokemon-species/${id}`);
    mem.species.set(id, dto);
    return dto;
  }

  // 진화 라인: {baseID, tree, rarity, names:{id:{lang:name}}}
  async function line(baseID) {
    if (mem.lines.has(baseID)) return mem.lines.get(baseID);
    const sp = await species(baseID);
    const chainURL = validatedChainURL(sp.evolution_chain && sp.evolution_chain.url);
    if (!chainURL) throw new Error('invalid evolution_chain url');
    const chain = await http(chainURL);
    const toNode = (l) => ({ speciesID: idFromURL(l.species.url), children: (l.evolves_to || []).map(toNode) });
    const tree = toNode(chain.chain);
    const rarity = rarityFrom(sp.capture_rate, !!sp.is_legendary, !!sp.is_mythical);
    const names = {};
    for (const id of treeIDs(tree)) names[id] = collectNames((await species(id)).names);
    const l = { baseID, tree: keepAnimated(tree) || { speciesID: baseID, children: [] }, rarity, names };
    mem.lines.set(baseID, l);
    return l;
  }

  // 부화 후보 인덱스 [{id, captureRate}] — GraphQL 1쿼리, 디스크 30일 TTL, 오프라인이면 만료본 사용
  async function baseSpeciesIndex() {
    if (mem.baseIndex) return mem.baseIndex;
    const disk = readCache('base-index.json');
    if (disk && disk.entries && disk.entries.length && now() - disk.fetchedAt < TTL_MS) return (mem.baseIndex = disk.entries);
    try {
      const query = `{ pokemonspecies(where: {evolves_from_species_id: {_is_null: true}, id: {_lte: ${MAX_SPECIES}, _neq: ${DITTO}}}, order_by: {id: asc}) { id capture_rate } }`;
      const r = await http(GRAPHQL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
      const entries = r.data.pokemonspecies.map((x) => ({ id: x.id, captureRate: x.capture_rate }));
      if (!entries.length) throw new Error('empty base index');
      writeCache('base-index.json', { fetchedAt: now(), entries });
      return (mem.baseIndex = entries);
    } catch (e) {
      if (disk && disk.entries && disk.entries.length) return (mem.baseIndex = disk.entries);
      throw e;
    }
  }

  // REST 폴백 — 단일 종이 base 면 {id, captureRate}, 아니면 null
  async function baseSpecies(id) {
    if (id === DITTO) return null;
    const sp = await species(id);
    return sp.evolves_from_species ? null : { id, captureRate: sp.capture_rate };
  }

  // 기술 학습 목록 정규화 — 지원 버전 그룹만
  const normalizedMoves = (moves) => moves.map((m) => {
    const learnMethods = (m.version_group_details || [])
      .filter((r) => r.version_group.name === PREFERRED_VERSION_GROUP)
      .map((r) => ({ method: r.move_learn_method.name, level: r.level_learned_at }));
    return learnMethods.length ? { name: m.move.name, learnMethods } : null;
  }).filter(Boolean).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // 기본폼(또는 메가 variety) 전투 메타. 메모리 → 30일 디스크 → REST(오프라인이면 만료 디스크)
  async function pokemonDetails(id) {
    if (mem.details.has(id)) return mem.details.get(id);
    const rel = `pokemon-details-v1/${id}.json`;
    const disk = readCache(rel);
    if (disk && now() - disk.fetchedAt < TTL_MS) { mem.details.set(id, disk.details); return disk.details; }
    try {
      const dto = await http(`${API}/pokemon/${id}`);
      const spID = (dto.species && idFromURL(dto.species.url)) || id; // 메가(id≥10000)는 pokemon id ≠ species id
      const sp = await species(spID > 0 ? spID : id);
      const details = {
        speciesID: id, name: dto.name, height: dto.height, weight: dto.weight, baseExperience: dto.base_experience ?? null,
        genderRate: sp.gender_rate ?? -1,
        types: [...dto.types].sort((a, b) => a.slot - b.slot).map((t) => t.type.name),
        baseStats: Object.fromEntries(dto.stats.map((s) => [s.stat.name, s.base_stat])),
        abilities: dto.abilities.map((a) => ({ name: a.ability.name, slot: a.slot, isHidden: a.is_hidden })).sort((a, b) => a.slot - b.slot),
        moves: normalizedMoves(dto.moves),
      };
      mem.details.set(id, details);
      writeCache(rel, { fetchedAt: now(), details });
      return details;
    } catch (e) {
      if (disk) { mem.details.set(id, disk.details); return disk.details; }
      throw e;
    }
  }

  // PokéAPI 기술 → 배틀 수치 (MoveData). 부가효과가 없으면 키를 생략한다.
  function toMoveData(name, dto) {
    const mv = { name, type: dto.type.name, power: dto.power ?? null, accuracy: dto.accuracy ?? null,
      damageClass: (dto.damage_class && dto.damage_class.name) || 'status', priority: dto.priority ?? 0 };
    const meta = dto.meta;
    if (meta && meta.ailment && AILMENTS.has(meta.ailment.name)) { mv.ailment = meta.ailment.name; mv.ailmentChance = meta.ailment_chance ?? 0; }
    const changes = (dto.stat_changes || []).filter((r) => STAGED.has(r.stat.name)).map((r) => ({ stat: r.stat.name, change: r.change }));
    if (changes.length) {
      mv.statChanges = changes;
      mv.statChance = (meta && meta.stat_chance) ?? 0;
      const cat = meta && meta.category && meta.category.name;
      mv.statsOnUser = cat === 'damage-raise' ? true : cat === 'damage-lower' ? false
        : ['user', 'user-and-allies', 'users-field'].includes(dto.target && dto.target.name);
    }
    const nz = (v) => ((v ?? 0) === 0 ? undefined : v);
    const set = (k, v) => { if (v !== undefined && v !== null) mv[k] = v; };
    set('drain', nz(meta && meta.drain)); set('healing', nz(meta && meta.healing)); set('critRate', nz(meta && meta.crit_rate));
    set('flinchChance', nz(meta && meta.flinch_chance)); set('minHits', meta && meta.min_hits); set('maxHits', meta && meta.max_hits);
    return mv;
  }

  // 배틀용 기술 데이터. 메모리 → 디스크(만료 없음) → REST
  async function moveData(name) {
    if (mem.moves.has(name)) return mem.moves.get(name);
    if (!NAME_RE.test(name)) throw new Error(`invalid move name: ${name}`);
    const rel = `pokemon-moves-v2/${name}.json`;
    const disk = readCache(rel);
    if (disk) { mem.moves.set(name, disk); return disk; }
    const mv = toMoveData(name, await http(`${API}/move/${name}`));
    mem.moves.set(name, mv);
    writeCache(rel, mv);
    return mv;
  }

  // 기술 한국어 이름 {영문 slug: 한글} — GraphQL 1쿼리, 디스크 캐시(이름은 사실상 불변). 실패하면 빈 표(영문 그대로 표시).
  async function moveNamesKo() {
    if (mem.moveKo) return mem.moveKo;
    const disk = readCache('move-names-ko.json');
    if (disk && Object.keys(disk).length) return (mem.moveKo = disk);
    try {
      const query = '{ movename(where: {language: {name: {_eq: "ko"}}}) { name move { name } } }';
      const r = await http(GRAPHQL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
      const out = {};
      for (const x of r.data.movename) if (x.move && NAME_RE.test(x.move.name)) out[x.move.name] = String(x.name).slice(0, 40);
      if (!Object.keys(out).length) throw new Error('empty move names');
      writeCache('move-names-ko.json', out);
      return (mem.moveKo = out);
    } catch {
      return {};
    }
  }

  return { species, line, baseSpeciesIndex, baseSpecies, pokemonDetails, moveData, moveNamesKo, hasAnimated, spriteURL, eggSpriteURL, itemSpriteURL };
}

export {
  createPokeAPI, spriteURL, eggSpriteURL, itemSpriteURL, collectNames, resolveName, validatedChainURL, idFromURL,
  treeDepth, treeNode, treeFinals, treeIDs, MAX_SPECIES, DITTO,
};
