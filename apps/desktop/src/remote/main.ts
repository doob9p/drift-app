/** The phone page: agent cards, their conversation and terminal, approvals and input. */
import type { RemoteCard, RemoteDoc, RemoteKey, RemoteScreen, RemoteState } from "../shared/remote-core";
import { call } from "./api";
import { avatar, chatView, shortTime } from "./chat";
import { docList, docView } from "./docs";
import { el, icon } from "./dom";
import { promptList } from "./prompts";
import { statusLabel, t } from "./strings";
import { terminalView } from "./terminal";
import "./style.css";

const KEYS: [RemoteKey, string][] = [
  ["esc", "Esc"],
  ["tab", "Tab"],
  ["shiftTab", "⇧Tab"],
  ["up", "↑"],
  ["down", "↓"],
  ["left", "←"],
  ["right", "→"],
  ["enter", "⏎"],
  ["ctrlC", "^C"],
];

const root = document.getElementById("app")!;
let state: RemoteState = { cards: [], prompts: [] };
let stream: EventSource | null = null;
let openCard: string | null = null;
let tab: "chat" | "terminal" = "chat";
let home: "chats" | "docs" = "chats";
let update: () => void = () => {};
let cleanup: () => void = () => {};
let term: ReturnType<typeof terminalView> | null = null;

const banner = el("div", { className: "banner", hidden: true });
const BACK = "M15 5l-7 7 7 7";

const backButton = (onclick: () => void) =>
  el("button", { type: "button", className: "icon", ariaLabel: "Back", onclick }, icon(BACK));

const brand = () =>
  el(
    "header",
    { className: "brand" },
    el("img", { className: "mark", src: "/mark.png", alt: "" }),
    el("img", { className: "word", src: "/word.png", alt: "Drift" }),
    el("span", { textContent: t("connected") })
  );

/** `withPaste`: a home-screen app cannot be opened by the camera, so it takes the link as text. */
function showMessage(text: string, withPaste = true): void {
  stream?.close();
  stream = null;
  cleanup();
  cleanup = () => {};
  update = () => {};
  const link = el("input", { type: "text", placeholder: t("pasteLink"), autocomplete: "off" });
  const form = el("form", { className: "pair" }, link, el("button", { className: "primary", textContent: t("connect") }));
  form.onsubmit = (e) => {
    e.preventDefault();
    const code = /code=([\w-]+)/.exec(link.value)?.[1];
    if (code) void pair(code).then(start);
  };
  root.replaceChildren(el("p", { className: "message", textContent: text }), withPaste ? form : "");
}

/** Trades the one-time code for this device's cookie. */
async function pair(code: string): Promise<boolean> {
  const name = /iPhone/.test(navigator.userAgent)
    ? "iPhone"
    : /iPad/.test(navigator.userAgent)
      ? "iPad"
      : /Android/.test(navigator.userAgent)
        ? "Android"
        : "Browser";
  const ok = (await call("/api/pair", { code, name })).status === 200;
  if (!ok) showMessage(t("badCode"));
  return ok;
}

function connect(): void {
  stream?.close();
  const query = openCard && tab === "terminal" ? `?card=${encodeURIComponent(openCard)}` : "";
  const next = new EventSource(`/api/events${query}`);
  stream = next;
  const on = <T>(event: string, handle: (data: T) => void) =>
    next.addEventListener(event, (e) => handle(JSON.parse((e as MessageEvent<string>).data) as T));
  on<RemoteState>("state", (data) => {
    state = data;
    banner.hidden = true;
    update();
  });
  on<RemoteScreen>("screen", (s) => term?.screen(s));
  on<string>("out", (data) => term?.out(data));
  on<{ cols: number; rows: number }>("size", (s) => term?.resize(s.cols, s.rows));
  next.onerror = () => {
    banner.textContent = t("offline");
    banner.hidden = false;
    // A dropped link retries by itself; a refused one (unpaired, card gone) does not.
    void call("/api/state").then((res) => {
      if (stream !== next) return;
      if (res.status === 401) showMessage(t("unpaired"));
      else if (next.readyState === EventSource.CLOSED) {
        openCard = null;
        setTimeout(home === "docs" ? showDocs : showList, 2000);
      }
    });
  };
}

const waiting = (c: RemoteCard) => c.status === "waiting" || state.prompts.some((p) => p.cardId === c.cardId);

function homeTabs(on: "chats" | "docs"): HTMLElement {
  const tab = (name: "chats" | "docs", go: () => void) =>
    el("button", { type: "button", className: name === on ? "on" : "", textContent: t(name), onclick: go });
  return el("nav", { className: "tabbar" }, tab("chats", showList), tab("docs", showDocs));
}

function leave(): void {
  cleanup();
  cleanup = () => {};
  update = () => {};
  openCard = null;
}

function showList(): void {
  leave();
  home = "chats";
  const list = el("div", { className: "scroll list" });
  root.replaceChildren(brand(), banner, list, homeTabs("chats"));
  update = () => {
    const cards = [...state.cards].sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
    list.replaceChildren(
      ...(cards.length
        ? cards.map((c) => {
            const status = waiting(c) ? "waiting" : c.status;
            return el(
              "button",
              { type: "button", className: "row", onclick: () => showCard(c.cardId) },
              avatar(c.agent),
              el(
                "span",
                {},
                el(
                  "span",
                  { className: "head" },
                  el("b", { textContent: c.title }),
                  c.last?.at && el("time", { textContent: shortTime(c.last.at) })
                ),
                el("small", { textContent: c.last?.text || `${c.folder} · ${c.agent}` }),
                el("em", { className: status, textContent: statusLabel(status) })
              )
            );
          })
        : [el("p", { className: "message", textContent: t("empty") })])
    );
  };
  update();
  connect();
}

function showDocs(): void {
  leave();
  home = "docs";
  root.replaceChildren(
    brand(),
    banner,
    docList(showDoc),
    homeTabs("docs")
  );
  connect();
}

function showDoc(doc: RemoteDoc): void {
  leave();
  const view = docView(doc);
  cleanup = view.dispose;
  root.replaceChildren(
    el(
      "header",
      {},
      backButton(showDocs),
      el("h1", { textContent: doc.title })
    ),
    banner,
    view.node
  );
}

/** What was typed but not sent, per card. */
const drafts = new Map<string, string>();

function showCard(cardId: string): void {
  cleanup();
  openCard = cardId;
  tab = "chat";
  const agent = state.cards.find((c) => c.cardId === cardId)?.agent ?? "claude";
  const title = el("h1");
  const status = el("small", { className: "status" });
  const body = el("div", { className: "body" });
  const error = el("div", { className: "toast", hidden: true });
  let errorTimer = 0;
  const fail = (message: string) => {
    error.textContent = message;
    error.hidden = false;
    window.clearTimeout(errorTimer);
    errorTimer = window.setTimeout(() => (error.hidden = true), 4000);
  };
  const prompts = promptList(fail);
  let chat: ReturnType<typeof chatView> | null = null;

  const input = el("textarea", { rows: 1, placeholder: t("placeholder"), value: drafts.get(cardId) ?? "" });
  const send = el("button", { type: "button", className: "send", ariaLabel: t("send") }, icon("M12 19V5M6 11l6-6 6 6"));
  const typed = () => {
    drafts.set(cardId, input.value);
    send.disabled = !input.value.trim();
  };
  input.oninput = typed;
  typed();
  // Tapping a button must not take focus from the text box, or the keyboard closes.
  const keepKeyboard = (e: Event) => e.preventDefault();
  send.onpointerdown = keepKeyboard;
  send.onclick = async () => {
    const text = input.value;
    if (!text.trim()) return;
    send.disabled = true;
    const res = await call("/api/send", { card: cardId, text });
    send.disabled = false;
    if (res.status !== 200) {
      fail(res.status === 409 ? t("awaiting") : t("sendFailed"));
      return;
    }
    input.value = "";
    typed();
    chat?.sent(text);
  };
  // With a real keyboard Enter sends; on a touch keyboard it is a new line.
  input.onkeydown = (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || !matchMedia("(pointer: fine)").matches) return;
    e.preventDefault();
    send.click();
  };

  const keys = el(
    "div",
    { className: "keys" },
    ...KEYS.map(([key, label]) =>
      el("button", {
        type: "button",
        textContent: label,
        onpointerdown: keepKeyboard,
        onclick: async () => {
          if ((await call("/api/key", { card: cardId, key })).status !== 200) fail(t("sendFailed"));
        },
      })
    )
  );
  const drawer = el("div", { className: "drawer", hidden: true }, keys);
  const more = el("button", {
    type: "button",
    className: "more",
    ariaLabel: t("keys"),
    onpointerdown: keepKeyboard,
    onclick: () => showKeys(drawer.hidden),
  }, icon("M12 5v14M5 12h14"));
  function showKeys(on: boolean): void {
    drawer.hidden = !on;
    more.classList.toggle("on", on);
  }

  let stopView: () => void = () => {};
  const toggle = el("button", {
    type: "button",
    className: "icon toggle",
    ariaLabel: t("terminal"),
    onclick: () => select(tab === "chat" ? "terminal" : "chat"),
  }, icon("M4 6l6 6-6 6M13 18h7"));
  function select(name: "chat" | "terminal"): void {
    tab = name;
    stopView();
    term = null;
    chat = null;
    toggle.classList.toggle("on", name === "terminal");
    // The terminal is driven with keys, so they are out without asking.
    showKeys(name === "terminal");
    if (name === "chat") {
      const view = chatView(cardId, agent);
      chat = view;
      stopView = view.stop;
      body.replaceChildren(view.node);
    } else {
      const view = terminalView();
      term = view;
      stopView = () => view.dispose();
      body.replaceChildren(view.node);
    }
    update();
    connect();
  }

  root.replaceChildren(
    el(
      "header",
      {},
      backButton(showList),
      el("div", { className: "title" }, title, status),
      toggle
    ),
    banner,
    body,
    prompts.node,
    error,
    el("footer", {}, el("div", { className: "composer" }, more, input, send), drawer)
  );
  update = () => {
    const card = state.cards.find((c) => c.cardId === cardId);
    if (!card) {
      showList();
      return;
    }
    title.textContent = card.title;
    const current = waiting(card) ? "waiting" : card.status;
    status.textContent = `${card.agent.charAt(0).toUpperCase()}${card.agent.slice(1)} · ${statusLabel(current)}`;
    status.className = `status ${current}`;
    chat?.busy(current === "running");
    prompts.update(state.prompts.filter((p) => p.cardId === cardId));
  };
  cleanup = () => {
    stopView();
    term = null;
    window.clearTimeout(errorTimer);
  };
  select(tab);
}

/**
 * The keyboard covers the page on iOS without resizing it: fit the app to what
 * is visible, so the text box sits on the keyboard like in a messenger.
 */
function followKeyboard(): void {
  const view = window.visualViewport;
  if (!view) return;
  const fit = () => {
    // Pinch zoom also shrinks the visual viewport: leave the page alone then.
    if (view.scale > 1.01) return;
    root.style.height = `${view.height}px`;
    window.scrollTo(0, 0);
  };
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  fit();
}

async function start(paired?: boolean): Promise<void> {
  if (paired === false) return;
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  if (code) {
    // The code is single-use; keep it out of history and the home-screen shortcut.
    history.replaceState(null, "", location.pathname);
    if (!(await pair(code))) return;
  }
  const res = await call("/api/state");
  if (res.status === 401) {
    showMessage(t("unpaired"));
    return;
  }
  if (res.status === 200) state = res.body as unknown as RemoteState;
  followKeyboard();
  showList();
}

// Safari drops the stream in the background; come back with a fresh screen.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && stream) connect();
});

void start();
