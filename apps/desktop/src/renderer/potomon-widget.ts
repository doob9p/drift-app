// 포켓몬 보드 위젯: 위젯에 넣은 파티 포켓몬이 화면 오른쪽 아래 띠 위를 걸어 다닌다 (Patchbay 보드 위젯과 동일).
// 메인은 멈췄다 걸었다를 반복하고 가끔 깡충 뛴다. 동료는 메인 뒤를 따라다닌다.
// 장식용 — 호버/클릭 시 주변 글로우(+ hop)만, 탭은 열지 않는다.
import "./potomon-tab.css";

type WidgetBridge = {
  state(): Promise<any>;
  sprite(speciesID: number, shiny: boolean, back: boolean): Promise<string | null>;
  onEvent(cb: (ev: string, data: any) => void): () => void;
};

const WALK_PX_PER_S = 34;
const GAP = 46; // 동료 사이 간격
const WALKER = 48; // 포켓몬 한 칸 크기

type Walker = {
  key: string;
  x: number;
  target: number;
  wait: number;
  dir: number;
  sig: string;
  node: HTMLElement;
  name: string;
  level: number;
};

export function mountPotomonWidget(opts: { canShow: () => boolean }): void {
  const bridge = (window as unknown as { cursorTerm: { potomon: WidgetBridge } }).cursorTerm.potomon;
  const el = document.createElement("div");
  el.className = "pt-float hidden";
  el.setAttribute("aria-hidden", "true");
  document.body.append(el);

  let walkers: Walker[] = [];
  let raf = 0;
  let last = 0;
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const spriteCache = new Map<string, Promise<string | null>>();
  const width = () => Math.max(WALKER, el.clientWidth || 300);

  function place(m: Walker) {
    m.node.style.transform = `translateX(${m.x.toFixed(1)}px)`;
    m.node.classList.toggle("left", m.dir < 0);
  }
  function hop(m: Walker) {
    m.node.classList.remove("hop");
    void m.node.offsetWidth; // 애니메이션 다시 시작
    m.node.classList.add("hop");
  }

  // 목록이 바뀌면 기존 걸음 위치를 살려서 다시 만든다
  function renderWalkers(list: any[]) {
    const old = new Map(walkers.map((m) => [m.key, m]));
    walkers = list.map((w, i) => {
      const m: Walker = old.get(w.key) ?? {
        key: w.key, x: 40 + i * GAP, target: 40 + i * GAP, wait: 1 + Math.random() * 2, dir: 1,
        sig: "", node: document.createElement("div"), name: "", level: 0,
      };
      const sig = `${w.spriteID}:${w.shiny ? 1 : 0}`;
      if (m.sig !== sig) {
        m.sig = sig;
        m.node = document.createElement("div");
        m.node.className = "pt-walker";
        m.node.tabIndex = 0;
        const img = document.createElement("img");
        img.className = "pt-walker-sprite";
        img.alt = "";
        img.draggable = false;
        const k = `${w.spriteID}:${!!w.shiny}`;
        if (!spriteCache.has(k)) spriteCache.set(k, bridge.sprite(w.spriteID, !!w.shiny, false).catch(() => null));
        spriteCache.get(k)!.then((src) => { if (src) img.src = src; });
        m.node.append(img);
        // Visual feedback only (glow via CSS + hop). Never open the game tab.
        const press = () => {
          m.node.classList.add("is-press");
          hop(m);
        };
        const release = () => m.node.classList.remove("is-press");
        m.node.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          press();
        });
        m.node.addEventListener("pointerup", release);
        m.node.addEventListener("pointerleave", release);
        m.node.addEventListener("pointercancel", release);
        m.node.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            press();
          }
        });
        m.node.addEventListener("keyup", (e) => {
          if (e.key === "Enter" || e.key === " ") release();
        });
      }
      m.name = w.name;
      m.level = w.level;
      m.node.title = w.level ? `${w.name} Lv.${w.level}` : w.name;
      m.node.setAttribute("aria-label", m.node.title);
      m.x = Math.min(m.x, width() - WALKER);
      return m;
    });
    el.replaceChildren(...walkers.map((m) => m.node));
    for (const m of walkers) place(m);
    if (!raf && walkers.length) raf = requestAnimationFrame(step);
  }

  // 한 프레임: 메인은 기다렸다가 새 목적지로 걷고, 동료는 메인 뒤를 따라간다
  function step(t: number) {
    raf = 0;
    if (el.classList.contains("hidden") || !walkers.length) return;
    const dt = Math.min(0.1, (t - (last || t)) / 1000);
    last = t;
    if (!reduceMotion()) {
      const w = width();
      walkers.forEach((m, i) => {
        if (i === 0) {
          if (m.wait > 0) {
            m.wait -= dt;
            if (m.wait <= 0) {
              m.target = 8 + Math.random() * Math.max(0, w - WALKER - 16);
              if (Math.random() < 0.25) hop(m);
            }
          }
        } else {
          const lead = walkers[0];
          m.target = Math.min(w - WALKER, Math.max(0, lead.x - lead.dir * GAP * i));
        }
        const d = m.target - m.x;
        const walking = Math.abs(d) > 1;
        if (walking) {
          m.dir = Math.sign(d);
          m.x += Math.sign(d) * Math.min(Math.abs(d), WALK_PX_PER_S * (i ? 1.15 : 1) * dt);
        } else if (i === 0 && m.wait <= 0) {
          m.wait = 1.5 + Math.random() * 4;
        }
        m.node.classList.toggle("walking", walking);
        place(m);
      });
    }
    raf = requestAnimationFrame(step);
  }

  // 보일지 정한다. 안 보이면 걷기도 멈춘다
  function paint() {
    const show = walkers.length > 0 && opts.canShow();
    el.classList.toggle("hidden", !show);
    if (show && !raf) raf = requestAnimationFrame(step);
  }

  const apply = (companion: any) => {
    renderWalkers((companion?.party ?? []).filter((p: any) => p.widget));
    paint();
  };
  void bridge.state().then((s) => apply(s.companion));
  bridge.onEvent((ev, data) => {
    if (ev === "potomon:state") apply(data.companion);
  });
  // 게임 잠금·탭 전환 시 main 이 알린다
  window.addEventListener("potomon-visibility", paint);
}
