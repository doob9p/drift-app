import { t } from "./i18n.js";
import { icons } from "./icons.js";
import type { ClaudeVerifyInfo } from "./board-types.js";
import type {
  VerifyConfigView,
  VerifyRunResult,
} from "../shared/verify-core.js";

export type VerifyModalHandle = {
  refresh: () => void;
  close: () => void;
};

export type VerifyModalOpts = {
  cardId: string;
  title: string;
  cwd: string;
  getResult: () => VerifyRunResult | null;
  getSaved: () => ClaudeVerifyInfo | null;
  isRunning: () => boolean;
  loadConfig: () => Promise<VerifyConfigView | { error: string }>;
  saveConfig: (input: {
    commands: string[] | null;
    autoRun: boolean;
    autoRetry: boolean;
  }) => Promise<VerifyConfigView | { error: string }>;
  onRerun: () => void;
  onFix: () => void;
  onClose?: () => void;
};

function fmtTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function statusLabel(status: string | undefined): string {
  if (status === "verifying") return t("verify.status.verifying");
  if (status === "passed") return t("verify.status.passed");
  if (status === "failed") return t("verify.status.failed");
  if (status === "error") return t("verify.status.error");
  return "";
}

function buildLogFromResult(result: VerifyRunResult): string {
  if (result.commands?.length) {
    return result.commands
      .map((c) => `$ ${c.command}\n${c.output}`)
      .join("\n\n")
      .slice(-100_000);
  }
  return result.logTail || "";
}

/** Local verify log viewer + per-project command editor. */
export function openVerifyModal(opts: VerifyModalOpts): VerifyModalHandle {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.innerHTML = `
    <div class="modal modal-verify" role="document">
      <header class="verify-head">
        <h2 data-title></h2>
        <span class="claude-verify-badge" data-badge></span>
        <button type="button" class="icon ghost verify-close" data-close aria-label="${escapeHtml(
          t("verify.close")
        )}" title="${escapeHtml(t("verify.close"))}">×</button>
      </header>
      <div class="verify-meta" data-meta></div>
      <div class="verify-actions">
        <button type="button" class="primary verify-rerun" data-rerun></button>
        <button type="button" class="verify-fix" data-fix hidden>${escapeHtml(
          t("verify.fix")
        )}</button>
      </div>
      <details class="verify-config" data-config>
        <summary>${escapeHtml(t("verify.commands"))}</summary>
        <textarea class="verify-commands" rows="3" spellcheck="false" placeholder="${escapeHtml(
          t("verify.commandsPlaceholder")
        )}"></textarea>
        <div class="verify-detected" data-detected></div>
        <label class="verify-autoretry">
          <input type="checkbox" data-autorun />
          <span>${escapeHtml(t("verify.autoRun"))}</span>
        </label>
        <label class="verify-autoretry">
          <input type="checkbox" data-autoretry />
          <span>${escapeHtml(t("verify.autoRetry"))}</span>
        </label>
        <div class="verify-config-actions">
          <span class="verify-config-status" data-config-status aria-live="polite"></span>
          <button type="button" class="ghost" data-reset>${escapeHtml(
            t("verify.resetAuto")
          )}</button>
          <button type="button" class="primary" data-save>${escapeHtml(
            t("verify.save")
          )}</button>
        </div>
      </details>
      <section class="verify-error-summary" data-error-section hidden>
        <h3>${escapeHtml(t("verify.errorSummary"))}</h3>
        <pre data-error-summary></pre>
      </section>
      <h3 class="verify-log-title">${escapeHtml(t("verify.log"))}</h3>
      <pre class="verify-log" data-log></pre>
    </div>
  `;
  const q = <T extends HTMLElement>(sel: string) => backdrop.querySelector(sel) as T;
  const titleEl = q<HTMLElement>("[data-title]");
  const badgeEl = q<HTMLElement>("[data-badge]");
  const metaEl = q<HTMLElement>("[data-meta]");
  const rerunBtn = q<HTMLButtonElement>("[data-rerun]");
  const fixBtn = q<HTMLButtonElement>("[data-fix]");
  const closeBtn = q<HTMLButtonElement>("[data-close]");
  const commandsEl = q<HTMLTextAreaElement>(".verify-commands");
  const detectedEl = q<HTMLElement>("[data-detected]");
  const autoRunEl = q<HTMLInputElement>("[data-autorun]");
  const autoRetryEl = q<HTMLInputElement>("[data-autoretry]");
  const configStatusEl = q<HTMLElement>("[data-config-status]");
  const saveBtn = q<HTMLButtonElement>("[data-save]");
  const resetBtn = q<HTMLButtonElement>("[data-reset]");
  const errorSection = q<HTMLElement>("[data-error-section]");
  const errorSummaryEl = q<HTMLElement>("[data-error-summary]");
  const logEl = q<HTMLElement>("[data-log]");

  titleEl.textContent = t("verify.modalTitle", { title: opts.title });
  let closed = false;
  let config: VerifyConfigView | null = null;
  let configBusy = false;

  const applyConfigToFields = () => {
    if (!config) return;
    commandsEl.value =
      config.configured !== null ? config.configured.join("\n") : "";
    commandsEl.placeholder = config.effective.length
      ? config.effective.join("\n")
      : t("verify.commandsPlaceholder");
    detectedEl.textContent = config.detected.length
      ? t("verify.detected", { commands: config.detected.join(" · ") })
      : t("verify.noneDetected");
    autoRunEl.checked = config.autoRun;
    autoRetryEl.checked = config.autoRetry;
  };

  const paint = () => {
    const result = opts.getResult();
    const saved = opts.getSaved();
    const running = opts.isRunning();
    const status = running ? "verifying" : result?.status ?? saved?.status;
    const label = statusLabel(status);
    badgeEl.className = "claude-verify-badge";
    badgeEl.dataset.status = status || "";
    if (!status || !label) {
      badgeEl.classList.add("is-hidden");
      badgeEl.replaceChildren();
    } else {
      badgeEl.innerHTML =
        status === "verifying"
          ? `<span class="claude-verify-spin" aria-hidden="true">${icons.loading(11)}</span><span>${escapeHtml(
              label
            )}</span>`
          : `<span class="claude-verify-dot" aria-hidden="true"></span><span>${escapeHtml(
              label
            )}</span>`;
    }
    const live = running ? null : result;
    const summary = live?.summary || saved?.summary || live?.message || saved?.message || "";
    const changed = live?.changedFiles ?? saved?.changedFiles ?? [];
    const at = live?.at ?? saved?.at;
    const metaParts: string[] = [];
    if (summary) metaParts.push(summary);
    if (at) metaParts.push(t("verify.ranAt", { time: fmtTime(at) }));
    if (changed.length) {
      const names = changed.slice(0, 8).join(", ");
      metaParts.push(
        `${t("verify.changedFiles", { n: String(changed.length) })}${names ? ` — ${names}` : ""}${
          changed.length > 8 ? " …" : ""
        }`
      );
    }
    if (live?.reason) metaParts.push(t(`verify.skip.${live.reason}`));
    metaEl.textContent = metaParts.join(" · ");

    fixBtn.hidden = !(status === "failed" || status === "error");
    fixBtn.disabled = running;
    rerunBtn.disabled = running;
    rerunBtn.textContent = running ? t("verify.running") : t("verify.rerun");

    const errorSummary = live?.errorSummary || saved?.errorSummary || "";
    errorSection.hidden = !errorSummary;
    errorSummaryEl.textContent = errorSummary;

    const log = live
      ? buildLogFromResult(live)
      : saved?.logTail || "";
    logEl.textContent = log || (running ? t("verify.running") : t("verify.noResult"));
  };

  const refresh = () => {
    if (closed) return;
    paint();
  };
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    opts.onClose?.();
  };
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop) close();
  });
  closeBtn.addEventListener("click", close);
  rerunBtn.addEventListener("click", () => {
    opts.onRerun();
    refresh();
  });
  fixBtn.addEventListener("click", () => {
    opts.onFix();
    refresh();
  });
  saveBtn.addEventListener("click", () => {
    void (async () => {
      if (configBusy) return;
      configBusy = true;
      saveBtn.disabled = true;
      const lines = commandsEl.value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const saved = await opts.saveConfig({
        commands: lines.length ? lines : null,
        autoRun: autoRunEl.checked,
        autoRetry: autoRetryEl.checked,
      });
      configBusy = false;
      saveBtn.disabled = false;
      if (closed) return;
      if ("error" in saved) {
        configStatusEl.textContent = saved.error;
        return;
      }
      config = saved;
      configStatusEl.textContent = t("verify.saved");
      applyConfigToFields();
    })();
  });
  resetBtn.addEventListener("click", () => {
    void (async () => {
      if (configBusy) return;
      configBusy = true;
      saveBtn.disabled = true;
      const saved = await opts.saveConfig({
        commands: null,
        autoRun: autoRunEl.checked,
        autoRetry: autoRetryEl.checked,
      });
      configBusy = false;
      saveBtn.disabled = false;
      if (closed) return;
      if ("error" in saved) {
        configStatusEl.textContent = saved.error;
        return;
      }
      config = saved;
      configStatusEl.textContent = t("verify.saved");
      applyConfigToFields();
    })();
  });

  document.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  paint();

  // Load per-project commands (configured / auto-detected) asynchronously.
  commandsEl.disabled = true;
  saveBtn.disabled = true;
  resetBtn.disabled = true;
  void opts.loadConfig().then((view) => {
    if (closed) return;
    commandsEl.disabled = false;
    saveBtn.disabled = false;
    resetBtn.disabled = false;
    if ("error" in view) {
      configStatusEl.textContent = view.error;
      return;
    }
    config = view;
    applyConfigToFields();
    paint();
  });

  return { refresh, close };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
