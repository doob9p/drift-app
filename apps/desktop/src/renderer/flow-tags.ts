/**
 * Flow tags: small colored labels the user makes once and puts on flows.
 * A picker popover (toggle tags on one flow, create a new one) and a manager
 * dialog (rename, recolor, delete).
 */
// core 루트는 Node 전용 모듈(ids·sessions)도 내보낸다. 렌더러는 Node-free 서브패스만 쓴다.
import { FLOW_TAG_COLORS, type FlowTag, type FlowTagColor } from "@drift/core/flows";
import { askFsConfirm } from "./files-tree.js";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";

export type FlowTagApi = {
  list: () => Promise<FlowTag[]>;
  save: (input: { id?: string; name: string; color?: string }) => Promise<
    FlowTag | { error: "name_required" | "name_taken" | "not_found" }
  >;
  remove: (id: string) => Promise<{ ok: boolean }>;
};

export function tagChip(tag: FlowTag): string {
  return `<span class="ftag" data-tag-color="${escapeHtml(tag.color)}" title="${escapeHtml(tag.name)}">${escapeHtml(tag.name)}</span>`;
}

/** Chips for a flow's tags, in the flow's order; ids with no saved tag are skipped. */
export function tagChipsHtml(ids: readonly string[] | undefined, byId: ReadonlyMap<string, FlowTag>): string {
  if (!ids?.length) return "";
  return ids
    .map((id) => byId.get(id))
    .filter((tag): tag is FlowTag => Boolean(tag))
    .map(tagChip)
    .join("");
}

function saveError(code: string): string {
  return t(code === "name_taken" ? "flowTag.nameTaken" : "flowTag.nameRequired");
}

/** The next color for a new tag, so a fresh list does not come out all one color. */
function nextColor(tags: FlowTag[]): FlowTagColor {
  const palette = FLOW_TAG_COLORS.filter((c) => c !== "gray");
  return palette[tags.length % palette.length]!;
}

let openPop: { el: HTMLElement; close: () => void } | null = null;

/**
 * Popover under `anchor` listing every tag with a check for the ones in
 * `selected`. Each toggle calls `onChange` right away with the new id list.
 */
export function openTagPicker(opts: {
  anchor: HTMLElement;
  api: FlowTagApi;
  selected: readonly string[];
  onChange: (ids: string[]) => void | Promise<void>;
  onManage?: () => void;
}): void {
  openPop?.close();
  let tags: FlowTag[] = [];
  let selected = [...opts.selected];
  let query = "";
  let busy = false;

  const pop = document.createElement("div");
  pop.className = "ftag-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", t("flowTag.pick"));
  pop.innerHTML = `
    <input type="text" class="ftag-pop-q" maxlength="32" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(t("flowTag.search"))}" aria-label="${escapeHtml(t("flowTag.search"))}" />
    <div class="ftag-pop-list" role="listbox" aria-multiselectable="true"></div>
    ${opts.onManage ? `<button type="button" class="ftag-pop-manage">${icons.settings(13)}<span>${escapeHtml(t("flowTag.manage"))}</span></button>` : ""}`;
  document.body.append(pop);
  const input = pop.querySelector(".ftag-pop-q") as HTMLInputElement;
  const listEl = pop.querySelector(".ftag-pop-list") as HTMLElement;

  // The sidebar redraws its rows after a toggle, which can detach the anchor:
  // keep placing against where it was when the popover opened.
  const openedAt = opts.anchor.getBoundingClientRect();
  function place(): void {
    const r = opts.anchor.isConnected ? opts.anchor.getBoundingClientRect() : openedAt;
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = r.bottom + 4;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : below;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function filtered(): FlowTag[] {
    const q = query.trim().toLocaleLowerCase();
    return q ? tags.filter((tag) => tag.name.toLocaleLowerCase().includes(q)) : tags;
  }

  function canCreate(): boolean {
    const q = query.trim().toLocaleLowerCase();
    return q.length > 0 && !tags.some((tag) => tag.name.toLocaleLowerCase() === q);
  }

  function render(): void {
    const rows = filtered().map((tag) => {
      const on = selected.includes(tag.id);
      return `<button type="button" class="ftag-pop-row${on ? " is-on" : ""}" role="option" aria-selected="${on}" data-tag="${escapeHtml(tag.id)}">
        <span class="ftag-pop-check" aria-hidden="true">${on ? icons.check(12) : ""}</span>${tagChip(tag)}</button>`;
    });
    if (canCreate()) {
      rows.push(`<button type="button" class="ftag-pop-row ftag-pop-create" data-create="1">
        <span class="ftag-pop-check" aria-hidden="true">${icons.plus(12)}</span><span>${escapeHtml(t("flowTag.create", { name: query.trim() }))}</span></button>`);
    }
    listEl.innerHTML = rows.length ? rows.join("") : `<p class="ftag-pop-empty">${escapeHtml(t("flowTag.none"))}</p>`;
  }

  async function toggle(id: string): Promise<void> {
    selected = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    render();
    await opts.onChange([...selected]);
  }

  async function create(): Promise<void> {
    if (busy) return;
    busy = true;
    const res = await opts.api.save({ name: query, color: nextColor(tags) });
    busy = false;
    if ("error" in res) {
      showToast(saveError(res.error), "error");
      return;
    }
    tags = [...tags, res];
    query = "";
    input.value = "";
    await toggle(res.id);
    input.focus();
  }

  function close(): void {
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", close);
    pop.remove();
    if (openPop?.el === pop) openPop = null;
  }
  function onDown(e: MouseEvent): void {
    const target = e.target as Node;
    if (!pop.contains(target) && !opts.anchor.contains(target)) close();
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      opts.anchor.focus();
    }
  }

  listEl.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".ftag-pop-row");
    if (!row) return;
    if (row.dataset.create) void create();
    else if (row.dataset.tag) void toggle(row.dataset.tag);
  });
  input.addEventListener("input", () => {
    query = input.value;
    render();
    place();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (canCreate()) void create();
    else {
      const first = filtered()[0];
      if (first) void toggle(first.id);
    }
  });
  pop.querySelector(".ftag-pop-manage")?.addEventListener("click", () => {
    close();
    opts.onManage?.();
  });

  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", close);
  openPop = { el: pop, close };

  render();
  place();
  input.focus();
  void opts.api.list().then((list) => {
    if (!pop.isConnected) return;
    tags = list;
    render();
    place();
  });
}

/**
 * Dialog to add, rename, recolor and delete tags. `usage(id)` is how many
 * flows carry the tag (shown when deleting). `onChanged` runs after every save.
 */
export function openTagManager(opts: {
  api: FlowTagApi;
  usage: (id: string) => number;
  onChanged: () => void;
}): void {
  openPop?.close();
  let tags: FlowTag[] = [];
  let paletteFor: string | null = null;

  const root = document.createElement("div");
  root.className = "fs-dialog-backdrop";
  root.innerHTML = `
    <div class="fs-dialog ftag-mgr" role="dialog" aria-modal="true" aria-labelledby="ftag-mgr-title">
      <div class="fs-dialog-title" id="ftag-mgr-title">${escapeHtml(t("flowTag.manage"))}</div>
      <div class="ftag-mgr-list"></div>
      <form class="ftag-mgr-add">
        <input type="text" class="fs-dialog-input" maxlength="32" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(t("flowTag.newPlaceholder"))}" aria-label="${escapeHtml(t("flowTag.newPlaceholder"))}" />
        <button type="submit" class="primary">${escapeHtml(t("flowTag.add"))}</button>
      </form>
      <div class="fs-dialog-actions">
        <button type="button" class="ftag-mgr-done">${escapeHtml(t("flowTag.done"))}</button>
      </div>
    </div>`;
  document.body.append(root);
  const listEl = root.querySelector(".ftag-mgr-list") as HTMLElement;
  const addForm = root.querySelector(".ftag-mgr-add") as HTMLFormElement;
  const addInput = addForm.querySelector("input") as HTMLInputElement;

  function render(): void {
    if (!tags.length) {
      listEl.innerHTML = `<p class="ftag-pop-empty">${escapeHtml(t("flowTag.none"))}</p>`;
      return;
    }
    listEl.innerHTML = tags
      .map((tag) => {
        const swatches =
          paletteFor === tag.id
            ? `<div class="ftag-mgr-palette" role="radiogroup" aria-label="${escapeHtml(t("flowTag.color"))}">${FLOW_TAG_COLORS.map(
                (c) =>
                  `<button type="button" class="ftag-swatch${c === tag.color ? " is-on" : ""}" data-tag-color="${c}" data-set-color="${c}" role="radio" aria-checked="${c === tag.color}" aria-label="${escapeHtml(t(`flowTag.c.${c}`))}"></button>`
              ).join("")}</div>`
            : "";
        return `<div class="ftag-mgr-row" data-tag="${escapeHtml(tag.id)}">
          <div class="ftag-mgr-line">
            <button type="button" class="ftag-swatch" data-tag-color="${escapeHtml(tag.color)}" data-color-toggle="1" aria-expanded="${paletteFor === tag.id}" title="${escapeHtml(t("flowTag.color"))}" aria-label="${escapeHtml(t("flowTag.color"))}: ${escapeHtml(t(`flowTag.c.${tag.color}`))}"></button>
            <input type="text" class="ftag-mgr-name" maxlength="32" spellcheck="false" autocomplete="off" value="${escapeHtml(tag.name)}" aria-label="${escapeHtml(t("flowTag.rename"))}" />
            <span class="ftag-mgr-uses">${opts.usage(tag.id) || ""}</span>
            <button type="button" class="icon ghost ftag-mgr-del" data-del="1" title="${escapeHtml(t("flowTag.delete"))}" aria-label="${escapeHtml(t("flowTag.delete"))} ${escapeHtml(tag.name)}">${icons.trash(13)}</button>
          </div>${swatches}
        </div>`;
      })
      .join("");
  }

  async function reload(): Promise<void> {
    tags = await opts.api.list();
    render();
  }

  async function save(input: { id?: string; name: string; color?: string }): Promise<boolean> {
    const res = await opts.api.save(input);
    if ("error" in res) {
      showToast(saveError(res.error), "error");
      render();
      return false;
    }
    await reload();
    opts.onChanged();
    return true;
  }

  function close(): void {
    document.removeEventListener("keydown", onKey, true);
    root.remove();
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key !== "Escape") return;
    // A focused name field gives up its edit first; the next Escape closes.
    const el = document.activeElement as HTMLInputElement | null;
    if (el?.classList.contains("ftag-mgr-name")) {
      const tag = tags.find((x) => x.id === el.closest<HTMLElement>(".ftag-mgr-row")?.dataset.tag);
      if (tag && el.value !== tag.name) {
        e.preventDefault();
        e.stopPropagation();
        el.value = tag.name;
        return;
      }
    }
    e.preventDefault();
    e.stopPropagation();
    close();
  }

  listEl.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>(".ftag-mgr-row");
    const tag = tags.find((x) => x.id === row?.dataset.tag);
    if (!tag) return;
    const btn = target.closest<HTMLElement>("button");
    if (!btn) return;
    if (btn.dataset.colorToggle) {
      paletteFor = paletteFor === tag.id ? null : tag.id;
      render();
    } else if (btn.dataset.setColor) {
      paletteFor = null;
      if (btn.dataset.setColor !== tag.color) void save({ id: tag.id, name: tag.name, color: btn.dataset.setColor });
      else render();
    } else if (btn.dataset.del) {
      void (async () => {
        const n = opts.usage(tag.id);
        const ok = await askFsConfirm({
          title: t("flowTag.delete"),
          body: n ? t("flowTag.deleteAsk", { name: tag.name, n: String(n) }) : t("flowTag.deleteAskUnused", { name: tag.name }),
          okLabel: t("flowTag.delete"),
          cancelLabel: t("files.dialogCancel"),
          danger: true,
        });
        if (!ok) return;
        await opts.api.remove(tag.id);
        await reload();
        opts.onChanged();
      })();
    }
  });
  // Rename on Enter or when the field loses focus.
  listEl.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    if (!input.classList.contains("ftag-mgr-name")) return;
    const tag = tags.find((x) => x.id === input.closest<HTMLElement>(".ftag-mgr-row")?.dataset.tag);
    if (!tag || input.value.trim() === tag.name) return;
    void save({ id: tag.id, name: input.value });
  });
  listEl.addEventListener("keydown", (e) => {
    const input = e.target as HTMLInputElement;
    if (e.key === "Enter" && input.classList.contains("ftag-mgr-name")) {
      e.preventDefault();
      input.blur();
    }
  });
  addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!addInput.value.trim()) return;
    void save({ name: addInput.value, color: nextColor(tags) }).then((ok) => {
      if (ok) addInput.value = "";
      addInput.focus();
    });
  });
  root.querySelector(".ftag-mgr-done")!.addEventListener("click", close);
  root.addEventListener("mousedown", (e) => {
    if (e.target === root) close();
  });
  document.addEventListener("keydown", onKey, true);

  void reload();
  requestAnimationFrame(() => addInput.focus());
}
