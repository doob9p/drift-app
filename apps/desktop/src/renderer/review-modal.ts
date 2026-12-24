import { t } from "./i18n.js";
import { icons } from "./icons.js";
import type { ReviewInfo } from "../shared/codex-review-core.js";

export type ReviewModalHandle = {
  refresh: () => void;
  close: () => void;
};

export type ReviewModalOpts = {
  title: string;
  getReview: () => ReviewInfo | null;
  /** Whether the card's project reviews automatically after each turn. */
  loadAuto: () => Promise<boolean | null>;
  saveAuto: (on: boolean) => Promise<boolean>;
  onRerun: () => void;
  onSend: () => void;
  onClose?: () => void;
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/** Codex review findings + send-back + per-project auto toggle. */
export function openReviewModal(opts: ReviewModalOpts): ReviewModalHandle {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.innerHTML = `
    <div class="modal modal-verify modal-review" role="document">
      <header class="verify-head">
        <h2 data-title></h2>
        <button type="button" class="icon ghost verify-close" data-close aria-label="${escapeHtml(
          t("verify.close")
        )}" title="${escapeHtml(t("verify.close"))}">×</button>
      </header>
      <div class="verify-meta" data-meta></div>
      <div class="verify-actions">
        <button type="button" class="primary" data-rerun></button>
        <button type="button" class="verify-fix" data-send hidden>${escapeHtml(t("review.send"))}</button>
        <label class="verify-autoretry review-auto">
          <input type="checkbox" data-auto disabled />
          <span>${escapeHtml(t("review.auto"))}</span>
        </label>
      </div>
      <ol class="review-findings" data-findings></ol>
    </div>
  `;
  const q = <T extends HTMLElement>(sel: string) => backdrop.querySelector(sel) as T;
  const titleEl = q<HTMLElement>("[data-title]");
  const metaEl = q<HTMLElement>("[data-meta]");
  const rerunBtn = q<HTMLButtonElement>("[data-rerun]");
  const sendBtn = q<HTMLButtonElement>("[data-send]");
  const autoEl = q<HTMLInputElement>("[data-auto]");
  const listEl = q<HTMLOListElement>("[data-findings]");
  titleEl.textContent = t("review.modalTitle", { title: opts.title });
  let closed = false;

  const paint = () => {
    const r = opts.getReview();
    const reviewing = r?.status === "reviewing";
    const findings = r?.findings ?? [];
    const meta: string[] = [];
    if (reviewing) meta.push(t("review.status.reviewing"));
    else if (r?.status === "error") meta.push(r.message || t("review.status.error"));
    else if (r?.summary) meta.push(r.summary);
    if (r?.at && !reviewing) meta.push(t("verify.ranAt", { time: fmtTime(r.at) }));
    metaEl.textContent = meta.join(" · ");
    rerunBtn.disabled = reviewing;
    rerunBtn.innerHTML = reviewing
      ? `<span class="claude-verify-spin" aria-hidden="true">${icons.loading(11)}</span> ${escapeHtml(t("review.status.reviewing"))}`
      : escapeHtml(r ? t("review.rerun") : t("review.run"));
    sendBtn.hidden = reviewing || !findings.length;
    listEl.replaceChildren(
      ...findings.map((f) => {
        const li = document.createElement("li");
        li.className = "review-finding";
        li.dataset.priority = String(f.priority);
        li.innerHTML = `
          <div class="review-finding-head">
            <span class="review-prio">P${f.priority}</span>
            <span class="review-title"></span>
          </div>
          <code class="review-loc"></code>
          <p class="review-body"></p>`;
        (li.querySelector(".review-title") as HTMLElement).textContent = f.title;
        const loc = li.querySelector(".review-loc") as HTMLElement;
        loc.textContent = f.location;
        loc.hidden = !f.location;
        (li.querySelector(".review-body") as HTMLElement).textContent = f.body;
        return li;
      })
    );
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
  q<HTMLButtonElement>("[data-close]").addEventListener("click", close);
  rerunBtn.addEventListener("click", () => opts.onRerun());
  sendBtn.addEventListener("click", () => opts.onSend());
  autoEl.addEventListener("change", () => {
    const want = autoEl.checked;
    autoEl.disabled = true;
    void opts.saveAuto(want).then((ok) => {
      if (closed) return;
      autoEl.disabled = false;
      if (!ok) autoEl.checked = !want;
    });
  });

  document.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  paint();
  void opts.loadAuto().then((on) => {
    if (closed || on === null) return;
    autoEl.checked = on;
    autoEl.disabled = false;
  });

  return { refresh: () => !closed && paint(), close };
}
