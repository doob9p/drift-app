/**
 * Sessions sidebar: Claude projects / worktrees rail + import popover.
 */
import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { askFsConfirm } from "./files-tree.js";

export type ProjectFolder = {
  path: string;
  branch?: string;
  worktreeOf?: string;
  changes?: number;
  ahead?: number;
  behind?: number;
  upstream?: boolean;
  detachedAt?: string;
  op?: {
    kind: "rebase" | "merge" | "cherry-pick" | "revert";
    step?: number;
    total?: number;
  };
  trusted?: boolean;
  listedInClaude?: boolean;
};

/** One mark in a row's git status line. */
export type GitMark = {
  text: string;
  tone: "plain" | "ok" | "warn" | "pull";
  title: string;
};

/**
 * Turn a folder's git state into the small marks shown under its name:
 * branch, in-progress operation, ↑ahead ↓behind, ●changes, ✓ in sync.
 */
/** The folder a path belongs to: itself, or the deepest listed folder containing it. */
export function folderFor(cwd: string, folders: ProjectFolder[]): ProjectFolder | undefined {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const target = norm(cwd);
  let best: ProjectFolder | undefined;
  for (const f of folders) {
    const p = norm(f.path);
    if (target !== p && !target.startsWith(`${p}/`)) continue;
    if (!best || p.length > norm(best.path).length) best = f;
  }
  return best;
}

export function gitMarks(f: ProjectFolder, label: string, compact = false): GitMark[] {
  const marks: GitMark[] = [];
  if (f.branch === "(detached)") {
    marks.push({
      text: f.detachedAt || "HEAD",
      tone: "warn",
      title: t("projects.git.detached"),
    });
  } else if (f.branch && f.branch !== label) {
    marks.push({ text: f.branch, tone: "plain", title: f.branch });
  }
  if (f.op) {
    const steps = f.op.step && f.op.total ? ` ${f.op.step}/${f.op.total}` : "";
    marks.push({
      text: `${f.op.kind}${steps}`,
      tone: "warn",
      title: t("projects.git.op"),
    });
  }
  const ahead = f.ahead ?? 0;
  const behind = f.behind ?? 0;
  const diverged = ahead > 0 && behind > 0;
  if (ahead) {
    marks.push({
      text: `↑${ahead}`,
      tone: diverged ? "warn" : "plain",
      title: t("projects.git.ahead", { n: String(ahead) }),
    });
  }
  if (behind) {
    marks.push({
      text: `↓${behind}`,
      tone: diverged ? "warn" : "pull",
      title: t("projects.git.behind", { n: String(behind) }),
    });
  }
  if (f.changes) {
    marks.push({
      text: compact ? "●" : `●${f.changes}`,
      tone: "warn",
      title: t("projects.git.changes", { n: String(f.changes) }),
    });
  }
  if (!compact && f.upstream && !ahead && !behind && !f.changes && !f.op) {
    marks.push({ text: "✓", tone: "ok", title: t("projects.git.synced") });
  }
  return marks;
}

export type BoardClaudeRef = {
  cardId: string;
  tabId: string;
  cwd: string;
  title: string;
  sessionId: string;
  agentStatus?: string;
};

export type ClaudeTranscriptRow = {
  id: string;
  cwd: string;
  title: string;
  at: number;
  onBoard: boolean;
};

export type ProjectsRailApi = {
  listClaudeProjects: (input?: {
    extraCwds?: string[];
  }) => Promise<{ folders: ProjectFolder[] }>;
  listClaudeTranscripts: () => Promise<{ sessions: ClaudeTranscriptRow[] }>;
  deleteClaudeTranscript: (
    sessionId: string
  ) => Promise<{ ok: true; path: string } | { error: string }>;
  forgetClaudeProject: (
    folderPath: string
  ) => Promise<{ ok: true; removed: string[] } | { error: string }>;
  listGitBranches: (
    repo: string
  ) => Promise<{ branches: string[]; current: string | null }>;
  previewWorktree: (input: {
    repo: string;
    branch: string;
  }) => Promise<{ path: string } | { error: string }>;
  addWorktree: (input: {
    repo: string;
    branch: string;
    baseRef?: string;
  }) => Promise<{ path: string } | { error: string }>;
  removeWorktree: (
    worktreePath: string
  ) => Promise<{ ok: true } | { error: string }>;
  resolveGitRoot: (cwd: string) => Promise<{ root: string | null }>;
};

export type ProjectsRailHandlers = {
  getBoardClaudeCards: () => BoardClaudeRef[];
  openClaudeAt: (cwd: string, opts?: { title?: string }) => void | Promise<void>;
  focusClaudeCard: (cardId: string) => void;
  openClaudeResume: (input: {
    cwd: string;
    sessionId: string;
    title: string;
  }) => void | Promise<void>;
  /** Start a brand-new Claude session (folder pick + detect). */
  openClaudeNew?: () => void | Promise<void>;
  /** Show MCP servers Claude would load in this folder (null = user scope). */
  openMcp?: (cwd: string | null) => void;
  /** Open the Git drawer on this folder's repository. */
  openGit?: (cwd: string) => void;
  /** Folders (with git state) were re-read. */
  onFoldersChange?: (folders: ProjectFolder[]) => void;
  pickDirectory: () => Promise<string | null>;
  showToast: (
    message: string,
    kind?: "info" | "ok" | "error",
    opts?: { detail?: string; ms?: number }
  ) => void;
  onActiveCwdChange?: (cwd: string | null) => void;
};

function basenamePath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || p;
}

function samePath(a: string, b: string): boolean {
  return a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
}

function agoLabel(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return t("projects.ago.justNow");
  if (min < 60) return t("projects.ago.minutes", { n: String(min) });
  if (min < 1440)
    return t("projects.ago.hours", { n: String(Math.round(min / 60)) });
  return t("projects.ago.days", { n: String(Math.round(min / 1440)) });
}

function statusRank(status: string | undefined): number {
  if (status === "waiting") return 3;
  if (status === "running") return 2;
  if (status === "done" || status === "error") return 1;
  return 0;
}

function aggregateStatus(cards: BoardClaudeRef[]): string | null {
  let best: string | null = null;
  let bestRank = -1;
  for (const c of cards) {
    const r = statusRank(c.agentStatus);
    if (r > bestRank) {
      bestRank = r;
      best = c.agentStatus || "idle";
    }
  }
  return best;
}

export function createProjectsRail(
  api: ProjectsRailApi,
  handlers: ProjectsRailHandlers
) {
  const railEl = document.getElementById("claude-projects-rail");
  const formEl = document.getElementById("claude-wt-form") as HTMLFormElement | null;
  const importPop = document.getElementById("claude-import-pop");
  const importList = document.getElementById("claude-import-list");
  const importSearch = document.getElementById(
    "claude-import-search"
  ) as HTMLInputElement | null;

  let folders: ProjectFolder[] = [];
  let collapsed = new Set<string>();
  let activeCwd: string | null = null;
  /** Highlight only while a card at activeCwd has focus; cwd stays for New Claude. */
  let activeShown = false;
  let highlightCwd: string | null = null;
  let highlightTimer = 0;
  let wtRepo: string | null = null;
  let importRows: ClaudeTranscriptRow[] = [];
  let refreshTimer = 0;

  function setActiveShown(on: boolean): void {
    if (activeShown === on) return;
    activeShown = on;
    render();
  }

  function setActiveCwd(cwd: string | null): void {
    if (cwd == null && activeCwd == null) return;
    if (cwd && activeCwd && samePath(cwd, activeCwd)) {
      setActiveShown(true);
      return;
    }
    activeCwd = cwd;
    activeShown = cwd != null;
    handlers.onActiveCwdChange?.(cwd);
    render();
    if (!cwd || !railEl) return;
    for (const row of railEl.querySelectorAll(".claude-proj-row")) {
      const el = row as HTMLElement;
      if (el.dataset.path && samePath(el.dataset.path, cwd)) {
        el.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }

  function getActiveCwd(): string | null {
    return activeCwd;
  }

  function cardsAt(p: string): BoardClaudeRef[] {
    return handlers.getBoardClaudeCards().filter((c) => samePath(c.cwd, p));
  }

  function scheduleRefresh(delayMs = 200): void {
    if (refreshTimer) return;
    refreshTimer = window.setTimeout(() => {
      refreshTimer = 0;
      void refresh();
    }, delayMs);
  }

  let refreshing: Promise<void> | null = null;
  let refreshAgain = false;

  async function refresh(): Promise<void> {
    if (!railEl) return;
    // One git sweep at a time; a request during a sweep runs once after it.
    if (refreshing) {
      refreshAgain = true;
      return refreshing;
    }
    refreshing = (async () => {
      do {
        refreshAgain = false;
        const extra = handlers.getBoardClaudeCards().map((c) => c.cwd);
        try {
          const res = await api.listClaudeProjects({ extraCwds: extra });
          folders = res.folders || [];
        } catch {
          folders = [];
        }
        render();
        handlers.onFoldersChange?.(folders);
      } while (refreshAgain);
    })();
    try {
      await refreshing;
    } finally {
      refreshing = null;
    }
  }

  function openWorktreeForm(repo: string): void {
    if (!formEl) return;
    wtRepo = repo;
    formEl.classList.remove("hidden");
    const repoLabel = formEl.querySelector("[data-wt-repo]") as HTMLElement | null;
    const errEl = formEl.querySelector("[data-wt-error]") as HTMLElement | null;
    const branchInput = formEl.querySelector(
      "[data-wt-branch]"
    ) as HTMLInputElement | null;
    const baseSelect = formEl.querySelector(
      "[data-wt-base]"
    ) as HTMLSelectElement | null;
    const previewEl = formEl.querySelector(
      "[data-wt-preview]"
    ) as HTMLElement | null;
    if (repoLabel) {
      repoLabel.textContent = t("projects.worktree.addTo", {
        name: basenamePath(repo),
      });
    }
    if (errEl) errEl.textContent = "";
    if (branchInput) branchInput.value = "";
    if (previewEl) previewEl.textContent = "";
    void (async () => {
      if (!baseSelect) return;
      baseSelect.replaceChildren();
      const headOpt = document.createElement("option");
      headOpt.value = "HEAD";
      headOpt.textContent = "HEAD";
      baseSelect.append(headOpt);
      const { branches, current } = await api.listGitBranches(repo);
      for (const b of branches) {
        const opt = document.createElement("option");
        opt.value = b;
        opt.textContent = b;
        if (current && b === current) opt.selected = true;
        baseSelect.append(opt);
      }
      if (!current) baseSelect.value = "HEAD";
    })();
    branchInput?.focus();
    void updatePreview();
  }

  function closeWorktreeForm(): void {
    wtRepo = null;
    formEl?.classList.add("hidden");
  }

  async function updatePreview(): Promise<void> {
    if (!formEl || !wtRepo) return;
    const branchInput = formEl.querySelector(
      "[data-wt-branch]"
    ) as HTMLInputElement | null;
    const previewEl = formEl.querySelector(
      "[data-wt-preview]"
    ) as HTMLElement | null;
    const branch = branchInput?.value.trim() || "";
    if (!previewEl) return;
    if (!branch) {
      previewEl.textContent = "";
      return;
    }
    const res = await api.previewWorktree({ repo: wtRepo, branch });
    if ("error" in res) {
      previewEl.textContent = res.error;
      previewEl.classList.add("is-error");
    } else {
      previewEl.textContent = res.path;
      previewEl.classList.remove("is-error");
    }
  }

  async function submitWorktree(e: Event): Promise<void> {
    e.preventDefault();
    if (!formEl || !wtRepo) return;
    const branchInput = formEl.querySelector(
      "[data-wt-branch]"
    ) as HTMLInputElement | null;
    const baseSelect = formEl.querySelector(
      "[data-wt-base]"
    ) as HTMLSelectElement | null;
    const errEl = formEl.querySelector("[data-wt-error]") as HTMLElement | null;
    const submitBtn = formEl.querySelector(
      "[data-wt-submit]"
    ) as HTMLButtonElement | null;
    const branch = branchInput?.value.trim() || "";
    if (!branch) return;
    if (errEl) errEl.textContent = "";
    if (submitBtn) submitBtn.disabled = true;
    const res = await api.addWorktree({
      repo: wtRepo,
      branch,
      baseRef: baseSelect?.value || "HEAD",
    });
    if (submitBtn) submitBtn.disabled = false;
    if ("error" in res) {
      if (errEl) errEl.textContent = res.error;
      handlers.showToast(t("projects.worktree.fail"), "error", {
        detail: res.error,
        ms: 7000,
      });
      return;
    }
    closeWorktreeForm();
    setActiveCwd(res.path);
    await refresh();
    await handlers.openClaudeAt(res.path);
  }

  async function removeWt(path: string): Promise<void> {
    const ok = await askFsConfirm({
      title: t("projects.worktree.removeTitle"),
      body: t("projects.worktree.removeBody", { path }),
      okLabel: t("projects.worktree.remove"),
      cancelLabel: t("files.dialogCancel"),
      danger: true,
    });
    if (!ok) return;
    const res = await api.removeWorktree(path);
    if ("error" in res) {
      handlers.showToast(t("projects.worktree.removeFail"), "error", {
        detail: res.error,
        ms: 7000,
      });
      return;
    }
    if (activeCwd && samePath(activeCwd, path)) setActiveCwd(null);
    await refresh();
  }

  async function forgetFolder(f: ProjectFolder): Promise<void> {
    const ok = await askFsConfirm({
      title: t("projects.forgetTitle"),
      body: t("projects.forgetBody", {
        name: basenamePath(f.path),
        path: f.path,
      }),
      okLabel: t("projects.forget"),
      cancelLabel: t("files.dialogCancel"),
      danger: false,
    });
    if (!ok) return;
    const res = await api.forgetClaudeProject(f.path);
    if ("error" in res) {
      handlers.showToast(t("projects.forgetFail"), "error", {
        detail: res.error,
        ms: 7000,
      });
      return;
    }
    if (activeCwd && samePath(activeCwd, f.path)) setActiveCwd(null);
    handlers.showToast(t("projects.forgetOk", { name: basenamePath(f.path) }), "ok");
    await refresh();
  }

  let rowPopover: HTMLElement | null = null;
  function closeRowPopover(): void {
    rowPopover?.remove();
    rowPopover = null;
    document.removeEventListener("pointerdown", onPopoverOutside, true);
    document.removeEventListener("keydown", onPopoverKey, true);
  }
  function onPopoverOutside(e: Event): void {
    if (rowPopover && !rowPopover.contains(e.target as Node)) closeRowPopover();
  }
  function onPopoverKey(e: KeyboardEvent): void {
    if (e.key === "Escape") closeRowPopover();
  }
  function openRowPopover(
    anchor: HTMLElement,
    items: { label: string; icon: string; danger?: boolean; run: () => void }[]
  ): void {
    const wasOpen = rowPopover !== null;
    closeRowPopover();
    if (wasOpen) return;
    const pop = document.createElement("div");
    pop.className = "claude-proj-menu";
    pop.setAttribute("role", "menu");
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      if (it.danger) b.classList.add("is-danger");
      b.innerHTML = `${it.icon}<span></span>`;
      (b.lastElementChild as HTMLElement).textContent = it.label;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        closeRowPopover();
        it.run();
      });
      pop.append(b);
    }
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    const below = r.bottom + 4;
    pop.style.top = `${below + h > window.innerHeight - 8 ? r.top - h - 4 : below}px`;
    rowPopover = pop;
    document.addEventListener("pointerdown", onPopoverOutside, true);
    document.addEventListener("keydown", onPopoverKey, true);
  }

  function renderRow(
    f: ProjectFolder,
    label: string,
    badge: string | null,
    repoForWt: string | null
  ): HTMLElement {
    const sessions = cardsAt(f.path);
    const row = document.createElement("div");
    row.className = "claude-proj-row";
    row.tabIndex = 0;
    row.dataset.path = f.path;
    row.title = f.path;
    if (activeShown && activeCwd && samePath(activeCwd, f.path)) {
      row.classList.add("is-active");
    }
    if (highlightCwd && samePath(highlightCwd, f.path)) {
      row.classList.add("is-flash");
    }
    const st = aggregateStatus(sessions);
    if (st) row.classList.add(`st-${st}`);

    const top = document.createElement("div");
    top.className = "claude-proj-row-top";

    const main = document.createElement("div");
    main.className = "claude-proj-main";
    const line = document.createElement("div");
    line.className = "claude-proj-line";
    const name = document.createElement("span");
    name.className = "claude-proj-name";
    name.textContent = label;
    line.append(name);
    if (badge) {
      const b = document.createElement("span");
      b.className = "claude-proj-badge";
      b.textContent = badge;
      line.append(b);
    }
    main.append(line);

    const marks = gitMarks(f, label);
    if (marks.length) {
      const meta = document.createElement("div");
      meta.className = "claude-proj-meta";
      for (const m of marks) {
        const span = document.createElement("span");
        span.className = `claude-proj-mark tone-${m.tone}`;
        span.textContent = m.text;
        span.title = m.title;
        if (m.text !== m.title) span.setAttribute("aria-label", m.title);
        meta.append(span);
      }
      main.append(meta);
    }

    const actions = document.createElement("div");
    actions.className = "claude-proj-actions";

    type MenuItem = { label: string; icon: string; danger?: boolean; run: () => void };
    const menuItems: MenuItem[] = [];
    if (repoForWt) {
      menuItems.push({
        label: t("projects.worktree.add"),
        icon: icons.gitBranch(13),
        run: () => openWorktreeForm(repoForWt),
      });
    }
    if (handlers.openMcp) {
      menuItems.push({
        label: t("mcp.openForFolder"),
        icon: icons.server(13),
        run: () => {
          setActiveCwd(f.path);
          handlers.openMcp?.(f.path);
        },
      });
    }
    if (f.worktreeOf) {
      menuItems.push({
        label: t("projects.worktree.remove"),
        icon: icons.trash(13),
        danger: true,
        run: () => void removeWt(f.path),
      });
    } else if (f.listedInClaude) {
      menuItems.push({
        label: t("projects.forget"),
        icon: icons.close(13),
        danger: true,
        run: () => void forgetFolder(f),
      });
    }

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "icon ghost claude-proj-action claude-proj-action-primary";
    openBtn.title = t("projects.openClaude");
    openBtn.setAttribute("aria-label", t("projects.openClaude"));
    openBtn.innerHTML = icons.bot(13);
    openBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveCwd(f.path);
      void handlers.openClaudeAt(f.path);
    });
    actions.append(openBtn);

    if (handlers.openGit && f.branch) {
      const gitBtn = document.createElement("button");
      gitBtn.type = "button";
      gitBtn.className = "icon ghost claude-proj-action";
      gitBtn.title = t("git.open");
      gitBtn.setAttribute("aria-label", t("git.open"));
      gitBtn.innerHTML = icons.gitGraph(13);
      gitBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        handlers.openGit?.(f.path);
      });
      actions.append(gitBtn);
    }

    if (menuItems.length) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "icon ghost claude-proj-action";
      moreBtn.title = t("projects.import.more");
      moreBtn.setAttribute("aria-label", t("projects.import.more"));
      moreBtn.setAttribute("aria-haspopup", "menu");
      moreBtn.innerHTML = icons.more(14);
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openRowPopover(moreBtn, menuItems);
      });
      actions.append(moreBtn);
    }

    top.append(main, actions);
    row.append(top);

    if (sessions.length) {
      const box = document.createElement("div");
      box.className = "claude-proj-sessions";
      for (const s of sessions) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "claude-proj-session-chip";
        if (s.agentStatus) chip.dataset.status = s.agentStatus;
        chip.title = s.title;
        chip.textContent = s.title.slice(0, 22);
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          setActiveCwd(f.path);
          handlers.focusClaudeCard(s.cardId);
        });
        box.append(chip);
      }
      row.append(box);
    }

    const pick = () => {
      setActiveCwd(f.path);
      if (sessions[0]) handlers.focusClaudeCard(sessions[0].cardId);
    };
    row.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      pick();
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        pick();
      }
    });

    return row;
  }

  function render(): void {
    if (!railEl) return;
    const roots = folders.filter((f) => !f.worktreeOf);
    const groups: HTMLElement[] = [];

    for (const root of roots) {
      const members = [
        root,
        ...folders.filter(
          (f) => f.worktreeOf && samePath(f.worktreeOf, root.path)
        ),
      ];
      const key = root.path.toLowerCase();
      const open = !collapsed.has(key);

      if (members.length === 1) {
        const section = document.createElement("section");
        section.className = "claude-proj-group";
        section.append(
          renderRow(root, basenamePath(root.path), null, root.path)
        );
        groups.push(section);
        continue;
      }

      const section = document.createElement("section");
      section.className = "claude-proj-group";
      const head = document.createElement("div");
      head.className = "claude-proj-group-head";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "claude-proj-group-toggle";
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.innerHTML = `<span class="claude-proj-chev" aria-hidden="true">${icons.chevronRight(10)}</span><span class="claude-proj-group-label">${basenamePath(root.path)}</span>`;
      toggle.addEventListener("click", () => {
        if (collapsed.has(key)) collapsed.delete(key);
        else collapsed.add(key);
        render();
      });
      head.append(toggle);
      const wtBtn = document.createElement("button");
      wtBtn.type = "button";
      wtBtn.className = "icon ghost claude-proj-action";
      wtBtn.title = t("projects.worktree.add");
      wtBtn.innerHTML = icons.gitBranch(13);
      wtBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openWorktreeForm(root.path);
      });
      head.append(wtBtn);
      section.append(head);
      if (open) {
        members.forEach((f, i) => {
          section.append(
            renderRow(
              f,
              i === 0 ? f.branch || basenamePath(f.path) : f.branch || basenamePath(f.path),
              i === 0 ? t("projects.badge.main") : t("projects.badge.worktree"),
              i === 0 ? root.path : null
            )
          );
        });
      }
      groups.push(section);
    }

    // Folders that are worktrees of unknown roots
    const orphanWts = folders.filter(
      (f) =>
        f.worktreeOf &&
        !roots.some((r) => samePath(r.path, f.worktreeOf!))
    );
    if (orphanWts.length) {
      const section = document.createElement("section");
      section.className = "claude-proj-group";
      for (const f of orphanWts) {
        section.append(
          renderRow(
            f,
            f.branch || basenamePath(f.path),
            t("projects.badge.worktree"),
            f.worktreeOf || null
          )
        );
      }
      groups.push(section);
    }

    if (!groups.length) {
      const empty = document.createElement("p");
      empty.className = "claude-proj-empty";
      empty.textContent = t("projects.empty");
      railEl.replaceChildren(empty);
      return;
    }
    railEl.replaceChildren(...groups);

    if (highlightCwd) {
      const rows = railEl.querySelectorAll(".claude-proj-row");
      for (const row of rows) {
        const el = row as HTMLElement;
        if (el.dataset.path && samePath(el.dataset.path, highlightCwd)) {
          el.scrollIntoView({ block: "nearest" });
          break;
        }
      }
    }
  }

  function highlightPath(cwd: string): void {
    highlightCwd = cwd;
    setActiveCwd(cwd);
    render();
    if (highlightTimer) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      highlightCwd = null;
      render();
    }, 1600);
  }

  function closeRowMenus(except?: HTMLElement): void {
    if (!importList) return;
    for (const li of importList.querySelectorAll(".claude-import-item")) {
      if (except && li === except) continue;
      li.classList.remove("is-menu-open");
      const more = li.querySelector(".claude-import-more") as HTMLButtonElement | null;
      const menu = li.querySelector(".claude-import-row-menu");
      more?.setAttribute("aria-expanded", "false");
      menu?.classList.add("hidden");
    }
  }

  function renderImportList(): void {
    if (!importList) return;
    const q = (importSearch?.value || "").trim().toLowerCase();
    const list = importRows.filter(
      (s) =>
        !q ||
        s.title.toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        basenamePath(s.cwd).toLowerCase().includes(q)
    );
    if (!list.length) {
      const li = document.createElement("li");
      li.className = "claude-import-none";
      const copy = document.createElement("div");
      copy.textContent = q
        ? t("projects.import.noneMatch")
        : t("projects.import.none");
      li.append(copy);
      if (!q && handlers.openClaudeNew) {
        const cta = document.createElement("button");
        cta.type = "button";
        cta.className = "claude-import-none-cta";
        cta.textContent = t("projects.import.noneCta");
        cta.addEventListener("click", () => {
          closeImport();
          void handlers.openClaudeNew?.();
        });
        li.append(cta);
      }
      importList.replaceChildren(li);
      return;
    }
    importList.replaceChildren(
      ...list.map((s) => {
        const li = document.createElement("li");
        li.className = "claude-import-item";
        const body = document.createElement("button");
        body.type = "button";
        body.className = "claude-import-body";
        body.title = s.cwd || t("projects.import.noCwd");
        const name = document.createElement("span");
        name.className = "claude-import-name";
        name.textContent = s.title;
        const meta = document.createElement("span");
        meta.className = "claude-import-meta";
        const folder = s.cwd ? basenamePath(s.cwd) : t("projects.import.noCwd");
        if (s.onBoard) {
          meta.classList.add("is-open");
          meta.textContent = `${folder} · ${t("projects.import.onBoard")}`;
        } else if (Date.now() - s.at < 120_000) {
          meta.textContent = `${folder} · ${t("projects.import.maybeBusy")}`;
        } else {
          meta.textContent = `${folder} · ${agoLabel(s.at)}`;
        }
        body.append(name, meta);
        body.addEventListener("click", () => void openImported(s));

        const more = document.createElement("button");
        more.type = "button";
        more.className = "icon ghost claude-import-more";
        more.title = t("projects.import.more");
        more.setAttribute("aria-label", t("projects.import.more"));
        more.setAttribute("aria-expanded", "false");
        more.innerHTML = icons.more(14);
        const rowMenu = document.createElement("div");
        rowMenu.className = "claude-import-row-menu hidden";
        rowMenu.setAttribute("role", "menu");
        const del = document.createElement("button");
        del.type = "button";
        del.setAttribute("role", "menuitem");
        del.innerHTML = `${icons.trash(13)}<span>${t("projects.import.delete")}</span>`;
        if (s.onBoard) {
          del.disabled = true;
          del.title = t("projects.import.deleteOnBoard");
        }
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          closeRowMenus();
          void deleteImported(s);
        });
        rowMenu.append(del);
        more.addEventListener("click", (e) => {
          e.stopPropagation();
          const open = rowMenu.classList.contains("hidden");
          closeRowMenus(li);
          if (open) {
            li.classList.add("is-menu-open");
            rowMenu.classList.remove("hidden");
            more.setAttribute("aria-expanded", "true");
          }
        });

        li.append(body, more, rowMenu);
        return li;
      })
    );
  }

  async function deleteImported(s: ClaudeTranscriptRow): Promise<void> {
    if (s.onBoard) {
      handlers.showToast(t("projects.import.deleteOnBoard"), "error");
      return;
    }
    const ok = await askFsConfirm({
      title: t("projects.import.deleteTitle"),
      body: t("projects.import.deleteBody", { title: s.title }),
      okLabel: t("projects.import.delete"),
      cancelLabel: t("files.dialogCancel"),
      danger: true,
    });
    if (!ok) return;
    const res = await api.deleteClaudeTranscript(s.id);
    if ("error" in res) {
      handlers.showToast(t("projects.import.deleteFail"), "error", {
        detail: res.error,
        ms: 7000,
      });
      return;
    }
    importRows = importRows.filter((row) => row.id !== s.id);
    renderImportList();
  }

  async function openImported(s: ClaudeTranscriptRow): Promise<void> {
    closeImport();
    const onBoard = handlers
      .getBoardClaudeCards()
      .find((c) => c.sessionId.toLowerCase() === s.id.toLowerCase());
    if (onBoard) {
      handlers.focusClaudeCard(onBoard.cardId);
      return;
    }
    let cwd = s.cwd;
    if (!cwd) {
      cwd = (await handlers.pickDirectory()) || "";
      if (!cwd) return;
    }
    setActiveCwd(cwd);
    await handlers.openClaudeResume({
      cwd,
      sessionId: s.id,
      title: s.title,
    });
  }

  async function openImport(): Promise<void> {
    if (!importPop || !importList) return;
    closeWorktreeForm();
    closeClaudeEntryMenu();
    importPop.classList.remove("hidden");
    importPop.setAttribute("aria-hidden", "false");
    if (importSearch) importSearch.value = "";
    importList.replaceChildren();
    const loading = document.createElement("li");
    loading.className = "claude-import-none";
    const loadingCopy = document.createElement("div");
    loadingCopy.textContent = t("projects.import.loading");
    loading.append(loadingCopy);
    importList.append(loading);
    importSearch?.focus();
    try {
      const res = await api.listClaudeTranscripts();
      const boardIds = new Set(
        handlers.getBoardClaudeCards().map((c) => c.sessionId.toLowerCase())
      );
      importRows = (res.sessions || []).map((s) => ({
        ...s,
        onBoard: s.onBoard || boardIds.has(s.id.toLowerCase()),
      }));
    } catch {
      importRows = [];
    }
    renderImportList();
  }

  function closeImport(): void {
    closeRowMenus();
    importPop?.classList.add("hidden");
    importPop?.setAttribute("aria-hidden", "true");
  }

  function isImportOpen(): boolean {
    return Boolean(importPop && !importPop.classList.contains("hidden"));
  }

  function claudeEntryMenu(): HTMLElement | null {
    return document.getElementById("claude-entry-menu");
  }

  function claudeEntryBtn(): HTMLButtonElement | null {
    return document.getElementById(
      "btn-claude-projects"
    ) as HTMLButtonElement | null;
  }

  function isClaudeEntryMenuOpen(): boolean {
    const menu = claudeEntryMenu();
    return Boolean(menu && !menu.classList.contains("hidden"));
  }

  function openClaudeEntryMenu(): void {
    const menu = claudeEntryMenu();
    const btn = claudeEntryBtn();
    if (!menu || !btn || btn.disabled) return;
    menu.classList.remove("hidden");
    btn.setAttribute("aria-expanded", "true");
  }

  function closeClaudeEntryMenu(): void {
    const menu = claudeEntryMenu();
    const btn = claudeEntryBtn();
    menu?.classList.add("hidden");
    btn?.setAttribute("aria-expanded", "false");
  }

  function toggleClaudeEntryMenu(): void {
    if (isClaudeEntryMenuOpen()) closeClaudeEntryMenu();
    else openClaudeEntryMenu();
  }

  /** Open worktree form for a card cwd (resolves git root). */
  async function openWorktreeForCwd(cwd: string): Promise<void> {
    const { root } = await api.resolveGitRoot(cwd);
    if (!root) {
      handlers.showToast(t("projects.worktree.notGit"), "error");
      return;
    }
    openWorktreeForm(root);
  }

  // Wire form once
  if (formEl) {
    formEl.addEventListener("submit", (e) => void submitWorktree(e));
    formEl
      .querySelector("[data-wt-cancel]")
      ?.addEventListener("click", () => closeWorktreeForm());
    formEl
      .querySelector("[data-wt-branch]")
      ?.addEventListener("input", () => void updatePreview());
  }
  importSearch?.addEventListener("input", () => renderImportList());
  document
    .getElementById("btn-claude-projects")
    ?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleClaudeEntryMenu();
    });
  document.getElementById("btn-claude-new")?.addEventListener("click", () => {
    closeClaudeEntryMenu();
    void handlers.openClaudeNew?.();
  });
  document.getElementById("btn-claude-past")?.addEventListener("click", () => {
    closeClaudeEntryMenu();
    if (isImportOpen()) closeImport();
    else void openImport();
  });
  document.getElementById("btn-claude-mcp")?.addEventListener("click", () => {
    closeClaudeEntryMenu();
    handlers.openMcp?.(activeCwd);
  });
  document
    .getElementById("btn-refresh-projects")
    ?.addEventListener("click", () => void refresh());
  document
    .getElementById("btn-claude-import-close")
    ?.addEventListener("click", () => closeImport());
  importPop?.addEventListener("click", (e) => {
    if (e.target === importPop) closeImport();
  });
  document.addEventListener("click", (e) => {
    const target = e.target as Node | null;
    if (isClaudeEntryMenuOpen()) {
      const entry = document.querySelector(".claude-entry");
      if (!entry || !target || !entry.contains(target)) closeClaudeEntryMenu();
    }
    if (
      importList &&
      target &&
      !importList.contains(target) &&
      !(target as HTMLElement).closest?.(".claude-import-row-menu")
    ) {
      closeRowMenus();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (isImportOpen()) {
      e.preventDefault();
      closeImport();
      return;
    }
    if (isClaudeEntryMenuOpen()) {
      e.preventDefault();
      closeClaudeEntryMenu();
    }
  });

  return {
    refresh,
    scheduleRefresh,
    getActiveCwd,
    setActiveCwd,
    setActiveShown,
    highlightPath,
    openWorktreeForCwd,
    openImport,
    closeImport,
  };
}

export type ProjectsRailController = ReturnType<typeof createProjectsRail>;
