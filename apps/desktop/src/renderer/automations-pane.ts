/**
 * 자동화 tab: scheduled Claude actions. The list lives in the sidebar; a row
 * expands in place into its editor + recent runs. State comes from the main
 * process (automations.ts), which owns the scheduler.
 */
import type { DesktopApi } from "../../electron/preload";
import type {
  AutomationInput,
  AutomationsState,
} from "../../electron/automations";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";

type Api = Pick<
  DesktopApi,
  | "listAutomations"
  | "upsertAutomation"
  | "setAutomationEnabled"
  | "removeAutomation"
  | "runAutomation"
  | "dismissAutomationMissed"
  | "onAutomationsChanged"
  | "onAutomationFocus"
  | "pickDirectory"
>;

type Item = AutomationsState["items"][number];
type Run = AutomationsState["runs"][number];

export type AutomationsPane = {
  /** Unseen missed runs — drives the rail badge. */
  missedCount: () => number;
};

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];

function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function dayName(d: number): string {
  return t(`auto.day.${DAY_KEYS[d]}`);
}

function scheduleLabel(days: number[], time: string): string {
  if (days.length === 0) return time;
  let when: string;
  if (days.length === 7) when = t("auto.everyday");
  else if (days.length === 5 && WEEKDAYS.every((d) => days.includes(d))) when = t("auto.weekdays");
  else when = days.map(dayName).join("");
  return `${when} ${time}`;
}

function whenLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const day0 = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(d) - day0(today)) / 86_400_000);
  const base = diff === 0 ? t("auto.today") : diff === 1 ? t("auto.tomorrow") : dayName(d.getDay());
  return `${base} ${hhmm(ms)}`;
}

function runStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${hhmm(ms)}`;
}

function statusIcon(item: Item, running: boolean): string {
  if (running) return `<span class="au-ico au-running">${icons.loading(13)}</span>`;
  if (item.lastResult === "error") return `<span class="au-ico au-bad">${icons.alert(13)}</span>`;
  if (item.lastResult === "missed") return `<span class="au-ico au-warn">${icons.alert(13)}</span>`;
  if (item.lastResult === "ok" || item.lastResult === "opened")
    return `<span class="au-ico au-ok">${icons.check(13)}</span>`;
  return "";
}

export function mountAutomationsPane(deps: {
  api: Api;
  host: HTMLElement;
  onMissedChange: (count: number) => void;
  show: () => void;
}): AutomationsPane {
  const { api, host } = deps;
  let state: AutomationsState = { items: [], runs: [], running: [] };
  /** Item being edited in the modal ("__new__" for a fresh one). */
  let openId: string | null = null;
  let backdrop: HTMLElement | null = null;
  let editor: HTMLElement | null = null;
  let draftDays: number[] = [];

  host.innerHTML = `
    <div class="sidebar-tools">
      <button class="primary" id="au-new" type="button">
        ${icons.plus(14)}<span>${escapeHtml(t("auto.new"))}</span>
      </button>
    </div>
    <ul class="au-list" id="au-list"></ul>
  `;
  const listEl = host.querySelector<HTMLUListElement>("#au-list")!;

  const missedCount = () => state.items.filter((i) => i.enabled && i.missedDueAt).length;

  function applyState(next: AutomationsState): void {
    const wasRunning = new Set(state.running);
    state = next;
    render();
    // Start ripple / finish glow on the rows whose run just began or ended.
    const flash = (id: string, cls: string, ms: number) => {
      const li = host.querySelector<HTMLElement>(`.au-item[data-id="${CSS.escape(id)}"]`);
      if (!li) return;
      li.classList.add(cls);
      window.setTimeout(() => li.classList.remove(cls), ms);
    };
    for (const id of next.running) if (!wasRunning.has(id)) flash(id, "is-start", 1200);
    for (const id of wasRunning) if (!next.running.includes(id)) flash(id, "is-done", 1600);
    deps.onMissedChange(missedCount());
  }

  async function act<T extends AutomationsState>(p: Promise<T>): Promise<void> {
    try {
      applyState(await p);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  async function runNow(item: Item): Promise<void> {
    const res = await api.runAutomation(item.id);
    if (!res.ok && res.error) {
      const key = ["no_prompt", "no_window", "already_running"].includes(res.error)
        ? `auto.err.${res.error}`
        : "";
      showToast(key ? t(key) : res.error, "error");
    }
  }

  function rowEl(item: Item): HTMLLIElement {
    const running = state.running.includes(item.id);
    const li = document.createElement("li");
    li.className = running ? "au-item is-running" : "au-item";
    li.dataset.id = item.id;
    const missed = item.enabled && item.missedDueAt;
    const sub = missed
      ? `<span class="au-warn">${escapeHtml(t("auto.missed", { time: whenLabel(item.missedDueAt!) }))}</span>`
      : escapeHtml(
          [
            scheduleLabel(item.schedule.days, item.schedule.time),
            item.enabled && item.nextRunAt ? whenLabel(item.nextRunAt) : "",
          ]
            .filter(Boolean)
            .join(" · ")
        );
    li.innerHTML = `
      <div class="au-row">
        <button type="button" class="au-main" data-act="open">
          ${statusIcon(item, running)}
          <span class="au-text">
            <span class="au-name">${escapeHtml(item.name)}</span>
            <span class="au-sub">${sub}</span>
          </span>
        </button>
        ${
          missed
            ? `<button type="button" class="icon ghost au-btn" data-act="run-missed" title="${escapeHtml(t("auto.runNow"))}">${icons.play(13)}</button>
               <button type="button" class="icon ghost au-btn" data-act="dismiss" title="${escapeHtml(t("auto.dismiss"))}">${icons.close(13)}</button>`
            : ""
        }
        <label class="au-switch" title="${escapeHtml(t("auto.enabled"))}">
          <input type="checkbox" data-act="toggle" ${item.enabled ? "checked" : ""} />
          <span></span>
        </label>
      </div>
    `;
    return li;
  }

  function renderRows(): void {
    const rows = state.items.map(rowEl);
    listEl.replaceChildren(...rows);
    if (rows.length === 0) {
      listEl.innerHTML = `<li class="au-empty">${escapeHtml(t("auto.empty"))}</li>`;
    }
  }

  function render(): void {
    renderRows();
    if (openId && openId !== "__new__") {
      const item = state.items.find((i) => i.id === openId);
      if (item) renderRuns(item);
      else closeModal();
    }
  }

  function runsFor(id: string): Run[] {
    return state.runs.filter((r) => r.automationId === id).slice(0, 8);
  }

  function renderRuns(item: Item): void {
    const box = editor?.querySelector<HTMLElement>(".au-runs");
    if (!box) return;
    const runs = runsFor(item.id);
    box.innerHTML = runs
      .map((r) => {
        const body = r.text
          ? `<pre class="au-run-text hidden">${escapeHtml(r.text)}</pre>`
          : "";
        return `<div class="au-run" data-run="${escapeHtml(r.id)}">
          <button type="button" class="au-run-head" ${r.text ? "" : "disabled"}>
            <span class="au-ico ${r.ok ? "au-ok" : "au-bad"}">${r.ok ? icons.check(12) : icons.alert(12)}</span>
            <span>${escapeHtml(runStamp(r.at))}</span>
          </button>${body}</div>`;
      })
      .join("");
  }

  function fmtTime(v: string): string {
    const [h, m] = v.split(":").map(Number);
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${t(h < 12 ? "auto.am" : "auto.pm")} ${hh}:${String(m).padStart(2, "0")}`;
  }

  function syncTime(): void {
    const label = editor?.querySelector(".au-time-label");
    if (label) label.textContent = fmtTime(field("time").value || "18:00");
  }

  function renderTimePop(): void {
    const pop = editor!.querySelector<HTMLElement>(".au-timepop")!;
    const [h, m] = (field("time").value || "18:00").split(":").map(Number);
    const pm = h >= 12;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const mins = Array.from({ length: 12 }, (_, i) => i * 5);
    if (!mins.includes(m)) mins.push(m), mins.sort((a, b) => a - b);
    const col = (items: { v: number; label: string; on: boolean; k: string }[]) =>
      `<div class="au-tcol">${items
        .map((i) => `<button type="button" class="au-topt${i.on ? " on" : ""}" data-tk="${i.k}" data-tv="${i.v}">${i.label}</button>`)
        .join("")}</div>`;
    pop.innerHTML =
      col([
        { v: 0, label: t("auto.am"), on: !pm, k: "ap" },
        { v: 1, label: t("auto.pm"), on: pm, k: "ap" },
      ]) +
      col(Array.from({ length: 12 }, (_, i) => i + 1).map((v) => ({ v, label: String(v), on: v === h12, k: "h" }))) +
      col(mins.map((v) => ({ v, label: String(v).padStart(2, "0"), on: v === m, k: "m" })));
    pop.querySelector(".au-tcol:nth-child(3) .on, .au-tcol:nth-child(2) .on")?.scrollIntoView({ block: "nearest" });
    pop.querySelectorAll(".au-tcol").forEach((c) => c.querySelector(".on")?.scrollIntoView({ block: "center" }));
  }

  function setTime(kind: string, v: number): void {
    const [h, m] = (field("time").value || "18:00").split(":").map(Number);
    let pm = h >= 12;
    let h12 = h % 12 === 0 ? 12 : h % 12;
    let mm = m;
    if (kind === "ap") pm = v === 1;
    else if (kind === "h") h12 = v;
    else mm = v;
    const H = (h12 % 12) + (pm ? 12 : 0);
    field("time").value = `${String(H).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    syncTime();
    renderTimePop();
  }

  function buildEditor(item: Item | null): HTMLElement {
    const el = document.createElement("div");
    el.className = "modal modal-automation";
    const a = item?.action;
    draftDays = [...(item?.schedule.days ?? WEEKDAYS)];
    el.innerHTML = `
      <input type="text" class="au-in" data-f="name" placeholder="${escapeHtml(t("auto.f.name"))}" value="${escapeHtml(item?.name ?? "")}" />
      <div class="au-days">
        ${[1, 2, 3, 4, 5, 6, 0]
          .map(
            (d) =>
              `<button type="button" class="au-day${draftDays.includes(d) ? " on" : ""}" data-day="${d}">${escapeHtml(dayName(d))}</button>`
          )
          .join("")}
      </div>
      <div class="au-timewrap">
        <input type="hidden" data-f="time" value="${escapeHtml(item?.schedule.time ?? "18:00")}" />
        <button type="button" class="au-in au-time" data-act="time"><span class="au-time-label"></span></button>
        <div class="au-timepop hidden"></div>
      </div>
      <div class="au-folder">
        <input type="text" class="au-in" data-f="cwd" placeholder="${escapeHtml(t("auto.f.cwd"))}" value="${escapeHtml(a?.cwd ?? "")}" />
        <button type="button" class="icon ghost au-btn" data-act="pick" title="${escapeHtml(t("auto.f.pick"))}">${icons.folderOpen(14)}</button>
      </div>
      <textarea class="au-in au-prompt" data-f="prompt" rows="3" placeholder="${escapeHtml(t("auto.f.prompt"))}">${escapeHtml(a?.prompt ?? "")}</textarea>
      <div class="au-actions">
        <button type="button" class="primary" data-act="save">${escapeHtml(t("auto.save"))}</button>
        ${item ? `<button type="button" data-act="run">${escapeHtml(t("auto.runNow"))}</button>` : ""}
        <span class="au-spacer"></span>
        ${item ? `<button type="button" class="icon ghost au-btn" data-act="delete" title="${escapeHtml(t("auto.delete"))}">${icons.trash(14)}</button>` : ""}
      </div>
      <div class="au-runs"></div>
    `;
    return el;
  }

  function field(f: string): HTMLInputElement | HTMLTextAreaElement {
    return editor!.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-f="${f}"]`)!;
  }

  function readInput(id?: string): AutomationInput {
    // Mode is not editable in the UI yet; keep whatever the item already has.
    const prev = id ? state.items.find((i) => i.id === id)?.action : undefined;
    return {
      id,
      name: field("name").value.trim(),
      schedule: { days: [...draftDays].sort((x, y) => x - y), time: field("time").value || "18:00" },
      action: {
        kind: "claude",
        cwd: field("cwd").value.trim(),
        prompt: field("prompt").value.trim(),
        mode: prev?.mode ?? "card",
        ...(prev?.allowedTools ? { allowedTools: prev.allowedTools } : {}),
      },
    };
  }

  function closeModal(): void {
    backdrop?.remove();
    backdrop = null;
    editor = null;
    openId = null;
    window.removeEventListener("keydown", onKey, true);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    closeModal();
  }

  function openModal(item: Item | null): void {
    closeModal();
    openId = item?.id ?? "__new__";
    editor = buildEditor(item);
    backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.append(editor);
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) closeModal();
    });
    backdrop.addEventListener("click", onClick);
    document.body.append(backdrop);
    window.addEventListener("keydown", onKey, true);
    syncTime();
    if (item) renderRuns(item);
    else field("name").focus();
  }

  // ── Events ──

  host.querySelector("#au-new")!.addEventListener("click", () => openModal(null));

  function onClick(e: Event): void {
    const target = e.target as HTMLElement;
    const pop = editor?.querySelector<HTMLElement>(".au-timepop");
    const opt = target.closest<HTMLElement>(".au-topt");
    if (opt) {
      setTime(opt.dataset.tk!, Number(opt.dataset.tv));
      return;
    }
    if (target.closest('[data-act="time"]')) {
      if (pop?.classList.toggle("hidden") === false) renderTimePop();
      return;
    }
    if (pop && !target.closest(".au-timepop")) pop.classList.add("hidden");
    const btn = target.closest<HTMLElement>("[data-act],[data-day],.au-run-head");
    if (!btn) return;
    const rowId = target.closest<HTMLElement>(".au-item")?.dataset.id;
    const id = rowId ?? (openId !== "__new__" ? openId : null);
    const item = id ? state.items.find((i) => i.id === id) : undefined;

    if (btn.classList.contains("au-run-head")) {
      btn.parentElement?.querySelector(".au-run-text")?.classList.toggle("hidden");
      return;
    }
    if (btn.dataset.day !== undefined) {
      const d = Number(btn.dataset.day);
      draftDays = draftDays.includes(d) ? draftDays.filter((x) => x !== d) : [...draftDays, d];
      btn.classList.toggle("on", draftDays.includes(d));
      return;
    }
    switch (btn.dataset.act) {
      case "open":
        if (item) openModal(item);
        return;
      case "run-missed":
        if (item) void runNow(item);
        return;
      case "dismiss":
        if (item) void act(api.dismissAutomationMissed(item.id));
        return;
      case "pick":
        void api
          .pickDirectory({ title: t("auto.f.pick"), defaultPath: field("cwd").value || undefined })
          .then((dir) => {
            if (dir) field("cwd").value = dir;
          });
        return;
      case "save": {
        const wasNew = openId === "__new__";
        const input = readInput(wasNew ? undefined : (openId ?? undefined));
        if (!input.name || !input.action.prompt) {
          showToast(t("auto.err.no_prompt"), "error");
          return;
        }
        closeModal();
        void act(api.upsertAutomation({ ...input, ...(wasNew ? { enabled: true } : {}) }));
        return;
      }
      case "run":
        if (item) void runNow(item);
        return;
      case "delete":
        if (item) {
          if (!window.confirm(`${item.name}\n\n${t("auto.deleteConfirm")}`)) return;
          closeModal();
          void act(api.removeAutomation(item.id));
        }
        return;
    }
  }

  listEl.addEventListener("click", onClick);

  listEl.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    if (input.dataset.act !== "toggle") return;
    const id = input.closest<HTMLElement>(".au-item")?.dataset.id;
    if (id) void act(api.setAutomationEnabled(id, input.checked));
  });

  api.onAutomationsChanged(applyState);
  api.onAutomationFocus((id) => {
    deps.show();
    const item = state.items.find((i) => i.id === id);
    if (item) openModal(item);
  });

  void api.listAutomations().then(applyState).catch(() => undefined);

  // Repaint "next run" labels as time passes.
  setInterval(() => {
    if (!host.closest(".hidden")) renderRows();
  }, 60_000);

  return { missedCount };
}
