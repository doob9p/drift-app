import { t } from "./i18n.js";
import {
  CUSTOM_ROLE_LABEL,
  CUSTOM_ROLE_LABEL_KEY,
  SUBAGENT_HARD_LIMIT,
  SUBAGENT_ROLE_PRESETS,
  subagentLimitState,
  type SubagentRoleId,
} from "../shared/subagent-core.js";

export type SubagentSheetInput = {
  roleId: SubagentRoleId;
  roleLabel: string;
  instruction: string;
  includeParentSummary: boolean;
  useWorktree: boolean;
};

/**
 * "+ 서브" sheet: pick a role preset (or custom), edit the instruction, and
 * choose whether to attach the parent summary / separate a git worktree.
 */
export function openSubagentSheet(opts: {
  parentTitle: string;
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
  const roles = SUBAGENT_ROLE_PRESETS.map(
    (p) =>
      `<button type="button" class="subagent-role-chip" data-role="${p.id}">${escapeHtml(
        t(p.labelKey) === p.labelKey ? p.label : t(p.labelKey)
      )}</button>`
  ).join("");
  const customLabelText = t(CUSTOM_ROLE_LABEL_KEY);
  backdrop.innerHTML = `
    <div class="modal modal-subagent" role="document">
      <h2>${escapeHtml(t("subagent.sheetTitle"))}</h2>
      <p class="lead"></p>
      <div class="subagent-field">
        <span class="subagent-field-label">${escapeHtml(t("subagent.roleLabel"))}</span>
        <div class="subagent-roles">
          ${roles}
          <button type="button" class="subagent-role-chip" data-role="custom">${escapeHtml(
            customLabelText === CUSTOM_ROLE_LABEL_KEY ? CUSTOM_ROLE_LABEL : customLabelText
          )}</button>
        </div>
      </div>
      <label class="subagent-field subagent-custom-role is-hidden">
        <span class="subagent-field-label">${escapeHtml(t("subagent.roleCustomLabel"))}</span>
        <input type="text" class="subagent-role-input" maxlength="24" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(
          t("subagent.roleCustomPlaceholder")
        )}" />
      </label>
      <label class="subagent-field">
        <span class="subagent-field-label">${escapeHtml(t("subagent.instruction"))}</span>
        <textarea class="subagent-instruction" rows="4" spellcheck="false" placeholder="${escapeHtml(
          t("subagent.instructionPlaceholder")
        )}"></textarea>
      </label>
      <label class="subagent-check">
        <input type="checkbox" data-summary checked />
        <span class="subagent-check-text">
          <span>${escapeHtml(t("subagent.attachSummary"))}</span>
          <small>${escapeHtml(t("subagent.attachSummaryHint"))}</small>
        </span>
      </label>
      <div class="subagent-summary-status" data-summary-status></div>
      <label class="subagent-check">
        <input type="checkbox" data-worktree />
        <span class="subagent-check-text">
          <span>${escapeHtml(t("subagent.worktree"))}</span>
          <small>${escapeHtml(t("subagent.worktreeHint"))}</small>
        </span>
      </label>
      <div class="subagent-limit is-hidden" data-limit></div>
      <div class="subagent-error is-hidden" data-error></div>
      <div class="actions">
        <button type="button" class="ghost" data-cancel>${escapeHtml(t("subagent.cancel"))}</button>
        <button type="button" class="primary" data-submit>${escapeHtml(t("subagent.spawn"))}</button>
      </div>
    </div>
  `;
  const q = <T extends HTMLElement>(sel: string) => backdrop.querySelector(sel) as T;
  (q(".lead") as HTMLElement).textContent = t("subagent.sheetLead", {
    title: opts.parentTitle,
  });
  const roleChips = [...backdrop.querySelectorAll<HTMLButtonElement>("[data-role]")];
  const customRow = q<HTMLElement>(".subagent-custom-role");
  const customInput = q<HTMLInputElement>(".subagent-role-input");
  const instruction = q<HTMLTextAreaElement>(".subagent-instruction");
  const summaryCheck = q<HTMLInputElement>("[data-summary]");
  const summaryStatus = q<HTMLElement>("[data-summary-status]");
  const worktreeCheck = q<HTMLInputElement>("[data-worktree]");
  const limitEl = q<HTMLElement>("[data-limit]");
  const errorEl = q<HTMLElement>("[data-error]");
  const cancelBtn = q<HTMLButtonElement>("[data-cancel]");
  const submitBtn = q<HTMLButtonElement>("[data-submit]");

  let roleId: SubagentRoleId = "implement";
  let closed = false;
  let submitting = false;

  const showError = (msg: string) => {
    errorEl.textContent = msg;
    errorEl.classList.toggle("is-hidden", !msg);
  };
  const selectedRoleLabel = (): string => {
    if (roleId === "custom") {
      return customInput.value.trim() || t("subagent.role.custom");
    }
    const preset = SUBAGENT_ROLE_PRESETS.find((p) => p.id === roleId);
    if (!preset) return t("subagent.role.custom");
    const translated = t(preset.labelKey);
    return translated === preset.labelKey ? preset.label : translated;
  };
  const syncSubmit = () => {
    submitBtn.disabled =
      submitting ||
      limit.level === "blocked" ||
      !instruction.value.trim() ||
      (roleId === "custom" && !customInput.value.trim());
  };
  const selectRole = (id: SubagentRoleId) => {
    roleId = id;
    for (const btn of roleChips) btn.classList.toggle("is-active", btn.dataset.role === id);
    const isCustom = id === "custom";
    customRow.classList.toggle("is-hidden", !isCustom);
    if (isCustom) {
      instruction.value = "";
      customInput.focus();
    } else {
      const preset = SUBAGENT_ROLE_PRESETS.find((p) => p.id === id);
      instruction.value = preset?.defaultInstruction ?? "";
    }
    showError("");
    syncSubmit();
  };
  for (const btn of roleChips) {
    btn.addEventListener("click", () => selectRole(btn.dataset.role as SubagentRoleId));
  }
  customInput.addEventListener("input", syncSubmit);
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
      roleId,
      roleLabel: selectedRoleLabel(),
      instruction: instruction.value.trim(),
      includeParentSummary: summaryCheck.checked,
      useWorktree: worktreeCheck.checked,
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
  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop && !submitting) close();
  });
  cancelBtn.addEventListener("click", close);
  submitBtn.addEventListener("click", () => void submit());
  document.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  selectRole("implement");
  instruction.focus();

  summaryStatus.textContent = t("subagent.summaryLoading");
  void opts.summaryReady.then((r) => {
    if (closed) return;
    if ("ok" in r) {
      summaryStatus.textContent = t("subagent.summaryReady", {
        chars: String(r.brief.length),
      });
    } else {
      summaryStatus.textContent = t("subagent.summaryNone");
    }
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
