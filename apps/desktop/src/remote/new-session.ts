/** The sheet behind the "+" button: pick an agent and a folder, the Mac opens the card. */
import { REMOTE_AGENTS, type RemoteAgent, type RemoteFolder } from "../shared/remote-core";
import { call } from "./api";
import { avatar, shortTime } from "./chat";
import { el, icon } from "./dom";
import { t } from "./strings";

/** Longer than the Mac waits for its board (30s), so its answer arrives. */
const CREATE_TIMEOUT_MS = 35_000;
let agent: RemoteAgent = "claude";
/** Fewer folders than this fit on the screen: no need to search. */
const SEARCH_FROM = 6;
const FOLDER = "M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";

export function newSessionSheet(onCreated: (cardId: string) => void): { node: HTMLElement; close: () => void } {
  const list = el("div", { className: "scroll folders" }, el("p", { className: "message", textContent: t("loading") }));
  const error = el("p", { className: "sheet-error", hidden: true });
  const agents = el(
    "div",
    { className: "agents" },
    ...REMOTE_AGENTS.map((name) => {
      const button = el(
        "button",
        { type: "button", className: name === agent ? "on" : "" },
        avatar(name),
        el("span", { textContent: name.charAt(0).toUpperCase() + name.slice(1) })
      );
      button.onclick = () => {
        agent = name;
        for (const b of agents.children) b.classList.toggle("on", b === button);
      };
      return button;
    })
  );
  const search = el("input", { type: "search", placeholder: t("searchFolders"), hidden: true });
  const panel = el("div", { className: "panel" }, el("h2", { textContent: t("newSession") }), agents, search, error, list);
  const node = el("div", { className: "sheet-back" }, panel);
  let closed = false;
  const close = () => {
    closed = true;
    node.remove();
  };
  node.onclick = (e) => {
    if (e.target === node) close();
  };

  async function create(folder: RemoteFolder): Promise<void> {
    panel.classList.add("busy");
    error.hidden = true;
    const res = await call("/api/create", { folder: folder.id, agent }, CREATE_TIMEOUT_MS);
    panel.classList.remove("busy");
    if (closed) return;
    if (res.status === 200 && typeof res.body.cardId === "string") {
      close();
      onCreated(res.body.cardId);
      return;
    }
    error.textContent = t("createFailed");
    error.hidden = false;
  }

  void call("/api/folders").then((res) => {
    const folders = (res.body.folders ?? []) as RemoteFolder[];
    const message = (key: "noFolders" | "noMatch" | "sendFailed") =>
      el("p", { className: "message", textContent: t(key) });
    // The Mac sends them most recently used first.
    const rows = folders.map((f) => ({
      text: `${f.parent}/${f.name}`.toLowerCase(),
      node: el(
        "button",
        { type: "button", className: "row", onclick: () => void create(f) },
        el("i", { className: "avatar doc" }, icon(FOLDER)),
        el(
          "span",
          {},
          el("span", { className: "head" }, el("b", { textContent: f.name }), f.at > 0 && el("time", { textContent: shortTime(new Date(f.at).toISOString()) })),
          el("small", { textContent: f.parent })
        )
      ),
    }));
    const show = () => {
      const query = search.value.trim().toLowerCase();
      const found = rows.filter((r) => r.text.includes(query)).map((r) => r.node);
      list.replaceChildren(...(found.length ? found : [message("noMatch")]));
    };
    search.oninput = show;
    search.hidden = folders.length < SEARCH_FROM;
    if (folders.length) show();
    else list.replaceChildren(message(res.status === 200 ? "noFolders" : "sendFailed"));
  });

  return { node, close };
}
