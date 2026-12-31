/** Settings → AI accounts: who each local CLI is signed in as, and what is left. */
import type { AccountStatus } from "../../electron/account-status";
import { escapeHtml } from "./html";
import { t } from "./i18n";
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

function title(s: AccountStatus): string {
  if (s.email) return s.email;
  if (s.method === "apikey") return t("accounts.apiKey");
  return s.method === "subscription" ? "ChatGPT" : t("accounts.signedIn");
}

function card(agent: AccountAgent, s: AccountStatus | null, usage: UsageRow[]): string {
  const button = (action: "login" | "logout") =>
    `<button type="button" class="settings-update-check" data-account="${agent}" data-action="${action}">${t(`accounts.${action}`)}</button>`;
  let body: string;
  if (!s) body = `<span class="account-state">${t("accounts.checking")}</span>`;
  else if (!s.installed) body = `<span class="account-state">${t("accounts.notInstalled")}</span>`;
  else if (s.loggedIn === undefined)
    body = `<span class="account-state">${t("accounts.unknown")}</span>${button("login")}`;
  else if (!s.loggedIn)
    body = `<span class="account-state">${t("accounts.signedOut")}</span>${button("login")}`;
  else {
    const plan = s.plan ? s.plan.charAt(0).toUpperCase() + s.plan.slice(1) : "";
    const meta = [plan, s.org].filter(Boolean).join(" · ");
    body = `<span class="account-who"><strong>${escapeHtml(title(s))}</strong>${
      meta ? `<span>${escapeHtml(meta)}</span>` : ""
    }</span>${button("logout")}`;
  }
  const bars = s?.loggedIn
    ? usage
        .map(
          (u) => `<div class="account-usage">
            <span>${escapeHtml(u.label)}${u.reset ? ` · ${escapeHtml(u.reset)}` : ""}</span>
            <strong>${escapeHtml(t("accounts.left", { n: String(u.left) }))}</strong>
            <span class="account-bar"><span style="width:${u.left}%"></span></span>
          </div>`
        )
        .join("")
    : "";
  return `<section class="account-card"><h3>${NAMES[agent]}</h3><div class="account-row">${body}</div>${bars}</section>`;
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
}
