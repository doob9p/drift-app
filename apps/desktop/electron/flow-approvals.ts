/**
 * Flow confirmations waiting for a yes or no, so a paired phone can answer what
 * the Mac would otherwise be alone in asking. Same shape as a Claude permission
 * prompt: the phone shows and answers them the same way.
 */
import { randomUUID } from "node:crypto";
import {
  revealHidden,
  type ClaudePrompt,
  type ClaudePromptAnswer,
} from "../src/shared/claude-prompts-core";

export type FlowAsk = {
  /** The Claude card that asked for the run. */
  cardId: string;
  title: string;
  detail: string;
  /** Aborts when the tool call that asked is gone. */
  signal?: AbortSignal;
  /** Stopping the card's turn takes the question back. */
  turnBound?: boolean;
};

export type FlowQuestion = {
  /** null: taken back without an answer. */
  answer: Promise<boolean | null>;
  close: () => void;
};

export function createFlowApprovals(deps: { onChange: () => void }) {
  const pending = new Map<string, FlowAsk & { settle: (value: boolean | null) => void }>();

  function finish(id: string, value: boolean | null): boolean {
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id);
    p.settle(value);
    deps.onChange();
    return true;
  }

  function withdraw(match: (p: FlowAsk) => boolean): void {
    for (const [id, p] of [...pending]) if (match(p)) finish(id, null);
  }

  function ask(req: FlowAsk): FlowQuestion {
    if (req.signal?.aborted) return { answer: Promise.resolve(null), close: () => {} };
    const id = randomUUID();
    const answer = new Promise<boolean | null>((settle) => {
      pending.set(id, { ...req, settle });
    });
    const close = () => void finish(id, null);
    req.signal?.addEventListener("abort", close, { once: true });
    deps.onChange();
    return { answer, close };
  }

  return {
    ask,
    list(): ClaudePrompt[] {
      return [...pending].map(([id, p]) => ({
        id,
        cardId: p.cardId,
        kind: "permission" as const,
        tool: revealHidden(p.title),
        detail: revealHidden(p.detail),
      }));
    },
    answer(id: string, answer: ClaudePromptAnswer): boolean {
      if (answer?.kind !== "permission" || typeof answer.allow !== "boolean") return false;
      return finish(id, answer.allow);
    },
    /** The turn on a card was stopped. */
    stopTurn(cardId: string): void {
      withdraw((p) => p.cardId === cardId && !!p.turnBound);
    },
  };
}

export type FlowApprovals = ReturnType<typeof createFlowApprovals>;

/**
 * Asks on the Mac and the phone at once; the first answer wins and closes the
 * other. A question taken back counts as no.
 */
export async function askBoth(
  approvals: FlowApprovals,
  req: FlowAsk,
  onMac: (signal: AbortSignal) => Promise<boolean>
): Promise<boolean> {
  const mac = new AbortController();
  const phone = approvals.ask(req);
  try {
    return await Promise.race([onMac(mac.signal), phone.answer.then((v) => v === true)]);
  } finally {
    mac.abort();
    phone.close();
  }
}
