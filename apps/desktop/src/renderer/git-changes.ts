/**
 * Files tab segment (Files | Search | Changes). Changes: branch, staged / unstaged files with line counts,
 * a commit message box (with an AI draft) and Commit. Only shown for a local
 * folder inside a git repo.
 */
import type { DesktopApi } from "../../electron/preload";
import type { ChangeFile, GitChanges } from "../../electron/git-changes";
import type { WorkingTarget } from "./git-detail.js";
import { fileIconSvg, folderIconSvg } from "./file-icons.js";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";
import { mountSearch } from "./search-pane.js";

type Api = Pick<
  DesktopApi,
  | "readGitChanges"
  | "stageGitPaths"
  | "discardGitPaths"
  | "commitGitStaged"
  | "suggestGitMessage"
  | "searchFiles"
  | "resolveGitConflictFile"
  | "abortGitMerge"
  | "resolveGitConflictAI"
>;

type Mode = "files" | "search" | "changes";
const VIEW_KEY = "drift.gc.view";
const POLL_MS = 5000;

type Side = "staged" | "unstaged";
type Node = { name: string; path: string; dirs: Map<string, Node>; files: ChangeFile[] };

function baseName(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}
function dirName(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function buildTree(list: ChangeFile[]): Node {
  const root: Node = { name: "", path: "", dirs: new Map(), files: [] };
  for (const f of list) {
    let n = root;
    const parts = f.path.split("/");
    parts.pop();
    for (const part of parts) {
      let c = n.dirs.get(part);
      if (!c) {
        c = { name: part, path: n.path ? `${n.path}/${part}` : part, dirs: new Map(), files: [] };
        n.dirs.set(part, c);
      }
      n = c;
    }
    n.files.push(f);
  }
  return root;
}

/** `a/b/c` with no files of its own and one child folder shows as one row, like Cursor. */
function compact(n: Node): Node {
  while (!n.files.length && n.dirs.size === 1 && n.name) {
    const only = [...n.dirs.values()][0];
    n = { ...only, name: `${n.name}/${only.name}` };
  }
  return n;
}

function allFiles(n: Node): ChangeFile[] {
  return [...n.files, ...[...n.dirs.values()].flatMap(allFiles)];
}

export function mountGitChanges(deps: {
  api: Api;
  /** The Files tab's view section: holds the segment, the changes host and the files panel. */
  view: HTMLElement;
  filesPanel: HTMLElement;
  /** Local folder shown in the Files tab, or "" when it is not showing one. */
  getRoot: () => string;
  /** Show one file's diff in the right-hand Git drawer. */
  onOpenDiff: (w: WorkingTarget) => void;
  /** Close that diff when its file is committed or gone. */
  onCloseDiff: () => void;
  onOpenFile: (absPath: string, loc?: { line?: number; column?: number; length?: number }) => void;
}) {
  const { api, view, filesPanel } = deps;

  const seg = document.createElement("div");
  seg.className = "gc-seg hidden";
  seg.innerHTML = `
    <button type="button" data-mode="files">${escapeHtml(t("gc.files"))}</button>
    <button type="button" data-mode="search">${escapeHtml(t("gc.search"))}</button>
    <button type="button" data-mode="changes">${escapeHtml(t("gc.changes"))}<span class="gc-count hidden"></span></button>`;
  const host = document.createElement("div");
  host.className = "gc-host hidden";
  const searchHost = document.createElement("div");
  searchHost.className = "gc-host sr-host hidden";
  view.insertBefore(seg, filesPanel);
  view.appendChild(searchHost);
  view.appendChild(host);
  const search = mountSearch({
    api,
    host: searchHost,
    getRoot: deps.getRoot,
    onOpenFile: (p, loc) => deps.onOpenFile(p, loc),
  });

  let mode: Mode = "files";
  let rootSeen = "";
  let data: GitChanges = { repo: false };
  let message = "";
  let busy = false;
  let drafting = false;
  let open: { path: string; side: "staged" | "unstaged" } | null = null;
  let lastFetch = 0;
  let inflight = false;
  let lastSig = "";
  /** Height the message box was dragged or grew to; kept across redraws. */
  let msgHeight = 0;
  let view$: "list" | "tree" = "list";
  try {
    if (localStorage.getItem(VIEW_KEY) === "tree") view$ = "tree";
  } catch {
    /* 저장소 없음 */
  }
  /** Collapsed groups ("staged"), and collapsed folders ("staged:apps/desktop"). */
  const collapsed = new Set<string>();

  const files = (): ChangeFile[] => (data.repo ? data.files : []);
  const staged = () => files().filter((f) => f.staged);
  const unstaged = () => files().filter((f) => f.unstaged);
  const conflicts = () => files().filter((f) => f.conflict);
  const merging = () => (data.repo ? data.merge : undefined);
  const absPath = (rel: string) => `${(data.repo ? data.root : deps.getRoot()).replace(/[\\/]+$/, "")}/${rel}`;
  /** The merge whose message we already put in the box, so a later edit is not overwritten. */
  let mergeSeen: string | null = null;
  const total = () => files().length;

  /** Tint changed files and mark their folders in the Files tree (local pane only). */
  const localTree = filesPanel.querySelector<HTMLElement>('.files-pane[data-scope="local"] .files-tree');
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

  function decorate(): void {
    if (!localTree) return;
    const fileStatus = new Map<string, string>();
    const dirs = new Set<string>();
    const untrackedDirs: string[] = [];
    if (data.repo) {
      const root = norm(data.root);
      for (const f of data.files) {
        const sd = f.conflict ? { status: "!" } : (f.unstaged ?? f.staged);
        if (!sd) continue;
        const rel = norm(f.path);
        if (f.path.endsWith("/")) untrackedDirs.push(`${root}/${rel}/`);
        else fileStatus.set(`${root}/${rel}`, sd.status);
        const parts = rel.split("/");
        parts.pop();
        let acc = root;
        for (const part of parts) {
          acc += `/${part}`;
          dirs.add(acc);
        }
        if (f.path.endsWith("/")) dirs.add(`${root}/${rel}`);
      }
    }
    localTree.querySelectorAll<HTMLElement>(".fs-row[data-path]").forEach((row) => {
      const p = norm(row.dataset.path ?? "");
      let st: string | undefined;
      if (row.dataset.kind === "dir") st = dirs.has(p) ? "dir" : undefined;
      else st = fileStatus.get(p) ?? (untrackedDirs.some((d) => p.startsWith(d)) ? "U" : undefined);
      if (st) row.dataset.git = st;
      else delete row.dataset.git;
    });
  }
  if (localTree) new MutationObserver(decorate).observe(localTree, { childList: true, subtree: true });

  function apply(): void {
    decorate();
    const isRepo = data.repo;
    seg.classList.toggle("hidden", !rootSeen);
    if (!isRepo && mode === "changes") mode = "files";
    if (!rootSeen) mode = "files";
    const n = total();
    const count = seg.querySelector(".gc-count") as HTMLElement;
    count.textContent = String(n);
    count.classList.toggle("hidden", n === 0);
    seg.querySelector<HTMLElement>('[data-mode="changes"]')!.classList.toggle("hidden", !isRepo);
    seg.querySelectorAll<HTMLElement>("button").forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    filesPanel.classList.toggle("hidden", mode !== "files");
    searchHost.classList.toggle("hidden", mode !== "search");
    host.classList.toggle("hidden", !(mode === "changes" && isRepo));
    if (mode === "changes" && isRepo) render();
  }

  function fileRow(f: ChangeFile, side: Side, depth: number, showDir: boolean): string {
    const sd = f[side]!;
    const isOpen = open?.path === f.path && open.side === side;
    const act = side === "staged" ? "unstage" : "stage";
    const icon = side === "staged" ? icons.minus(13) : icons.plus(13);
    const tip = escapeHtml(t(side === "staged" ? "gc.unstage" : "gc.stage"));
    const openTip = escapeHtml(t("git.detail.open"));
    const dir = showDir ? dirName(f.path) : "";
    const discardTip = escapeHtml(t("gc.discard"));
    const discard =
      side === "unstaged"
        ? `<button type="button" class="icon ghost" data-act="discard" title="${discardTip}" aria-label="${discardTip}">${icons.undo(13)}</button>`
        : "";
    return `
      <div class="gc-file gc-s-${escapeHtml(sd.status)}${isOpen ? " is-open" : ""}" style="--gc-depth:${depth}" data-path="${escapeHtml(f.path)}" data-side="${side}" title="${escapeHtml(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)}">
        <span class="gc-ico">${fileIconSvg(baseName(f.path), 14)}</span>
        <span class="gc-nm"><span class="gc-base">${escapeHtml(baseName(f.path))}</span>${dir ? `<span class="gc-dir">${escapeHtml(dir)}</span>` : ""}</span>
        <span class="gc-acts">
          ${sd.status === "D" ? "" : `<button type="button" class="icon ghost" data-act="open-file" title="${openTip}" aria-label="${openTip}">${icons.externalLink(12)}</button>`}
          ${discard}
          <button type="button" class="icon ghost" data-act="${act}" title="${tip}" aria-label="${tip}">${icon}</button>
        </span>
        <span class="gc-st gc-${escapeHtml(sd.status)}">${escapeHtml(sd.status)}</span>
      </div>`;
  }

  function conflictRow(f: ChangeFile): string {
    const btn = (act: string, tip: string, inner: string) =>
      `<button type="button" class="icon ghost" data-act="${act}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${inner}</button>`;
    return `
      <div class="gc-file gc-cf-row gc-s-C" style="--gc-depth:0" data-path="${escapeHtml(f.path)}" data-conflict="1" title="${escapeHtml(f.path)}">
        <span class="gc-ico">${fileIconSvg(baseName(f.path), 14)}</span>
        <span class="gc-nm"><span class="gc-base">${escapeHtml(baseName(f.path))}</span><span class="gc-dir">${escapeHtml(dirName(f.path))}</span></span>
        <span class="gc-acts">
          ${btn("cf-current", t("gc.acceptCurrent"), icons.arrowLeft(13))}
          ${btn("cf-incoming", t("gc.acceptIncoming"), icons.arrowRight(13))}
          ${btn("open-file", t("git.detail.open"), icons.externalLink(12))}
          ${btn("cf-resolved", t("gc.markResolved"), icons.plus(13))}
        </span>
        <span class="gc-st gc-cf" title="${escapeHtml(f.conflict ?? "")}">!</span>
      </div>`;
  }

  function mergeGroup(list: ChangeFile[]): string {
    if (!list.length) return "";
    const off = collapsed.has("merge");
    return `
      <div class="gc-grp" data-group="merge">
        <span class="gc-chev${off ? " is-off" : ""}">${icons.chevronDown(11)}</span>
        <span class="gc-gt">${escapeHtml(t("gc.merge"))}</span>
        <span class="gc-badge gc-badge-cf">${list.length}</span>
      </div>${off ? "" : list.map(conflictRow).join("")}`;
  }

  function treeRows(n: Node, side: Side, depth: number): string {
    const rows: string[] = [];
    const dirs = [...n.dirs.values()].map(compact).sort((a, b) => a.name.localeCompare(b.name));
    for (const d of dirs) {
      const key = `${side}:${d.path}`;
      const off = collapsed.has(key);
      const tip = escapeHtml(t(side === "staged" ? "gc.unstage" : "gc.stage"));
      const discardTip = escapeHtml(t("gc.discard"));
      const discard =
        side === "unstaged"
          ? `<button type="button" class="icon ghost" data-act="discard-dir" title="${discardTip}" aria-label="${discardTip}">${icons.undo(13)}</button>`
          : "";
      rows.push(`
        <div class="gc-dirrow" style="--gc-depth:${depth}" data-dir="${escapeHtml(d.path)}" data-side="${side}">
          <span class="gc-chev${off ? " is-off" : ""}">${icons.chevronDown(11)}</span>
          <span class="gc-ico">${folderIconSvg(baseName(d.path), !off, 14)}</span>
          <span class="gc-nm"><span class="gc-base">${escapeHtml(d.name)}</span></span>
          <span class="gc-acts">${discard}<button type="button" class="icon ghost" data-act="${side === "staged" ? "unstage-dir" : "stage-dir"}" title="${tip}" aria-label="${tip}">${side === "staged" ? icons.minus(13) : icons.plus(13)}</button></span>
        </div>`);
      if (!off) rows.push(treeRows(d, side, depth + 1));
    }
    for (const f of n.files.sort((a, b) => baseName(a.path).localeCompare(baseName(b.path)))) rows.push(fileRow(f, side, depth, false));
    return rows.join("");
  }

  function group(side: Side, list: ChangeFile[]): string {
    if (!list.length) return "";
    const bulk = side === "staged" ? "unstage-all" : "stage-all";
    const bulkIcon = side === "staged" ? icons.minus(13) : icons.plus(13);
    const tip = escapeHtml(t(side === "staged" ? "gc.unstageAll" : "gc.stageAll"));
    const off = collapsed.has(side);
    const discardTip = escapeHtml(t("gc.discardAll"));
    const discard =
      side === "unstaged"
        ? `<button type="button" class="icon ghost" data-act="discard-all" title="${discardTip}" aria-label="${discardTip}">${icons.undo(13)}</button>`
        : "";
    const body = off
      ? ""
      : view$ === "tree"
        ? treeRows(buildTree(list), side, 0)
        : list.map((f) => fileRow(f, side, 0, true)).join("");
    return `
      <div class="gc-grp" data-group="${side}">
        <span class="gc-chev${off ? " is-off" : ""}">${icons.chevronDown(11)}</span>
        <span class="gc-gt">${escapeHtml(t(side === "staged" ? "gc.staged" : "gc.unstaged"))}</span>
        <span class="gc-acts">${discard}<button type="button" class="icon ghost" data-act="${bulk}" title="${tip}" aria-label="${tip}">${bulkIcon}</button></span>
        <span class="gc-badge">${list.length}</span>
      </div>${body}`;
  }

  function render(): void {
    if (!data.repo) return;
    const st = staged();
    const mg = merging();
    const left = conflicts().length;
    // Finishing a merge needs no staged file of its own: taking one side can leave nothing to stage.
    const canCommit = !busy && message.trim().length > 0 && (mg ? left === 0 : st.length > 0);
    const branch = data.branch ?? "HEAD";
    const keepFocus = document.activeElement === host.querySelector(".gc-msg");
    const selStart = (host.querySelector(".gc-msg") as HTMLTextAreaElement | null)?.selectionStart;
    host.innerHTML = `
      <div class="gc-bar">
        <span class="gc-branch" title="${escapeHtml(branch)}">${icons.gitBranch(11)}<span>${escapeHtml(branch)}</span></span>
        ${mg && left ? `<span class="gc-left" title="${escapeHtml(t("gc.mergeLeft", { n: String(left) }))}">${escapeHtml(t("gc.mergeLeft", { n: String(left) }))}</span>` : ""}
        <span class="gc-sp"></span>
        ${mg ? `<button type="button" class="icon ghost" data-act="merge-abort" title="${escapeHtml(t("gc.mergeAbort"))}" aria-label="${escapeHtml(t("gc.mergeAbort"))}">${icons.undo(13)}</button>` : ""}
        <button type="button" class="icon ghost${view$ === "tree" ? " is-on" : ""}" data-act="view" aria-pressed="${view$ === "tree"}" title="${escapeHtml(t("gc.viewTree"))}" aria-label="${escapeHtml(t("gc.viewTree"))}">${icons.folderTree(13)}</button>
        <button type="button" class="icon ghost" data-act="refresh" title="${escapeHtml(t("files.refresh"))}" aria-label="${escapeHtml(t("files.refresh"))}">${icons.refresh(13)}</button>
      </div>
      <div class="gc-msgwrap">
        <textarea class="gc-msg" rows="3"${msgHeight ? ` style="height:${msgHeight}px"` : ""} placeholder="${escapeHtml(t("gc.placeholder"))}" spellcheck="false">${escapeHtml(message)}</textarea>
        <button type="button" class="icon ghost gc-spark${drafting ? " is-busy" : ""}" data-act="draft" title="${escapeHtml(t("gc.draft"))}" aria-label="${escapeHtml(t("gc.draft"))}" ${st.length && !drafting ? "" : "disabled"}>${icons.sparkles(14)}</button>
      </div>
      <button type="button" class="gc-commit" data-act="commit" ${canCommit ? "" : "disabled"}>${icons.check(14)}<span>${escapeHtml(t(mg ? "gc.continue" : "gc.commit"))}</span></button>
      <div class="gc-list">
        ${total() ? mergeGroup(conflicts()) + group("staged", st) + group("unstaged", unstaged()) : `<div class="gc-empty">${escapeHtml(t("gc.clean"))}</div>`}
      </div>`;
    if (keepFocus) {
      const ta = host.querySelector(".gc-msg") as HTMLTextAreaElement;
      ta.focus();
      if (selStart != null) ta.setSelectionRange(selStart, selStart);
    }
  }

  async function refresh(): Promise<void> {
    if (inflight) return;
    const root = deps.getRoot();
    rootSeen = root;
    if (!root) {
      data = { repo: false };
      lastSig = "";
      apply();
      return;
    }
    inflight = true;
    try {
      const next = await api.readGitChanges({ repo: root });
      if (deps.getRoot() !== root) return;
      const sig = JSON.stringify(next);
      const changed = sig !== lastSig;
      lastSig = sig;
      const modeBefore = mode;
      data = next;
      lastFetch = Date.now();
      if (next.repo && next.merge) {
        const key = next.merge.head ?? "merge";
        if (mergeSeen !== key) {
          mergeSeen = key;
          if (!message.trim()) message = next.merge.message;
        }
      } else mergeSeen = null;
      if (next.repo) {
        const still = files().some((f) => open && f.path === open.path && f[open.side]);
        if (open && !still) {
          open = null;
          deps.onCloseDiff();
        }
      }
      // Only redraw when something changed, so typing and an open diff are left alone.
      if (changed || mode !== modeBefore) apply();
    } finally {
      inflight = false;
    }
  }

  async function run(
    act: () => Promise<{ ok: true } | { error: string } | unknown>,
    follow?: { path: string; side: "staged" | "unstaged" }
  ): Promise<void> {
    const res = (await act()) as { error?: string } | undefined;
    if (res && typeof res === "object" && "error" in res && res.error)
      showToast(res.error === "conflict_markers" ? t("gc.hasMarkers") : res.error, "error");
    await refresh();
    // The file we were looking at moved to the other side: keep its diff up.
    if (follow && open?.path === follow.path) openDiff(follow.path, follow.side);
  }

  function openDiff(path: string, side: "staged" | "unstaged"): void {
    const f = files().find((x) => x.path === path);
    const sd = f?.[side];
    if (!f || !sd || !data.repo) return;
    open = { path, side };
    deps.onOpenDiff({
      repo: data.root,
      path,
      side,
      untracked: sd.status === "U",
      status: sd.status,
      add: sd.add,
      del: sd.del,
      binary: sd.binary,
    });
    render();
  }

  async function commit(): Promise<void> {
    const root = deps.getRoot();
    if (!root || busy || !message.trim()) return;
    if (merging() ? conflicts().length > 0 : !staged().length) return;
    busy = true;
    render();
    const res = await api.commitGitStaged({ repo: root, message });
    busy = false;
    if ("error" in res) {
      showToast(t("gc.commitFailed"), "error", { detail: res.error });
    } else {
      message = "";
      open = null;
      deps.onCloseDiff();
      showToast(t("gc.committed", { hash: res.hash }), "ok");
    }
    await refresh();
  }

  async function draft(): Promise<void> {
    const root = deps.getRoot();
    if (!root || drafting) return;
    drafting = true;
    render();
    const res = await api.suggestGitMessage({ repo: root });
    drafting = false;
    if ("error" in res) {
      const key = res.error === "claude_not_found" ? "gc.noClaude" : res.error === "no_staged" ? "gc.nothingStaged" : "gc.draftFailed";
      showToast(t(key), "error");
    } else {
      message = res.message;
    }
    render();
  }

  host.addEventListener("input", (e) => {
    const ta = e.target as HTMLElement;
    if (!ta.classList.contains("gc-msg")) return;
    const box = ta as HTMLTextAreaElement;
    message = box.value;
    // Longer text grows the box (up to the CSS max); dragging the corner sets it by hand.
    if (box.scrollHeight > box.clientHeight) {
      box.style.height = `${box.scrollHeight + 2}px`;
      msgHeight = box.offsetHeight;
    }
    const btn = host.querySelector<HTMLButtonElement>(".gc-commit");
    if (btn) btn.disabled = busy || !message.trim() || (merging() ? conflicts().length > 0 : !staged().length);
  });
  host.addEventListener("pointerup", () => {
    const box = host.querySelector<HTMLTextAreaElement>(".gc-msg");
    if (box && box.offsetHeight) msgHeight = box.offsetHeight;
  });
  host.addEventListener("keydown", (e) => {
    const ta = e.target as HTMLElement;
    if (ta.classList.contains("gc-msg") && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void commit();
    }
  });
  host.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLElement>("[data-act]");
    const row = target.closest<HTMLElement>(".gc-file");
    const dirRow = target.closest<HTMLElement>(".gc-dirrow");
    const grp = target.closest<HTMLElement>(".gc-grp");
    const root = deps.getRoot();
    if (btn && !(btn as HTMLButtonElement).disabled) {
      const act = btn.dataset.act;
      const path = row?.dataset.path;
      if (act === "refresh") void refresh();
      else if (act === "view") {
        view$ = view$ === "tree" ? "list" : "tree";
        try {
          localStorage.setItem(VIEW_KEY, view$);
        } catch {
          /* 저장소 없음 */
        }
        render();
      } else if (act === "open-file" && path) deps.onOpenFile(`${root.replace(/[\\/]+$/, "")}/${path}`);
      else if ((act === "stage-dir" || act === "unstage-dir") && dirRow) {
        const side = dirRow.dataset.side as Side;
        const prefix = dirRow.dataset.dir + "/";
        const paths = files().filter((f) => f[side] && f.path.startsWith(prefix)).map((f) => f.path);
        if (paths.length) void run(() => api.stageGitPaths({ repo: root, paths, unstage: act === "unstage-dir" }));
      }
      else if (act === "discard-dir" && dirRow) {
        const prefix = dirRow.dataset.dir + "/";
        const paths = unstaged().filter((f) => f.path.startsWith(prefix)).map((f) => f.path);
        const name = baseName(dirRow.dataset.dir ?? "");
        if (paths.length && window.confirm(t("gc.discardDirAsk", { n: String(paths.length), name })))
          void run(() => api.discardGitPaths({ repo: root, paths }));
      }
      else if (act === "discard" && path) {
        const f = files().find((x) => x.path === path);
        const name = baseName(path.replace(/\/$/, ""));
        const ask = f?.unstaged?.status === "U" ? "gc.discardDeleteAsk" : "gc.discardAsk";
        if (window.confirm(t(ask, { name }))) void run(() => api.discardGitPaths({ repo: root, paths: [path] }));
      }
      else if (act === "discard-all") {
        const paths = unstaged().map((f) => f.path);
        if (paths.length && window.confirm(t("gc.discardAllAsk", { n: String(paths.length) })))
          void run(() => api.discardGitPaths({ repo: root, paths }));
      }
      else if (act === "commit") void commit();
      else if (act === "cf-current" && path) void run(() => api.resolveGitConflictFile({ repo: root, path, side: "current" }));
      else if (act === "cf-incoming" && path) void run(() => api.resolveGitConflictFile({ repo: root, path, side: "incoming" }));
      else if (act === "cf-resolved" && path) void run(() => api.stageGitPaths({ repo: root, paths: [path] }));
      else if (act === "merge-abort") {
        if (window.confirm(t("gc.mergeAbortAsk"))) {
          message = "";
          void run(() => api.abortGitMerge({ repo: root }));
        }
      }
      else if (act === "draft") void draft();
      else if (act === "stage" && path) void run(() => api.stageGitPaths({ repo: root, paths: [path] }), { path, side: "staged" });
      else if (act === "unstage" && path) void run(() => api.stageGitPaths({ repo: root, paths: [path], unstage: true }), { path, side: "unstaged" });
      else if (act === "stage-all") void run(() => api.stageGitPaths({ repo: root, paths: unstaged().map((f) => f.path) }));
      else if (act === "unstage-all")
        void run(() => api.stageGitPaths({ repo: root, paths: staged().map((f) => f.path), unstage: true }));
      return;
    }
    if (dirRow) {
      const key = `${dirRow.dataset.side}:${dirRow.dataset.dir}`;
      if (!collapsed.delete(key)) collapsed.add(key);
      render();
      return;
    }
    if (grp) {
      const key = grp.dataset.group!;
      if (!collapsed.delete(key)) collapsed.add(key);
      render();
      return;
    }
    if (row?.dataset.conflict) {
      deps.onOpenFile(absPath(row.dataset.path!));
      return;
    }
    if (row) openDiff(row.dataset.path!, row.dataset.side as "staged" | "unstaged");
  });
  seg.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-mode]");
    if (!b) return;
    mode = b.dataset.mode as Mode;
    apply();
    if (mode === "search") search.focus();
    void refresh();
  });

  // Follow the Files tab's folder and pick up commits made elsewhere.
  setInterval(() => {
    if (document.hidden || view.classList.contains("hidden")) return;
    const root = deps.getRoot();
    if (root !== rootSeen) {
      // A different folder opens on Files; Changes only shows its count.
      mode = "files";
      open = null;
      message = "";
      search.reset();
      apply();
      void refresh();
    } else if (Date.now() - lastFetch >= POLL_MS) void refresh();
  }, 1200);

  /** Open the Search view (⌘⇧F). Needs a local folder on the Files tab. */
  function showSearch(folder?: string): void {
    if (!deps.getRoot()) return;
    rootSeen = deps.getRoot();
    mode = "search";
    apply();
    search.setScope(folder ?? "");
    search.focus();
  }

  /** Ask Claude to merge one conflict block of `abs`, a file inside this repo. */
  async function resolveWithAI(
    abs: string,
    p: { currentLabel: string; incomingLabel: string; current: string; incoming: string; before: string; after: string }
  ): Promise<{ text: string } | { error: string }> {
    if (!data.repo) return { error: "not_repo" };
    const root = norm(data.root);
    const file = norm(abs);
    if (!file.startsWith(`${root}/`)) return { error: "not_repo" };
    return api.resolveGitConflictAI({ repo: data.root, path: file.slice(root.length + 1), ...p });
  }

  return { refresh, showSearch, resolveWithAI };
}

export type GitChangesController = ReturnType<typeof mountGitChanges>;
