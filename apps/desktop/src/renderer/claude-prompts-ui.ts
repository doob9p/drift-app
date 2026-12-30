/** Claude's questions and approval requests as buttons above the card's composer. */
import { t } from "./i18n.js";
import type { ClaudePrompt, ClaudePromptAnswer } from "../shared/claude-prompts-core.js";

/** A prompt that just replaced another one must not take a double-click. */
const CLICK_GUARD_MS = 400;

export type ClaudePromptsUi = {
  open: (prompt: ClaudePrompt) => void;
  close: (cardId: string, id: string) => void;
  has: (cardId: string) => boolean;
};

export function createClaudePromptsUi(
  root: HTMLElement,
  answer: (id: string, answer: ClaudePromptAnswer) => void
): ClaudePromptsUi {
  /** Oldest first; a card shows one at a time. */
  const queues = new Map<string, ClaudePrompt[]>();

  function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = label;
    const shownAt = Date.now();
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (Date.now() - shownAt >= CLICK_GUARD_MS) onClick();
    });
    return b;
  }

  function send(box: HTMLElement, id: string, value: ClaudePromptAnswer): void {
    box
      .querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")
      .forEach((el) => (el.disabled = true));
    answer(id, value);
  }

  function renderQuestions(
    box: HTMLElement,
    prompt: Extract<ClaudePrompt, { kind: "question" }>
  ): void {
    const { questions, id } = prompt;
    const choices: string[][] = questions.map(() => []);
    const typed: string[] = questions.map(() => "");
    const value = (): ClaudePromptAnswer => ({ kind: "question", choices, typed });
    const answered = () => choices.every((c, i) => c.length || typed[i]!.trim());
    // One plain question: a click is the answer.
    const instant = questions.length === 1 && !questions[0]!.multiSelect;
    const submit = button("claude-prompt-btn is-primary", t("claude.prompt.submit"), () =>
      send(box, id, value())
    );
    submit.disabled = true;

    questions.forEach((q, i) => {
      const title = document.createElement("div");
      title.className = "claude-prompt-title";
      title.textContent = q.question;
      const list = document.createElement("div");
      list.className = "claude-prompt-options";
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", q.question);
      const own = document.createElement("input");
      own.className = "claude-prompt-input";
      own.placeholder = t("claude.prompt.other");
      own.setAttribute("aria-label", t("claude.prompt.other"));
      const showPressed = () => {
        buttons.forEach((x, n) =>
          x.setAttribute("aria-pressed", String(choices[i]!.includes(q.options[n]!.label)))
        );
        submit.disabled = !answered();
      };
      const buttons: HTMLButtonElement[] = q.options.map((o) => {
        const b = button("claude-prompt-option", o.label, () => {
          const on = choices[i]!.includes(o.label);
          if (q.multiSelect) {
            choices[i] = q.options
              .map((x) => x.label)
              .filter((l) => (l === o.label ? !on : choices[i]!.includes(l)));
          } else {
            choices[i] = [o.label];
            typed[i] = own.value = "";
          }
          // A click picks the option, not the half-typed text.
          if (instant) return send(box, id, { kind: "question", choices });
          showPressed();
        });
        if (!instant) b.setAttribute("aria-pressed", "false");
        if (o.description) {
          const d = document.createElement("span");
          d.className = "claude-prompt-desc";
          d.textContent = o.description;
          b.append(d);
        }
        return b;
      });
      own.addEventListener("input", () => {
        typed[i] = own.value;
        // One answer only: typing replaces the picked option.
        if (!q.multiSelect && own.value.trim()) choices[i] = [];
        if (!instant) showPressed();
      });
      own.addEventListener("keydown", (e) => {
        e.stopPropagation();
        // Enter also ends a Korean/Japanese composition.
        if (e.key !== "Enter" || e.isComposing || !answered()) return;
        e.preventDefault();
        send(box, id, value());
      });
      list.append(...buttons, own);
      box.append(title, list);
    });
    if (!instant) {
      const actions = document.createElement("div");
      actions.className = "claude-prompt-actions";
      actions.append(submit);
      box.append(actions);
    }
  }

  function renderPermission(
    box: HTMLElement,
    prompt: Extract<ClaudePrompt, { kind: "permission" }>
  ): void {
    const title = document.createElement("div");
    title.className = "claude-prompt-title";
    title.textContent = t("claude.prompt.permission", { tool: prompt.tool });
    const detail = document.createElement("pre");
    detail.className = "claude-prompt-detail";
    detail.textContent = prompt.detail;
    const actions = document.createElement("div");
    actions.className = "claude-prompt-actions";
    actions.append(
      button("claude-prompt-btn", t("claude.prompt.deny"), () =>
        send(box, prompt.id, { kind: "permission", allow: false })
      ),
      button("claude-prompt-btn is-primary", t("claude.prompt.allow"), () =>
        send(box, prompt.id, { kind: "permission", allow: true })
      )
    );
    box.append(title, detail);
    const { always } = prompt;
    if (always) {
      const option = button("claude-prompt-option", t("claude.prompt.always"), () =>
        send(box, prompt.id, { kind: "permission", allow: true, always: true })
      );
      const what = document.createElement("span");
      what.className = "claude-prompt-desc";
      what.textContent = [
        ...(always.acceptEdits ? [t("claude.prompt.alwaysEdits")] : []),
        ...always.grants,
        t(always.saved ? "claude.prompt.alwaysSaved" : "claude.prompt.alwaysSession"),
      ].join(" · ");
      option.append(what);
      box.append(option);
    }
    box.append(actions);
  }

  function renderPlan(box: HTMLElement, id: string): void {
    const title = document.createElement("div");
    title.className = "claude-prompt-title";
    title.textContent = t("claude.prompt.plan");
    const approve = document.createElement("div");
    approve.className = "claude-prompt-actions";
    approve.append(
      button("claude-prompt-btn", t("claude.prompt.planManual"), () =>
        send(box, id, { kind: "plan", mode: "default" })
      ),
      button("claude-prompt-btn is-primary", t("claude.prompt.planAuto"), () =>
        send(box, id, { kind: "plan", mode: "auto" })
      )
    );
    const own = document.createElement("input");
    own.className = "claude-prompt-input";
    own.placeholder = t("claude.prompt.planChange");
    own.setAttribute("aria-label", t("claude.prompt.planChange"));
    own.addEventListener("keydown", (e) => {
      e.stopPropagation();
      // Enter also ends a Korean/Japanese composition.
      if (e.key !== "Enter" || e.isComposing || !own.value.trim()) return;
      e.preventDefault();
      send(box, id, { kind: "plan", feedback: own.value });
    });
    box.append(title, approve, own);
  }

  function render(cardId: string): void {
    const box = root.querySelector<HTMLElement>(
      `.board-card[data-card-id="${CSS.escape(cardId)}"] [data-claude-prompt]`
    );
    if (!box) return;
    const prompt = queues.get(cardId)?.[0];
    box.classList.toggle("is-hidden", !prompt);
    if (box.dataset.promptId === (prompt?.id ?? "")) return;
    box.dataset.promptId = prompt?.id ?? "";
    box.replaceChildren();
    if (prompt?.kind === "question") renderQuestions(box, prompt);
    else if (prompt?.kind === "plan") renderPlan(box, prompt.id);
    else if (prompt) renderPermission(box, prompt);
  }

  return {
    open(prompt) {
      queues.set(prompt.cardId, [...(queues.get(prompt.cardId) ?? []), prompt]);
      render(prompt.cardId);
    },
    close(cardId, id) {
      const rest = (queues.get(cardId) ?? []).filter((p) => p.id !== id);
      if (rest.length) queues.set(cardId, rest);
      else queues.delete(cardId);
      render(cardId);
    },
    has: (cardId) => queues.has(cardId),
  };
}
