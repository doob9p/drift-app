import { describe, expect, it, vi } from "vitest";
import {
  claudePromptResponse,
  isPromptAnswerKey,
  parseClaudePrompt,
} from "../src/shared/claude-prompts-core";
import { createClaudePrompts } from "../electron/claude-prompts";

const question = {
  question: "Colour?",
  header: "Colour",
  multiSelect: false,
  options: [{ label: "Red", description: "warm" }, { label: "Blue" }],
};
const ask = { tool_name: "AskUserQuestion", tool_input: { questions: [question] } };
const bash = { tool_name: "Bash", tool_input: { command: "npm test", description: "Run tests" } };

describe("parseClaudePrompt", () => {
  it("reads questions and their options", () => {
    expect(parseClaudePrompt(ask)).toEqual({
      kind: "question",
      questions: [
        {
          question: "Colour?",
          multiSelect: false,
          options: [{ label: "Red", description: "warm" }, { label: "Blue" }],
        },
      ],
    });
  });
  it("shows the whole command", () => {
    expect(parseClaudePrompt(bash)).toEqual({ kind: "permission", tool: "Bash", detail: "npm test" });
  });
  it("reveals characters that would disguise a command", () => {
    const body = parseClaudePrompt({ tool_name: "Bash", tool_input: { command: "ls \u202e#\r" } });
    expect(body).toMatchObject({ detail: "ls \\u202e#\\u000d" });
  });
  it.each([
    ["a command too long to show", { tool_name: "Bash", tool_input: { command: "x".repeat(5000) } }],
    ["a malformed question", { tool_name: "AskUserQuestion", tool_input: { questions: [{}] } }],
    ["no tool", {}],
    ["no body", null],
  ])("leaves %s to the terminal", (_name, raw) => {
    expect(parseClaudePrompt(raw)).toBeNull();
  });
});

describe("claudePromptResponse", () => {
  const body = parseClaudePrompt(ask)!;
  it("returns the original questions with the answer", () => {
    expect(
      claudePromptResponse(body, ask.tool_input, { kind: "question", choices: [["Blue"]] })
    ).toEqual({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: {
          behavior: "allow",
          updatedInput: { questions: [question], answers: { "Colour?": "Blue" } },
        },
      },
    });
  });
  it("joins multi-select answers", () => {
    const input = { questions: [{ ...question, multiSelect: true }] };
    const multi = parseClaudePrompt({ ...ask, tool_input: input })!;
    expect(
      claudePromptResponse(multi, input, { kind: "question", choices: [["Red", "Blue"]] })
    ).toMatchObject({
      hookSpecificOutput: { decision: { updatedInput: { answers: { "Colour?": "Red, Blue" } } } },
    });
  });
  it("takes the user's own words as the answer", () => {
    expect(
      claudePromptResponse(body, ask.tool_input, { kind: "question", choices: [[]], typed: [" 둘 다 "] })
    ).toMatchObject({
      hookSpecificOutput: { decision: { updatedInput: { answers: { "Colour?": "둘 다" } } } },
    });
    expect(
      claudePromptResponse(body, ask.tool_input, { kind: "question", choices: [["Red"]], typed: ["둘 다"] })
    ).toBeNull();
    expect(
      claudePromptResponse(body, ask.tool_input, { kind: "question", choices: [[]], typed: ["  "] })
    ).toBeNull();
  });
  it.each([[[]], [[[]]], [[["Green"]]], [[["Red", "Blue"]]]])("rejects choices %j", (choices) => {
    expect(claudePromptResponse(body, ask.tool_input, { kind: "question", choices })).toBeNull();
  });
  it("never turns a mismatched answer into approval", () => {
    expect(claudePromptResponse(body, ask.tool_input, { kind: "permission", allow: true })).toBeNull();
    expect(
      claudePromptResponse(parseClaudePrompt(bash)!, bash.tool_input, {
        kind: "permission",
        allow: "false" as never,
      })
    ).toMatchObject({ hookSpecificOutput: { decision: { behavior: "deny" } } });
  });
});

describe("createClaudePrompts", () => {
  function setup() {
    const ids: string[] = [];
    const onClose = vi.fn();
    const prompts = createClaudePrompts({ onOpen: (p) => ids.push(p.id), onClose });
    return { prompts, ids, onClose };
  }

  it("answers once", () => {
    const { prompts, ids, onClose } = setup();
    const reply = vi.fn();
    prompts.open("a", bash, reply);
    expect(prompts.answer(ids[0]!, { kind: "permission", allow: true })).toBe(true);
    expect(prompts.answer(ids[0]!, { kind: "permission", allow: false })).toBe(false);
    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0]![0]).toMatchObject({
      hookSpecificOutput: { decision: { behavior: "allow" } },
    });
    expect(onClose).toHaveBeenCalledWith("a", ids[0]);
  });

  it("closes only the prompt whose tool ran", () => {
    const { prompts, ids, onClose } = setup();
    const replies = [vi.fn(), vi.fn(), vi.fn()];
    prompts.open("a", ask, replies[0]!);
    prompts.open("a", bash, replies[1]!);
    prompts.open("a", { ...bash, agent_id: "sub" }, replies[2]!);
    prompts.toolSettled("a", { ...ask, tool_input: { ...ask.tool_input, answers: { x: "y" } } });
    expect(onClose.mock.calls).toEqual([["a", ids[0]]]);
    // No decision, so nothing is approved.
    expect(replies[0]).toHaveBeenCalledWith({});
    prompts.toolSettled("a", { tool_name: "Bash", tool_input: { command: "ls" } });
    expect(onClose).toHaveBeenCalledTimes(1);
    prompts.turnChanged("a", {});
    expect(replies[1]).toHaveBeenCalledWith({});
    expect(replies[2]).not.toHaveBeenCalled();
  });

  it("dismisses one card without deciding", () => {
    const { prompts } = setup();
    const a = vi.fn();
    const b = vi.fn();
    prompts.open("a", bash, a);
    prompts.open("b", bash, b);
    prompts.dismissCard("a");
    expect(a).toHaveBeenCalledWith({});
    expect(b).not.toHaveBeenCalled();
  });

  it("drops a prompt Claude Code gave up on", () => {
    const { prompts, ids } = setup();
    prompts.open("a", bash, vi.fn())();
    expect(prompts.answer(ids[0]!, { kind: "permission", allow: true })).toBe(false);
  });
});

describe("isPromptAnswerKey", () => {
  it.each(["\r", "\x1b", "1", " "])("%j answers", (k) => expect(isPromptAnswerKey(k)).toBe(true));
  it.each(["\x1b[A", "\x1b[I", "\x1b[12;4R", "a"])("%j does not", (k) =>
    expect(isPromptAnswerKey(k)).toBe(false));
});

const plan = { tool_name: "ExitPlanMode", tool_input: { plan: "1. fix", planFilePath: "/p.md" } };
const decision = (d: object) => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision: d },
});

describe("plan approval", () => {
  const body = parseClaudePrompt(plan)!;
  const respond = (answer: object) => claudePromptResponse(body, plan.tool_input, answer as never);

  it("is answered on the card", () => {
    expect(body).toEqual({ kind: "plan" });
  });
  it.each(["auto", "default"])("approves and continues in %s mode", (mode) => {
    expect(respond({ kind: "plan", mode })).toEqual(
      decision({
        behavior: "allow",
        updatedInput: plan.tool_input,
        updatedPermissions: [{ type: "setMode", mode, destination: "session" }],
      })
    );
  });
  it("sends the requested change back to Claude", () => {
    expect(respond({ kind: "plan", feedback: " b.txt instead " })).toEqual(
      decision({ behavior: "deny", message: "The user wants changes to the plan: b.txt instead" })
    );
  });
  it("refuses other modes and an empty change", () => {
    expect(respond({ kind: "plan", mode: "bypassPermissions" })).toBeNull();
    expect(respond({ kind: "plan", feedback: "  " })).toBeNull();
    expect(respond({ kind: "permission", allow: true })).toBeNull();
  });
  it("closes when answered in the terminal, even if the plan was edited there", () => {
    const onClose = vi.fn();
    const prompts = createClaudePrompts({ onOpen: () => {}, onClose });
    prompts.open("card", plan, () => {});
    prompts.toolSettled("card", { ...plan, tool_input: { plan: "edited" } });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("don't ask again", () => {
  const rule = (ruleContent: string, destination = "localSettings") => ({
    type: "addRules",
    rules: [{ toolName: "Bash", ruleContent }],
    behavior: "allow",
    destination,
  });
  const withSuggestions = (permission_suggestions: unknown) => ({ ...bash, permission_suggestions });

  it("names what would be allowed from now on", () => {
    expect(parseClaudePrompt(withSuggestions([rule("npm test *")]))).toMatchObject({
      always: { grants: ["Bash(npm test *)"], acceptEdits: false, saved: true },
    });
    expect(
      parseClaudePrompt(
        withSuggestions([{ type: "setMode", mode: "acceptEdits", destination: "session" }])
      )
    ).toMatchObject({ always: { grants: [], acceptEdits: true, saved: false } });
  });
  it.each([
    ["bypass mode", [{ type: "setMode", mode: "bypassPermissions", destination: "session" }]],
    ["rules for every project", [rule("x", "userSettings")]],
    ["an unknown change", [rule("x"), { type: "replaceRules" }]],
    ["nothing", []],
  ])("is not offered for %s", (_name, suggestions) => {
    expect(parseClaudePrompt(withSuggestions(suggestions))).not.toHaveProperty("always");
  });
  it("applies Claude Code's own suggestion only when chosen", () => {
    const reply = vi.fn();
    let id = "";
    const prompts = createClaudePrompts({ onOpen: (p) => (id = p.id), onClose: () => {} });
    const suggestions = [rule("npm test *")];
    prompts.open("card", withSuggestions(suggestions), reply);
    prompts.answer(id, { kind: "permission", allow: true, always: true });
    expect(reply).toHaveBeenCalledWith(
      decision({ behavior: "allow", updatedPermissions: suggestions })
    );
    prompts.open("card", withSuggestions(suggestions), reply);
    prompts.answer(id, { kind: "permission", allow: true });
    expect(reply).toHaveBeenLastCalledWith(decision({ behavior: "allow" }));
  });
});
