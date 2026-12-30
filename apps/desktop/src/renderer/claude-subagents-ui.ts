/**
 * Claude Code's own subagents on a Claude card: a header chip ("에이전트 1/3")
 * that opens a tray above the composer with one row per subagent.
 * State comes from hooks (claude-subagents-core); nothing is saved.
 */
import { t } from "./i18n.js";
import {
  emptySubagentState,
  formatElapsed,
  hasRunningSubagent,
  reduceSubagentHook,
  summarizeSubagents,
  visibleSubagents,
  type ClaudeSubagentRun,
  type ClaudeSubagentState,
} from "../shared/claude-subagents-core.js";

/** Once every subagent has finished, the chip stays this long, then hides. */
const SETTLED_HIDE_MS = 2 * 60_000;

const CHECK_SVG =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
const CROSS_SVG =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

export type ClaudeSubagentsUi = {
  /** Feed a Claude (not Codex / Gemini) hook. */
  onHook: (cardId: string, event: string, raw: unknown) => void;
  /** Drop a closed card's state. */
  forget: (cardId: string) => void;
};

export function createClaudeSubagentsUi(
  root: HTMLElement,
  onBusy: (cardId: string, busy: boolean) => void
): ClaudeSubagentsUi {
  const states = new Map<string, ClaudeSubagentState>();
  const open = new Set<string>();
  let timer: number | undefined;

  const cardEl = (cardId: string) =>
    root.querySelector<HTMLElement>(`.board-card[data-card-id="${CSS.escape(cardId)}"]`);

  function statusMark(status: ClaudeSubagentRun["status"]): string {
    if (status === "done") return `<span class="claude-agents-mark" data-status="done">${CHECK_SVG}</span>`;
    if (status === "error") return `<span class="claude-agents-mark" data-status="error">${CROSS_SVG}</span>`;
    return `<span class="claude-agents-dot" data-status="${status}" aria-hidden="true"></span>`;
  }

  function rowDetail(r: ClaudeSubagentRun): string {
    if (r.status === "done") return t("claude.agents.done");
    if (r.status === "error") return t("claude.agents.error");
    if (r.status === "waiting") return t("claude.agents.waiting");
    return r.lastTool ?? t("claude.agents.starting");
  }

  function render(cardId: string, now: number): boolean {
    const el = cardEl(cardId);
    const chip = el?.querySelector<HTMLButtonElement>("[data-claude-agents]");
    const tray = el?.querySelector<HTMLElement>("[data-claude-agents-tray]");
    if (!chip || !tray) return false;
    const runs = visibleSubagents(states.get(cardId) ?? emptySubagentState());
    const sum = summarizeSubagents(runs);
    const hidden = !sum || (sum.settledAt !== undefined && now - sum.settledAt >= SETTLED_HIDE_MS);
    if (hidden) {
      chip.classList.add("is-hidden");
      tray.classList.add("is-hidden");
      chip.setAttribute("aria-expanded", "false");
      return false;
    }
    const isOpen = open.has(cardId);
    chip.classList.remove("is-hidden");
    chip.dataset.status = sum.status;
    chip.setAttribute("aria-expanded", String(isOpen));
    const label = t("claude.agents.chip");
    const count = `${sum.finished}/${sum.total}`;
    chip.innerHTML = `${statusMark(sum.status)}<span>${label}</span><span class="claude-agents-count">${count}</span>`;
    chip.title = t("claude.agents.chipTitle", { done: String(sum.finished), total: String(sum.total) });

    tray.classList.toggle("is-hidden", !isOpen);
    if (isOpen) {
      const rows = runs.map((r) => {
        const row = document.createElement("div");
        row.className = "claude-agents-row";
        row.dataset.status = r.status;
        const name = document.createElement("span");
        name.className = "claude-agents-name";
        name.textContent = r.label;
        const detail = document.createElement("span");
        detail.className = "claude-agents-detail";
        detail.textContent = rowDetail(r);
        const time = document.createElement("span");
        time.className = "claude-agents-time";
        time.textContent = formatElapsed((r.endedAt ?? now) - r.startedAt);
        row.title = r.lastTool ? `${r.label}\n${r.lastTool}` : r.label;
        row.insertAdjacentHTML("afterbegin", statusMark(r.status));
        row.append(name, detail, time);
        return row;
      });
      tray.replaceChildren(...rows);
    }
    // Keep ticking while a time is moving or the chip still has to hide.
    return true;
  }

  function tick(): void {
    const now = Date.now();
    let live = false;
    for (const id of states.keys()) if (render(id, now)) live = true;
    if (!live && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }

  function ensureTimer(): void {
    if (timer === undefined) timer = window.setInterval(tick, 1000);
  }

  // The header drags the card; the chip and tray must not start a drag.
  root.addEventListener(
    "pointerdown",
    (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-claude-agents], [data-claude-agents-tray]")) e.stopPropagation();
    },
    true
  );
  root.addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-claude-agents]");
    if (!chip) return;
    const cardId = chip.closest<HTMLElement>(".board-card")?.dataset.cardId;
    if (!cardId) return;
    e.preventDefault();
    e.stopPropagation();
    if (open.has(cardId)) open.delete(cardId);
    else open.add(cardId);
    if (render(cardId, Date.now())) ensureTimer();
  });

  return {
    onHook(cardId, event, raw) {
      const prev = states.get(cardId) ?? emptySubagentState();
      const next = reduceSubagentHook(prev, event, raw, Date.now());
      if (next === prev) return;
      states.set(cardId, next);
      onBusy(cardId, hasRunningSubagent(next));
      if (render(cardId, Date.now())) ensureTimer();
    },
    forget(cardId) {
      states.delete(cardId);
      open.delete(cardId);
    },
  };
}
