import { MASCOT_VARIANTS, mascotSvg, type MascotAgent } from "../renderer/agent-mascot";
import type { ChatSnapshot } from "../shared/claude-chat-core";
import { call } from "./api";
import { chatRows, type ChatRow, type ToolItem } from "./chat-rows";
import { el } from "./dom";
import { linkFileRefs } from "./file-refs";
import { markdownInto } from "./markdown";
import { t } from "./strings";

const POLL_MS = 1500;
/** A sent message the transcript never shows (a slash command, say) is dropped after this. */
const PENDING_MS = 30_000;

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", weekday: "short" });

const dayLabel = (d: Date) => (d.toDateString() === new Date().toDateString() ? t("today") : date.format(d));
/** The list shows a time for today and a date before that. */
export const shortTime = (at: string) => {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString() ? clock.format(d) : date.format(d);
};

const FACES: Record<string, string> = { running: "run", waiting: "wait", done: "done", error: "err", idle: "idle" };

/** The app's mascot, with the face for `status`; "calm" (breathing) without one. */
export const avatar = (agent: string, status?: string, look?: string) => {
  const who: MascotAgent = agent === "codex" || agent === "gemini" ? agent : "claude";
  const node = el("i", {
    className: "avatar crew-ch",
    // Only a name this build knows: the value goes into the markup.
    innerHTML: mascotSvg(who, MASCOT_VARIANTS[who].find((a) => a === look) ?? ""),
  });
  node.dataset.s = (status && FACES[status]) || "calm";
  return node;
};

function toolLine(tool: ToolItem): HTMLElement {
  return el(
    "div",
    { className: tool.error ? "tool error" : tool.done ? "tool" : "tool busy" },
    el("b", { textContent: tool.name }),
    el("span", { textContent: tool.description || tool.summary }),
    tool.diff && el("i", { textContent: `+${tool.diff.add} −${tool.diff.del}` }),
    tool.error && el("pre", { textContent: tool.error })
  );
}

const agentName = (agent: string) => agent.charAt(0).toUpperCase() + agent.slice(1);

/** Follows one card's conversation while it is on screen. */
export function chatView(
  cardId: string,
  agent: string,
  look: () => string | undefined,
  openFile: (path: string, line?: number) => void
) {
  const list = el("div", { className: "scroll chat" });
  const toEnd = el("button", { type: "button", className: "to-end", textContent: "↓", ariaLabel: t("latest"), hidden: true });
  const node = el("div", { className: "chat-wrap" }, list, toEnd);
  const typing = el("div", { className: "row-theirs typing", hidden: true }, el("div", { className: "bubble" }, el("i"), el("i"), el("i")));
  const open = new Set<string>();
  let pending: { text: string; at: number }[] = [];
  let chat: ChatSnapshot | null = null;
  let rev = "";
  let pages = 1;
  let timer = 0;
  let stopped = false;
  /** Whether the reader is following the newest message. */
  let following = true;

  const scrollDown = () => (list.scrollTop = list.scrollHeight);
  list.onscroll = () => {
    following = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    toEnd.hidden = following;
  };
  toEnd.onclick = scrollDown;
  // As in a messenger: touching the conversation, or swiping down on it, puts the keyboard away.
  const hideKeyboard = () => (document.activeElement as HTMLElement | null)?.blur();
  let touchY = 0;
  list.onclick = (e) => {
    hideKeyboard();
    const ref = (e.target as HTMLElement).closest<HTMLElement>(".file-ref");
    if (ref) openFile(ref.dataset.path!, Number(ref.dataset.line) || undefined);
  };
  list.addEventListener("touchstart", (e) => (touchY = e.touches[0]!.clientY), { passive: true });
  list.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches[0]!.clientY - touchY > 40) hideKeyboard();
    },
    { passive: true }
  );
  // The keyboard opening shrinks the list: stay on the newest message.
  const resized = new ResizeObserver(() => following && scrollDown());
  resized.observe(list);

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    if (stopped) return;
    if (!document.hidden) {
      const query = new URLSearchParams({ card: cardId, rev, pages: String(pages) });
      const next = (await call(`/api/chat?${query}`)).body.chat as ChatSnapshot | null | undefined;
      if (stopped) return;
      const expired = pending.some((p) => Date.now() - p.at > PENDING_MS);
      if (next) {
        // A message that reached the transcript is no longer "sending".
        const seen = new Set(chat?.items.map((i) => i.id));
        for (const i of next.items) {
          if (i.kind !== "user" || seen.has(i.id)) continue;
          const at = pending.findIndex((p) => p.text.trim() === i.text.replace(/\[Image[^\]]*\]/g, "").trim());
          if (at >= 0) pending.splice(at, 1);
        }
        chat = next;
        rev = next.rev;
      }
      if (expired) pending = pending.filter((p) => Date.now() - p.at <= PENDING_MS);
      if (next || expired) render();
    }
    if (!stopped) timer = window.setTimeout(() => void load(), POLL_MS);
  }

  function rowNode(row: ChatRow): HTMLElement {
    if (row.type === "date") {
      const d = new Date(row.at);
      return el("div", { className: "date", textContent: `${dayLabel(d)} ${clock.format(d)}` });
    }
    if (row.type === "interrupted") return el("div", { className: "date", textContent: t("interrupted") });
    if (row.type === "mine") {
      return el("div", { className: "row-mine" }, el("div", { className: "bubble msg user", textContent: row.text }));
    }
    const head = row.head
      ? [el("div", { className: "who" }, avatar(agent, undefined, look()), agentName(agent))]
      : [];
    if (row.type === "theirs") {
      const bubble = markdownInto(
        el("div", { className: row.error ? "bubble msg assistant error" : "bubble msg assistant" }),
        row.text
      );
      linkFileRefs(bubble);
      return el("div", { className: "row-theirs" }, ...head, bubble);
    }
    const last = row.tools[row.tools.length - 1]!;
    const failed = row.tools.some((tool) => tool.error);
    const details = el(
      "details",
      { className: failed ? "tools error" : last.done ? "tools" : "tools busy", open: open.has(row.id) },
      el(
        "summary",
        {},
        el("b", { textContent: t("tools").replace("{n}", String(row.tools.length)) }),
        el("span", { textContent: `${last.name} ${last.description || last.summary}` })
      ),
      ...row.tools.map(toolLine)
    );
    details.ontoggle = () => (details.open ? open.add(row.id) : open.delete(row.id));
    return el("div", { className: "row-theirs" }, ...head, details);
  }

  function render(): void {
    const follow = following || !list.childElementCount;
    const fromEnd = list.scrollHeight - list.scrollTop;
    const earlier =
      chat?.more &&
      el("button", {
        type: "button",
        className: "earlier",
        textContent: t("earlier"),
        onclick: () => {
          pages += 1;
          rev = "";
          void load();
        },
      });
    const rows = chatRows(chat?.items ?? []);
    list.replaceChildren(
      ...(earlier ? [earlier] : []),
      ...rows.map(rowNode),
      ...pending.map((p) =>
        el(
          "div",
          { className: "row-mine pending" },
          el("small", { textContent: t("sending") }),
          el("div", { className: "bubble", textContent: p.text || t("photo") })
        )
      ),
      typing
    );
    list.scrollTop = follow ? list.scrollHeight : list.scrollHeight - fromEnd;
  }

  void load();
  return {
    node,
    /** Shows a message the moment it is sent, before the transcript has it. */
    sent(text: string): void {
      pending.push({ text, at: Date.now() });
      following = true;
      render();
      void load();
    },
    busy(on: boolean): void {
      if (typing.hidden === !on) return;
      typing.hidden = !on;
      if (on && following) scrollDown();
    },
    stop() {
      stopped = true;
      resized.disconnect();
      window.clearTimeout(timer);
    },
  };
}
