import { describe, expect, it } from "vitest";
import { isStrayHookAfterStop, mapHookToStatus, sessionEndStatus } from "../electron/claude-hooks";
import { readClaudeTranscript } from "../src/shared/claude-chat-core";

const at = "2026-12-29T08:00:00.000Z";
const row = (type: "user" | "assistant", text: string, extra: object = {}) =>
  JSON.stringify({ type, timestamp: at, message: { content: [{ type: "text", text }] }, ...extra });

describe("turns that end without a Stop hook", () => {
  it("maps StopFailure to an error, also after a finished turn", () => {
    expect(mapHookToStatus("StopFailure")).toBe("error");
    expect(isStrayHookAfterStop("done", "error", "StopFailure")).toBe(false);
  });

  it("settles a working card on SessionEnd and keeps a finished one", () => {
    expect(sessionEndStatus("running")).toBe("idle");
    expect(sessionEndStatus("waiting")).toBe("idle");
    expect(sessionEndStatus("done")).toBe("done");
    expect(sessionEndStatus("error")).toBe("error");
  });

  it("reads an interruption from the transcript", () => {
    const chat = readClaudeTranscript([row("user", "hi"), row("user", "[Request interrupted by user for tool use]")].join("\n"));
    expect(chat.ended).toEqual({ kind: "interrupted", at });
  });

  it("marks an API error reply and ends the turn", () => {
    const chat = readClaudeTranscript(
      [row("user", "hi"), row("assistant", "API Error: 400", { isApiErrorMessage: true })].join("\n")
    );
    expect(chat.ended).toEqual({ kind: "error", at });
    expect(chat.items.at(-1)).toMatchObject({ kind: "assistant", error: true });
  });

  it("forgets the end once the conversation goes on", () => {
    const chat = readClaudeTranscript(
      [row("user", "[Request interrupted by user]"), row("user", "again")].join("\n")
    );
    expect(chat.ended).toBeUndefined();
  });
});
