import type { DesktopApi } from "../../electron/preload";
import { icons } from "./icons.js";
import { t } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";
import { showToast } from "./toast.js";

/**
 * Meeting pane. Recording, transcription and saving all live in the main
 * process (electron/meeting-recorder.ts); this pane only drives and mirrors
 * it, so closing or switching panes never drops audio.
 */

type PaneStatus = "idle" | "recording" | "paused" | "finalizing" | "done";

type RecorderEvent = Parameters<
  Parameters<DesktopApi["onMeetingRecorderEvent"]>[0]
>[0];
type SttState = Extract<RecorderEvent, { type: "stt" }>["stt"];

export type MeetingPaneController = {
  el: HTMLDivElement;
  meetingId: string;
  title: string;
  dispose: () => void;
  setTitle: (title: string) => void;
};

const SYSTEM_AUDIO_KEY = "drift.meeting.systemAudio";

function loadSystemAudioPref(): boolean {
  try {
    return localStorage.getItem(SYSTEM_AUDIO_KEY) !== "0";
  } catch {
    return true;
  }
}

function saveSystemAudioPref(on: boolean): void {
  try {
    localStorage.setItem(SYSTEM_AUDIO_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export function createMeetingPane(opts: {
  api: DesktopApi;
  meetingId: string;
  title: string;
  transcript?: string;
  notes?: string;
  summary?: string;
  durationMs?: number;
  onTitleChange?: (title: string) => void;
}): MeetingPaneController {
  const el = document.createElement("div");
  el.className = "meeting-pane";

  let title = opts.title;
  let transcript = opts.transcript ?? "";
  let notes = opts.notes ?? "";
  let summary = opts.summary ?? "";
  let status: PaneStatus = (opts.durationMs ?? 0) > 0 ? "done" : "idle";
  let stt: SttState | null = null;
  let sttPercent: number | null = null;
  let finalPercent: number | null = null;
  let speaking = false;
  let recordingStartedAt: number | null = null;
  let accumulatedMs = opts.durationMs ?? 0;
  let timerId: number | undefined;
  let saveTimer: number | undefined;
  let savedTimer: number | undefined;
  let disposed = false;
  let summarizing = false;
  let starting = false;
  let systemAudio = loadSystemAudioPref();

  el.innerHTML = `
    <div class="meeting-toolbar">
      <input class="meeting-title" type="text" spellcheck="false" />
      <div class="meeting-timer" data-role="timer">00:00</div>
      <div class="meeting-meter hidden" data-role="meter" title="${escapeHtml(t("meeting.meterHint"))}">
        <span class="meeting-meter-label">${icons.mic(12)}</span>
        <span class="meeting-meter-track"><span class="meeting-meter-fill" data-role="meter-fill"></span></span>
      </div>
      <div class="meeting-status" data-role="status"></div>
      <div class="meeting-actions">
        <button type="button" class="meeting-btn meeting-btn-toggle" data-action="system-audio" title="${escapeHtml(t("meeting.systemAudio"))}" aria-label="${escapeHtml(t("meeting.systemAudio"))}">${icons.volume(14)}</button>
        <button type="button" class="meeting-btn primary" data-action="record">${icons.mic(14)}<span>${t("meeting.record")}</span></button>
        <button type="button" class="meeting-btn" data-action="pause" disabled>${icons.pause(14)}<span>${t("meeting.pause")}</span></button>
        <button type="button" class="meeting-btn danger" data-action="stop" disabled>${icons.stopRec(14)}<span>${t("meeting.stop")}</span></button>
        <button type="button" class="meeting-btn" data-action="summarize">${icons.sparkles(14)}<span>${t("meeting.summarize")}</span></button>
        <button type="button" class="meeting-btn" data-action="export">${icons.export(14)}<span>${t("meeting.export")}</span></button>
      </div>
      <div class="meeting-saved hidden" data-role="saved">${t("meeting.saved")}</div>
    </div>
    <div class="meeting-body">
      <section class="meeting-col">
        <header class="meeting-col-head">
          <h3>${t("meeting.transcript")}</h3>
          <span class="meeting-hint" data-role="stt-hint"></span>
        </header>
        <div class="meeting-transcript" data-role="transcript"></div>
      </section>
      <section class="meeting-col">
        <header class="meeting-col-head"><h3>${t("meeting.notes")}</h3></header>
        <textarea class="meeting-notes" data-role="notes" spellcheck="true" placeholder="${t("meeting.notesPlaceholder")}"></textarea>
      </section>
      <section class="meeting-col">
        <header class="meeting-col-head"><h3>${t("meeting.summary")}</h3></header>
        <div class="meeting-summary md" data-role="summary"></div>
      </section>
    </div>
  `;

  const q = <T extends HTMLElement>(sel: string) => el.querySelector(sel) as T;
  const titleInput = q<HTMLInputElement>(".meeting-title");
  const timerEl = q<HTMLElement>('[data-role="timer"]');
  const meterEl = q<HTMLElement>('[data-role="meter"]');
  const meterFillEl = q<HTMLElement>('[data-role="meter-fill"]');
  const statusEl = q<HTMLElement>('[data-role="status"]');
  const savedEl = q<HTMLElement>('[data-role="saved"]');
  const transcriptEl = q<HTMLElement>('[data-role="transcript"]');
  const notesEl = q<HTMLTextAreaElement>('[data-role="notes"]');
  const summaryEl = q<HTMLElement>('[data-role="summary"]');
  const sttHintEl = q<HTMLElement>('[data-role="stt-hint"]');
  const btnSystemAudio = q<HTMLButtonElement>('[data-action="system-audio"]');
  const btnRecord = q<HTMLButtonElement>('[data-action="record"]');
  const btnPause = q<HTMLButtonElement>('[data-action="pause"]');
  const btnStop = q<HTMLButtonElement>('[data-action="stop"]');
  const btnSummarize = q<HTMLButtonElement>('[data-action="summarize"]');
  const btnExport = q<HTMLButtonElement>('[data-action="export"]');

  titleInput.value = title;
  notesEl.value = notes;

  function flashSaved(): void {
    savedEl.classList.remove("hidden");
    window.clearTimeout(savedTimer);
    savedTimer = window.setTimeout(() => savedEl.classList.add("hidden"), 1400);
  }

  const isLive = () => status === "recording" || status === "paused";

  function renderTranscript(): void {
    const atBottom =
      transcriptEl.scrollHeight - transcriptEl.scrollTop - transcriptEl.clientHeight < 40;
    const lines = transcript
      .split("\n")
      .filter((l) => l.trim())
      .map((line) => {
        const m = /^\((\d+(?::\d{2}){1,2})\)\s*(.*)$/.exec(line);
        return m
          ? `<div class="meeting-line"><span class="meeting-ts">${m[1]}</span>${escapeHtml(m[2]!)}</div>`
          : `<div class="meeting-line">${escapeHtml(line)}</div>`;
      });
    // While someone is talking, a pulsing line shows the words are on their way.
    if (status === "recording" && speaking && stt === "ready") {
      lines.push(`<div class="meeting-line meeting-interim"><span class="meeting-dots"><i></i><i></i><i></i></span></div>`);
    }
    transcriptEl.innerHTML = lines.length
      ? lines.join("")
      : `<span class="meeting-placeholder">${escapeHtml(t("meeting.transcriptEmpty"))}</span>`;
    if (atBottom || isLive()) transcriptEl.scrollTop = transcriptEl.scrollHeight;
  }

  function renderSummary(): void {
    summaryEl.innerHTML = summary.trim()
      ? renderMarkdown(summary)
      : `<span class="meeting-placeholder">${escapeHtml(t("meeting.summaryEmpty"))}</span>`;
  }

  function renderHint(): void {
    let text = "";
    if (status === "finalizing") {
      text =
        finalPercent != null && finalPercent > 0
          ? t("meeting.finalizingPct", { pct: String(Math.round(finalPercent)) })
          : t("meeting.finalizing");
    } else if (isLive()) {
      switch (stt) {
        case "downloading":
          text = t("meeting.sttDownloading", {
            pct: sttPercent != null ? `${sttPercent}%` : "",
          }).trim();
          break;
        case "loading":
          text = t("meeting.sttLoading");
          break;
        case "ready":
          text = status === "paused" ? "" : t("meeting.sttLive");
          break;
        case "unsupported":
          text = t("meeting.sttUnsupported");
          break;
        case "error":
          text = t("meeting.sttError");
          break;
      }
    }
    sttHintEl.textContent = text;
    sttHintEl.dataset.stt = status === "finalizing" ? "finalizing" : (stt ?? "");
  }

  function updateStatusUi(): void {
    const label =
      status === "recording"
        ? t("meeting.status.recording")
        : status === "paused"
          ? t("meeting.status.paused")
          : status === "finalizing"
            ? t("meeting.status.finalizing")
            : status === "done"
              ? t("meeting.status.done")
              : t("meeting.status.idle");
    statusEl.textContent = label;
    statusEl.dataset.status = status;
    el.dataset.status = status;

    const busy = isLive() || status === "finalizing";
    btnRecord.disabled = busy || summarizing || starting;
    btnPause.disabled = !isLive();
    btnStop.disabled = !isLive();
    btnSummarize.disabled = summarizing || busy;
    btnExport.disabled = summarizing || status === "finalizing";
    btnSystemAudio.disabled = busy || starting;
    btnSystemAudio.classList.toggle("is-on", systemAudio);
    btnSystemAudio.setAttribute("aria-pressed", String(systemAudio));
    btnPause.innerHTML =
      status === "paused"
        ? `${icons.play(14)}<span>${t("meeting.resume")}</span>`
        : `${icons.pause(14)}<span>${t("meeting.pause")}</span>`;
    meterEl.classList.toggle("hidden", !isLive());
    if (!isLive()) {
      meterFillEl.style.width = "0%";
      meterEl.classList.remove("is-hot", "is-live");
    }
    renderHint();
  }

  function tickTimer(): void {
    let ms = accumulatedMs;
    if (status === "recording" && recordingStartedAt != null) {
      ms += Date.now() - recordingStartedAt;
    }
    timerEl.textContent = formatDuration(ms);
  }

  function startTimer(): void {
    window.clearInterval(timerId);
    timerId = window.setInterval(tickTimer, 250);
    tickTimer();
  }

  function stopTimer(): void {
    window.clearInterval(timerId);
    timerId = undefined;
  }

  /** Move the pane to a recorder state, keeping the timer consistent. */
  function setStatus(next: PaneStatus): void {
    if (status === next) return;
    if (status === "recording" && recordingStartedAt != null) {
      accumulatedMs += Date.now() - recordingStartedAt;
      recordingStartedAt = null;
    }
    status = next;
    if (next === "recording") {
      recordingStartedAt = Date.now();
      startTimer();
    } else if (next !== "paused") {
      stopTimer();
    }
    if (next !== "recording") speaking = false;
    updateStatusUi();
    tickTimer();
    renderTranscript();
  }

  async function persist(
    patch: { title?: string; notes?: string; summary?: string },
    saveOpts?: { quiet?: boolean }
  ): Promise<void> {
    if (disposed) return;
    try {
      await opts.api.saveMeeting({ id: opts.meetingId, ...patch });
      if (!saveOpts?.quiet) flashSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  function schedulePersistNotes(): void {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      void persist({ notes }, { quiet: true }).then(flashSaved);
    }, 500);
  }

  function onRecorderEvent(ev: RecorderEvent): void {
    if (disposed || ev.meetingId !== opts.meetingId) return;
    switch (ev.type) {
      case "state":
        if (ev.state === "done") {
          finalPercent = null;
          setStatus("done");
        } else {
          setStatus(ev.state);
        }
        break;
      case "stt":
        stt = ev.stt;
        sttPercent = ev.percent ?? null;
        renderHint();
        renderTranscript();
        break;
      case "text":
        transcript = ev.transcript;
        renderTranscript();
        break;
      case "level": {
        const pct = Math.round(Math.min(1, ev.level * 2.2) * 100);
        meterFillEl.style.width = `${pct}%`;
        meterEl.classList.toggle("is-live", pct >= 8);
        meterEl.classList.toggle("is-hot", pct >= 55);
        if (speaking !== ev.speaking) {
          speaking = ev.speaking;
          renderTranscript();
        }
        break;
      }
      case "warning": {
        const mac = navigator.userAgent.includes("Mac");
        const key =
          ev.warning === "mic-unavailable"
            ? "meeting.micDenied"
            : ev.warning === "system-audio-silent"
              ? mac
                ? "meeting.sysAudioSilentMac"
                : "meeting.sysAudioSilent"
              : "meeting.sysAudioUnavailable";
        showToast(t(key), "info");
        break;
      }
      case "final":
        if (ev.percent != null && !ev.ok) {
          finalPercent = ev.percent;
          renderHint();
          break;
        }
        transcript = ev.transcript;
        accumulatedMs = ev.durationMs;
        recordingStartedAt = null;
        finalPercent = null;
        tickTimer();
        renderTranscript();
        showToast(ev.ok ? t("meeting.finalReady") : t("meeting.recSaved"), "ok");
        break;
    }
  }

  async function startRecording(): Promise<void> {
    if (isLive() || starting) return;
    starting = true;
    updateStatusUi();
    try {
      const res = await opts.api.startMeetingRecording(opts.meetingId, {
        systemAudio,
      });
      if (!res.ok) {
        const key =
          res.error === "busy"
            ? "meeting.busy"
            : res.error === "finalizing"
              ? "meeting.finalizingWait"
              : res.error === "mic"
                ? "meeting.micDenied"
                : res.error === "not_found"
                  ? "meeting.notFound"
                  : "meeting.recUnsupported";
        showToast(t(key), "error");
        return;
      }
      stt = stt ?? "loading";
      setStatus("recording");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      starting = false;
      updateStatusUi();
    }
  }

  async function pauseOrResume(): Promise<void> {
    if (status === "recording") {
      await opts.api.pauseMeetingRecording(opts.meetingId);
    } else if (status === "paused") {
      await opts.api.resumeMeetingRecording(opts.meetingId);
    }
  }

  async function stopRecording(): Promise<void> {
    if (!isLive()) return;
    btnStop.disabled = true;
    const res = await opts.api.stopMeetingRecording(opts.meetingId);
    if (!res.ok) showToast(t("meeting.recSaveFail"), "error");
  }

  async function runSummarize(): Promise<void> {
    if (summarizing) return;
    if (isLive() || status === "finalizing") {
      showToast(t("meeting.stopFirst"), "info");
      return;
    }
    await persist({ notes }, { quiet: true });
    summarizing = true;
    updateStatusUi();
    btnSummarize.classList.add("is-busy");
    summaryEl.innerHTML = `<span class="meeting-placeholder">${escapeHtml(t("meeting.summarizing"))}</span>`;
    try {
      const res = await opts.api.summarizeMeeting(opts.meetingId);
      if ("error" in res) {
        showToast(localizeMeetingError(res.error), "error");
        renderSummary();
        return;
      }
      summary = res.summary;
      renderSummary();
      flashSaved();
      showToast(t("meeting.summaryReady"), "ok");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      renderSummary();
    } finally {
      summarizing = false;
      btnSummarize.classList.remove("is-busy");
      updateStatusUi();
    }
  }

  async function runExport(): Promise<void> {
    await persist({ notes, summary }, { quiet: true });
    const res = await opts.api.exportMeeting(opts.meetingId);
    if (!res.ok) {
      if (!res.canceled) showToast(res.error || t("meeting.exportFail"), "error");
      return;
    }
    showToast(t("meeting.exportOk"), "ok");
  }

  btnSystemAudio.onclick = () => {
    systemAudio = !systemAudio;
    saveSystemAudioPref(systemAudio);
    updateStatusUi();
  };
  btnRecord.onclick = () => void startRecording();
  btnPause.onclick = () => void pauseOrResume();
  btnStop.onclick = () => void stopRecording();
  btnSummarize.onclick = () => void runSummarize();
  btnExport.onclick = () => void runExport();

  titleInput.addEventListener("change", () => {
    const next = titleInput.value.trim() || title;
    title = next;
    titleInput.value = next;
    opts.onTitleChange?.(next);
    void persist({ title: next });
  });
  titleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      titleInput.blur();
    }
  });

  notesEl.addEventListener("input", () => {
    notes = notesEl.value;
    schedulePersistNotes();
  });

  const unsubscribe = opts.api.onMeetingRecorderEvent(onRecorderEvent);

  renderTranscript();
  renderSummary();
  updateStatusUi();
  tickTimer();

  // Re-attach to a recording that kept running while this pane was closed.
  void opts.api.getMeetingRecorderState().then((list) => {
    const snap = list.find((s) => s.meetingId === opts.meetingId);
    if (!snap || disposed) return;
    transcript = snap.transcript;
    stt = snap.stt;
    sttPercent = snap.sttPercent;
    accumulatedMs = snap.elapsedMs;
    recordingStartedAt = null;
    setStatus(snap.state);
    renderTranscript();
  });

  return {
    el,
    meetingId: opts.meetingId,
    get title() {
      return title;
    },
    setTitle(next: string) {
      title = next;
      titleInput.value = next;
    },
    dispose() {
      disposed = true;
      unsubscribe();
      stopTimer();
      window.clearTimeout(savedTimer);
      if (saveTimer != null) {
        window.clearTimeout(saveTimer);
        void opts.api.saveMeeting({ id: opts.meetingId, notes });
      }
      // The recording itself keeps going in the main process.
      el.remove();
    },
  };
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function localizeMeetingError(codeOrMessage: string): string {
  switch (codeOrMessage) {
    case "claude_not_found":
      return t("meeting.err.claudeMissing");
    case "no_content":
      return t("meeting.err.noContent");
    case "not_found":
      return t("meeting.notFound");
    case "cancelled":
      return t("meeting.err.cancelled");
    case "empty":
      return t("meeting.err.empty");
    case "failed":
      return t("meeting.err.failed");
    default:
      return codeOrMessage || t("meeting.err.failed");
  }
}
