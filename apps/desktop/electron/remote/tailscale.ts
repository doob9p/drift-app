import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import type { TailscaleState } from "../../src/shared/remote-core";

/** Where the CLI lives; an app launched from the Dock does not get the shell's PATH. */
export const TAILSCALE_BINS = [
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/usr/bin/tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

/** The installed CLI, or null when Tailscale is not installed. */
export function tailscaleBin(exists: (p: string) => boolean = existsSync): string | null {
  return TAILSCALE_BINS.find((p) => exists(p)) ?? null;
}

/** backend: BackendState from `tailscale status --json`, null when its service did not answer. */
export function tailscaleStateFrom(p: { bin: string | null; backend: string | null; address: string | null }): TailscaleState {
  if (p.address) return "running";
  if (!p.bin) return "missing";
  if (p.backend === "NeedsLogin" || p.backend === "NeedsMachineAuth") return "signed_out";
  return p.backend === "Running" ? "running" : "stopped";
}

/** Asks the CLI only when there is no Tailscale address to go by. */
export async function tailscaleState(address: string | null = tailscaleAddress()): Promise<TailscaleState> {
  const bin = address ? null : tailscaleBin();
  const backend = bin
    ? await new Promise<string | null>((resolve) => {
        execFile(bin, ["status", "--json"], { timeout: 5000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (_err, out) => {
          // It exits non-zero when logged out but still prints the state.
          try {
            const state = (JSON.parse(String(out)) as { BackendState?: unknown }).BackendState;
            resolve(typeof state === "string" ? state : null);
          } catch {
            resolve(null);
          }
        });
      })
    : null;
  return tailscaleStateFrom({ bin, backend, address });
}

/** Tailscale hands out addresses from the CGNAT block 100.64.0.0/10. */
export function isTailscaleIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}

/**
 * This machine's Tailscale address, or null. The interface name is checked too:
 * a mobile carrier can put a physical interface in the same block.
 */
export function tailscaleAddress(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): string | null {
  for (const [name, list] of Object.entries(interfaces)) {
    // utunN (macOS), tailscale0 (Linux), "Tailscale" (Windows).
    if (!/^(utun|tailscale)/i.test(name)) continue;
    for (const info of list ?? []) {
      if (info.family === "IPv4" && !info.internal && isTailscaleIPv4(info.address)) return info.address;
    }
  }
  return null;
}
