/**
 * Native meeting audio capture (native-audio-node): microphone plus, when
 * allowed, system audio — so the other side of a Zoom/Meet call is recorded
 * directly instead of through the speakers. Emits mixed 16 kHz mono PCM.
 *
 * Ported from Ario (memo-app/src/main/capture.ts), with stricter mixing: both
 * sources are mixed sample-aligned; a source is fed alone only when the other
 * has gone quiet for good (no data for STALL_MS), so the timeline never grows
 * longer than wall-clock time.
 */
import { systemPreferences } from "electron";
import type {
  AudioMetadata,
  MicrophoneRecorder,
  SystemAudioRecorder,
} from "native-audio-node";
import {
  decodePcmToMono,
  mixMono,
  peakOf,
  resampleLinear,
  STT_SAMPLE_RATE,
} from "../src/shared/meeting-stt-core";

type AudioModule = typeof import("native-audio-node");

let audioModule: AudioModule | null = null;
function loadAudio(): AudioModule {
  if (audioModule) return audioModule;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  audioModule = require("native-audio-node") as AudioModule;
  return audioModule;
}

export function isNativeCaptureSupported(): boolean {
  try {
    loadAudio();
    return true;
  } catch {
    return false;
  }
}

type PcmMeta = { sampleRate: number; channels: number; bits: number; isFloat: boolean };

function toMeta(m: AudioMetadata): PcmMeta {
  return {
    sampleRate: m.sampleRate,
    channels: m.channelsPerFrame,
    bits: m.bitsPerChannel,
    isFloat: m.isFloat || m.encoding?.includes("float") === true,
  };
}

const MIX_CHUNK = 512;
/** A source silent this long is treated as gone; the other is fed alone. */
const STALL_MS = 600;

function take(queue: Float32Array[], n: number): Float32Array {
  const out = new Float32Array(n);
  let filled = 0;
  while (filled < n && queue.length) {
    const head = queue[0]!;
    const need = n - filled;
    if (head.length <= need) {
      out.set(head, filled);
      filled += head.length;
      queue.shift();
    } else {
      out.set(head.subarray(0, need), filled);
      queue[0] = head.subarray(need);
      filled = n;
    }
  }
  return out;
}

function queued(queue: Float32Array[]): number {
  let n = 0;
  for (const c of queue) n += c.length;
  return n;
}

export type CaptureWarning =
  | "system-audio-unavailable"
  | "mic-unavailable"
  /** System audio "worked" but delivered pure silence — usually a missing macOS permission. */
  | "system-audio-silent";

export type CaptureStartResult = {
  usedSystemAudio: boolean;
  warnings: CaptureWarning[];
};

export class MeetingCapture {
  private mic: MicrophoneRecorder | null = null;
  private system: SystemAudioRecorder | null = null;
  private micMeta: PcmMeta | null = null;
  private sysMeta: PcmMeta | null = null;
  private micQ: Float32Array[] = [];
  private sysQ: Float32Array[] = [];
  private micLastAt = 0;
  private sysLastAt = 0;
  private level = 0;
  private sysPeak = 0;
  private usedSystem = false;
  private stopped = false;

  constructor(
    private readonly onPcm: (pcm16k: Float32Array) => void,
    private readonly includeSystem: boolean
  ) {}

  /** Peak level since the last call (0..1), for the UI meter. */
  takeLevel(): number {
    const l = this.level;
    this.level = 0;
    return l;
  }

  async start(): Promise<CaptureStartResult> {
    const mod = loadAudio();
    const warnings: CaptureWarning[] = [];
    if (process.platform === "darwin") {
      // TCC prompt for the app bundle; the native recorder alone can't trigger it.
      await systemPreferences.askForMediaAccess("microphone").catch(() => false);
    }
    // Native device rate, resampled to 16 kHz — asking for 16 kHz can yield odd streams.
    const rate = 48000;

    let usedSystemAudio = false;
    if (this.includeSystem) {
      try {
        if (process.platform === "darwin") {
          await mod.requestSystemAudioPermission().catch(() => undefined);
        }
        const sys = new mod.SystemAudioRecorder({
          sampleRate: rate,
          chunkDurationMs: 50,
          stereo: false,
          mute: false,
          emitSilence: true,
        });
        sys.on("metadata", (m) => {
          this.sysMeta = toMeta(m);
        });
        sys.on("data", (chunk) => this.onData("sys", chunk.data));
        sys.on("error", (err) => console.warn("[meeting] system audio error:", err));
        await sys.start();
        this.system = sys;
        usedSystemAudio = true;
      } catch (err) {
        console.warn("[meeting] system audio unavailable:", err);
        this.system = null;
        warnings.push("system-audio-unavailable");
      }
    }

    try {
      const mic = new mod.MicrophoneRecorder({
        sampleRate: rate,
        chunkDurationMs: 50,
        stereo: false,
        gain: 1.2,
      });
      mic.on("metadata", (m) => {
        this.micMeta = toMeta(m);
      });
      mic.on("data", (chunk) => this.onData("mic", chunk.data));
      mic.on("error", (err) => console.warn("[meeting] mic error:", err));
      await mic.start();
      this.mic = mic;
    } catch (err) {
      console.warn("[meeting] mic unavailable:", err);
      this.mic = null;
      warnings.push("mic-unavailable");
      if (!this.system) throw err instanceof Error ? err : new Error(String(err));
    }
    return { usedSystemAudio, warnings };
  }

  private onData(src: "mic" | "sys", data: Buffer): void {
    if (this.stopped) return;
    const meta = src === "mic" ? this.micMeta : this.sysMeta;
    if (!meta) return;
    const raw = decodePcmToMono(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      meta
    );
    const pcm = resampleLinear(raw, meta.sampleRate, STT_SAMPLE_RATE);
    if (!pcm.length) return;
    const now = Date.now();
    if (src === "sys") {
      const p = peakOf(pcm);
      if (p > this.sysPeak) this.sysPeak = p;
    }
    if (src === "mic") {
      this.micQ.push(pcm);
      this.micLastAt = now;
    } else {
      this.sysQ.push(pcm);
      this.sysLastAt = now;
    }
    this.drain(now);
  }

  private emit(pcm: Float32Array): void {
    const p = peakOf(pcm);
    if (p > this.level) this.level = p;
    this.onPcm(pcm);
  }

  private drain(now: number): void {
    const bothLive = this.mic && this.system;
    if (!bothLive) {
      const q = this.mic ? this.micQ : this.sysQ;
      while (q.length) this.emit(q.shift()!);
      return;
    }
    for (;;) {
      const m = queued(this.micQ);
      const s = queued(this.sysQ);
      if (m >= MIX_CHUNK && s >= MIX_CHUNK) {
        this.emit(mixMono(take(this.micQ, MIX_CHUNK), take(this.sysQ, MIX_CHUNK)));
        continue;
      }
      if (m >= MIX_CHUNK && now - this.sysLastAt > STALL_MS) {
        this.emit(take(this.micQ, MIX_CHUNK));
        continue;
      }
      if (s >= MIX_CHUNK && now - this.micLastAt > STALL_MS) {
        this.emit(take(this.sysQ, MIX_CHUNK));
        continue;
      }
      break;
    }
  }

  /** null when system audio wasn't captured; false when it was only ever silent. */
  systemAudioHeard(): boolean | null {
    if (!(this.system || this.usedSystem)) return null;
    return this.sysPeak > 0.0005;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    await Promise.allSettled([this.mic?.stop(), this.system?.stop()]);
    // Flush what's left so the last words aren't lost.
    const tail = mixMono(
      take(this.micQ, queued(this.micQ)),
      take(this.sysQ, queued(this.sysQ))
    );
    if (tail.length) this.onPcm(tail);
    this.mic = null;
    this.usedSystem = this.system != null;
    this.system = null;
  }
}
