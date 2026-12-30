import { describe, expect, it } from "vitest";
import { leadingVideos, splitImages, unquotePath } from "../src/renderer/claude-chat-images.js";
import { parseClaudeChat } from "../src/shared/claude-chat-core.js";

describe("splitImages", () => {
  it("takes a path pasted on its own and keeps the words around it", () => {
    expect(splitImages("see this \x1b[200~'/a b/area-1.png'\x1b[201~ ")).toEqual({
      text: "see this ",
      images: ["'/a b/area-1.png'"],
    });
  });

  it("takes pictures out of attached paths and keeps other files", () => {
    expect(splitImages("/a/x.PNG '/a b/n.md' ")).toEqual({ text: "'/a b/n.md' ", images: ["/a/x.PNG"] });
  });

  it("leaves a path inside a sentence alone", () => {
    expect(splitImages("open /a/x.png please")).toEqual({ text: "open /a/x.png please", images: [] });
  });

  it("unquotes a shell-quoted path", () => {
    expect(unquotePath("'/a/it'\\''s.png'")).toBe("/a/it's.png");
  });
});

describe("videos", () => {
  it("are attached like pictures", () => {
    expect(splitImages("'/a b/demo.MOV' ")).toEqual({ text: "", images: ["'/a b/demo.MOV'"] });
  });

  it("are taken back out of the start of a sent message", () => {
    expect(leadingVideos("[Image #1] '/a b/demo.mov' /c/d.mp4  look at this")).toEqual({
      text: "[Image #1] look at this",
      videos: ["'/a b/demo.mov'", "/c/d.mp4"],
    });
  });

  it("stay as text in the middle of a sentence", () => {
    expect(leadingVideos("convert /c/d.mp4 to gif")).toEqual({ text: "convert /c/d.mp4 to gif", videos: [] });
    expect(leadingVideos("/a/x.png is wrong")).toEqual({ text: "/a/x.png is wrong", videos: [] });
  });
});

describe("pictures in the transcript", () => {
  it("puts them on the message they came with and drops the marker", () => {
    const rows = [
      { type: "user", uuid: "u1", message: { content: [{ type: "text", text: "[Image #1] what is this" }] } },
      { type: "user", uuid: "u2", isMeta: true, message: { content: [{ type: "text", text: "[Image: source: /tmp/1.png]" }] } },
    ];
    expect(parseClaudeChat(rows.map((r) => JSON.stringify(r)).join("\n"))).toMatchObject([
      { kind: "user", text: "what is this", images: ["/tmp/1.png"] },
    ]);
  });
});
