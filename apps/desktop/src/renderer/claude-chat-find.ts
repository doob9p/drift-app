/** ⌘F inside a chat card. Marks matches without touching the messages. */
import { t } from "./i18n.js";

const NAME = "claude-chat-find";

export function createChatFind(panel: HTMLElement, list: HTMLElement): { open: () => void } {
  const bar = document.createElement("div");
  bar.className = "claude-chat-find is-hidden";
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = t("chat.view.find");
  input.setAttribute("aria-label", t("chat.view.find"));
  const count = document.createElement("span");
  const button = (label: string, aria: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.setAttribute("aria-label", aria);
    b.addEventListener("click", run);
    return b;
  };
  let ranges: Range[] = [];
  let at = 0;

  function show(): void {
    count.textContent = input.value ? `${ranges.length ? at + 1 : 0}/${ranges.length}` : "";
    const current = ranges[at];
    CSS.highlights.set(NAME, new Highlight(...ranges));
    CSS.highlights.set(`${NAME}-now`, new Highlight(...(current ? [current] : [])));
    const spot = current?.startContainer.parentElement;
    // Only the list: scrollIntoView would move the board behind the card too.
    if (spot) {
      const gap = spot.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop += gap - list.clientHeight / 2;
    }
  }

  function search(): void {
    const q = input.value.toLowerCase();
    ranges = [];
    if (q) {
      for (const message of list.querySelectorAll(".claude-chat-user, .claude-chat-reply")) {
        const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent!.toLowerCase();
          for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
            const range = new Range();
            range.setStart(node, i);
            range.setEnd(node, i + q.length);
            ranges.push(range);
          }
        }
      }
    }
    at = Math.max(0, ranges.length - 1);
    show();
  }

  const step = (by: number) => {
    if (!ranges.length) return;
    at = (at + by + ranges.length) % ranges.length;
    show();
  };
  const close = () => {
    bar.classList.add("is-hidden");
    CSS.highlights.delete(NAME);
    CSS.highlights.delete(`${NAME}-now`);
  };
  input.addEventListener("input", search);
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === "Enter") step(e.shiftKey ? 1 : -1);
    else if (e.key === "Escape") close();
  });
  bar.append(
    input,
    count,
    button("↑", t("chat.view.findPrev"), () => step(-1)),
    button("↓", t("chat.view.findNext"), () => step(1)),
    button("✕", t("board.close"), close)
  );
  panel.append(bar);
  return {
    open() {
      bar.classList.remove("is-hidden");
      input.select();
      input.focus();
      search();
    },
  };
}
