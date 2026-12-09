/**
 * 에이전트 tab: chat with personal AI agents (Pickle, Vooy, Cue, …) through the
 * user's own relay Worker. Sidebar = conversations + agent setup; the drawer over
 * the board = the chat (like the inbox preview). The main process
 * (electron/agent-relay.ts) owns the relay connection and polling.
 *
 * Agents never talk to each other directly: "넘기기" quotes one agent's answer
 * into the composer for another, and the user sends it. In a team room a
 * coordinator Claude card (electron/agent-lead.ts) does that routing instead.
 */
import type { AgentLeadCard, DesktopApi } from "../../electron/preload";
import type {
  JobStatus,
  RelayAgent,
  RelayRoom,
  RelayState,
  RoomDetail,
  RoomMessage,
} from "../../electron/agent-relay";
import { copyText } from "./clipboard.js";
import { leadStall } from "./agent-stall.js";
import { attachDrawerResize } from "./drawer-resize.js";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";
import { showToast } from "./toast.js";

type Api = Pick<
  DesktopApi,
  | "agentsState"
  | "agentsConnect"
  | "agentsDisconnect"
  | "agentsAdd"
  | "agentsRemove"
  | "agentsSetRole"
  | "agentsCopyPrompt"
  | "agentsSend"
  | "agentsRoom"
  | "agentsTeam"
  | "agentsLead"
  | "agentsReply"
  | "agentsRemoveRoom"
  | "onAgentsChanged"
  | "onAgentsFocus"
  | "openExternal"
>;

const INTERVALS = [2, 5, 10, 30];
const PRESETS = ["피클", "Vooy", "Cue", "키링"];
const COLORS = ["#7cc4a3", "#e3a46b", "#8fa8ff", "#e88fb8", "#c9b86a", "#6fc3d9"];
/** An agent counts as connected if it checked in within this window. */
const SEEN_MS = 2 * 60 * 60_000;
const QUOTE_MAX = 3_000;
const LEAD_COLOR = "var(--text-2)";

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  const same = d.toDateString() === new Date().toDateString();
  return `${same ? "" : `${d.getMonth() + 1}/${d.getDate()} `}${p(d.getHours())}:${p(d.getMinutes())}`;
}

function statusIcon(status: JobStatus | null): string {
  switch (status) {
    case "pending":
      return `<span class="au-ico">${icons.schedule(13)}</span>`;
    case "working":
      return `<span class="au-ico au-running">${icons.loading(13)}</span>`;
    case "needs_confirm":
      return `<span class="au-ico au-warn">${icons.alert(13)}</span>`;
    case "done":
      return `<span class="au-ico au-ok">${icons.check(13)}</span>`;
    default:
      return `<span class="au-ico">${icons.message(13)}</span>`;
  }
}

/** The status that needs attention most among a room's jobs. */
function roomStatus(statuses: JobStatus[]): JobStatus | null {
  for (const s of ["needs_confirm", "working", "pending", "done"] as const) if (statuses.includes(s)) return s;
  return null;
}

function errText(err: unknown): string {
  const m =
    err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err);
  const known = ["invalid_url", "missing_key", "unauthorized", "not_configured", "owner_key_not_set", "empty", "no_agents", "lead_limit"];
  return known.includes(m) ? t(`ag.err.${m}`) : m;
}

export function mountAgentsPane(deps: {
  api: Api;
  host: HTMLElement;
  /** Drawer over the board (shares the inbox preview's look). */
  stage: HTMLElement;
  show: () => void;
  onBadge: (count: number) => void;
  /** Open the coordinator Claude card of a team room on the board. */
  openLead: (card: AgentLeadCard) => void;
}): void {
  const { api, host, stage } = deps;
  let state: RelayState | null = null;
  /** Room shown in the drawer; "" = a new conversation, null = drawer closed. */
  let roomId: string | null = null;
  let detail: RoomDetail | null = null;
  /** Agents the composer sends to. */
  const picked = new Set<string>();
  /** New conversation goes to the coordinator instead of the picked agents. */
  let teamMode = false;
  let busy = false;
  /** Re-checks the open team room when its coordinator would count as stalled. */
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const isTeamRoom = () => !!roomId && !!(detail?.room.team ?? state?.rooms.find((r) => r.id === roomId)?.team);

  stage.innerHTML = `<div class="ib-drawer-grip" data-ag-grip role="separator" aria-orientation="vertical" aria-label="${escapeHtml(t("ag.resize"))}"></div><div class="ib-stage" data-ag-body></div>`;
  const body = stage.querySelector<HTMLElement>("[data-ag-body]")!;
  attachDrawerResize(stage, stage.querySelector<HTMLElement>("[data-ag-grip]")!, "drift.agents.drawerWidth");

  const agentName = (id: string) =>
    id === "lead" ? t("ag.lead") : state?.agents.find((a) => a.id === id)?.name ?? t("ag.removedAgent");
  const agentColor = (id: string) => {
    if (id === "lead") return LEAD_COLOR;
    const i = state?.agents.findIndex((a) => a.id === id) ?? -1;
    return i < 0 ? "var(--text-3)" : COLORS[i % COLORS.length];
  };

  /** Spinner on the clicked control while its request is in flight; returns the undo. */
  function markBusy(el: HTMLElement | null | undefined): () => void {
    if (!el) return () => {};
    const html = el.innerHTML;
    el.classList.add("is-busy");
    el.setAttribute("aria-busy", "true");
    if (el instanceof HTMLButtonElement || el instanceof HTMLSelectElement) el.disabled = true;
    if (el instanceof HTMLButtonElement) {
      const svg = el.querySelector("svg");
      if (svg) svg.outerHTML = icons.loading(svg.getAttribute("width") ? Number(svg.getAttribute("width")) : 13);
      else el.insertAdjacentHTML("afterbegin", icons.loading(13));
    }
    return () => {
      el.classList.remove("is-busy");
      el.removeAttribute("aria-busy");
      if (el instanceof HTMLButtonElement || el instanceof HTMLSelectElement) el.disabled = false;
      if (el instanceof HTMLButtonElement) el.innerHTML = html;
    };
  }

  async function run<T>(p: Promise<T>, el?: HTMLElement | null): Promise<T | null> {
    busy = true;
    const done = markBusy(el);
    try {
      return await p;
    } catch (err) {
      showToast(errText(err), "error");
      return null;
    } finally {
      busy = false;
      done();
    }
  }

  async function copyPrompt(agentId: string, rotate: boolean, minutes?: number, el?: HTMLElement | null): Promise<void> {
    if ((await run(api.agentsCopyPrompt(agentId, minutes, rotate), el)) !== null)
      showToast(t(rotate ? "ag.rotated" : "ag.copied", { name: agentName(agentId) }), "info");
  }

  function apply(next: RelayState): void {
    const wasConfigured = state?.configured;
    state = next;
    for (const id of [...picked]) if (!next.agents.some((a) => a.id === id)) picked.delete(id);
    if (!picked.size && next.agents[0]) picked.add(next.agents[0].id);
    deps.onBadge(next.jobs.filter((j) => j.status === "needs_confirm").length);
    if (wasConfigured !== next.configured || !host.firstElementChild) renderShell();
    renderStrip();
    renderModal();
    renderRooms();
    if (roomId && !next.rooms.some((r) => r.id === roomId)) closeRoom();
    else if (roomId) void loadRoom(roomId);
    else if (roomId === "") renderChips();
  }

  // ── Sidebar ────────────────────────────────────────────────────────────────

  function renderShell(): void {
    if (!state?.configured) {
      closeRoom();
      host.innerHTML = `
        <div class="ag-intro">
          ${icons.phone(26)}
          <button class="primary" type="button" data-act="settings">${escapeHtml(t("ag.connectRelay"))}</button>
        </div>`;
      return;
    }
    host.innerHTML = `
      <div class="sidebar-tools">
        <button class="primary" id="ag-new" type="button">${icons.plus(14)}<span>${escapeHtml(t("ag.newChat"))}</span></button>
      </div>
      <div class="ag-strip" id="ag-strip"></div>
      <div class="pk-error" id="ag-error"></div>
      <ul class="au-list" id="ag-rooms"></ul>`;
    host.querySelector("#ag-new")!.addEventListener("click", () => openRoom(""));
  }

  /** One line of agent pills under 새 대화: status at a glance, click opens settings. */
  function renderStrip(): void {
    const el = host.querySelector<HTMLElement>("#ag-strip");
    if (!el || !state?.configured) return;
    const err = host.querySelector<HTMLElement>("#ag-error");
    if (err) {
      err.textContent = state.error ? errText(new Error(state.error)) : "";
      err.title = err.textContent;
    }
    const now = Date.now();
    el.innerHTML = `${state.agents
      .map((a) => {
        const seen = !!a.lastSeenAt && now - a.lastSeenAt < SEEN_MS;
        const tip = a.lastSeenAt ? t("ag.lastSeen", { time: stamp(a.lastSeenAt) }) : t("ag.waiting");
        const act = a.lastSeenAt ? `data-act="chat" data-id="${escapeHtml(a.id)}"` : `data-act="settings"`;
        return `<button type="button" class="ag-pill" ${act} title="${escapeHtml(tip)}" style="--ag:${agentColor(a.id)}"><i class="ag-dot${seen ? " on" : ""}"></i>${escapeHtml(a.name)}</button>`;
      })
      .join("")}
      <button type="button" class="ag-pill ag-pill-gear" data-act="settings" title="${escapeHtml(t("ag.settings"))}" aria-label="${escapeHtml(t("ag.settings"))}">${
        state.agents.length ? icons.settings(12) : `${icons.plus(12)}<span>${escapeHtml(t("ag.addAgent"))}</span>`
      }</button>`;
  }

  host.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (el?.dataset.act === "settings") openModal();
    else if (el?.dataset.act === "chat" && el.dataset.id) {
      picked.clear();
      picked.add(el.dataset.id);
      openRoom("");
    }
  });

  // ── Settings modal ─────────────────────────────────────────────────────────

  let modal: HTMLElement | null = null;

  function openModal(): void {
    if (modal) return;
    modal = document.createElement("div");
    modal.className = "modal-backdrop";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.innerHTML = `<div class="modal modal-agents" role="document"></div>`;
    modal.addEventListener("mousedown", (e) => {
      if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", onModalKey, true);
    document.body.append(modal);
    renderModal();
    modal.querySelector<HTMLInputElement>("input")?.focus();
  }

  function closeModal(): void {
    document.removeEventListener("keydown", onModalKey, true);
    modal?.remove();
    modal = null;
  }

  function onModalKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeModal();
    }
  }

  function renderModal(): void {
    const box = modal?.querySelector<HTMLElement>(".modal-agents");
    if (!box || !state) return;
    // Keep what is being typed.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && box.contains(active) && (active.value || "role" in active.dataset)) return;

    if (!state.configured) {
      box.innerHTML = `
        <h2>${escapeHtml(t("ag.connectRelay"))}</h2>
        <p class="lead">${escapeHtml(t("ag.connectLead"))}</p>
        <form class="form-grid" id="ag-setup">
          <input class="au-in" id="ag-url" type="url" placeholder="https://drift-pickle-relay.….workers.dev" autocomplete="off" spellcheck="false" />
          <input class="au-in" id="ag-key" type="password" placeholder="${escapeHtml(t("ag.key"))}" autocomplete="off" />
          <div class="actions">
            <button type="button" class="ghost" data-close>${escapeHtml(t("ag.cancel"))}</button>
            <button type="submit" class="primary">${escapeHtml(t("ag.connect"))}</button>
          </div>
        </form>`;
      box.querySelector("[data-close]")!.addEventListener("click", closeModal);
      box.querySelector<HTMLFormElement>("#ag-setup")!.addEventListener("submit", (e) => {
        e.preventDefault();
        if (busy) return;
        const url = box.querySelector<HTMLInputElement>("#ag-url")!.value;
        const key = box.querySelector<HTMLInputElement>("#ag-key")!.value;
        void run(api.agentsConnect(url, key), box.querySelector<HTMLElement>("#ag-setup [type=submit]")).then((s) => {
          if (!s) return;
          (document.activeElement as HTMLElement | null)?.blur();
          apply(s);
        });
      });
      return;
    }

    const names = new Set(state.agents.map((a) => a.name));
    const presets = PRESETS.filter((n) => !names.has(n));
    const now = Date.now();
    const relayHost = (() => {
      try {
        return new URL(state.url).host;
      } catch {
        return state.url;
      }
    })();
    box.innerHTML = `
      <h2>${escapeHtml(t("ag.title"))}</h2>
      ${
        state.agents.length
          ? `<ul class="ag-mlist">${state.agents
              .map((a) => {
                const seen = !!a.lastSeenAt && now - a.lastSeenAt < SEEN_MS;
                const iv = state!.intervals[a.id] ?? 5;
                const sub = a.lastSeenAt ? t("ag.lastSeen", { time: stamp(a.lastSeenAt) }) : t("ag.waitingLong");
                return `<li class="ag-mrow${a.lastSeenAt ? "" : " waiting"}" data-id="${escapeHtml(a.id)}" style="--ag:${agentColor(a.id)}">
                  <i class="ag-dot${seen ? " on" : ""}"></i>
                  <span class="au-text"><span class="au-name">${escapeHtml(a.name)}</span><input class="ag-role" data-role maxlength="200" value="${escapeHtml(state!.roles[a.id] ?? "")}" placeholder="${escapeHtml(t("ag.rolePlaceholder"))}" aria-label="${escapeHtml(t("ag.role"))}" spellcheck="false" /><span class="au-sub">${escapeHtml(sub)}</span></span>
                  <select class="ag-iv" data-iv title="${escapeHtml(t("ag.intervalTip"))}" aria-label="${escapeHtml(t("ag.intervalTip"))}">${INTERVALS.map(
                    (m) => `<option value="${m}"${m === iv ? " selected" : ""}>${escapeHtml(t("ag.minutes", { n: String(m) }))}</option>`
                  ).join("")}</select>
                  ${
                    a.lastSeenAt
                      ? `<button type="button" class="icon ghost au-btn ag-subtle" data-act="copy" title="${escapeHtml(t("ag.copyPrompt"))}" aria-label="${escapeHtml(t("ag.copyPrompt"))}">${icons.copy(12)}</button>`
                      : `<button type="button" class="primary ag-copy" data-act="copy">${icons.copy(12)}<span>${escapeHtml(t("ag.copyPrompt"))}</span></button>`
                  }
                  <button type="button" class="icon ghost au-btn ag-subtle" data-act="rotate" title="${escapeHtml(t("ag.rotate"))}" aria-label="${escapeHtml(t("ag.rotate"))}">${icons.key(12)}</button>
                  <button type="button" class="icon ghost au-btn ag-subtle" data-act="remove" title="${escapeHtml(t("ag.remove"))}" aria-label="${escapeHtml(t("ag.remove"))}">${icons.trash(12)}</button>
                </li>`;
              })
              .join("")}</ul>`
          : `<p class="lead">${escapeHtml(t("ag.noAgents"))}</p>`
      }
      <div class="ag-add">
        ${presets
          .map((n) => `<button type="button" class="ag-pill ag-add-btn" data-add="${escapeHtml(n)}">${icons.plus(11)}${escapeHtml(n)}</button>`)
          .join("")}
        <button type="button" class="ag-pill ag-add-btn" data-add="">${icons.plus(11)}${escapeHtml(t("ag.custom"))}</button>
      </div>
      <form class="ag-custom hidden" id="ag-custom">
        <input class="au-in" id="ag-name" maxlength="40" placeholder="${escapeHtml(t("ag.name"))}" />
        <button type="submit" class="primary">${escapeHtml(t("ag.add"))}</button>
      </form>
      <div class="ag-section">
        <div class="ag-relay">
          <span class="au-sub">${escapeHtml(t("ag.relay"))}</span>
          <code title="${escapeHtml(state.url)}">${escapeHtml(relayHost)}</code>
          <button type="button" class="ghost pk-danger" id="ag-disconnect">${escapeHtml(t("ag.disconnect"))}</button>
        </div>
      </div>
      <div class="actions"><button type="button" class="primary" data-close>${escapeHtml(t("ag.done"))}</button></div>`;

    box.querySelector("[data-close]")!.addEventListener("click", closeModal);
    box.querySelectorAll<HTMLElement>(".ag-mrow").forEach((li) => {
      const id = li.dataset.id!;
      li.querySelector<HTMLSelectElement>("[data-iv]")!.addEventListener("change", (e) => {
        const sel = e.target as HTMLSelectElement;
        const m = Number(sel.value);
        void run(api.agentsCopyPrompt(id, m, false), sel).then((r) => {
          if (r !== null) showToast(t("ag.intervalCopied", { name: agentName(id), n: String(m) }), "info");
        });
      });
      const roleIn = li.querySelector<HTMLInputElement>("[data-role]")!;
      roleIn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) roleIn.blur();
      });
      roleIn.addEventListener("change", () => {
        // Not through run(): a quick local save shouldn't block the click that caused the blur.
        api.agentsSetRole(id, roleIn.value).then(apply, (err) => showToast(errText(err), "error"));
      });
      li.addEventListener("click", (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
        const act = btn?.dataset.act;
        if (busy) return;
        if (act === "copy") void copyPrompt(id, false, Number(li.querySelector<HTMLSelectElement>("[data-iv]")!.value), btn);
        else if (act === "rotate" && confirm(t("ag.rotateConfirm", { name: agentName(id) }))) void copyPrompt(id, true, undefined, btn);
        else if (act === "remove" && confirm(t("ag.removeConfirm", { name: agentName(id) })))
          void run(api.agentsRemove(id), btn).then((s) => s && apply(s));
      });
    });
    const nameIn = box.querySelector<HTMLInputElement>("#ag-name")!;
    const custom = box.querySelector<HTMLFormElement>("#ag-custom")!;
    const add = (name: string, el: HTMLElement | null) => {
      if (!name || busy) return;
      void run(api.agentsAdd(name), el).then(async (r) => {
        if (!r) return;
        nameIn.value = "";
        (document.activeElement as HTMLElement | null)?.blur();
        apply(r.state);
        // apply() re-rendered the modal; spin the new agent's copy button.
        const copyBtn = modal?.querySelector<HTMLElement>(`.ag-mrow[data-id="${CSS.escape(r.id)}"] [data-act="copy"]`);
        await copyPrompt(r.id, false, undefined, copyBtn);
      });
    };
    box.querySelectorAll<HTMLElement>("[data-add]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const name = btn.dataset.add!;
        if (name) add(name, btn);
        else {
          custom.classList.remove("hidden");
          nameIn.focus();
        }
      })
    );
    custom.addEventListener("submit", (e) => {
      e.preventDefault();
      add(nameIn.value.trim(), custom.querySelector<HTMLElement>("[type=submit]"));
    });
    box.querySelector("#ag-disconnect")!.addEventListener("click", () => {
      if (!busy && confirm(t("ag.disconnectConfirm")))
        void run(api.agentsDisconnect(), box.querySelector<HTMLElement>("#ag-disconnect")).then((s) => s && apply(s));
    });
  }

  function roomRow(r: RelayRoom): HTMLLIElement {
    const jobs = state!.jobs.filter((j) => j.roomId === r.id);
    const who = [...new Set(jobs.map((j) => agentName(j.agentId)))].join(", ");
    const li = document.createElement("li");
    li.className = `au-item pk-item${roomId === r.id ? " active" : ""}`;
    li.innerHTML = `
      <div class="au-row">
        <button type="button" class="au-main" data-act="open">
          ${statusIcon(roomStatus(jobs.map((j) => j.status)))}
          <span class="au-text">
            <span class="au-name">${escapeHtml(r.title)}</span>
            <span class="au-sub">${escapeHtml([who, stamp(r.updatedAt)].filter(Boolean).join(" · "))}</span>
          </span>
        </button>
        <button type="button" class="icon ghost au-btn" data-act="remove" title="${escapeHtml(t("ag.removeChat"))}" aria-label="${escapeHtml(t("ag.removeChat"))}">${icons.trash(13)}</button>
      </div>`;
    li.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "open") {
        if (roomId === r.id) closeRoom();
        else openRoom(r.id);
      } else if (act === "remove") {
        const live = jobs.some((j) => j.status !== "done");
        if (!busy && (!live || confirm(t("ag.removeChatConfirm"))))
          void run(api.agentsRemoveRoom(r.id), (e.target as HTMLElement).closest<HTMLElement>("[data-act]")).then((s) => s && apply(s));
      }
    });
    return li;
  }

  function renderRooms(): void {
    const list = host.querySelector<HTMLUListElement>("#ag-rooms");
    if (!list || !state?.configured) return;
    list.replaceChildren(...state.rooms.map(roomRow));
    if (!state.rooms.length) {
      const li = document.createElement("li");
      li.className = "au-empty";
      li.textContent = t("ag.noChats");
      list.append(li);
    }
  }

  // ── Drawer (chat) ──────────────────────────────────────────────────────────

  function openRoom(id: string): void {
    roomId = id;
    detail = null;
    stage.classList.add("open");
    renderStage();
    renderRooms();
    if (id) void loadRoom(id);
    else body.querySelector<HTMLTextAreaElement>("[data-ag-input]")?.focus();
  }

  function closeRoom(): void {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = null;
    roomId = null;
    detail = null;
    stage.classList.remove("open");
    body.innerHTML = "";
    renderRooms();
  }

  async function loadRoom(id: string): Promise<void> {
    try {
      const d = await api.agentsRoom(id);
      if (roomId !== id) return;
      detail = d;
      renderThread();
      renderTitle();
    } catch (err) {
      if (roomId === id) showToast(errText(err), "error");
    }
  }

  function renderStage(): void {
    body.innerHTML = `
      <div class="ib-stage-bar">
        <span class="ag-title" data-ag-title></span>
        <button type="button" class="icon ghost hidden" data-act="lead" title="${escapeHtml(t("ag.openLead"))}" aria-label="${escapeHtml(t("ag.openLead"))}">${icons.sparkles(14)}</button>
        <button type="button" class="icon ghost ib-close" data-act="close" title="${escapeHtml(t("ag.close"))}" aria-label="${escapeHtml(t("ag.close"))}">${icons.close(14)}</button>
      </div>
      <div class="ib-stage-scroll ag-thread" data-ag-thread></div>
      <div class="ag-composer">
        <div class="ag-chips" data-ag-chips></div>
        <textarea class="au-in ag-input" data-ag-input rows="3" placeholder="${escapeHtml(t("ag.placeholder"))}"></textarea>
        <div class="ag-composer-row">
          <button type="button" class="primary pk-send" data-act="send">${icons.paperPlane(13)}<span>${escapeHtml(t("ag.send"))}</span></button>
        </div>
      </div>`;
    renderTitle();
    renderChips();
    renderThread();
    const input = body.querySelector<HTMLTextAreaElement>("[data-ag-input]")!;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) {
        e.preventDefault();
        void send();
      }
    });
  }

  function renderTitle(): void {
    const el = body.querySelector<HTMLElement>("[data-ag-title]");
    if (el) el.textContent = roomId ? detail?.room.title ?? state?.rooms.find((r) => r.id === roomId)?.title ?? "" : t("ag.newChat");
    body.querySelector<HTMLElement>('[data-act="lead"]')?.classList.toggle("hidden", !isTeamRoom());
  }

  function renderChips(): void {
    const el = body.querySelector<HTMLElement>("[data-ag-chips]");
    const input = body.querySelector<HTMLTextAreaElement>("[data-ag-input]");
    if (!el || !state) return;
    const team = roomId === "" ? teamMode : isTeamRoom();
    if (input) input.placeholder = t(team ? "ag.teamPlaceholder" : "ag.placeholder");
    if (!state.agents.length) {
      el.innerHTML = `<button type="button" class="ghost ag-chip-empty" data-act="settings">${escapeHtml(t("ag.addFirst"))}</button>`;
      return;
    }
    // In a team room the coordinator picks the agents.
    if (isTeamRoom()) {
      el.innerHTML = "";
      return;
    }
    const teamChip =
      roomId === ""
        ? `<button type="button" class="ag-chip ag-chip-team${teamMode ? " on" : ""}" data-act="team" aria-pressed="${teamMode}" title="${escapeHtml(t("ag.teamTip"))}">${icons.sparkles(11)}${escapeHtml(t("ag.team"))}</button>`
        : "";
    el.innerHTML =
      teamChip +
      (teamMode && roomId === ""
        ? ""
        : state.agents
            .map(
              (a) =>
                `<button type="button" class="ag-chip${picked.has(a.id) ? " on" : ""}" data-chip="${escapeHtml(a.id)}" style="--ag:${agentColor(a.id)}" aria-pressed="${picked.has(a.id)}">${escapeHtml(a.name)}</button>`
            )
            .join(""));
  }

  function bubble(m: RoomMessage, openQuestion: string | null): string {
    if (m.author === "me") {
      const to = m.targets.map(agentName).join(", ");
      const label = m.kind === "answer" ? t("ag.answerTo", { to }) : to ? `→ ${to}` : "";
      return `<div class="ag-msg me">
        <div class="ag-bubble">${renderMarkdown(m.text)}</div>
        <div class="ag-meta">${escapeHtml([label, stamp(m.createdAt)].filter(Boolean).join(" · "))}</div>
      </div>`;
    }
    if (m.author === "lead") {
      const to = m.targets.map(agentName).join(", ");
      const label = m.kind === "answer" ? t("ag.answerTo", { to }) : to ? `→ ${to}` : "";
      const attach = m.attach
        ? `<details class="ag-attach"><summary>${escapeHtml(t("ag.attach"))}</summary><div class="msg-body md">${renderMarkdown(m.attach)}</div></details>`
        : "";
      return `<div class="ag-msg agent lead" style="--ag:${LEAD_COLOR}">
        <div class="ag-name">${escapeHtml(t("ag.lead"))}${label ? ` ${escapeHtml(label)}` : ""}<span>${escapeHtml(stamp(m.createdAt))}</span></div>
        <div class="ag-bubble msg-body md">${renderMarkdown(m.text)}</div>
        ${attach}
      </div>`;
    }
    const name = agentName(m.author);
    // In a team room the coordinator forwards; no manual forward buttons.
    const others = isTeamRoom() ? [] : state!.agents.filter((a) => a.id !== m.author);
    const question = m.kind === "question";
    const replyBox =
      question && m.jobId && m.jobId === openQuestion
        ? `<div class="ag-reply"><textarea class="au-in" data-reply="${escapeHtml(m.jobId)}" rows="2" placeholder="${escapeHtml(t("ag.replyPlaceholder"))}"></textarea>
             <button type="button" class="primary" data-act="reply" data-job="${escapeHtml(m.jobId)}">${escapeHtml(t("ag.reply"))}</button></div>`
        : "";
    const actions = question
      ? ""
      : `<div class="ag-actions">
          <button type="button" class="icon ghost au-btn" data-act="copy" data-msg="${escapeHtml(m.id)}" title="${escapeHtml(t("ag.copy"))}" aria-label="${escapeHtml(t("ag.copy"))}">${icons.copy(12)}</button>
          ${others
            .map(
              (a) =>
                `<button type="button" class="ag-fwd" data-act="forward" data-msg="${escapeHtml(m.id)}" data-to="${escapeHtml(a.id)}" style="--ag:${agentColor(a.id)}">${escapeHtml(t("ag.forward", { name: a.name }))}</button>`
            )
            .join("")}
        </div>`;
    return `<div class="ag-msg agent${question ? " question" : ""}" style="--ag:${agentColor(m.author)}">
      <div class="ag-name">${escapeHtml(name)}${question ? ` · ${escapeHtml(t("ag.asks"))}` : ""}<span>${escapeHtml(stamp(m.createdAt))}</span></div>
      <div class="ag-bubble msg-body md">${renderMarkdown(m.text)}</div>
      ${replyBox}${actions}
    </div>`;
  }

  /** Warning + reopen button when the team room's coordinator has gone quiet. */
  function stallNote(): string {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = null;
    if (!detail || !detail.room.team) return "";
    const stall = leadStall(detail.messages, detail.jobs);
    if (!stall) return "";
    const wait = stall.at - Date.now();
    if (wait > 0) {
      const id = detail.room.id;
      stallTimer = setTimeout(() => {
        stallTimer = null;
        if (roomId === id) void loadRoom(id);
      }, wait + 1_000);
      return "";
    }
    return `<div class="ag-stall">${icons.alert(13)}<span>${escapeHtml(t(stall.kind === "start" ? "ag.stallStart" : "ag.stallIdle"))}</span>
      <button type="button" class="ghost" data-act="lead">${escapeHtml(t("ag.reopenLead"))}</button></div>`;
  }

  function renderThread(): void {
    const el = body.querySelector<HTMLElement>("[data-ag-thread]");
    if (!el) return;
    // Don't wipe an answer being typed.
    const typing = el.querySelector<HTMLTextAreaElement>("[data-reply]");
    if (typing && typing.value.trim()) return;
    if (!roomId) {
      el.innerHTML = `<div class="ib-stage-empty">${icons.message(28)}<p>${escapeHtml(t("ag.newChatHint"))}</p></div>`;
      return;
    }
    if (!detail) {
      el.innerHTML = `<div class="ib-stage-empty">${icons.loading(20)}</div>`;
      return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    // Latest question per job that is still waiting for an answer.
    const waiting = new Set(detail.jobs.filter((j) => j.status === "needs_confirm").map((j) => j.id));
    const lastQuestion = new Map<string, string>();
    for (const m of detail.messages) if (m.kind === "question" && m.jobId) lastQuestion.set(m.jobId, m.id);
    const pending = detail.jobs.filter((j) => j.status === "pending" || j.status === "working");
    el.innerHTML = `<div class="ag-msgs">
      ${detail.messages
        .map((m) => bubble(m, m.jobId && waiting.has(m.jobId) && lastQuestion.get(m.jobId) === m.id ? m.jobId : null))
        .join("")}
      ${pending
        .map(
          (j) =>
            `<div class="ag-status" style="--ag:${agentColor(j.agentId)}">${statusIcon(j.status)}<span>${escapeHtml(
              `${agentName(j.agentId)} · ${t(`ag.status.${j.status}`)}`
            )}</span></div>`
        )
        .join("")}
      ${stallNote()}
    </div>`;
    if (atBottom || !el.dataset.room || el.dataset.room !== roomId) el.scrollTop = el.scrollHeight;
    el.dataset.room = roomId;
  }

  async function send(): Promise<void> {
    const input = body.querySelector<HTMLTextAreaElement>("[data-ag-input]");
    const text = input?.value.trim();
    if (!input || !text || busy || roomId === null) return;
    const team = roomId === "" ? teamMode : isTeamRoom();
    const agents = team ? [] : [...picked];
    if (!team && !agents.length) {
      showToast(t("ag.err.no_agents"), "error");
      return;
    }
    const sendBtn = body.querySelector<HTMLElement>('[data-act="send"]');
    input.readOnly = true;
    const r = await run(
      roomId === "" && team
        ? api.agentsTeam(text).then((x) => (deps.openLead(x.lead), x))
        : api.agentsSend({ roomId: roomId || null, text, agents }),
      sendBtn
    );
    input.readOnly = false;
    if (!r) return;
    input.value = "";
    const wasNew = !roomId;
    roomId = r.roomId;
    apply(r.state);
    if (wasNew) renderTitle();
  }

  body.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const a = el.closest<HTMLAnchorElement>("a[href]");
    if (a) {
      e.preventDefault();
      if (/^https?:\/\//.test(a.href)) void api.openExternal(a.href);
      return;
    }
    const chip = el.closest<HTMLElement>("[data-chip]");
    if (chip) {
      const id = chip.dataset.chip!;
      if (picked.has(id)) picked.delete(id);
      else picked.add(id);
      renderChips();
      return;
    }
    const btn = el.closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const msg = detail?.messages.find((m) => m.id === btn.dataset.msg);
    if (act === "close") closeRoom();
    else if (act === "send") void send();
    else if (act === "team") {
      teamMode = !teamMode;
      renderChips();
    } else if (act === "lead" && roomId) {
      void run(api.agentsLead(roomId), btn).then((card) => card && deps.openLead(card));
    }
    else if (act === "settings") openModal(); else if (act === "copy" && msg) {
      void copyText(msg.text).then((ok) => showToast(t(ok ? "ag.copiedText" : "ag.copyFailed"), ok ? "info" : "error"));
    } else if (act === "forward" && msg) {
      const input = body.querySelector<HTMLTextAreaElement>("[data-ag-input]")!;
      const quoted = (msg.text.length > QUOTE_MAX ? `${msg.text.slice(0, QUOTE_MAX)}…` : msg.text)
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      input.value = `> **${agentName(msg.author)}**\n${quoted}\n\n${input.value}`;
      picked.clear();
      picked.add(btn.dataset.to!);
      renderChips();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollTop = input.scrollHeight;
    } else if (act === "reply") {
      const jobId = btn.dataset.job!;
      const box = body.querySelector<HTMLTextAreaElement>(`[data-reply="${CSS.escape(jobId)}"]`);
      const text = box?.value.trim();
      if (!text || busy) return;
      void run(api.agentsReply(jobId, text), btn).then((s) => {
        if (!s) return;
        if (box) box.value = "";
        apply(s);
      });
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || roomId === null || stage.classList.contains("hidden")) return;
    if ((e.target as HTMLElement | null)?.closest?.("textarea, input")) return;
    closeRoom();
  });

  api.onAgentsChanged(apply);
  api.onAgentsFocus((id) => {
    deps.show();
    if (id) openRoom(id);
  });
  void api.agentsState().then(apply);
}
