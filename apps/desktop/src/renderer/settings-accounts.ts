/** Settings → AI accounts: who each local CLI is signed in as, and what is left. */
import type { AccountStatus } from "../../electron/account-status";
import { escapeHtml } from "./html";
import { t } from "./i18n";
import { icons } from "./icons";
import "./settings-accounts.css";

export type AccountAgent = "claude" | "codex";

export type UsageRow = {
  label: string;
  /** 0–100 still available. */
  left: number;
  /** When the window resets, already formatted. */
  reset?: string;
};

export type AccountAction = "login" | "logout" | "install" | "docs" | "recheck";

export const ACCOUNT_NAMES: Record<AccountAgent, string> = { claude: "Claude Code", codex: "Codex" };

export type AccountInstall = {
  /** What the Install button runs in a terminal card, shown verbatim above it. */
  command: string;
  docs: string;
  /** npm installs need Node.js; the native Claude installer does not. */
  needsNode: boolean;
};

/**
 * How to get each CLI on this OS: Claude Code's native installer (no Node.js
 * needed), Codex from npm (its documented default). On Windows the Claude
 * installer is wrapped in `powershell -Command` so it also runs when the
 * terminal card's shell is cmd or Git Bash.
 */
export function accountInstall(agent: AccountAgent, platform: string): AccountInstall {
  if (agent === "codex") {
    return {
      command: "npm install -g @openai/codex",
      docs: "https://developers.openai.com/codex/cli",
      needsNode: true,
    };
  }
  return {
    command:
      platform === "win32"
        ? 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"'
        : "curl -fsSL https://claude.ai/install.sh | bash",
    docs: "https://docs.anthropic.com/en/docs/claude-code/setup",
    needsNode: false,
  };
}

/** Color of a usage bar: running low at 30% left, nearly out at 10%. */
export function usageTone(left: number): "" | "is-low" | "is-critical" {
  return left <= 10 ? "is-critical" : left <= 30 ? "is-low" : "";
}

function title(s: AccountStatus): string {
  if (s.email) return s.email;
  if (s.method === "apikey") return t("accounts.apiKey");
  return s.method === "subscription" ? t("accounts.chatgpt") : t("accounts.signedIn");
}

export function accountCard(
  agent: AccountAgent,
  s: AccountStatus | null,
  usage: UsageRow[],
  platform: string
): string {
  const attrs = (action: AccountAction) =>
    `type="button" data-account="${agent}" data-action="${action}"`;
  const login = `<button ${attrs("login")} class="account-login">${t("accounts.login")}</button>`;
  // Signing out is rare and breaks running cards, so it stays behind a menu.
  const menu = `<details class="account-menu"><summary aria-label="${t("accounts.menu")}">${icons.more(16)}</summary>
    <button ${attrs("logout")}>${t("accounts.logout")}</button></details>`;
  let who: string;
  let action = "";
  let guide = "";
  if (!s) who = t("accounts.checking");
  else if (!s.installed) {
    who = t("accounts.notInstalled");
    action = `<button ${attrs("install")} class="account-login">${t("accounts.install")}</button>`;
    const install = accountInstall(agent, platform);
    const node = install.needsNode ? `<span>${escapeHtml(t("accounts.installNode"))}</span>` : "";
    guide = `<div class="account-guide">
      <p>${escapeHtml(t("accounts.installHint"))}</p>
      <code>${escapeHtml(install.command)}</code>
      <div class="account-guide-foot">${node}
        <button ${attrs("docs")} class="account-link">${t("accounts.installDocs")} ↗</button>
        <button ${attrs("recheck")} class="account-recheck">${t("accounts.recheck")}</button>
      </div>
    </div>`;
  }
  else if (s.loggedIn === undefined) [who, action] = [t("accounts.unknown"), login];
  else if (!s.loggedIn) [who, action] = [t("accounts.signedOut"), login];
  else {
    const plan = s.plan ? s.plan.charAt(0).toUpperCase() + s.plan.slice(1) : "";
    who = [title(s), plan, s.org]
      .filter((v): v is string => Boolean(v))
      .map((v) => `<span>${escapeHtml(v)}</span>`)
      .join("");
    action = menu;
  }
  const meters =
    s?.loggedIn && usage.length
      ? `<div class="account-meters">${usage
          .map(
            (u) => `<div class="account-usage ${usageTone(u.left)}">
              <span>${escapeHtml(u.label)}</span>
              <span class="account-bar"><span style="width:${u.left}%"></span></span>
              <strong>${escapeHtml(t("accounts.left", { n: String(u.left) }))}</strong>
              <span class="account-reset">${escapeHtml(u.reset ?? "")}</span>
            </div>`
          )
          .join("")}</div>`
      : "";
  const mark = agent === "claude" ? icons.claudeMark(18) : icons.openaiMark(18);
  return `<section class="account-card">
    <header><span class="account-mark is-${agent}">${mark}</span>
      <div class="account-who"><strong>${ACCOUNT_NAMES[agent]}</strong><div>${who}</div></div>${action}</header>
    ${meters}${guide}
  </section>`;
}

export function renderAccounts(
  host: HTMLElement,
  status: Record<AccountAgent, AccountStatus> | null,
  usage: Record<AccountAgent, UsageRow[]>,
  onAction: (agent: AccountAgent, action: AccountAction) => void,
  platform: string
): void {
  host.innerHTML = (["claude", "codex"] as const)
    .map((agent) => accountCard(agent, status?.[agent] ?? null, usage[agent], platform))
    .join("");
  host.querySelectorAll<HTMLButtonElement>("[data-account]").forEach((btn) => {
    btn.onclick = () =>
      onAction(btn.dataset.account as AccountAgent, btn.dataset.action as AccountAction);
  });
  host.querySelectorAll<HTMLDetailsElement>(".account-menu").forEach((menu) => {
    menu.addEventListener("focusout", (e) => {
      if (!menu.contains(e.relatedTarget as Node | null)) menu.open = false;
    });
  });
}
