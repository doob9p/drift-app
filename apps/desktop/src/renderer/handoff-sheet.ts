import { t } from "./i18n.js";

/**
 * 넘기기 확인 시트: the source card's conversation is summarised into a brief,
 * the user can edit it, and nothing is sent until [보내기].
 */
export function openHandoffSheet(opts: {
  sourceTitle: string;
  /** null = a new card opens where the icon was dropped */
  targetTitle: string | null;
  draft: () => Promise<{ ok: true; brief: string } | { error: string }>;
  send: (brief: string) => Promise<{ ok: true } | { error: string }>;
}): void {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.innerHTML = `
    <div class="modal modal-handoff" role="document">
      <h2 class="handoff-route"><span data-src></span><span class="handoff-arrow" aria-hidden="true">→</span><span data-dst></span></h2>
      <textarea class="handoff-brief" spellcheck="false" disabled></textarea>
      <div class="actions">
        <button type="button" class="ghost" data-cancel></button>
        <button type="button" class="primary" data-send disabled></button>
      </div>
    </div>
  `;
  const q = <T extends HTMLElement>(sel: string) =>
    backdrop.querySelector(sel) as T;
  q("[data-src]").textContent = opts.sourceTitle;
  q("[data-dst]").textContent = opts.targetTitle ?? t("handoff.newCard");
  const brief = q<HTMLTextAreaElement>(".handoff-brief");
  const cancelBtn = q<HTMLButtonElement>("[data-cancel]");
  const sendBtn = q<HTMLButtonElement>("[data-send]");
  cancelBtn.textContent = t("handoff.cancel");
  sendBtn.textContent = t("handoff.send");
  brief.placeholder = t("handoff.drafting");

  let closed = false;
  let sending = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };
  const syncSend = () => {
    sendBtn.disabled = sending || brief.disabled || !brief.value.trim();
  };
  const send = async () => {
    if (sendBtn.disabled) return;
    sending = true;
    syncSend();
    cancelBtn.disabled = true;
    const r = await opts.send(brief.value.trim());
    if (closed) return;
    if ("ok" in r) {
      close();
      return;
    }
    sending = false;
    cancelBtn.disabled = false;
    syncSend();
  };
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape" && !sending) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      void send();
    }
  }

  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop && !sending) close();
  });
  cancelBtn.addEventListener("click", close);
  sendBtn.addEventListener("click", () => void send());
  brief.addEventListener("input", syncSend);
  document.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);

  void opts.draft().then((r) => {
    if (closed) return;
    brief.disabled = false;
    if ("ok" in r) {
      brief.value = r.brief;
      brief.placeholder = "";
    } else {
      // Summary failed — let the user write the brief by hand.
      brief.placeholder = t("handoff.draftFailed");
    }
    syncSend();
    brief.focus();
    brief.setSelectionRange(0, 0);
    brief.scrollTop = 0;
  });
}
