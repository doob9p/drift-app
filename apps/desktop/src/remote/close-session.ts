/** The question before a session is closed from the phone. */
import type { RemoteCard } from "../shared/remote-core";
import { call } from "./api";
import { el } from "./dom";
import { t } from "./strings";

export function closeSessionSheet(card: RemoteCard, busy: boolean): { node: HTMLElement; close: () => void } {
  const problem = el("p", { className: "sheet-error", role: "alert", hidden: true, textContent: t("closeFailed") });
  const yes = el("button", { type: "button", className: "danger", textContent: t("closeSession") });
  const no = el("button", { type: "button", textContent: t("cancel") });
  const panel = el(
    "div",
    { className: "panel ask" },
    el("h2", { textContent: t("closeTitle").replace("{name}", () => card.title) }),
    el("p", { textContent: t(busy ? "closeBusy" : "closeAsk") }),
    problem,
    yes,
    no
  );
  const node = el("div", { className: "sheet-back" }, panel);
  const close = () => node.remove();
  no.onclick = close;
  node.onclick = (e) => {
    if (e.target === node) close();
  };
  yes.onclick = async () => {
    panel.classList.add("busy");
    problem.hidden = true;
    const res = await call("/api/close", { card: card.cardId });
    panel.classList.remove("busy");
    // 404: it was closed on the Mac meanwhile.
    if (res.status === 200 || res.status === 404) close();
    else problem.hidden = false;
  };
  return { node, close };
}
