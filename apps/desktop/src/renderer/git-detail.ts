/**
 * Detail panel under the Git drawer's graph: one commit's message, changed
 * files with line counts, the diff of the picked file, and — for commits a
 * Claude co-authored — the conversation that made it.
 */
import type { DesktopApi } from "../../electron/preload";
import type { CommitDetail, CommitFile, CommitSession } from "../../electron/git-commit";
import { copyText } from "./clipboard.js";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { highlightLinesHtml } from "./artifact-preview.js";
import { getLocale, t } from "./i18n.js";

type Api = Pick<DesktopApi, "readGitCommit" | "readGitFileDiff" | "findGitCommitSession" | "readGitChangeDiff">;

/** One file of the working tree (not a commit): shown with its diff in the same panel. */
export type WorkingTarget = {
  repo: string;
  path: string;
  side: "staged" | "unstaged";
  untracked: boolean;
  status: string;
  add: number;
  del: number;
  binary: boolean;
};

export type DetailTarget = {
  repo: string;
  hash: string;
  subject: string;
  at: number;
  claude: boolean;
  /** Repo root and worktree paths, where the commit's conversation may live. */
  paths: string[];
};

export type DetailDeps = {
  api: Api;
  host: HTMLElement;
  /** Board card running this Claude session, if any (for its title). */
  cardForSession: (sessionId: string) => { cardId: string; title: string } | undefined;
  openSession: (s: CommitSession) => void;
  openFile: (absPath: string) => void;
  onClose: () => void;
  /** The X of an uncommitted file's diff: nothing else is showing, so close the drawer. */
  onCloseWorking?: () => void;
};

const DIFF_LINES = 600;
const SPLIT_KEY = "drift.git.detailHeight";
const MIN_H = 140;

const ASTERISK = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>`;

function joinPath(root: string, rel: string): string {
  return `${root.replace(/[\\/]+$/, "")}/${rel}`;
}

function fileNameHtml(p: string): string {
  const i = p.lastIndexOf("/");
  if (i < 0) return `<span class="git-file-base">${escapeHtml(p)}</span>`;
  return `<span class="git-file-dir">${escapeHtml(p.slice(0, i + 1))}</span><span class="git-file-base">${escapeHtml(p.slice(i + 1))}</span>`;
}

/** Unified diff → colored lines, without the file header git prints first. */
export type DiffLine = { kind: "add" | "del" | "hunk" | "ctx"; text: string; html?: string };

export function diffLines(diff: string, max = DIFF_LINES): { lines: DiffLine[]; more: number } {
  const all = diff.split("\n");
  const out: DiffLine[] = [];
  let body = false;
  for (const line of all) {
    if (!body) {
      if (line.startsWith("@@")) body = true;
      else continue;
    }
    if (line.startsWith("diff --git ")) {
      body = false;
      continue;
    }
    if (line === "\\ No newline at end of file") continue;
    const kind = line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx";
    out.push({ kind, text: line });
  }
  while (out.length && out[out.length - 1].kind === "ctx" && !out[out.length - 1].text) out.pop();
  return { lines: out.slice(0, max), more: Math.max(0, out.length - max) };
}

export type SplitCell = { no: number; text: string; kind: "ctx" | "add" | "del"; html?: string } | null;
export type SplitRow = { hunk: string } | { left: SplitCell; right: SplitCell };

/** Unified diff lines → before/after rows with line numbers. A run of removed lines pairs with the added lines that follow it. */
export function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let oldNo = 0;
  let newNo = 0;
  let dels: Array<{ no: number; text: string; html?: string }> = [];
  let adds: Array<{ no: number; text: string; html?: string }> = [];
  const flush = () => {
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i++) {
      const d = dels[i];
      const a = adds[i];
      rows.push({
        left: d ? { no: d.no, text: d.text, kind: "del", html: d.html } : null,
        right: a ? { no: a.no, text: a.text, kind: "add", html: a.html } : null,
      });
    }
    dels = [];
    adds = [];
  };
  for (const l of lines) {
    if (l.kind === "hunk") {
      flush();
      const m = l.text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
      oldNo = m ? Number(m[1]) : 0;
      newNo = m ? Number(m[2]) : 0;
      rows.push({ hunk: l.text });
    } else if (l.kind === "del") {
      dels.push({ no: oldNo++, text: l.text.slice(1), html: l.html });
    } else if (l.kind === "add") {
      adds.push({ no: newNo++, text: l.text.slice(1), html: l.html });
    } else {
      flush();
      const text = l.text.slice(1);
      rows.push({
        left: { no: oldNo++, text, kind: "ctx", html: l.html },
        right: { no: newNo++, text, kind: "ctx", html: l.html },
      });
    }
  }
  flush();
  return rows;
}

export function mountGitDetail(deps: DetailDeps) {
  const { api, host } = deps;
  const split = document.createElement("div");
  split.className = "git-split hidden";
  split.setAttribute("role", "separator");
  split.setAttribute("aria-orientation", "horizontal");
  split.setAttribute("aria-label", t("git.detail.resize"));
  const panel = document.createElement("section");
  panel.className = "git-detail hidden";
  panel.setAttribute("aria-label", t("git.detail"));
  host.append(split, panel);

  let target: DetailTarget | null = null;
  let detail: CommitDetail | null = null;
  let seq = 0;

  try {
    const h = Number(localStorage.getItem(SPLIT_KEY));
    if (h >= MIN_H) panel.style.height = `${h}px`;
  } catch {
    /* 저장소 없음 */
  }

  const isOpen = () => !panel.classList.contains("hidden");

  function setOpen(on: boolean): void {
    panel.classList.toggle("hidden", !on);
    split.classList.toggle("hidden", !on);
    if (!on) panel.classList.remove("is-working");
  }

  function renderSession(s: CommitSession | null | "loading"): void {
    const box = panel.querySelector<HTMLElement>("[data-session]");
    if (!box) return;
    if (s === "loading") {
      box.innerHTML = `<div class="git-session is-loading">${ASTERISK}<span>${escapeHtml(t("git.session.finding"))}</span></div>`;
      return;
    }
    if (!s) {
      box.innerHTML = "";
      return;
    }
    const card = deps.cardForSession(s.sessionId);
    const name = card?.title || t("git.session.untitled");
    const quote = s.request || s.title;
    box.innerHTML = `<button type="button" class="git-session" data-session-open>
      <span class="git-session-head">${ASTERISK}<span class="git-session-name">${escapeHtml(
        card ? t("git.session.card", { name }) : t("git.session.past")
      )}</span><span class="git-session-go">${escapeHtml(t(card ? "git.session.focus" : "git.session.resume"))}${icons.chevronRight(11)}</span></span>
      ${quote ? `<span class="git-session-quote">“${escapeHtml(quote)}”</span>` : ""}
    </button>`;
    box.querySelector("[data-session-open]")!.addEventListener("click", () => deps.openSession(s));
  }

  /** Last diff drawn, so it can be redrawn when the panel is resized across the split threshold. */
  let lastDiff: { text: string | null; opts: { truncated?: boolean; error?: boolean; binary?: boolean } } | null = null;
  let wide = false;
  const SPLIT_ON = 760;
  const SPLIT_OFF = 720;

  function splitCell(c: SplitCell, side: "l" | "r"): string {
    if (!c) return `<span class="gsr-ln"></span><span class="gsr-tx is-empty"></span>`;
    return `<span class="gsr-ln is-${c.kind}">${c.no}</span><span class="gsr-tx is-${c.kind}">${c.html ?? (escapeHtml(c.text) || " ")}</span>`;
  }

  /** File the diff on screen belongs to; picks the syntax colors. */
  let diffPath = "";

  /** Color each hunk's before/after text with the file's grammar, like the editor does. Context lines take the after side. */
  async function highlightDiff(lines: DiffLine[], path: string): Promise<boolean> {
    let done = false;
    let start = 0;
    while (start < lines.length) {
      let end = start + 1;
      while (end < lines.length && lines[end].kind !== "hunk") end++;
      const body = lines.slice(start, end).filter((l) => l.kind !== "hunk");
      const oldSide = body.filter((l) => l.kind !== "add");
      const newSide = body.filter((l) => l.kind !== "del");
      const [o, n] = await Promise.all([
        highlightLinesHtml(path, oldSide.map((l) => l.text.slice(1))),
        highlightLinesHtml(path, newSide.map((l) => l.text.slice(1))),
      ]);
      if (o) oldSide.forEach((l, i) => (l.html = o[i] || " "));
      if (n) newSide.forEach((l, i) => (l.html = n[i] || " "));
      if (o || n) done = true;
      start = end;
    }
    return done;
  }

  function renderDiff(text: string | null, opts: { truncated?: boolean; error?: boolean; binary?: boolean } = {}): void {
    lastDiff = { text, opts };
    const pre = panel.querySelector<HTMLElement>("[data-diff]");
    if (!pre) return;
    pre.classList.remove("is-split");
    if (opts.binary) {
      pre.innerHTML = `<span class="git-diff-note">${escapeHtml(t("git.diff.binary"))}</span>`;
      return;
    }
    if (opts.error || text == null) {
      pre.innerHTML = `<span class="git-diff-note">${escapeHtml(t(opts.error ? "git.diff.error" : "git.loading"))}</span>`;
      return;
    }
    const { lines, more } = diffLines(text);
    if (!lines.length) {
      pre.innerHTML = `<span class="git-diff-note">${escapeHtml(t("git.diff.empty"))}</span>`;
      return;
    }
    const note =
      more || opts.truncated ? `<span class="git-diff-note">${escapeHtml(t("git.diff.more", { n: String(more) }))}</span>` : "";
    const draw = (): void => {
    if (wide) {
      pre.classList.add("is-split");
      pre.innerHTML =
        splitRows(lines)
          .map((r) =>
            "hunk" in r
              ? `<div class="gsr gsr-hunk">${escapeHtml(r.hunk)}</div>`
              : `<div class="gsr">${splitCell(r.left, "l")}${splitCell(r.right, "r")}</div>`
          )
          .join("") + note;
      return;
    }
    pre.innerHTML =
      lines
        .map((l) =>
          l.html != null
            ? `<span class="git-diff-line is-${l.kind}">${escapeHtml(l.text[0] ?? "")}${l.html}</span>`
            : `<span class="git-diff-line is-${l.kind}">${escapeHtml(l.text) || " "}</span>`
        )
        .join("") + note;
    };
    draw();
    const path = diffPath;
    if (path) {
      void highlightDiff(lines, path).then((ok) => {
        if (ok && lastDiff?.text === text) draw();
      });
    }
  }

  // Wide drawer: before and after side by side, like an editor's diff. Narrow: one column.
  new ResizeObserver(() => {
    const w = panel.clientWidth;
    if (!w) return;
    const next = wide ? w >= SPLIT_OFF : w >= SPLIT_ON;
    if (next === wide) return;
    wide = next;
    if (lastDiff) renderDiff(lastDiff.text, lastDiff.opts);
  }).observe(panel);

  async function loadDiff(f: CommitFile): Promise<void> {
    if (!target || !detail) return;
    if (f.binary) {
      renderDiff(null, { binary: true });
      return;
    }
    const my = seq;
    diffPath = f.path;
    renderDiff(null);
    const res = await api.readGitFileDiff({ repo: target.repo, hash: detail.hash, path: f.path, oldPath: f.oldPath });
    if (my !== seq) return;
    if ("error" in res) renderDiff(null, { error: true });
    else renderDiff(res.diff, { truncated: res.truncated });
  }

  function pickFile(i: number): void {
    if (!detail?.files[i]) return;
    panel.querySelectorAll<HTMLElement>("[data-pick]").forEach((el) => {
      const on = Number(el.dataset.pick) === i;
      el.closest(".git-file")?.classList.toggle("is-active", on);
      el.setAttribute("aria-pressed", String(on));
    });
    void loadDiff(detail.files[i]);
  }

  function render(): void {
    if (!target) return;
    const d = detail;
    const loc = getLocale() === "ko" ? "ko-KR" : "en-US";
    const when = new Date(d?.at ?? target.at).toLocaleString(loc, { dateStyle: "medium", timeStyle: "short" });
    const short = (d?.hash ?? target.hash).slice(0, 7);
    const files = d?.files ?? [];
    const totalAdd = files.reduce((n, f) => n + f.add, 0);
    const totalDel = files.reduce((n, f) => n + f.del, 0);
    panel.innerHTML = `
      <div class="git-detail-head">
        <h3 class="git-detail-subject">${escapeHtml(d?.subject ?? target.subject)}</h3>
        <button type="button" class="icon ghost" data-detail-close aria-label="${escapeHtml(t("git.detail.close"))}" title="${escapeHtml(
          t("git.detail.close")
        )}">${icons.close(13)}</button>
      </div>
      <div class="git-detail-meta">
        <button type="button" class="git-hash" data-copy title="${escapeHtml(t("git.detail.copy"))}">${short}</button>
        ${d ? `<span>${escapeHtml(d.author)}</span>` : ""}
        <span>${escapeHtml(when)}</span>
      </div>
      <div data-session></div>
      ${d?.body ? `<p class="git-detail-body">${escapeHtml(d.body)}</p>` : ""}
      ${
        d
          ? `<div class="git-files-head"><span>${escapeHtml(t("git.detail.files", { n: String(files.length) }))}</span><span class="git-add">+${totalAdd}</span><span class="git-del">−${totalDel}</span></div>
      <div class="git-files">${files
        .map(
          (f, i) => `<div class="git-file" data-file="${i}"><button type="button" class="git-file-pick" data-pick="${i}" aria-pressed="false" title="${escapeHtml(
            f.oldPath ? `${f.oldPath} → ${f.path}` : f.path
          )}"><span class="git-file-st st-${escapeHtml(f.status)}">${escapeHtml(f.status)}</span><span class="git-file-name">${fileNameHtml(
            f.path
          )}</span>${f.binary ? "" : `<span class="git-add">+${f.add}</span><span class="git-del">−${f.del}</span>`}</button>${
            f.status === "D"
              ? ""
              : `<button type="button" class="icon ghost git-file-open" data-open="${i}" aria-label="${escapeHtml(t("git.detail.open"))}" title="${escapeHtml(t("git.detail.open"))}">${icons.externalLink(12)}</button>`
          }</div>`
        )
        .join("")}</div>
      <pre class="git-diff" data-diff></pre>`
          : `<div class="git-diff-note">${escapeHtml(t("git.loading"))}</div>`
      }`;
    panel.querySelector("[data-detail-close]")!.addEventListener("click", () => {
      close();
      deps.onClose();
    });
    panel.querySelector("[data-copy]")!.addEventListener("click", () => {
      if (d) void copyText(d.hash);
    });
  }

  panel.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const open = el.closest<HTMLElement>("[data-open]");
    if (open && detail && target) {
      const f = detail.files[Number(open.dataset.open)];
      if (f) deps.openFile(joinPath(target.repo, f.path));
      return;
    }
    const pick = el.closest<HTMLElement>("[data-pick]");
    if (pick) pickFile(Number(pick.dataset.pick));
  });

  async function showWorking(w: WorkingTarget): Promise<void> {
    const my = ++seq;
    target = null;
    detail = null;
    setOpen(true);
    panel.classList.add("is-working");
    const sideLabel = t(w.side === "staged" ? "gc.staged" : "gc.unstaged");
    panel.innerHTML = `
      <div class="git-detail-head">
        <h3 class="git-detail-subject">${fileNameHtml(w.path)}</h3>
        <button type="button" class="icon ghost" data-open-working aria-label="${escapeHtml(t("git.detail.open"))}" title="${escapeHtml(t("git.detail.open"))}" ${
          w.status === "D" ? "disabled" : ""
        }>${icons.externalLink(13)}</button>
        <button type="button" class="icon ghost" data-detail-close aria-label="${escapeHtml(t("git.detail.close"))}" title="${escapeHtml(
          t("git.detail.close")
        )}">${icons.close(13)}</button>
      </div>
      <div class="git-detail-meta">
        <span class="git-file-st st-${escapeHtml(w.status)}">${escapeHtml(w.status)}</span>
        <span>${escapeHtml(sideLabel)}</span>
        ${w.binary ? "" : `<span class="git-add">+${w.add}</span><span class="git-del">−${w.del}</span>`}
      </div>
      <pre class="git-diff" data-diff></pre>`;
    panel.querySelector("[data-detail-close]")!.addEventListener("click", () => {
      close();
      deps.onCloseWorking ? deps.onCloseWorking() : deps.onClose();
    });
    panel.querySelector("[data-open-working]")!.addEventListener("click", () => deps.openFile(joinPath(w.repo, w.path)));
    if (w.binary) {
      renderDiff(null, { binary: true });
      return;
    }
    diffPath = w.path;
    renderDiff(null);
    const res = await api.readGitChangeDiff({ repo: w.repo, path: w.path, side: w.side, untracked: w.untracked });
    if (my !== seq) return;
    if ("error" in res) renderDiff(null, { error: true });
    else renderDiff(res.diff, { truncated: res.truncated });
  }

  async function show(next: DetailTarget): Promise<void> {
    const my = ++seq;
    panel.classList.remove("is-working");
    target = next;
    detail = null;
    setOpen(true);
    render();
    if (next.claude) renderSession("loading");
    const [d, s] = await Promise.all([
      api.readGitCommit({ repo: next.repo, hash: next.hash }),
      next.claude
        ? api.findGitCommitSession({ hash: next.hash, subject: next.subject, at: next.at, paths: next.paths })
        : Promise.resolve(null),
    ]);
    if (my !== seq) return;
    detail = "error" in d ? null : d;
    if (!detail) {
      panel.querySelector(".git-diff-note")!.textContent = t("git.error");
      renderSession(s);
      return;
    }
    render();
    renderSession(s);
    pickFile(0);
  }

  function close(): void {
    seq++;
    target = null;
    detail = null;
    setOpen(false);
  }

  split.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    split.setPointerCapture(ev.pointerId);
    const parent = host.getBoundingClientRect();
    const move = (e: PointerEvent) => {
      const h = Math.round(Math.max(MIN_H, Math.min(parent.height - 120, parent.bottom - e.clientY)));
      panel.style.height = `${h}px`;
    };
    const end = () => {
      split.removeEventListener("pointermove", move);
      split.removeEventListener("pointerup", end);
      split.removeEventListener("pointercancel", end);
      try {
        localStorage.setItem(SPLIT_KEY, String(parseInt(panel.style.height, 10) || ""));
      } catch {
        /* 저장소 없음 */
      }
    };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", end);
    split.addEventListener("pointercancel", end);
  });

  const isWorking = () => panel.classList.contains("is-working");

  return { show, showWorking, close, isOpen, isWorking };
}

export type GitDetailController = ReturnType<typeof mountGitDetail>;
