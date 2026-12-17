/**
 * Apps Claude must never see or drive through Drift's screen/desktop tools
 * (terminals, keychain, password managers, system settings, Drift itself, other
 * AI apps). Shared by `screen_*` (screen-ai.ts) and `desktop_*` (desktop-ai.ts)
 * so both tool families enforce the same block list.
 */
export const BLOCKED_APPS = [
  "terminal",
  "iterm",
  "warp",
  "keychain",
  "system settings",
  "system preferences",
  "1password",
  "bitwarden",
  "passwords",
  "drift",
  "electron",
  "claude",
  "activity monitor",
];

/** True when any of the given app/owner names looks like a blocked app. */
export function isBlockedApp(...names: Array<string | null | undefined>): boolean {
  return names.some((name) => {
    if (typeof name !== "string" || !name) return false;
    const key = name.toLowerCase();
    return BLOCKED_APPS.some((blocked) => key.includes(blocked));
  });
}
