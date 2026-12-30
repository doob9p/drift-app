import { describe, expect, it } from "vitest";
import { matchPeople } from "../electron/inbox/pick";
import { pickChannels } from "../src/renderer/inbox-pick";

const people = [
  { id: "1", name: "김민균(AOS)" },
  { id: "2", name: "지훈" },
  { id: "3", name: "지훈(BE)" },
];

describe("matchPeople", () => {
  it("preselects the one person a spoken name points to", () => {
    expect(matchPeople(["민균님"], people).preselected).toEqual(["1"]);
  });
  it("prefers the exact full name", () => {
    expect(matchPeople(["지훈"], people).preselected).toEqual(["2"]);
  });
  it("checks nobody when several people match", () => {
    const m = matchPeople(["지훈님"], people);
    expect(m.preselected).toEqual([]);
    expect(m.candidates).toEqual(["2", "3"]);
  });
  it("reports a name that is not connected", () => {
    expect(matchPeople(["태호님"], people).missing).toEqual(["태호님"]);
  });
});

describe("pickChannels", () => {
  it("follows the picked person's channel", () => {
    expect(pickChannels(["ios"], [{ channels: ["aos", "web"] }])).toEqual(["aos"]);
  });
  it("keeps the requested channel the person receives", () => {
    expect(pickChannels(["web"], [{ channels: ["aos", "web"] }])).toEqual(["web"]);
  });
  it("uses the requested channels when nobody is picked", () => {
    expect(pickChannels(["back"], [])).toEqual(["back"]);
  });
});
