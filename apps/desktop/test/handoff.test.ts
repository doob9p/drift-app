import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

import { condenseTranscript } from "../electron/handoff";

const row = (o: unknown) => JSON.stringify(o);

describe("condenseTranscript", () => {
  it("keeps user prompts and assistant text, drops tools and harness noise", () => {
    const jsonl = [
      row({ type: "user", message: { content: "자동화 탭 만들어줘" } }),
      row({
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "구조를 확인할게요." },
            { type: "tool_use", name: "Bash", input: {} },
          ],
        },
      }),
      row({
        type: "user",
        message: { content: [{ type: "tool_result", content: "ls output" }] },
      }),
      row({ type: "user", isMeta: true, message: { content: "meta" } }),
      row({ type: "user", message: { content: "<command-name>/model</command-name>" } }),
      row({
        type: "user",
        message: { content: "<system-reminder>x</system-reminder>새 탭으로 가자" },
      }),
      row({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "sub" }] } }),
      "not json",
      row({ type: "summary", summary: "s" }),
    ].join("\n");

    expect(condenseTranscript(jsonl)).toBe(
      "[사용자]\n자동화 탭 만들어줘\n\n[Claude]\n구조를 확인할게요.\n\n[사용자]\n새 탭으로 가자"
    );
  });

  it("keeps the start and the end of long conversations", () => {
    const big = (ch: string) => ch.repeat(50_000);
    const jsonl = [
      row({ type: "user", message: { content: `시작${big("a")}` } }),
      row({ type: "user", message: { content: `${big("b")}끝` } }),
    ].join("\n");
    const out = condenseTranscript(jsonl);
    expect(out.startsWith("[사용자]\n시작")).toBe(true);
    expect(out.endsWith("끝")).toBe(true);
    expect(out).toContain("[… 중간 생략 …]");
    expect(out.length).toBeLessThan(85_000);
  });
});
