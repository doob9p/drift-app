// 포켓몬 게임 탭 (렌더러). 성장·대전 로직은 메인 프로세스(electron/potomon)가 맡고, 여기서는 상태를 그리고 버튼을 연결한다.
// 레이아웃: 왼쪽 = 연결·접속자·진행 중 대전, 오른쪽 = 탭별 콘텐츠(대전·내 포켓몬·도감·가방·관리).
// 사용자가 쓴 글(이름·채팅·포켓몬 이름)은 innerHTML 에 넣지 않고 textContent 로만 넣는다.
import "./potomon-tab.css";
import "./potomon-ui.css";

type Bridge = {
  state(): Promise<any>;
  connect(name: string): Promise<any>;
  disconnect(): Promise<any>;
  setServerConfig(url: string, token: string, version?: string): Promise<any>;
  clearServerConfig(): Promise<any>;
  act(name: string, ...args: unknown[]): Promise<any>;
  sprite(speciesID: number, shiny: boolean, back: boolean): Promise<string | null>;
  speciesName(speciesID: number): Promise<string | null>;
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
const STATUS_LABEL: Record<string, string> = {
  offline: "연결 안 됨", connecting: "연결 중", checking: "인증 중", online: "온라인", error: "오류",
};
const AUTH_LABEL: Record<string, string> = {
  pending: "기기 승인 대기", approved: "승인됨", revoked: "승인 취소됨", error: "인증 오류",
};
const NATURE_OPTS: [string, string][] = [
  ["hardy", "노력"], ["lonely", "외로움"], ["brave", "용감"], ["adamant", "고집"], ["naughty", "개구쟁이"],
  ["bold", "대담"], ["docile", "온순"], ["relaxed", "무사태평"], ["impish", "장난꾸러기"], ["lax", "촐랑"],
  ["timid", "겁쟁이"], ["hasty", "성급"], ["serious", "성실"], ["jolly", "명랑"], ["naive", "천진난만"],
  ["modest", "조심"], ["mild", "의젓"], ["quiet", "냉정"], ["bashful", "수줍음"], ["rash", "덜렁"],
  ["calm", "차분"], ["gentle", "얌전"], ["sassy", "건방"], ["careful", "신중"], ["quirky", "변덕"],
];
const IV_KEYS: [string, string][] = [
  ["hp", "HP"], ["attack", "공격"], ["defense", "방어"],
  ["specialAttack", "특공"], ["specialDefense", "특방"], ["speed", "스피드"],
];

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
const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v || 0)) * 100)}%`;
const hostOf = (u: string | null) => {
  if (!u) return "미설정";
  try { return new URL(u).host; } catch { return u; }
};
/** Compact Korean money label so shop buttons stay readable. */
const formatTokens = (n: number) => {
  const v = Math.max(0, Math.floor(Number(n) || 0));
  if (v >= 100_000_000) {
    const eok = v / 100_000_000;
    const label = eok >= 10 ? eok.toFixed(0) : String(Math.round(eok * 100) / 100);
    return `${label}억`;
  }
  if (v >= 10_000) {
    const man = v / 10_000;
    const label = man >= 10 ? man.toFixed(0) : String(Math.round(man * 10) / 10);
    return `${label}만`;
  }
  return v.toLocaleString();
};
const section = (title: string, extra?: Child) =>
  h("div", { cls: "pt-section-head" }, [h("span", { cls: "pt-section-title", text: title }), extra]);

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
function spriteEl(id: number, shiny: boolean, back = false, size: "sm" | "md" | "lg" = "md"): HTMLElement {
  const wrap = h("div", { cls: `pt-sprite pt-sprite-${size}` });
  sprite(id, shiny, back).then((src) => {
    if (src) wrap.append(h("img", { attrs: { src, alt: "" } }));
    else wrap.append(h("span", { cls: "pt-sprite-missing", text: "?" }));
  });
  return wrap;
}
function nameSlot(id: number, cls = "pt-name"): HTMLElement {
  const el = h("span", { cls, text: `#${id}` });
  speciesName(id).then((n) => { if (n) { el.textContent = n; el.title = n; } });
  return el;
}

// ── 화면 상태 ──
type Tab = "battle" | "mon" | "dex" | "bag" | "admin";
const st: {
  conn: { status: string; error: string | null };
  auth: { id: string; status: string; admin: boolean; name: string };
  canSpray: boolean;
  silent: boolean;
  configured: boolean;
  server: { source: string; url: string | null; tokenSaved: boolean; version: string | null; effectiveVersion: string };
  presence: any[];
  lives: any[];
  battle: any | null;
  companion: any | null;
  sprayPlans: { id: string; at: number; daily: boolean }[];
  invite: { id: string; fromName: string; size: number; until: number } | null;
  outgoing: { foeName: string; until: number } | null;
  tab: Tab;
  peek: any | null;
  learn: { id: string; name: string; moves: string[] } | null;
  /** 능력치 치트 대상: "main" | fighter instance id */
  cheatTarget: string | null;
  devices: any[] | null;
  moveKo: Record<string, string>;
} = {
  conn: { status: "offline", error: null }, auth: { id: "", status: "offline", admin: false, name: "" }, canSpray: false, silent: false,
  configured: false, server: { source: "none", url: null, tokenSaved: false, version: null, effectiveVersion: "" }, presence: [], lives: [], battle: null, companion: null, sprayPlans: [], invite: null, outgoing: null,
  tab: "battle", peek: null, learn: null, cheatTarget: null, devices: null, moveKo: {},
};

export type PotomonTab = {
  show(): void;
  hide(): void;
  /** 대전 플로트 body 에 아레나 DOM 을 붙인다 */
  mountArena(el: HTMLElement): void;
  /** 아레나에서 닫기/나가기 눌렀을 때 (플로트 닫기용) */
  onArenaDismiss(cb: () => void): void;
};

export function mountPotomonTab(root: HTMLElement): PotomonTab {
  root.classList.add("potomon-stage");
  let arenaDismiss: (() => void) | null = null;

  // ── 왼쪽: 연결 카드 · 위젯 줄 · 접속자 · 진행 중 대전 ──
  const statusDot = h("span", { cls: "pt-dot" });
  const statusText = h("span", { cls: "pt-status-text", text: STATUS_LABEL.offline });
  const authTag = h("span", { cls: "pt-tag hidden" });
  const nameInput = h("input", { cls: "pt-input", attrs: { placeholder: "보일 이름 (비우면 익명)", maxlength: "30" } }) as HTMLInputElement;
  nameInput.value = localStorage.getItem("potomon.name") ?? "";
  const connectBtn = h("button", { cls: "primary pt-btn-block", text: "접속" });
  const silentBox = h("input", { attrs: { type: "checkbox", id: "pt-silent", role: "switch" } }) as HTMLInputElement;
  const notice = h("div", { cls: "pt-notice hidden" });
  const peopleBody = h("div", { cls: "pt-side-list" });
  const peopleCount = h("span", { cls: "pt-count", text: "0" });
  const livesBody = h("div", { cls: "pt-side-list" });

  // 서버 설정 (설정이 없을 때만 보인다). 토큰은 메인 프로세스가 암호화해서 저장한다. 버전은 hello 등 API에 그대로 보낸다.
  const serverUrlInput = h("input", { cls: "pt-input", attrs: { placeholder: "서버 주소 (https://…)", type: "url" } }) as HTMLInputElement;
  const serverTokenInput = h("input", { cls: "pt-input", attrs: { placeholder: "서버 토큰", type: "password", autocomplete: "off" } }) as HTMLInputElement;
  const serverVersionInput = h("input", {
    cls: "pt-input",
    attrs: { placeholder: "보낼 버전 (비우면 Drift 앱 버전)", maxlength: "40", autocomplete: "off" },
  }) as HTMLInputElement;
  const serverSaveBtn = h("button", { cls: "primary pt-btn-block", text: "저장하고 사용하기" });
  const serverMsg = h("div", { cls: "pt-muted small" });
  const setupBox = h("div", { cls: "pt-setup" }, [
    h("div", { cls: "pt-setup-title", text: "대전 서버 설정" }),
    h("div", { cls: "pt-muted small", text: "한 번만 입력하면 이 PC에 저장돼요. 토큰은 암호화됩니다." }),
    serverUrlInput,
    serverTokenInput,
    serverVersionInput,
    serverSaveBtn,
    serverMsg,
  ]);
  const serverClearBtn = h("button", {
    cls: "ghost pt-btn-sm", text: "설정 지우기",
    on: { click: async () => { if (confirm("저장된 대전 서버 설정을 지울까요?")) await run(bridge.clearServerConfig()); } },
  });
  const serverInfo = h("div", { cls: "pt-server-info hidden" });
  serverSaveBtn.addEventListener("click", async () => {
    serverSaveBtn.disabled = true;
    const r = await bridge.setServerConfig(
      serverUrlInput.value.trim(),
      serverTokenInput.value.trim(),
      serverVersionInput.value.trim(),
    );
    serverSaveBtn.disabled = false;
    if (r?.error) { serverMsg.textContent = r.error; return; }
    serverTokenInput.value = "";
    serverMsg.textContent = "";
    flash("서버 설정을 저장했어요");
  });

  connectBtn.addEventListener("click", async () => {
    if (st.conn.status === "offline" || st.conn.status === "error") {
      localStorage.setItem("potomon.name", nameInput.value.trim());
      const r = await bridge.connect(nameInput.value.trim());
      if (r?.error) flash(r.error);
    } else {
      await bridge.disconnect();
    }
  });
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") connectBtn.click(); });
  silentBox.addEventListener("change", async () => { await run(bridge.act("setSilent", silentBox.checked)); });

  const brand = h("div", { cls: "pt-brand" }, [
    h("div", { cls: "pt-brand-title", text: "포켓몬" }),
    h("div", { cls: "pt-brand-sub", text: "키우고, 겨루고, 모으기" }),
  ]);
  const side = h("aside", { cls: "pt-side" }, [
    h("div", { cls: "pt-card pt-conn" }, [
      h("div", { cls: "pt-conn-row" }, [h("span", { cls: "pt-status" }, [statusDot, statusText]), authTag]),
      h("div", { cls: "pt-connect" }, [nameInput, connectBtn]),
      setupBox,
      serverInfo,
      notice,
      h("label", { cls: "pt-switch-row" }, [
        h("span", {}, [
          h("strong", { text: "숨김 모드" }),
          h("small", { text: "알림, 사탕, 상대 보기 요청을 끕니다" }),
        ]),
        silentBox,
      ]),
    ]),
    h("div", { cls: "pt-side-block" }, [section("접속자", peopleCount), peopleBody]),
    h("div", { cls: "pt-side-block" }, [section("진행 중인 대전"), livesBody]),
  ]);

  // ── 상단 툴바 + 본문(사이드 · 탭 콘텐츠) ──
  const tabBar = h("nav", { cls: "pt-tabs", attrs: { role: "tablist" } });
  const banner = h("div", { cls: "pt-banner hidden" });
  const contentBody = h("div", { cls: "pt-content" });
  const arenaBody = h("div", { cls: "pt-arena-body" });
  const chatInput = h("input", { cls: "pt-input", attrs: { placeholder: "채팅 입력 후 Enter" } }) as HTMLInputElement;
  const chatForm = h("form", { cls: "pt-chat-form hidden" }, [chatInput, h("button", { cls: "ghost", text: "보내기", attrs: { type: "submit" } })]);
  // 아레나는 허브가 아니라 대전 플로트에 붙인다 (mountArena)
  const arenaWrap = h("section", { cls: "pt-card pt-arena" }, [arenaBody, chatForm]);
  const tokenEl = h("div", { cls: "pt-tokens hidden" });
  const toolbar = h("div", { cls: "pt-toolbar" }, [brand, tabBar, tokenEl]);
  const main = h("main", { cls: "pt-main" }, [banner, contentBody]);
  const body = h("div", { cls: "pt-body" }, [side, main]);

  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    bridge.chat(text);
    chatInput.value = "";
  });

  const toastEl = h("div", { cls: "pt-toast hidden" });
  const candyLayer = h("div", { cls: "pt-candy-layer" });

  root.replaceChildren(h("div", { cls: "pt-root" }, [toolbar, body]), toastEl, candyLayer);

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function flash(msg: string) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 4000);
  }
  // 버튼 동작의 오류를 토스트로 보여 준다
  const run = async (p: Promise<any>) => {
    const r = await p;
    if (r?.error) flash(r.error);
    return r;
  };

  // ── 왼쪽 ──
  function renderSide() {
    const online = ["online", "checking", "connecting"].includes(st.conn.status);
    statusDot.dataset.status = st.conn.status;
    statusText.textContent = STATUS_LABEL[st.conn.status] ?? st.conn.status;
    const aLabel = st.conn.status === "online" ? AUTH_LABEL[st.auth.status] ?? "" : "";
    authTag.textContent = aLabel;
    authTag.classList.toggle("hidden", !aLabel);
    authTag.dataset.status = st.auth.status;
    connectBtn.textContent = online ? "연결 끊기" : "접속";
    connectBtn.classList.toggle("ghost", online);
    connectBtn.classList.toggle("primary", !online);
    nameInput.disabled = online;
    connectBtn.disabled = !st.configured && !online;
    silentBox.checked = st.silent;
    // 설정 상태: 없으면 입력란, 있으면 요약과 지우기 버튼
    setupBox.classList.toggle("hidden", st.configured);
    serverInfo.classList.toggle("hidden", !st.configured);
    if (!serverUrlInput.value && st.server.url) serverUrlInput.value = st.server.url;
    if (!serverVersionInput.value && st.server.version) serverVersionInput.value = st.server.version;
    const verLabel = st.server.effectiveVersion || st.server.version || "앱 버전";
    serverInfo.replaceChildren(
      h("div", {
        cls: "pt-muted small",
        text: st.server.source === "env"
          ? `개발용 환경변수로 연결 · 버전 ${verLabel}`
          : `서버 ${hostOf(st.server.url)} · 토큰 저장됨 · 버전 ${verLabel}`,
      }),
      ...(st.server.source === "saved" ? [serverClearBtn] : []),
    );
    notice.classList.toggle("hidden", !st.conn.error);
    notice.textContent = `서버 오류: ${st.conn.error ?? ""}`;

    // 접속자
    const busy = (st.battle && !st.battle.over && !st.battle.watch) || !!st.outgoing || !!st.invite;
    const approved = st.auth.status === "approved";
    const canFight = !!st.companion?.canBattle && !busy;
    const deviceId = st.auth.id || "";
    peopleCount.textContent = String(st.presence.length);
    const peopleNodes: Node[] = [];
    if (st.conn.status === "online" && st.auth.status && st.auth.status !== "approved" && st.auth.status !== "offline") {
      peopleNodes.push(h("div", { cls: "pt-auth-note" }, [
        h("div", {
          cls: "pt-muted small",
          text: st.auth.status === "pending"
            ? `원격 대전·보기·관전은 관리자가 이 기기를 승인한 뒤에 할 수 있어요.`
            : st.auth.status === "revoked"
              ? "승인이 취소된 기기예요. 관리자에게 다시 승인을 요청하세요."
              : "기기 인증을 확인하는 중이에요.",
        }),
        deviceId
          ? h("div", { cls: "pt-row-inline" }, [
            h("code", { cls: "pt-device-id", text: deviceId }),
            h("button", {
              cls: "ghost pt-btn-sm", text: "번호 복사",
              on: {
                click: async () => {
                  try {
                    await navigator.clipboard.writeText(deviceId);
                    flash("기기 번호를 복사했어요");
                  } catch { flash(deviceId); }
                },
              },
            }),
          ])
          : null,
      ]));
    }
    if (!st.presence.length) {
      peopleNodes.push(h("div", {
        cls: "pt-empty-small",
        text: st.conn.status === "online" ? "지금 접속한 사람이 없어요. 접속하면 여기에 보여요." : "연결되지 않았어요. 접속하면 여기에 보여요.",
      }));
    } else {
      for (const p of st.presence) {
        const potomonOk = p.potomon !== false;
        const peekOpen = !!st.peek && st.peek.forId === p.id;
        peopleNodes.push(h("div", { cls: `pt-person${p.mine ? " mine" : ""}` }, [
          h("span", { cls: "pt-avatar", text: String(p.name ?? p.id ?? "?").slice(0, 1) }),
          h("span", { cls: "pt-person-name", text: `${p.name ?? p.id}`, attrs: { title: `${p.name ?? p.id}` } }),
          p.mine ? h("span", { cls: "pt-chip", text: "나" }) : null,
          !p.mine && st.conn.status === "online"
            ? h("span", { cls: "pt-person-actions" }, [
              h("button", {
                cls: `ghost pt-btn-sm${peekOpen ? " active" : ""}`,
                text: peekOpen ? "닫기" : "보기",
                disabled: !potomonOk,
                attrs: !potomonOk ? { title: "상대가 포켓몬을 켜지 않았어요" } : !approved ? { title: "기기 승인 후 볼 수 있어요" } : {},
                on: {
                  click: async () => {
                    if (peekOpen) { st.peek = null; render(); return; }
                    const ask = { forId: p.id, forName: p.name ?? p.id, loading: true };
                    st.peek = ask;
                    st.tab = "battle";
                    render();
                    const r = await bridge.act("peek", p.id);
                    if (st.peek !== ask) return;
                    st.peek = { forId: p.id, forName: p.name ?? p.id, ...(r?.error ? { error: r.error } : r) };
                    render();
                  },
                },
              }),
              h("button", {
                cls: "primary pt-btn-sm", text: "도전",
                disabled: !!busy || !canFight || !approved || !potomonOk,
                attrs: {
                  title: !approved ? "기기 승인 후 도전할 수 있어요"
                    : !canFight ? (busy ? "이미 대전·도전 중이에요" : "대전 팀에 포켓몬을 넣어 주세요")
                      : !potomonOk ? "상대가 포켓몬을 켜지 않았어요" : "도전",
                },
                on: { click: () => run(bridge.act("challenge", p.id, p.name ?? "")) },
              }),
            ])
            : null,
        ]));
        if (peekOpen) peopleNodes.push(renderPeekInline());
      }
    }
    peopleBody.replaceChildren(...peopleNodes);

    // 진행 중인 대전 (관전)
    livesBody.replaceChildren(...(st.lives.length
      ? st.lives.map((m: any) => h("div", { cls: "pt-person" }, [
        h("span", { cls: "pt-person-name", text: `${m.a ?? "?"} vs ${m.b ?? "?"}`, attrs: { title: `${m.a ?? "?"} vs ${m.b ?? "?"}` } }),
        h("button", {
          cls: "ghost pt-btn-sm", text: "관전",
          disabled: !approved || !!busy,
          attrs: { title: !approved ? "기기 승인 후 관전할 수 있어요" : busy ? "이미 대전·도전 중이에요" : "관전" },
          on: { click: () => run(bridge.act("watch", m.id)) },
        }),
      ]))
      : [h("div", { cls: "pt-empty-small", text: "지금 진행 중인 대전이 없어요. 대전이 시작되면 여기에 보여요." })]));
  }

  // ── 탭 ──
  const TAB_LABEL: [Tab, string][] = [["battle", "대전"], ["mon", "내 포켓몬"], ["dex", "도감"], ["bag", "가방"]];
  function renderTabs() {
    const tabs: [Tab, string][] = st.canSpray ? [...TAB_LABEL, ["admin", "관리"]] : TAB_LABEL;
    tabBar.replaceChildren(...tabs.map(([id, label]) => h("button", {
      cls: `pt-tab${st.tab === id ? " active" : ""}`, text: label,
      attrs: { role: "tab", "aria-selected": String(st.tab === id) },
      on: { click: () => { st.tab = id; render(); if (id === "admin") void loadDevices(); } },
    })));
  }

  // ── 대전 허브: 이 PC 대전(AI) 타일 + 상대 보기 ──
  function renderHub(): Node[] {
    const c = st.companion;
    const rec = c?.record;
    const busy = (st.battle && !st.battle.over && !st.battle.watch) || !!st.outgoing || !!st.invite;
    const canFight = !!c?.canBattle && !busy;
    const gymLabel = rec?.nextGym ? `${rec.nextGym.id}번 체육관 · ${rec.nextGym.type} Lv.${rec.nextGym.level}` : "모든 체육관 완료";
    const championLabel = rec?.championOpen ? `챔피언 리그 · Lv.${rec.championLevel}` : null;
    const tiles: Node[] = [
      h("button", {
        cls: "pt-tile", disabled: !canFight,
        on: { click: () => run(bridge.act("wild")) },
      }, [
        h("span", { cls: "pt-tile-icon", text: "🌿" }),
        h("span", { cls: "pt-tile-body" }, [
          h("strong", { text: "야생 대전" }),
          h("small", { text: `오늘 보상 ${rec?.wildLeft ?? 0}번 남음` }),
        ]),
      ]),
      h("button", {
        cls: "pt-tile", disabled: !canFight || (!rec?.championOpen && !rec?.nextGym),
        on: { click: () => run(bridge.act("gym")) },
      }, [
        h("span", { cls: "pt-tile-icon", text: rec?.championOpen ? "👑" : "🏅" }),
        h("span", { cls: "pt-tile-body" }, [
          h("strong", { text: rec?.championOpen ? "챔피언 도전" : "체육관 도전" }),
          h("small", { text: championLabel ?? gymLabel }),
        ]),
      ]),
    ];
    const stats = rec ? h("div", { cls: "pt-stats" }, [
      h("div", { cls: "pt-stat" }, [h("span", { text: "전적" }), h("strong", { text: `${rec.wins}승 ${rec.losses}패` })]),
      h("div", { cls: "pt-stat" }, [h("span", { text: "배지" }), h("strong", { text: `${rec.badges} / ${rec.gyms}` })]),
      h("div", { cls: "pt-stat" }, [h("span", { text: "챔피언" }), h("strong", { text: `${rec.championWins}승` })]),
    ]) : null;
    const hint = !c?.canBattle
      ? h("div", { cls: "pt-hint", text: "대전 팀에 넣은 포켓몬이 있어야 싸울 수 있어요. '내 포켓몬' 탭에서 골라 주세요." })
      : null;

    return [
      section("이 PC에서 싸우기"),
      h("div", { cls: "pt-tiles" }, tiles),
      hint,
      stats,
      st.peek && !st.peek.forId ? renderPeek() : null,
    ].filter(Boolean) as Node[];
  }

  function peekBody(p: any): Child[] {
    if (p.loading) return [h("div", { cls: "pt-muted", text: `${p.forName ?? "상대"} 님에게 묻는 중…` })];
    if (p.error) return [h("div", { cls: "pt-muted", text: p.error })];
    return [
      h("div", { cls: "pt-chips" }, [
        h("span", { cls: "pt-chip", text: `배지 ${p.badges ?? 0}` }),
        h("span", { cls: "pt-chip", text: `챔피언 ${p.championWins ?? 0}승` }),
        h("span", { cls: "pt-chip", text: `${p.wins ?? 0}승 ${p.losses ?? 0}패` }),
        h("span", { cls: "pt-chip", text: `도감 ${p.dex ?? 0}` }),
      ]),
      p.egg ? h("div", { cls: "pt-muted", text: "지금은 알을 품고 있어요." }) : null,
      h("div", { cls: "pt-grid pt-grid-sm" }, (p.party ?? []).map((f: any) => h("div", { cls: "pt-mon-card" }, [
        spriteEl(f.spriteID, f.shiny, false, "md"),
        h("strong", { text: `${f.name} Lv.${f.level}${f.shiny ? " ✨" : ""}` }),
        h("div", { cls: "pt-chips" }, (f.moves ?? []).map((m: string) => h("span", { cls: "pt-chip", text: m }))),
      ]))),
    ];
  }

  /** 접속자 목록 아래 인라인 보기 (Patchbay 와 같음) */
  function renderPeekInline(): HTMLElement {
    const p = st.peek;
    return h("div", { cls: "pt-peek-inline" }, [
      section(`${p.forName ?? "상대"} 포켓몬`, h("button", {
        cls: "ghost pt-btn-sm", text: "닫기",
        on: { click: () => { st.peek = null; render(); } },
      })),
      ...peekBody(p),
    ]);
  }

  function renderPeek(): HTMLElement {
    const p = st.peek;
    const close = h("button", { cls: "ghost pt-btn-sm", text: "닫기", on: { click: () => { st.peek = null; render(); } } });
    return h("div", { cls: "pt-card pt-peek" }, [
      section("상대 포켓몬", close),
      ...peekBody(p),
    ]);
  }

  // 더보기 메뉴가 열린 파티 카드 (key). 다른 동작 뒤에는 닫는다
  let openMenuKey: string | null = null;

  // 파티 카드 한 장: 1행 스프라이트·이름·Lv, 2행 상태 칩(최대 2), 3행 기술 칩(최대 2 + "+N"), 4행 버튼 2개 + 더보기
  function partyCard(p: any): HTMLElement {
    const key = String(p.key);
    const open = openMenuKey === key;
    const status: Node[] = [
      p.main ? h("span", { cls: "pt-chip accent", text: "메인" }) : null,
      p.battle ? h("span", { cls: "pt-chip accent", text: "대전 팀" }) : null,
    ].filter(Boolean) as Node[];
    const moves: string[] = p.moves.length ? p.moves : ["기술 없음"];
    const shown = moves.slice(0, 2);
    const extra = moves.length - shown.length;
    const fullName = `${p.name}${p.shiny ? " ✨" : ""}`;
    return h("div", { cls: `pt-mon-card${p.battle ? " in-team" : ""}` }, [
      h("div", { cls: "pt-mon-top" }, [
        spriteEl(p.spriteID, p.shiny, false, "md"),
        h("div", { cls: "pt-mon-info" }, [
          h("div", { cls: "pt-mon-title" }, [
            h("strong", { cls: "pt-mon-name", text: fullName, attrs: { title: fullName } }),
            h("span", { cls: "pt-chip", text: `Lv.${p.level}` }),
          ]),
        ]),
      ]),
      status.length ? h("div", { cls: "pt-chips" }, status) : null,
      h("div", { cls: "pt-chips" }, [
        ...shown.map((m) => h("span", { cls: "pt-chip outline", text: m, attrs: { title: m } })),
        extra > 0 ? h("span", { cls: "pt-chip outline", text: `+${extra}` }) : null,
      ]),
      h("div", { cls: "pt-mon-actions" }, [
        h("button", { cls: p.battle ? "primary pt-btn-sm" : "ghost pt-btn-sm", text: p.battle ? "팀에서 빼기" : "팀에 넣기", on: { click: () => run(bridge.act("setInTeam", p.key, !p.battle)) } }),
        h("button", {
          cls: "ghost pt-btn-sm", text: "더보기",
          attrs: { "aria-expanded": String(open) },
          on: { click: () => { openMenuKey = open ? null : key; render(); } },
        }),
      ]),
      open ? h("div", { cls: "pt-mon-menu" }, [
        h("button", { cls: "ghost pt-btn-sm", text: "기술 배우기", on: { click: () => { openMenuKey = null; openLearn(p); } } }),
        h("button", { cls: "ghost pt-btn-sm", text: "능력치 수정", on: { click: () => { openMenuKey = null; st.cheatTarget = p.main ? "main" : p.id; render(); } } }),
        !p.main ? h("button", { cls: "ghost pt-btn-sm", text: "메인 지정", on: { click: () => { openMenuKey = null; run(bridge.act("makeMain", p.id)); } } }) : null,
        h("button", {
          cls: "ghost pt-btn-sm pt-text-danger", text: "놓아주기",
          on: {
            click: async () => {
              openMenuKey = null;
              if (!confirm(`${p.name}을(를) 놓아줄까요? 되돌릴 수 없어요.`)) return;
              const r = await run(bridge.act("cheatRelease", p.main ? "main" : p.id));
              if (r?.ok) {
                if (st.cheatTarget === (p.main ? "main" : p.id)) st.cheatTarget = null;
                flash("놓아주었어요");
              }
            },
          },
        }),
      ]) : null,
    ]);
  }

  // ── 내 포켓몬: 현재 개체·알 상점·파티 카드·기술 배우기 ──
  function renderMon(): Node[] {
    const c = st.companion;
    if (!c) return [h("div", { cls: "pt-muted", text: "성장 정보를 불러오는 중…" })];
    const act = c.active;
    const hero = act
      ? h("div", { cls: "pt-card pt-hero" }, [
        spriteEl(act.spriteID, act.shiny, false, "lg"),
        h("div", { cls: "pt-hero-body" }, [
          h("div", { cls: "pt-hero-kicker", text: act.stageLabel }),
          h("h3", { cls: "pt-hero-name", text: `${act.name}${act.shiny ? " ✨" : ""}`, attrs: { title: `${act.name}${act.shiny ? " ✨" : ""}` } }),
          h("div", { cls: "pt-chips" }, [
            act.level != null ? h("span", { cls: "pt-chip", text: `Lv.${act.level}` }) : null,
            act.nature ? h("span", { cls: "pt-chip", text: act.nature }) : null,
            act.rarity ? h("span", { cls: "pt-chip", text: act.rarity }) : null,
          ]),
          h("div", { cls: "pt-progress" }, [h("div", { cls: "pt-progress-bar", attrs: { style: `width:${pct(act.progress)}` } })]),
          h("div", { cls: "pt-muted", text: `다음 단계까지 ${pct(act.progress)}` }),
          h("div", { cls: "pt-row-inline" }, [
            h("button", {
              cls: "ghost pt-btn-sm", text: "능력치 수정",
              on: { click: () => { st.cheatTarget = "main"; render(); } },
            }),
            act.graduated ? null : h("button", {
              cls: "ghost pt-btn-sm", text: "알로 돌아가기",
              on: { click: async () => { if (confirm("지금 포켓몬을 도감에 보관하고 알을 품을까요?")) await run(bridge.act("returnToEgg")); } },
            }),
          ]),
        ]),
      ])
      : h("div", { cls: "pt-card pt-hero" }, [
        h("div", { cls: "pt-sprite pt-sprite-lg pt-egg", text: "🥚" }),
        h("div", { cls: "pt-hero-body" }, [
          h("div", { cls: "pt-hero-kicker", text: "부화 중" }),
          h("h3", { cls: "pt-hero-name", text: c.egg?.tier ?? "알" }),
          h("div", { cls: "pt-progress" }, [h("div", { cls: "pt-progress-bar", attrs: { style: `width:${pct(c.egg?.progress)}` } })]),
          h("div", { cls: "pt-muted", text: `부화까지 ${pct(c.egg?.progress)}` }),
        ]),
      ]);

    const eggShop = h("div", { cls: "pt-card pt-egg-shop" }, [
      section("알 구매"),
      h("div", { cls: "pt-egg-list" }, c.eggs.map((e: any) => {
        const priceLabel = formatTokens(e.price);
        return h("div", { cls: "pt-egg-row" }, [
          h("div", { cls: "pt-egg-info" }, [
            h("strong", { text: e.label }),
            h("small", { text: e.desc }),
          ]),
          h("button", {
            cls: "primary pt-btn-sm pt-price",
            text: priceLabel,
            disabled: !e.canBuy,
            attrs: {
              title: `${e.desc} · ${Number(e.price || 0).toLocaleString()} 토큰`,
            },
            on: {
              click: async () => {
                const r = await run(bridge.act("buyEgg", e.tier));
                if (r?.ok) flash("알을 샀어요");
              },
            },
          }),
        ]);
      })),
    ]);

    const partnerIDs = c.party.filter((p: any) => !p.main).map((p: any) => p.id);
    const party = h("div", { cls: "pt-card" }, [
      section("파티", h("span", { cls: "pt-muted", text: `대전 팀 최대 3마리 · 보관 ${c.storedCount}마리` })),
      c.party.length
        ? h("div", { cls: "pt-grid" }, c.party.map((p: any) => partyCard(p)))
        : h("div", { cls: "pt-empty-box", text: "파티가 비었어요. 알이 부화하면 여기에 들어와요." }),
      c.partners.length ? h("div", { cls: "pt-sub-block" }, [
        h("div", { cls: "pt-muted", text: "보관 중인 동료 (파티 동료는 최대 2마리)" }),
        h("div", { cls: "pt-chips" }, c.partners.map((f: any) => h("button", {
          cls: "pt-chip-btn", text: `${f.name} Lv.${f.level} · 파티에 넣기`,
          on: { click: () => run(bridge.act("setTeam", [...partnerIDs, f.id])) },
        }))),
      ]) : null,
    ]);

    return [
      h("div", { cls: "pt-two-col" }, [hero, eggShop]),
      renderCheatSpecies(c),
      party,
      renderCheatStats(c),
      renderLearn(c),
    ].filter(Boolean) as Node[];
  }

  /** 도감 번호로 새로 추가하거나 메인만 바꾸기 */
  function renderCheatSpecies(c: any): HTMLElement {
    const speciesInput = h("input", {
      cls: "pt-input",
      attrs: { type: "number", min: "1", max: "1025", placeholder: "도감 번호 (예: 25, 384)", value: String(c.active?.speciesID ?? "") },
    }) as HTMLInputElement;
    return h("div", { cls: "pt-card pt-cheat" }, [
      section("포켓몬 추가 · 바꾸기"),
      h("div", { cls: "pt-muted small", text: "새로 추가하면 보관 동료로 생기고 파티에 자리가 있으면 들어갑니다. 메인 바꾸기는 지금 메인만 그 종으로 바꿉니다. 놓아주기는 파티 카드 더보기에 있어요." }),
      h("div", { cls: "pt-row-inline" }, [
        speciesInput,
        h("button", {
          cls: "primary pt-btn-sm", text: "새로 추가",
          on: {
            click: async () => {
              const id = Number(speciesInput.value);
              const r = await run(bridge.act("cheatAdd", id));
              if (r?.ok) flash("포켓몬을 추가했어요");
            },
          },
        }),
        h("button", {
          cls: "ghost pt-btn-sm", text: "메인 바꾸기",
          on: {
            click: async () => {
              const id = Number(speciesInput.value);
              const r = await run(bridge.act("cheatSetSpecies", id));
              if (r?.ok) flash("메인을 바꿨어요");
            },
          },
        }),
      ]),
    ]);
  }

  /** 레벨·개체값·실전 능력치 보정 */
  function renderCheatStats(c: any): HTMLElement | null {
    if (!st.cheatTarget) return null;
    const p = c.party.find((x: any) => (st.cheatTarget === "main" ? x.main : x.id === st.cheatTarget));
    if (!p) return h("div", { cls: "pt-card pt-cheat" }, [
      section("능력치 수정"),
      h("div", { cls: "pt-muted", text: "대상을 찾지 못했어요." }),
      h("button", { cls: "ghost pt-btn-sm", text: "닫기", on: { click: () => { st.cheatTarget = null; render(); } } }),
    ]);
    const levelInput = h("input", { cls: "pt-input", attrs: { type: "number", min: "1", max: "100", value: String(p.level ?? 5) } }) as HTMLInputElement;
    const shinyBox = h("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    shinyBox.checked = !!p.shiny;
    const natureSel = h("select", { cls: "pt-input pt-select" }, NATURE_OPTS.map(([id, ko]) =>
      h("option", { text: ko, attrs: { value: id, ...(p.natureId === id ? { selected: "selected" } : {}) } }),
    )) as HTMLSelectElement;
    const ivInputs: Record<string, HTMLInputElement> = {};
    for (const [k] of IV_KEYS) {
      ivInputs[k] = h("input", {
        cls: "pt-input pt-input-sm",
        attrs: { type: "number", min: "0", max: "31", value: String(p.ivs?.[k] ?? 0) },
      }) as HTMLInputElement;
    }
    const ovInputs: Record<string, HTMLInputElement> = {};
    for (const [k] of IV_KEYS) {
      ovInputs[k] = h("input", {
        cls: "pt-input pt-input-sm",
        attrs: {
          type: "number", min: "1", max: "99999",
          placeholder: "자동",
          value: p.statOverride?.[k] != null ? String(p.statOverride[k]) : "",
        },
      }) as HTMLInputElement;
    }
    const close = h("button", { cls: "ghost pt-btn-sm", text: "닫기", on: { click: () => { st.cheatTarget = null; render(); } } });
    return h("div", { cls: "pt-card pt-cheat" }, [
      section(`${p.name} · 능력치 수정`, close),
      h("div", { cls: "pt-cheat-grid" }, [
        h("label", { cls: "pt-cheat-field" }, [h("span", { text: "레벨 (1–100)" }), levelInput]),
        h("label", { cls: "pt-cheat-field" }, [h("span", { text: "성격" }), natureSel]),
        h("label", { cls: "pt-switch-row pt-cheat-field" }, [h("span", { text: "이로치" }), shinyBox]),
      ]),
      h("div", { cls: "pt-muted small", text: "개체값 (0–31)" }),
      h("div", { cls: "pt-cheat-grid" }, IV_KEYS.map(([k, label]) =>
        h("label", { cls: "pt-cheat-field" }, [h("span", { text: label }), ivInputs[k]]),
      )),
      h("div", { cls: "pt-muted small", text: "실전 능력치 보정 (비우면 계산값 사용, 1–99999)" }),
      h("div", { cls: "pt-cheat-grid" }, IV_KEYS.map(([k, label]) =>
        h("label", { cls: "pt-cheat-field" }, [h("span", { text: label }), ovInputs[k]]),
      )),
      h("div", { cls: "pt-row-inline" }, [
        h("button", {
          cls: "primary pt-btn-sm", text: "적용",
          on: {
            click: async () => {
              const ivs: Record<string, number> = {};
              const statOverride: Record<string, number | ""> = {};
              for (const [k] of IV_KEYS) {
                ivs[k] = Number(ivInputs[k].value);
                const raw = ovInputs[k].value.trim();
                statOverride[k] = raw === "" ? "" : Number(raw);
              }
              const r = await run(bridge.act("cheatEdit", st.cheatTarget === "main" ? "main" : p.id, {
                level: Number(levelInput.value),
                ivs,
                shiny: shinyBox.checked,
                nature: natureSel.value,
                statOverride,
              }));
              if (r?.ok) flash("능력치를 저장했어요");
            },
          },
        }),
        h("button", {
          cls: "ghost pt-btn-sm", text: "보정 지우기",
          on: {
            click: async () => {
              const r = await run(bridge.act("cheatEdit", st.cheatTarget === "main" ? "main" : p.id, { statOverride: null }));
              if (r?.ok) flash("실전 보정을 지웠어요");
            },
          },
        }),
        h("button", {
          cls: "ghost pt-btn-sm", text: "개체값 올맥스",
          on: {
            click: () => {
              for (const [k] of IV_KEYS) ivInputs[k].value = "31";
              levelInput.value = "100";
            },
          },
        }),
      ]),
    ]);
  }

  // 기술 가르치기 패널 (기술 목록은 openLearn 에서 받아 둔다)
  let slotSelect: HTMLSelectElement | null = null;
  function renderLearn(c: any): HTMLElement | null {
    if (!st.learn) return null;
    const learnSlotCount = c.party.find((p: any) => p.id === st.learn!.id)?.moves?.length ?? 0;
    slotSelect = h("select", { cls: "pt-input pt-select", attrs: { title: "바꿀 기술 칸" } }, [1, 2, 3, 4].map((k) => h("option", { text: `${k}번 칸`, attrs: { value: String(k) } })));
    slotSelect.hidden = learnSlotCount < 4;
    return h("div", { cls: "pt-card pt-learn" }, [
      section(`${st.learn.name} · 기술 가르치기`, h("button", { cls: "ghost pt-btn-sm", text: "닫기", on: { click: () => { st.learn = null; render(); } } })),
      st.learn.moves.length
        ? h("div", { cls: "pt-chips" }, st.learn.moves.map((m) => h("button", {
          cls: "pt-chip-btn", text: `${st.moveKo[m] ?? m} 배우기`,
          on: { click: async () => {
            const slot = slotSelect && !slotSelect.hidden ? Number(slotSelect.value) : null;
            const r = await run(bridge.act("teach", st.learn!.id, m, slot));
            if (r?.ok) { st.learn = null; flash("기술을 가르쳤어요"); render(); }
          } },
        })))
        : h("div", { cls: "pt-muted", text: "배울 수 있는 기술이 없어요. 기술머신이 필요해요." }),
      h("div", { cls: "pt-learn-actions" }, [
        slotSelect,
        h("button", { cls: "ghost pt-btn-sm", text: "기술 되돌리기", on: { click: async () => { const r = await run(bridge.act("resetMoves", st.learn!.id)); if (r?.ok) flash("기술을 되돌렸어요"); } } }),
      ]),
    ]);
  }

  async function openLearn(p: any) {
    const moves: string[] = await bridge.act("learnable", p.id).then((r: any) => (Array.isArray(r) ? r : []));
    if (!Object.keys(st.moveKo).length) st.moveKo = (await bridge.act("moveNames")) ?? {};
    st.learn = { id: p.id, name: p.name, moves };
    render();
  }

  // ── 도감 ──
  function renderDex(): Node[] {
    const c = st.companion;
    if (!c) return [h("div", { cls: "pt-muted", text: "불러오는 중…" })];
    const list = c.dex as any[];
    const rarities = ["보통", "희귀", "레어", "전설"];
    // 한 줄 요약: 0마리인 등급은 뺀다
    const parts = [`도감 ${list.length}마리`];
    for (const r of rarities) {
      const n = list.filter((e) => e.rarity === r).length;
      if (n > 0) parts.push(`${r} ${n}`);
    }
    return [
      h("div", { cls: "pt-summary", text: parts.join(" · "), attrs: { title: parts.join(" · ") } }),
      list.length
        ? h("div", { cls: "pt-grid" }, list.map((e) => h("div", { cls: `pt-mon-card${e.shiny ? " shiny" : ""}` }, [
          h("div", { cls: "pt-mon-top" }, [
            spriteEl(e.speciesID, e.shiny, false, "md"),
            h("div", { cls: "pt-mon-info" }, [
              nameSlot(e.speciesID, "pt-name"),
              h("div", { cls: "pt-chips" }, [
                h("span", { cls: "pt-chip", text: e.rarity }),
                e.shiny ? h("span", { cls: "pt-chip accent", text: "이로치 ✨" }) : null,
                e.nature ? h("span", { cls: "pt-chip", text: e.nature }) : null,
              ]),
            ]),
            // 상태 칩은 카드 오른쪽 위에 하나: 보관은 ok, 졸업·놓아줌은 중립
            h("span", { cls: `pt-chip pt-chip-status${e.kind === "보관" ? " ok" : ""}`, text: e.kind, attrs: { title: e.kind } }),
          ]),
        ])))
        : h("div", { cls: "pt-empty-box", text: "아직 도감이 비어 있어요. 포켓몬을 졸업시키면 여기에 남아요." }),
    ];
  }

  // ── 가방 ──
  function renderBag(): Node[] {
    const c = st.companion;
    if (!c) return [h("div", { cls: "pt-muted", text: "불러오는 중…" })];
    return [
      h("div", { cls: "pt-grid" }, c.items.map((it: any) => h("div", { cls: "pt-item-card" }, [
        h("div", { cls: "pt-item-top" }, [
          h("span", { cls: "pt-item-emoji", text: it.emoji }),
          h("span", { cls: "pt-item-count", text: `× ${it.count}` }),
        ]),
        h("strong", { text: it.label }),
        h("small", { cls: "pt-muted", text: it.desc }),
        h("div", { cls: "pt-item-actions" }, [
          it.price != null
            ? h("button", { cls: "primary pt-btn-sm pt-price", text: `구매 ${it.price.toLocaleString()}`, disabled: !it.canBuy, on: { click: () => run(bridge.act("buyItem", it.kind, 1)) } })
            : null,
          it.kind === "rareCandy" ? h("button", { cls: "ghost pt-btn-sm", text: "사용", disabled: it.count < 1, on: { click: () => run(bridge.act("useCandy", 1)) } }) : null,
          it.kind === "mint" ? h("button", {
            cls: "ghost pt-btn-sm", text: "사용", disabled: it.count < 1,
            on: { click: async () => { const r = await run(bridge.act("useMint")); if (r?.ok) flash(`성격이 ${r.nature}(으)로 바뀌었어요`); } },
          }) : null,
        ]),
      ]))),
    ];
  }

  // ── 관리 (관리자 + 승인된 기기만) ──
  async function loadDevices() {
    const r = await bridge.act("devices");
    st.devices = r?.error ? null : Array.isArray(r) ? r : Array.isArray(r?.devices) ? r.devices : [];
    if (r?.error) flash(r.error);
    if (st.tab === "admin") render();
  }
  function renderAdmin(): Node[] {
    const devices = st.devices ?? [];
    const nameBox = h("input", { cls: "pt-input", attrs: { placeholder: "승인할 때 붙일 이름", maxlength: "30" } }) as HTMLInputElement;
    const timeBox = h("input", { cls: "pt-input", attrs: { type: "datetime-local" } }) as HTMLInputElement;
    const dailyBox = h("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    const deviceRows = devices.map((d: any) => h("div", { cls: "pt-person" }, [
      h("span", { cls: "pt-person-name", text: `${d.name ?? d.id}${d.admin ? " · 관리자" : ""}` }),
      h("span", { cls: "pt-tag", text: d.status ?? "" }),
      h("span", { cls: "pt-person-actions" }, [
        d.status !== "approved" ? h("button", { cls: "ghost pt-btn-sm pt-text-ok", text: "승인", on: { click: async () => { await run(bridge.act("approveDevice", d.id, nameBox.value.trim())); await loadDevices(); } } }) : null,
        d.status === "approved" ? h("button", { cls: "ghost pt-btn-sm", text: "취소", on: { click: async () => { await run(bridge.act("revokeDevice", d.id)); await loadDevices(); } } }) : null,
        h("button", { cls: "ghost pt-btn-sm pt-text-danger", text: "삭제", on: { click: async () => { if (!confirm("이 기기를 목록에서 지울까요?")) return; await run(bridge.act("forgetDevice", d.id)); await loadDevices(); } } }),
      ]),
    ]));
    const plans = st.sprayPlans.map((p) => h("div", { cls: "pt-person" }, [
      h("span", { cls: "pt-person-name", text: `${new Date(p.at).toLocaleString()}${p.daily ? " · 매일" : ""}` }),
      h("button", { cls: "ghost pt-btn-sm pt-text-danger", text: "삭제", on: { click: () => run(bridge.act("removeSprayPlan", p.id)) } }),
    ]));
    return [
      h("div", { cls: "pt-two-col" }, [
        h("div", { cls: "pt-card" }, [
          section("사탕 뿌리기", h("span", { cls: "pt-muted small", text: "접속한 모두에게 띄움" })),
          h("button", {
            cls: "primary", text: "지금 뿌리기",
            on: { click: async () => { const r = await run(bridge.act("spray")); if (r?.to !== undefined) flash(`${r.to}명에게 뿌렸어요`); } },
          }),
          h("div", { cls: "pt-sub-block" }, [
            h("div", { cls: "pt-muted small", text: "예약 (지금 이후 60일 안, 최대 20개)" }),
            h("div", { cls: "pt-row-inline" }, [
              timeBox,
              h("label", { cls: "pt-check" }, [dailyBox, h("span", { text: "매일" })]),
              h("button", {
                cls: "ghost pt-btn-sm", text: "예약 추가",
                on: { click: async () => { const at = new Date(timeBox.value).getTime(); if (!Number.isFinite(at)) return flash("시간을 고르세요"); await run(bridge.act("addSprayPlan", at, dailyBox.checked)); } },
              }),
            ]),
          ]),
          plans.length ? h("div", { cls: "pt-side-list" }, plans) : h("div", { cls: "pt-empty-small", text: "예약된 사탕 뿌리기가 없어요. 시간을 고르고 예약 추가를 누르세요." }),
        ]),
        h("div", { cls: "pt-card" }, [
          section("기기 관리", h("button", { cls: "ghost pt-btn-sm", text: "새로고침", on: { click: () => loadDevices() } })),
          nameBox,
          devices.length ? h("div", { cls: "pt-side-list" }, deviceRows) : h("div", { cls: "pt-empty-box", text: "기기 목록이 없거나 아직 불러오지 않았어요. 새로고침을 누르세요." }),
        ]),
      ]),
    ];
  }

  // 허브 콘텐츠 — 대전 중에도 유지 (아레나는 별도 플로트)
  function renderContent() {
    contentBody.classList.remove("hidden");
    const nodes: Node[] =
      st.tab === "battle" ? renderHub()
        : st.tab === "mon" ? renderMon()
          : st.tab === "dex" ? renderDex()
            : st.tab === "bag" ? renderBag()
              : renderAdmin();
    contentBody.replaceChildren(...nodes);
  }

  // 전투 기록 한 줄 설명 (battle 이벤트 이름 기준)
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
    const p = Math.max(0, Math.min(100, Math.round((f.hp / Math.max(1, f.maxHp)) * 100)));
    return h("div", { cls: `pt-hud${mine ? " mine" : ""}` }, [
      spriteEl(f.spriteID, f.shiny, mine, "md"),
      h("div", { cls: "pt-hud-info" }, [
        h("div", { cls: "pt-hud-top" }, [
          h("strong", { text: name || (mine ? "나" : "상대") }),
          nameSlot(f.speciesID, "pt-muted small"),
          f.status ? h("span", { cls: "pt-badge", text: f.status }) : null,
        ]),
        h("div", { cls: "pt-hp" }, [h("div", { cls: `pt-hp-bar${p < 25 ? " low" : p < 50 ? " mid" : ""}`, attrs: { style: `width:${p}%` } })]),
        h("div", { cls: "pt-muted small", text: `HP ${f.hp} / ${f.maxHp} · 남은 ${f.left}/${f.size}` }),
      ]),
    ]);
  }

  // 대전 화면 (전투 기록·HUD·기술 버튼)
  function renderArena() {
    const b = st.battle;
    chatForm.classList.toggle("hidden", !b || !!b.local);
    if (!b) { arenaBody.replaceChildren(); return; }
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
    const moveButtons = b.watch || b.local ? [] : moves.map((m: any, i: number) => h("button", {
      cls: "pt-move", disabled: !myTurn, on: { click: () => bridge.choose(i) },
    }, [
      h("span", { cls: `pt-type pt-type-${m.type}`, text: TYPE_KO[m.type] ?? m.type }),
      h("strong", { text: m.name }),
      h("span", { cls: "pt-muted small", text: m.power ? `위력 ${m.power}` : "변화" }),
    ]));
    const logLines = frames.map((f: any) => describe(f.event, names, mySide)).filter(Boolean).slice(-40);
    const log = h("div", { cls: "pt-log" }, logLines.map((t: string) => h("div", { text: t })));
    queueMicrotask(() => { log.scrollTop = log.scrollHeight; });
    const turnText = b.over ? "" : b.watch ? "관전 중" : myTurn ? "내 차례 — 기술을 고르세요" : "상대 차례를 기다리는 중…";

    arenaBody.replaceChildren(
      h("div", { cls: "pt-versus" }, [h("span", { text: myName }), h("span", { cls: "pt-vs", text: "VS" }), h("span", { text: foeName })]),
      h("div", { cls: "pt-huds" }, [renderHud(last, mySide as "a" | "b", mySide, myName), renderHud(last, foeSide as "a" | "b", mySide, foeName)]),
      resultText ? h("div", { cls: "pt-result", text: resultText }) : h("div", { cls: "pt-turn", text: turnText }),
      ...(b.note ? [h("div", { cls: "pt-note", text: b.note })] : []),
      ...(moveButtons.length ? [h("div", { cls: "pt-moves" }, moveButtons)] : []),
      h("div", { cls: "pt-actions" }, [
        !b.over && !b.watch && !b.local ? h("button", { cls: "ghost pt-text-danger", text: "항복", on: { click: () => bridge.surrender() } }) : null,
        h("button", {
          cls: "ghost", text: b.over || b.watch || b.local ? "닫기" : "나가기",
          on: {
            click: () => {
              if (!b.local) bridge.leave();
              st.battle = null;
              render();
              arenaDismiss?.();
            },
          },
        }),
      ]),
      section("전투 기록"),
      log,
      ...(b.chat?.length ? [h("div", { cls: "pt-chat" }, b.chat.map((c: any) => h("div", { cls: `pt-chat-line${c.mine ? " mine" : ""}` }, [
        h("strong", { text: `${c.name}: ` }), h("span", { text: c.text }),
      ])))] : []),
    );
  }

  // 대전 중 알림 배너 (초대·도전 대기)
  function renderBanner() {
    if (st.invite) {
      const inv = st.invite;
      const left = h("span", { cls: "pt-countdown" });
      const tick = () => { left.textContent = `${Math.max(0, Math.ceil((inv.until - Date.now()) / 1000))}초`; };
      tick();
      const timer = setInterval(tick, 500);
      banner.replaceChildren(
        h("div", { cls: "pt-banner-text", text: `${inv.fromName} 님이 ${inv.size}마리 대전을 신청했어요` }),
        left,
        h("button", { cls: "primary pt-btn-sm", text: "수락", on: { click: async () => { clearInterval(timer); await run(bridge.act("respond", true)); } } }),
        h("button", { cls: "ghost pt-btn-sm", text: "거절", on: { click: async () => { clearInterval(timer); await bridge.act("respond", false); } } }),
      );
      banner.classList.remove("hidden");
      return;
    }
    if (st.outgoing) {
      banner.replaceChildren(
        h("div", { cls: "pt-banner-text", text: `${st.outgoing.foeName} 님의 답을 기다리는 중…` }),
        h("button", { cls: "ghost pt-btn-sm", text: "도전 취소", on: { click: () => bridge.leave() } }),
      );
      banner.classList.remove("hidden");
      return;
    }
    banner.classList.add("hidden");
  }

  // 떠다니는 사탕 (관리자가 뿌린 것)
  const candyEls = new Map<string, HTMLElement>();
  function showCandyEl(id: string, ms: number) {
    if (candyEls.has(id)) return;
    const el = h("button", {
      cls: "pt-candy", text: "🍬",
      attrs: { "aria-label": "이상한 사탕 줍기", style: `left:${10 + Math.random() * 70}%;top:${15 + Math.random() * 60}%` },
      on: { click: async () => { const r = await bridge.act("claimCandy", id); if (r?.ok) flash(`사탕을 주웠어요 (가방 ${r.count}개)`); removeCandy(id); } },
    });
    candyEls.set(id, el);
    candyLayer.append(el);
    setTimeout(() => removeCandy(id), ms);
  }
  function removeCandy(id: string) {
    candyEls.get(id)?.remove();
    candyEls.delete(id);
  }

  // 툴바 오른쪽 토큰 재화
  function renderTokens() {
    const c = st.companion;
    tokenEl.classList.toggle("hidden", !c);
    tokenEl.replaceChildren(
      h("span", { cls: "pt-token-label", text: "토큰" }),
      h("strong", {
        cls: "pt-token-value",
        text: c ? formatTokens(c.balance) : "",
        attrs: c ? { title: c.balance.toLocaleString() } : {},
      }),
    );
  }

  function render() {
    renderTokens();
    renderSide();
    renderTabs();
    renderBanner();
    renderContent();
    renderArena();
  }

  // ── 상태 구독 ──
  bridge.onEvent((ev, data) => {
    switch (ev) {
      case "potomon:state":
        Object.assign(st, {
          conn: data.conn, auth: data.auth, canSpray: data.canSpray, silent: data.silent, presence: data.presence ?? [],
          lives: data.lives ?? [], battle: data.battle ?? st.battle, companion: data.companion ?? null,
          sprayPlans: data.sprayPlans ?? [], configured: !!data.configured, server: data.server ?? st.server,
        });
        if (!data.canSpray && st.tab === "admin") st.tab = "battle";
        break;
      case "potomon:toast": flash(String(data)); break;
      case "potomon:battle-error": flash(String(data)); break;
      case "potomon:battle": st.battle = data?.closed ? null : data; break;
      case "potomon:invite": st.invite = data; break;
      case "potomon:outgoing": st.outgoing = data; break;
      case "potomon:live": st.lives = data ?? []; break;
      case "potomon:candy":
        if (data?.gone) removeCandy(data.id); else showCandyEl(data.id, data.ms ?? 45_000);
        break;
      case "potomon:devices-changed":
        if (st.tab === "admin") void loadDevices();
        break;
      default: return;
    }
    render();
  });

  let loaded = false;
  async function load() {
    const s = await bridge.state();
    Object.assign(st, {
      conn: s.conn, auth: s.auth, canSpray: s.canSpray, silent: s.silent, presence: s.presence ?? [], lives: s.lives ?? [],
      battle: s.battle ?? null, configured: !!s.configured, companion: s.companion ?? null, sprayPlans: s.sprayPlans ?? [],
      server: s.server ?? st.server,
    });
    loaded = true;
    render();
  }

  return {
    show() {
      if (!loaded) void load();
      else render();
    },
    hide() {},
    mountArena(el: HTMLElement) {
      el.replaceChildren(arenaWrap);
    },
    onArenaDismiss(cb: () => void) {
      arenaDismiss = cb;
    },
  };
}
