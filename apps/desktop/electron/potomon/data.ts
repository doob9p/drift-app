// 게임 화면에서 쓰는 상수·표시용 이름표 (Patchbay potomon/ipc.js 에서 옮김)
import { MAX_PARTNERS, GYMS } from "./companion";

export const SCAN_INTERVAL_MS = 60_000;
export const CANDY_SHOW_MS = 45_000; // 안 누르면 사탕이 사라진다
export const PLAN_LATE_MS = 10 * 60_000; // 예약 시각보다 10분 넘게 늦으면 그 회차는 건너뛴다
export const DAY_MS = 24 * 60 * 60_000;
export const LANG = "ko";

export const EGG_LABEL: Record<string, string> = { null: "보통 알", uncommon: "희귀 알", rare: "레어 알" };
export const EGG_DESC: Record<string, string> = {
  null: "지금 포켓몬은 보관하고 새 알을 품어요.",
  uncommon: "지금 포켓몬은 보관하고 희귀 이상이 확정으로 나오는 알을 받아요.",
  rare: "지금 포켓몬은 보관하고 레어 이상이 확정으로 나오는 알을 받아요.",
};

// 가방·상점 아이템 — sprite = PokéAPI 아이템 스프라이트 이름(없으면 emoji)
export const ITEM_INFO: Record<string, { label: string; sprite: string | null; emoji: string; desc: string }> = {
  rareCandy: { label: "이상한 사탕", sprite: "rare-candy", emoji: "🍬", desc: "메인 포켓몬의 경험치를 5천만 올려 줘요. 여러 개를 한 번에 쓸 수 있어요." },
  mint: { label: "민트", sprite: null, emoji: "🌿", desc: "메인 포켓몬의 성격을 무작위로 바꿔 줘요." },
  shinyCharm: { label: "이로치 부적", sprite: "shiny-charm", emoji: "✨", desc: "갖고만 있어도 이로치가 태어날 확률이 올라가요(1/64 → 1/48). 한 번만 살 수 있어요." },
  technicalMachine: { label: "기술머신", sprite: "tm-normal", emoji: "💿", desc: "포켓몬이 배울 수 있는 기술 하나를 골라 가르쳐요." },
  moveReset: { label: "기술 리셋권", sprite: "heart-scale", emoji: "🔄", desc: "기술머신으로 넣은 기술을 지우고 기본 기술로 되돌려요." },
};
// 상점에서 팔지 않는 것(가진 사탕은 가방에서 그대로 쓴다)
export const NOT_SOLD = new Set(["rareCandy"]);

export const RARITY_KO: Record<string, string> = { common: "보통", uncommon: "희귀", rare: "레어", legendary: "전설" };
export const NATURE_KO: Record<string, string> = {
  hardy: "노력", lonely: "외로움", brave: "용감", adamant: "고집", naughty: "개구쟁이", bold: "대담", docile: "온순", relaxed: "무사태평",
  impish: "장난꾸러기", lax: "촐랑", timid: "겁쟁이", hasty: "성급", serious: "성실", jolly: "명랑", naive: "천진난만", modest: "조심", mild: "의젓",
  quiet: "냉정", bashful: "수줍음", rash: "덜렁", calm: "차분", gentle: "얌전", sassy: "건방", careful: "신중", quirky: "변덕",
};
export const TYPE_KO: Record<string, string> = {
  normal: "노말", fire: "불꽃", water: "물", electric: "전기", grass: "풀", ice: "얼음", fighting: "격투", poison: "독",
  ground: "땅", flying: "비행", psychic: "에스퍼", bug: "벌레", rock: "바위", ghost: "고스트", dragon: "드래곤",
  dark: "악", steel: "강철", fairy: "페어리",
};

export const rewardText = (r: Record<string, number>) =>
  `${Object.entries(r).map(([k, n]) => `${ITEM_INFO[k]?.label ?? k} ${n}개`).join(", ")} 받음`;
export const fmtTokens = (n: number) => (n >= 1e6 ? `${Math.round(n / 1e5) / 10}M` : String(n));

// 다른 사람이 보낸 PoTomon 요약(ptm:peek 답) — 상대 PC 가 만든 값이라 모양·범위·길이를 다듬는다
export function cleanPeek(r: any) {
  if (!r || r.error || !Array.isArray(r.party)) return { error: typeof r?.error === "string" ? r.error.slice(0, 200) : "정보를 받지 못했습니다" };
  const n = (v: unknown, max = 1e9) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v as number))) : 0);
  return {
    egg: r.egg === true, badges: n(r.badges, GYMS.length), championWins: n(r.championWins), wins: n(r.wins), losses: n(r.losses), dex: n(r.dex),
    party: r.party.slice(0, MAX_PARTNERS + 1).map((f: any) => ({
      name: String(f?.name ?? "?").slice(0, 30), spriteID: n(f?.spriteID, 99_999), shiny: f?.shiny === true,
      level: n(f?.level, 100), moves: (Array.isArray(f?.moves) ? f.moves : []).slice(0, 4).map((m: unknown) => String(m).slice(0, 40)),
    })),
  };
}

// 숨김 IP: 아래 IP 를 가진 PC 에서는 포켓몬 탭·보드 위젯·사탕·OS 알림·접속자 목록을 보이지 않는다 (Patchbay renderer.js 의 BATTLE_HIDDEN_IPS 와 같은 목록)
export const BATTLE_HIDDEN_IPS = ["192.168.0.2"];
