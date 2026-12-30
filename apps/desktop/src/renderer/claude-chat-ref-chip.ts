import type { ChatRef } from "../shared/claude-chat-refs-core.js";
import { icons } from "./icons.js";
import { t } from "./i18n.js";

/** An inbox brief: where it is from and its title; the text opens on a click. */
function briefCard(ref: ChatRef): HTMLElement {
  const card = document.createElement("details");
  card.className = "claude-chat-ref claude-chat-brief";
  const head = document.createElement("summary");
  const source = document.createElement("span");
  source.className = "claude-chat-ref-name claude-chat-brief-source";
  source.innerHTML = icons.fileText(13);
  source.append([t("chat.view.brief"), ref.channels, ref.from].filter(Boolean).join(" · "));
  const title = document.createElement("span");
  title.className = "claude-chat-brief-title";
  title.textContent = ref.label;
  head.append(source, title);
  const body = document.createElement("div");
  body.className = "claude-chat-brief-body";
  body.textContent = ref.body ?? "";
  // Scrolling and picking words in the text are not the board's.
  for (const type of ["wheel", "pointerdown"]) body.addEventListener(type, (e) => e.stopPropagation());
  card.append(head, body);
  return card;
}

/** A dropped PDF / web card, a picked passage or a brief, in place of its raw text. */
export function refChip(ref: ChatRef, open?: (cardId: string) => void): HTMLElement {
  if (ref.kind === "brief") return briefCard(ref);
  const clickable = !!(open && ref.cardId);
  const chip = document.createElement(clickable ? "button" : "span");
  chip.className = "claude-chat-ref";
  if (clickable) {
    (chip as HTMLButtonElement).type = "button";
    chip.addEventListener("click", (e) => {
      e.stopPropagation();
      open!(ref.cardId!);
    });
  }
  const name = document.createElement("span");
  name.className = "claude-chat-ref-name";
  name.innerHTML = ref.kind === "web" ? icons.globe(13) : ref.kind === "sheet" ? icons.table(13) : icons.fileText(13);
  name.append(ref.page ? `${ref.label} · p.${ref.page}` : ref.label);
  chip.append(name);
  if (ref.quote) {
    const quote = document.createElement("span");
    quote.className = "claude-chat-ref-quote";
    quote.textContent = ref.quote;
    chip.append(quote);
  }
  return chip;
}
