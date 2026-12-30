import type { ClaudePrompt, ClaudePromptAnswer } from "../shared/claude-prompts-core";
import { call } from "./api";
import { el } from "./dom";
import { t } from "./strings";

function button(label: string, className: string, onclick: () => void): HTMLButtonElement {
  return el("button", { type: "button", className, textContent: label, onclick });
}

function card(prompt: ClaudePrompt, onError: (message: string) => void): HTMLElement {
  const node = el("div", { className: "prompt" });
  const answer = async (a: ClaudePromptAnswer) => {
    node.classList.add("sending");
    const res = await call("/api/answer", { id: prompt.id, answer: a });
    node.classList.remove("sending");
    if (res.status !== 200) onError(res.status === 409 ? t("gone") : t("sendFailed"));
  };

  if (prompt.kind === "permission") {
    node.append(
      el("strong", { textContent: t("permission").replace("{tool}", prompt.tool) }),
      el("pre", { textContent: prompt.detail })
    );
    const row = el(
      "div",
      { className: "actions" },
      button(t("allow"), "primary", () => void answer({ kind: "permission", allow: true })),
      button(t("deny"), "", () => void answer({ kind: "permission", allow: false }))
    );
    node.append(row);
    const always = prompt.always;
    if (always) {
      // What gets allowed is spelled out: a phone screen makes it easy to tap blindly.
      node.append(
        el("pre", {
          className: "grants",
          textContent: [...(always.acceptEdits ? [t("alwaysEdits")] : []), ...always.grants].join("\n"),
        }),
        button(
          `${t("always")} (${t(always.saved ? "alwaysSaved" : "alwaysSession")})`,
          "wide",
          () => void answer({ kind: "permission", allow: true, always: true })
        )
      );
    }
    return node;
  }

  if (prompt.kind === "plan") {
    const feedback = el("textarea", { rows: 2, placeholder: t("planChange") });
    node.append(
      el("strong", { textContent: t("plan") }),
      el(
        "div",
        { className: "actions" },
        button(t("planAuto"), "primary", () => void answer({ kind: "plan", mode: "auto" })),
        button(t("planManual"), "", () => void answer({ kind: "plan", mode: "default" }))
      ),
      feedback,
      button(t("planSendChange"), "wide", () => {
        if (feedback.value.trim()) void answer({ kind: "plan", feedback: feedback.value });
      })
    );
    return node;
  }

  const fields = prompt.questions.map((q, i) => {
    const boxes = q.options.map((o) => {
      const input = el("input", {
        type: q.multiSelect ? "checkbox" : "radio",
        name: `${prompt.id}-${i}`,
        value: o.label,
      });
      return el(
        "label",
        {},
        input,
        el("span", {}, el("b", { textContent: o.label }), o.description && el("small", { textContent: o.description }))
      );
    });
    const typed = el("input", { type: "text", placeholder: t("other") });
    const field = el("fieldset", {}, el("legend", { textContent: q.question }), ...boxes, typed);
    // One answer: typing your own replaces the picked option.
    if (!q.multiSelect) {
      typed.oninput = () => field.querySelectorAll<HTMLInputElement>("input:checked").forEach((b) => (b.checked = false));
      field.addEventListener("change", (e) => {
        if (e.target !== typed) typed.value = "";
      });
    }
    node.append(field);
    return { field, typed };
  });
  node.append(
    button(t("submit"), "primary wide", () => {
      void answer({
        kind: "question",
        choices: fields.map((f) => [...f.field.querySelectorAll<HTMLInputElement>("input:checked")].map((b) => b.value)),
        typed: fields.map((f) => f.typed.value),
      });
    })
  );
  return node;
}

/** Keeps the cards already shown, so half-typed answers survive a state update. */
export function promptList(onError: (message: string) => void) {
  const node = el("div", { className: "prompts" });
  const shown = new Map<string, HTMLElement>();
  return {
    node,
    update(prompts: ClaudePrompt[]): void {
      for (const [id, child] of shown) {
        if (prompts.some((p) => p.id === id)) continue;
        child.remove();
        shown.delete(id);
      }
      for (const p of prompts) {
        if (shown.has(p.id)) continue;
        const child = card(p, onError);
        shown.set(p.id, child);
        node.append(child);
      }
    },
  };
}
