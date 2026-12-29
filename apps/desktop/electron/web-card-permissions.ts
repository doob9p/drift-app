/**
 * Permissions for board web cards. Electron grants every request unless a handler
 * is set, so sensitive ones ask the user first; answers last until the app quits.
 */
import type { Session } from "electron";

export type AskKind = "camera" | "microphone" | "geolocation" | "notifications" | "clipboard" | "external";

/** Harmless page features that never prompt. Anything not listed or asked is denied. */
const ALLOWED = new Set(["fullscreen", "clipboard-sanitized-write", "pointerLock", "mediaKeySystem"]);

const ASKED: Record<string, AskKind> = {
  geolocation: "geolocation",
  notifications: "notifications",
  "clipboard-read": "clipboard",
  openExternal: "external",
};

function originOf(url: string | undefined): string | null {
  try {
    const origin = new URL(url ?? "").origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

function kindsFor(permission: string, mediaTypes: readonly string[]): AskKind[] {
  if (permission !== "media") return ASKED[permission] ? [ASKED[permission]] : [];
  const kinds: AskKind[] = [];
  if (mediaTypes.includes("video")) kinds.push("camera");
  if (mediaTypes.includes("audio")) kinds.push("microphone");
  return kinds;
}

export function guardWebCardPermissions(
  ses: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">,
  ask: (origin: string, kinds: AskKind[]) => Promise<boolean>,
): void {
  const answers = new Map<string, boolean>();
  const pending = new Map<string, Promise<boolean>>();

  const decide = (origin: string, kinds: AskKind[]): Promise<boolean> => {
    if (kinds.some((k) => answers.get(`${origin} ${k}`) === false)) return Promise.resolve(false);
    const missing = kinds.filter((k) => !answers.has(`${origin} ${k}`));
    if (!missing.length) return Promise.resolve(true);
    const id = `${origin} ${missing.join(",")}`;
    let prompt = pending.get(id);
    if (!prompt) {
      prompt = ask(origin, missing)
        .catch(() => false)
        .then((ok) => {
          for (const k of missing) answers.set(`${origin} ${k}`, ok);
          pending.delete(id);
          return ok;
        });
      pending.set(id, prompt);
    }
    return prompt;
  };

  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (ALLOWED.has(permission)) return callback(true);
    const origin = originOf(details.requestingUrl);
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    const kinds = kindsFor(permission, mediaTypes);
    if (!origin || !kinds.length) return callback(false);
    void decide(origin, kinds).then(callback);
  });

  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (ALLOWED.has(permission)) return true;
    const origin = originOf(requestingOrigin);
    const kinds = kindsFor(permission, [details.mediaType ?? ""]);
    return !!origin && kinds.length > 0 && kinds.every((k) => answers.get(`${origin} ${k}`) === true);
  });
}
