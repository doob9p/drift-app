/**
 * MCP server overview for a Claude project folder, with sign-in for servers that need it.
 * Config (scopes) loads instantly; live health from `claude mcp list` fills
 * in afterwards since it takes several seconds.
 */
import { icons } from "./icons.js";
import { t } from "./i18n.js";

type Scope = "local" | "project" | "user" | "drift";
type HealthState = "connected" | "auth" | "failed" | "unknown";

type ServerConfig = {
  name: string;
  scope: Scope;
  type: string;
  target: string;
  envKeys: string[];
  disabled?: boolean;
};

type ServerHealth = {
  name: string;
  target: string;
  state: HealthState;
  detail?: string;
};

export type McpPaneApi = {
  getClaudeMcpConfig: (cwd: string | null) => Promise<{ servers: ServerConfig[] }>;
  checkClaudeMcpHealth: (
    cwd: string | null
  ) => Promise<{ ok: true; servers: ServerHealth[] } | { ok: false; error: string }>;
  loginClaudeMcp: (
    cwd: string | null,
    name: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  logoutClaudeMcp: (
    cwd: string | null,
    name: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
};

const CONNECTORS_URL = "https://claude.ai/settings/connectors";

type GroupKey = Scope | "claudeai" | "other";

const GROUP_ORDER: GroupKey[] = ["local", "project", "user", "claudeai", "other", "drift"];

type Row = {
  name: string;
  displayName: string;
  type?: string;
  target: string;
  envKeys: string[];
  disabled?: boolean;
  health?: ServerHealth;
};

function basenamePath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || p;
}

function shortTarget(r: { type?: string; target: string }): string {
  const t0 = r.target.trim();
  if (!t0) return "";
  if (/^https?:\/\//i.test(t0)) {
    try {
      const u = new URL(t0);
      return u.host + (u.pathname !== "/" ? u.pathname : "");
    } catch {
      return t0;
    }
  }
  // stdio: show executable basename + args, not the full install path.
  const [cmd, ...rest] = t0.split(" ");
  return [basenamePath(cmd), ...rest].join(" ");
}

function shortError(detail: string | undefined): string {
  if (!detail) return "";
  const http = /HTTP \d{3}/.exec(detail);
  if (http) return http[0];
  const clean = detail.replace(/^Failed to connect\s*[—-]?\s*/i, "").trim();
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
}

export function createMcpPane(api: McpPaneApi) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop hidden";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-hidden", "true");
  backdrop.innerHTML = `
    <div class="modal modal-claude-mcp" role="document">
      <header class="mcp-head">
        <h2></h2>
        <button type="button" class="icon ghost mcp-refresh" data-mcp-refresh>${icons.refresh(14)}</button>
        <button type="button" class="icon ghost" data-mcp-close>${icons.close(14)}</button>
      </header>
      <div class="mcp-summary" aria-live="polite"></div>
      <div class="mcp-body"></div>
    </div>`;
  document.body.append(backdrop);

  const titleEl = backdrop.querySelector("h2") as HTMLElement;
  const summaryEl = backdrop.querySelector(".mcp-summary") as HTMLElement;
  const bodyEl = backdrop.querySelector(".mcp-body") as HTMLElement;
  const refreshBtn = backdrop.querySelector("[data-mcp-refresh]") as HTMLButtonElement;
  const closeBtn = backdrop.querySelector("[data-mcp-close]") as HTMLButtonElement;

  let cwd: string | null = null;
  let config: ServerConfig[] = [];
  let health: ServerHealth[] | null = null;
  let healthError: string | null = null;
  let checking = false;
  let loadSeq = 0;
  let showIdleConnectors = false;
  /** The picked row, by server name; its detail is open. */
  let selected: string | null = null;
  /** Sign-out asks once more before it runs. */
  let confirmLogout = false;
  let logoutError: string | null = null;
  let wantFocus = false;
  /** Sign-ins started here, by server name. */
  const logins = new Map<string, "opening" | "opened" | { error: string }>();

  function applyStaticText(): void {
    titleEl.textContent = t("mcp.title");
    refreshBtn.title = t("mcp.refresh");
    refreshBtn.setAttribute("aria-label", t("mcp.refresh"));
    closeBtn.setAttribute("aria-label", t("mcp.close"));
  }

  function isOpen(): boolean {
    return !backdrop.classList.contains("hidden");
  }

  function close(): void {
    backdrop.classList.add("hidden");
    backdrop.setAttribute("aria-hidden", "true");
  }

  async function open(folder: string | null): Promise<void> {
    cwd = folder;
    showIdleConnectors = false;
    select(null);
    wantFocus = true;
    logins.clear();
    applyStaticText();
    backdrop.classList.remove("hidden");
    backdrop.setAttribute("aria-hidden", "false");
    await load();
  }

  async function load(): Promise<void> {
    const seq = ++loadSeq;
    config = [];
    health = null;
    healthError = null;
    checking = true;
    render();
    try {
      const res = await api.getClaudeMcpConfig(cwd);
      if (seq !== loadSeq) return;
      config = res.servers || [];
    } catch {
      config = [];
    }
    render();
    try {
      const res = await api.checkClaudeMcpHealth(cwd);
      if (seq !== loadSeq) return;
      if (res.ok) health = res.servers;
      else healthError = res.error;
    } catch (err) {
      if (seq !== loadSeq) return;
      healthError = err instanceof Error ? err.message : String(err);
    }
    checking = false;
    render();
  }

  function buildGroups(): Map<GroupKey, Row[]> {
    const groups = new Map<GroupKey, Row[]>();
    const push = (k: GroupKey, r: Row) => {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    };
    const byName = new Map((health || []).map((h) => [h.name, h]));
    const seen = new Set<string>();
    for (const s of config) {
      seen.add(s.name);
      push(s.scope, {
        name: s.name,
        displayName: s.name,
        type: s.type,
        target: s.target,
        envKeys: s.envKeys,
        disabled: s.disabled,
        health: byName.get(s.name),
      });
    }
    for (const h of health || []) {
      if (seen.has(h.name)) continue;
      const isClaudeAi = h.name.startsWith("claude.ai ");
      push(isClaudeAi ? "claudeai" : "other", {
        name: h.name,
        displayName: isClaudeAi ? h.name.slice("claude.ai ".length) : h.name,
        target: isClaudeAi ? "" : h.target,
        envKeys: [],
        health: h,
      });
    }
    return groups;
  }

  function stateOf(r: Row, scope: GroupKey): { cls: string; label: string } {
    if (scope === "drift") return { cls: "builtin", label: "" };
    if (r.disabled) return { cls: "off", label: t("mcp.state.disabled") };
    if (r.health) {
      return { cls: r.health.state, label: t(`mcp.state.${r.health.state}`) };
    }
    if (checking) return { cls: "checking", label: "" };
    return { cls: "unknown", label: t("mcp.state.unknown") };
  }

  async function login(name: string): Promise<void> {
    logins.set(name, "opening");
    render();
    const res = await api
      .loginClaudeMcp(cwd, name)
      .catch((err) => ({ ok: false as const, error: String(err) }));
    logins.set(name, res.ok ? "opened" : { error: res.error });
    render();
  }

  function select(name: string | null): void {
    selected = name;
    confirmLogout = false;
    logoutError = null;
  }

  async function logout(name: string): Promise<void> {
    if (!confirmLogout) {
      confirmLogout = true;
      render();
      return;
    }
    confirmLogout = false;
    const res = await api
      .logoutClaudeMcp(cwd, name)
      .catch((err) => ({ ok: false as const, error: String(err) }));
    logoutError = res.ok ? null : res.error;
    if (!res.ok) return render();
    logins.delete(name);
    await load();
  }

  function actionButton(key: string, label: string, run: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mcp-action";
    btn.dataset.focus = key;
    btn.textContent = label;
    btn.addEventListener("click", run);
    return btn;
  }

  function renderDetail(r: Row, scope: GroupKey, label: string): HTMLElement {
    const box = document.createElement("div");
    box.className = "mcp-detail";
    const line = (text: string, cls = "") => {
      if (!text) return;
      const p = document.createElement("p");
      p.className = cls;
      p.textContent = text;
      box.append(p);
    };
    line(label);
    line(r.target, "mcp-mono");
    if (r.envKeys.length) line(`env: ${r.envKeys.join(", ")}`, "mcp-mono");
    if (r.health?.state === "failed") line(r.health.detail || "", "is-error");
    if (logoutError) line(logoutError, "is-error");

    const actions = document.createElement("div");
    actions.className = "mcp-actions";
    const state = r.health?.state;
    const connector = scope === "claudeai";
    const remote = !!r.health && /^https?:/i.test(r.target || r.health.target);
    // "auth" rows already carry the sign-in button on the row itself.
    if (state === "failed" && (connector || remote)) actions.append(loginControl(r.name));
    if (connector) {
      // claude.ai holds a connector's sign-in, so it is managed there.
      actions.append(
        actionButton("manage", t("mcp.manage"), () => void api.openExternal(CONNECTORS_URL))
      );
    } else if (state === "connected" && remote) {
      const btn = actionButton(
        "logout",
        t(confirmLogout ? "mcp.logoutConfirm" : "mcp.logout"),
        () => void logout(r.name)
      );
      btn.classList.toggle("is-error", confirmLogout);
      actions.append(btn);
    }
    if (actions.childElementCount) box.append(actions);
    return box;
  }

  function loginControl(name: string): HTMLElement {
    const at = logins.get(name);
    if (at === "opened") {
      const done = document.createElement("span");
      done.className = "mcp-state";
      done.textContent = t("mcp.loginOpened");
      return done;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mcp-action";
    btn.dataset.focus = `login:${name}`;
    btn.disabled = at === "opening";
    btn.textContent = t("mcp.login");
    if (typeof at === "object") btn.classList.add("is-error");
    btn.addEventListener("click", () => void login(name));
    return btn;
  }

  function loginError(error: string): HTMLElement {
    const box = document.createElement("div");
    box.className = "mcp-detail";
    const p = document.createElement("p");
    p.className = "is-error";
    p.setAttribute("role", "alert");
    p.textContent = error === "claude_not_found" ? t("mcp.err.noCli") : error;
    box.append(p);
    return box;
  }

  function renderRow(r: Row, scope: GroupKey, quiet = false): HTMLElement {
    const li = document.createElement("li");
    li.className = "mcp-row";
    const st = stateOf(r, scope);
    li.dataset.state = st.cls;

    const line = document.createElement("div");
    line.className = "mcp-line";
    // The built-in server has nothing to show or do.
    const pick = document.createElement(scope === "drift" ? "div" : "button");
    pick.className = "mcp-pick";
    const open = selected === r.name && scope !== "drift";
    if (pick instanceof HTMLButtonElement) {
      pick.type = "button";
      pick.dataset.focus = `row:${r.name}`;
      pick.setAttribute("aria-expanded", String(open));
      pick.addEventListener("click", () => {
        select(open ? null : r.name);
        render();
      });
    }

    const dot = document.createElement("span");
    dot.className = "mcp-dot";
    dot.setAttribute("aria-hidden", "true");

    const main = document.createElement("div");
    main.className = "mcp-main";
    const name = document.createElement("span");
    name.className = "mcp-name";
    name.textContent = r.displayName;
    main.append(name);

    // Secondary line: the error if failing, else a compact target.
    const err = r.health?.state === "failed" ? shortError(r.health.detail) : "";
    const sub = err || (scope === "drift" ? "" : shortTarget(r));
    if (sub) {
      const subEl = document.createElement("span");
      subEl.className = err ? "mcp-sub is-error" : "mcp-sub";
      subEl.textContent = sub;
      const tip = [r.target, r.envKeys.length ? `env: ${r.envKeys.join(", ")}` : "", r.health?.detail || ""]
        .filter(Boolean)
        .join("\n");
      if (tip) subEl.title = tip;
      main.append(subEl);
    }

    pick.append(dot, main);
    line.append(pick);
    li.append(line);
    // Connected is the default — the dot says enough. Only call out the rest.
    if (st.cls === "auth") line.append(loginControl(r.name));
    else if (st.label && st.cls !== "connected" && !quiet) {
      const state = document.createElement("span");
      state.className = "mcp-state";
      state.textContent = st.label;
      line.append(state);
    }
    // The dot shares the row's state colour.
    pick.dataset.state = st.cls;
    pick.setAttribute("aria-label", `${r.displayName} — ${st.label || t("mcp.state.checking")}`);
    const failed = logins.get(r.name);
    if (typeof failed === "object") li.append(loginError(failed.error));
    if (open) li.append(renderDetail(r, scope, st.label));
    return li;
  }

  function renderSummary(): void {
    summaryEl.replaceChildren();
    summaryEl.dataset.kind = "";
    if (checking) {
      summaryEl.textContent = t("mcp.checking");
      summaryEl.dataset.kind = "checking";
      return;
    }
    if (healthError) {
      summaryEl.textContent =
        healthError === "claude_not_found"
          ? t("mcp.err.noCli")
          : t("mcp.err.health", { error: shortError(healthError) || healthError.slice(0, 80) });
      summaryEl.title = healthError;
      summaryEl.dataset.kind = "error";
      return;
    }
    const list = health || [];
    const counts: Array<[HealthState, number]> = [
      ["connected", list.filter((h) => h.state === "connected").length],
      ["auth", list.filter((h) => h.state === "auth").length],
      ["failed", list.filter((h) => h.state === "failed").length],
    ];
    for (const [state, n] of counts) {
      if (!n) continue;
      const item = document.createElement("span");
      item.className = "mcp-count";
      item.dataset.state = state;
      item.innerHTML = `<span class="mcp-dot" aria-hidden="true"></span>`;
      item.append(`${t(`mcp.state.${state}`)} ${n}`);
      summaryEl.append(item);
    }
  }

  function render(): void {
    renderSummary();
    refreshBtn.disabled = checking;
    refreshBtn.classList.toggle("is-spinning", checking);

    const groups = buildGroups();
    const sections: HTMLElement[] = [];
    for (const key of GROUP_ORDER) {
      let rows = groups.get(key);
      if (!rows?.length) continue;

      // claude.ai: unused connectors (need auth) fold away by default.
      let idle: Row[] = [];
      if (key === "claudeai") {
        idle = rows.filter((r) => r.health?.state === "auth");
        rows = rows.filter((r) => r.health?.state !== "auth");
      }
      // Problems first so they're seen without scrolling.
      rows = [...rows].sort(
        (a, b) =>
          Number(b.health?.state === "failed") - Number(a.health?.state === "failed")
      );

      const sec = document.createElement("section");
      sec.className = "mcp-group";
      const head = document.createElement("div");
      head.className = "mcp-group-head";
      const label = document.createElement("span");
      label.textContent = t(`mcp.group.${key}`);
      head.append(label);
      const ul = document.createElement("ul");
      ul.className = "mcp-list";
      for (const r of rows) ul.append(renderRow(r, key));

      if (idle.length) {
        const toggle = document.createElement("li");
        toggle.className = "mcp-row mcp-more";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.focus = "idle";
        btn.setAttribute("aria-expanded", showIdleConnectors ? "true" : "false");
        btn.innerHTML = `<span class="mcp-more-chev" aria-hidden="true">${icons.chevronRight(11)}</span>`;
        btn.append(t("mcp.idleConnectors", { n: String(idle.length) }));
        btn.addEventListener("click", () => {
          showIdleConnectors = !showIdleConnectors;
          render();
        });
        toggle.append(btn);
        ul.append(toggle);
        // The toggle already says these need auth — don't repeat it per row.
        if (showIdleConnectors) for (const r of idle) ul.append(renderRow(r, key, true));
      }

      sec.append(head, ul);
      sections.push(sec);
    }
    // Redrawing drops focus; put it back where the keyboard was.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.focus;
    bodyEl.replaceChildren(...sections);
    const items = focusables();
    const again = items.find((el) => el.dataset.focus === focused);
    if (again) again.focus();
    else if (wantFocus && items.length) items[0].focus();
    if (items.length) wantFocus = false;
  }

  function focusables(): HTMLElement[] {
    return Array.from(bodyEl.querySelectorAll<HTMLElement>("button[data-focus]:not(:disabled)"));
  }

  backdrop.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = focusables();
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    const next = at < 0 ? 0 : (at + step + items.length) % items.length;
    items[next].focus();
  });
  refreshBtn.addEventListener("click", () => void load());
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) {
      e.preventDefault();
      close();
    }
  });

  return { open, close, isOpen };
}

export type McpPaneController = ReturnType<typeof createMcpPane>;
