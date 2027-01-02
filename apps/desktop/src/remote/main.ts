/** The phone page: agent cards, their conversation and terminal, approvals and input. */
import { usageGauge } from "./usage";
import {
  holdsPairing,
  REMOTE_MAX_IMAGES,
  type RemoteCard,
  type RemoteDoc,
  type RemoteKey,
  type RemoteScreen,
  type RemoteState,
} from "../shared/remote-core";
import { call } from "./api";
import { avatar, chatView, shortTime } from "./chat";
import { docList, docView } from "./docs";
import { el, icon } from "./dom";
import { flowView } from "./flow";
import { modeControl } from "./mode";
import { closeSessionSheet } from "./close-session";
import { newSessionSheet } from "./new-session";
import { shrinkPhoto, type Photo } from "./photo";
import { promptList } from "./prompts";
import { openReview, type ReviewStart } from "./review";
import { notificationPrompt, settingsView } from "./settings";
import { statusLabel, t, type StringKey } from "./strings";
import { closeSwipe, holdWhileTouched, swipeRow } from "./swipe-row";
import { terminalView } from "./terminal";
import { markSeen, unseen } from "./unseen";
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
    el("span", { textContent: t("connected") }),
    el("button", { type: "button", className: "icon gear", ariaLabel: t("settings"), onclick: showSettings }, icon(GEAR))
  );

const GEAR =
  "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 14H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7h.3a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z";

function showSettings(): void {
  leave();
  home = "chats";
  const view = settingsView();
  cleanup = view.dispose;
  root.replaceChildren(
    el("header", {}, backButton(showList), el("h1", { textContent: t("settings") })),
    banner,
    view.node
  );
  connect();
}

/** The first screen of a phone that is not connected: what to do, in order. */
function showMessage(text: string): void {
  stream?.close();
  stream = null;
  cleanup();
  cleanup = () => {};
  update = () => {};
  // A home-screen app cannot be opened by the camera, so it takes the link as text.
  const installed = matchMedia("(display-mode: standalone)").matches;
  const link = el("input", { type: "text", placeholder: t("pasteLink"), autocomplete: "off" });
  const connectButton = el("button", { className: "primary", textContent: t("connect") });
  const problem = el("p", { className: "problem", role: "alert", hidden: true });
  const form = el("form", { className: "pair", noValidate: true }, link, problem, connectButton);
  const explain = (key: StringKey) => {
    problem.textContent = t(key);
    problem.hidden = false;
  };
  link.oninput = () => (problem.hidden = true);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const code = /code=([\w-]+)/.exec(link.value)?.[1];
    if (!code) {
      explain(link.value.trim() ? "notALink" : "emptyLink");
      return;
    }
    problem.hidden = true;
    connectButton.disabled = true;
    connectButton.textContent = t("connecting");
    const status = await requestPair(code);
    connectButton.disabled = false;
    connectButton.textContent = t("connect");
    if (status === 200) void start();
    else explain(status === 401 ? "badCode" : "unreachable");
  };
  const steps = [t("step1"), t("step2"), t(installed ? "step3Paste" : "step3Scan")];
  root.replaceChildren(
    el(
      "div",
      { className: "scroll welcome" },
      el(
        "div",
        { className: "logo" },
        el("img", { className: "mark", src: "/mark.png", alt: "" }),
        el("img", { className: "word", src: "/word.png", alt: "Drift" })
      ),
      el("div", { className: "crew" }, avatar("codex"), avatar("claude"), avatar("gemini")),
      el("h2", { textContent: t("welcome") }),
      el("p", { className: "message", textContent: text }),
      el("ol", {}, ...steps.map((step) => el("li", { textContent: step }))),
      form,
      el("small", { textContent: t("needTailscale") })
    )
  );
}

/**
 * iPhone Safari with notifications: the code is left unused and carried over to
 * the home-screen app as a copied link.
 */
function showHomeScreenGuide(code: string): void {
  const link = location.href;
  history.replaceState(null, "", location.pathname);
  const shown = el("input", { type: "text", readOnly: true, value: link, hidden: true });
  const copy = el("button", { type: "button", className: "primary", textContent: t("copyLink") });
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link);
      copy.textContent = t("copied");
    } catch {
      // No clipboard: show the link to copy by hand.
      shown.hidden = false;
      shown.select();
    }
  };
  const here = el("button", { type: "button", className: "plain", textContent: t("connectHere") });
  here.onclick = async () => {
    here.disabled = true;
    const status = await requestPair(code);
    if (status === 200) void start();
    else showMessage(t(status === 401 ? "badCode" : "unreachable"));
  };
  const steps = [t("home1"), t("home2"), t("home3"), t("home4")];
  root.replaceChildren(
    el(
      "div",
      { className: "scroll welcome" },
      el("h2", { textContent: t("homeTitle") }),
      el("p", { className: "message", textContent: t("homeWhy") }),
      el("ol", {}, ...steps.map((step) => el("li", { textContent: step }))),
      el("div", { className: "pair" }, copy, shown, here),
      el("small", { textContent: t("needTailscale") })
    )
  );
}

/** Trades the one-time code for this device's cookie. */
async function requestPair(code: string): Promise<number> {
  const name = /iPhone/.test(navigator.userAgent)
    ? "iPhone"
    : /iPad/.test(navigator.userAgent)
      ? "iPad"
      : /Android/.test(navigator.userAgent)
        ? "Android"
        : "Browser";
  return (await call("/api/pair", { code, name })).status;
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

const TAB_ICONS = {
  chats: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z",
  docs: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4",
};
/** The bottom sheet on screen: new session, or the notification question. */
let sheet: { node: HTMLElement; close: () => void } | null = null;
let asked = false;

function openNewSession(): void {
  sheet?.close();
  sheet = newSessionSheet((cardId) => {
    // The card is opened by a tap here, so read it before the next stream event.
    void call("/api/state").then((res) => {
      if (res.status === 200) state = res.body as unknown as RemoteState;
      showCard(cardId);
    });
  });
  root.append(sheet.node);
}

function homeTabs(on: "chats" | "docs"): HTMLElement {
  const tab = (name: "chats" | "docs", go: () => void) =>
    el(
      "button",
      { type: "button", className: name === on ? "tab on" : "tab", onclick: go },
      el("i", {}, icon(TAB_ICONS[name])),
      el("span", { textContent: t(name) })
    );
  const add = el(
    "button",
    { type: "button", className: "add", ariaLabel: t("newSession"), onclick: openNewSession },
    icon("M12 5v14M5 12h14")
  );
  return el("nav", { className: "tabbar" }, tab("chats", showList), add, tab("docs", showDocs));
}

function askClose(card: RemoteCard): void {
  sheet?.close();
  sheet = closeSessionSheet(card, card.status === "running");
  root.append(sheet.node);
}

function leave(): void {
  closeSwipe();
  sheet?.close();
  cleanup();
  cleanup = () => {};
  update = () => {};
  openCard = null;
}

function showList(): void {
  leave();
  home = "chats";
  const list = el("div", { className: "scroll list" });
  list.onclick = (e) => {
    if (e.target === list) closeSwipe();
  };
  root.replaceChildren(brand(), banner, list, homeTabs("chats"));
  if (!asked) {
    asked = true;
    void notificationPrompt().then((prompt) => {
      // Only if the list is still what is on screen.
      if (!prompt || !list.isConnected) return;
      sheet?.close();
      sheet = prompt;
      root.append(prompt.node);
    });
  }
  const held = holdWhileTouched(list, () => {
    if (list.isConnected) update();
  });
  update = () => {
    if (held()) return;
    const cards = [...state.cards].sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
    list.replaceChildren(
      ...(cards.length
        ? cards.map((c) => {
            const status = waiting(c) ? "waiting" : c.status;
            const fresh = unseen(c);
            const row = el(
              "button",
              { type: "button", className: fresh ? `row unseen ${fresh}` : "row" },
              avatar(c.agent, status, c.look),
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
            // A rebuilt row goes on glowing where the old one was.
            if (fresh) row.style.animationDelay = `-${Math.round(performance.now() % 1000)}ms`;
            const node = swipeRow(c.cardId, row, t("closeSession"), () => askClose(c));
            row.onclick = () => showCard(c.cardId);
            return node;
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
const photoDrafts = new Map<string, Photo[]>();

const SEND_ICON = "M12 19V5M6 11l6-6 6 6";
const STOP_ICON = "M8 8h8v8H8z";
const PHOTO_ICON = "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01";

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
  const flow = flowView(cardId, root, fail);
  let chat: ReturnType<typeof chatView> | null = null;

  const input = el("textarea", { rows: 1, placeholder: t("placeholder"), value: drafts.get(cardId) ?? "" });
  const send = el("button", { type: "button", className: "send" });
  const photos = photoDrafts.get(cardId) ?? [];
  photoDrafts.set(cardId, photos);
  const tray = el("div", { className: "tray" });
  let running = false;
  let sending = false;
  /** With nothing to send while the agent works, the button stops it. */
  let stops = false;
  const typed = () => {
    drafts.set(cardId, input.value);
    const empty = !input.value.trim() && !photos.length;
    stops = running && empty && !sending;
    send.classList.toggle("stop", stops);
    send.ariaLabel = t(stops ? "stop" : "send");
    send.replaceChildren(icon(stops ? STOP_ICON : SEND_ICON));
    send.disabled = sending || (empty && !stops);
  };
  const showPhotos = () => {
    tray.hidden = !photos.length;
    tray.replaceChildren(
      ...photos.map((photo) =>
        el(
          "button",
          {
            type: "button",
            ariaLabel: t("removePhoto"),
            onclick: () => {
              photos.splice(photos.indexOf(photo), 1);
              showPhotos();
            },
          },
          el("img", { src: photo.url, alt: "" })
        )
      )
    );
    typed();
  };
  const picker = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  picker.onchange = async () => {
    const files = [...(picker.files ?? [])];
    picker.value = "";
    if (photos.length + files.length > REMOTE_MAX_IMAGES) fail(t("tooManyPhotos"));
    for (const file of files.slice(0, REMOTE_MAX_IMAGES - photos.length)) {
      try {
        photos.push(await shrinkPhoto(file));
      } catch {
        fail(t("photoFailed"));
      }
    }
    showPhotos();
  };
  const attach = el(
    "button",
    { type: "button", className: "attach", ariaLabel: t("photo"), onclick: () => picker.click() },
    icon(PHOTO_ICON)
  );
  input.oninput = typed;
  // Tapping a button must not take focus from the text box, or the keyboard closes.
  const keepKeyboard = (e: Event) => e.preventDefault();
  send.onpointerdown = keepKeyboard;
  send.onclick = async () => {
    if (stops) {
      if ((await call("/api/stop", { card: cardId })).status !== 200) fail(t("sendFailed"));
      return;
    }
    const text = input.value;
    const sent = [...photos];
    if (sending || (!text.trim() && !sent.length)) return;
    sending = true;
    typed();
    const res = await call(
      "/api/send",
      { card: cardId, text, ...(sent.length ? { images: sent.map((p) => p.data) } : {}) },
      sent.length ? 60_000 : undefined
    );
    sending = false;
    if (res.status !== 200) {
      typed();
      fail(res.status === 409 && res.body.error !== "busy" && res.body.error !== "gone" ? t("awaiting") : t("sendFailed"));
      return;
    }
    input.value = "";
    photos.splice(0, sent.length);
    showPhotos();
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
          // The footer redraws a moment later.
          else if (key === "shiftTab") window.setTimeout(() => void mode?.refresh(), 500);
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
  let closeReview: () => void = () => {};
  function review(start: ReviewStart): void {
    (document.activeElement as HTMLElement | null)?.blur();
    closeReview();
    closeReview = openReview(root, cardId, start, {
      say: (text) => {
        select("chat");
        input.value = input.value ? `${input.value.trimEnd()} ${text}` : text;
        typed();
        input.focus();
      },
      attach: (photo) => {
        select("chat");
        if (photos.length >= REMOTE_MAX_IMAGES) return fail(t("tooManyPhotos"));
        photos.push(photo);
        showPhotos();
        input.focus();
      },
    });
  }
  const reviewButton = el(
    "button",
    { type: "button", className: "icon toggle", ariaLabel: t("review"), onclick: () => review({ view: "changes" }) },
    icon("M9 11l3 3 8-8M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9")
  );
  function select(name: "chat" | "terminal"): void {
    tab = name;
    stopView();
    term = null;
    chat = null;
    toggle.classList.toggle("on", name === "terminal");
    // The terminal is driven with keys, so they are out without asking.
    showKeys(name === "terminal");
    if (name === "chat") {
      const view = chatView(
        cardId,
        agent,
        () => state.cards.find((c) => c.cardId === cardId)?.look,
        (path, line) => review({ view: "file", path, line })
      );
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

  const heading = el("div", { className: "title" }, title, status);
  // Codex and Gemini have no such modes.
  const mode = agent === "claude" ? modeControl(cardId, heading, root, fail) : null;
  if (mode) heading.append(mode.label);
  let seenStatus = "";

  const gauge = usageGauge(agent, root);

  root.replaceChildren(
    el(
      "header",
      {},
      backButton(showList),
      heading,
      gauge.button,
      reviewButton,
      toggle
    ),
    banner,
    body,
    flow.node,
    prompts.node,
    error,
    el("footer", {}, tray, el("div", { className: "composer" }, more, attach, input, send), drawer, picker)
  );
  update = () => {
    const card = state.cards.find((c) => c.cardId === cardId);
    if (!card) {
      showList();
      return;
    }
    title.textContent = card.title;
    if (!document.hidden) markSeen(card, state.cards);
    const current = waiting(card) ? "waiting" : card.status;
    status.textContent = `${card.agent.charAt(0).toUpperCase()}${card.agent.slice(1)} · ${statusLabel(current)}`;
    status.className = `status ${current}`;
    // A turn starting or ending is when the mode may have moved (plan approved, changed on the Mac).
    if (current !== seenStatus) {
      seenStatus = current;
      void mode?.refresh();
      void gauge.refresh();
    }
    chat?.busy(current === "running");
    running = current === "running";
    typed();
    flow.update(state.runs?.find((r) => r.cardId === cardId));
    prompts.update(state.prompts.filter((p) => p.cardId === cardId));
  };
  cleanup = () => {
    mode?.close();
    gauge.close();
    closeReview();
    flow.dispose();
    stopView();
    term = null;
    window.clearTimeout(errorTimer);
  };
  showPhotos();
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

async function start(): Promise<void> {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  if (code && holdsPairing(navigator.userAgent, matchMedia("(display-mode: standalone)").matches, location.protocol)) {
    showHomeScreenGuide(code);
    return;
  }
  if (code) {
    // The code is single-use; keep it out of history and the home-screen shortcut.
    history.replaceState(null, "", location.pathname);
    const status = await requestPair(code);
    if (status !== 200) {
      showMessage(t(status === 401 ? "badCode" : "unreachable"));
      return;
    }
  }
  const res = await call("/api/state");
  if (res.status === 401) {
    showMessage(t("unpaired"));
    return;
  }
  if (res.status === 200) state = res.body as unknown as RemoteState;
  followKeyboard();
  showList();
  // Opened by tapping a notification.
  const wanted = /card=([^&]+)/.exec(location.hash)?.[1];
  if (wanted) {
    history.replaceState(null, "", location.pathname);
    openFromNotification(decodeURIComponent(wanted));
  }
}

function openFromNotification(cardId: string): void {
  if (!state.cards.some((c) => c.cardId === cardId)) return;
  sheet?.close();
  cleanup();
  cleanup = () => {};
  showCard(cardId);
}

navigator.serviceWorker?.addEventListener("message", (e: MessageEvent<{ cardId?: string }>) => {
  if (e.data?.cardId) openFromNotification(e.data.cardId);
});

// Safari drops the stream in the background; come back with a fresh screen.
document.addEventListener("visibilitychange", () => {
  if (!stream) return;
  // Closed while hidden, so the Mac knows to send a notification instead.
  if (document.hidden) stream.close();
  else connect();
});

void start();
