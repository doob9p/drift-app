/**
 * Session crew: one small animated character per Claude card in the top strip.
 * The species is picked once per card (kept in localStorage) and the animation
 * follows the card's agent status.
 */

export type CrewState = "run" | "wait" | "done" | "err" | "idle";

export type CrewSession = {
  id: string;
  title: string;
  status: CrewState;
};

const KIND: Record<string, { b: string; s: string; h: string; name: string }> = {
  cat:   { b: '#f2a65a', s: '#c9772a', h: '#ffd5a6', name: '고양이' },
  ghost: { b: '#ece9ff', s: '#aaa3e6', h: '#ffffff', name: '유령' },
  bunny: { b: '#fbe3ea', s: '#dd98ae', h: '#ffffff', name: '토끼' },
  duck:  { b: '#ffd84d', s: '#d9a514', h: '#fff1a6', name: '오리' },
  robot: { b: '#9bb2cf', s: '#5f7a9c', h: '#cddbec', name: '로봇' },
  octo:  { b: '#b890f3', s: '#8156d0', h: '#dcc6ff', name: '문어' },
  bear:  { b: '#c98f5e', s: '#8f5d36', h: '#f1d3b0', name: '곰' },
  penguin: { b: '#44546b', s: '#2b3646', h: '#f4f7fb', name: '펭귄' },
  fox:   { b: '#d65f2e', s: '#9c3d14', h: '#ffe0c4', name: '여우' },
  frog:  { b: '#6fcf6a', s: '#3e9a3d', h: '#c9f2c4', name: '개구리' },
};
export const CREW_KINDS = ['cat', 'ghost', 'bunny', 'duck', 'robot', 'octo', 'bear', 'penguin', 'fox', 'frog'];
const PALS: Array<{ b: string; s: string; h: string } | null> = [null,
  { b: '#8fdcb8', s: '#3f9f78', h: '#d3f5e5' },
  { b: '#8ec5f5', s: '#4a86c4', h: '#d2e8fc' },
  { b: '#f59bb6', s: '#c75a7d', h: '#fcd3e0' },
  { b: '#aeb0ba', s: '#6a6b75', h: '#dfe0e6' }];
const EYE = 'var(--eye)';

function eyes(cx: number, y: number, gap: number): string {
  const lx = cx - gap, rx = cx + gap;
  const dot = (x: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${EYE}"/><circle cx="${x + r * .35}" cy="${y - r * .38}" r="${r * .32}" fill="#fff"/>`;
  const arcUp = (x: number) => `<path d="M${x - 2} ${y + .7}q2-3.2 4 0" stroke="${EYE}" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
  const arcDn = (x: number) => `<path d="M${x - 2} ${y - .2}q2 2.2 4 0" stroke="${EYE}" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
  const x = (px: number) => `<path d="M${px - 1.6} ${y - 1.6}l3.2 3.2M${px + 1.6} ${y - 1.6}l-3.2 3.2" stroke="${EYE}" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
  return `<g class="cr-s-run cr-look cr-tb">${dot(lx, 1.75)}${dot(rx, 1.75)}</g>
<g class="cr-s-wait">${dot(lx, 2.3)}${dot(rx, 2.3)}</g>
<g class="cr-s-done">${arcUp(lx)}${arcUp(rx)}</g>
<g class="cr-s-err">${x(lx)}${x(rx)}</g>
<g class="cr-s-idle">${arcDn(lx)}${arcDn(rx)}</g>`;
}
function mouth(cx: number, y: number, dy = 3.9): string {
  const my = y + dy;
  return `<path class="cr-s-run" d="M${cx - 1.2} ${my}h2.4" stroke="${EYE}" stroke-width="1.2" stroke-linecap="round"/>
<ellipse class="cr-s-wait" cx="${cx}" cy="${my + .3}" rx="1.1" ry="1.5" fill="${EYE}"/>
<path class="cr-s-done" d="M${cx - 2.2} ${my - .6}q2.2 2.8 4.4 0" stroke="${EYE}" stroke-width="1.3" fill="none" stroke-linecap="round"/>
<path class="cr-s-err" d="M${cx - 2.2} ${my + .4}q.75-1.4 1.45 0t1.45 0t1.45 0" stroke="${EYE}" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path class="cr-s-idle" d="M${cx - .9} ${my}h1.8" stroke="${EYE}" stroke-width="1.2" stroke-linecap="round"/>`;
}
function cheeks(cx: number, y: number, gap: number): string {
  const d = gap + 3.2, cy = y + 2.9;
  return `<ellipse cx="${cx - d}" cy="${cy}" rx="1.9" ry="1.2" fill="#ff7b98" opacity=".4"/><ellipse cx="${cx + d}" cy="${cy}" rx="1.9" ry="1.2" fill="#ff7b98" opacity=".4"/>`;
}
const face = (cx: number, y: number, gap: number, nomouth?: boolean, dy?: number): string => cheeks(cx, y, gap) + eyes(cx, y, gap) + (nomouth ? '' : mouth(cx, y, dy));

const badge = (): string => `
<g class="cr-s-wait cr-bdg cr-tb"><circle cx="26.6" cy="5.6" r="4.5" fill="#f0a22a"/><path d="M26.6 3.3v2.5M26.6 7.5v.1" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></g>
<g class="cr-s-done"><circle cx="26.6" cy="5.6" r="4.5" fill="#2fb57c"/><path d="M24.4 5.8l1.5 1.6 2.9-3.2" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <g transform="translate(4.6 6.4)"><path class="cr-sp cr-tb" d="M0-2.8.8-.8 2.8 0 .8.8 0 2.8-.8.8-2.8 0-.8-.8z" fill="#ffc83d"/></g><g transform="translate(28.4 15.2)"><path class="cr-sp cr-b cr-tb" d="M0-2.2.6-.6 2.2 0 .6.6 0 2.2-.6.6-2.2 0-.6-.6z" fill="#ffc83d"/></g></g>
<g class="cr-s-err"><circle cx="26.6" cy="5.6" r="4.5" fill="#e5484d"/><path d="M24.8 3.8l3.6 3.6M28.4 3.8l-3.6 3.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></g>
<g class="cr-s-idle"><text class="cr-zz cr-tb" x="24" y="9" font-size="7.5" font-weight="700" fill="var(--text-3)">z</text><text class="cr-zz cr-b cr-tb" x="20" y="5" font-size="5.5" font-weight="700" fill="var(--text-3)">z</text></g>`;

function body(kind: string, pi: number): string {
  const k = pi ? { ...KIND[kind], ...PALS[pi]! } : KIND[kind], st = `fill="${k.b}" stroke="${k.s}" stroke-width=".9" stroke-linejoin="round"`;
  const so = `fill="${k.s}"`;
  if (kind === 'cat') return `
<g class="cr-tail" style="transform-origin:25px 24px"><path d="M25 24q6.5-.5 4.6-8.6" stroke="${k.s}" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M25 24q6.5-.5 4.6-8.6" stroke="${k.b}" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>
<g class="cr-bd">
<path d="M6.2 15 7 4.8l7.2 5.8z" ${st}/><path d="M25.8 15 25 4.8l-7.2 5.8z" ${st}/>
<path d="M8.4 11.6 8.8 7.8l3 2.3z" fill="#f4a3ae"/><path d="M23.6 11.6 23.2 7.8l-3 2.3z" fill="#f4a3ae"/>
<ellipse cx="16" cy="19" rx="11" ry="9.2" ${st}/>
<ellipse cx="16" cy="25" rx="6" ry="3" fill="${k.h}" opacity=".45"/>
<ellipse cx="11.5" cy="28" rx="3.1" ry="1.7" ${st}/><ellipse cx="20.5" cy="28" rx="3.1" ry="1.7" ${st}/>
<path d="M3.6 20.5h4M3.9 23l3.6-1M28.4 20.5h-4M28.1 23l-3.6-1" stroke="${k.s}" stroke-width=".8" opacity=".75" stroke-linecap="round"/>
<path d="M15 18.8h2l-1 1.2z" fill="#e8808f"/>
${face(16, 16.2, 4.6, false, 5.3)}</g>`;
  if (kind === 'ghost') return `
<g class="cr-bd">
<g transform="rotate(22 4.8 20)"><ellipse class="cr-arm cr-tb" cx="4.8" cy="20" rx="2" ry="3.2" ${st}/></g>
<g transform="rotate(-22 27.2 20)"><ellipse class="cr-arm cr-tb" cx="27.2" cy="20" rx="2" ry="3.2" ${st}/></g>
<path d="M5 28V15a11 11 0 0 1 22 0v13l-3.7-2.9-3.6 2.9-3.7-2.9-3.7 2.9-3.6-2.9z" ${st}/>
<ellipse cx="11" cy="9.5" rx="3.2" ry="1.6" transform="rotate(-30 11 9.5)" fill="${k.h}" opacity=".9"/>
${face(16, 15.4, 4.4)}</g>`;
  if (kind === 'bunny') return `
<g class="cr-bd">
<g class="cr-earl" style="transform-origin:11.5px 13px"><ellipse cx="10.6" cy="7" rx="3.1" ry="7" transform="rotate(-6 10.6 7)" ${st}/><ellipse cx="10.6" cy="7.6" rx="1.4" ry="4.6" transform="rotate(-6 10.6 7.6)" fill="#f1a0b6"/></g>
<g class="cr-earr" style="transform-origin:20.5px 13px"><ellipse cx="21.4" cy="7" rx="3.1" ry="7" transform="rotate(6 21.4 7)" ${st}/><ellipse cx="21.4" cy="7.6" rx="1.4" ry="4.6" transform="rotate(6 21.4 7.6)" fill="#f1a0b6"/></g>
<circle cx="27.2" cy="25" r="2.6" fill="#fff" stroke="${k.s}" stroke-width=".9"/>
<ellipse cx="16" cy="20.6" rx="10.8" ry="8.6" ${st}/>
<ellipse cx="11.6" cy="28.2" rx="3" ry="1.6" ${st}/><ellipse cx="20.4" cy="28.2" rx="3" ry="1.6" ${st}/>
<path d="M15 19.5h2l-1 1.2z" fill="#e8808f"/>
${face(16, 16.8, 4.4, false, 5.3)}</g>`;
  if (kind === 'duck') return `
<g class="cr-bd">
<path d="M14.6 10.6q1.4-4.4 2.9-.6" stroke="${k.s}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
<g transform="rotate(14 5.6 21)"><ellipse class="cr-wl cr-tb" cx="5.6" cy="21" rx="2.6" ry="4.2" ${so}/></g>
<g transform="rotate(-14 26.4 21)"><ellipse class="cr-wr cr-tb" cx="26.4" cy="21" rx="2.6" ry="4.2" ${so}/></g>
<ellipse cx="16" cy="19.2" rx="11.2" ry="9" ${st}/>
<ellipse cx="16" cy="25.6" rx="6" ry="2.8" fill="${k.h}" opacity=".5"/>
<ellipse cx="11.6" cy="28.6" rx="3" ry="1.5" fill="#ff9a3c" stroke="#d9741c" stroke-width=".7"/><ellipse cx="20.4" cy="28.6" rx="3" ry="1.5" fill="#ff9a3c" stroke="#d9741c" stroke-width=".7"/>
${face(16, 16.2, 5.2, true)}
<ellipse cx="16" cy="20.6" rx="3.9" ry="2.2" fill="#ff9a3c" stroke="#d9741c" stroke-width=".8"/>
<path class="cr-s-wait" d="M12.2 20.6h7.6" stroke="#b85a10" stroke-width=".8"/><ellipse class="cr-s-wait" cx="16" cy="21.6" rx="2.4" ry="1.1" fill="#b85a10"/>
</g>`;
  if (kind === 'robot') {
    const glow: Record<string, string> = { run: '#5ee0ff', wait: '#ffbf47', done: '#5eea9f', err: '#ff6b6b', idle: '#6b7380' };
    const g = (s: string) => glow[s];
    const e = (cx: number, y: number, gap: number) => {
      const lx = cx - gap, rx = cx + gap;
      return `<g class="cr-s-run cr-look cr-tb"><rect x="${lx - 1.5}" y="${y - 1.9}" width="3" height="3.8" rx="1.2" fill="${g('run')}"/><rect x="${rx - 1.5}" y="${y - 1.9}" width="3" height="3.8" rx="1.2" fill="${g('run')}"/></g>
<g class="cr-s-wait"><rect x="${lx - 1.5}" y="${y - 3}" width="3" height="6" rx="1.4" fill="${g('wait')}"/><rect x="${rx - 1.5}" y="${y - 3}" width="3" height="6" rx="1.4" fill="${g('wait')}"/></g>
<g class="cr-s-done"><path d="M${lx - 2} ${y + 1}q2-3.4 4 0M${rx - 2} ${y + 1}q2-3.4 4 0" stroke="${g('done')}" stroke-width="1.6" fill="none" stroke-linecap="round"/><path d="M${cx - 2} ${y + 3.6}q2 1.8 4 0" stroke="${g('done')}" stroke-width="1.4" fill="none" stroke-linecap="round"/></g>
<g class="cr-s-err"><path d="M${lx - 1.7} ${y - 1.7}l3.4 3.4M${lx + 1.7} ${y - 1.7}l-3.4 3.4M${rx - 1.7} ${y - 1.7}l3.4 3.4M${rx + 1.7} ${y - 1.7}l-3.4 3.4" stroke="${g('err')}" stroke-width="1.6" stroke-linecap="round"/></g>
<g class="cr-s-idle"><path d="M${lx - 1.8} ${y}h3.6M${rx - 1.8} ${y}h3.6" stroke="${g('idle')}" stroke-width="1.6" stroke-linecap="round"/></g>`;
    };
    return `
<g class="cr-bd">
<path d="M16 9.4V4.6" stroke="${k.s}" stroke-width="1.6" stroke-linecap="round"/>
<circle class="cr-ant" cx="16" cy="3.6" r="2.1" fill="#5ee0ff"/>
<rect x="3.2" y="14" width="2.6" height="6.4" rx="1.2" fill="${k.s}"/><rect x="26.2" y="14" width="2.6" height="6.4" rx="1.2" fill="${k.s}"/>
<rect x="9" y="25" width="4.6" height="3.6" rx="1.2" ${st}/><rect x="18.4" y="25" width="4.6" height="3.6" rx="1.2" ${st}/>
<rect x="5" y="9.2" width="22" height="17" rx="5.6" ${st}/>
<rect x="7" y="10.6" width="7" height="1.3" rx=".65" fill="${k.h}" opacity=".8"/>
<rect x="8.4" y="12.6" width="15.2" height="10.6" rx="3.3" fill="#1c2128"/>
${e(16, 17.6, 4.2)}</g>`;
  }
  if (kind === 'bear') return `
<g class="cr-bd">
<g class="cr-earl" style="transform-origin:8px 10px"><circle cx="8" cy="8.2" r="3.8" ${st}/><circle cx="8" cy="8.4" r="1.9" fill="${k.s}" opacity=".55"/></g>
<g class="cr-earr" style="transform-origin:24px 10px"><circle cx="24" cy="8.2" r="3.8" ${st}/><circle cx="24" cy="8.4" r="1.9" fill="${k.s}" opacity=".55"/></g>
<ellipse cx="16" cy="19.4" rx="11.2" ry="9.6" ${st}/>
<ellipse cx="11.4" cy="28.2" rx="3.2" ry="1.7" ${st}/><ellipse cx="20.6" cy="28.2" rx="3.2" ry="1.7" ${st}/>
<ellipse cx="16" cy="21.4" rx="5" ry="3.7" fill="${k.h}"/>
<ellipse cx="16" cy="18.8" rx="1.7" ry="1.15" fill="#3a2a22"/>
${face(16, 15.4, 5, false, 6.2)}</g>`;
  if (kind === 'penguin') return `
<g class="cr-bd">
<g transform="rotate(14 6 20)"><ellipse class="cr-wl cr-tb" cx="5.8" cy="20.5" rx="2.4" ry="5" fill="${k.s}"/></g>
<g transform="rotate(-14 26 20)"><ellipse class="cr-wr cr-tb" cx="26.2" cy="20.5" rx="2.4" ry="5" fill="${k.s}"/></g>
<ellipse cx="11.4" cy="28.6" rx="3.2" ry="1.5" fill="#ff9a3c" stroke="#d9741c" stroke-width=".7"/><ellipse cx="20.6" cy="28.6" rx="3.2" ry="1.5" fill="#ff9a3c" stroke="#d9741c" stroke-width=".7"/>
<ellipse cx="16" cy="18.4" rx="10.6" ry="10" ${st}/>
<ellipse cx="16" cy="21.8" rx="7" ry="6.6" fill="${k.h}"/>
<ellipse cx="16" cy="15.8" rx="8" ry="5.4" fill="${k.h}"/>
${face(16, 15.2, 4.4, true)}
<path d="M13.8 18.3q2.2-1.3 4.4 0l-2.2 2.4z" fill="#ff9a3c" stroke="#d9741c" stroke-width=".7" stroke-linejoin="round"/></g>`;
  if (kind === 'fox') return `
<g class="cr-tail" style="transform-origin:25px 24px"><path d="M24 25.5q9.4-1 5.6-11.4-5.2 2.6-5.6 11.4z" ${st}/><path d="M29.6 14.1q-1.9.6-3.4 1.9l1.3 2.7q2.2-1.3 2.1-4.6z" fill="#fff"/></g>
<g class="cr-bd">
<path d="M6 15 6.6 3.6l8 6.6z" ${st}/><path d="M26 15l-.6-11.4-8 6.6z" ${st}/>
<path d="M8.2 11 8.5 7l3.4 2.8z" fill="#3a2a22" opacity=".85"/><path d="M23.8 11 23.5 7l-3.4 2.8z" fill="#3a2a22" opacity=".85"/>
<ellipse cx="16" cy="19" rx="11" ry="9.2" ${st}/>
<path d="M5.4 20.4q10.6 9.6 21.2 0-3.9-4.8-10.6-4.8T5.4 20.4z" fill="#fff"/>
<ellipse cx="11.5" cy="28.2" rx="3.1" ry="1.7" ${st}/><ellipse cx="20.5" cy="28.2" rx="3.1" ry="1.7" ${st}/>
<ellipse cx="16" cy="19.2" rx="1.5" ry="1" fill="#3a2a22"/>
${face(16, 15.6, 4.6, false, 5.9)}</g>`;
  if (kind === 'frog') return `
<g class="cr-bd">
<ellipse cx="7.8" cy="28.3" rx="4.4" ry="1.7" ${st}/><ellipse cx="24.2" cy="28.3" rx="4.4" ry="1.7" ${st}/>
<ellipse cx="16" cy="20.4" rx="12" ry="8.6" ${st}/>
<ellipse cx="16" cy="24.6" rx="7.4" ry="3.7" fill="${k.h}" opacity=".7"/>
<circle cx="10.2" cy="11.6" r="4.5" ${st}/><circle cx="21.8" cy="11.6" r="4.5" ${st}/>
${face(16, 11.4, 5.8, false, 6.6)}</g>`;
  /* octo */ return `
<g class="cr-bd">
<g class="cr-tn cr-t1" style="transform-origin:9px 21px"><path d="M9 21q-3.4 3-1.6 7.2" stroke="${k.s}" stroke-width="4.4" fill="none" stroke-linecap="round"/><path d="M9 21q-3.4 3-1.6 7.2" stroke="${k.b}" stroke-width="3" fill="none" stroke-linecap="round"/></g>
<g class="cr-tn cr-t2" style="transform-origin:13px 22px"><path d="M13 22.4q-1 3.2.2 6.4" stroke="${k.s}" stroke-width="4.4" fill="none" stroke-linecap="round"/><path d="M13 22.4q-1 3.2.2 6.4" stroke="${k.b}" stroke-width="3" fill="none" stroke-linecap="round"/></g>
<g class="cr-tn cr-t3" style="transform-origin:19px 22px"><path d="M19 22.4q1 3.2-.2 6.4" stroke="${k.s}" stroke-width="4.4" fill="none" stroke-linecap="round"/><path d="M19 22.4q1 3.2-.2 6.4" stroke="${k.b}" stroke-width="3" fill="none" stroke-linecap="round"/></g>
<g class="cr-tn cr-t4" style="transform-origin:23px 21px"><path d="M23 21q3.4 3 1.6 7.2" stroke="${k.s}" stroke-width="4.4" fill="none" stroke-linecap="round"/><path d="M23 21q3.4 3 1.6 7.2" stroke="${k.b}" stroke-width="3" fill="none" stroke-linecap="round"/></g>
<path d="M5 17a11 10.4 0 0 1 22 0c0 5-4.2 8.6-11 8.6S5 22 5 17z" ${st}/>
<circle cx="9.6" cy="11.2" r="1.3" fill="${k.h}" opacity=".8"/><circle cx="12.8" cy="8.8" r=".8" fill="${k.h}" opacity=".8"/>
${face(16, 16.4, 4.6)}</g>`;
}
export const crewSvg = (kind: string, state: CrewState, pi = 0): string => `<svg viewBox="0 0 32 32" aria-hidden="true">${body(kind, pi)}${badge()}</svg>`;


const LOOKS_KEY = "drift.crew.looks";
const MAX_SHOWN = 8;
/** A finished session settles back to "idle" after this long. */
const DONE_SETTLE_MS = 10_000;

type Look = { kind: number; pal: number };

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
    /* storage unavailable: looks just reshuffle next launch */
  }
}

/**
 * Give each card a species that no other open card uses. Kinds are used up
 * first, then the next colour variant starts over from the first kind.
 */
function assignLooks(ids: string[]): Record<string, Look> {
  const stored = loadLooks();
  const next: Record<string, Look> = {};
  const used = new Set<string>();
  for (const id of ids) {
    const s = stored[id];
    if (s && s.kind < CREW_KINDS.length && s.pal < PALS.length) {
      next[id] = s;
      used.add(`${s.pal}:${s.kind}`);
    }
  }
  for (const id of ids) {
    if (next[id]) continue;
    let pick: Look | null = null;
    for (let pal = 0; pal < PALS.length && !pick; pal++) {
      for (let kind = 0; kind < CREW_KINDS.length; kind++) {
        if (!used.has(`${pal}:${kind}`)) {
          pick = { kind, pal };
          break;
        }
      }
    }
    // Every combination is taken (50+ sessions): start over.
    next[id] = pick ?? { kind: ids.indexOf(id) % CREW_KINDS.length, pal: 0 };
    used.add(`${next[id].pal}:${next[id].kind}`);
  }
  if (ids.length) saveLooks(next);
  return next;
}

export function mountCrew(
  el: HTMLElement,
  opts: {
    getSessions: () => CrewSession[];
    onSelect: (id: string) => void;
    label: (s: CrewSession) => string;
    moreLabel: (n: number) => string;
  }
): { refresh: () => void } {
  const doneSince = new Map<string, number>();
  const buttons = new Map<string, HTMLButtonElement>();
  const looksShown = new Map<string, string>();
  const more = document.createElement("span");
  more.className = "crew-more";
  more.hidden = true;
  let timer: number | undefined;

  el.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-crew-id]");
    if (btn?.dataset.crewId) opts.onSelect(btn.dataset.crewId);
  });

  function refresh(): void {
    if (timer != null) window.clearTimeout(timer);
    timer = undefined;
    const sessions = opts.getSessions();
    const now = Date.now();
    let nextSettle = Infinity;
    const eff = sessions.map((s) => {
      if (s.status !== "done") {
        doneSince.delete(s.id);
        return s;
      }
      const since = doneSince.get(s.id) ?? now;
      doneSince.set(s.id, since);
      const left = since + DONE_SETTLE_MS - now;
      if (left > 0) {
        nextSettle = Math.min(nextSettle, left);
        return s;
      }
      return { ...s, status: "idle" as CrewState };
    });
    if (nextSettle < Infinity) timer = window.setTimeout(refresh, nextSettle + 20);

    const looks = assignLooks(eff.map((s) => s.id));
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
      const key = `${look.kind}:${look.pal}`;
      if (looksShown.get(s.id) !== key) {
        looksShown.set(s.id, key);
        ch.innerHTML = crewSvg(CREW_KINDS[look.kind], "idle", look.pal);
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
