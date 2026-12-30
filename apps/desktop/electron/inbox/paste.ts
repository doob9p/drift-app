/**
 * Text that other sessions, teammates or files put into an agent card's
 * terminal (send_to_session, inbox, handoff).
 */

/** Keeps newlines and tabs; drops ESC and every other control character so text can't end a bracketed paste. */
export function sanitizePaste(text: string): string {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "");
}

export function bracketedPaste(text: string, newline: "\n" | "\r" = "\r"): string {
  return `\x1b[200~${sanitizePaste(text).replace(/\n/g, newline)}\x1b[201~`;
}

/** Approval / question prompts still open per card (claude-host keeps this). */
const openPrompts = new Map<string, Set<string>>();

export function notePromptOpen(cardId: string, id: string): void {
  let ids = openPrompts.get(cardId);
  if (!ids) openPrompts.set(cardId, (ids = new Set()));
  ids.add(id);
}

export function notePromptClose(cardId: string, id: string): void {
  const ids = openPrompts.get(cardId);
  ids?.delete(id);
  if (!ids?.size) openPrompts.delete(cardId);
}

/** True while an Enter (or pasted keys) could answer a permission prompt. */
export function isAwaitingApproval(s: { cardId: string; status: string }): boolean {
  return s.status === "waiting" || openPrompts.has(s.cardId);
}

export const AWAITING_APPROVAL_ERROR =
  "그 세션이 승인·답변을 기다리는 중이라 넣지 않았습니다. 먼저 답한 뒤 다시 보내 주세요";
