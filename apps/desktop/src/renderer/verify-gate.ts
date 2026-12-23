import type { BoardCard, ClaudeCard, ClaudeVerifyInfo } from "./board-types.js";
import { t } from "./i18n.js";
import { openVerifyModal, type VerifyModalHandle } from "./verify-modal.js";
import {
  buildErrorFixPrompt,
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
  /** Auto send-back is capped at 1 per consecutive failure streak. */
  const autoRetries = new Map<string, number>();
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
      title: card.title,
      commands: info.commands,
      summary: info.summary || info.message,
      errorSummary: info.errorSummary,
      logTail: info.logTail,
    });
    sending.add(cardId);
    try {
      await deps.focusClaudeTab(card.tabId);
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
        autoRetries.delete(cardId);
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
      // Auto verify turned off for this project: no badge flash, keep the last result.
      const cfg = await deps.getVerifyConfig(card.cwd);
      if (!("error" in cfg) && !cfg.autoRun) return null;
      if (running.has(cardId)) return null;
    }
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
        deps.setVerify(cardId, null);
        if (trigger === "manual") {
          const reason = result.reason ?? "no_commands";
          deps.showToast(t(`verify.skip.${reason}`), "info");
        }
      } else {
        deps.setVerify(cardId, toInfo(result));
      }
      if (result.status === "passed") autoRetries.delete(cardId);
      if (result.status === "failed") {
        const cfg = await deps.getVerifyConfig(card.cwd);
        if (!("error" in cfg) && cfg.autoRetry) {
          const used = autoRetries.get(cardId) ?? 0;
          if (used < 1) {
            autoRetries.set(cardId, used + 1);
            running.delete(cardId);
            await sendFix(cardId, true);
            return result;
          }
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
