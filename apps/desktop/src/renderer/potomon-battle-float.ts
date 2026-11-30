// 대전 전용 플로트 창 — 허브(pt-win)와 따로 보드 위에 뜬다.
// 제목 줄 드래그·가장자리 리사이즈·포커스 규칙은 허브 창과 같다.

export type BattleWindow = {
  open(): void;
  close(): void;
  isOpen(): boolean;
  setTitle(text: string): void;
  el(): HTMLElement;
  getRect(): { x: number; y: number; w: number; h: number };
  /** 위치·크기 변경 후 (연결선 갱신용) */
  onLayout(cb: () => void): () => void;
  body(): HTMLElement;
};

type Rect = { x: number; y: number; w: number; h: number };
const KEY = "potomon.battle.window.board.v1";
const MIN_W = 380;
const MIN_H = 320;
const GRIPS = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;

function readRect(): Rect | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (r && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v))) return r as Rect;
  } catch { /* ignore */ }
  return null;
}
function saveRect(r: Rect) {
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* ignore */ }
}

export function createPotomonBattleWindow(opts: {
  host?: () => HTMLElement | null;
  raise?: (el: HTMLElement) => void;
  onFocus?: () => void;
  onClose?: () => void;
  /** 허브 창 오른쪽 기본 위치 */
  defaultBeside?: () => Rect | null;
}): BattleWindow {
  const surface = opts.host?.() ?? null;
  const hosted = !!surface;

  const win = document.createElement("div");
  win.className = hosted
    ? "pt-win pt-battle-win pt-win-hosted board-card hidden"
    : "pt-win pt-battle-win hidden";
  win.setAttribute("role", "dialog");
  win.setAttribute("aria-label", "포켓몬 대전");

  const head = document.createElement("div");
  head.className = "pt-win-head";
  const title = document.createElement("strong");
  title.className = "pt-win-title";
  title.textContent = "대전";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "pt-win-close";
  closeBtn.setAttribute("aria-label", "대전 창 닫기");
  closeBtn.textContent = "닫기";
  head.append(title, closeBtn);

  const body = document.createElement("div");
  body.className = "pt-win-body pt-battle-body";
  win.append(head, body);
  for (const dir of GRIPS) {
    const g = document.createElement("div");
    g.className = `pt-win-grip ${dir}`;
    g.dataset.dir = dir;
    win.append(g);
  }
  (surface ?? document.body).append(win);

  const layoutListeners = new Set<() => void>();
  const notifyLayout = () => { for (const cb of layoutListeners) cb(); };

  const surfaceScale = (): number => {
    if (!surface) return 1;
    const r = surface.getBoundingClientRect();
    return r.width / (surface.offsetWidth || r.width || 1) || 1;
  };
  const visibleWorld = () => {
    if (!surface) return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    const s = surfaceScale();
    const sr = surface.getBoundingClientRect();
    const vr = (surface.parentElement ?? surface).getBoundingClientRect();
    return { x: (vr.left - sr.left) / s, y: (vr.top - sr.top) / s, w: vr.width / s, h: vr.height / s };
  };
  const defaults = (): Rect => {
    const beside = opts.defaultBeside?.();
    if (beside) {
      return {
        x: beside.x + beside.w + 28,
        y: beside.y,
        w: Math.max(MIN_W, 480),
        h: Math.max(MIN_H, Math.min(beside.h, 560)),
      };
    }
    const v = visibleWorld();
    const w = Math.min(520, Math.max(MIN_W, v.w * 0.4));
    const h = Math.min(560, Math.max(MIN_H, v.h - 48));
    return { x: v.x + 24, y: v.y + 48, w, h };
  };
  const clampRect = (r: Rect): Rect => {
    const w = Math.max(r.w, MIN_W);
    const h = Math.max(r.h, MIN_H);
    if (hosted) return { x: r.x, y: r.y, w, h };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = Math.min(w, vw - 16);
    const ch = Math.min(h, vh - 16);
    return {
      x: Math.min(Math.max(8, r.x), vw - cw - 8),
      y: Math.min(Math.max(8, r.y), vh - 40),
      w: cw,
      h: ch,
    };
  };

  let rect = clampRect(readRect() ?? defaults());
  let open = false;

  const applyRect = () => {
    const c = clampRect(rect);
    win.style.left = `${c.x}px`;
    win.style.top = `${c.y}px`;
    win.style.width = `${c.w}px`;
    win.style.height = `${c.h}px`;
    notifyLayout();
  };
  applyRect();

  const raise = () => {
    if (hosted) opts.raise?.(win);
    else win.style.zIndex = "62";
  };

  function setOpen(on: boolean) {
    open = on;
    win.classList.toggle("hidden", !on);
    if (!on) notifyLayout();
  }

  let drag: { sx: number; sy: number; rx: number; ry: number; s: number } | null = null;
  const onDragMove = (e: PointerEvent) => {
    if (!drag) return;
    if (e.buttons === 0) { endDrag(); return; }
    rect = {
      ...rect,
      x: drag.rx + (e.clientX - drag.sx) / drag.s,
      y: drag.ry + (e.clientY - drag.sy) / drag.s,
    };
    applyRect();
  };
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("pointercancel", endDrag);
    rect = clampRect(rect);
    applyRect();
    saveRect(rect);
  };
  head.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    raise();
    drag = {
      sx: e.clientX, sy: e.clientY, rx: rect.x, ry: rect.y,
      s: hosted ? surfaceScale() : 1,
    };
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    e.preventDefault();
  });

  let grip: { dir: string; sx: number; sy: number; r: Rect; s: number } | null = null;
  const onGripMove = (e: PointerEvent) => {
    if (!grip) return;
    if (e.buttons === 0) { endGrip(); return; }
    const dx = (e.clientX - grip.sx) / grip.s;
    const dy = (e.clientY - grip.sy) / grip.s;
    const r = { ...grip.r };
    if (grip.dir.includes("e")) r.w = grip.r.w + dx;
    if (grip.dir.includes("s")) r.h = grip.r.h + dy;
    if (grip.dir.includes("w")) { r.w = grip.r.w - dx; r.x = grip.r.x + dx; }
    if (grip.dir.includes("n")) { r.h = grip.r.h - dy; r.y = grip.r.y + dy; }
    rect = clampRect(r);
    applyRect();
  };
  const endGrip = () => {
    if (!grip) return;
    grip = null;
    window.removeEventListener("pointermove", onGripMove);
    window.removeEventListener("pointerup", endGrip);
    window.removeEventListener("pointercancel", endGrip);
    saveRect(rect);
  };
  win.querySelectorAll<HTMLElement>(".pt-win-grip").forEach((g) => {
    g.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      raise();
      grip = {
        dir: g.dataset.dir!, sx: e.clientX, sy: e.clientY, r: { ...rect },
        s: hosted ? surfaceScale() : 1,
      };
      window.addEventListener("pointermove", onGripMove);
      window.addEventListener("pointerup", endGrip);
      window.addEventListener("pointercancel", endGrip);
      e.preventDefault();
      e.stopPropagation();
    });
  });

  win.addEventListener("pointerdown", () => raise(), true);
  document.addEventListener("pointerdown", (e) => {
    const inside = win.contains(e.target as Node);
    win.classList.toggle("is-focused", inside);
    if (inside) opts.onFocus?.();
  }, true);

  closeBtn.addEventListener("click", () => {
    setOpen(false);
    opts.onClose?.();
  });
  if (!hosted) window.addEventListener("resize", () => applyRect());

  return {
    open() {
      if (open) {
        raise();
        win.classList.add("is-focused");
        opts.onFocus?.();
        return;
      }
      if (!readRect()) {
        rect = clampRect(defaults());
      }
      setOpen(true);
      applyRect();
      raise();
      win.classList.add("is-focused");
      opts.onFocus?.();
    },
    close() { if (open) setOpen(false); },
    isOpen: () => open,
    setTitle(text: string) { title.textContent = text || "대전"; },
    el: () => win,
    getRect: () => ({ ...rect }),
    onLayout(cb) {
      layoutListeners.add(cb);
      return () => { layoutListeners.delete(cb); };
    },
    body: () => body,
  };
}
