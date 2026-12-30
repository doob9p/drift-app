import { randomUUID } from "node:crypto";
import {
  claudePromptResponse,
  parseClaudePrompt,
  type ClaudePrompt,
  type ClaudePromptAnswer,
  type ClaudePromptBody,
} from "../src/shared/claude-prompts-core";

/** No decision: Claude Code keeps showing its own dialog. */
const NO_DECISION = {};

type Pending = {
  cardId: string;
  agentId: string | undefined;
  key: string;
  body: ClaudePromptBody;
  toolInput: unknown;
  suggestions: unknown;
  reply: (response: object) => void;
};

function fields(raw: unknown): Pick<Pending, "agentId" | "key" | "toolInput" | "suggestions"> {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // The answer is added to AskUserQuestion's input, so match on the questions.
  const input = o.tool_input as { questions?: unknown } | undefined;
  // A plan can be edited before it is approved: a card has one at a time anyway.
  const same =
    o.tool_name === "ExitPlanMode" ? "" : o.tool_name === "AskUserQuestion" ? input?.questions : input;
  return {
    agentId: typeof o.agent_id === "string" ? o.agent_id : undefined,
    key: `${String(o.tool_name)}:${JSON.stringify(same)}`,
    toolInput: o.tool_input,
    suggestions: o.permission_suggestions,
  };
}

/** Prompts waiting for a click on their card. Each one holds a hook request open. */
export function createClaudePrompts(deps: {
  onOpen: (prompt: ClaudePrompt) => void;
  onClose: (cardId: string, id: string) => void;
}) {
  const pending = new Map<string, Pending>();

  function finish(id: string, response: object): void {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    p.reply(response);
    deps.onClose(p.cardId, id);
  }

  function release(match: (p: Pending) => boolean): void {
    for (const [id, p] of [...pending]) if (match(p)) finish(id, NO_DECISION);
  }

  return {
    /** Returns a cancel function for when Claude Code drops the request. */
    open(cardId: string, raw: unknown, reply: (response: object) => void): () => void {
      const body = parseClaudePrompt(raw);
      if (!body) {
        reply(NO_DECISION);
        return () => {};
      }
      const id = randomUUID();
      pending.set(id, { cardId, body, reply, ...fields(raw) });
      deps.onOpen({ ...body, id, cardId });
      return () => finish(id, NO_DECISION);
    },
    answer(id: string, answer: ClaudePromptAnswer): boolean {
      const p = pending.get(id);
      const response = p && claudePromptResponse(p.body, p.toolInput, answer, p.suggestions);
      if (!response) return false;
      finish(id, response);
      return true;
    },
    /** Everything waiting now, for a phone that connects later. */
    list(): ClaudePrompt[] {
      return [...pending].map(([id, p]) => ({ ...p.body, id, cardId: p.cardId }));
    },
    /** The user is answering in the terminal. */
    dismissCard(cardId: string): void {
      release((p) => p.cardId === cardId);
    },
    /** The tool ran (or failed), so its prompt was answered somewhere else. */
    toolSettled(cardId: string, raw: unknown): void {
      const { agentId, key } = fields(raw);
      release((p) => p.cardId === cardId && p.agentId === agentId && p.key === key);
    },
    /** A turn started or ended; other agents' prompts on the card stay. */
    turnChanged(cardId: string, raw: unknown): void {
      const { agentId } = fields(raw);
      release((p) => p.cardId === cardId && p.agentId === agentId);
    },
    clear(): void {
      release(() => true);
    },
  };
}
