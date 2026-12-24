/**
 * Meeting recorder — owned by the main process so switching meetings,
 * closing the pane or reloading the renderer never drops a recording.
 *
 * capture (mic + system audio, 16 kHz) ─┬─ take PCM → audio.wav on stop
 *                                       └─ Silero VAD segmenter → Whisper
 *                                          (live lines into transcript.txt)
 * stop → full-take Whisper pass with VAD → replaces this take's live lines.
 */
import { stat, readFile } from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, ipcMain } from "electron";
import {
  appendTranscript,
  cleanSegmentTexts,
  decodeWav,
  encodeWav,
  formatFinalTranscript,
  formatTranscriptLine,
  SpeechSegmenter,
  STT_SAMPLE_RATE,
  type SpeechSegment,
} from "../src/shared/meeting-stt-core";
import {
  isNativeCaptureSupported,
  MeetingCapture,
  type CaptureWarning,
} from "./meeting-capture";
import {
  createVad,
  holdSttEngine,
  isSttSupported,
  loadSttEngine,
  transcribeTake,
  transcribeUtterance,
  type SttProgress,
} from "./meeting-stt";
import {
  getMeeting,
  MEETING_WAV,
  meetingDir,
  saveMeeting,
  setMeetingRecordingProbe,
  writeMeetingWav,
} from "./meetings";

export type SttState =
  | "downloading"
  | "loading"
  | "ready"
  | "unsupported"
  | "error";

export type RecorderState = "recording" | "paused" | "finalizing";

export type RecorderEvent =
  | { type: "state"; meetingId: string; state: RecorderState | "done" }
  | { type: "stt"; meetingId: string; stt: SttState; percent?: number | null }
  | { type: "text"; meetingId: string; transcript: string }
  | { type: "level"; meetingId: string; level: number; speaking: boolean }
  | { type: "warning"; meetingId: string; warning: CaptureWarning }
  | {
      type: "final";
      meetingId: string;
      ok: boolean;
      transcript: string;
      durationMs: number;
      percent?: number;
    };

export type RecorderSnapshot = {
  meetingId: string;
  state: RecorderState;
  stt: SttState;
  sttPercent: number | null;
  transcript: string;
  /** Duration of earlier takes + this take so far. */
  elapsedMs: number;
};

type Session = {
  meetingId: string;
  language: string;
  capture: MeetingCapture;
  take: Float32Array[];
  takeLen: number;
  fed: number;
  priorSamples: number;
  baseTranscript: string;
  transcript: string;
  state: RecorderState;
  stt: SttState;
  sttPercent: number | null;
  segmenter: SpeechSegmenter | null;
  vad: { free: () => void } | null;
  live: Promise<void>;
  levelTimer: ReturnType<typeof setInterval> | null;
  release: () => void;
};

let active: Session | null = null;
/** Sessions past stop() whose final pass is still running. */
const finalizing = new Map<string, Session>();
let getLanguage: () => string = () => "ko";

function send(ev: RecorderEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("meeting:rec-event", ev);
  }
}

function setStt(s: Session, stt: SttState, percent: number | null = null): void {
  s.stt = stt;
  s.sttPercent = percent;
  send({ type: "stt", meetingId: s.meetingId, stt, percent });
}

async function priorAudioSamples(id: string): Promise<number> {
  try {
    const st = await stat(path.join(meetingDir(id), MEETING_WAV));
    return Math.max(0, Math.floor((st.size - 44) / 2));
  } catch {
    return 0;
  }
}

function enqueueUtterance(s: Session, seg: SpeechSegment): void {
  const startSec = (s.priorSamples + seg.startSample) / STT_SAMPLE_RATE;
  s.live = s.live.then(async () => {
    try {
      const res = await transcribeUtterance(seg.samples, s.language);
      const text = cleanSegmentTexts(res.segments.map((x) => x.text));
      if (!text) return;
      s.transcript = appendTranscript(
        s.transcript,
        formatTranscriptLine(text, startSec)
      );
      send({ type: "text", meetingId: s.meetingId, transcript: s.transcript });
      await saveMeeting(s.meetingId, { transcript: s.transcript });
    } catch (err) {
      console.warn("[meeting] live transcribe failed:", err);
    }
  });
}

function feedSegmenter(s: Session): void {
  if (!s.segmenter) return;
  while (s.fed < s.take.length) {
    for (const seg of s.segmenter.push(s.take[s.fed]!)) enqueueUtterance(s, seg);
    s.fed++;
  }
}

function flushSegmenter(s: Session): void {
  if (!s.segmenter) return;
  feedSegmenter(s);
  const tail = s.segmenter.flush();
  if (tail) enqueueUtterance(s, tail);
}

function prepareStt(s: Session): void {
  if (!isSttSupported()) {
    setStt(s, "unsupported");
    return;
  }
  setStt(s, "loading");
  void loadSttEngine((p: SttProgress) => {
    if (p.phase === "download") setStt(s, "downloading", p.percent);
    else setStt(s, "loading");
  })
    .then(() => {
      const vad = createVad();
      // The session may have stopped while models downloaded.
      if (active !== s && finalizing.get(s.meetingId) !== s) {
        vad.free();
        return;
      }
      s.vad = vad;
      s.segmenter = new SpeechSegmenter((w) => vad.process(w), {
        windowSamples: vad.getWindowSamples(),
      });
      setStt(s, "ready");
      // Catch up on audio captured while the model was loading.
      if (s.state !== "finalizing") feedSegmenter(s);
    })
    .catch((err) => {
      console.warn("[meeting] speech engine unavailable:", err);
      setStt(s, "error");
    });
}

export function recorderSnapshot(): RecorderSnapshot[] {
  const list = [...(active ? [active] : []), ...finalizing.values()];
  return list.map((s) => ({
    meetingId: s.meetingId,
    state: s.state,
    stt: s.stt,
    sttPercent: s.sttPercent,
    transcript: s.transcript,
    elapsedMs: Math.round(
      ((s.priorSamples + s.takeLen) / STT_SAMPLE_RATE) * 1000
    ),
  }));
}

export type StartResult =
  | { ok: true; usedSystemAudio: boolean; warnings: CaptureWarning[] }
  | { ok: false; error: "busy" | "unsupported" | "not_found" | "mic" | "finalizing" };

export async function startRecording(
  meetingId: string,
  opts: { systemAudio: boolean }
): Promise<StartResult> {
  if (active) {
    return active.meetingId === meetingId
      ? { ok: true, usedSystemAudio: false, warnings: [] }
      : { ok: false, error: "busy" };
  }
  if (finalizing.has(meetingId)) return { ok: false, error: "finalizing" };
  if (!isNativeCaptureSupported()) return { ok: false, error: "unsupported" };
  const record = await getMeeting(meetingId);
  if (!record) return { ok: false, error: "not_found" };

  const s: Session = {
    meetingId,
    language: getLanguage(),
    capture: null as unknown as MeetingCapture,
    take: [],
    takeLen: 0,
    fed: 0,
    priorSamples: await priorAudioSamples(meetingId),
    baseTranscript: record.transcript,
    transcript: record.transcript,
    state: "recording",
    stt: "loading",
    sttPercent: null,
    segmenter: null,
    vad: null,
    live: Promise.resolve(),
    levelTimer: null,
    release: holdSttEngine(),
  };
  s.capture = new MeetingCapture((pcm) => {
    if (s.state !== "recording") return;
    s.take.push(pcm);
    s.takeLen += pcm.length;
    feedSegmenter(s);
  }, opts.systemAudio);

  active = s;
  let started;
  try {
    started = await s.capture.start();
  } catch (err) {
    console.warn("[meeting] capture failed:", err);
    active = null;
    endSession(s);
    return { ok: false, error: "mic" };
  }
  for (const w of started.warnings) send({ type: "warning", meetingId, warning: w });

  s.levelTimer = setInterval(() => {
    send({
      type: "level",
      meetingId,
      level: s.capture.takeLevel(),
      speaking: s.segmenter?.speaking ?? false,
    });
  }, 90);

  await saveMeeting(meetingId, { status: "recording" });
  send({ type: "state", meetingId, state: "recording" });
  prepareStt(s);
  return { ok: true, usedSystemAudio: started.usedSystemAudio, warnings: started.warnings };
}

export async function pauseRecording(meetingId: string): Promise<boolean> {
  const s = active;
  if (!s || s.meetingId !== meetingId || s.state !== "recording") return false;
  s.state = "paused";
  flushSegmenter(s);
  await saveMeeting(meetingId, {
    status: "paused",
    durationMs: Math.round(((s.priorSamples + s.takeLen) / STT_SAMPLE_RATE) * 1000),
  });
  send({ type: "state", meetingId, state: "paused" });
  return true;
}

export async function resumeRecording(meetingId: string): Promise<boolean> {
  const s = active;
  if (!s || s.meetingId !== meetingId || s.state !== "paused") return false;
  s.state = "recording";
  await saveMeeting(meetingId, { status: "recording" });
  send({ type: "state", meetingId, state: "recording" });
  return true;
}

function endSession(s: Session): void {
  s.release();
  try {
    s.vad?.free();
  } catch {
    /* ignore */
  }
  s.vad = null;
  s.segmenter = null;
}

function concat(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Stop capture and write audio.wav (earlier takes kept in front). */
async function stopAndSave(s: Session): Promise<{ take: Float32Array; durationMs: number }> {
  if (s.levelTimer) clearInterval(s.levelTimer);
  s.levelTimer = null;
  // Let capture's final flush land in the take before we stop accepting audio.
  await s.capture.stop();
  s.state = "finalizing";
  // >8 s with system audio on and not one non-zero sample: permission is missing.
  if (s.capture.systemAudioHeard() === false && s.takeLen > STT_SAMPLE_RATE * 8) {
    send({ type: "warning", meetingId: s.meetingId, warning: "system-audio-silent" });
  }
  flushSegmenter(s);
  const take = concat(s.take, s.takeLen);
  s.take = [];

  let prior: Float32Array = new Float32Array(0);
  if (s.priorSamples > 0) {
    try {
      const buf = await readFile(path.join(meetingDir(s.meetingId), MEETING_WAV));
      prior = decodeWav(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
        ?.samples ?? prior;
    } catch {
      /* earlier take unreadable — keep the new one */
    }
  }
  const total = prior.length + take.length;
  const durationMs = Math.round((total / STT_SAMPLE_RATE) * 1000);
  if (take.length > 0) {
    const full = new Float32Array(total);
    full.set(prior, 0);
    full.set(take, prior.length);
    await writeMeetingWav(s.meetingId, encodeWav(full, STT_SAMPLE_RATE));
  }
  await saveMeeting(s.meetingId, {
    status: "done",
    durationMs,
    transcript: s.transcript,
  });
  return { take, durationMs };
}

export async function stopRecording(
  meetingId: string
): Promise<{ ok: true; durationMs: number } | { ok: false }> {
  const s = active;
  if (!s || s.meetingId !== meetingId) return { ok: false };
  active = null;
  finalizing.set(meetingId, s);
  send({ type: "state", meetingId, state: "finalizing" });

  let saved: { take: Float32Array; durationMs: number };
  try {
    saved = await stopAndSave(s);
  } catch (err) {
    console.warn("[meeting] saving audio failed:", err);
    finalizing.delete(meetingId);
    endSession(s);
    send({ type: "state", meetingId, state: "done" });
    return { ok: false };
  }
  void finalizeTake(s, saved.take, saved.durationMs);
  return { ok: true, durationMs: saved.durationMs };
}

/** Whole-take Whisper pass; its timestamped lines replace the live ones. */
async function finalizeTake(
  s: Session,
  take: Float32Array,
  durationMs: number
): Promise<void> {
  const meetingId = s.meetingId;
  let ok = false;
  try {
    await s.live;
    if (take.length >= STT_SAMPLE_RATE / 2 && s.stt !== "unsupported") {
      await loadSttEngine();
      const res = await transcribeTake(take, s.language, (pct) => {
        send({
          type: "final",
          meetingId,
          ok: false,
          transcript: s.transcript,
          durationMs,
          percent: pct,
        });
      });
      const text = formatFinalTranscript(
        res.segments,
        s.priorSamples / STT_SAMPLE_RATE
      );
      if (text) {
        s.transcript = appendTranscript(s.baseTranscript, text);
        await saveMeeting(meetingId, { transcript: s.transcript });
      }
      ok = true;
    }
  } catch (err) {
    console.warn("[meeting] final transcription failed:", err);
  } finally {
    finalizing.delete(meetingId);
    endSession(s);
    send({ type: "final", meetingId, ok, transcript: s.transcript, durationMs });
    send({ type: "state", meetingId, state: "done" });
  }
}

/** App quit: save the audio now, skip the final pass. */
export async function saveRecordingForQuit(): Promise<void> {
  const s = active;
  if (!s) return;
  active = null;
  try {
    await stopAndSave(s);
  } catch (err) {
    console.warn("[meeting] quit save failed:", err);
  } finally {
    endSession(s);
  }
}

export function isRecordingActive(): boolean {
  return active != null;
}

export function registerMeetingRecorderIpc(opts: {
  language: () => string;
}): void {
  getLanguage = opts.language;
  setMeetingRecordingProbe(() => active?.meetingId ?? null);
  ipcMain.handle(
    "meeting:rec-start",
    (_e, input: { id: string; systemAudio?: boolean }) =>
      startRecording(input.id, { systemAudio: input.systemAudio !== false })
  );
  ipcMain.handle("meeting:rec-pause", (_e, id: string) => pauseRecording(id));
  ipcMain.handle("meeting:rec-resume", (_e, id: string) => resumeRecording(id));
  ipcMain.handle("meeting:rec-stop", (_e, id: string) => stopRecording(id));
  ipcMain.handle("meeting:rec-state", () => recorderSnapshot());
}
