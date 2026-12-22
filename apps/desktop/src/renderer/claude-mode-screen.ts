import type { ClaudePermissionMode } from "./board-types";

/** Footer text Claude Code shows for each Shift+Tab mode. */
const FOOTER_MODES: Array<[RegExp, ClaudePermissionMode]> = [
  [/\bauto mode on\b/i, "auto"],
  [/\baccept edits on\b/i, "acceptEdits"],
  [/\bplan mode on\b/i, "plan"],
  [/\bmanual mode on\b/i, "default"],
];

/** Other footer modes we can't pick from the menu (still a known state). */
const OTHER_MODES = /\bbypass permissions on\b/i;

/**
 * Read the live permission mode from the footer of a Claude Code screen.
 * Only lines below the prompt box (`❯`) count, so conversation text that
 * happens to say "plan mode on" is ignored. Without a prompt box, only the
 * last few lines are checked. `null` = unknown.
 */
export function detectClaudePermissionMode(
  screen: string,
  footerLines = 4
): ClaudePermissionMode | "other" | null {
  const lines = screen
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim());
  let promptAt = -1;
  lines.forEach((l, i) => {
    if (/^\s*│?\s*❯/.test(l)) promptAt = i;
  });
  const below =
    promptAt >= 0 ? lines.slice(promptAt + 1) : lines.slice(-footerLines);
  const tail = below.reverse();
  for (const line of tail) {
    for (const [re, mode] of FOOTER_MODES) {
      if (re.test(line)) return mode;
    }
    if (OTHER_MODES.test(line)) return "other";
  }
  return null;
}
