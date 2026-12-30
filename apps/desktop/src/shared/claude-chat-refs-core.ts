/**
 * References Drift types into a prompt (a dropped PDF, spreadsheet or web card, a picked
 * passage, an inbox brief). The CLI gets the text as it is; the chat view shows each as a chip.
 */
export type ChatRef = {
  raw: string;
  kind: "pdf" | "web" | "brief" | "sheet";
  label: string;
  /** Board card it came from, when the text names one. */
  cardId?: string;
  page?: number;
  quote?: string;
  /** Inbox brief: who sent it, the channels it came from, and what it says. */
  from?: string;
  channels?: string;
  body?: string;
};

/** An inbox brief with where it came from, so the chat view can fold it into one card. */
export function wrapBrief(title: string, from: string, channels: string, body: string): string {
  const attr = (s: string) => s.replace(/["\r\n]+/g, " ").trim();
  return `[drift-brief "${attr(title)}" "${attr(from)}" "${attr(channels)}"]\n${body}\n[/drift-brief]`;
}

type Rule = { re: RegExp; read: (m: RegExpMatchArray) => Omit<ChatRef, "raw"> };

const RULES: Rule[] = [
  // Ahead of the rest: what a brief quotes inside itself stays part of it.
  {
    re: /\[drift-brief "([^"\r\n]*)" "([^"\r\n]*)" "([^"\r\n]*)"\](?:\r\n?|\n)([\s\S]*?)(?:\r\n?|\n)\[\/drift-brief\]/g,
    read: (m) => ({
      kind: "brief",
      label: m[1]!,
      from: m[2]!,
      channels: m[3]!,
      body: m[4]!.replace(/\r\n?/g, "\n"),
    }),
  },
  // A whole PDF. Older messages carry a p.N: it was only where the viewer stood.
  {
    re: /\[pdf(?::([\w-]+))? "([^"\n]*)" "[^"\n]*"(?: p\.\d+)?\]/g,
    read: (m) => ({ kind: "pdf", label: m[2]!, ...(m[1] ? { cardId: m[1] } : {}) }),
  },
  // A spreadsheet, with the tab that was showing when one was picked.
  {
    re: /\[sheet(?::([\w-]+))? "([^"\n]*)" "[^"\n]*"(?: "([^"\n]*)")?\]/g,
    read: (m) => ({ kind: "sheet", label: m[3] ? `${m[2]!} · ${m[3]}` : m[2]!, ...(m[1] ? { cardId: m[1] } : {}) }),
  },
  {
    re: /\[web:([\w-]+) "([^"\n]*)" (\S+?)\]/g,
    read: (m) => ({ kind: "web", label: m[2] || m[3]!, cardId: m[1]! }),
  },
  // A picked passage: "…" (title p.3)
  {
    re: /"([^"\n]{1,1500})" \(([^\n]+?) p\.(\d+)\)/g,
    read: (m) => ({ kind: "pdf", label: m[2]!, page: Number(m[3]), quote: m[1]! }),
  },
  // A picked area (board.pdf.areaRef, ko / en); the picture travels beside it.
  {
    re: /\[([^[\]\n]+?) (\d+)페이지 선택 영역 — pdf_view로 확인\]/g,
    read: (m) => ({ kind: "pdf", label: m[1]!, page: Number(m[2]) }),
  },
  {
    re: /\[selected area on ([^[\]\n]+?) p\.(\d+) — see pdf_view\]/g,
    read: (m) => ({ kind: "pdf", label: m[1]!, page: Number(m[2]) }),
  },
];

export function splitRefs(text: string): { text: string; refs: ChatRef[] } {
  const found = RULES.flatMap(({ re, read }) =>
    [...text.matchAll(re)].map((m) => ({ at: m.index!, ref: { raw: m[0], ...read(m) } }))
  ).sort((a, b) => a.at - b.at);
  if (!found.length) return { text, refs: [] };
  let rest = "";
  let end = 0;
  const refs: ChatRef[] = [];
  for (const { at, ref } of found) {
    if (at < end) continue;
    rest += text.slice(end, at);
    end = at + ref.raw.length;
    // The space that separated the reference from what follows goes with it.
    if (text[end] === " ") end++;
    refs.push(ref);
  }
  return { text: (rest + text.slice(end)).trim(), refs };
}
