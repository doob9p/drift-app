import type { DesktopApi } from "../../electron/preload";
import type { BoardPane } from "./board-pane.js";
import { askFsConfirm, askFsText } from "./files-tree.js";
import { escapeHtml } from "./html.js";
import { t, type AppLocale } from "./i18n.js";
import { icons } from "./icons.js";
import { showToast } from "./toast.js";

export type JournalSidebarDeps = {
  api: DesktopApi;
  els: {
    journalList: HTMLElement;
    journalListEmpty: HTMLElement;
    journalSearch: HTMLInputElement;
  };
  getBoard: () => BoardPane;
  getLocale: () => AppLocale;
  getActiveNav: () => string;
  setNav: (id: "journal") => void;
};

/**
 * Memo (journal) sidebar: list, folders, search, selection, summaries, and
 * the board journal cards' load/save. `bindEvents` wires the DOM listeners.
 */
export function createJournalSidebar(deps: JournalSidebarDeps) {
  const { api, els, getBoard, getLocale, getActiveNav, setNav } = deps;
  type JournalMetaItem = {
    id: string;
    title: string;
    date: string;
    kind: "memo" | "summary";
    range?: "day" | "week" | "selected";
    folderId?: string | null;
    createdAt: string;
    updatedAt: string;
  };

  type JournalFolderItem = {
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
  };

  const journalState = {
    list: [] as JournalMetaItem[],
    folders: [] as JournalFolderItem[],
    activeId: null as string | null,
    activeFolderId: null as string | null,
    selectedIds: new Set<string>(),
    collapsedFolders: new Set<string>(),
    selectMode: false,
    summarizing: false,
    /** Non-empty → the list shows search hits instead of folders. */
    query: "",
    hits: [] as { id: string; snippet: string }[],
  };

  function clearJournalSelection(): void {
    journalState.selectedIds.clear();
    journalState.selectMode = false;
  }

  function enterJournalSelectMode(): void {
    journalState.selectMode = true;
  }

  function journalIsSelecting(): boolean {
    return journalState.selectMode || journalState.selectedIds.size > 0;
  }

  function pruneJournalSelection(): void {
    const valid = new Set(journalState.list.map((n) => n.id));
    for (const id of [...journalState.selectedIds]) {
      if (!valid.has(id)) journalState.selectedIds.delete(id);
    }
  }

  function selectedJournalIds(): string[] {
    pruneJournalSelection();
    return [...journalState.selectedIds];
  }

  function journalNoteIdsInFolder(folderId: string | null): string[] {
    return journalState.list
      .filter((n) => {
        if (folderId == null) {
          return (
            !n.folderId ||
            !journalState.folders.some((f) => f.id === n.folderId)
          );
        }
        return n.folderId === folderId;
      })
      .map((n) => n.id);
  }

  function toggleJournalFolderSelection(folderId: string | null): void {
    const ids = journalNoteIdsInFolder(folderId);
    if (!ids.length) return;
    const allSelected = ids.every((id) => journalState.selectedIds.has(id));
    if (allSelected) {
      for (const id of ids) journalState.selectedIds.delete(id);
      if (journalState.selectedIds.size === 0) journalState.selectMode = false;
    } else {
      for (const id of ids) journalState.selectedIds.add(id);
      enterJournalSelectMode();
    }
    renderJournalList();
  }

  function folderSelectState(ids: string[]): {
    checked: boolean;
    indeterminate: boolean;
  } {
    if (!ids.length) return { checked: false, indeterminate: false };
    const selected = ids.filter((id) => journalState.selectedIds.has(id)).length;
    return {
      checked: selected === ids.length,
      indeterminate: selected > 0 && selected < ids.length,
    };
  }

  function localJournalDateKey(d = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function formatJournalDateLabel(date: string): string {
    const parts = date.split("-").map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return date;
    const d = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
    try {
      return d.toLocaleDateString(getLocale() === "ko" ? "ko-KR" : "en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
    } catch {
      return date;
    }
  }

  async function hydrateJournalCard(cardId: string): Promise<void> {
    const card = getBoard().findCard(cardId);
    if (!card || card.kind !== "journal") return;
    const rev = getBoard().journalRevision(cardId);
    const note = await api.getJournalNote(card.noteId);
    // A missing note leaves the card as it is (read-only if it never loaded).
    if (!note) return;
    getBoard().setJournalContent(cardId, {
      rev,
      title: note.meta.title,
      date: note.meta.date,
      noteKind: note.meta.kind,
      body: note.body,
    });
  }

  async function persistJournalCard(
    cardId: string,
    patch: { title?: string; body?: string },
    noteIdHint?: string
  ): Promise<boolean> {
    // The card may already be gone (closed before the debounce fired) — still
    // save by noteId so the last edits aren't dropped.
    const found = getBoard().findCard(cardId);
    const card = found && found.kind === "journal" ? found : undefined;
    const noteId = card?.noteId ?? noteIdHint;
    if (!noteId) return false;
    if (card && patch.title != null) card.title = patch.title;
    let saved: Awaited<ReturnType<typeof api.saveJournalNote>>;
    try {
      saved = await api.saveJournalNote({
        id: noteId,
        title: patch.title,
        body: patch.body,
      });
    } catch (err) {
      console.warn("[journal] save failed:", err);
      return false;
    }
    if (saved) {
      const hit = journalState.list.find((n) => n.id === saved.meta.id);
      if (hit) {
        hit.title = saved.meta.title;
        hit.updatedAt = saved.meta.updatedAt;
        hit.date = saved.meta.date;
      }
      if (getActiveNav() === "journal") renderJournalList();
    }
    return Boolean(saved);
  }

  async function openJournalOnBoard(noteId: string): Promise<void> {
    const note = await api.getJournalNote(noteId);
    if (!note) {
      showToast(t("journal.notFound"), "error");
      await refreshJournalList();
      return;
    }
    journalState.activeId = note.meta.id;
    getBoard().addJournal({
      noteId: note.meta.id,
      title: note.meta.title,
      date: note.meta.date,
      noteKind: note.meta.kind,
      body: note.body,
    });
    renderJournalList();
  }

  async function createAndOpenJournalMemo(): Promise<void> {
    try {
      const note = await api.createJournalNote({
        date: localJournalDateKey(),
        title: t("journal.newTitle", { date: localJournalDateKey() }),
        folderId: journalState.activeFolderId,
      });
      await refreshJournalList();
      await openJournalOnBoard(note.meta.id);
    } catch (err) {
      showToast(t("journal.createFail"), "error", {
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function syncJournalSumSelectedBtn(): void {
    const selectIcon = document.getElementById(
      "btn-journal-select"
    ) as HTMLButtonElement | null;
    pruneJournalSelection();
    const n = journalState.selectedIds.size;
    const selecting = journalIsSelecting();
    // Accent only when there is something to summarize — empty pick mode stays calm.
    selectIcon?.classList.toggle("is-active", n > 0);
    selectIcon?.classList.toggle("is-picking", selecting && n === 0);
    selectIcon?.classList.toggle("is-busy", journalState.summarizing);
    if (selectIcon) {
      selectIcon.disabled = journalState.summarizing;
      const title =
        n > 0
          ? t("journal.summarizeSelectedCount", { n: String(n) })
          : selecting
            ? t("journal.selectCancel")
            : t("journal.selectMemos");
      selectIcon.title = title;
      selectIcon.setAttribute("aria-label", title);
      selectIcon.setAttribute("aria-pressed", selecting ? "true" : "false");
    }
    els.journalList.classList.toggle("is-selecting", selecting);
  }

  function appendJournalNoteRow(
    ul: HTMLElement,
    item: JournalMetaItem
  ): void {
    const li = document.createElement("li");
    const selected = journalState.selectedIds.has(item.id);
    li.className = `journal-list-item${item.id === journalState.activeId ? " active" : ""}${selected ? " is-selected" : ""}`;
    li.dataset.noteId = item.id;
    li.draggable = true;
    const kind =
      item.kind === "summary"
        ? `<span class="journal-list-badge">${escapeHtml(t("journal.kindSummary"))}</span>`
        : "";
    li.innerHTML = `
      <label class="journal-list-check">
        <input type="checkbox" data-select="${escapeHtml(item.id)}"${selected ? " checked" : ""} />
      </label>
      <button type="button" class="journal-list-main" data-id="${escapeHtml(item.id)}">
        <span class="journal-list-title">${escapeHtml(item.title)}</span>
        ${kind}
      </button>
      <button type="button" class="journal-list-sum icon"${journalState.summarizing ? " disabled" : ""} data-sum="${escapeHtml(item.id)}" title="${escapeHtml(t("journal.summarizeNote"))}" aria-label="${escapeHtml(t("journal.summarizeNote"))}">${icons.sparkles(13)}</button>
      <button type="button" class="journal-list-move icon" data-move="${escapeHtml(item.id)}" title="${escapeHtml(t("journal.moveToFolder"))}" aria-label="${escapeHtml(t("journal.moveToFolder"))}">${icons.folder(13)}</button>
      <button type="button" class="journal-list-del icon" data-del="${escapeHtml(item.id)}" title="${escapeHtml(t("journal.delete"))}" aria-label="${escapeHtml(t("journal.delete"))}">${icons.trash(13)}</button>
    `;
    ul.append(li);
  }

  function appendJournalDateGroups(
    parent: HTMLElement,
    items: JournalMetaItem[]
  ): void {
    const groups = new Map<string, JournalMetaItem[]>();
    for (const item of items) {
      const list = groups.get(item.date) || [];
      list.push(item);
      groups.set(item.date, list);
    }
    const dates = [...groups.keys()].sort((a, b) => b.localeCompare(a));
    for (const date of dates) {
      const section = document.createElement("section");
      section.className = "journal-day";
      section.innerHTML = `
        <header class="journal-day-head">
          <span class="journal-day-label">${escapeHtml(formatJournalDateLabel(date))}</span>
          <span class="journal-day-key">${escapeHtml(date)}</span>
        </header>
        <ul class="journal-day-list"></ul>
      `;
      const ul = section.querySelector(".journal-day-list") as HTMLElement;
      for (const item of groups.get(date) || []) appendJournalNoteRow(ul, item);
      parent.append(section);
    }
  }

  /** Escaped text with every search term wrapped in <mark>. */
  function highlightTerms(text: string, query: string): string {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return escapeHtml(text);
    const re = new RegExp(
      terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
      "gi"
    );
    let out = "";
    let last = 0;
    for (const m of text.matchAll(re)) {
      const i = m.index ?? 0;
      out += escapeHtml(text.slice(last, i)) + `<mark>${escapeHtml(m[0])}</mark>`;
      last = i + m[0].length;
    }
    return out + escapeHtml(text.slice(last));
  }

  function renderJournalSearchResults(): void {
    els.journalListEmpty.classList.add("hidden");
    const byId = new Map(journalState.list.map((n) => [n.id, n]));
    const hits = journalState.hits.filter((h) => byId.has(h.id));
    if (!hits.length) {
      const empty = document.createElement("div");
      empty.className = "journal-folder-empty";
      empty.textContent = t("journal.searchEmpty");
      els.journalList.append(empty);
      return;
    }
    const ul = document.createElement("ul");
    ul.className = "journal-day-list journal-search-results";
    for (const hit of hits) {
      const item = byId.get(hit.id)!;
      const li = document.createElement("li");
      li.className = `journal-list-item${item.id === journalState.activeId ? " active" : ""}`;
      li.dataset.noteId = item.id;
      li.innerHTML = `
        <button type="button" class="journal-list-main" data-id="${escapeHtml(item.id)}">
          <span class="journal-list-title">${highlightTerms(item.title, journalState.query)}</span>
          <span class="journal-search-meta">${escapeHtml(item.date)}${hit.snippet ? ` · ${highlightTerms(hit.snippet, journalState.query)}` : ""}</span>
        </button>
      `;
      ul.append(li);
    }
    els.journalList.append(ul);
  }

  let journalSearchSeq = 0;
  async function runJournalSearch(): Promise<void> {
    const seq = ++journalSearchSeq;
    const query = journalState.query;
    const hits = query ? await api.searchJournalNotes(query).catch(() => []) : [];
    if (seq !== journalSearchSeq) return;
    journalState.hits = hits;
    renderJournalList();
  }

  function renderJournalList(): void {
    els.journalList.innerHTML = "";
    if (journalState.query) {
      renderJournalSearchResults();
      syncJournalSumSelectedBtn();
      return;
    }
    const empty =
      journalState.list.length === 0 && journalState.folders.length === 0;
    els.journalListEmpty.classList.toggle("hidden", !empty);
    if (empty) {
      syncJournalSumSelectedBtn();
      return;
    }

    const byFolder = new Map<string | null, JournalMetaItem[]>();
    byFolder.set(null, []);
    for (const folder of journalState.folders) byFolder.set(folder.id, []);
    for (const item of journalState.list) {
      const key =
        item.folderId && byFolder.has(item.folderId) ? item.folderId : null;
      const list = byFolder.get(key) || [];
      list.push(item);
      byFolder.set(key, list);
    }

    for (const folder of journalState.folders) {
      const collapsed = journalState.collapsedFolders.has(folder.id);
      const active = journalState.activeFolderId === folder.id;
      const section = document.createElement("section");
      section.className = `journal-folder${collapsed ? " is-collapsed" : ""}${active ? " is-active-folder" : ""}`;
      section.dataset.folderId = folder.id;
      const notes = byFolder.get(folder.id) || [];
      const noteIds = notes.map((n) => n.id);
      const selectState = folderSelectState(noteIds);
      section.innerHTML = `
        <header class="journal-folder-head" data-drop-folder="${escapeHtml(folder.id)}">
          <label class="journal-folder-check"${notes.length ? "" : " hidden"}>
            <input type="checkbox" data-folder-select-all="${escapeHtml(folder.id)}"${selectState.checked ? " checked" : ""}${notes.length ? "" : " disabled"} title="${escapeHtml(t("journal.selectFolder"))}" aria-label="${escapeHtml(t("journal.selectFolder"))}" />
          </label>
          <button type="button" class="journal-folder-toggle" data-folder-toggle="${escapeHtml(folder.id)}" aria-expanded="${collapsed ? "false" : "true"}">${icons.chevronDown(12)}</button>
          <button type="button" class="journal-folder-name" data-folder-select="${escapeHtml(folder.id)}">${escapeHtml(folder.name)}</button>
          <span class="journal-folder-count">${notes.length}</span>
          <div class="journal-folder-actions">
            <button type="button" class="icon ghost" data-folder-rename="${escapeHtml(folder.id)}" title="${escapeHtml(t("journal.folderRename"))}">${icons.pencil(12)}</button>
            <button type="button" class="icon ghost" data-folder-del="${escapeHtml(folder.id)}" title="${escapeHtml(t("journal.folderDelete"))}">${icons.trash(12)}</button>
          </div>
        </header>
        <div class="journal-folder-body"></div>
      `;
      const folderCheck = section.querySelector(
        "[data-folder-select-all]"
      ) as HTMLInputElement | null;
      if (folderCheck) folderCheck.indeterminate = selectState.indeterminate;
      const body = section.querySelector(".journal-folder-body") as HTMLElement;
      if (!collapsed) {
        if (!notes.length) {
          const emptyEl = document.createElement("div");
          emptyEl.className = "journal-folder-empty";
          emptyEl.textContent = t("journal.listEmpty");
          body.append(emptyEl);
        } else {
          const sorted = [...notes].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          );
          const ul = document.createElement("ul");
          ul.className = "journal-day-list";
          for (const item of sorted) appendJournalNoteRow(ul, item);
          body.append(ul);
        }
      }
      els.journalList.append(section);
    }

    const unfiled = byFolder.get(null) || [];
    if (unfiled.length || journalState.folders.length) {
      const section = document.createElement("section");
      section.className = "journal-unfiled";
      const unfiledIds = unfiled.map((n) => n.id);
      const selectState = folderSelectState(unfiledIds);
      section.innerHTML = `
        <header class="journal-unfiled-head" data-drop-folder="__unfiled__">
          <label class="journal-folder-check"${unfiled.length ? "" : " hidden"}>
            <input type="checkbox" data-folder-select-all="__unfiled__"${selectState.checked ? " checked" : ""}${unfiled.length ? "" : " disabled"} title="${escapeHtml(t("journal.selectUnfiled"))}" aria-label="${escapeHtml(t("journal.selectUnfiled"))}" />
          </label>
          <span class="journal-day-label">${escapeHtml(t("journal.folderUnfiled"))}</span>
        </header>
      `;
      const unfiledCheck = section.querySelector(
        "[data-folder-select-all]"
      ) as HTMLInputElement | null;
      if (unfiledCheck) unfiledCheck.indeterminate = selectState.indeterminate;
      if (unfiled.length) appendJournalDateGroups(section, unfiled);
      els.journalList.append(section);
    }

    syncJournalSumSelectedBtn();
  }

  async function refreshJournalList(): Promise<void> {
    try {
      const [list, folders] = await Promise.all([
        api.listJournalNotes(),
        api.listJournalFolders(),
      ]);
      journalState.list = list;
      journalState.folders = folders;
      const valid = new Set(list.map((n) => n.id));
      for (const id of [...journalState.selectedIds]) {
        if (!valid.has(id)) journalState.selectedIds.delete(id);
      }
    } catch {
      journalState.list = [];
      journalState.folders = [];
    }
    if (journalState.query) await runJournalSearch();
    else renderJournalList();
  }

  async function deleteJournalNoteById(id: string): Promise<void> {
    const item = journalState.list.find((n) => n.id === id);
    const ok = await askFsConfirm({
      title: t("journal.delete"),
      body: t("journal.deleteConfirm", { title: item?.title || id }),
      okLabel: t("journal.delete"),
      cancelLabel: t("files.dialogCancel"),
      danger: true,
    });
    if (!ok) return;
    await api.deleteJournalNote(id);
    journalState.selectedIds.delete(id);
    const open = getBoard().findJournalByNoteId(id);
    if (open) getBoard().removeCard(open.id);
    if (journalState.activeId === id) journalState.activeId = null;
    await refreshJournalList();
  }

  function setJournalSummarizeBusy(busy: boolean): void {
    journalState.summarizing = busy;
    els.journalList
      .querySelectorAll<HTMLButtonElement>(".journal-list-sum")
      .forEach((btn) => {
        btn.disabled = busy;
        btn.classList.toggle("is-busy", busy);
      });
    syncJournalSumSelectedBtn();
  }

  async function runJournalSummarize(
    input:
      | { mode: "note"; id: string }
      | { mode: "selected"; ids: string[] }
  ): Promise<void> {
    if (journalState.summarizing) {
      showToast(t("journal.summarizeBusy"), "info");
      return;
    }
    if (input.mode === "selected" && input.ids.length < 1) {
      showToast(t("journal.selectMemos"), "info");
      return;
    }
    setJournalSummarizeBusy(true);
    showToast(t("journal.summarizing"), "info", { ms: 90_000 });
    try {
      const res = await api.summarizeJournal(input);
      if ("error" in res) {
        if (res.error === "claude_not_found") {
          showToast(t("journal.err.claudeMissing"), "error");
          return;
        }
        if (res.error === "no_content") {
          showToast(t("journal.err.noContent"), "error");
          return;
        }
        showToast(t("journal.summarizeFail"), "error", { detail: res.error });
        return;
      }
      if (input.mode === "selected") clearJournalSelection();
      await refreshJournalList();
      await openJournalOnBoard(res.note.meta.id);
      showToast(t("journal.summaryReady"), "ok");
    } catch (err) {
      showToast(t("journal.summarizeFail"), "error", {
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setJournalSummarizeBusy(false);
    }
  }

  async function createJournalFolderFromUi(): Promise<void> {
    const name = await askFsText({
      title: t("journal.folderNew"),
      initial: "",
      okLabel: t("sidebar.folderCreate"),
      cancelLabel: t("files.dialogCancel"),
    });
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed) {
      showToast(t("journal.folderName"), "info");
      return;
    }
    const folder = await api.createJournalFolder(trimmed);
    journalState.activeFolderId = folder.id;
    await refreshJournalList();
  }

  async function renameJournalFolderFromUi(id: string): Promise<void> {
    const folder = journalState.folders.find((f) => f.id === id);
    const name = await askFsText({
      title: t("journal.folderRename"),
      initial: folder?.name || "",
      okLabel: t("sidebar.folderRename"),
      cancelLabel: t("files.dialogCancel"),
    });
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    await api.renameJournalFolder({ id, name: trimmed });
    await refreshJournalList();
  }

  async function deleteJournalFolderFromUi(id: string): Promise<void> {
    const folder = journalState.folders.find((f) => f.id === id);
    const ok = await askFsConfirm({
      title: t("journal.folderDelete"),
      body: t("journal.folderDeleteConfirm", { name: folder?.name || id }),
      okLabel: t("journal.folderDelete"),
      cancelLabel: t("files.dialogCancel"),
      danger: true,
    });
    if (!ok) return;
    await api.deleteJournalFolder(id);
    if (journalState.activeFolderId === id) journalState.activeFolderId = null;
    await refreshJournalList();
  }

  const JOURNAL_NOTE_DND = "application/x-drift-journal-note";
  let journalMoveMenuEl: HTMLDivElement | null = null;

  function closeJournalMoveMenu(): void {
    journalMoveMenuEl?.remove();
    journalMoveMenuEl = null;
    document.removeEventListener("pointerdown", onJournalMoveMenuOutside, true);
    document.removeEventListener("keydown", onJournalMoveMenuKeydown, true);
  }

  function onJournalMoveMenuOutside(e: PointerEvent): void {
    const node = e.target as Node | null;
    if (!node) return;
    if (journalMoveMenuEl?.contains(node)) return;
    if (node instanceof Element && node.closest("[data-move]")) return;
    closeJournalMoveMenu();
  }

  function onJournalMoveMenuKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      closeJournalMoveMenu();
    }
  }

  async function assignJournalNoteFolder(
    noteId: string,
    folderId: string | null
  ): Promise<void> {
    const note = journalState.list.find((n) => n.id === noteId);
    const current =
      note?.folderId && journalState.folders.some((f) => f.id === note.folderId)
        ? note.folderId
        : null;
    if (current === folderId) return;
    await api.saveJournalNote({ id: noteId, folderId });
    await refreshJournalList();
  }

  function openJournalMoveMenu(noteId: string, anchor: HTMLElement): void {
    closeJournalMoveMenu();
    const note = journalState.list.find((n) => n.id === noteId);
    const current =
      note?.folderId && journalState.folders.some((f) => f.id === note.folderId)
        ? note.folderId
        : null;
    const menu = document.createElement("div");
    menu.className = "journal-move-menu";
    menu.setAttribute("role", "menu");
    const items: { id: string | null; label: string }[] = [
      { id: null, label: t("journal.folderUnfiled") },
      ...journalState.folders.map((f) => ({ id: f.id, label: f.name })),
    ];
    menu.innerHTML = items
      .map((item) => {
        const key = item.id ?? "__unfiled__";
        const active =
          (item.id == null && current == null) || item.id === current;
        return `<button type="button" class="journal-move-item${active ? " is-current" : ""}" role="menuitem" data-folder-pick="${escapeHtml(key)}">${escapeHtml(item.label)}</button>`;
      })
      .join("");
    document.body.append(menu);
    journalMoveMenuEl = menu;
    const rect = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    let left = rect.right - mw;
    let top = rect.bottom + 4;
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
    if (top + menu.offsetHeight > window.innerHeight - 8) {
      top = Math.max(8, rect.top - menu.offsetHeight - 4);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest(
        "[data-folder-pick]"
      ) as HTMLButtonElement | null;
      if (!btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      const key = btn.dataset.folderPick || "__unfiled__";
      closeJournalMoveMenu();
      void assignJournalNoteFolder(
        noteId,
        key === "__unfiled__" ? null : key
      );
    });
    document.addEventListener("pointerdown", onJournalMoveMenuOutside, true);
    document.addEventListener("keydown", onJournalMoveMenuKeydown, true);
  }

  function bindEvents(): void {
    document.getElementById("btn-new-journal")!.onclick = () => {
      setNav("journal");
      void createAndOpenJournalMemo();
    };
    document.getElementById("btn-journal-folder")!.onclick = () => {
      void createJournalFolderFromUi();
    };
    document.getElementById("btn-journal-select")!.onclick = () => {
      if (journalState.summarizing) return;
      const ids = selectedJournalIds();
      // Empty pick mode: toggle select UI only — never start Claude.
      if (ids.length < 1) {
        if (journalState.selectMode) {
          clearJournalSelection();
          renderJournalList();
          return;
        }
        enterJournalSelectMode();
        renderJournalList();
        showToast(t("journal.selectMemos"), "info");
        return;
      }
      void runJournalSummarize({ mode: "selected", ids });
    };
    els.journalList.addEventListener("change", (e) => {
      const input = e.target as HTMLInputElement;
      if (input?.dataset?.folderSelectAll != null) {
        const key = input.dataset.folderSelectAll;
        toggleJournalFolderSelection(key === "__unfiled__" ? null : key);
        return;
      }
      if (input?.dataset?.select == null) return;
      const id = input.dataset.select;
      if (input.checked) {
        journalState.selectedIds.add(id);
        enterJournalSelectMode();
      } else {
        journalState.selectedIds.delete(id);
        if (journalState.selectedIds.size === 0) journalState.selectMode = false;
      }
      renderJournalList();
    });
    let journalSearchTimer: ReturnType<typeof setTimeout> | undefined;
    els.journalSearch.addEventListener("input", () => {
      clearTimeout(journalSearchTimer);
      journalSearchTimer = setTimeout(() => {
        journalState.query = els.journalSearch.value.trim();
        void runJournalSearch();
      }, 150);
    });
    els.journalSearch.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && els.journalSearch.value) {
        e.preventDefault();
        els.journalSearch.value = "";
        journalState.query = "";
        void runJournalSearch();
      } else if (e.key === "Enter") {
        const first = journalState.hits[0];
        if (journalState.query && first) void openJournalOnBoard(first.id);
      }
    });
    els.journalList.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      if (
        target.closest(".journal-list-check") ||
        target.closest(".journal-folder-check")
      ) {
        return;
      }
      const folderToggle = target.closest(
        "[data-folder-toggle]"
      ) as HTMLElement | null;
      if (folderToggle?.dataset.folderToggle) {
        e.preventDefault();
        const id = folderToggle.dataset.folderToggle;
        if (journalState.collapsedFolders.has(id)) {
          journalState.collapsedFolders.delete(id);
        } else {
          journalState.collapsedFolders.add(id);
        }
        renderJournalList();
        return;
      }
      const folderSelect = target.closest(
        "[data-folder-select]"
      ) as HTMLElement | null;
      if (folderSelect?.dataset.folderSelect) {
        e.preventDefault();
        journalState.activeFolderId = folderSelect.dataset.folderSelect;
        renderJournalList();
        return;
      }
      const folderRename = target.closest(
        "[data-folder-rename]"
      ) as HTMLElement | null;
      if (folderRename?.dataset.folderRename) {
        e.preventDefault();
        void renameJournalFolderFromUi(folderRename.dataset.folderRename);
        return;
      }
      const folderDel = target.closest("[data-folder-del]") as HTMLElement | null;
      if (folderDel?.dataset.folderDel) {
        e.preventDefault();
        void deleteJournalFolderFromUi(folderDel.dataset.folderDel);
        return;
      }
      const del = target.closest("[data-del]") as HTMLElement | null;
      if (del?.dataset.del) {
        e.preventDefault();
        void deleteJournalNoteById(del.dataset.del);
        return;
      }
      const move = target.closest("[data-move]") as HTMLElement | null;
      if (move?.dataset.move) {
        e.preventDefault();
        e.stopPropagation();
        openJournalMoveMenu(move.dataset.move, move);
        return;
      }
      const sum = target.closest("[data-sum]") as HTMLElement | null;
      if (sum?.dataset.sum) {
        e.preventDefault();
        void runJournalSummarize({ mode: "note", id: sum.dataset.sum });
        return;
      }
      const open = target.closest("[data-id]") as HTMLElement | null;
      if (open?.dataset.id) {
        void openJournalOnBoard(open.dataset.id);
      }
    });
    els.journalList.addEventListener("dragstart", (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          "input, label, .journal-list-check, .journal-folder-check, .journal-list-sum, .journal-list-move, .journal-list-del"
        )
      ) {
        e.preventDefault();
        return;
      }
      const row = target.closest(".journal-list-item") as HTMLElement | null;
      const noteId = row?.dataset.noteId;
      if (!noteId || !e.dataTransfer) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData(JOURNAL_NOTE_DND, noteId);
      e.dataTransfer.setData("text/plain", noteId);
      e.dataTransfer.effectAllowed = "move";
      row.classList.add("is-dragging");
    });
    els.journalList.addEventListener("dragend", (e) => {
      const row = (e.target as HTMLElement | null)?.closest(
        ".journal-list-item"
      );
      row?.classList.remove("is-dragging");
      els.journalList
        .querySelectorAll(".is-drop-target")
        .forEach((el) => el.classList.remove("is-drop-target"));
    });
    els.journalList.addEventListener("dragover", (e) => {
      const drop = (e.target as HTMLElement | null)?.closest(
        "[data-drop-folder]"
      ) as HTMLElement | null;
      if (!drop) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      els.journalList
        .querySelectorAll(".is-drop-target")
        .forEach((el) => {
          if (el !== drop) el.classList.remove("is-drop-target");
        });
      drop.classList.add("is-drop-target");
    });
    els.journalList.addEventListener("dragleave", (e) => {
      const drop = (e.target as HTMLElement | null)?.closest(
        "[data-drop-folder]"
      ) as HTMLElement | null;
      if (!drop) return;
      const related = e.relatedTarget as Node | null;
      if (related && drop.contains(related)) return;
      drop.classList.remove("is-drop-target");
    });
    els.journalList.addEventListener("drop", (e) => {
      const drop = (e.target as HTMLElement | null)?.closest(
        "[data-drop-folder]"
      ) as HTMLElement | null;
      if (!drop) return;
      e.preventDefault();
      drop.classList.remove("is-drop-target");
      const noteId =
        e.dataTransfer?.getData(JOURNAL_NOTE_DND) ||
        e.dataTransfer?.getData("text/plain") ||
        "";
      if (!noteId) return;
      const key = drop.dataset.dropFolder || "__unfiled__";
      void assignJournalNoteFolder(
        noteId,
        key === "__unfiled__" ? null : key
      );
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (journalMoveMenuEl) {
        closeJournalMoveMenu();
        return;
      }
      if (!journalIsSelecting()) return;
      if (getActiveNav() !== "journal") return;
      clearJournalSelection();
      renderJournalList();
    });
  }

  return {
    state: journalState,
    bindEvents,
    refreshJournalList,
    hydrateJournalCard,
    persistJournalCard,
  };
}
