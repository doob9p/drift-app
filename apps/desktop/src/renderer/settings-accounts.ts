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

const NAMES: Record<AccountAgent, string> = { claude: "Claude Code", codex: "Codex" };

/** Color of a usage bar: running low at 30% left, nearly out at 10%. */
export function usageTone(left: number): "" | "is-low" | "is-critical" {
  return left <= 10 ? "is-critical" : left <= 30 ? "is-low" : "";
}

function title(s: AccountStatus): string {
  if (s.email) return s.email;
  if (s.method === "apikey") return t("accounts.apiKey");
  return s.method === "subscription" ? t("accounts.chatgpt") : t("accounts.signedIn");
}

function card(agent: AccountAgent, s: AccountStatus | null, usage: UsageRow[]): string {
  const attrs = (action: "login" | "logout") =>
    `type="button" data-account="${agent}" data-action="${action}"`;
  const login = `<button ${attrs("login")} class="account-login">${t("accounts.login")}</button>`;
  // Signing out is rare and breaks running cards, so it stays behind a menu.
  const menu = `<details class="account-menu"><summary aria-label="${t("accounts.menu")}">${icons.more(16)}</summary>
    <button ${attrs("logout")}>${t("accounts.logout")}</button></details>`;
  let who: string;
  let action = "";
  if (!s) who = t("accounts.checking");
  else if (!s.installed) who = t("accounts.notInstalled");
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
      <div class="account-who"><strong>${NAMES[agent]}</strong><div>${who}</div></div>${action}</header>
    ${meters}
  </section>`;
}

export function renderAccounts(
  host: HTMLElement,
  status: Record<AccountAgent, AccountStatus> | null,
  usage: Record<AccountAgent, UsageRow[]>,
  onAction: (agent: AccountAgent, action: "login" | "logout") => void
): void {
  host.innerHTML = (["claude", "codex"] as const)
    .map((agent) => card(agent, status?.[agent] ?? null, usage[agent]))
    .join("");
  host.querySelectorAll<HTMLButtonElement>("[data-account]").forEach((btn) => {
    btn.onclick = () =>
      onAction(btn.dataset.account as AccountAgent, btn.dataset.action as "login" | "logout");
  });
  host.querySelectorAll<HTMLDetailsElement>(".account-menu").forEach((menu) => {
    menu.addEventListener("focusout", (e) => {
      if (!menu.contains(e.relatedTarget as Node | null)) menu.open = false;
    });
  });
}
