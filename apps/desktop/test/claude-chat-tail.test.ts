import { appendFile, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTail } from "../electron/claude-chat";
import { parseClaudeChat } from "../src/shared/claude-chat-core";

const row = (type: string, content: unknown) => `${JSON.stringify({ type, message: { content } })}\n`;
const picture = () => row("user", [{ type: "image", source: { type: "base64", data: "A".repeat(1_500_000) } }]);
const texts = async (file: string) =>
  parseClaudeChat(await readTail(file, (await stat(file)).size)).map((i) => ("text" in i ? i.text : ""));

describe("transcript tail", () => {
  it("keeps the question behind large attachments, and follows the file", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "drift-tail-")), "s.jsonl");
    await writeFile(file, row("user", "question") + picture() + picture() + picture() + row("assistant", "answer"));
    expect(await texts(file)).toEqual(["question", "answer"]);

    const next = row("user", "next");
    await appendFile(file, next.slice(0, 10));
    expect(await texts(file)).toEqual(["question", "answer"]);
    await appendFile(file, next.slice(10));
    expect(await texts(file)).toEqual(["question", "answer", "next"]);

    await writeFile(file, row("user", "rewritten"));
    expect(await texts(file)).toEqual(["rewritten"]);
  });
});
