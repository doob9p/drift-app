/**
 * Per-run consent for letting Claude see and drive another app.
 * The user is asked once per app (until Drift restarts) through a native
 * dialog; the same allow list is shared by `screen_*` (screenshots + clicks)
 * and `desktop_*` (agent-desktop accessibility tree control).
 */
import { dialog } from "electron";
import { isBlockedApp } from "./app-blocklist";

export type AppControlPolicy = {
  /** Returns an error string when control is blocked or denied, otherwise null. */
  ensureAllowed(app: string, owner?: string): Promise<string | null>;
  isAllowed(app: string): boolean;
};

export function createAppControlPolicy(): AppControlPolicy {
  const allowed = new Set<string>();

  function blockedMessage(app: string, owner?: string): string {
    return `"${owner || app}" is blocked for screen control (terminals, keychain, settings, Drift itself).`;
  }

  return {
    isAllowed(app: string): boolean {
      return allowed.has(app.toLowerCase());
    },
    async ensureAllowed(app: string, owner?: string): Promise<string | null> {
      const label = owner || app;
      if (isBlockedApp(app, owner)) return blockedMessage(app, owner);
      const keys = [app, owner]
        .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
        .map((n) => n.trim().toLowerCase());
      if (keys.some((k) => allowed.has(k))) return null;
      const r = await dialog.showMessageBox({
        type: "question",
        buttons: ["Allow", "Deny"],
        defaultId: 1,
        cancelId: 1,
        message: `Let Claude see and control "${label}"?`,
        detail:
          "Claude will read this app's accessibility tree (and take screenshots when needed) and click or type in it until Drift restarts.",
      });
      if (r.response !== 0) return `The user denied control of "${label}".`;
      for (const k of keys) allowed.add(k);
      return null;
    },
  };
}
