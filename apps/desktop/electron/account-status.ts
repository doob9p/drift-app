/**
 * Which account the local `claude` / `codex` CLI is signed in to, for
 * Settings → AI accounts. Asks the CLI itself; Drift never reads token files.
 */
import { execFile } from "node:child_process";

export type AccountStatus = {
  installed: boolean;
  /** Absent when the CLI could not be asked. */
  loggedIn?: boolean;
  email?: string;
  plan?: string;
  org?: string;
  method?: "subscription" | "apikey";
};

const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

/** `claude auth status --json`. It exits 1 when signed out but still prints JSON. */
export function parseClaudeStatus(stdout: string): AccountStatus {
  try {
    const o = JSON.parse(stdout) as Record<string, unknown>;
    if (typeof o.loggedIn !== "boolean") return { installed: true };
    if (!o.loggedIn) return { installed: true, loggedIn: false };
    const method = text(o.authMethod) ?? "";
    return {
      installed: true,
      loggedIn: true,
      email: text(o.email),
      plan: text(o.subscriptionType),
      org: text(o.orgName),
      method: method === "claude.ai" ? "subscription" : /api.?key/i.test(method) ? "apikey" : undefined,
    };
  } catch {
    return { installed: true };
  }
}

/**
 * `codex login status`. Only the method is taken: the API key line also prints
 * part of the key, which must not leave this function.
 */
export function parseCodexStatus(output: string): AccountStatus {
  if (/not logged in/i.test(output)) return { installed: true, loggedIn: false };
  const using = /logged in using (.+)/i.exec(output)?.[1];
  if (!using) return { installed: true };
  return {
    installed: true,
    loggedIn: true,
    method: /chatgpt/i.test(using) ? "subscription" : /api key/i.test(using) ? "apikey" : undefined,
  };
}

export function runStatus(
  file: string,
  args: string[],
  env: NodeJS.ProcessEnv
): Promise<{ stdout: string; stderr: string }> {
  // npm installs on Windows are .cmd shims, which only a shell can run.
  const shim = process.platform === "win32" && /\.(cmd|bat)$/i.test(file);
  return new Promise((resolve) => {
    execFile(
      shim ? `"${file}"` : file,
      args,
      { env, timeout: 15_000, shell: shim, windowsHide: true },
      (_err, stdout, stderr) => resolve({ stdout: String(stdout), stderr: String(stderr) })
    );
  });
}
