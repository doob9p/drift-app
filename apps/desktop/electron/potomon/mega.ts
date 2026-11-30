// @ts-nocheck — Patchbay(potomon/*.js)에서 옮긴 순수 로직. 동작은 원본과 같고 모듈 형식만 ESM 으로 바꿨다.
// 메가진화 — Swift MegaEvolution.swift 포팅. 종 id → 메가 pokemon id 목록(X/Y 는 시드로 선택).

const table = {
  3: [10033], 6: [10034, 10035], 9: [10036], 15: [10090], 18: [10073], 36: [10278],
  65: [10037], 71: [10279], 80: [10071], 94: [10038], 115: [10039], 121: [10280],
  127: [10040], 130: [10041], 142: [10042], 149: [10281], 150: [10043, 10044], 154: [10282],
  160: [10283], 181: [10045], 208: [10072], 212: [10046], 214: [10047], 227: [10284],
  229: [10048], 248: [10049], 254: [10065], 257: [10050], 260: [10064], 282: [10051],
  302: [10066], 303: [10052], 306: [10053], 308: [10054], 310: [10055], 319: [10070],
  323: [10087], 334: [10067], 354: [10056], 359: [10057], 362: [10074], 373: [10089],
  376: [10076], 380: [10062], 381: [10063], 384: [10079], 428: [10088], 445: [10058],
  448: [10059], 460: [10060], 475: [10068], 478: [10285], 500: [10286], 531: [10069],
};

// 메가 id → 종 id 역방향 맵
const megaToSpecies = new Map();
for (const [species, megas] of Object.entries(table)) for (const m of megas) megaToSpecies.set(m, Number(species));

const isMega = (pokemonID) => megaToSpecies.has(pokemonID);
// Swift: speciesID(ofMega:) — 없으면 null
const speciesIDOfMega = (pokemonID) => megaToSpecies.get(pokemonID) ?? null;

// 개체 시드(UInt64: BigInt / 십진 문자열 / 안전한 정수 number)로 메가 폼 하나를 결정. 메가 없는 종은 null.
function megaID(speciesID, seed) {
  const megas = table[speciesID];
  if (!megas || megas.length === 0) return null;
  const s = BigInt.asUintN(64, BigInt(seed));
  return megas[Number(s % BigInt(megas.length))];
}

// 표시 접미사 — ' Mega' / ' Mega X' / ' Mega Y'
function suffix(pokemonID) {
  const species = megaToSpecies.get(pokemonID);
  const megas = species == null ? null : table[species];
  if (!megas) return '';
  if (megas.length <= 1) return ' Mega';
  return megas.indexOf(pokemonID) === 0 ? ' Mega X' : ' Mega Y';
}

export { table, isMega, speciesIDOfMega, megaID, suffix };
