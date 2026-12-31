/** The permission mode in a Claude card's header, and the sheet that changes it. */
import { REMOTE_MODES, isRemoteMode, type RemoteMode } from "../shared/remote-core";
import { call } from "./api";
import { el } from "./dom";
import { t, type StringKey } from "./strings";

/** Longer than the Mac can take to step through the whole cycle. */
const SET_TIMEOUT_MS = 15_000;
const LABELS: Record<RemoteMode, [StringKey, StringKey]> = {
  default: ["modeDefault", "modeDefaultTip"],
  acceptEdits: ["modeAcceptEdits", "modeAcceptEditsTip"],
  plan: ["modePlan", "modePlanTip"],
  auto: ["modeAuto", "modeAutoTip"],
};

/**
 * `area` is the header's title block: tapping it opens the sheet once the Mac
 * has told the mode. `label` sits after the status line.
 */
export function modeControl(cardId: string, area: HTMLElement, host: HTMLElement, fail: (text: string) => void) {
  const label = el("span", { className: "mode", hidden: true });
  let mode: RemoteMode | null = null;
  let sheet: HTMLElement | null = null;

  function show(next: unknown): void {
    mode = isRemoteMode(next) ? next : null;
    label.hidden = !mode;
    if (mode) label.textContent = `· ${t(LABELS[mode][0])} ▾`;
    area.classList.toggle("tappable", !!mode);
  }

  async function refresh(): Promise<void> {
    const res = await call(`/api/mode?card=${encodeURIComponent(cardId)}`);
    if (res.status === 200) show(res.body.mode);
  }

  function close(): void {
    sheet?.remove();
    sheet = null;
  }

  async function pick(next: RemoteMode): Promise<void> {
    close();
    if (next === mode) return;
    const res = await call("/api/mode", { card: cardId, mode: next }, SET_TIMEOUT_MS);
    if (res.status !== 200) fail(t(res.status === 409 && res.body.error !== "unchanged" ? "awaiting" : "modeFailed"));
    await refresh();
  }

  function open(): void {
    if (!mode || sheet) return;
    const rows = REMOTE_MODES.map((id) =>
      el(
        "button",
        { type: "button", className: id === mode ? "row on" : "row", onclick: () => void pick(id) },
        el("strong", { textContent: t(LABELS[id][0]) }),
        el("small", { textContent: t(LABELS[id][1]) })
      )
    );
    sheet = el(
      "div",
      { className: "sheet-back" },
      el("div", { className: "panel modes" }, el("h2", { textContent: t("modeTitle") }), ...rows)
    );
    sheet.onclick = (e) => {
      if (e.target === sheet) close();
    };
    host.append(sheet);
    // It may have been changed on the Mac since it was read.
    void refresh().then(() => {
      rows.forEach((row, i) => row.classList.toggle("on", REMOTE_MODES[i] === mode));
    });
  }

  area.addEventListener("click", open);
  return { label, refresh, close };
}
