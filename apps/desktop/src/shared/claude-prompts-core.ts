/**
 * Claude Code's questions (AskUserQuestion) and approval requests as data, so a
 * card can show them as buttons. They arrive on the PermissionRequest hook: the
 * CLI shows its own dialog at the same time and takes whichever answer is first.
 */

export type ClaudeQuestion = {
  question: string;
  multiSelect: boolean;
  options: { label: string; description?: string }[];
};

export type ClaudePromptBody =
  | { kind: "question"; questions: ClaudeQuestion[] }
  | { kind: "permission"; tool: string; detail: string; always?: ClaudeAlways }
  /** The plan itself is in the conversation; only the decision is asked here. */
  | { kind: "plan" };

/** What "don't ask again" would allow, as Claude Code suggested it. */
export type ClaudeAlways = {
  grants: string[];
  acceptEdits: boolean;
  /** Written to the project's settings, not only this session. */
  saved: boolean;
};

export type ClaudePrompt = ClaudePromptBody & { id: string; cardId: string };

export type ClaudePromptAnswer =
  /** Chosen labels per question, in question order; `typed` is the user's own answer. */
  | { kind: "question"; choices: string[][]; typed?: string[] }
  | { kind: "permission"; allow: boolean; always?: boolean }
  /** Approve and continue in `mode`, or send `feedback` and keep planning. */
  | { kind: "plan"; mode?: "auto" | "default"; feedback?: string };

/** Longer requests are left to the terminal rather than cut short. */
const MAX_DETAIL = 4000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Control and text-direction characters can make a command look like another one. */
export function revealHidden(s: string): string {
  return s.replace(
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}

function parseQuestions(input: Obj): ClaudeQuestion[] | null {
  if (!Array.isArray(input.questions) || !input.questions.length) return null;
  const out: ClaudeQuestion[] = [];
  for (const q of input.questions) {
    if (!isObj(q) || typeof q.question !== "string" || !Array.isArray(q.options)) return null;
    const options: ClaudeQuestion["options"] = [];
    for (const o of q.options) {
      if (!isObj(o) || typeof o.label !== "string" || !o.label) return null;
      options.push({
        label: o.label,
        ...(typeof o.description === "string" && o.description
          ? { description: o.description }
          : {}),
      });
    }
    if (!options.length) return null;
    out.push({ question: q.question, multiSelect: q.multiSelect === true, options });
  }
  return out;
}

/** null when any part of the suggestion cannot be shown for what it is. */
function parseAlways(raw: unknown): ClaudeAlways | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const grants: string[] = [];
  let acceptEdits = false;
  let saved = false;
  for (const s of raw) {
    if (!isObj(s) || (s.destination !== "session" && s.destination !== "localSettings")) return null;
    saved ||= s.destination === "localSettings";
    if (s.type === "setMode" && s.mode === "acceptEdits") {
      acceptEdits = true;
    } else if (s.type === "addRules" && s.behavior === "allow" && Array.isArray(s.rules)) {
      for (const r of s.rules) {
        if (!isObj(r) || typeof r.toolName !== "string") return null;
        grants.push(
          typeof r.ruleContent === "string" ? `${r.toolName}(${r.ruleContent})` : r.toolName
        );
      }
    } else if (s.type === "addDirectories" && Array.isArray(s.directories)) {
      if (!s.directories.every((d) => typeof d === "string")) return null;
      grants.push(...(s.directories as string[]));
    } else {
      return null;
    }
  }
  if (!grants.length && !acceptEdits) return null;
  if (grants.join("").length > MAX_DETAIL) return null;
  return { grants: grants.map(revealHidden), acceptEdits, saved };
}

/** What to show for a PermissionRequest hook; null = leave it to the terminal. */
export function parseClaudePrompt(raw: unknown): ClaudePromptBody | null {
  if (!isObj(raw) || typeof raw.tool_name !== "string" || !isObj(raw.tool_input)) return null;
  const tool = raw.tool_name;
  const input = raw.tool_input;
  if (tool === "AskUserQuestion") {
    const questions = parseQuestions(input);
    return questions && { kind: "question", questions };
  }
  if (tool === "ExitPlanMode") return { kind: "plan" };
  const main = [input.command, input.file_path, input.notebook_path, input.url].find(
    (v): v is string => typeof v === "string" && v !== ""
  );
  const detail = revealHidden(main ?? JSON.stringify(input, null, 1));
  if (detail.length > MAX_DETAIL) return null;
  const always = parseAlways(raw.permission_suggestions);
  return { kind: "permission", tool, detail, ...(always ? { always } : {}) };
}

/** Hook response for an answer; null when it does not fit the prompt. */
export function claudePromptResponse(
  body: ClaudePromptBody,
  toolInput: unknown,
  answer: ClaudePromptAnswer,
  suggestions?: unknown
): object | null {
  let decision: object;
  if (body.kind === "question" && answer?.kind === "question") {
    if (!Array.isArray(answer.choices) || answer.choices.length !== body.questions.length) {
      return null;
    }
    const answers: Record<string, string> = {};
    for (const [i, q] of body.questions.entries()) {
      const picked = answer.choices[i];
      if (!Array.isArray(picked)) return null;
      if (!picked.every((l) => q.options.some((o) => o.label === l))) return null;
      const typed: unknown = answer.typed?.[i];
      const own = typeof typed === "string" ? typed.trim() : "";
      const all = own ? [...picked, own] : picked;
      if (!all.length || (!q.multiSelect && all.length > 1)) return null;
      answers[q.question] = all.join(", ");
    }
    // updatedInput replaces the whole input, so the questions go back too.
    decision = { behavior: "allow", updatedInput: { ...(toolInput as Obj), answers } };
  } else if (body.kind === "permission" && answer?.kind === "permission") {
    decision =
      answer.allow !== true
        ? { behavior: "deny", message: "The user declined this request." }
        : answer.always === true && body.always
          ? { behavior: "allow", updatedPermissions: suggestions }
          : { behavior: "allow" };
  } else if (body.kind === "plan" && answer?.kind === "plan") {
    const feedback = typeof answer.feedback === "string" ? answer.feedback.trim() : "";
    if (feedback) {
      decision = { behavior: "deny", message: `The user wants changes to the plan: ${feedback}` };
    } else if (answer.mode === "auto" || answer.mode === "default") {
      // Where auto mode is disabled, Claude Code ignores it and asks for each edit.
      decision = {
        behavior: "allow",
        updatedInput: toolInput,
        updatedPermissions: [{ type: "setMode", mode: answer.mode, destination: "session" }],
      };
    } else {
      return null;
    }
  } else {
    return null;
  }
  return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision } };
}

/** Keys that answer or cancel the CLI's own dialog (not arrows or terminal reports). */
export function isPromptAnswerKey(data: string): boolean {
  return /^(?:[\r\x1b\x03 ]|[1-9])$/.test(data);
}
