/**
 * Pairing and device tokens. A one-time code (in the QR) buys a device its own
 * token; only the token's hash is kept on disk.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PAIR_CODE_TTL_MS } from "../../src/shared/remote-core";

export { PAIR_CODE_TTL_MS };
const MAX_CODE_FAILURES = 5;
const MAX_NAME = 60;
/** lastSeen is for the settings list; no need to write it on every request. */
const SEEN_WRITE_MS = 60_000;

export type RemoteDevice = { id: string; name: string; createdAt: number; lastSeen: number };
type StoredDevice = RemoteDevice & { hash: string };

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createRemoteAuth(opts: { file: string; now?: () => number }) {
  const now = opts.now ?? Date.now;
  let pending: { code: string; expires: number; failures: number } | null = null;
  let devices: StoredDevice[] = load();

  function load(): StoredDevice[] {
    try {
      const parsed = JSON.parse(readFileSync(opts.file, "utf8")) as { devices?: unknown };
      if (!Array.isArray(parsed.devices)) return [];
      return parsed.devices.filter(
        (d): d is StoredDevice => !!d && typeof d.id === "string" && typeof d.hash === "string"
      );
    } catch {
      return [];
    }
  }

  function save(): void {
    mkdirSync(path.dirname(opts.file), { recursive: true });
    const tmp = `${opts.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ devices }, null, 2), { encoding: "utf8", mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, opts.file);
  }

  const publicDevice = ({ hash: _hash, ...d }: StoredDevice): RemoteDevice => d;

  return {
    /** A new code replaces the previous one. */
    newCode(): string {
      pending = { code: randomBytes(16).toString("base64url"), expires: now() + PAIR_CODE_TTL_MS, failures: 0 };
      return pending.code;
    },

    /** Drops an unused code (the QR was closed). */
    cancelCode(): void {
      pending = null;
    },

    pair(code: unknown, name: unknown): { token: string; device: RemoteDevice } | null {
      if (!pending || typeof code !== "string") return null;
      if (now() > pending.expires) {
        pending = null;
        return null;
      }
      if (!same(code, pending.code)) {
        if (++pending.failures >= MAX_CODE_FAILURES) pending = null;
        return null;
      }
      pending = null;
      const token = randomBytes(32).toString("base64url");
      const label = typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
      const device: StoredDevice = {
        id: randomUUID(),
        name: label.slice(0, MAX_NAME) || "Phone",
        createdAt: now(),
        lastSeen: now(),
        hash: hashOf(token),
      };
      devices.push(device);
      save();
      return { token, device: publicDevice(device) };
    },

    verify(token: unknown): RemoteDevice | null {
      if (typeof token !== "string" || !token) return null;
      const hash = hashOf(token);
      const hit = devices.find((d) => same(d.hash, hash));
      if (!hit) return null;
      if (now() - hit.lastSeen >= SEEN_WRITE_MS) {
        hit.lastSeen = now();
        save();
      }
      return publicDevice(hit);
    },

    list(): RemoteDevice[] {
      return devices.map(publicDevice);
    },

    revoke(id: string): boolean {
      const next = devices.filter((d) => d.id !== id);
      if (next.length === devices.length) return false;
      devices = next;
      save();
      return true;
    },
  };
}

export type RemoteAuth = ReturnType<typeof createRemoteAuth>;
