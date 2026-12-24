import { t } from "./i18n.js";
import { RACE_AGENTS, RACE_AGENT_LABEL, type RaceAgent } from "../shared/race-core.js";

export type RaceSheetInput = { task: string; agents: RaceAgent[] };

/** "여럿이 같이 풀기": one task, the agents to give it to. */
export function openRaceSheet(opts: {
  sourceTitle: string;
  onSubmit: (input: RaceSheetInput) => Promise<{ ok: true } | { error: string }>;
}): void {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  const checks = RACE_AGENTS.map(
    (a) => `<label class="race-agent"><input type="checkbox" data-agent="${a}" checked /><span>${RACE_AGENT_LABEL[a]}</span></label>`
  ).join("");
  backdrop.innerHTML = `
    <div class="modal modal-subagent" role="document">
      <h2>${escapeHtml(t("race.sheetTitle"))}</h2>
      <p class="lead"></p>
      <label class="subagent-field">
        <span class="subagent-field-label">${escapeHtml(t("race.task"))}</span>
        <textarea class="subagent-instruction" rows="4" spellcheck="false"></textarea>
      </label>
      <div class="race-agents">${checks}</div>
      <div class="subagent-error is-hidden" data-error></div>
      <div class="actions">
        <button type="button" class="ghost" data-cancel>${escapeHtml(t("subagent.cancel"))}</button>
        <button type="button" class="primary" data-submit>${escapeHtml(t("race.start"))}</button>
      </div>
    </div>
  `;
  const q = <T extends HTMLElement>(sel: string) => backdrop.querySelector(sel) as T;
  q<HTMLElement>(".lead").textContent = t("race.lead", { title: opts.sourceTitle });
  const task = q<HTMLTextAreaElement>("textarea");
  const boxes = [...backdrop.querySelectorAll<HTMLInputElement>("[data-agent]")];
  const errorEl = q<HTMLElement>("[data-error]");
  const cancelBtn = q<HTMLButtonElement>("[data-cancel]");
  const submitBtn = q<HTMLButtonElement>("[data-submit]");
  let closed = false;
  let submitting = false;

  const picked = () => boxes.filter((b) => b.checked).map((b) => b.dataset.agent as RaceAgent);
  const sync = () => {
    submitBtn.disabled = submitting || !task.value.trim() || picked().length < 2;
  };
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
    submitBtn.textContent = t("race.starting");
    sync();
    const r = await opts.onSubmit({ task: task.value.trim(), agents: picked() });
    if (closed) return;
    if ("ok" in r) {
      close();
      return;
    }
    submitting = false;
    cancelBtn.disabled = false;
    submitBtn.textContent = t("race.start");
    errorEl.textContent = `${t("race.failed")} — ${r.error}`;
    errorEl.classList.remove("is-hidden");
    sync();
  };
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape" && !submitting) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      void submit();
    }
  }
  task.addEventListener("input", sync);
  for (const b of boxes) b.addEventListener("change", sync);
  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop && !submitting) close();
  });
  cancelBtn.addEventListener("click", close);
  submitBtn.addEventListener("click", () => void submit());
  document.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  sync();
  task.focus();
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
