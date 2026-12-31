/** The certificate Tailscale issues for this machine (<name>.<tailnet>.ts.net). */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type RemoteTls = { host: string; cert: string; key: string };

const CANDIDATES = [
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

function run(bin: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd, timeout: 120_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) =>
      err ? reject(err) : resolve(String(out))
    );
  });
}

/**
 * Asks Tailscale for the certificate; it hands back the cached one until renewal
 * is due. Issuing one puts the machine name in public certificate logs, so this
 * only runs once the user has switched notifications on.
 */
export async function tailscaleCert(dir: string): Promise<RemoteTls> {
  const bin = CANDIDATES.find((p) => existsSync(p)) ?? "tailscale";
  const status = JSON.parse(await run(bin, ["status", "--json"])) as { CertDomains?: string[] };
  const host = status.CertDomains?.[0];
  if (!host || !/^[a-z0-9.-]+\.ts\.net$/i.test(host)) throw new Error("HTTPS certificates are off for this tailnet");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const certFile = path.join(dir, "cert.pem");
  const keyFile = path.join(dir, "key.pem");
  await run(bin, ["cert", "--cert-file", certFile, "--key-file", keyFile, host]);
  return { host, cert: readFileSync(certFile, "utf8"), key: readFileSync(keyFile, "utf8") };
}
