import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { lineDiff, type CardEdits } from "./claude-conflicts.js";

function esc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderColumn(entry: CardEdits, title: string): string {
  const hunks = entry.hunks.length
    ? entry.hunks
        .map((h) => {
          const lines = h.write
            ? h.new.split("\n").slice(0, 200).map((text) => ({ op: "+" as const, text }))
            : lineDiff(h.old, h.new);
          const note = h.write
            ? `<div class="conflict-diff-note">${esc(t("claude.conflict.diffWrite"))}</div>`
            : "";
          return `${note}<pre class="conflict-diff-hunk">${lines
            .map(
              (l) =>
                `<span class="conflict-diff-line op-${l.op === "+" ? "add" : l.op === "-" ? "del" : "ctx"}">${l.op} ${esc(l.text)}</span>`
            )
            .join("")}</pre>`;
        })
        .join("")
    : `<div class="conflict-diff-none">${esc(t("claude.conflict.diffNone"))}</div>`;
  return `
    <section class="conflict-diff-col">
      <header class="conflict-diff-col-head">
        <button type="button" class="conflict-diff-card" data-focus-card="${esc(entry.cardId)}">${esc(title)}</button>
        <span class="conflict-diff-time">${esc(timeOf(entry.at))}</span>
      </header>
      <div class="conflict-diff-body">${hunks}</div>
    </section>`;
}

/**
 * Side-by-side view of what each Claude card changed in one file
 * (from the Edit / MultiEdit / Write hooks), one column per card.
 */
export function openConflictDiff(input: {
  file: string;
  entries: CardEdits[];
  titleOf: (cardId: string) => string;
  onFocusCard: (cardId: string) => void;
}): void {
  document.getElementById("modal-conflict-diff")?.remove();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.id = "modal-conflict-diff";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.innerHTML = `
    <div class="modal modal-conflict-diff">
      <header class="conflict-diff-head">
        <h2 title="${esc(input.file)}">${esc(input.file.split(/[\\/]/).pop() || input.file)}</h2>
        <button type="button" class="ghost conflict-diff-close" aria-label="${esc(t("shortcuts.close"))}">${icons.close(14)}</button>
      </header>
      <div class="conflict-diff-path">${esc(input.file)}</div>
      <div class="conflict-diff-cols">${input.entries
        .map((e) => renderColumn(e, input.titleOf(e.cardId)))
        .join("")}</div>
    </div>`;
  const close = () => {
    backdrop.remove();
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  document.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector(".conflict-diff-close")!.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-focus-card]") as HTMLElement | null;
    if (!btn?.dataset.focusCard) return;
    close();
    input.onFocusCard(btn.dataset.focusCard);
  });
  document.body.append(backdrop);
}
