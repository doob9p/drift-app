/**
 * Chat view of a Claude card: the CLI keeps running in the terminal underneath;
 * this draws its transcript and types what you write into it.
 */
import { summarizeTools, type ChatItem, type ChatSnapshot, type ChatTodo, type ToolRun } from "../shared/claude-chat-core.js";
import { createChatFind } from "./claude-chat-find.js";
import { loadDraft, saveDraft, wireCompose, type ComposeDeps } from "./claude-chat-compose.js";
import { copyText } from "./clipboard.js";
import { showToast } from "./toast.js";
import { t } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";

/** Cards switched to the terminal; every other Claude card shows the chat. */
const STORE_KEY = "drift.claudeTerminalCards";
/** The input box missing this long (trust dialog, login, a menu) points to the terminal. */
const STUCK_MS = 4000;
const POLL_MS = 800;
const REPLY_DND = "application/x-drift-reply";
/** Code blocks longer than this start folded. */
const LONG_CODE = 20;
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i;
/** `src/a.ts`, `styles.css:12` — a name with an extension, no spaces. */
const FILE_REF = /^((?:~|\.{1,2})?\/?[\w@.\-\/]*[\w\-]\.[A-Za-z]\w{0,5})(?::(\d+))?$/;

export type ClaudeChatDeps = Pick<ComposeDeps, "commands" | "files" | "saveImage"> & {
  openFile: (cardId: string, path: string, line?: number) => void;
  openUrl: (cardId: string, url: string) => void;
  saveNote: (cardId: string, text: string) => void;
  /** A reply dragged onto another card. */
  handOff: (targetCardId: string, text: string) => void;
  showChanges: (cardId: string) => void;
  /** The last thing Claude said, for the folded card. */
  lastReply: (cardId: string, text: string) => void;
  read: (cardId: string, rev: string) => Promise<ChatSnapshot | null>;
  status: (cardId: string) => string | undefined;
  /** The CLI's input box is on screen (no menu or trust dialog over it). */
  canType: (cardId: string) => boolean;
  send: (cardId: string, text: string) => Promise<void>;
  interrupt: (cardId: string) => void;
};

export type ClaudeChatUi = {
  isOpen: (cardId: string) => boolean;
  toggle: (cardId: string) => void;
  find: (cardId: string) => void;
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
  find?: { open: () => void };
  /** Sent, not in the transcript yet. */
  pending: { text: string; seen: number }[];
  reading: boolean;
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
  /** Codex / Gemini cards have no chat view. */
  const shows = (id: string) => {
    const el = cardEl(id);
    return !!el && !el.dataset.agent && !inTerminal.has(id);
  };
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
  const userCount = (items: ChatItem[], text: string) =>
    items.filter((i) => i.kind === "user" && sameText(i.text, text)).length;

  function view(id: string): View {
    let v = views.get(id);
    if (!v) {
      views.set(id, (v = { rev: "", items: [], pending: [], reading: false, drawn: "", nodes: new Map(), todos: [], stuckAt: 0, step: "", stepAt: 0 }));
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
    const more = make("button", "claude-chat-more is-hidden", t("chat.view.newReply"));
    more.type = "button";
    more.addEventListener("click", () => {
      list.scrollTop = list.scrollHeight;
      more.classList.add("is-hidden");
    });
    list.addEventListener("scroll", () => {
      if (atEnd(list)) more.classList.add("is-hidden");
    });
    const notice = make("button", "claude-chat-notice is-hidden", t("chat.view.answerInTerminal"));
    notice.type = "button";
    notice.addEventListener("click", () => toggle(id));
    const row = make("div", "claude-chat-compose");
    const menu = make("div", "claude-chat-menu is-hidden");
    menu.setAttribute("role", "listbox");
    const todos = make("details", "claude-chat-todos is-hidden");
    todos.open = true;
    const input = make("textarea", "claude-chat-input");
    input.rows = 2;
    input.placeholder = t("chat.view.placeholder");
    const stop = make("button", "claude-chat-stop is-hidden", t("chat.view.stop"));
    stop.type = "button";
    stop.addEventListener("click", () => deps.interrupt(id));
    wireCompose(id, input, menu, {
      commands: deps.commands,
      files: deps.files,
      saveImage: deps.saveImage,
      history: () => v.items.flatMap((i) => (i.kind === "user" ? [i.text] : [])),
      submit: () => void submit(id, input, notice),
      interrupt: () => {
        if (deps.status(id) === "running") deps.interrupt(id);
      },
      jump: (step) => jump(list, step),
      find: () => v.find?.open(),
    });
    input.value = loadDraft(id);
    list.addEventListener("click", (e) => follow(id, e));
    // A click that selects nothing is meant for the message box.
    list.addEventListener("click", (e) => {
      if (getSelection()?.isCollapsed && !(e.target as HTMLElement).closest("a, button, summary, .is-file")) input.focus();
    });
    row.append(input, stop);
    foot.append(more, notice, menu, row);
    const working = make("div", "claude-chat-working is-hidden");
    host.append(list, todos, working, foot);
    v.find = createChatFind(host, list);
    v.el = list.parentElement!;
    if (cardEl(id)?.classList.contains("is-focused")) input.focus();
    return v.el;
  }

  async function submit(id: string, input: HTMLTextAreaElement, notice: HTMLElement): Promise<void> {
    const text = input.value.replace(/\x1b/g, "").trim();
    if (!text || input.readOnly) return;
    if (!deps.canType(id)) {
      notice.classList.remove("is-hidden");
      return;
    }
    const v = view(id);
    input.value = "";
    saveDraft(id, "");
    // Slash commands may leave nothing in the transcript (/config, /model…).
    const command = text.startsWith("/");
    if (!command) v.pending.push({ text, seen: userCount(v.items, text) });
    draw(id);
    const list = v.el?.querySelector<HTMLElement>(".claude-chat-list");
    if (list) list.scrollTop = list.scrollHeight;
    await deps.send(id, text);
    if (command) {
      // A menu that opened over the input box can only be used in the terminal.
      window.setTimeout(() => {
        if (!deps.canType(id)) notice.classList.remove("is-hidden");
      }, 1200);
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
    const drag = action(t("chat.view.handOff"));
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
    if (run.length === 1 && run[0]!.description) return [run[0]!.description];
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
    return total.edit ? [text, counts(total.add, total.del)] : [text];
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

  function toolLine(item: Tool): HTMLElement {
    if (item.diff) return diffBlock(item);
    const line = make("div", "claude-chat-tool");
    line.append(make("span", "claude-chat-tool-name", item.name), make("span", "claude-chat-tool-arg", item.summary));
    line.title = item.summary;
    return line;
  }

  /** What should be on screen, in order. `sig` changes when an entry must update. */
  function entries(id: string, v: View): Entry[] {
    const out: Entry[] = [];
    const add = (key: string, make_: () => HTMLElement, sig = "", reply = false, update?: (el: HTMLElement) => void) =>
      out.push({ key, sig, make: make_, reply, update });
    for (let i = 0; i < v.items.length; i++) {
      const item = v.items[i]!;
      if (item.kind === "user") add(item.id, () => make("div", "claude-chat-user", item.text));
      else if (item.kind === "interrupted") {
        add(item.id, () => make("div", "claude-chat-note", t("chat.view.interrupted")));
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
        }, String(run.length), false, fill);
      }
    }
    const turn = v.items.slice(v.items.map((i) => i.kind).lastIndexOf("user") + 1);
    const total = summarizeTools(turn);
    if (total.edit && deps.status(id) !== "running" && !v.pending.length) {
      add(`changes:${turn[0]!.id}`, () => changes(id, total), `${total.edit}:${total.add}:${total.del}`, false, (el) =>
        el.replaceWith(changes(id, total))
      );
    }
    v.pending.forEach((p, n) => add(`pending:${n}:${p.text}`, () => make("div", "claude-chat-user is-pending", p.text)));
    if (!out.length) add("empty", () => make("div", "claude-chat-note", t("chat.view.empty")));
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
        if (!first) {
          have.node.classList.add("is-new");
          if (e.reply) fresh ??= have.node;
        }
      } else if (have.sig !== e.sig) {
        have.sig = e.sig;
        if (e.key.startsWith("changes:")) {
          const next = e.make();
          if (have.node === at) at = next;
          have.node.replaceWith(next);
          have.node = next;
        } else e.update?.(have.node);
      }
      if (have.node === at) at = at.nextElementSibling;
      else list.insertBefore(have.node, at);
    }
    if (first) list.scrollTop = list.scrollHeight;
    else if (!follow) {
      if (fresh) v.el?.querySelector(".claude-chat-more")?.classList.remove("is-hidden");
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
    input.placeholder = t(waiting ? "chat.view.waiting" : "chat.view.placeholder");
    panel.querySelector(".claude-chat-stop")!.classList.toggle("is-hidden", status !== "running");
    const prompt = cardEl(id)?.querySelector("[data-claude-prompt]:not(.is-hidden)");
    const notice = panel.querySelector(".claude-chat-notice")!;
    const ready = deps.canType(id);
    v.stuckAt = ready || prompt || status === "running" ? 0 : v.stuckAt || Date.now();
    if ((waiting && !prompt) || (v.stuckAt && Date.now() - v.stuckAt > STUCK_MS)) {
      notice.classList.remove("is-hidden");
    } else if (ready || prompt) notice.classList.add("is-hidden");

    const list = panel.querySelector<HTMLElement>(".claude-chat-list")!;
    const key = `${v.rev}|${v.pending.length}|${status === "running"}`;
    if (v.drawn !== key) {
      v.drawn = key;
      sync(id, v, list);
      drawTodos(v, panel.querySelector<HTMLDetailsElement>(".claude-chat-todos")!);
    }
    const working = panel.querySelector<HTMLElement>(".claude-chat-working")!;
    const running = status === "running";
    const follow = atEnd(list);
    working.classList.toggle("is-hidden", !running);
    if (running) working.textContent = progress(v);
    else v.step = "";
    if (follow && running) list.scrollTop = list.scrollHeight;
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
      const snap = await deps.read(id, v.rev);
      if (snap) {
        v.rev = snap.rev;
        v.items = snap.items;
        v.todos = snap.todos;
        const last = [...v.items].reverse().find((i) => i.kind === "assistant");
        if (last?.kind === "assistant") deps.lastReply(id, last.text);
        v.pending = v.pending.filter((p) => userCount(v.items, p.text) <= p.seen);
        draw(id);
      }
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
    const clean = text.replace(/\x1b\[20[01]~/g, "");
    const input = view(id).el?.querySelector<HTMLTextAreaElement>(".claude-chat-input");
    if (!input?.isConnected) {
      // Kept with the draft until the panel is built.
      saveDraft(id, loadDraft(id) + clean);
      return;
    }
    input.value += clean;
    saveDraft(id, input.value);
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
    for (const el of root.querySelectorAll<HTMLElement>(".board-card-claude:not([data-agent])")) {
      const id = el.dataset.cardId!;
      if (!inTerminal.has(id)) void refresh(id);
    }
  }, POLL_MS);

  return {
    isOpen: shows,
    toggle,
    find: (id) => view(id).find?.open(),
    insert,
  };
}
