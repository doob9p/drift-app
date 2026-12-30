// send_to_inbox 로 사람에게 보낼 때: 말한 이름("민균님")을 접속자에 맞춰 선택 창의 초깃값을 만든다.

export type NameMatch = {
  /** 한 사람으로 좁혀진 이름 → 미리 체크 */
  preselected: string[];
  /** 여러 명이 걸린 이름 → 맨 위에 올리고 체크는 하지 않는다 */
  candidates: string[];
  missing: string[];
  ambiguous: string[];
};

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
/** "홍길동(AOS)" → "홍길동" */
const bare = (s: string) => norm(s.replace(/[([（].*$/, ""));

export function matchPeople(wanted: string[], people: Array<{ id: string; name: string }>): NameMatch {
  const out: NameMatch = { preselected: [], candidates: [], missing: [], ambiguous: [] };
  for (const raw of wanted) {
    const q = norm(raw).replace(/(님|씨)$/, "");
    if (!q) continue;
    // 가장 정확하게 맞는 단계에서 멈춘다
    const tiers = [
      people.filter((p) => norm(p.name) === norm(raw)),
      people.filter((p) => bare(p.name) === q),
      people.filter((p) => q.length >= 2 && bare(p.name).includes(q)),
    ];
    const hit = tiers.find((t) => t.length) ?? [];
    if (hit.length === 1) out.preselected.push(hit[0].id);
    else if (hit.length) { out.candidates.push(...hit.map((p) => p.id)); out.ambiguous.push(raw); }
    else out.missing.push(raw);
  }
  return out;
}
