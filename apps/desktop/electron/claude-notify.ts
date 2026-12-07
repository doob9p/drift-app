import { Notification, type BrowserWindow } from "electron";

type Status = "idle" | "running" | "waiting" | "done" | "error";
type Locale = "ko" | "en";

const BODY: Record<Locale, Record<"waiting" | "done" | "error", string>> = {
  ko: { waiting: "입력을 기다리고 있어요", done: "작업을 마쳤어요", error: "오류로 멈췄어요" },
  en: { waiting: "Waiting for your input", done: "Finished", error: "Stopped with an error" },
};

/** Claude's own Notification hook text ("Claude needs your permission to use Bash"). */
function hookMessage(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const m = (raw as Record<string, unknown>).message;
  return typeof m === "string" && m.trim() ? m.trim() : undefined;
}

/**
 * OS notification when a Claude card starts needing the user (finished, failed,
 * asking) while the Drift window is in the background. Clicking it brings the
 * window forward and focuses that card.
 */
export function notifyClaudeStatus(input: {
  win: BrowserWindow | null;
  locale: Locale;
  cardId: string;
  title: string;
  prev: Status | undefined;
  status: Status;
  raw?: unknown;
}): void {
  const { win, status } = input;
  if (status !== "waiting" && status !== "done" && status !== "error") return;
  if (input.prev === status) return;
  if (!win || win.isDestroyed() || win.isFocused()) return;
  if (!Notification.isSupported()) return;
  const body =
    (status === "waiting" ? hookMessage(input.raw) : undefined) ??
    BODY[input.locale][status];
  const n = new Notification({ title: input.title || "Claude", body, silent: status === "done" });
  n.on("click", () => {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send("claude:focus-card", input.cardId);
  });
  n.show();
}
