// 포켓몬 탭 (렌더러). 성장·대전 로직은 메인 프로세스(electron/potomon)가 맡고, 여기서는 상태를 그리고 버튼을 연결한다.
// 사용자가 쓴 글(이름·채팅·포켓몬 이름)은 innerHTML 에 넣지 않고 textContent 로만 넣는다.
import "./potomon-tab.css";

type Bridge = {
  state(): Promise<any>;
  connect(name: string): Promise<any>;
  disconnect(): Promise<any>;
  buyEgg(tier: string | null): Promise<any>;
  setInTeam(key: string, on: boolean): Promise<any>;
  makeMain(id: string): Promise<any>;
  setPartners(ids: string[]): Promise<any>;
  useCandy(): Promise<any>;
  sprite(speciesID: number, shiny: boolean, back: boolean): Promise<string | null>;
  speciesName(speciesID: number): Promise<string | null>;
  challenge(to: string, foeName: string): Promise<any>;
  respond(accept: boolean): Promise<any>;
  watch(id: string): Promise<any>;
  choose(move: number): void;
  chat(text: string): void;
  surrender(): void;
  leave(): void;
  onEvent(cb: (ev: string, data: any) => void): () => void;
};

const bridge = (window as unknown as { cursorTerm: { potomon: Bridge } }).cursorTerm.potomon;

const TYPE_KO: Record<string, string> = {
  normal: "노말", fire: "불꽃", water: "물", electric: "전기", grass: "풀", ice: "얼음", fighting: "격투", poison: "독",
  ground: "땅", flying: "비행", psychic: "에스퍼", bug: "벌레", rock: "바위", ghost: "고스트", dragon: "드래곤",
  dark: "악", steel: "강철", fairy: "페어리",
};

// ── DOM 도우미 (텍스트는 항상 textContent) ──
type Child = Node | string | null | false | undefined;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: { cls?: string; text?: string; attrs?: Record<string, string>; on?: Record<string, (e: Event) => void>; disabled?: boolean } = {},
  children: Child[] = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts.cls) node.className = opts.cls;
  if (opts.text != null) node.textContent = opts.text;
  for (const [k, v] of Object.entries(opts.attrs ?? {})) node.setAttribute(k, v);
  for (const [k, fn] of Object.entries(opts.on ?? {})) node.addEventListener(k, fn);
  if (opts.disabled) (node as HTMLButtonElement).disabled = true;
  for (const c of children) if (c) node.append(c);
  return node;
}

// 스프라이트·이름은 한 번만 받아 캐시한다
const spriteCache = new Map<string, Promise<string | null>>();
const sprite = (id: number, shiny = false, back = false) => {
  const key = `${id}:${shiny}:${back}`;
  if (!spriteCache.has(key)) spriteCache.set(key, bridge.sprite(id, shiny, back).catch(() => null));
  return spriteCache.get(key)!;
};
const nameCache = new Map<number, Promise<string | null>>();
const speciesName = (id: number) => {
  if (!nameCache.has(id)) nameCache.set(id, bridge.speciesName(id).catch(() => null));
  return nameCache.get(id)!;
};

function spriteEl(id: number, shiny: boolean, back = false): HTMLElement {
  const wrap = h("div", { cls: "pt-sprite" });
  sprite(id, shiny, back).then((src) => {
    if (src) wrap.append(h("img", { attrs: { src, alt: "" } }));
  });
  return wrap;
}

// 이름이 늦게 올 때 채울 자리
function nameSlot(id: number, cls = "pt-name"): HTMLElement {
  const el = h("span", { cls, text: `#${id}` });
  speciesName(id).then((n) => { if (n) el.textContent = n; });
  return el;
}

type State = {
  status: "offline" | "connecting" | "checking" | "online" | "error";
  error: string | null;
  me: { id: string; name: string; admin: boolean } | null;
  presence: any[];
  lives: any[];
  battle: any | null;
  configured: boolean;
  companion: any | null;
  invite: { id: string; fromName: string; size: number; until: number } | null;
  outgoing: { foeName: string; until: number } | null;
  toast: string | null;
};

const st: State = {
  status: "offline", error: null, me: null, presence: [], lives: [], battle: null, configured: false,
  companion: null, invite: null, outgoing: null, toast: null,
};

const STATUS_LABEL: Record<State["status"], string> = {
  offline: "연결 안 됨", connecting: "연결 중…", checking: "인증 중…", online: "온라인", error: "오류",
};

export type PotomonTab = { show(): void; hide(): void };

export function mountPotomonTab(root: HTMLElement): PotomonTab {
  root.classList.add("potomon-stage");

  // ── 정적 골격 (입력창은 재렌더링해도 유지되도록 한 번만 만든다) ──
  const nameInput = h("input", { cls: "pt-input", attrs: { placeholder: "대전에 보일 이름", maxlength: "30" } }) as HTMLInputElement;
  nameInput.value = localStorage.getItem("potomon.name") ?? "";
  const connectBtn = h("button", { cls: "primary", text: "접속" });
  const statusPill = h("span", { cls: "pt-pill", text: STATUS_LABEL.offline });
  const notice = h("div", { cls: "pt-notice hidden" });
  const lobbyBody = h("div", { cls: "pt-lobby-body" });
  const banner = h("div", { cls: "pt-banner hidden" });
  const arenaBody = h("div", { cls: "pt-arena-body" });
  const chatInput = h("input", { cls: "pt-input", attrs: { placeholder: "채팅 입력 후 Enter" } }) as HTMLInputElement;
  const chatForm = h("form", { cls: "pt-chat-form hidden" }, [chatInput, h("button", { text: "보내기", attrs: { type: "submit" } })]);
  const toastEl = h("div", { cls: "pt-toast hidden" });

  connectBtn.addEventListener("click", async () => {
    if (st.status === "offline" || st.status === "error") {
      localStorage.setItem("potomon.name", nameInput.value.trim());
      const r = await bridge.connect(nameInput.value.trim());
      if (r?.error) flash(r.error);
    } else {
      await bridge.disconnect();
    }
  });
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") connectBtn.click(); });
  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    bridge.chat(text);
    chatInput.value = "";
  });

  root.replaceChildren(
    h("div", { cls: "pt-layout" }, [
      h("section", { cls: "pt-lobby" }, [
        h("header", { cls: "pt-head" }, [h("strong", { text: "포켓몬 대전" }), statusPill]),
        h("div", { cls: "pt-connect" }, [nameInput, connectBtn]),
        notice,
        lobbyBody,
      ]),
      h("section", { cls: "pt-arena" }, [banner, arenaBody, chatForm]),
    ]),
    toastEl,
  );

  function flash(msg: string) {
    st.toast = msg;
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout((flash as any).t);
    (flash as any).t = setTimeout(() => toastEl.classList.add("hidden"), 4000);
  }

  // 버튼 누른 뒤 오류를 보여 주는 얇은 래퍼
  const run = (p: Promise<any>) => p.then((r) => { if (r?.error) flash(r.error); return r; });

  // ── 그리기 ──
  function renderStatus() {
    statusPill.textContent = STATUS_LABEL[st.status];
    statusPill.dataset.status = st.status;
    const online = st.status === "online" || st.status === "checking" || st.status === "connecting";
    connectBtn.textContent = online ? "끊기" : "접속";
    nameInput.disabled = online;
    connectBtn.disabled = !st.configured && !online;
    // 설정이 없거나 오류가 났을 때만 안내를 보인다
    notice.classList.toggle("hidden", st.configured && !st.error);
    notice.textContent = st.error
      ? `서버 오류: ${st.error}`
      : "대전 서버 설정이 없습니다. 실행 환경변수 DRIFT_POTOMON_URL 과 DRIFT_POTOMON_TOKEN 을 넣어 주세요.";
  }

  // 성장 패널: 재화·알/파티 상태·알 구매·대전 팀 고르기
  function renderCompanion() {
    const c = st.companion;
    if (!c) return h("div", { cls: "pt-group", text: "성장 정보를 불러오는 중…" });

    const act = c.active;
    const current = act
      ? h("div", { cls: "pt-card" }, [
        spriteEl(act.spriteID, act.shiny),
        h("div", { cls: "pt-card-info" }, [
          h("strong", { text: act.name }),
          h("div", { cls: "pt-muted small", text: `${act.stageLabel}${act.level != null ? ` · Lv.${act.level}` : ""}` }),
          h("div", { cls: "pt-hp" }, [h("div", { cls: "pt-hp-bar grow", attrs: { style: `width:${Math.round(act.progress * 100)}%` } })]),
          h("div", { cls: "pt-muted small", text: `다음 단계까지 ${Math.round(act.progress * 100)}%` }),
        ]),
      ])
      : h("div", { cls: "pt-card" }, [
        h("div", { cls: "pt-sprite egg", text: "🥚" }),
        h("div", { cls: "pt-card-info" }, [
          h("strong", { text: c.egg?.tier ?? "알" }),
          h("div", { cls: "pt-hp" }, [h("div", { cls: "pt-hp-bar grow", attrs: { style: `width:${Math.round((c.egg?.progress ?? 0) * 100)}%` } })]),
          h("div", { cls: "pt-muted small", text: `부화까지 ${Math.round((c.egg?.progress ?? 0) * 100)}%` }),
        ]),
      ]);

    const eggButtons = c.eggs.map((e: any) => h("button", {
      cls: "ghost", text: `${e.label} · ${e.price.toLocaleString()}`, disabled: !e.canBuy,
      on: { click: async () => { const r = await run(bridge.buyEgg(e.tier)); if (r?.ok) flash("알을 샀어요"); } },
    }));

    const party = c.party.length
      ? h("ul", { cls: "pt-list" }, c.party.map((p: any) => h("li", { cls: `pt-row${p.inTeam ? " in-team" : ""}` }, [
        h("div", { cls: "pt-party-info" }, [
          spriteEl(p.spriteID, p.shiny),
          h("div", {}, [
            h("strong", { text: `${p.name}${p.main ? " (메인)" : ""}` }),
            h("div", { cls: "pt-muted small", text: `Lv.${p.level} · ${p.moves.join(" · ") || "기술 없음"}` }),
          ]),
        ]),
        h("div", { cls: "pt-row-actions" }, [
          h("button", {
            cls: p.inTeam ? "primary" : "ghost",
            text: p.inTeam ? "팀 해제" : "팀에 넣기",
            on: { click: async () => { await run(bridge.setInTeam(p.key, !p.inTeam)); } },
          }),
          !p.main ? h("button", { cls: "ghost", text: "메인으로", on: { click: async () => { await run(bridge.makeMain(p.id)); } } }) : null,
        ]),
      ])))
      : h("div", { cls: "pt-muted", text: "파티가 비어 있어요. 알이 부화하면 여기에 들어와요." });

    return h("div", { cls: "pt-group" }, [
      h("div", { cls: "pt-group-head" }, [
        h("span", { text: "내 포켓몬" }),
        h("span", { cls: "pt-muted small", text: `토큰 재화 ${c.balance.toLocaleString()} · 사탕 ${c.rareCandy}` }),
      ]),
      current,
      h("div", { cls: "pt-group-head", text: "알 구매" }),
      h("div", { cls: "pt-egg-buttons" }, eggButtons),
      h("div", { cls: "pt-group-head" }, [
        h("span", { text: "파티 · 대전 팀 (최대 3마리, 앞이 선봉)" }),
        h("button", {
          cls: "ghost", text: "사탕 사용", disabled: c.rareCandy < 1,
          on: { click: async () => { await run(bridge.useCandy()); } },
        }),
      ]),
      party,
    ]);
  }

  function renderPresence() {
    const busy = (st.battle && !st.battle.over && !st.battle.watch) || !!st.outgoing || !!st.invite;
    const rows = st.presence.map((p) => h("li", { cls: `pt-row${p.mine ? " mine" : ""}` }, [
      h("span", { text: `${p.name ?? p.id}${p.mine ? " (나)" : ""}` }),
      !p.mine && st.status === "online"
        ? h("button", {
          text: "도전", disabled: !!busy,
          on: { click: async () => { await run(bridge.challenge(p.id, p.name ?? "")); } },
        })
        : null,
    ]));
    return h("div", { cls: "pt-group" }, [
      h("div", { cls: "pt-group-head", text: `접속자 (${st.presence.length})` }),
      rows.length ? h("ul", { cls: "pt-list" }, rows) : h("div", { cls: "pt-muted", text: st.status === "online" ? "지금 접속한 사람이 없어요" : "접속하면 여기에 보여요" }),
    ]);
  }

  function renderLives() {
    if (!st.lives.length) return null;
    return h("div", { cls: "pt-group" }, [
      h("div", { cls: "pt-group-head", text: `진행 중인 대전 (${st.lives.length})` }),
      h("ul", { cls: "pt-list" }, st.lives.map((m: any) => h("li", { cls: "pt-row" }, [
        h("span", { text: `${m.a ?? "?"} vs ${m.b ?? "?"}` }),
        h("button", { cls: "ghost", text: "관전", on: { click: async () => { await run(bridge.watch(m.id)); } } }),
      ]))),
    ]);
  }

  function renderLobby() {
    lobbyBody.replaceChildren(
      ...[renderCompanion(), renderPresence(), renderLives()].filter(Boolean) as Node[],
    );
  }

  function renderBanner() {
    if (st.invite) {
      const inv = st.invite;
      const left = h("span", { cls: "pt-countdown" });
      const tick = () => {
        const s = Math.max(0, Math.ceil((inv.until - Date.now()) / 1000));
        left.textContent = `${s}초`;
      };
      tick();
      const timer = setInterval(tick, 500);
      banner.replaceChildren(
        h("div", { cls: "pt-banner-text", text: `${inv.fromName} 님이 ${inv.size}마리 대전을 신청했어요` }),
        left,
        h("button", { cls: "primary", text: "수락", on: { click: async () => { clearInterval(timer); await run(bridge.respond(true)); } } }),
        h("button", { cls: "ghost", text: "거절", on: { click: async () => { clearInterval(timer); await bridge.respond(false); } } }),
      );
      banner.classList.remove("hidden");
      return;
    }
    if (st.outgoing) {
      const o = st.outgoing;
      banner.replaceChildren(
        h("div", { cls: "pt-banner-text", text: `${o.foeName} 님의 답을 기다리는 중…` }),
        h("button", { cls: "ghost", text: "도전 취소", on: { click: () => bridge.leave() } }),
      );
      banner.classList.remove("hidden");
      return;
    }
    banner.classList.add("hidden");
  }

  // 이벤트 한 줄 설명 (battle.ts 의 이벤트 이름 기준)
  function describe(e: any, names: { a: string; b: string }, mySide: string): string | null {
    const who = (side: string) => (side === mySide ? "내" : "상대") + ` ${names[side as "a" | "b"] ?? ""}`.trimEnd();
    switch (e.type) {
      case "send": return `${who(e.side)} 포켓몬 등장!`;
      case "use": return `${who(e.side)}의 ${e.move}!`;
      case "damage": {
        const extra = e.critical ? " 급소에 맞았다!" : "";
        const eff = e.effectiveness >= 2 ? " 효과가 굉장했다!" : e.effectiveness > 0 && e.effectiveness < 1 ? " 효과가 별로인 듯하다…" : "";
        return `${who(e.side)}에게 ${e.amount} 피해.${extra}${eff}`;
      }
      case "miss": return `${who(e.side)}의 공격이 빗나갔다!`;
      case "noEffect": return "효과가 없는 것 같다…";
      case "faint": return `${who(e.side)} 쓰러졌다!`;
      case "ailment": return `${who(e.side)} 상태이상: ${e.ailment}`;
      case "cantMove": return `${who(e.side)}은(는) 움직이지 못했다 (${e.reason})`;
      case "heal": return `${who(e.side)} 회복 +${e.amount}`;
      default: return null;
    }
  }

  function renderHud(frame: any, side: "a" | "b", mySide: string, name: string) {
    const f = frame?.[side];
    const mine = side === mySide;
    if (!f) return h("div", { cls: "pt-hud" }, [h("div", { cls: "pt-muted", text: "대기 중" })]);
    const pct = Math.max(0, Math.min(100, Math.round((f.hp / Math.max(1, f.maxHp)) * 100)));
    return h("div", { cls: `pt-hud${mine ? " mine" : ""}` }, [
      spriteEl(f.spriteID, f.shiny, mine),
      h("div", { cls: "pt-hud-info" }, [
        h("div", { cls: "pt-hud-top" }, [
          h("strong", { text: name || (mine ? "나" : "상대") }),
          nameSlot(f.speciesID, "pt-muted small"),
          f.status ? h("span", { cls: "pt-badge", text: f.status }) : null,
        ]),
        h("div", { cls: "pt-hp" }, [h("div", { cls: `pt-hp-bar${pct < 25 ? " low" : pct < 50 ? " mid" : ""}`, attrs: { style: `width:${pct}%` } })]),
        h("div", { cls: "pt-muted small", text: `HP ${f.hp} / ${f.maxHp} · 남은 ${f.left}/${f.size}` }),
      ]),
    ]);
  }

  function renderArena() {
    const b = st.battle;
    chatForm.classList.toggle("hidden", !b);
    if (!b) {
      arenaBody.replaceChildren(h("div", { cls: "pt-empty" }, [
        h("div", { cls: "pt-empty-title", text: "대전 대기 중" }),
        h("div", { cls: "pt-muted", text: "접속자에게 도전하거나, 들어온 도전을 수락하면 여기에서 싸웁니다." }),
      ]));
      return;
    }
    const names = { a: b.names?.a ?? "a", b: b.names?.b ?? "b" };
    const frames = b.frames ?? [];
    const last = frames[frames.length - 1];
    const mySide: string = b.side ?? "a";
    const foeSide = mySide === "a" ? "b" : "a";
    const myName = names[mySide as "a" | "b"];
    const foeName = b.foeName ?? names[foeSide as "a" | "b"];

    let resultText = "";
    if (b.over) {
      if (b.dropped) resultText = "연결이 끊겨 경기가 끝났어요";
      else if (b.winner == null) resultText = "무승부";
      else resultText = b.winner === mySide ? "승리!" : "패배…";
      if (b.watch) resultText = "관전 종료";
    }

    const myTurn = !b.watch && !b.over && !b.waiting && b.toMove === mySide;
    const moves: any[] = b.moves ?? [];
    const moveButtons = b.watch ? [] : moves.map((m: any, i: number) => h("button", {
      cls: "pt-move", disabled: !myTurn,
      on: { click: () => bridge.choose(i) },
    }, [
      h("span", { cls: `pt-type pt-type-${m.type}`, text: TYPE_KO[m.type] ?? m.type }),
      h("span", { text: m.name }),
      h("span", { cls: "pt-muted small", text: m.power ? `위력 ${m.power}` : "변화" }),
    ]));

    const logLines = frames.map((f: any) => describe(f.event, names, mySide)).filter(Boolean).slice(-40);
    const log = h("div", { cls: "pt-log" }, logLines.map((t: string) => h("div", { text: t })));
    queueMicrotask(() => { log.scrollTop = log.scrollHeight; });

    const turnText = b.over ? "" : b.watch ? "관전 중" : myTurn ? "내 차례 — 기술을 고르세요" : "상대 차례를 기다리는 중…";

    arenaBody.replaceChildren(
      h("div", { cls: "pt-versus" }, [
        h("span", { text: myName }), h("span", { cls: "pt-vs", text: "VS" }), h("span", { text: foeName }),
      ]),
      h("div", { cls: "pt-huds" }, [renderHud(last, mySide as "a" | "b", mySide, myName), renderHud(last, foeSide as "a" | "b", mySide, foeName)]),
      resultText ? h("div", { cls: "pt-result", text: resultText }) : h("div", { cls: "pt-turn", text: turnText }),
      ...(moveButtons.length ? [h("div", { cls: "pt-moves" }, moveButtons)] : []),
      h("div", { cls: "pt-actions" }, [
        !b.over && !b.watch ? h("button", { cls: "ghost danger", text: "항복", on: { click: () => bridge.surrender() } }) : null,
        h("button", {
          cls: "ghost", text: b.over || b.watch ? "닫기" : "나가기",
          on: { click: () => { bridge.leave(); st.battle = null; render(); } },
        }),
      ]),
      h("div", { cls: "pt-group-head", text: "전투 기록" }),
      log,
      ...(b.chat?.length ? [h("div", { cls: "pt-chat" }, b.chat.map((c: any) => h("div", { cls: `pt-chat-line${c.mine ? " mine" : ""}` }, [
        h("strong", { text: `${c.name}: ` }), h("span", { text: c.text }),
      ])))] : []),
    );
  }

  function render() {
    renderStatus();
    renderLobby();
    renderBanner();
    renderArena();
  }

  // ── 상태 구독 ──
  bridge.onEvent((ev, data) => {
    switch (ev) {
      case "potomon:status":
        st.status = data.status; st.error = data.error ?? null; st.me = data.me ?? null;
        if (st.status === "offline") { st.presence = []; st.lives = []; }
        break;
      case "potomon:presence": st.presence = data ?? []; break;
      case "potomon:live": st.lives = data ?? []; break;
      case "potomon:companion": st.companion = data; break;
      case "potomon:toast": flash(String(data)); break;
      case "potomon:invite": st.invite = data; break;
      case "potomon:outgoing": st.outgoing = data; break;
      case "potomon:battle": st.battle = data?.closed ? null : data; break;
      case "potomon:battle-error": flash(String(data)); break;
      default: return;
    }
    render();
  });

  let loaded = false;
  async function load() {
    const s = await bridge.state();
    st.status = s.status; st.error = s.error; st.me = s.me; st.presence = s.presence ?? []; st.lives = s.lives ?? [];
    st.battle = s.battle ?? null; st.configured = !!s.configured; st.companion = s.companion ?? null;
    loaded = true;
    render();
  }

  return {
    show() {
      if (!loaded) { void load(); }
      else { render(); }
    },
    hide() {},
  };
}
