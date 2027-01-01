/**
 * Chat view of a Claude card: the CLI keeps running in the terminal underneath;
 * this draws its transcript and types what you write into it.
 */
import { summarizeTools, type ChatItem, type ChatSnapshot, type ChatTodo, type ToolRun } from "../shared/claude-chat-core.js";
import { mascotSvg } from "./agent-mascot.js";
import { createChatFind } from "./claude-chat-find.js";
import { splitRefs } from "../shared/claude-chat-refs-core.js";
import { leadingVideos, loadImages, loadRefs, saveImages, saveRefs, splitImages, thumbnail } from "./claude-chat-images.js";
import { refChip } from "./claude-chat-ref-chip.js";
import { loadDraft, saveDraft, wireCompose, type ComposeDeps } from "./claude-chat-compose.js";
import { createSendQueue, type Queued } from "./claude-chat-queue.js";
import { copyText } from "./clipboard.js";
import { showToast } from "./toast.js";
import { t } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";
import { terminalNotice, type ClaudeMenu } from "./claude-screen.js";

/** Cards switched to the terminal; every other Claude card shows the chat. */
const STORE_KEY = "drift.claudeTerminalCards";
/** The input box missing this long (trust dialog, login, a menu) points to the terminal. */
const STUCK_MS = 4000;
const POLL_MS = 800;
const QUEUE_MS = 400;
const REPLY_DND = "application/x-drift-reply";
/** Code blocks longer than this start folded. */
const LONG_CODE = 20;
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i;
/** `src/a.ts`, `styles.css:12` — a name with an extension, no spaces. */
const FILE_REF = /^((?:~|\.{1,2})?\/?[\w@.\-\/]*[\w\-]\.[A-Za-z]\w{0,5})(?::(\d+))?$/;

export type ClaudeChatDeps = Pick<ComposeDeps, "commands" | "files" | "saveImage" | "preview"> & {
  openFile: (cardId: string, path: string, line?: number) => void;
  openUrl: (cardId: string, url: string) => void;
  /** A click on the chip of a dropped PDF or web card. */
  focusCard: (cardId: string) => void;
  saveNote: (cardId: string, text: string) => void;
  /** A reply dragged onto another card. */
  handOff: (targetCardId: string, text: string) => void;
  /** A click on 넘기기: choose where the reply goes. */
  pickHandOff: (sourceCardId: string, btn: HTMLElement, text: string) => void;
  showChanges: (cardId: string) => void;
  /** The last thing Claude said, for the folded card. */
  lastReply: (cardId: string, text: string) => void;
  read: (cardId: string, rev: string, pages: number) => Promise<ChatSnapshot | null>;
  /** The transcript shows a turn that was cut off while the card still says working. */
  turnEnded: (cardId: string, ended: NonNullable<ChatSnapshot["ended"]>) => void;
  status: (cardId: string) => string | undefined;
  /** The CLI's input box is on screen (no menu or trust dialog over it). */
  canType: (cardId: string) => boolean;
  /** The folder the CLI is asking to trust on its screen, if it is. */
  trustFolder: (cardId: string) => string | null;
  /** Answers that question with yes, if it is still on screen. */
  acceptTrust: (cardId: string) => void;
  /** Another numbered choice the CLI drew over its input box ("Switch model?"). */
  menu: (cardId: string) => ClaudeMenu | null;
  /** Picks option `index` of that menu, if it is still on screen. */
  pickMenu: (cardId: string, title: string, index: number) => void;
  /** Any other dialog over the input box, as the terminal shows it; `footer` = its key hints are drawn. */
  dialog: (cardId: string) => { text: string; footer: boolean } | null;
  /** Keys or text typed into that dialog. */
  sendKeys: (cardId: string, keys: string) => void;
  /** The CLI ran a turn but never said which session it is: nothing to draw. */
  unreadable: (cardId: string) => boolean;
  send: (cardId: string, text: string, images: string[]) => Promise<void>;
  /** A command Drift answers with its own window instead of the CLI's menu. */
  runCommand: (cardId: string, text: string) => boolean;
  interrupt: (cardId: string) => void;
};

export type ClaudeChatUi = {
  isOpen: (cardId: string) => boolean;
  toggle: (cardId: string) => void;
  find: (cardId: string) => void;
  /** The turn was stopped: queued messages wait for the user. */
  hold: (cardId: string) => void;
  /** Attached paths / quotes go into the message being written. */
  insert: (cardId: string, text: string) => void;
};

type Tool = Extract<ChatItem, { kind: "tool" }>;

type Entry = {
  key: string;
  sig: string;
  make: () => HTMLElement;
  /** Something Claude said: what scrolling and "new reply" react to. */
  reply: boolean;
  update?: (el: HTMLElement) => void;
};

const STEP_KEYS: Record<string, string> = {
  Read: "chat.view.step.read",
  Edit: "chat.view.step.edit",
  Write: "chat.view.step.edit",
  NotebookEdit: "chat.view.step.edit",
  Bash: "chat.view.step.run",
  Grep: "chat.view.step.search",
  Glob: "chat.view.step.search",
  WebSearch: "chat.view.step.web",
  WebFetch: "chat.view.step.web",
  Agent: "chat.view.step.agent",
  Task: "chat.view.step.agent",
};

type View = {
  rev: string;
  items: ChatItem[];
  todos: ChatTodo[];
  /** Older messages were left out; `pages` is how many were asked for. */
  more: boolean;
  pages: number;
  /** Pages in `items`, and whether older ones were just added above. */
  shown: number;
  prepended: boolean;
  find?: { open: () => void };
  /** Sent, not in the transcript yet. */
  pending: { text: string; images: string[]; seen: number }[];
  /** Written while the CLI worked, not sent yet. */
  queue: ReturnType<typeof createSendQueue>;
  box?: ReturnType<typeof wireCompose>;
  reading: boolean;
  /** How the transcript says the last turn was cut off, and the read `watch` is at. */
  ended?: ChatSnapshot["ended"];
  endRev: string;
  /** The transcript was asked for once: an empty chat is really empty. */
  loaded: boolean;
  el?: HTMLElement;
  drawn: string;
  /** Rendered entries by key: unchanged ones are never touched again. */
  nodes: Map<string, { node: HTMLElement; sig: string }>;
  /** Since when the CLI has had no input box up (0 = it has one). */
  stuckAt: number;
  /** What Claude is doing now, and since when. */
  step: string;
  stepAt: number;
};

export function createClaudeChatUi(root: HTMLElement, deps: ClaudeChatDeps): ClaudeChatUi {
  const inTerminal = new Set<string>(loadTerminal());
  const views = new Map<string, View>();

  function loadTerminal(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
      return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  const cardEl = (id: string) =>
    root.querySelector<HTMLElement>(`.board-card-claude[data-card-id="${CSS.escape(id)}"]`);
  const shows = (id: string) => {
    const el = cardEl(id);
    return !!el && !inTerminal.has(id);
  };
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  // The transcript marks each picture "[Image #n]" in the message, and the CLI
  // recomposes the decomposed Hangul of a macOS file name.
  const plain = (s: string) => s.normalize("NFC").replace(/\[Image #\d+\]/g, "").replace(/\s+/g, " ").trim();
  const sameText = (a: string, b: string) => plain(a) === plain(b);
  const userCount = (items: ChatItem[], text: string) =>
    items.filter((i) => i.kind === "user" && sameText(i.text, text)).length;

  function view(id: string): View {
    let v = views.get(id);
    if (!v) {
      views.set(id, (v = { rev: "", endRev: "", items: [], pending: [], queue: createSendQueue(), reading: false, loaded: false, drawn: "", nodes: new Map(), todos: [], stuckAt: 0, step: "", stepAt: 0, more: false, pages: 1, shown: 1, prepended: false }));
    }
    return v;
  }

  /** Builds the panel inside the card (again after the card is remounted). */
  function mount(id: string, host: HTMLElement): HTMLElement {
    const v = view(id);
    if (v.el && host.contains(v.el)) return v.el;
    host.replaceChildren();
    v.drawn = "";
    v.nodes.clear();
    const list = make("div", "claude-chat-list");
    list.setAttribute("aria-live", "polite");
    const foot = make("div", "claude-chat-foot");
    const more = make("button", "claude-chat-more is-hidden", "↓");
    more.type = "button";
    more.title = t("chat.view.toBottom");
    more.setAttribute("aria-label", t("chat.view.toBottom"));
    more.addEventListener("click", () => {
      list.scrollTop = list.scrollHeight;
    });
    // No height of its own: the button floats over the end of the list.
    const dock = make("div", "claude-chat-dock");
    dock.append(more);
    // The question being answered, pinned once it has scrolled out of sight.
    const ask = make("button", "claude-chat-ask is-hidden");
    ask.type = "button";
    ask.title = t("chat.view.toQuestion");
    ask.addEventListener("click", () => {
      const asked = passedQuestion(list);
      if (asked) list.scrollTop = asked.offsetTop - 8;
    });
    const pin = make("div", "claude-chat-dock");
    pin.append(ask);
    list.addEventListener("scroll", () => showFloating(list));
    const notice = make("button", "claude-chat-notice is-hidden", t("chat.view.answerInTerminal"));
    notice.type = "button";
    notice.addEventListener("click", () => toggle(id));
    const trust = make("div", "claude-chat-trust is-hidden");
    const accept = make("button", "claude-chat-trust-accept", t("chat.view.trustAccept"));
    accept.type = "button";
    accept.addEventListener("click", () => {
      accept.disabled = true;
      deps.acceptTrust(id);
    });
    const look = make("button", "claude-chat-stop", t("chat.view.showTerminal"));
    look.type = "button";
    look.addEventListener("click", () => toggle(id));
    const choices = make("div", "claude-chat-trust-actions");
    choices.append(look, accept);
    trust.append(
      make("strong", "", t("chat.view.trustTitle")),
      make("code", "claude-chat-trust-path"),
      make("p", ""),
      choices
    );
    // The same card for the CLI's other choices; its buttons are drawn in draw().
    const choice = make("div", "claude-chat-trust claude-chat-cli-menu is-hidden");
    choice.append(make("strong", ""), make("p", ""), make("div", "claude-chat-trust-actions"));
    // Anything else over the input box (lists, checkboxes, forms, login): the
    // terminal's own rows, with the keys they ask for.
    const screen = make("div", "claude-chat-trust claude-chat-screen is-hidden");
    const keys = make("div", "claude-chat-screen-keys");
    const keyRow: [string, string, string?][] = [
      ["↑", "\x1b[A", t("chat.view.keyUp")],
      ["↓", "\x1b[B", t("chat.view.keyDown")],
      ["Space", " "],
      ["Tab", "\t"],
      ["Esc", "\x1b"],
      ["Enter", "\r"],
    ];
    for (const [label, seq, title] of keyRow) {
      const b = make("button", label === "Enter" ? "claude-chat-trust-accept" : "claude-chat-stop", label);
      b.type = "button";
      if (title) b.title = title;
      b.addEventListener("click", () => deps.sendKeys(id, seq));
      keys.append(b);
    }
    const lookScreen = make("button", "claude-chat-stop claude-chat-screen-look", t("chat.view.showTerminal"));
    lookScreen.type = "button";
    lookScreen.addEventListener("click", () => toggle(id));
    keys.append(lookScreen);
    const typed = make("input", "claude-chat-screen-input");
    typed.type = "text";
    typed.placeholder = t("chat.view.screenInput");
    typed.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      const text = typed.value;
      typed.value = "";
      deps.sendKeys(id, `${text}\r`);
    });
    screen.append(make("pre", "claude-chat-screen-text"), typed, keys);
    const row = make("div", "claude-chat-compose");
    const menu = make("div", "claude-chat-menu is-hidden");
    menu.setAttribute("role", "listbox");
    const todos = make("details", "claude-chat-todos is-hidden");
    todos.open = true;
    const input = make("textarea", "claude-chat-input");
    input.rows = 2;
    input.placeholder = t("chat.view.placeholder");
    const strip = make("div", "claude-chat-attachments is-hidden");
    v.box = wireCompose(id, input, menu, strip, {
      preview: deps.preview,
      commands: deps.commands,
      files: deps.files,
      saveImage: deps.saveImage,
      history: () => v.items.flatMap((i) => (i.kind === "user" && i.text ? [i.text] : [])),
      submit: (now) => void submit(id, input, notice, now),
      changed: () => syncSend(id, input),
      interrupt: () => {
        if (deps.status(id) === "running") interrupt(id);
      },
      jump: (step) => jump(list, step),
      find: () => v.find?.open(),
    });
    input.value = loadDraft(id);
    // The button sits in the card's footer, outside this panel.
    const send = sendButton(id);
    if (send) {
      // Keeps the caret in the box.
      send.onpointerdown = (e) => {
        e.preventDefault();
        e.stopPropagation();
      };
      send.onclick = (e) => {
        e.stopPropagation();
        v.box?.send();
      };
    }
    syncSend(id, input);
    list.addEventListener("click", (e) => follow(id, e));
    // A click that selects nothing is meant for the message box.
    list.addEventListener("click", (e) => {
      if (getSelection()?.isCollapsed && !(e.target as HTMLElement).closest("a, button, summary, .is-file")) input.focus();
    });
    row.append(strip, input);
    foot.append(trust, choice, screen, notice, menu, row);
    const working = make("div", "claude-chat-working is-hidden");
    const stop = make("button", "claude-chat-stop claude-chat-halt", t("chat.view.stop"));
    stop.type = "button";
    stop.addEventListener("click", () => interrupt(id));
    working.append(make("span", "claude-chat-step"), stop);
    host.append(pin, list, dock, todos, working, foot);
    v.find = createChatFind(host, list);
    v.el = list.parentElement!;
    if (cardEl(id)?.classList.contains("is-focused")) input.focus();
    return v.el;
  }

  const sendButton = (id: string) => cardEl(id)?.querySelector<HTMLButtonElement>("[data-claude-send]");

  function syncSend(id: string, input: HTMLTextAreaElement): void {
    const send = sendButton(id);
    if (!send) return;
    const empty = !input.value.trim() && !loadImages(id).length && !loadRefs(id).length;
    send.disabled = empty || input.readOnly;
  }

  function interrupt(id: string): void {
    deps.interrupt(id);
    // Not at the next poll: a second press would be a second Esc in the CLI.
    draw(id);
  }

  async function submit(id: string, input: HTMLTextAreaElement, notice: HTMLElement, now = false): Promise<void> {
    const typed = input.value.replace(/\x1b/g, "").trim();
    const v = view(id);
    if ((!typed && !loadImages(id).length && !loadRefs(id).length) || input.readOnly) return;
    if (deps.runCommand(id, typed)) {
      input.value = "";
      saveDraft(id, "");
      syncSend(id, input);
      return;
    }
    // A command has to stay at the start of the line.
    const command = typed.startsWith("/");
    // Commands go straight through: several of them work in the middle of a turn.
    const wait = !command && v.queue.busy(deps.status(id), Date.now());
    if (!wait && !deps.canType(id)) {
      notice.classList.remove("is-hidden");
      return;
    }
    const { images, refs } = v.box?.take() ?? { images: [], refs: [] };
    const text = (command ? [typed, ...refs] : [...refs, typed]).filter(Boolean).join(" ");
    input.value = "";
    saveDraft(id, "");
    syncSend(id, input);
    if (wait) {
      const item = v.queue.add(text, images);
      if (now) runNow(id, item);
      else draw(id);
      toEnd(v);
      return;
    }
    await deliver(id, text, images, command);
    if (command) {
      // A menu that opened over the input box can only be used in the terminal.
      window.setTimeout(() => {
        if (!deps.canType(id)) notice.classList.remove("is-hidden");
      }, 1200);
    }
  }

  function toEnd(v: View): void {
    const list = v.el?.querySelector<HTMLElement>(".claude-chat-list");
    if (list) list.scrollTop = list.scrollHeight;
  }

  async function deliver(id: string, text: string, images: string[], command = false): Promise<void> {
    const v = view(id);
    // Slash commands may leave nothing in the transcript (/config, /model…).
    if (!command) {
      v.pending.push({ text, images, seen: userCount(v.items, text) });
      v.queue.begin();
    }
    draw(id);
    toEnd(v);
    try {
      await deps.send(id, text, images);
    } finally {
      if (!command) v.queue.end(Date.now());
    }
  }

  function runNow(id: string, item: Queued): void {
    const v = view(id);
    const now = Date.now();
    // Esc only for a turn under way: at an idle prompt it opens the CLI's rewind.
    if (v.queue.busy(deps.status(id), now)) interrupt(id);
    // After the interrupt, which holds the whole queue.
    v.queue.runNow(item.id, now);
    draw(id);
  }

  function queuedMessage(id: string, item: Queued): HTMLElement {
    const box = make("div", "claude-chat-queued");
    const button = (className: string, label: string, run: () => void) => {
      const b = make("button", className, label);
      b.type = "button";
      b.addEventListener("click", run);
      return b;
    };
    const actions = make("div", "claude-chat-queued-actions");
    actions.append(
      button("claude-chat-unqueue", t("chat.view.cancelQueued"), () => {
        view(id).queue.drop(item.id);
        draw(id);
      }),
      button("claude-chat-run-now", t("chat.view.runNow"), () => runNow(id, item))
    );
    box.append(message("claude-chat-user is-pending", item.text, item.images), actions);
    return box;
  }

  /** Queued messages go out on their own, also while the window is not drawn. */
  function drain(): void {
    for (const [id, v] of views) {
      if (!v.queue.items.length) continue;
      const item = v.queue.next({ status: deps.status(id), canType: deps.canType(id), now: Date.now() });
      if (item) void deliver(id, item.text, item.images);
    }
  }

  function jump(list: HTMLElement, step: -1 | 1): void {
    const tops = [...list.querySelectorAll<HTMLElement>(".claude-chat-user")].map((el) => el.offsetTop - 8);
    const now = list.scrollTop;
    const next = step < 0 ? tops.reverse().find((y) => y < now - 4) : tops.find((y) => y > now + 4);
    list.scrollTop = next ?? (step < 0 ? 0 : list.scrollHeight);
  }

  /** Links and file names in the conversation. */
  function follow(id: string, e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const link = target.closest<HTMLAnchorElement>("a[href]");
    if (link) {
      e.preventDefault();
      deps.openUrl(id, link.getAttribute("href")!);
      return;
    }
    const file = target.closest<HTMLElement>(".is-file");
    if (file) {
      e.preventDefault();
      deps.openFile(id, file.dataset.path!, Number(file.dataset.line) || undefined);
    }
  }

  function markFiles(body: HTMLElement): void {
    for (const code of body.querySelectorAll<HTMLElement>(":not(pre) > code")) {
      const m = FILE_REF.exec(code.textContent ?? "");
      if (!m) continue;
      code.classList.add("is-file");
      code.dataset.path = m[1]!;
      if (m[2]) code.dataset.line = m[2];
    }
  }

  function foldLongCode(body: HTMLElement): void {
    for (const pre of body.querySelectorAll<HTMLElement>("pre")) {
      const lines = (pre.querySelector("code")?.textContent ?? "").replace(/\n$/, "").split("\n").length;
      if (lines <= LONG_CODE) continue;
      pre.classList.add("is-folded");
      const more = make("button", "claude-chat-unfold", t("chat.view.moreLines", { n: String(lines) }));
      more.type = "button";
      more.addEventListener("click", () => {
        pre.classList.remove("is-folded");
        more.remove();
      });
      pre.after(more);
    }
  }

  function reply(id: string, text: string): HTMLElement {
    const wrap = make("div", "claude-chat-reply");
    const body = make("div", "claude-chat-md msg-body md");
    body.innerHTML = renderMarkdown(text);
    markFiles(body);
    foldLongCode(body);
    const actions = make("div", "claude-chat-actions");
    const action = (label: string, run?: () => void) => {
      const b = make("button", "", label);
      b.type = "button";
      if (run) b.addEventListener("click", run);
      actions.append(b);
      return b;
    };
    action(t("chat.view.copy"), () => {
      void copyText(text).then((ok) => showToast(ok ? t("chat.copied") : t("chat.copyFail"), ok ? "ok" : "error"));
    });
    action(t("chat.view.saveNote"), () => deps.saveNote(id, text));
    const drag = action(t("chat.view.handOff"), () => deps.pickHandOff(id, drag, text));
    drag.draggable = true;
    drag.title = t("chat.view.handOffTip");
    drag.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      e.dataTransfer?.setData(REPLY_DND, text);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
    });
    wrap.append(body, actions);
    return wrap;
  }

  function diffBlock(tool: Tool): HTMLElement {
    const diff = tool.diff!;
    const box = make("details", "claude-chat-diff");
    const head = make("summary", "");
    const name = make("span", "is-file", diff.file.split(/[\\/]/).pop()!);
    name.dataset.path = diff.file;
    head.append(name, counts(diff.add, diff.del));
    const body = make("div", "claude-chat-diff-lines");
    for (const line of diff.lines) {
      body.append(make("div", line.sign === "+" ? "is-add" : "is-del", `${line.sign} ${line.text}`));
    }
    const hidden = diff.add + diff.del - diff.lines.length;
    if (hidden > 0) body.append(make("div", "claude-chat-note", t("chat.view.moreLines", { n: String(hidden) })));
    box.append(head, body);
    return box;
  }

  function counts(add: number, del: number): HTMLElement {
    const out = make("span", "claude-chat-counts");
    out.append(make("span", "is-add", `+${add}`), make("span", "is-del", `−${del}`));
    return out;
  }

  function headline(run: Tool[], total: ToolRun): (string | HTMLElement)[] {
    // One command: what it was for says more than its count.
    const errors = run.filter((r) => r.error !== undefined).length;
    const failed = errors ? [make("span", "claude-chat-failed", t("chat.view.sum.failed", { n: String(errors) }))] : [];
    if (run.length === 1 && run[0]!.description) return [run[0]!.description, ...failed];
    const n = (key: string, count: number) => (count ? [t(key, { n: String(count) })] : []);
    const edited = total.edit === 1
      ? [t("chat.view.sum.editedOne", { name: total.files[0]!.split(/[\\/]/).pop()! })]
      : n("chat.view.sum.edited", total.edit);
    const text = [
      ...n("chat.view.sum.read", total.read),
      ...n("chat.view.sum.search", total.search),
      ...edited,
      ...n("chat.view.sum.run", total.run),
      ...n("chat.view.sum.other", total.other),
    ].join(", ");
    return [text, ...(total.edit ? [counts(total.add, total.del)] : []), ...failed];
  }

  /** "파일 3개 변경 +42 −17" after a turn that edited files. */
  function changes(id: string, total: ToolRun): HTMLElement {
    const card = make("div", "claude-chat-changes");
    const button = (label: string, run: () => void) => {
      const b = make("button", "", label);
      b.type = "button";
      b.addEventListener("click", run);
      return b;
    };
    card.append(
      make("span", "", t("chat.view.changed", { n: String(total.edit) })),
      counts(total.add, total.del),
      make("span", "claude-chat-grow"),
      button(t("chat.view.showChanges"), () => deps.showChanges(id)),
      // Only fills the box: nothing is committed until it is sent.
      button(t("chat.view.askCommit"), () => insert(id, t("chat.view.commitPrompt")))
    );
    return card;
  }

  const atEnd = (list: HTMLElement) => list.scrollHeight - list.scrollTop - list.clientHeight < 40;

  /** The question whose answer is at the top of the view, unless it is still on screen. */
  function passedQuestion(list: HTMLElement): HTMLElement | undefined {
    const top = list.scrollTop;
    // 40px: the pinned line must not cover the next question coming up.
    const asked = [...list.querySelectorAll<HTMLElement>(".claude-chat-user")]
      .filter((el) => el.offsetTop < top + 40)
      .pop();
    return asked && asked.offsetTop + asked.offsetHeight <= top ? asked : undefined;
  }

  /** The buttons over the list: the pinned question and the way to the end. */
  function showFloating(list: HTMLElement): void {
    const panel = list.parentElement!;
    const ask = panel.querySelector(".claude-chat-ask")!;
    const asked = passedQuestion(list);
    const text = asked ? plain(asked.textContent ?? "") || t("chat.view.imageQuestion") : "";
    ask.classList.toggle("is-hidden", !asked);
    if (ask.textContent !== text) ask.textContent = text;
    // "↓" names the new reply until the end is reached.
    const more = panel.querySelector(".claude-chat-more")!;
    const end = atEnd(list);
    more.classList.toggle("is-hidden", end);
    if (end) more.textContent = "↓";
  }

  function toolLine(item: Tool): HTMLElement {
    if (item.diff) return diffBlock(item);
    const line = make("div", "claude-chat-tool");
    line.append(make("span", "claude-chat-tool-name", item.name), make("span", "claude-chat-tool-arg", item.summary));
    line.title = item.summary;
    if (item.error === undefined) return line;
    const box = make("div", "claude-chat-tool-failed");
    box.append(line);
    if (item.error) box.append(make("pre", "", item.error));
    return box;
  }

  function message(className: string, text: string, images: string[] = []): HTMLElement {
    const box = make("div", className);
    const sent = className.includes("claude-chat-user") ? leadingVideos(text) : { text, videos: [] };
    const media = [...new Set([...images, ...sent.videos])];
    if (media.length) {
      const pictures = make("div", "claude-chat-pictures");
      pictures.append(...media.map((token) => thumbnail(token, deps.preview, true)));
      box.append(pictures);
    }
    const body = splitRefs(sent.text);
    box.append(...body.refs.map((ref) => refChip(ref, deps.focusCard)), body.text);
    return box;
  }

  /** An empty chat: this card's own mascot. */
  function welcome(id: string): HTMLElement {
    const box = make("div", "claude-chat-welcome");
    const mascot = make("span", "crew-ch");
    mascot.dataset.s = "calm";
    const agent = cardEl(id)?.dataset.agent;
    mascot.innerHTML = mascotSvg(agent === "codex" || agent === "gemini" ? agent : "claude");
    const hello = 1 + Math.floor(Math.random() * 3);
    box.append(mascot, make("div", "claude-chat-welcome-text", t(`chat.view.welcome${hello}`)));
    return box;
  }

  function earlier(id: string): HTMLElement {
    const b = make("button", "claude-chat-earlier", t("chat.view.earlier"));
    b.type = "button";
    b.addEventListener("click", () => {
      const v = view(id);
      v.pages = v.shown + 1;
      void refresh(id);
    });
    return b;
  }

  /** What should be on screen, in order. `sig` changes when an entry must update. */
  function entries(id: string, v: View): Entry[] {
    const out: Entry[] = [];
    const add = (key: string, make_: () => HTMLElement, sig = "", reply = false, update?: (el: HTMLElement) => void) =>
      out.push({ key, sig, make: make_, reply, update });
    if (v.more) add("earlier", () => earlier(id));
    for (let i = 0; i < v.items.length; i++) {
      const item = v.items[i]!;
      if (item.kind === "user") {
        // The pictures arrive a line after the text they belong to.
        add(item.id, () => message("claude-chat-user", item.text, item.images), String(item.images?.length ?? 0), false, (el) =>
          el.replaceWith(message("claude-chat-user", item.text, item.images))
        );
      }
      else if (item.kind === "interrupted") {
        add(item.id, () => make("div", "claude-chat-note", t("chat.view.interrupted")));
      } else if (item.kind === "assistant" && item.error) {
        add(item.id, () => {
          const box = make("div", "claude-chat-error");
          box.setAttribute("role", "alert");
          box.append(make("strong", "", t("chat.view.apiError")), make("div", "", item.text));
          return box;
        });
      } else if (item.kind === "assistant") {
        add(item.id, () => reply(id, item.text), "", true);
      } else {
        const run = [item];
        while (v.items[i + 1]?.kind === "tool") run.push(v.items[++i] as Tool);
        const fill = (group: HTMLElement) => {
          const head = group.querySelector("summary")!;
          head.replaceChildren(...headline(run, summarizeTools(run)));
          group.replaceChildren(head, ...run.map(toolLine));
        };
        // Commands are noise next to the answer: folded until asked for.
        add(`tools:${item.id}`, () => {
          const group = make("details", "claude-chat-tools");
          group.append(make("summary", ""));
          fill(group);
          return group;
        }, `${run.length}:${run.filter((r) => r.error !== undefined).length}:${run.filter((r) => r.diff).length}`, false, fill);
      }
    }
    const turn = v.items.slice(v.items.map((i) => i.kind).lastIndexOf("user") + 1);
    const total = summarizeTools(turn);
    if (total.edit && deps.status(id) !== "running" && !v.pending.length) {
      add(`changes:${turn[0]!.id}`, () => changes(id, total), `${total.edit}:${total.add}:${total.del}`, false, (el) =>
        el.replaceWith(changes(id, total))
      );
    }
    v.pending.forEach((p, n) => add(`pending:${n}:${p.text}`, () => message("claude-chat-user is-pending", p.text, p.images)));
    for (const item of v.queue.items) add(`queued:${item.id}`, () => queuedMessage(id, item));
    const status = deps.status(id);
    if (!out.length && v.loaded && status !== "running" && status !== "waiting") add("empty", () => welcome(id));
    return out;
  }

  /** "파일 읽는 중 · styles.css · 12초" */
  function progress(v: View): string {
    // This turn only: an interrupted call never gets a result.
    const turn = v.items.slice(v.items.map((i) => i.kind).lastIndexOf("user") + 1);
    const tool = turn.reverse().find((i): i is Tool => i.kind === "tool" && !i.done);
    const last = v.items[v.items.length - 1];
    let step = t("chat.view.thinking");
    if (tool && !v.pending.length && last?.kind !== "user") {
      const key = STEP_KEYS[tool.name];
      const arg = /^(Read|Edit|Write|NotebookEdit)$/.test(tool.name)
        ? tool.summary.split(/[\\/]/).pop()!
        : tool.summary.slice(0, 40);
      step = [key ? t(key) : t("chat.view.step.other", { name: tool.name }), arg].filter(Boolean).join(" · ");
    }
    if (step !== v.step) {
      v.step = step;
      v.stepAt = Date.now();
    }
    const secs = Math.floor((Date.now() - v.stepAt) / 1000);
    return secs < 1 ? step : `${step} · ${t("chat.view.seconds", { n: String(secs) })}`;
  }

  /** Adds, updates and removes only what changed, so selection and colors stay. */
  function sync(id: string, v: View, list: HTMLElement): void {
    const first = !v.nodes.size;
    const follow = atEnd(list);
    const wanted = entries(id, v);
    const keys = new Set(wanted.map((e) => e.key));
    // Older messages go in above: what is on screen stays where it is.
    const older = v.prepended;
    const fromEnd = list.scrollHeight - list.scrollTop;
    v.prepended = false;
    for (const [key, have] of v.nodes) {
      if (keys.has(key)) continue;
      have.node.remove();
      v.nodes.delete(key);
    }
    let fresh: HTMLElement | undefined;
    let at = list.firstElementChild;
    for (const e of wanted) {
      let have = v.nodes.get(e.key);
      if (!have) {
        have = { node: e.make(), sig: e.sig };
        v.nodes.set(e.key, have);
        if (!first && !older) {
          const node = have.node;
          node.classList.add("is-new");
          // Left on, it plays again each time the card is raised: a blink.
          node.addEventListener("animationend", () => node.classList.remove("is-new"), { once: true });
          if (e.reply) fresh ??= have.node;
        }
      } else if (have.sig !== e.sig) {
        have.sig = e.sig;
        // These are rebuilt whole.
        if (e.key.startsWith("changes:") || have.node.classList.contains("claude-chat-user")) {
          const next = e.make();
          if (have.node === at) at = next;
          have.node.replaceWith(next);
          have.node = next;
        } else e.update?.(have.node);
      }
      if (have.node === at) at = at.nextElementSibling;
      else list.insertBefore(have.node, at);
    }
    if (older) list.scrollTop = list.scrollHeight - fromEnd;
    else if (first) list.scrollTop = list.scrollHeight;
    else if (!follow) {
      const more = v.el?.querySelector(".claude-chat-more");
      if (fresh && more) more.textContent = t("chat.view.newReply");
    } else if (fresh && list.scrollHeight - fresh.offsetTop > list.clientHeight) {
      // A long answer is read from its first line, not its last.
      list.scrollTop = fresh.offsetTop - 8;
    } else list.scrollTop = list.scrollHeight;
  }

  function draw(id: string): void {
    const v = view(id);
    const panel = v.el;
    if (!panel) return;
    const status = deps.status(id) ?? "idle";
    const waiting = status === "waiting";
    const input = panel.querySelector<HTMLTextAreaElement>(".claude-chat-input")!;
    // A menu is up in the terminal: typed text + Enter would pick an option.
    input.readOnly = waiting;
    // A question is up: it is answered, not cancelled by a queued message.
    panel.classList.toggle("is-waiting", waiting);
    syncSend(id, input);
    const agent = cardEl(id)?.dataset.agent;
    input.placeholder = !waiting
      ? t("chat.view.placeholder")
      : agent
        ? t("chat.view.waitingAgent", { name: agent === "codex" ? "Codex" : "Gemini" })
        : t("chat.view.waiting");
    const prompt = cardEl(id)?.querySelector("[data-claude-prompt]:not(.is-hidden)");
    const notice = panel.querySelector(".claude-chat-notice")!;
    const ready = deps.canType(id);
    v.stuckAt = ready || prompt || status === "running" ? 0 : v.stuckAt || Date.now();
    const trust = panel.querySelector<HTMLElement>(".claude-chat-trust")!;
    const folder = ready ? null : deps.trustFolder(id);
    trust.classList.toggle("is-hidden", !folder);
    if (folder) {
      trust.querySelector(".claude-chat-trust-path")!.textContent = folder;
      trust.querySelector("p")!.textContent = t(cardEl(id)?.dataset.agent === "codex" ? "chat.view.trustBody" : "chat.view.trustBodyClaude");
    }
    else trust.querySelector<HTMLButtonElement>(".claude-chat-trust-accept")!.disabled = false;
    const asked = ready || folder || prompt ? null : deps.menu(id);
    drawChoice(id, panel.querySelector<HTMLElement>(".claude-chat-cli-menu")!, asked);
    const stuck = !!v.stuckAt && Date.now() - v.stuckAt > STUCK_MS;
    const shown = ready || folder || asked || prompt ? null : deps.dialog(id);
    // A dialog's key hints show it at once; otherwise wait out the CLI drawing its input box.
    const mirror = !!shown?.text && (shown.footer || (waiting && !prompt) || (stuck && status !== "running"));
    drawScreen(panel.querySelector<HTMLElement>(".claude-chat-screen")!, mirror ? shown!.text : null);
    const ask = folder || asked || mirror
      ? false
      : terminalNotice({
          running: status === "running",
          waiting: waiting && !prompt,
          unreadable: deps.unreadable(id),
          stuck,
          answerable: ready || !!prompt,
        });
    if (ask !== null) notice.classList.toggle("is-hidden", !ask);

    const list = panel.querySelector<HTMLElement>(".claude-chat-list")!;
    const key = `${v.rev}|${v.pending.length}|${v.queue.items.map((i) => i.id).join()}|${status === "running"}|${waiting}|${v.loaded}`;
    if (v.drawn !== key) {
      v.drawn = key;
      sync(id, v, list);
      drawTodos(v, panel.querySelector<HTMLDetailsElement>(".claude-chat-todos")!);
    }
    const working = panel.querySelector<HTMLElement>(".claude-chat-working")!;
    const running = status === "running";
    const follow = atEnd(list);
    working.classList.toggle("is-hidden", !running);
    if (running) working.querySelector(".claude-chat-step")!.textContent = progress(v);
    else v.step = "";
    if (follow && running) list.scrollTop = list.scrollHeight;
    // Content can grow or shrink without a scroll event.
    showFloating(list);
  }

  function drawScreen(box: HTMLElement, text: string | null): void {
    box.classList.toggle("is-hidden", text === null);
    if (text === null) return;
    const pre = box.querySelector("pre")!;
    if (pre.textContent !== text) pre.textContent = text;
  }

  function drawChoice(id: string, box: HTMLElement, menu: ClaudeMenu | null): void {
    box.classList.toggle("is-hidden", !menu);
    const sig = menu ? JSON.stringify([menu.title, menu.body, menu.options]) : "";
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    if (!menu) return;
    box.querySelector("strong")!.textContent = menu.title;
    const body = box.querySelector("p")!;
    body.textContent = menu.body;
    body.classList.toggle("is-hidden", !menu.body);
    const actions = box.querySelector<HTMLElement>(".claude-chat-trust-actions")!;
    const look = make("button", "claude-chat-stop", t("chat.view.showTerminal"));
    look.type = "button";
    look.addEventListener("click", () => toggle(id));
    const picks = menu.options.map((label, i) => {
      // The CLI's first option is its suggestion.
      const b = make("button", i === 0 ? "claude-chat-trust-accept" : "claude-chat-stop", label);
      b.type = "button";
      b.addEventListener("click", () => {
        for (const p of picks) p.disabled = true;
        deps.pickMenu(id, menu.title, i);
      });
      return b;
    });
    actions.replaceChildren(look, ...picks.slice().reverse());
  }

  function drawTodos(v: View, box: HTMLDetailsElement): void {
    const done = v.todos.filter((todo) => todo.status === "completed").length;
    box.classList.toggle("is-hidden", !v.todos.length || done === v.todos.length);
    box.replaceChildren(
      make("summary", "", t("chat.view.todos", { done: String(done), total: String(v.todos.length) })),
      ...v.todos.map((todo) => make("div", `is-${todo.status}`, todo.text))
    );
  }

  async function refresh(id: string): Promise<void> {
    const el = cardEl(id);
    const host = el?.querySelector<HTMLElement>("[data-claude-chat]");
    if (!el || !host) return;
    el.classList.add("is-chat");
    host.classList.remove("is-hidden");
    mount(id, host);
    draw(id);
    const v = view(id);
    if (v.reading) return;
    v.reading = true;
    try {
      const pages = v.pages;
      const snap = await deps.read(id, v.rev, pages);
      if (snap) {
        v.more = !!snap.more;
        v.prepended = pages > v.shown;
        v.shown = pages;
        v.rev = snap.rev;
        v.items = snap.items;
        v.todos = snap.todos;
        v.ended = snap.ended;
        const last = [...v.items].reverse().find((i) => i.kind === "assistant" && !i.error);
        if (last?.kind === "assistant") deps.lastReply(id, last.text);
        v.pending = v.pending.filter((p) => userCount(v.items, p.text) <= p.seen);
        draw(id);
      }
      checkEnded(id, v);
    } finally {
      v.reading = false;
      if (!v.loaded) {
        v.loaded = true;
        draw(id);
      }
    }
  }

  /** A turn the transcript shows as cut off must not keep spinning. */
  function checkEnded(id: string, v: View): void {
    if (!v.ended || deps.status(id) !== "running") return;
    deps.turnEnded(id, v.ended);
    // Cancelled in the terminal. An old interruption is ignored by turnEnded.
    if (deps.status(id) !== "running") v.queue.hold();
  }

  /** The card shows its terminal: the transcript is read only for how the turn stands. */
  async function watch(id: string): Promise<void> {
    if (deps.status(id) !== "running") return;
    const v = view(id);
    if (v.reading) return;
    v.reading = true;
    try {
      const snap = await deps.read(id, v.endRev, 1);
      if (snap) {
        v.endRev = snap.rev;
        v.ended = snap.ended;
      }
      checkEnded(id, v);
    } finally {
      v.reading = false;
    }
  }

  function toggle(id: string): void {
    const el = cardEl(id);
    if (!el) return;
    if (inTerminal.delete(id)) void refresh(id);
    else {
      inTerminal.add(id);
      el.classList.remove("is-chat");
      el.querySelector("[data-claude-chat]")?.classList.add("is-hidden");
    }
    localStorage.setItem(STORE_KEY, JSON.stringify([...inTerminal]));
  }

  function insert(id: string, text: string): void {
    const split = splitImages(text);
    const images = split.images;
    const { text: clean, refs } = splitRefs(split.text);
    const raws = refs.map((r) => r.raw);
    const v = view(id);
    const input = v.el?.querySelector<HTMLTextAreaElement>(".claude-chat-input");
    if (!input?.isConnected) {
      // Kept with the draft until the panel is built.
      saveDraft(id, loadDraft(id) + clean);
      if (images.length) saveImages(id, [...loadImages(id), ...images]);
      if (raws.length) saveRefs(id, [...loadRefs(id), ...raws]);
      return;
    }
    if (images.length) v.box?.attach(images);
    if (raws.length) v.box?.attachRefs(raws);
    input.value += clean;
    saveDraft(id, input.value);
    syncSend(id, input);
    input.focus();
  }

  const replyDrag = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes(REPLY_DND)) return null;
    const card = (e.target as HTMLElement).closest<HTMLElement>(".board-card-claude");
    if (!card) return null;
    e.preventDefault();
    e.stopPropagation();
    return card.dataset.cardId!;
  };
  root.addEventListener("dragover", replyDrag, true);
  root.addEventListener(
    "drop",
    (e) => {
      const id = replyDrag(e);
      if (id) deps.handOff(id, e.dataTransfer!.getData(REPLY_DND));
    },
    true
  );

  window.setInterval(() => {
    if (document.hidden) return;
    for (const el of root.querySelectorAll<HTMLElement>(".board-card-claude")) {
      const id = el.dataset.cardId!;
      void (inTerminal.has(id) ? watch(id) : refresh(id));
    }
  }, POLL_MS);
  window.setInterval(drain, QUEUE_MS);

  return {
    isOpen: shows,
    toggle,
    find: (id) => view(id).find?.open(),
    hold: (id) => view(id).queue.hold(),
    insert,
  };
}
