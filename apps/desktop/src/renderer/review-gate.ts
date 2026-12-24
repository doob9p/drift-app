import type { BoardCard, ClaudeCard } from "./board-types.js";
import { t } from "./i18n.js";
import { openReviewModal, type ReviewModalHandle } from "./review-modal.js";
import {
  buildReviewFixPrompt,
  type ReviewInfo,
  type ReviewResult,
  type ReviewSkipReason,
  type ReviewTrigger,
} from "../shared/codex-review-core.js";
import type { VerifyConfigView } from "../shared/verify-core.js";

export type ReviewGateDeps = {
  findCard: (id: string) => BoardCard | undefined;
  setReview: (cardId: string, info: ReviewInfo | null) => void;
  prepare: (input: {
    cardId: string;
    cwd: string;
    trigger: ReviewTrigger;
  }) => Promise<{ ok: true; changedFiles: string[] } | { skip: ReviewSkipReason; message?: string }>;
  run: (input: { cardId: string }) => Promise<ReviewResult>;
  getConfig: (cwd: string) => Promise<VerifyConfigView | { error: string }>;
  setCodexReview: (cwd: string, on: boolean) => Promise<VerifyConfigView | { error: string }>;
  deliverToCard: (cardId: string, text: string) => Promise<{ ok: true } | { error: string }>;
  focusClaudeTab: (tabId: string) => Promise<void> | void;
  showToast: (msg: string, kind?: "info" | "ok" | "error", opts?: { detail?: string; ms?: number }) => void;
};

export type ReviewGate = {
  /** A turn that worked ended: Codex reviews it when the project turned that on. */
  afterTurnDone: (cardId: string) => void;
  /** Card menu: review now and show the result. */
  runManual: (cardId: string) => void;
  /** Badge click. */
  open: (cardId: string) => void;
};

function toInfo(r: ReviewResult): ReviewInfo {
  return {
    status: r.status === "skipped" ? "error" : r.status,
    at: r.at,
    trigger: r.trigger,
    summary: r.summary,
    findings: r.findings,
    ...(r.message ? { message: r.message } : {}),
  };
}

export function createReviewGate(deps: ReviewGateDeps): ReviewGate {
  const running = new Set<string>();
  const modals = new Map<string, ReviewModalHandle>();
  const claudeCard = (id: string): ClaudeCard | null => {
    const c = deps.findCard(id);
    return c?.kind === "claude" ? c : null;
  };
  const refresh = (cardId: string) => modals.get(cardId)?.refresh();

  async function run(cardId: string, trigger: ReviewTrigger): Promise<void> {
    const card = claudeCard(cardId);
    if (!card || running.has(cardId)) return;
    // Codex reviewing its own card's work adds nothing; ask by hand if wanted.
    if (trigger === "auto" && card.agent === "codex") return;
    running.add(cardId);
    try {
      const prep = await deps.prepare({ cardId, cwd: card.cwd, trigger });
      if ("skip" in prep) {
        if (trigger === "manual") {
          deps.showToast(t(`review.skip.${prep.skip}`), prep.skip === "codex_missing" ? "error" : "info", {
            ...(prep.message ? { detail: prep.message } : {}),
          });
        }
        return;
      }
      const prev = claudeCard(cardId)?.review;
      deps.setReview(cardId, { ...(prev ?? {}), status: "reviewing", at: Date.now(), trigger });
      if (trigger === "manual" && !modals.has(cardId)) open(cardId);
      refresh(cardId);
      const result = await deps.run({ cardId });
      deps.setReview(cardId, toInfo(result));
    } catch (err) {
      deps.setReview(cardId, {
        status: "error",
        at: Date.now(),
        trigger,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      running.delete(cardId);
      refresh(cardId);
    }
  }

  async function send(cardId: string): Promise<void> {
    const card = claudeCard(cardId);
    const findings = card?.review?.findings ?? [];
    if (!card || !findings.length) return;
    await deps.focusClaudeTab(card.tabId);
    const r = await deps.deliverToCard(cardId, buildReviewFixPrompt({ findings }));
    if ("error" in r) deps.showToast(t("review.sendFailed"), "error", { detail: r.error });
    else {
      deps.showToast(t("review.sent"), "ok");
      modals.get(cardId)?.close();
    }
  }

  function open(cardId: string): void {
    const card = claudeCard(cardId);
    if (!card) return;
    modals.get(cardId)?.close();
    const handle = openReviewModal({
      title: card.title,
      getReview: () => claudeCard(cardId)?.review ?? null,
      loadAuto: async () => {
        const cfg = await deps.getConfig(card.cwd);
        return "error" in cfg ? null : cfg.codexReview;
      },
      saveAuto: async (on) => {
        const cfg = await deps.setCodexReview(card.cwd, on);
        return !("error" in cfg);
      },
      onRerun: () => void run(cardId, "manual"),
      onSend: () => void send(cardId),
      onClose: () => {
        if (modals.get(cardId) === handle) modals.delete(cardId);
      },
    });
    modals.set(cardId, handle);
  }

  return {
    afterTurnDone: (cardId) => void run(cardId, "auto"),
    runManual: (cardId) => void run(cardId, "manual"),
    open,
  };
}
