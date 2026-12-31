/** The sheet behind the "+" button: pick an agent and a folder, the Mac opens the card. */
import { REMOTE_AGENTS, type RemoteAgent, type RemoteFolder, type RemoteListing } from "../shared/remote-core";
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
  const bar = el("div", { className: "browse-bar", hidden: true });
  const panel = el("div", { className: "panel new-session" }, el("h2", { textContent: t("newSession") }), agents, bar, search, error, list);
  const node = el("div", { className: "sheet-back" }, panel);
  let closed = false;
  const close = () => {
    closed = true;
    node.remove();
  };
  node.onclick = (e) => {
    if (e.target === node) close();
  };

  async function create(target: { folder: string } | { path: string }): Promise<void> {
    panel.classList.add("busy");
    error.hidden = true;
    const res = await call("/api/create", { ...target, agent }, CREATE_TIMEOUT_MS);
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

  const message = (key: "noFolders" | "noMatch" | "sendFailed" | "emptyFolder" | "browseFailed" | "loading") =>
    el("p", { className: "message", textContent: t(key) });
  type Row = { text: string; node: HTMLElement };
  /** What the list shows now; the search box filters it. `pinned` stays. */
  let rows: Row[] = [];
  let pinned: HTMLElement[] = [];
  let empty: HTMLElement[] = [];
  const show = () => {
    const query = search.value.trim().toLowerCase();
    const found = rows.filter((r) => r.text.includes(query)).map((r) => r.node);
    list.replaceChildren(...pinned, ...(found.length ? found : rows.length ? [message("noMatch")] : empty));
  };
  search.oninput = show;
  const fill = (next: { rows: Row[]; pinned?: HTMLElement[]; empty: HTMLElement[] }) => {
    ({ rows, empty } = next);
    pinned = next.pinned ?? [];
    search.value = "";
    search.hidden = rows.length < SEARCH_FROM;
    list.scrollTop = 0;
    show();
  };
  const row = (name: string, onclick: () => void, detail?: string, at = 0) =>
    el(
      "button",
      { type: "button", className: "row", onclick },
      el("i", { className: "avatar doc" }, icon(FOLDER)),
      el(
        "span",
        {},
        el("span", { className: "head" }, el("b", { textContent: name }), at > 0 && el("time", { textContent: shortTime(new Date(at).toISOString()) })),
        detail && el("small", { textContent: detail })
      )
    );

  /** The folders the Mac already knows, loaded once. */
  let recent: Parameters<typeof fill>[0] | null = null;
  const showRecent = () => {
    waiting(false);
    bar.hidden = true;
    if (recent) fill(recent);
  };

  /** The folder on screen stays until the next one has arrived; taps wait with it. */
  const waiting = (on: boolean) => {
    bar.classList.toggle("waiting", on);
    list.classList.toggle("waiting", on);
  };

  /** Only the last folder asked for is shown, however slow the answers are. */
  let asked = 0;
  async function browse(path: string): Promise<void> {
    const mine = ++asked;
    const parts = path ? path.split("/") : [];
    const back = el("button", {
      type: "button",
      textContent: `‹ ${t("upFolder")}`,
      onclick: () => {
        if (parts.length) void browse(parts.slice(0, -1).join("/"));
        else {
          asked++;
          showRecent();
        }
      },
    });
    const start = el("button", { type: "button", className: "start", textContent: t("startHere"), disabled: true });
    start.onclick = () => void create({ path });
    error.hidden = true;
    waiting(true);
    const res = await call(`/api/browse?path=${encodeURIComponent(path)}`);
    if (closed || mine !== asked) return;
    waiting(false);
    bar.replaceChildren(back, el("b", { textContent: parts.at(-1) ?? t("homeFolder") }), start);
    bar.hidden = false;
    if (res.status !== 200) return fill({ rows: [], empty: [message("browseFailed")] });
    start.disabled = false;
    const { dirs } = res.body as RemoteListing;
    fill({
      rows: dirs.map((name) => ({
        text: name.toLowerCase(),
        node: row(name, () => void browse(path ? `${path}/${name}` : name)),
      })),
      empty: [message("emptyFolder")],
    });
  }

  void call("/api/folders").then((res) => {
    const folders = (res.body.folders ?? []) as RemoteFolder[];
    const more = row(t("browseFolders"), () => void browse(""));
    more.classList.add("browse");
    recent = {
      // The Mac sends them most recently used first.
      rows: folders.map((f) => ({
        text: `${f.parent}/${f.name}`.toLowerCase(),
        node: row(f.name, () => void create({ folder: f.id }), f.parent, f.at),
      })),
      pinned: res.status === 200 ? [more] : [],
      empty: [message(res.status === 200 ? "noFolders" : "sendFailed")],
    };
    if (bar.hidden) showRecent();
  });

  return { node, close };
}
