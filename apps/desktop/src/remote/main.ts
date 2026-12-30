/** The phone page: agent cards, their conversation and terminal, approvals and input. */
import type { RemoteCard, RemoteKey, RemoteScreen, RemoteState } from "../shared/remote-core";
import { call } from "./api";
import { chatView } from "./chat";
import { el } from "./dom";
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
let update: () => void = () => {};
let cleanup: () => void = () => {};
let term: ReturnType<typeof terminalView> | null = null;

const banner = el("div", { className: "banner", hidden: true });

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
        setTimeout(showList, 2000);
      }
    });
  };
}

const dot = (status: string) => el("i", { className: `dot ${status}` });

function showList(): void {
  cleanup();
  cleanup = () => {};
  openCard = null;
  const list = el("div", { className: "scroll list" });
  root.replaceChildren(el("header", {}, el("h1", { textContent: "Drift" })), banner, list);
  update = () => {
    const waiting = (c: RemoteCard) => c.status === "waiting" || state.prompts.some((p) => p.cardId === c.cardId);
    const cards = [...state.cards].sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
    list.replaceChildren(
      ...(cards.length
        ? cards.map((c) =>
            el(
              "button",
              { type: "button", className: "row", onclick: () => showCard(c.cardId) },
              dot(waiting(c) ? "waiting" : c.status),
              el("span", {}, el("b", { textContent: c.title }), el("small", { textContent: `${c.folder} · ${c.agent}` })),
              el("em", { textContent: statusLabel(waiting(c) ? "waiting" : c.status) })
            )
          )
        : [el("p", { className: "message", textContent: t("empty") })])
    );
  };
  update();
  connect();
}

function showCard(cardId: string): void {
  cleanup();
  openCard = cardId;
  const title = el("h1");
  const status = el("i", { className: "dot" });
  const body = el("div", { className: "body" });
  const error = el("div", { className: "banner", hidden: true });
  let errorTimer = 0;
  const fail = (message: string) => {
    error.textContent = message;
    error.hidden = false;
    window.clearTimeout(errorTimer);
    errorTimer = window.setTimeout(() => (error.hidden = true), 4000);
  };
  const prompts = promptList(fail);

  const input = el("textarea", { rows: 1, placeholder: t("placeholder") });
  const send = el("button", { type: "button", className: "primary", textContent: t("send") });
  send.onclick = async () => {
    const text = input.value;
    if (!text.trim()) return;
    send.disabled = true;
    const res = await call("/api/send", { card: cardId, text });
    send.disabled = false;
    if (res.status === 200) input.value = "";
    else fail(res.status === 409 ? t("awaiting") : t("sendFailed"));
  };
  const keys = el(
    "div",
    { className: "keys" },
    ...KEYS.map(([key, label]) =>
      el("button", {
        type: "button",
        textContent: label,
        onclick: async () => {
          if ((await call("/api/key", { card: cardId, key })).status !== 200) fail(t("sendFailed"));
        },
      })
    )
  );

  let stopView: () => void = () => {};
  const tabs = (["chat", "terminal"] as const).map((name) =>
    el("button", { type: "button", textContent: t(name), onclick: () => select(name) })
  );
  function select(name: "chat" | "terminal"): void {
    tab = name;
    stopView();
    term = null;
    tabs.forEach((b, i) => b.classList.toggle("on", (i === 0) === (name === "chat")));
    if (name === "chat") {
      const view = chatView(cardId);
      stopView = view.stop;
      body.replaceChildren(view.node);
    } else {
      const view = terminalView();
      term = view;
      stopView = () => view.dispose();
      body.replaceChildren(view.node);
    }
    connect();
  }

  root.replaceChildren(
    el(
      "header",
      {},
      el("button", { type: "button", className: "back", textContent: "‹", ariaLabel: "Back", onclick: showList }),
      status,
      title,
      el("nav", {}, ...tabs)
    ),
    banner,
    body,
    prompts.node,
    error,
    el("footer", {}, keys, el("div", { className: "composer" }, input, send))
  );
  update = () => {
    const card = state.cards.find((c) => c.cardId === cardId);
    if (!card) {
      showList();
      return;
    }
    title.textContent = card.title;
    status.className = `dot ${card.status}`;
    prompts.update(state.prompts.filter((p) => p.cardId === cardId));
  };
  cleanup = () => {
    stopView();
    term = null;
    window.clearTimeout(errorTimer);
  };
  update();
  select(tab);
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
  showList();
}

// Safari drops the stream in the background; come back with a fresh screen.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && stream) connect();
});

void start();
