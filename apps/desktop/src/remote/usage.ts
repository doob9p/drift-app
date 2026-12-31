/** Plan limits, at the top of the settings page. */
import type { RemoteUsage, RemoteUsageWindow } from "../shared/remote-core";
import { call } from "./api";
import { el } from "./dom";
import { t } from "./strings";

const time = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

function bar(w: RemoteUsageWindow): HTMLElement {
  const name = `${w.agent === "codex" ? "Codex" : "Claude"} · ${t(w.minutes >= 24 * 60 ? "usageWeek" : "usage5h")}`;
  const fill = el("i");
  fill.style.width = `${w.usedPercent}%`;
  return el(
    "div",
    { className: w.usedPercent >= 70 ? "usage high" : "usage" },
    el("div", {}, el("b", { textContent: name }), el("b", { textContent: `${w.usedPercent}%` })),
    el("span", {}, fill),
    w.resetsAt ? el("small", { textContent: t("usageReset").replace("{at}", time.format(w.resetsAt * 1000)) }) : null
  );
}

export function usageView(): HTMLElement {
  const node = el("section", { className: "usage-list" });
  void call("/api/usage").then((res) => {
    if (res.status !== 200) return;
    const { windows, alert } = res.body as unknown as RemoteUsage;
    const toggle = el("input", { type: "checkbox", role: "switch", checked: alert, ariaLabel: t("usageAlert") });
    toggle.onchange = async () => {
      const on = toggle.checked;
      if ((await call("/api/usage", { alert: on })).status !== 200) toggle.checked = !on;
    };
    node.replaceChildren(
      ...(windows.length ? windows.map(bar) : [el("p", { textContent: t("usageNone") })]),
      el("label", { className: "setting" }, el("b", { textContent: t("usageAlert") }), toggle)
    );
  });
  return node;
}
