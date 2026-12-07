import { ipcMain } from "electron";
import type { AppSettings } from "@drift/core";
import { runClaudePrint } from "./claude-print";
import {
  createJournalFolder,
  createJournalNote,
  deleteJournalFolder,
  deleteJournalNote,
  getJournalNote,
  listJournalFolders,
  listJournalMemosInRange,
  listJournalNotes,
  listJournalNotesByIds,
  localDateKey,
  localWeekRange,
  renameJournalFolder,
  saveJournalAsset,
  saveJournalNote,
  searchJournalNotes,
  upsertJournalSummary,
} from "./journal";
import {
  deleteJournalBackup,
  detectJournalBackupCandidates,
  listJournalBackups,
  restoreJournalBackup,
} from "./journal-backup";

export type JournalIpcDeps = {
  getSettings: () => AppSettings;
  saveSettings: (next: AppSettings) => Promise<void>;
  runJournalBackupNow: (opts?: { force?: boolean }) => Promise<
    { ok: true; path: string; exportedAt: string } | { error: string }
  >;
};

/** Memo (journal) and memo-backup IPC handlers. */
export function registerJournalIpc(deps: JournalIpcDeps): void {
  const { getSettings, saveSettings, runJournalBackupNow } = deps;
  ipcMain.handle("journal:backup-candidates", async () =>
    detectJournalBackupCandidates()
  );

  ipcMain.handle("journal:backup-list", async () => {
    const root = getSettings().journalBackupPath?.trim();
    if (!root) return [] as Awaited<ReturnType<typeof listJournalBackups>>;
    return listJournalBackups(root);
  });

  ipcMain.handle(
    "journal:backup-set",
    async (
      _e,
      input?: {
        enabled?: boolean;
        path?: string | null;
      }
    ) => {
      let enabled =
        typeof input?.enabled === "boolean"
          ? input.enabled
          : getSettings().journalBackupEnabled;
      let nextPath =
        input && "path" in input
          ? typeof input.path === "string" && input.path.trim()
            ? input.path.trim()
            : null
          : getSettings().journalBackupPath;

      if (enabled && !nextPath) {
        const first = detectJournalBackupCandidates()[0];
        nextPath = first?.path ?? null;
      }
      if (enabled && !nextPath) {
        enabled = false;
      }

      await saveSettings({
        ...getSettings(),
        journalBackupEnabled: enabled,
        journalBackupPath: nextPath,
      });
      return getSettings();
    }
  );

  ipcMain.handle("journal:backup-now", async () => {
    if (!getSettings().journalBackupPath?.trim()) {
      return { error: "no_path" as const };
    }
    // Manual backup should work even if auto toggle is off, once a path is set.
    return runJournalBackupNow({ force: true });
  });

  ipcMain.handle(
    "journal:backup-restore",
    async (_e, input?: { path?: string }) => {
      const snap =
        typeof input?.path === "string" ? input.path.trim() : "";
      if (!snap) return { error: "not_found" as const };
      return restoreJournalBackup({
        snapshotPath: snap,
        backupRoot: getSettings().journalBackupPath,
      });
    }
  );

  ipcMain.handle(
    "journal:backup-delete",
    async (_e, input?: { path?: string }) =>
      deleteJournalBackup({
        snapshotPath: typeof input?.path === "string" ? input.path : "",
        backupRoot: getSettings().journalBackupPath,
      })
  );

  ipcMain.handle("journal:list", async () => listJournalNotes());
  ipcMain.handle("journal:search", async (_e, query: string) =>
    searchJournalNotes(String(query ?? ""))
  );
  ipcMain.handle("journal:folders-list", async () => listJournalFolders());
  ipcMain.handle("journal:folder-create", async (_e, name: string) =>
    createJournalFolder(name)
  );
  ipcMain.handle(
    "journal:folder-rename",
    async (_e, input: { id: string; name: string }) =>
      renameJournalFolder(input.id, input.name)
  );
  ipcMain.handle("journal:folder-delete", async (_e, id: string) =>
    deleteJournalFolder(id)
  );

  ipcMain.handle(
    "journal:create",
    async (
      _e,
      input?: {
        title?: string;
        date?: string;
        kind?: "memo" | "summary";
        range?: "day" | "week" | "selected";
        folderId?: string | null;
        body?: string;
      }
    ) => createJournalNote(input)
  );

  ipcMain.handle("journal:get", async (_e, id: string) => getJournalNote(id));

  ipcMain.handle(
    "journal:save",
    async (
      _e,
      input: {
        id: string;
        title?: string;
        date?: string;
        body?: string;
        folderId?: string | null;
      }
    ) => {
      const { id, ...patch } = input;
      return saveJournalNote(id, patch);
    }
  );

  ipcMain.handle("journal:delete", async (_e, id: string) =>
    deleteJournalNote(id)
  );

  ipcMain.handle(
    "journal:save-asset",
    async (
      _e,
      input: {
        noteId: string;
        mime: string;
        dataBase64: string;
        name?: string;
      }
    ) =>
      saveJournalAsset(input.noteId, {
        mime: input.mime,
        dataBase64: input.dataBase64,
        name: input.name,
      })
  );

  ipcMain.handle(
    "journal:summarize",
    async (
      _e,
      input:
        | { mode: "note"; id: string }
        | { mode: "selected"; ids: string[] }
        | { mode: "day"; date?: string }
        | { mode: "week"; date?: string }
    ) => {
      const locale = getSettings().locale;
      let prompt = "";
      let summaryDate = localDateKey();
      let summaryRange: "day" | "week" | "selected" = "day";
      let summaryTitle = "";
      let summaryFolderId: string | null | undefined;

      if (input.mode === "note") {
        const note = await getJournalNote(input.id);
        if (!note) return { error: "not_found" };
        const body = note.body.trim();
        if (!body) return { error: "no_content" };
        summaryDate = note.meta.date;
        summaryRange = "day";
        summaryFolderId = note.meta.folderId ?? null;
        summaryTitle =
          locale === "ko"
            ? `요약 · ${note.meta.title}`
            : `Summary · ${note.meta.title}`;
        prompt =
          locale === "ko"
            ? [
                "아래 업무 메모(마크다운)를 한국어로 요약하세요.",
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                `# ${note.meta.title}`,
                `날짜: ${note.meta.date}`,
                "",
                body,
                "",
                "포함할 내용:",
                "- 한 줄 개요",
                "- 핵심 포인트",
                "- 할 일 / 후속",
                "- 미결 사항",
              ].join("\n")
            : [
                "Summarize the work memo (markdown) below.",
                "Reply with markdown only. Do not use tools.",
                "",
                `# ${note.meta.title}`,
                `Date: ${note.meta.date}`,
                "",
                body,
                "",
                "Include:",
                "- One-line overview",
                "- Key points",
                "- Follow-ups / todos",
                "- Open questions",
              ].join("\n");
      } else if (input.mode === "selected") {
        const ids = Array.isArray(input.ids) ? input.ids : [];
        const notes = await listJournalNotesByIds(ids);
        const withBody = notes.filter((n) => n.body.trim());
        if (!withBody.length) return { error: "no_content" };
        summaryDate = localDateKey();
        summaryRange = "selected";
        const folderIds = new Set(
          withBody.map((n) => n.meta.folderId || "").filter(Boolean)
        );
        summaryFolderId =
          folderIds.size === 1 ? [...folderIds][0] || null : null;
        const n = withBody.length;
        summaryTitle =
          locale === "ko"
            ? `선택 요약 · ${n}개`
            : `Selection summary · ${n}`;
        const bundle = withBody
          .map(
            (note) =>
              `## ${note.meta.date} · ${note.meta.title}\n\n${note.body.trim()}`
          )
          .join("\n\n---\n\n");
        prompt =
          locale === "ko"
            ? [
                "선택한 업무 메모들을 한국어로 요약하세요.",
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                bundle,
                "",
                "포함할 내용:",
                "- 한 줄 개요",
                "- 메모별/테마별 핵심",
                "- 할 일 / 후속",
                "- 미결 사항",
              ].join("\n")
            : [
                "Summarize the selected work memos.",
                "Reply with markdown only. Do not use tools.",
                "",
                bundle,
                "",
                "Include:",
                "- One-line overview",
                "- Key points by memo/theme",
                "- Follow-ups / todos",
                "- Open questions",
              ].join("\n");
      } else if (input.mode === "day") {
        summaryDate = (input.date || localDateKey()).trim() || localDateKey();
        summaryRange = "day";
        const memos = await listJournalMemosInRange(summaryDate, summaryDate);
        const withBody = memos.filter((n) => n.body.trim());
        if (!withBody.length) return { error: "no_content" };
        summaryTitle =
          locale === "ko"
            ? `일일 요약 · ${summaryDate}`
            : `Daily summary · ${summaryDate}`;
        const bundle = withBody
          .map((n) => `## ${n.meta.title}\n\n${n.body.trim()}`)
          .join("\n\n---\n\n");
        prompt =
          locale === "ko"
            ? [
                `${summaryDate} 하루치 업무 메모들을 한국어로 요약하세요.`,
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                bundle,
                "",
                "포함할 내용:",
                "- 하루 한 줄 개요",
                "- 한 일 / 진행",
                "- 결정·블로커",
                "- 내일로 넘길 일",
              ].join("\n")
            : [
                `Summarize the work memos for ${summaryDate}.`,
                "Reply with markdown only. Do not use tools.",
                "",
                bundle,
                "",
                "Include:",
                "- One-line day overview",
                "- Done / in progress",
                "- Decisions & blockers",
                "- Carry-over for tomorrow",
              ].join("\n");
      } else {
        const anchor = (input.date || localDateKey()).trim() || localDateKey();
        const parts = anchor.split("-").map(Number);
        const y = parts[0] || new Date().getFullYear();
        const m = (parts[1] || 1) - 1;
        const d = parts[2] || 1;
        const { from, to } = localWeekRange(new Date(y, m, d));
        summaryDate = from;
        summaryRange = "week";
        const memos = await listJournalMemosInRange(from, to);
        const withBody = memos.filter((n) => n.body.trim());
        if (!withBody.length) return { error: "no_content" };
        summaryTitle =
          locale === "ko"
            ? `주간 요약 · ${from} ~ ${to}`
            : `Weekly summary · ${from} ~ ${to}`;
        const bundle = withBody
          .map(
            (n) => `## ${n.meta.date} · ${n.meta.title}\n\n${n.body.trim()}`
          )
          .join("\n\n---\n\n");
        prompt =
          locale === "ko"
            ? [
                `${from} ~ ${to} 주간 업무 메모들을 한국어로 요약하세요.`,
                "마크다운만 출력하세요. 도구를 쓰지 마세요.",
                "",
                bundle,
                "",
                "포함할 내용:",
                "- 주간 한 줄 개요",
                "- 요일/테마별 하이라이트",
                "- 완료·진행·블로커",
                "- 다음 주 우선순위",
              ].join("\n")
            : [
                `Summarize the work memos for the week ${from} ~ ${to}.`,
                "Reply with markdown only. Do not use tools.",
                "",
                bundle,
                "",
                "Include:",
                "- One-line week overview",
                "- Highlights by day/theme",
                "- Done / in progress / blockers",
                "- Next-week priorities",
              ].join("\n");
      }

      const printed = await runClaudePrint({ prompt });
      if (!printed.ok) {
        return { error: printed.error };
      }
      const summary = printed.text.trim();
      if (!summary) return { error: "empty" };

      if (input.mode === "note" || input.mode === "selected") {
        const saved = await createJournalNote({
          title: summaryTitle,
          date: summaryDate,
          kind: "summary",
          range: summaryRange,
          folderId: summaryFolderId ?? null,
          body: summary,
        });
        return { ok: true as const, note: saved };
      }

      const saved = await upsertJournalSummary({
        date: summaryDate,
        range: summaryRange as "day" | "week",
        title: summaryTitle,
        body: summary,
      });
      return { ok: true as const, note: saved };
    }
  );
}
