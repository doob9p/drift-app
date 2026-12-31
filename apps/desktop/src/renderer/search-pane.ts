/**
 * Files tab → "Search": type to find files by name or text in the folder the
 * Files tab shows. A result opens the file at that line.
 */
import type { DesktopApi } from "../../electron/preload";
import type { SearchHit } from "../../electron/file-search";
import { fileIconSvg } from "./file-icons.js";
import { escapeHtml } from "./html.js";
import { icons } from "./icons.js";
import { t } from "./i18n.js";

type Api = Pick<DesktopApi, "searchFiles">;

const DEBOUNCE_MS = 250;

function baseName(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}
function dirName(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function lineHtml(h: SearchHit): string {
  const text = h.text ?? "";
  const at = h.at ?? 0;
  const len = h.len ?? 0;
  const body =
    len > 0 && at < text.length
      ? `${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(text.slice(at, at + len))}</mark>${escapeHtml(text.slice(at + len))}`
      : escapeHtml(text);
  return `<div class="sr-line" data-path="${escapeHtml(h.path)}" data-line="${h.line ?? 1}" data-col="${h.column ?? 1}" data-len="${h.len ?? 0}" tabindex="-1"><span class="sr-ln">${h.line ?? ""}</span><span class="sr-tx">${body}</span><button type="button" class="sr-x" data-dismiss title="${escapeHtml(t("search.dismiss"))}" aria-label="${escapeHtml(t("search.dismiss"))}">${icons.close(12)}</button></div>`;
}

export function mountSearch(deps: {
  api: Api;
  host: HTMLElement;
  /** Local folder the Files tab shows, or "". */
  getRoot: () => string;
  onOpenFile: (absPath: string, loc?: { line?: number; column?: number; length?: number }) => void;
}) {
  const { api, host } = deps;
  host.innerHTML = `
    <div class="sr-bar">
      <label class="files-filter-wrap">
        <span class="files-filter-ico">${icons.search(12)}</span>
        <input class="files-filter sr-input" type="search" spellcheck="false" placeholder="${escapeHtml(t("search.placeholder"))}" />
      </label>
      <button type="button" class="sr-opt" data-opt="case" aria-pressed="false" title="${escapeHtml(t("search.case"))}" aria-label="${escapeHtml(t("search.case"))}">Aa</button>
      <button type="button" class="sr-opt" data-opt="word" aria-pressed="false" title="${escapeHtml(t("search.word"))}" aria-label="${escapeHtml(t("search.word"))}"><u>ab</u></button>
      <button type="button" class="sr-opt" data-opt="regex" aria-pressed="false" title="${escapeHtml(t("search.regex"))}" aria-label="${escapeHtml(t("search.regex"))}">.*</button>
      <button type="button" class="sr-opt" data-opt="name" aria-pressed="false" title="${escapeHtml(t("search.name"))}" aria-label="${escapeHtml(t("search.name"))}">${icons.file(12)}</button>
    </div>
    <div class="sr-status"></div>
    <div class="sr-list"></div>`;
  const input = host.querySelector<HTMLInputElement>(".sr-input")!;
  const statusEl = host.querySelector<HTMLElement>(".sr-status")!;
  const listEl = host.querySelector<HTMLElement>(".sr-list")!;
  const opts = { case: false, word: false, regex: false, name: false };
  const collapsed = new Set<string>();
  let hits: SearchHit[] = [];
  let truncated = false;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Folder the results belong to. */
  let rootOf = "";
  /** A folder picked in the tree; "" searches what the Files tab shows. */
  let scope = "";

  function renderList(): void {
    if (opts.name) {
      listEl.innerHTML = hits
        .map(
          (h) => `<div class="sr-file sr-name" tabindex="-1" data-path="${escapeHtml(h.path)}" title="${escapeHtml(h.path)}">
            <span class="sr-ico">${fileIconSvg(baseName(h.path), 14)}</span>
            <span class="sr-base">${escapeHtml(baseName(h.path))}</span><span class="sr-dir">${escapeHtml(dirName(h.path))}</span><button type="button" class="sr-x" data-dismiss title="${escapeHtml(t("search.dismiss"))}" aria-label="${escapeHtml(t("search.dismiss"))}">${icons.close(12)}</button></div>`
        )
        .join("");
      return;
    }
    const groups = new Map<string, SearchHit[]>();
    for (const h of hits) {
      const g = groups.get(h.path);
      if (g) g.push(h);
      else groups.set(h.path, [h]);
    }
    listEl.innerHTML = [...groups]
      .map(([p, list]) => {
        const off = collapsed.has(p);
        return `<div class="sr-file" tabindex="-1" data-group="${escapeHtml(p)}" title="${escapeHtml(p)}">
          <span class="sr-chev${off ? " is-off" : ""}">${icons.chevronDown(11)}</span>
          <span class="sr-ico">${fileIconSvg(baseName(p), 14)}</span>
          <span class="sr-base">${escapeHtml(baseName(p))}</span><span class="sr-dir">${escapeHtml(dirName(p))}</span>
          <span class="gc-badge">${list.length}</span><button type="button" class="sr-x" data-dismiss title="${escapeHtml(t("search.dismiss"))}" aria-label="${escapeHtml(t("search.dismiss"))}">${icons.close(12)}</button></div>${off ? "" : list.map(lineHtml).join("")}`;
      })
      .join("");
  }

  function paint(state: "idle" | "none" | "results" | { error: string }): void {
    statusEl.classList.toggle("is-error", typeof state === "object");
    if (typeof state === "object") statusEl.textContent = state.error;
    else if (state === "none") statusEl.textContent = t("search.none");
    else if (state === "results" && truncated) statusEl.textContent = t("search.more", { n: String(hits.length) });
    else statusEl.textContent = "";
    if (state === "results") renderList();
    else listEl.innerHTML = "";
  }

  async function run(): Promise<void> {
    const query = input.value.trim();
    const root = scope || deps.getRoot();
    if (!query || !root) {
      hits = [];
      paint("idle");
      return;
    }
    const id = ++seq;
    rootOf = root;
    statusEl.classList.remove("is-error");
    statusEl.textContent = t("search.running");
    const res = await api.searchFiles({
      id,
      root,
      query,
      mode: opts.name ? "name" : "content",
      caseSensitive: opts.case,
      wholeWord: opts.word,
      regex: opts.regex,
    });
    if (id !== seq) return;
    if ("error" in res) {
      hits = [];
      paint({ error: res.error });
      return;
    }
    hits = res.hits;
    truncated = res.truncated;
    paint(hits.length ? "results" : "none");
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), DEBOUNCE_MS);
  }

  input.addEventListener("input", schedule);
  const rows = (): HTMLElement[] => [...listEl.querySelectorAll<HTMLElement>(".sr-file, .sr-line")];
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      clearTimeout(timer);
      void run();
    } else if (e.key === "Escape") {
      clearTimeout(timer);
      seq++;
      input.value = "";
      hits = [];
      paint("idle");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      rows()[0]?.focus();
    }
  });
  listEl.addEventListener("keydown", (e) => {
    const list = rows();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      list[Math.min(i + 1, list.length - 1)].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i === 0) input.focus();
      else list[i - 1].focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      list[i].click();
    } else if (e.key === "Escape") {
      input.focus();
    }
  });
  host.querySelectorAll<HTMLElement>("[data-opt]").forEach((b) => {
    b.addEventListener("click", () => {
      const k = b.dataset.opt as keyof typeof opts;
      opts[k] = !opts[k];
      b.setAttribute("aria-pressed", String(opts[k]));
      b.classList.toggle("on", opts[k]);
      schedule();
    });
  });
  listEl.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const dismiss = el.closest<HTMLElement>("[data-dismiss]");
    if (dismiss) {
      e.stopPropagation();
      const row = dismiss.parentElement!;
      const path = row.dataset.group ?? row.dataset.path!;
      const isLine = row.classList.contains("sr-line");
      const ln = isLine ? Number(row.dataset.line) : 0;
      const col = isLine ? Number(row.dataset.col) : 0;
      hits = hits.filter((h) => !(h.path === path && (!isLine || (h.line === ln && h.column === col))));
      if (hits.length) renderList();
      else paint("idle");
      return;
    }
    const line = el.closest<HTMLElement>(".sr-line");
    const name = el.closest<HTMLElement>(".sr-name");
    const grp = el.closest<HTMLElement>("[data-group]");
    const open = (rel: string, loc?: { line?: number; column?: number; length?: number }): void =>
      deps.onOpenFile(`${rootOf.replace(/[\\/]+$/, "")}/${rel}`, loc);
    if (line) open(line.dataset.path!, {
        line: Number(line.dataset.line),
        column: Number(line.dataset.col),
        length: Number(line.dataset.len),
      });
    else if (name) open(name.dataset.path!);
    else if (grp) {
      const p = grp.dataset.group!;
      if (!collapsed.delete(p)) collapsed.add(p);
      renderList();
    }
  });

  function setScope(folder: string): void {
    if (folder === scope) return;
    scope = folder;
    input.placeholder = folder ? t("search.inFolder", { name: baseName(folder) }) : t("search.placeholder");
    seq++;
    hits = [];
    paint("idle");
    if (input.value.trim()) schedule();
  }

  return {
    setScope,
    focus: (): void => input.focus(),
    /** A different folder opened: drop the old results. */
    reset: (): void => {
      setScope("");
      seq++;
      hits = [];
      paint("idle");
      if (input.value.trim()) schedule();
    },
  };
}
