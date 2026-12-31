/** Notification settings: the settings page, and the question asked on opening the app. */
import { el } from "./dom";
import { disablePush, enablePush, pushState, type PushState } from "./push";
import { t, type StringKey } from "./strings";
import { usageView } from "./usage";

/** "Later" was chosen: do not ask on every launch. The settings page still offers it. */
const LATER_KEY = "drift.pushLater";

const HELP: Record<PushState, StringKey> = {
  on: "pushOn",
  off: "pushOff",
  ask: "pushAsk",
  denied: "pushDenied",
  home: "notifyHome",
  unsupported: "pushUnsupported",
  mac: "pushMac",
};

export function settingsView(): { node: HTMLElement; dispose: () => void } {
  const help = el("p", { textContent: t("loading") });
  const toggle = el("input", { type: "checkbox", role: "switch", disabled: true, ariaLabel: t("notifications") });
  const node = el(
    "div",
    { className: "scroll settings" },
    usageView(),
    el("label", { className: "setting" }, el("b", { textContent: t("notifications") }), toggle),
    help
  );
  let failed = "";

  async function refresh(): Promise<void> {
    const state = await pushState();
    toggle.checked = state === "on";
    toggle.disabled = state !== "on" && state !== "off" && state !== "ask";
    help.textContent = failed ? `${t("notifyFailed")} (${failed})` : t(HELP[state]);
  }

  toggle.onchange = async () => {
    const on = toggle.checked;
    toggle.disabled = true;
    failed = "";
    if (on) failed = (await enablePush()) ?? "";
    else await disablePush();
    await refresh();
  };
  // The permission can be changed in the phone's settings while the app is away.
  const back = () => !document.hidden && void refresh();
  document.addEventListener("visibilitychange", back);
  void refresh();
  return { node, dispose: () => document.removeEventListener("visibilitychange", back) };
}

/**
 * Asked once on opening the app. The phone only shows its own permission dialog
 * after a tap, so this is where that tap comes from. null: nothing to ask.
 */
export async function notificationPrompt(): Promise<{ node: HTMLElement; close: () => void } | null> {
  if (localStorage.getItem(LATER_KEY) || (await pushState()) !== "ask") return null;
  const problem = el("p", { className: "sheet-error", hidden: true });
  const allow = el("button", { type: "button", className: "primary", textContent: t("allow") });
  const later = el("button", { type: "button", textContent: t("later") });
  const node = el(
    "div",
    { className: "sheet-back" },
    el(
      "div",
      { className: "panel ask" },
      el("h2", { textContent: t("askTitle") }),
      el("p", { textContent: t("pushAsk") }),
      problem,
      allow,
      later
    )
  );
  const close = () => node.remove();
  later.onclick = () => {
    localStorage.setItem(LATER_KEY, "1");
    close();
  };
  allow.onclick = async () => {
    const reason = await enablePush();
    if (!reason) return close();
    problem.textContent = `${t("notifyFailed")} (${reason})`;
    problem.hidden = false;
  };
  return { node, close };
}
