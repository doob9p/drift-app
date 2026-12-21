/**
 * Git drawer: a read-only commit graph docked to the right of the board
 * (same frame and width grip as the inbox preview), so Claude cards stay in
 * view while you look at branches. Worktree branches show which Claude card
 * works there; uncommitted changes appear as a dashed row on top.
 */
import type { DesktopApi } from "../../electron/preload";
import type { GitGraph, GraphCommit, GraphWorktree } from "../../electron/git-graph";
import { attachDrawerResize } from "./drawer-resize.js";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { getLocale, t } from "./i18n.js";
import {
  dateGroup,
  firstParentLine,
  foldMerged,
  layoutLanes,
  type FoldInfo,
  type LaneInput,
  type LaneRow,
  type Seg,
} from "./git-lanes.js";
import { mountGitDetail, type WorkingTarget } from "./git-detail.js";
import type { CommitSession } from "../../electron/git-commit";
import type { BranchPr } from "../../electron/git-prs";

type Api = Pick<
  DesktopApi,
  | "readGitGraph"
  | "listClaudeProjects"
  | "readGitCommit"
  | "readGitFileDiff"
  | "readGitChangeDiff"
  | "findGitCommitSession"
  | "readGitPrs"
  | "openExternal"
>;

export type GitPaneCard = { cardId: string; cwd: string; agentStatus?: string; sessionId?: string; title?: string };

const ROW_H = 32;
const MID = ROW_H / 2;
const LANE_W = 14;
const LANE_PAD = 11;
const MAX_LANES = 8;
const PAGE = 400;
const OVERSCAN = 10;
const WIDTH_KEY = "drift.git.drawerWidth";
const SCOPE_KEY = "drift.git.scope";
const SEEN_PREFIX = "drift.git.seen:";

function readSeen(root: string): number | null {
  try {
    const v = Number(localStorage.getItem(SEEN_PREFIX + normPath(root)));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function writeSeen(root: string, at: number): void {
  try {
    localStorage.setItem(SEEN_PREFIX + normPath(root), String(at));
  } catch {
    /* 저장소 없음 */
  }
}

function claudeMark(): string {
  const label = escapeHtml(t("git.claudeCommit"));
  return `<svg class="git-claude-mark" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" role="img" aria-label="${label}"><title>${label}</title><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>`;
}
const CLOUD = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.5A3.3 3.3 0 0 0 7 18z"/></svg>`;

type Chip = {
  kind: "branch" | "remote" | "tag" | "worktree" | "pr";
  pr?: BranchPr;
  name: string;
  current?: boolean;
  synced?: boolean;
  /** Claude card working in this branch's worktree. */
  card?: GitPaneCard;
};

type ViewRow =
  | { kind: "head"; label: string; lanes: Seg[] }
  | {
      kind: "commit";
      commit: GraphCommit;
      lane: LaneRow;
      chips: Chip[];
      isHead: boolean;
      unseen: boolean;
      seenEdge: boolean;
      fold?: FoldInfo;
    }
  | { kind: "pending"; wt: GraphWorktree; lane: LaneRow; card?: GitPaneCard }
  | { kind: "more" };

function normPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function basename(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || p;
}

const STATUS_RANK: Record<string, number> = { waiting: 3, running: 2 };

/** The most urgent Claude card whose folder is (inside) this worktree. */
function cardFor(wtPath: string, cards: GitPaneCard[]): GitPaneCard | undefined {
  const root = normPath(wtPath);
  let best: GitPaneCard | undefined;
  for (const c of cards) {
    const p = normPath(c.cwd);
    if (p !== root && !p.startsWith(`${root}/`)) continue;
    if (!best || (STATUS_RANK[c.agentStatus ?? ""] ?? 0) > (STATUS_RANK[best.agentStatus ?? ""] ?? 0)) best = c;
  }
  return best;
}

/** Split `git log %D` decorations into chips, folding `origin/x` into a local `x` on the same commit. */
export function chipsFor(refs: string[], remotes: string[]): Chip[] {
  const locals: Chip[] = [];
  const remoteRefs: string[] = [];
  const tags: Chip[] = [];
  for (const raw of refs) {
    if (raw.startsWith("tag: ")) tags.push({ kind: "tag", name: raw.slice(5) });
    else if (raw === "HEAD") continue;
    else if (raw.startsWith("HEAD -> ")) locals.push({ kind: "branch", name: raw.slice(8), current: true });
    else if (remotes.some((r) => raw.startsWith(`${r}/`))) {
      if (!raw.endsWith("/HEAD")) remoteRefs.push(raw);
    } else locals.push({ kind: "branch", name: raw });
  }
  const remoteChips: Chip[] = [];
  for (const r of remoteRefs) {
    const short = r.slice(r.indexOf("/") + 1);
    const local = locals.find((l) => l.name === short);
    if (local) local.synced = true;
    else remoteChips.push({ kind: "remote", name: r });
  }
  return [...locals, ...remoteChips, ...tags];
}

function timeLabel(at: number, now: number): string {
  const { group } = dateGroup(at, now);
  const loc = getLocale() === "ko" ? "ko-KR" : "en-US";
  const d = new Date(at);
  if (group === "today" || group === "yesterday") return d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (group === "week" || group === "lastWeek") return d.toLocaleDateString(loc, { weekday: "short" });
  return d.toLocaleDateString(loc, { month: "numeric", day: "numeric" });
}

function groupLabel(at: number, now: number): string {
  const { group } = dateGroup(at, now);
  if (group !== "month") return t(`git.group.${group}`);
  const loc = getLocale() === "ko" ? "ko-KR" : "en-US";
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(loc, sameYear ? { month: "long" } : { year: "numeric", month: "long" });
}

function laneX(i: number): number {
  return LANE_PAD + Math.min(i, MAX_LANES) * LANE_W;
}

function segPath(s: Seg, y1: number, y2: number): string {
  const x1 = laneX(s.from);
  const x2 = laneX(s.to);
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const m = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`;
}

function segSvg(s: Seg, y1: number, y2: number): string {
  return `<path d="${segPath(s, y1, y2)}" stroke="${s.color}"${s.dashed ? ' stroke-dasharray="3 3"' : ""}/>`;
}

function lanesSvg(width: number, body: string): string {
  return `<svg class="git-lanes" width="${width}" height="${ROW_H}" viewBox="0 0 ${width} ${ROW_H}" aria-hidden="true"><g fill="none" stroke-width="2">${body}</g></svg>`;
}

function claudeDot(card: GitPaneCard): string {
  const st = card.agentStatus;
  const label = st === "running" ? t("git.claude.running") : st === "waiting" ? t("git.claude.waiting") : t("git.claude.idle");
  const cls = st === "running" ? "is-running" : st === "waiting" ? "is-waiting" : "is-idle";
  return `<span class="git-claude-dot ${cls}" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"></span>`;
}

const CI_ICON: Record<string, string> = {
  pass: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  fail: `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>`,
  pending: `<span class="git-ci-pending" aria-hidden="true"></span>`,
};

function prChipHtml(pr: BranchPr): string {
  const parts = [`#${pr.number}`, pr.title];
  if (pr.state !== "open") parts.push(t(`git.pr.${pr.state}`));
  else {
    if (pr.draft) parts.push(t("git.pr.draft"));
    if (pr.ci !== "none") parts.push(t(`git.ci.${pr.ci}`));
    if (pr.review === "APPROVED") parts.push(t("git.pr.approved"));
    if (pr.review === "CHANGES_REQUESTED") parts.push(t("git.pr.changes"));
  }
  const label = parts.join(" · ");
  const cls = ["git-chip", "git-chip-pr", `is-${pr.state}`, pr.draft ? "is-draft" : "", pr.ci !== "none" ? `ci-${pr.ci}` : ""]
    .filter(Boolean)
    .join(" ");
  return `<span class="${cls}" role="link" tabindex="0" data-pr-url="${escapeHtml(pr.url)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(
    label
  )}"><span class="git-chip-name">#${pr.number}</span>${pr.state === "open" && pr.ci !== "none" ? `<span class="git-ci">${CI_ICON[pr.ci]}</span>` : ""}${
    pr.state === "merged" ? `<span class="git-pr-state">${escapeHtml(t("git.pr.merged"))}</span>` : ""
  }</span>`;
}

function chipHtml(c: Chip, i: number): string {
  if (c.kind === "pr" && c.pr) return prChipHtml(c.pr);
  const card = c.card;
  const attrs = card ? ` data-card="${escapeHtml(card.cardId)}" role="button" tabindex="0"` : "";
  const title = c.synced ? `${c.name} · ${t("git.synced")}` : c.name;
  const cls = [
    "git-chip",
    `git-chip-${c.kind}`,
    c.current ? "is-current" : "",
    card ? "has-card" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<span class="${cls}" title="${escapeHtml(title)}"${attrs} data-chip="${i}">${card ? claudeDot(card) : ""}<span class="git-chip-name">${escapeHtml(
    c.name
  )}</span>${c.synced ? CLOUD : ""}</span>`;
}

export function mountGitPane(deps: {
  api: Api;
  stage: HTMLElement;
  getCards: () => GitPaneCard[];
  focusCard: (cardId: string) => void;
  openSession: (s: CommitSession) => void;
  openFile: (absPath: string) => void;
  /** Outline the board cards working in a hovered branch ([] clears). */
  highlightCards: (cardIds: string[]) => void;
}) {
  const { api, stage } = deps;
  stage.innerHTML = `
    <div class="ib-drawer-grip" data-git-grip role="separator" aria-orientation="vertical" aria-label="${escapeHtml(t("git.resize"))}"></div>
    <div class="git-pane">
      <header class="git-head">
        <span class="git-head-ico" aria-hidden="true">${icons.gitGraph(15)}</span>
        <select class="git-repo" data-git-repo aria-label="${escapeHtml(t("git.repo"))}"></select>
        <button type="button" class="git-new hidden" data-git-new></button>
        <span class="git-head-gap"></span>
        <input type="search" class="git-search hidden" data-git-search placeholder="${escapeHtml(t("git.search.placeholder"))}" aria-label="${escapeHtml(
          t("git.search")
        )}" spellcheck="false" />
        <button type="button" class="icon ghost" data-git-search-btn aria-label="${escapeHtml(t("git.search"))}" title="${escapeHtml(
          t("git.search")
        )}" aria-pressed="false">${icons.search(14)}</button>
        <div class="git-scope" role="group" aria-label="${escapeHtml(t("git.scope"))}">
          <button type="button" data-scope="main">${escapeHtml(t("git.scope.main"))}</button>
          <button type="button" data-scope="all">${escapeHtml(t("git.scope.all"))}</button>
        </div>
        <button type="button" class="icon ghost" data-git-close aria-label="${escapeHtml(t("git.close"))}" title="${escapeHtml(t("git.close"))}">${icons.close(15)}</button>
      </header>
      <div class="git-list" data-git-list tabindex="0" role="listbox" aria-label="${escapeHtml(t("git.commits"))}">
        <div class="git-spacer" data-git-spacer></div>
      </div>
      <div class="git-empty hidden" data-git-empty></div>
    </div>`;
  attachDrawerResize(stage, stage.querySelector<HTMLElement>("[data-git-grip]")!, WIDTH_KEY);

  const repoSel = stage.querySelector<HTMLSelectElement>("[data-git-repo]")!;
  const list = stage.querySelector<HTMLElement>("[data-git-list]")!;
  const spacer = stage.querySelector<HTMLElement>("[data-git-spacer]")!;
  const empty = stage.querySelector<HTMLElement>("[data-git-empty]")!;
  const newBtn = stage.querySelector<HTMLButtonElement>("[data-git-new]")!;
  const searchInput = stage.querySelector<HTMLInputElement>("[data-git-search]")!;
  const searchBtn = stage.querySelector<HTMLButtonElement>("[data-git-search-btn]")!;
  const detail = mountGitDetail({
    api,
    host: stage.querySelector<HTMLElement>(".git-pane")!,
    cardForSession: (sessionId) => {
      const c = deps.getCards().find((x) => x.sessionId && x.sessionId.toLowerCase() === sessionId.toLowerCase());
      return c ? { cardId: c.cardId, title: c.title ?? "" } : undefined;
    },
    openSession: deps.openSession,
    openFile: deps.openFile,
    onClose: () => select(null),
    onCloseWorking: () => close(),
  });

  let repo: string | null = null;
  let scope: "main" | "all" = "main";
  try {
    if (localStorage.getItem(SCOPE_KEY) === "all") scope = "all";
  } catch {
    /* 저장소 없음 */
  }
  let limit = PAGE;
  let graph: GitGraph | null = null;
  /** Pull requests by head branch (null: gh unavailable or not a GitHub repo). */
  let prs: Record<string, BranchPr> | null = null;
  let rows: ViewRow[] = [];
  let graphWidth = LANE_PAD * 2;
  let selected: string | null = null;
  /** Commits newer than this (committer time) are new since the drawer last showed this repo. */
  let seenAt: number | null = null;
  let loadSeq = 0;
  /** Merge commits whose merged-in branch is shown instead of folded. */
  let expanded = new Set<string>();
  let query = "";
  let refreshTimer = 0;
  let paintQueued = false;

  const isOpen = () => stage.classList.contains("open");

  function syncScope(): void {
    stage.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((b) => {
      const on = b.dataset.scope === scope;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  function showEmpty(text: string | null): void {
    empty.textContent = text ?? "";
    empty.classList.toggle("hidden", text == null);
    list.classList.toggle("hidden", text != null);
  }

  function build(g: GitGraph): void {
    const now = Date.now();
    const cards = deps.getCards();
    const wtByBranch = new Map<string, GraphWorktree>();
    const wtByHead = new Map<string, GraphWorktree>();
    for (const w of g.worktrees) {
      if (w.branch) wtByBranch.set(w.branch, w);
      else wtByHead.set(w.head, w);
    }
    const heads = new Set(g.worktrees.map((w) => w.head));
    const q = query.trim().toLowerCase();
    const pending = q ? [] : g.worktrees.filter((w) => w.changes > 0 && g.commits.some((c) => c.hash === w.head));

    // The default branch line starts at whichever of main / origin/main is newer
    // (a local main that hasn't been pulled in a while sits far down the list).
    const tipRefs = g.defaultBranch
      ? new Set([g.defaultBranch, `HEAD -> ${g.defaultBranch}`, ...g.remotes.map((r) => `${r}/${g.defaultBranch}`)])
      : new Set<string>();
    const tip = g.commits.find((c) => c.refs.some((r) => tipRefs.has(r)))?.hash ?? null;

    let shown: GraphCommit[];
    let folds = new Map<string, FoldInfo>();
    if (q) {
      // Search: matching commits as a flat list (folded ones included), no lines.
      shown = g.commits
        .filter(
          (c) =>
            c.subject.toLowerCase().includes(q) ||
            c.author.toLowerCase().includes(q) ||
            c.hash.startsWith(q) ||
            c.refs.some((r) => r.toLowerCase().includes(q))
        )
        .map((c) => ({ ...c, parents: [] }));
    } else {
      // Branches the view is about: default branch, worktree branches, every branch in "all".
      const wtNames = new Set(g.worktrees.flatMap((w) => (w.branch ? [w.branch, ...g.remotes.map((r) => `${r}/${w.branch}`)] : [])));
      const isTip = (r: string) => {
        const name = r.startsWith("HEAD -> ") ? r.slice(8) : r;
        if (name.startsWith("tag: ") || name === "HEAD" || name.endsWith("/HEAD")) return false;
        return scope === "all" || tipRefs.has(r) || wtNames.has(name);
      };
      const tips = [...g.commits.filter((c) => c.refs.some(isTip)).map((c) => c.hash), ...heads];
      const folded = foldMerged(g.commits, tips, expanded);
      shown = folded.commits;
      folds = folded.folds;
    }

    const inputs: LaneInput[] = [
      ...pending.map((w) => ({ hash: `wt:${w.path}`, parents: [w.head], pending: true })),
      ...shown,
    ];
    const lanes = layoutLanes(inputs, firstParentLine(q ? [] : inputs, tip));
    if (q) for (const l of lanes) l.color = "var(--text-2)";
    graphWidth = LANE_PAD * 2 + (Math.min(Math.max(1, ...lanes.map((l) => l.width)), MAX_LANES + 1) - 1) * LANE_W;

    const out: ViewRow[] = [];
    let groupKey = "";
    let prevThrough: Seg[] = [];
    const header = (at: number) => {
      const { key } = dateGroup(at, now);
      if (key === groupKey) return;
      groupKey = key;
      out.push({ kind: "head", label: groupLabel(at, now), lanes: prevThrough });
    };
    pending.forEach((w, i) => {
      header(now);
      out.push({ kind: "pending", wt: w, lane: lanes[i], card: cardFor(w.path, cards) });
      prevThrough = lanes[i].through;
    });
    shown.forEach((c, j) => {
      const lane = lanes[pending.length + j];
      header(c.at);
      const chips = chipsFor(c.refs, g.remotes);
      for (const chip of chips) {
        if (chip.kind !== "branch") continue;
        const wt = wtByBranch.get(chip.name);
        if (wt) chip.card = cardFor(wt.path, cards);
      }
      // PR chip after the branch it was opened from (or its remote copy).
      if (prs) {
        for (let k = 0; k < chips.length; k++) {
          const ch = chips[k];
          const name = ch.kind === "branch" ? ch.name : ch.kind === "remote" ? ch.name.slice(ch.name.indexOf("/") + 1) : null;
          const pr = name ? prs[name] : undefined;
          if (!pr || chips.some((x) => x.pr === pr)) continue;
          chips.splice(k + 1, 0, { kind: "pr", name: `#${pr.number}`, pr });
          k++;
        }
      }
      const detached = wtByHead.get(c.hash);
      if (detached) chips.unshift({ kind: "worktree", name: basename(detached.path), card: cardFor(detached.path, cards) });
      const unseen = seenAt != null && c.at > seenAt;
      out.push({ kind: "commit", commit: c, lane, chips, isHead: heads.has(c.hash), unseen, seenEdge: false, fold: folds.get(c.hash) });
      prevThrough = lane.through;
    });
    // Line under the last new commit: everything below was already seen.
    let unseenCount = 0;
    let lastUnseen: ViewRow | null = null;
    for (const r of out) {
      if (r.kind === "commit" && r.unseen) {
        unseenCount++;
        lastUnseen = r;
      }
    }
    if (lastUnseen && lastUnseen.kind === "commit" && out.some((r) => r.kind === "commit" && !r.unseen)) lastUnseen.seenEdge = true;
    newBtn.classList.toggle("hidden", unseenCount === 0);
    newBtn.innerHTML = unseenCount
      ? `<span class="git-new-dot" aria-hidden="true"></span>${escapeHtml(t("git.new", { n: String(unseenCount) }))}`
      : "";
    newBtn.title = t("git.new.markSeen");
    if (g.truncated) out.push({ kind: "more" });
    rows = out;
    spacer.style.height = `${rows.length * ROW_H}px`;
    const noMatch = !!q && !shown.length;
    empty.textContent = noMatch ? t("git.search.none") : "";
    empty.classList.toggle("hidden", !noMatch);
  }

  function rowHtml(r: ViewRow, i: number, now: number): string {
    const top = `style="top:${i * ROW_H}px"`;
    if (r.kind === "more") {
      return `<div class="git-row git-row-more" ${top}><button type="button" class="ghost" data-git-more>${escapeHtml(t("git.more"))}</button></div>`;
    }
    if (r.kind === "head") {
      const svg = lanesSvg(graphWidth, r.lanes.map((s) => segSvg(s, 0, ROW_H)).join(""));
      return `<div class="git-row git-row-head" ${top}>${svg}<span class="git-group">${escapeHtml(r.label)}</span></div>`;
    }
    const lane = r.lane;
    const x = laneX(lane.col);
    let body = lane.up.map((s) => segSvg(s, 0, MID)).join("") + lane.down.map((s) => segSvg(s, MID, ROW_H)).join("");
    if (r.kind === "pending") {
      body += `<circle cx="${x}" cy="${MID}" r="4.5" fill="var(--panel)" stroke="${lane.color}" stroke-width="2" stroke-dasharray="2.5 2"/>`;
      const name = basename(r.wt.path);
      return `<div class="git-row git-row-pending" ${top}>${lanesSvg(graphWidth, body)}<span class="git-subject">${escapeHtml(
        t("git.pending", { n: String(r.wt.changes) })
      )}</span><span class="git-chips">${chipHtml({ kind: "worktree", name, card: r.card }, 0)}</span><span class="git-time">${escapeHtml(
        t("git.now")
      )}</span></div>`;
    }
    const c = r.commit;
    if (r.isHead) body += `<circle cx="${x}" cy="${MID}" r="7.5" fill="none" stroke="${lane.color}" stroke-width="1.5" opacity="0.5"/>`;
    body += `<circle cx="${x}" cy="${MID}" r="4.5" fill="${lane.color}" stroke="var(--panel)" stroke-width="2"/>`;
    const sel = selected === c.hash;
    return `<div class="git-row${sel ? " is-selected" : ""}${r.seenEdge ? " is-seen-edge" : ""}" ${top} role="option" aria-selected="${sel}" data-hash="${c.hash}" title="${escapeHtml(
      `${c.hash.slice(0, 7)} · ${c.author}`
    )}">${lanesSvg(graphWidth, body)}${c.claude ? claudeMark() : ""}<span class="git-subject">${escapeHtml(
      c.subject
    )}</span>${r.fold ? foldHtml(c.hash, r.fold) : ""}<span class="git-chips">${r.chips.map(chipHtml).join("")}</span>${
      r.unseen ? `<span class="git-unseen" role="img" aria-label="${escapeHtml(t("git.unseen"))}"></span>` : ""
    }<span class="git-time">${escapeHtml(timeLabel(c.at, now))}</span></div>`;
  }

  function foldHtml(hash: string, f: FoldInfo): string {
    const label = t(f.expanded ? "git.fold.hide" : "git.fold.show", { n: String(f.count) });
    return `<button type="button" class="git-fold${f.expanded ? " is-open" : ""}" data-fold="${hash}" aria-expanded="${f.expanded}" title="${escapeHtml(
      label
    )}" aria-label="${escapeHtml(label)}">${f.expanded ? "−" : `+${f.count}`}</button>`;
  }

  function setQuery(next: string): void {
    if (next === query) return;
    query = next;
    if (graph) build(graph);
    list.scrollTop = 0;
    queuePaint();
  }

  function toggleSearch(on: boolean): void {
    searchInput.classList.toggle("hidden", !on);
    searchBtn.setAttribute("aria-pressed", String(on));
    stage.classList.toggle("is-searching", on);
    if (on) {
      searchInput.focus();
      searchInput.select();
    } else {
      searchInput.value = "";
      setQuery("");
      list.focus();
    }
  }

  function paint(): void {
    paintQueued = false;
    if (!isOpen()) return;
    const first = Math.max(0, Math.floor(list.scrollTop / ROW_H) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW_H) + OVERSCAN);
    const now = Date.now();
    let html = "";
    for (let i = first; i < last; i++) html += rowHtml(rows[i], i, now);
    spacer.innerHTML = html;
  }

  function queuePaint(): void {
    if (paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(paint);
  }

  async function load(): Promise<void> {
    if (!repo) return;
    const seq = ++loadSeq;
    if (!graph) showEmpty(t("git.loading"));
    const res = await api.readGitGraph({ repo, scope, limit });
    if (seq !== loadSeq) return;
    if ("error" in res) {
      graph = null;
      rows = [];
      showEmpty(res.error === "Not a git repository" ? t("git.notRepo") : t("git.error"));
      return;
    }
    graph = res;
    void loadPrs(res.root, seq);
    const newest = res.commits.reduce((m, c) => Math.max(m, c.at), 0);
    if (seenAt == null) {
      seenAt = readSeen(res.root);
      // First time this repo is shown: nothing counts as new.
      if (seenAt == null && newest) {
        seenAt = newest;
        writeSeen(res.root, newest);
      }
    }
    showEmpty(res.commits.length ? null : t("git.noCommits"));
    build(res);
    paint();
  }

  async function loadPrs(root: string, seqAt: number): Promise<void> {
    const next = await api.readGitPrs({ repo: root });
    if (seqAt !== loadSeq || !graph) return;
    if (JSON.stringify(next) === JSON.stringify(prs)) return;
    prs = next;
    build(graph);
    queuePaint();
  }

  async function fillRepos(current: string): Promise<void> {
    let roots: string[] = [];
    try {
      const { folders } = await api.listClaudeProjects();
      roots = folders.filter((f) => !f.worktreeOf && f.branch).map((f) => f.path);
    } catch {
      /* 목록 없이도 현재 저장소는 보여준다 */
    }
    if (!roots.some((p) => normPath(p) === normPath(current))) roots.unshift(current);
    repoSel.innerHTML = roots
      .map((p) => `<option value="${escapeHtml(p)}"${normPath(p) === normPath(current) ? " selected" : ""}>${escapeHtml(basename(p))}</option>`)
      .join("");
  }

  /** Remember the newest commit as seen, so it isn't marked new next time. */
  function markSeen(): void {
    if (!graph) return;
    const newest = graph.commits.reduce((m, c) => Math.max(m, c.at), 0);
    if (newest) writeSeen(graph.root, newest);
  }

  function open(path: string): void {
    // Opening the history again leaves a file diff behind.
    if (detail.isWorking()) detail.close();
    const changed = !repo || normPath(repo) !== normPath(path);
    stage.classList.add("open");
    if (changed) {
      markSeen();
      repo = path;
      graph = null;
      prs = null;
      rows = [];
      selected = null;
      seenAt = null;
      expanded = new Set();
      detail.close();
      limit = PAGE;
      spacer.innerHTML = "";
      list.scrollTop = 0;
    }
    syncScope();
    void fillRepos(path);
    void load();
  }

  function close(): void {
    deps.highlightCards([]);
    markSeen();
    seenAt = null;
    stage.classList.remove("open");
  }

  function scheduleRefresh(): void {
    if (!isOpen() || !repo || refreshTimer) return;
    refreshTimer = window.setTimeout(() => {
      refreshTimer = 0;
      void load();
    }, 300);
  }

  /** Card statuses changed: redraw chips without re-reading git. */
  function refreshCards(): void {
    if (!isOpen() || !graph) return;
    build(graph);
    queuePaint();
  }

  function select(hash: string | null): void {
    selected = hash;
    queuePaint();
    if (!hash) {
      detail.close();
      return;
    }
    const c = graph?.commits.find((x) => x.hash === hash);
    if (!c || !graph || !repo) return;
    void detail.show({
      repo: graph.root,
      hash: c.hash,
      subject: c.subject,
      at: c.at,
      claude: c.claude,
      paths: [graph.root, ...graph.worktrees.map((w) => w.path)],
    });
  }

  function moveSelection(delta: number): void {
    const commitRows = rows
      .map((r, i) => (r.kind === "commit" ? { i, hash: r.commit.hash } : null))
      .filter((x): x is { i: number; hash: string } => !!x);
    if (!commitRows.length) return;
    let at = commitRows.findIndex((r) => r.hash === selected);
    at = at < 0 ? (delta > 0 ? 0 : commitRows.length - 1) : Math.max(0, Math.min(commitRows.length - 1, at + delta));
    const target = commitRows[at];
    const y = target.i * ROW_H;
    if (y < list.scrollTop) list.scrollTop = y;
    else if (y + ROW_H > list.scrollTop + list.clientHeight) list.scrollTop = y + ROW_H - list.clientHeight;
    select(target.hash);
  }

  list.addEventListener("scroll", queuePaint, { passive: true });
  new ResizeObserver(() => {
    stage.classList.toggle("is-narrow", stage.clientWidth > 0 && stage.clientWidth < 460);
    queuePaint();
  }).observe(stage);

  list.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const prChip = target.closest<HTMLElement>("[data-pr-url]");
    if (prChip?.dataset.prUrl) {
      void api.openExternal(prChip.dataset.prUrl);
      return;
    }
    const fold = target.closest<HTMLElement>("[data-fold]");
    if (fold?.dataset.fold) {
      const h = fold.dataset.fold;
      if (expanded.has(h)) expanded.delete(h);
      else expanded.add(h);
      if (graph) build(graph);
      queuePaint();
      return;
    }
    const chip = target.closest<HTMLElement>("[data-card]");
    if (chip?.dataset.card) {
      deps.focusCard(chip.dataset.card);
      return;
    }
    if (target.closest("[data-git-more]")) {
      limit += PAGE;
      void load();
      return;
    }
    const row = target.closest<HTMLElement>("[data-hash]");
    if (row?.dataset.hash) select(row.dataset.hash);
  });

  list.addEventListener("keydown", (e) => {
    const prChip = (e.target as HTMLElement).closest<HTMLElement>("[data-pr-url]");
    if (prChip?.dataset.prUrl && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      void api.openExternal(prChip.dataset.prUrl);
      return;
    }
    const chip = (e.target as HTMLElement).closest<HTMLElement>("[data-card]");
    if (chip?.dataset.card && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      deps.focusCard(chip.dataset.card);
      return;
    }
    if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f")) {
      e.preventDefault();
      toggleSearch(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Escape") {
      if (detail.isOpen()) select(null);
      else close();
    }
  });

  stage.querySelector("[data-git-close]")!.addEventListener("click", close);
  searchBtn.addEventListener("click", () => toggleSearch(searchInput.classList.contains("hidden")));
  searchInput.addEventListener("input", () => setQuery(searchInput.value));
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      toggleSearch(false);
    } else if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      list.focus();
      moveSelection(1);
    }
  });
  // Hovering a branch with a Claude card outlines that card on the board.
  list.addEventListener("pointerover", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>("[data-card]");
    deps.highlightCards(chip?.dataset.card ? [chip.dataset.card] : []);
  });
  list.addEventListener("pointerleave", () => deps.highlightCards([]));
  newBtn.addEventListener("click", () => {
    markSeen();
    seenAt = graph ? graph.commits.reduce((m, c) => Math.max(m, c.at), 0) || seenAt : seenAt;
    list.scrollTop = 0;
    if (graph) build(graph);
    queuePaint();
  });
  stage.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((b) =>
    b.addEventListener("click", () => {
      const next = b.dataset.scope === "all" ? "all" : "main";
      if (next === scope) return;
      scope = next;
      try {
        localStorage.setItem(SCOPE_KEY, scope);
      } catch {
        /* 저장소 없음 */
      }
      limit = PAGE;
      syncScope();
      void load();
    })
  );
  repoSel.addEventListener("change", () => {
    if (repoSel.value) open(repoSel.value);
  });

  return {
    open,
    close,
    toggle(path: string) {
      if (isOpen() && repo && normPath(repo) === normPath(path)) close();
      else open(path);
    },
    isOpen,
    scheduleRefresh,
    refreshCards,
    /** Drop a working-file diff if one is showing (a commit's detail stays). */
    closeWorking() {
      if (detail.isWorking()) detail.close();
    },
    /** Open the drawer on `w.repo` and show one uncommitted file's diff. */
    showWorking(w: WorkingTarget) {
      open(w.repo);
      selected = null;
      queuePaint();
      void detail.showWorking(w);
    },
  };
}

export type GitPaneController = ReturnType<typeof mountGitPane>;
