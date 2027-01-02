/** Plan limits, at the top of the settings page. */
import type { RemoteUsage, RemoteUsageWindow } from "../shared/remote-core";
import { call } from "./api";
import { el } from "./dom";
import { t } from "./strings";
import { usageFor } from "./usage-pick";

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

/**
 * The ring in a chat's header: how much of this AI's limit is used. A tap lists
 * the windows. Hidden until the Mac has numbers for the AI.
 */
export function usageGauge(agent: string, host: HTMLElement) {
  const label = el("b");
  const button = el("button", { type: "button", className: "usage-gauge", hidden: true }, label);
  button.dataset.agent = agent;
  let mine: ReturnType<typeof usageFor> = null;
  let pop: HTMLElement | null = null;

  function close(): void {
    pop?.remove();
    pop = null;
  }

  function draw(): void {
    button.hidden = !mine;
    if (!mine) return close();
    label.textContent = String(Math.round(mine.peak));
    button.style.setProperty("--used", `${mine.peak}%`);
    button.classList.toggle("high", mine.peak >= 70);
    button.ariaLabel = `${t("usageTitle").replace("{name}", name())} ${Math.round(mine.peak)}%`;
    pop?.firstElementChild?.replaceChildren(el("h2", { textContent: t("usageTitle").replace("{name}", name()) }), ...mine.windows.map(bar));
  }

  const name = () => (agent === "codex" ? "Codex" : "Claude");

  async function refresh(): Promise<void> {
    const res = await call("/api/usage");
    if (res.status !== 200) return;
    mine = usageFor((res.body as unknown as RemoteUsage).windows, agent);
    draw();
  }

  button.onclick = () => {
    if (pop) return close();
    pop = el("div", { className: "usage-pop" }, el("div"));
    pop.dataset.agent = agent;
    pop.onclick = (e) => {
      if (e.target === pop) close();
    };
    host.append(pop);
    draw();
    // The numbers move while a turn runs.
    void refresh();
  };
  return { button, refresh, close };
}
