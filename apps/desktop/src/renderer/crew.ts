/**
 * Session crew: one small animated character per agent card in the top strip.
 * The character follows the card's agent (Claude · Codex · Gemini); several
 * cards of one agent wear different accessories (kept per card in
 * localStorage). The animation follows the card's agent status.
 */
import { MASCOT_VARIANTS, mascotSvg, type MascotAgent } from "./agent-mascot";

export type CrewState = "run" | "wait" | "done" | "err" | "idle";

export type CrewSession = {
  id: string;
  title: string;
  status: CrewState;
  agent: MascotAgent;
};

const LOOKS_KEY = "drift.crew.mascots";
const MAX_SHOWN = 8;

type Look = { agent: MascotAgent; variant: number };

function loadLooks(): Record<string, Look> {
  try {
    const raw = localStorage.getItem(LOOKS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Look>) : {};
  } catch {
    return {};
  }
}

function saveLooks(looks: Record<string, Look>): void {
  try {
    localStorage.setItem(LOOKS_KEY, JSON.stringify(looks));
  } catch {
    /* storage unavailable: accessories just reshuffle next launch */
  }
}

/**
 * Give each card an accessory no other open card of the same agent wears:
 * the first card of an agent is plain, the next gets a hat, and so on.
 */
export function assignLooks(
  sessions: Array<{ id: string; agent: MascotAgent }>,
  stored: Record<string, Look> = loadLooks()
): Record<string, Look> {
  const next: Record<string, Look> = {};
  const used = new Set<string>();
  for (const s of sessions) {
    const prev = stored[s.id];
    if (prev && prev.agent === s.agent && prev.variant < MASCOT_VARIANTS[s.agent].length) {
      const key = `${s.agent}:${prev.variant}`;
      if (!used.has(key)) {
        next[s.id] = prev;
        used.add(key);
      }
    }
  }
  for (const s of sessions) {
    if (next[s.id]) continue;
    const count = MASCOT_VARIANTS[s.agent].length;
    let variant = 0;
    while (variant < count && used.has(`${s.agent}:${variant}`)) variant++;
    // More cards than accessories: start over.
    if (variant >= count) variant = sessions.filter((x) => x.agent === s.agent).indexOf(s) % count;
    next[s.id] = { agent: s.agent, variant };
    used.add(`${s.agent}:${variant}`);
  }
  return next;
}

/** What each card wears, for the phone to draw the same character. */
export function accessoriesOf(looks: Record<string, Look>): Record<string, string> {
  return Object.fromEntries(Object.entries(looks).map(([id, l]) => [id, MASCOT_VARIANTS[l.agent][l.variant] ?? ""]));
}

export function mountCrew(
  el: HTMLElement,
  opts: {
    getSessions: () => CrewSession[];
    onSelect: (id: string) => void;
    label: (s: CrewSession) => string;
    moreLabel: (n: number) => string;
    /** Called when a card's accessory changes. */
    onLooks?: (accessories: Record<string, string>) => void;
  }
): { refresh: () => void } {
  const buttons = new Map<string, HTMLButtonElement>();
  const looksShown = new Map<string, string>();
  let sent = "";
  const more = document.createElement("span");
  more.className = "crew-more";
  more.hidden = true;

  el.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-crew-id]");
    if (btn?.dataset.crewId) opts.onSelect(btn.dataset.crewId);
  });

  function refresh(): void {
    const sessions = opts.getSessions();
    const eff = sessions;

    const looks = assignLooks(eff);
    if (eff.length) saveLooks(looks);
    const worn = accessoriesOf(looks);
    const key = JSON.stringify(worn);
    if (key !== sent) {
      sent = key;
      opts.onLooks?.(worn);
    }
    const shown = eff.slice(0, MAX_SHOWN);
    const keep = new Set(shown.map((s) => s.id));
    for (const [id, btn] of buttons) {
      if (!keep.has(id)) {
        btn.remove();
        buttons.delete(id);
        looksShown.delete(id);
      }
    }
    shown.forEach((s, i) => {
      let btn = buttons.get(s.id);
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "crew-btn";
        btn.dataset.crewId = s.id;
        btn.innerHTML = '<span class="crew-ch"></span>';
        buttons.set(s.id, btn);
      }
      const look = looks[s.id];
      const ch = btn.firstElementChild as HTMLElement;
      const key = `${look.agent}:${look.variant}`;
      if (looksShown.get(s.id) !== key) {
        looksShown.set(s.id, key);
        ch.innerHTML = mascotSvg(look.agent, MASCOT_VARIANTS[look.agent][look.variant]);
      }
      ch.dataset.s = s.status;
      btn.dataset.s = s.status;
      const text = opts.label(s);
      if (btn.title !== text) {
        btn.title = text;
        btn.setAttribute("aria-label", text);
      }
      if (el.children[i] !== btn) el.insertBefore(btn, el.children[i] ?? null);
    });
    const hidden = eff.slice(MAX_SHOWN);
    more.hidden = hidden.length === 0;
    if (hidden.length) {
      more.textContent = `+${hidden.length}`;
      more.classList.toggle("is-attn", hidden.some((s) => s.status === "wait" || s.status === "err"));
      more.title = opts.moreLabel(hidden.length);
      el.append(more);
    } else {
      more.remove();
    }
  }
  return { refresh };
}
