import { describe, expect, it } from "vitest";
import { accessoriesOf, assignLooks } from "../src/renderer/crew";
import { MASCOT_VARIANTS, mascotSvg } from "../src/renderer/agent-mascot";

describe("crew mascots", () => {
  it("first card of each agent is plain; more cards of one agent get different accessories", () => {
    const looks = assignLooks(
      [
        { id: "a", agent: "claude" },
        { id: "b", agent: "codex" },
        { id: "c", agent: "claude" },
        { id: "d", agent: "claude" },
      ],
      {}
    );
    expect(looks.a).toEqual({ agent: "claude", variant: 0 });
    expect(looks.b).toEqual({ agent: "codex", variant: 0 });
    expect(new Set([looks.a.variant, looks.c.variant, looks.d.variant]).size).toBe(3);
  });

  it("a card keeps its accessory; a card whose agent changed gets a new one", () => {
    const stored = { a: { agent: "claude" as const, variant: 3 }, b: { agent: "claude" as const, variant: 1 } };
    const looks = assignLooks(
      [
        { id: "a", agent: "claude" },
        { id: "b", agent: "gemini" },
      ],
      stored
    );
    expect(looks.a.variant).toBe(3);
    expect(looks.b).toEqual({ agent: "gemini", variant: 0 });
  });

  it("wraps around when there are more cards than accessories", () => {
    const n = MASCOT_VARIANTS.codex.length + 2;
    const sessions = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, agent: "codex" as const }));
    const looks = assignLooks(sessions, {});
    for (const s of sessions) expect(looks[s.id].variant).toBeLessThan(MASCOT_VARIANTS.codex.length);
  });

  it("every state has a face in the markup, and ids are unique per drawing", () => {
    const svg = mascotSvg("claude", "beanie");
    for (const st of ["run", "wait", "done", "err", "idle", "hi"]) expect(svg).toContain(`cr-s-${st}`);
    const id = (s: string) => /id="(am\d+)b"/.exec(s)?.[1];
    expect(id(mascotSvg("codex"))).not.toBe(id(mascotSvg("codex")));
  });
});

describe("accessoriesOf", () => {
  it("names what each card wears, for the phone", () => {
    const looks = assignLooks([{ id: "a", agent: "claude" }, { id: "b", agent: "claude" }], {});
    expect(accessoriesOf(looks)).toEqual({ a: "", b: "beanie" });
  });
});
