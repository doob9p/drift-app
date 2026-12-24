import type { BoardCard, ClaudeCard, ClaudeVerifyInfo } from "./board-types.js";
import { t } from "./i18n.js";
import { openVerifyModal, type VerifyModalHandle } from "./verify-modal.js";
import {
  MAX_AUTO_FIXES,
  buildErrorFixPrompt,
  isFixableFailure,
  type VerifyConfigView,
  type VerifyRunResult,
  type VerifyTrigger,
} from "../shared/verify-core.js";

export type VerifyGateDeps = {
  findCard: (id: string) => BoardCard | undefined;
  setVerify: (cardId: string, info: ClaudeVerifyInfo | null) => void;
  getVerifyConfig: (
    cwd: string
  ) => Promise<VerifyConfigView | { error: string }>;
  setVerifyConfig: (input: {
    cwd: string;
    commands: string[] | null;
    autoRun: boolean;
    autoRetry: boolean;
  }) => Promise<VerifyConfigView | { error: string }>;
  runVerify: (input: {
    cardId: string;
    cwd: string;
    trigger: VerifyTrigger;
  }) => Promise<VerifyRunResult>;
  deliverToCard: (
    cardId: string,
    text: string
  ) => Promise<{ ok: true } | { error: string }>;
  focusClaudeTab: (tabId: string) => Promise<void> | void;
  showToast: (
    msg: string,
    kind?: "info" | "ok" | "error",
    opts?: { detail?: string; ms?: number }
  ) => void;
};

export type VerifyGate = {
  /** A turn began: the user's own request gets a fresh set of automatic fixes. */
  turnStarted: (cardId: string) => void;
  /** Something was typed or pasted into the card's terminal. */
  noteInput: (cardId: string, data: string) => void;
  /** Claude finished a turn after working: verify when code files changed. */
  afterClaudeDone: (cardId: string) => void;
  /** Manual run from the card menu / log modal (ignores the code-change gate). */
  runManual: (cardId: string) => Promise<VerifyRunResult | null>;
  /** Header badge click → log viewer modal. */
  openLog: (cardId: string) => void;
  /** "[에러만 넘겨서 고치기]" — manual trigger, no loop. */
  sendFix: (cardId: string) => Promise<{ ok: true } | { error: string }>;
  getResult: (cardId: string) => VerifyRunResult | null;
};

function toInfo(r: VerifyRunResult): ClaudeVerifyInfo {
  return {
    status: r.status,
    at: r.at,
    trigger: r.trigger,
    summary: r.summary,
    errorSummary: r.errorSummary,
    logTail: r.logTail,
    commands: r.commands.map((c) => c.command),
    changedFiles: r.changedFiles,
    reason: r.reason,
    message: r.message,
  };
}

export function createVerifyGate(deps: VerifyGateDeps): VerifyGate {
  const running = new Set<string>();
  const sending = new Set<string>();
  const results = new Map<string, VerifyRunResult>();
  /** Automatic fixes used for the current request, and the error last sent. */
  const autoFixes = new Map<string, { used: number; lastError: string }>();
  /** The next turn is ours, not the user's. */
  const autoSent = new Set<string>();
  /** Unsent text may be in the input; sending would submit it along. */
  const drafts = new Set<string>();
  const modals = new Map<string, VerifyModalHandle>();

  const refreshModal = (cardId: string) => modals.get(cardId)?.refresh();

  async function sendFix(
    cardId: string,
    auto: boolean
  ): Promise<{ ok: true } | { error: string }> {
    if (sending.has(cardId)) return { error: "busy" };
    const card = deps.findCard(cardId);
    if (!card || card.kind !== "claude") return { error: "missing" };
    if (running.has(cardId)) return { error: "running" };
    const result = results.get(cardId);
    const info: ClaudeVerifyInfo | undefined = result
      ? toInfo(result)
      : card.verify ?? undefined;
    if (!info || (info.status !== "failed" && info.status !== "error")) {
      return { error: "no_errors" };
    }
    const prompt = buildErrorFixPrompt({
      auto,
      title: card.title,
      commands: info.commands,
      summary: info.summary || info.message,
      errorSummary: info.errorSummary,
      logTail: info.logTail,
    });
    sending.add(cardId);
    try {
      if (!auto) await deps.focusClaudeTab(card.tabId);
      const delivered = await deps.deliverToCard(cardId, prompt);
      if ("error" in delivered) {
        if (!auto) {
          deps.showToast(t("verify.fixFailed"), "error", {
            detail: delivered.error,
          });
        }
        return delivered;
      }
      if (!auto) {
        autoFixes.delete(cardId);
        deps.showToast(t("verify.fixSent"), "ok");
      }
      return { ok: true };
    } finally {
      sending.delete(cardId);
      refreshModal(cardId);
    }
  }

  async function run(
    cardId: string,
    trigger: VerifyTrigger
  ): Promise<VerifyRunResult | null> {
    const card = deps.findCard(cardId);
    if (!card || card.kind !== "claude") return null;
    if (running.has(cardId)) return null;
    if (trigger === "auto") {
      // It can't have broken anything, nor fix it.
      if (card.subagentReadOnly) return null;
      // Auto verify turned off for this project: no badge flash, keep the last result.
      const cfg = await deps.getVerifyConfig(card.cwd);
      if (!("error" in cfg) && !cfg.autoRun) return null;
      if (running.has(cardId)) return null;
    }
    const before = card.verify;
    running.add(cardId);
    deps.setVerify(cardId, { status: "verifying", at: Date.now(), trigger });
    refreshModal(cardId);
    try {
      const result = await deps.runVerify({
        cardId,
        cwd: card.cwd,
        trigger,
      });
      results.set(cardId, result);
      if (result.status === "skipped") {
        // Nothing changed since a failed check, so it still fails.
        const stillFailed = result.reason === "no_code_changes" && before?.status === "failed";
        deps.setVerify(cardId, stillFailed ? before : null);
        if (trigger === "manual") {
          const reason = result.reason ?? "no_commands";
          deps.showToast(t(`verify.skip.${reason}`), "info");
        }
      } else {
        deps.setVerify(cardId, toInfo(result));
      }
      if (trigger === "auto" && isFixableFailure(result)) {
        const cfg = await deps.getVerifyConfig(card.cwd);
        const { used, lastError } = autoFixes.get(cardId) ?? { used: 0, lastError: "" };
        const error = result.errorSummary || result.summary;
        // The check can take minutes: the user may have moved on meanwhile.
        const live = deps.findCard(cardId);
        const idle = live?.kind === "claude" && live.agentStatus === "done";
        if (
          !("error" in cfg) &&
          cfg.autoRetry &&
          idle &&
          !drafts.has(cardId) &&
          used < MAX_AUTO_FIXES &&
          // The same error again: the last fix didn't help.
          error !== lastError
        ) {
          running.delete(cardId);
          autoSent.add(cardId);
          const sent = await sendFix(cardId, true);
          if ("error" in sent) autoSent.delete(cardId);
          else autoFixes.set(cardId, { used: used + 1, lastError: error });
        }
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      deps.setVerify(cardId, {
        status: "error",
        at: Date.now(),
        trigger,
        message,
        summary: message,
      });
      return null;
    } finally {
      running.delete(cardId);
      refreshModal(cardId);
    }
  }

  function openLog(cardId: string): void {
    const card = deps.findCard(cardId);
    if (!card || card.kind !== "claude") return;
    modals.get(cardId)?.close();
    const handle = openVerifyModal({
      cardId,
      title: card.title,
      cwd: card.cwd,
      getResult: () => results.get(cardId) ?? null,
      getSaved: () => {
        const live = deps.findCard(cardId);
        return live?.kind === "claude" ? live.verify ?? null : null;
      },
      isRunning: () => running.has(cardId),
      loadConfig: () => deps.getVerifyConfig(card.cwd),
      saveConfig: (input) =>
        deps.setVerifyConfig({ cwd: card.cwd, ...input }),
      onRerun: () => {
        void run(cardId, "manual");
      },
      onFix: () => {
        void sendFix(cardId, false);
      },
      onClose: () => {
        if (modals.get(cardId) === handle) modals.delete(cardId);
      },
    });
    modals.set(cardId, handle);
  }

  return {
    turnStarted(cardId: string) {
      drafts.delete(cardId);
      if (!autoSent.delete(cardId)) autoFixes.delete(cardId);
    },
    noteInput(cardId: string, data: string) {
      const card = deps.findCard(cardId);
      // Keys pressed in an approval dialog are not a draft.
      if (card?.kind !== "claude" || card.agentStatus === "waiting") return;
      if (data === "\r" || data === "\x03") drafts.delete(cardId);
      // Arrows and terminal reports; a bracketed paste does count.
      else if (!data.startsWith("\x1b") || data.startsWith("\x1b[200~")) drafts.add(cardId);
    },
    afterClaudeDone(cardId: string) {
      void run(cardId, "auto");
    },
    runManual(cardId: string) {
      return run(cardId, "manual");
    },
    openLog,
    sendFix: (cardId: string) => sendFix(cardId, false),
    getResult: (cardId: string) => results.get(cardId) ?? null,
  };
}
