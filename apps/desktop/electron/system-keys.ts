/**
 * Shortcuts the OS handles itself (Spotlight, app switcher, Mission Control,
 * force quit, ...). They reach past the app the user allowed — Spotlight can
 * even launch a blocked one while the target stays frontmost — so screen_key
 * and desktop_act press refuse them.
 */
export function isSystemShortcut(
  key: string,
  mods: string[],
  platform: NodeJS.Platform = process.platform
): boolean {
  const k = key.trim().toLowerCase();
  const m = new Set(mods.map((x) => x.trim().toLowerCase()));
  const cmd = ["cmd", "command", "meta", "super", "win"].some((x) => m.has(x));
  const ctrl = m.has("ctrl") || m.has("control");
  const alt = m.has("alt") || m.has("option") || m.has("opt");
  const shift = m.has("shift");
  if (platform !== "darwin") {
    // Any Windows-key combo belongs to the shell.
    if (cmd) return true;
    return (alt && (k === "tab" || k === "escape" || k === "esc")) || (ctrl && (k === "escape" || k === "esc"));
  }
  // Spotlight and launchers (Raycast, Alfred), input source.
  if (k === "space" && (cmd || ctrl || alt)) return true;
  if (cmd && k === "tab") return true;
  // Mission Control / Spaces, menu bar and Dock focus.
  if (ctrl && (["up", "down", "left", "right"].includes(k) || /^f\d+$/.test(k))) return true;
  // Force quit, lock screen, log out, Dock toggle.
  if (cmd && alt && (k === "escape" || k === "esc" || k === "d")) return true;
  return cmd && k === "q" && (ctrl || shift);
}
