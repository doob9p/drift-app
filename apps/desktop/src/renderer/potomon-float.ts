// 포켓몬 허브 창: 보드 위에 떠 있는 창 (Patchbay 의 ptm-float 와 같은 방식).
// 보드의 카메라 면(surface) 안에 놓이므로 보드를 옮기거나 확대하면 함께 움직인다 = 그 자리에 머문다.
// 제목 줄을 잡고 옮기고, 가장자리·모서리를 잡아 크기를 바꾼다. 누르면 보드 카드와 같은 z 순서로 맨 위에 올라온다.
// 대전 UI는 별도 대전 플로트(potomon-battle-float)로 연다. 위치와 크기는 보드 좌표로 기억한다.

export type GameWindow = {
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  el(): HTMLElement;
  getRect(): { x: number; y: number; w: number; h: number };
  /** 위치·크기 변경 후 (대전 창 연결선 갱신용) */
  onLayout(cb: () => void): () => void;
};

type Rect = { x: number; y: number; w: number; h: number };
/** v9: v8보다 조금만 더 */
const KEY = "potomon.window.board.v9";
const MIN_W = 420;
const MIN_H = 480;
const DEF_W = 1000;
const DEF_H = 620;
const GRIPS = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;

function readRect(): Rect | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (r && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v))) return r as Rect;
  } catch { /* 저장 안 됨 */ }
  return null;
}
function saveRect(r: Rect) {
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* 무시 */ }
}

export function createPotomonWindow(opts: {
  mountBody: (el: HTMLElement) => void;
  onOpen?: () => void;
  onToggle?: (open: boolean) => void;
  /** 보드 카메라 면. 있으면 창을 그 안에 놓아 보드와 함께 움직이게 한다. */
  host?: () => HTMLElement | null;
  /** 보드의 z 순서 카운터로 창을 맨 위에 올린다. */
  raise?: (el: HTMLElement) => void;
  /** 게임 창이 포커스를 받을 때 (보드 카드 포커스를 풀 때 쓴다) */
  onFocus?: () => void;
}): GameWindow {
  const surface = opts.host?.() ?? null;
  const hosted = !!surface;

  const win = document.createElement("div");
  // board-card: 보드가 이 요소 위에서 화면 이동을 시작하지 않게 한다
  win.className = hosted ? "pt-win pt-win-hosted board-card hidden" : "pt-win hidden";
  win.setAttribute("role", "dialog");
  win.setAttribute("aria-label", "포켓몬");

  const head = document.createElement("div");
  head.className = "pt-win-head";
  const title = document.createElement("strong");
  title.className = "pt-win-title";
  title.textContent = "포켓몬";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "pt-win-close";
  closeBtn.setAttribute("aria-label", "포켓몬 창 닫기");
  closeBtn.textContent = "닫기";
  head.append(title, closeBtn);

  const body = document.createElement("div");
  body.className = "pt-win-body";
  win.append(head, body);
  for (const dir of GRIPS) {
    const g = document.createElement("div");
    g.className = `pt-win-grip ${dir}`;
    g.dataset.dir = dir;
    win.append(g);
  }
  (surface ?? document.body).append(win);

  // ── 위치 계산 ──
  // 보드 면의 확대 비율: 화면에서 잰 크기 / 면의 원래 크기
  const surfaceScale = (): number => {
    if (!surface) return 1;
    const r = surface.getBoundingClientRect();
    return r.width / (surface.offsetWidth || r.width || 1) || 1;
  };
  // 지금 화면에 보이는 영역을 보드 좌표로 바꾼다
  const visibleWorld = () => {
    if (!surface) return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    const s = surfaceScale();
    const sr = surface.getBoundingClientRect();
    const vr = (surface.parentElement ?? surface).getBoundingClientRect();
    return { x: (vr.left - sr.left) / s, y: (vr.top - sr.top) / s, w: vr.width / s, h: vr.height / s };
  };
  // 보드 좌표라 화면보다 커도 된다. 예전엔 v.w/v.h 로 잘라서 DEF 를 올려도 안 커졌다.
  const defaults = (): Rect => {
    const v = visibleWorld();
    const w = DEF_W;
    const h = DEF_H;
    return { x: v.x + 24, y: v.y + 24, w, h };
  };
  const clampRect = (r: Rect): Rect => {
    const w = Math.max(r.w, MIN_W);
    const h = Math.max(r.h, MIN_H);
    if (hosted) return { x: r.x, y: r.y, w, h }; // 보드 좌표는 제한하지 않는다
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = Math.min(w, vw - 16);
    const ch = Math.min(h, vh - 16);
    return { x: Math.min(Math.max(8, r.x), vw - cw - 8), y: Math.min(Math.max(8, r.y), vh - 40), w: cw, h: ch };
  };

  let rect = clampRect(readRect() ?? (hosted ? defaults() : { x: 8, y: 64, w: DEF_W, h: DEF_H }));
  let open = false;
  let mounted = false;
  const layoutListeners = new Set<() => void>();
  const notifyLayout = () => { for (const cb of layoutListeners) cb(); };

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
    else win.style.zIndex = "60";
  };

  function setOpen(on: boolean) {
    open = on;
    win.classList.toggle("hidden", !on);
    opts.onToggle?.(on);
    notifyLayout();
  }

  // ── 제목 줄 드래그 (보드 좌표로 옮긴다) ──
  // 보드 카드와 같이 window 리스너를 쓴다. setPointerCapture 만 쓰면
  // capture 가 풀린 뒤 drag 상태가 남아 제목줄 호버 시 창이 마우스를 쫓는다.
  let drag: { sx: number; sy: number; rx: number; ry: number; s: number } | null = null;
  const onDragMove = (e: PointerEvent) => {
    if (!drag) return;
    if (e.buttons === 0) {
      endDrag();
      return;
    }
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
      sx: e.clientX,
      sy: e.clientY,
      rx: rect.x,
      ry: rect.y,
      s: hosted ? surfaceScale() : 1,
    };
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    e.preventDefault();
  });

  // ── 가장자리·모서리로 크기 조절 ──
  let grip: { dir: string; sx: number; sy: number; r: Rect; s: number } | null = null;
  const onGripMove = (e: PointerEvent) => {
    if (!grip) return;
    if (e.buttons === 0) {
      endGrip();
      return;
    }
    const dx = (e.clientX - grip.sx) / grip.s;
    const dy = (e.clientY - grip.sy) / grip.s;
    const r = { ...grip.r };
    if (grip.dir.includes("e")) r.w = grip.r.w + dx;
    if (grip.dir.includes("s")) r.h = grip.r.h + dy;
    if (grip.dir.includes("w")) {
      r.w = grip.r.w - dx;
      r.x = grip.r.x + dx;
    }
    if (grip.dir.includes("n")) {
      r.h = grip.r.h - dy;
      r.y = grip.r.y + dy;
    }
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
        dir: g.dataset.dir!,
        sx: e.clientX,
        sy: e.clientY,
        r: { ...rect },
        s: hosted ? surfaceScale() : 1,
      };
      window.addEventListener("pointermove", onGripMove);
      window.addEventListener("pointerup", endGrip);
      window.addEventListener("pointercancel", endGrip);
      e.preventDefault();
      e.stopPropagation();
    });
  });
  // 창 안을 누르면 맨 위로 올린다 (보드 카드와 같은 순서 규칙)
  win.addEventListener("pointerdown", () => raise(), true);
  // 포커스: 창을 누르면 강조되고, 다른 곳(보드 카드 포함)을 누르면 풀린다
  document.addEventListener("pointerdown", (e) => {
    const inside = win.contains(e.target as Node);
    win.classList.toggle("is-focused", inside);
    // 게임 창이 포커스를 가져가면 보드의 카드 포커스는 푼다 (탭·폴더 패널이 비워진다)
    if (inside) opts.onFocus?.();
  }, true);

  closeBtn.addEventListener("click", () => setOpen(false));
  if (!hosted) window.addEventListener("resize", () => applyRect());

  return {
    open() {
      if (open) return;
      if (!mounted) { mounted = true; opts.mountBody(body); }
      // 저장값이 없으면(또는 키 버전 변경 후) DEF 크기로 연다. 열 때 한 번 저장해 다음에도 유지.
      if (!readRect()) {
        rect = clampRect(defaults());
        saveRect(rect);
        applyRect();
      }
      setOpen(true);
      applyRect();
      raise();
      // 열면 포커스 — 내부 스크롤은 is-focused 일 때만 된다
      win.classList.add("is-focused");
      opts.onFocus?.();
      opts.onOpen?.();
    },
    close() { if (open) setOpen(false); },
    toggle() { if (open) setOpen(false); else this.open(); },
    isOpen: () => open,
    el: () => win,
    getRect: () => ({ ...rect }),
    onLayout(cb) {
      layoutListeners.add(cb);
      return () => { layoutListeners.delete(cb); };
    },
  };
}
