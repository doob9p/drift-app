import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { BUILD_COMMAND, cleanDomain, installCommand, inviteText, SERVER_IMAGE, setupPrompt, TOKEN_COMMAND } from "../src/renderer/inbox-server-guide";

describe("cleanDomain", () => {
  it("takes a domain or a pasted address", () => {
    expect(cleanDomain(" https://Inbox.Example.com/x ")).toBe("inbox.example.com");
    expect(cleanDomain("inbox.example.co.kr")).toBe("inbox.example.co.kr");
  });
  it("lets nothing through that a shell would read", () => {
    for (const bad of ["", "localhost", "a.com; rm -rf ~", "$(id).com", "a b.com", "-a.com", "a..com", "`id`.com", "1.2.3.4"]) expect(cleanDomain(bad)).toBeNull();
  });
});

describe("installCommand", () => {
  it("builds the image from a folder that exists in this repository, before running it", () => {
    const folder = /#main:([^"]+)"$/.exec(BUILD_COMMAND)![1];
    expect(existsSync(path.resolve(__dirname, "../../..", folder, "Dockerfile"))).toBe(true);
    for (const a of ["tailscale", "domain", "lan"] as const) expect(installCommand(a, "inbox.example.com").split("\n")[0]).toBe(BUILD_COMMAND);
  });
  it("opens the port only where the chosen access needs it", () => {
    expect(installCommand("tailscale", null)).toContain('-p "$(tailscale ip -4):8787:8787"');
    expect(installCommand("lan", null)).toContain("-p 8787:8787");
    const domain = installCommand("domain", "inbox.example.com");
    expect(domain).not.toContain("8787:8787");
    expect(domain).toContain("--from inbox.example.com --to drift-inbox:8787");
  });
  it.skipIf(process.platform === "win32")("is valid shell with the same image and volume each time", () => {
    for (const a of ["tailscale", "domain", "lan"] as const) {
      const cmd = installCommand(a, "inbox.example.com");
      execFileSync("sh", ["-n", "-c", cmd]);
      expect(cmd).toContain(`-v drift-inbox:/data ${SERVER_IMAGE}`);
    }
  });
});

describe("texts", () => {
  it("asks Claude to confirm first and to keep the token out of the chat", () => {
    const p = setupPrompt("cloud", "domain", "inbox.example.com");
    expect(p).toContain("확인을 받으세요");
    expect(p).toContain("토큰은 출력하지 말고");
    expect(p).toContain("https://inbox.example.com/healthz");
    expect(p).toContain(TOKEN_COMMAND);
  });
  it("invites with the address and without a token", () => {
    expect(inviteText("https://inbox.example.com")).toContain("https://inbox.example.com");
    expect(inviteText("https://inbox.example.com")).toContain("토큰은 따로");
  });
});
