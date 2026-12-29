import type { ChatRef } from "../shared/claude-chat-refs-core.js";
import { icons } from "./icons.js";

/** A dropped PDF / web card or a picked passage, in place of its raw text. */
export function refChip(ref: ChatRef, open?: (cardId: string) => void): HTMLElement {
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
  name.innerHTML = ref.kind === "web" ? icons.globe(13) : icons.fileText(13);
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
