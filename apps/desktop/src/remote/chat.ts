import { Marked, type Tokens } from "marked";
import type { ChatItem, ChatSnapshot } from "../shared/claude-chat-core";
import { call } from "./api";
import { el } from "./dom";
import { t } from "./strings";

const POLL_MS = 1500;

const escapeHtml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Transcripts can quote anything: raw HTML shows as text, only web links stay links. */
const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, tokens }: Tokens.Link) {
      const label = this.parser.parseInline(tokens);
      return /^https?:/i.test(href.trim())
        ? `<a href="${escapeHtml(href.trim())}" target="_blank" rel="noreferrer">${label}</a>`
        : label;
    },
    image({ text }: Tokens.Image) {
      return escapeHtml(text);
    },
  },
});

function item(i: ChatItem): HTMLElement {
  if (i.kind === "user") return el("div", { className: "msg user", textContent: i.text });
  if (i.kind === "assistant") {
    const node = el("div", { className: i.error ? "msg assistant error" : "msg assistant" });
    node.innerHTML = md.parse(i.text, { async: false });
    return node;
  }
  if (i.kind === "interrupted") return el("div", { className: "note", textContent: t("interrupted") });
  return el(
    "div",
    { className: i.error ? "tool error" : i.done ? "tool" : "tool busy" },
    el("b", { textContent: i.name }),
    el("span", { textContent: i.description || i.summary }),
    i.diff && el("i", { textContent: `+${i.diff.add} −${i.diff.del}` }),
    i.error && el("pre", { textContent: i.error })
  );
}

/** Follows one card's conversation while it is on screen. */
export function chatView(cardId: string): { node: HTMLElement; stop: () => void } {
  const node = el("div", { className: "scroll chat" });
  let rev = "";
  let pages = 1;
  let timer = 0;
  let stopped = false;

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    if (stopped) return;
    if (!document.hidden) {
      const query = new URLSearchParams({ card: cardId, rev, pages: String(pages) });
      const chat = (await call(`/api/chat?${query}`)).body.chat as ChatSnapshot | null | undefined;
      if (chat && !stopped) render(chat);
    }
    if (!stopped) timer = window.setTimeout(() => void load(), POLL_MS);
  }

  function render(chat: ChatSnapshot): void {
    const atEnd = node.scrollHeight - node.scrollTop - node.clientHeight < 60 || !rev;
    const fromEnd = node.scrollHeight - node.scrollTop;
    rev = chat.rev;
    const earlier =
      chat.more &&
      el("button", {
        className: "earlier",
        textContent: t("earlier"),
        onclick: () => {
          pages += 1;
          rev = "";
          void load();
        },
      });
    node.replaceChildren(...(earlier ? [earlier] : []), ...chat.items.map(item));
    node.scrollTop = atEnd ? node.scrollHeight : node.scrollHeight - fromEnd;
  }

  void load();
  return {
    node,
    stop() {
      stopped = true;
      window.clearTimeout(timer);
    },
  };
}
