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
  // Korean macOS shows localized names (window owner, app list).
  "터미널",
  "키체인",
  "시스템 설정",
  "시스템 환경설정",
  "암호",
  "활성 상태 보기",
  // Bundle identifiers, the same in every language.
  "com.apple.terminal",
  "com.googlecode.iterm2",
  "dev.warp.",
  "com.apple.keychainaccess",
  "com.apple.systempreferences",
  "com.apple.passwords",
  "com.apple.activitymonitor",
  "com.1password.",
  "com.agilebits.",
  "com.bitwarden.",
  "com.anthropic.",
  "app.drift.",
  "com.github.electron",
];

/** True when any of the given app/owner names looks like a blocked app. */
export function isBlockedApp(...names: Array<string | null | undefined>): boolean {
  return names.some((name) => {
    if (typeof name !== "string" || !name) return false;
    const key = name.normalize("NFC").toLowerCase();
    return BLOCKED_APPS.some((blocked) => key.includes(blocked));
  });
}
