import os from "node:os";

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
