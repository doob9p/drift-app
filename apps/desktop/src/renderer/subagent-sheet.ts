import { t } from "./i18n.js";
import { SUBAGENT_HARD_LIMIT, subagentLimitState } from "../shared/subagent-core.js";

export type SubagentSheetInput = {
  /** Empty = carry on from the parent conversation. */
  instruction: string;
  allowEdits: boolean;
};

/** "+ 서브" sheet: what to do, and whether it may change code. */
export function openSubagentSheet(opts: {
  activeCount: number;
  summaryReady: Promise<{ ok: true; brief: string } | { error: string }>;
  onSubmit: (
    input: SubagentSheetInput
  ) => Promise<{ ok: true; cardId: string } | { error: string }>;
}): void {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  const limit = subagentLimitState(opts.activeCount);
  backdrop.innerHTML = `
    <div class="modal modal-subagent" role="document">
      <h2>${escapeHtml(t("subagent.sheetTitle"))}</h2>
      <textarea class="subagent-instruction" rows="3" spellcheck="false" aria-label="${escapeHtml(
        t("subagent.instruction")
      )}" placeholder="${escapeHtml(t("subagent.instructionOrContinue"))}"></textarea>
      <div class="subagent-limit is-hidden" data-limit></div>
      <div class="subagent-error is-hidden" data-error></div>
      <div class="actions">
        <label class="subagent-check">
          <input type="checkbox" data-edits checked />
          <span>${escapeHtml(t("subagent.allowEdits"))}</span>
        </label>
        <button type="button" class="ghost" data-cancel>${escapeHtml(t("subagent.cancel"))}</button>
        <button type="button" class="primary" data-submit>${escapeHtml(t("subagent.spawn"))}</button>
      </div>
    </div>
  `;
  const q = <T extends HTMLElement>(sel: string) => backdrop.querySelector(sel) as T;
  const instruction = q<HTMLTextAreaElement>(".subagent-instruction");
  const editsCheck = q<HTMLInputElement>("[data-edits]");
  const limitEl = q<HTMLElement>("[data-limit]");
  const errorEl = q<HTMLElement>("[data-error]");
  const cancelBtn = q<HTMLButtonElement>("[data-cancel]");
  const submitBtn = q<HTMLButtonElement>("[data-submit]");

  /** The parent has a conversation to carry on from. */
  let canContinue = false;
  let closed = false;
  let submitting = false;

  const showError = (msg: string) => {
    errorEl.textContent = msg;
    errorEl.classList.toggle("is-hidden", !msg);
  };
  const syncSubmit = () => {
    submitBtn.disabled =
      submitting ||
      limit.level === "blocked" ||
      (!canContinue && !instruction.value.trim());
  };
  instruction.addEventListener("input", syncSubmit);

  if (limit.level !== "ok") {
    limitEl.classList.remove("is-hidden");
    limitEl.classList.toggle("is-blocked", limit.level === "blocked");
    limitEl.textContent =
      limit.level === "blocked"
        ? t("subagent.limitBlocked", { n: String(SUBAGENT_HARD_LIMIT) })
        : t("subagent.limitWarn", { n: String(limit.activeCount) });
  }

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };
  const submit = async () => {
    if (submitBtn.disabled) return;
    submitting = true;
    cancelBtn.disabled = true;
    submitBtn.textContent = t("subagent.spawning");
    syncSubmit();
    const result = await opts.onSubmit({
      instruction: instruction.value.trim(),
      allowEdits: editsCheck.checked,
    });
    if (closed) return;
    if ("ok" in result) {
      close();
      return;
    }
    submitting = false;
    cancelBtn.disabled = false;
    submitBtn.textContent = t("subagent.spawn");
    showError(
      result.error === "instruction_required"
        ? t("subagent.instructionRequired")
        : `${t("subagent.spawnFailed")}${result.error ? ` — ${result.error}` : ""}`
    );
    syncSubmit();
  };
  // Enter in the text field sends; Shift+Enter breaks the line, and an Enter
  // that ends Hangul composition does neither.
  const isSubmitKey = (e: KeyboardEvent): boolean =>
    e.key === "Enter" &&
    !e.isComposing &&
    (e.metaKey || e.ctrlKey || (e.target === instruction && !e.shiftKey));
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape" && !submitting) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (isSubmitKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      void submit();
    }
  }
  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop && !submitting) close();
  });
  cancelBtn.addEventListener("click", close);
  submitBtn.addEventListener("click", () => void submit());
  document.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  syncSubmit();
  instruction.focus();

  void opts.summaryReady.then((r) => {
    if (closed) return;
    canContinue = "ok" in r && Boolean(r.brief.trim());
    if (!canContinue) instruction.placeholder = t("subagent.instructionPlaceholder");
    syncSubmit();
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
