/**
 * Pure helpers for meeting recording + local Whisper transcription.
 * No Electron / Node imports — unit-tested in test/meeting-stt-core.test.ts.
 */

export const STT_SAMPLE_RATE = 16000;

/** Linear resample to `toRate`. Good enough for speech → 16 kHz Whisper input. */
export function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const src = i * ratio;
    const i0 = Math.floor(src);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const t = src - i0;
    out[i] = input[i0]! * (1 - t) + input[i1]! * t;
  }
  return out;
}

/** Sum two mono streams with clipping. */
export function mixMono(
  a: Float32Array,
  b: Float32Array,
  bGain = 1
): Float32Array {
  const n = Math.max(a.length, b.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = (a[i] ?? 0) + (b[i] ?? 0) * bGain;
    out[i] = s > 1 ? 1 : s < -1 ? -1 : s;
  }
  return out;
}

export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]!);
    if (v > peak) peak = v;
  }
  return peak;
}

/** Interleaved PCM (int16 or float32) → mono float32. */
export function decodePcmToMono(
  bytes: Uint8Array,
  meta: { channels: number; bits: number; isFloat: boolean }
): Float32Array {
  const channels = Math.max(1, meta.channels || 1);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (meta.isFloat || meta.bits === 32) {
    const frames = Math.floor(bytes.byteLength / 4 / channels);
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (let c = 0; c < channels; c++) {
        sum += view.getFloat32((i * channels + c) * 4, true);
      }
      mono[i] = sum / channels;
    }
    return mono;
  }
  const frames = Math.floor(bytes.byteLength / 2 / channels);
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      sum += view.getInt16((i * channels + c) * 2, true) / 32768;
    }
    mono[i] = sum / channels;
  }
  return mono;
}

/** Mono float32 → 16-bit PCM WAV bytes. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataSize = samples.length * 2;
  const out = new Uint8Array(44 + dataSize);
  const v = new DataView(out.buffer);
  const ascii = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    o += 2;
  }
  return out;
}

/**
 * Read a 16-bit PCM mono WAV written by `encodeWav` (walks chunks so extra
 * headers are tolerated). Returns null for anything else.
 */
export function decodeWav(
  bytes: Uint8Array
): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.byteLength < 44) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) =>
    String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let o = 12;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  while (o + 8 <= bytes.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === "fmt ") {
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
    } else if (id === "data") {
      if (bits !== 16 || channels < 1) return null;
      const end = Math.min(bytes.byteLength, body + size);
      const pcm = bytes.subarray(body, end);
      return {
        samples: decodePcmToMono(pcm, { channels, bits, isFloat: false }),
        sampleRate,
      };
    }
    o = body + size + (size % 2);
  }
  return null;
}

export type SpeechSegment = {
  /** 16 kHz mono PCM of one utterance (with a little pre-roll). */
  samples: Float32Array;
  /** Offset of `samples[0]` from the start of the recording, in samples. */
  startSample: number;
};

export type SegmenterOptions = {
  /** Silero window size (512 @ 16 kHz). */
  windowSamples: number;
  /** Speech probability threshold. */
  threshold: number;
  /** Silence that closes an utterance. */
  endSilenceMs: number;
  /** Past this length, a shorter pause (`softEndSilenceMs`) is enough to cut. */
  softMaxMs: number;
  softEndSilenceMs: number;
  /** Hard cap so long monologues still show up on screen. */
  maxSegmentMs: number;
  /** Utterances shorter than this (speech only) are dropped as noise. */
  minSpeechMs: number;
  /** Audio kept before speech onset so first syllables aren't clipped. */
  preRollMs: number;
};

export const DEFAULT_SEGMENTER: SegmenterOptions = {
  windowSamples: 512,
  threshold: 0.5,
  endSilenceMs: 500,
  softMaxMs: 2500,
  softEndSilenceMs: 160,
  maxSegmentMs: 6000,
  minSpeechMs: 250,
  preRollMs: 250,
};

/**
 * Cuts a live 16 kHz stream into utterances at VAD pauses so Whisper sees
 * whole phrases (fixed 4 s windows split words across chunks). The caller
 * supplies the VAD — `prob(window)` returns speech probability 0..1.
 *
 * Long unbroken speech is cut at the quietest window of the last
 * `cutLookbackMs` instead of mid-syllable.
 */
type Win = { pcm: Float32Array; prob: number; rms: number };

function rmsOf(win: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < win.length; i++) sum += win[i]! * win[i]!;
  return Math.sqrt(sum / Math.max(1, win.length));
}

export class SpeechSegmenter {
  private readonly o: SegmenterOptions & { cutLookbackMs: number };
  private readonly prob: (window: Float32Array) => number;
  private pending = new Float32Array(0);
  private processed = 0;
  private preRoll: Win[] = [];
  private current: Win[] = [];
  private currentStart = 0;
  private inSpeech = false;

  constructor(
    prob: (window: Float32Array) => number,
    opts: Partial<SegmenterOptions & { cutLookbackMs: number }> = {}
  ) {
    this.o = { cutLookbackMs: 2000, ...DEFAULT_SEGMENTER, ...opts };
    this.prob = prob;
  }

  get speaking(): boolean {
    return this.inSpeech;
  }

  /** Feed PCM; returns any utterances closed by this chunk. */
  push(samples: Float32Array): SpeechSegment[] {
    const out: SpeechSegment[] = [];
    const w = this.o.windowSamples;
    let buf = samples;
    if (this.pending.length) {
      buf = new Float32Array(this.pending.length + samples.length);
      buf.set(this.pending);
      buf.set(samples, this.pending.length);
    }
    let i = 0;
    for (; i + w <= buf.length; i += w) {
      const pcm = buf.slice(i, i + w);
      const seg = this.step({ pcm, prob: this.prob(pcm), rms: rmsOf(pcm) });
      if (seg) out.push(seg);
    }
    this.pending = buf.slice(i);
    return out;
  }

  /** Close whatever is buffered (end of recording / pause). */
  flush(): SpeechSegment | null {
    const seg = this.inSpeech ? this.emit(this.current, this.currentStart) : null;
    this.inSpeech = false;
    this.current = [];
    this.pending = new Float32Array(0);
    this.preRoll = [];
    return seg;
  }

  private windowsFor(ms: number): number {
    return Math.max(1, Math.round((ms / 1000) * STT_SAMPLE_RATE / this.o.windowSamples));
  }

  private isSpeech(w: Win): boolean {
    return w.prob >= this.o.threshold;
  }

  private step(win: Win): SpeechSegment | null {
    const start = this.processed;
    this.processed += win.pcm.length;
    if (!this.inSpeech) {
      if (this.isSpeech(win)) {
        this.inSpeech = true;
        const pre = this.preRoll.reduce((n, x) => n + x.pcm.length, 0);
        this.current = [...this.preRoll, win];
        this.currentStart = start - pre;
        this.preRoll = [];
        return null;
      }
      this.preRoll.push(win);
      const keep = this.windowsFor(this.o.preRollMs);
      while (this.preRoll.length > keep) this.preRoll.shift();
      return null;
    }
    this.current.push(win);
    const n = this.current.length;
    let trailingSilence = 0;
    for (let i = n - 1; i >= 0 && !this.isSpeech(this.current[i]!); i--) trailingSilence++;
    const endAfter =
      n >= this.windowsFor(this.o.softMaxMs)
        ? this.windowsFor(this.o.softEndSilenceMs)
        : this.windowsFor(this.o.endSilenceMs);
    if (trailingSilence >= endAfter) {
      const seg = this.emit(this.current, this.currentStart);
      this.inSpeech = false;
      this.current = [];
      return seg;
    }
    if (n >= this.windowsFor(this.o.maxSegmentMs)) return this.cutAtQuietest();
    return null;
  }

  /** Split the running utterance at its quietest recent window; keep the rest open. */
  private cutAtQuietest(): SpeechSegment | null {
    const n = this.current.length;
    const from = Math.max(this.windowsFor(1000), n - this.windowsFor(this.o.cutLookbackMs));
    let best = n - 1;
    for (let i = from; i < n - 1; i++) {
      const a = this.current[i]!;
      const b = this.current[best]!;
      if (a.prob < b.prob - 0.05 || (Math.abs(a.prob - b.prob) <= 0.05 && a.rms < b.rms)) {
        best = i;
      }
    }
    const head = this.current.slice(0, best + 1);
    const rest = this.current.slice(best + 1);
    const seg = this.emit(head, this.currentStart);
    this.currentStart += head.reduce((s, x) => s + x.pcm.length, 0);
    this.current = rest;
    this.inSpeech = rest.length > 0;
    return seg;
  }

  private emit(wins: Win[], startSample: number): SpeechSegment | null {
    const speech = wins.filter((w) => this.isSpeech(w)).length;
    if (speech < this.windowsFor(this.o.minSpeechMs)) return null;
    const total = wins.reduce((s, x) => s + x.pcm.length, 0);
    const samples = new Float32Array(total);
    let o = 0;
    for (const w of wins) {
      samples.set(w.pcm, o);
      o += w.pcm.length;
    }
    return { samples, startSample: Math.max(0, startSample) };
  }
}

/**
 * Whisper invents stock phrases on silence/noise (YouTube outro lines,
 * "감사합니다.", lone dashes). Drop a segment only when it is *entirely* one.
 */
const HALLUCINATIONS = [
  "감사합니다",
  "시청해주셔서감사합니다",
  "시청해주셔서고맙습니다",
  "구독과좋아요부탁드립니다",
  "구독과좋아요",
  "다음영상에서만나요",
  "끝",
  "자막",
  "mbc뉴스",
  "kbs뉴스",
  "thankyou",
  "thanksforwatching",
  "you",
];

function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s.,!?·…~\-–—*'"“”‘’()[\]{}♪]/g, "")
    .trim();
}

export function isLikelyHallucination(text: string): boolean {
  const n = normalizeForCompare(text);
  if (!n) return true;
  if (HALLUCINATIONS.includes(n)) return true;
  if (/^자막(제공|by|:)/.test(n)) return true;
  return false;
}

/** Join Whisper segment texts, dropping hallucinations and extra spaces. */
export function cleanSegmentTexts(texts: string[]): string {
  return texts
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter((t) => t && !isLikelyHallucination(t))
    .join(" ")
    .trim();
}

/** "00:01:04,780" (whisper.cpp) → 64.78 */
export function parseWhisperTimestamp(ts: string): number {
  const m = /^(\d+):(\d+):(\d+)[,.](\d+)$/.exec(ts.trim());
  if (!m) return 0;
  return (
    Number(m[1]) * 3600 +
    Number(m[2]) * 60 +
    Number(m[3]) +
    Number(m[4]) / 10 ** m[4]!.length
  );
}

export function formatClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** One transcript line per utterance, stamped with time from recording start. */
export function formatTranscriptLine(text: string, startSec: number): string {
  return `(${formatClock(startSec)}) ${text}`;
}

/** Final pass output → transcript lines; `offsetSec` shifts appended takes. */
export function formatFinalTranscript(
  segments: Array<{ start: string; text: string }>,
  offsetSec = 0
): string {
  const lines: string[] = [];
  for (const seg of segments) {
    const text = seg.text.replace(/\s+/g, " ").trim();
    if (!text || isLikelyHallucination(text)) continue;
    lines.push(
      formatTranscriptLine(text, offsetSec + parseWhisperTimestamp(seg.start))
    );
  }
  return lines.join("\n");
}

/** Append a block to a transcript keeping exactly one newline between lines. */
export function appendTranscript(base: string, block: string): string {
  const b = block.trim();
  if (!b) return base;
  const head = base.replace(/\s+$/, "");
  return head ? `${head}\n${b}\n` : `${b}\n`;
}

// ---------------------------------------------------------------------------
// Volume

const BOOST_BLOCK = 8000; // 0.5 s at 16 kHz
const BOOST_TARGET_RMS = 0.1;
const BOOST_MAX_GAIN = 8;
const BOOST_PEAK = 0.95;
/** Blocks quieter than this are background; they keep the gain around them. */
const BOOST_FLOOR_RMS = 0.003;

/**
 * Raise quiet speech toward a normal level before Whisper. Each half second
 * gets its own gain, so a quiet speaker is lifted next to a loud one. Never
 * turns audio down, and returns a copy.
 */
export function boostQuietSpeech(pcm: Float32Array): Float32Array {
  const gains: number[] = [];
  let first = -1;
  for (let at = 0; at < pcm.length; at += BOOST_BLOCK) {
    const end = Math.min(pcm.length, at + BOOST_BLOCK);
    let sum = 0;
    let peak = 0;
    for (let i = at; i < end; i++) {
      const v = Math.abs(pcm[i]!);
      sum += v * v;
      if (v > peak) peak = v;
    }
    const rms = Math.sqrt(sum / (end - at));
    if (rms < BOOST_FLOOR_RMS) {
      gains.push(gains.length ? gains[gains.length - 1]! : 1);
      continue;
    }
    if (first < 0) first = gains.length;
    gains.push(
      Math.max(1, Math.min(BOOST_MAX_GAIN, BOOST_TARGET_RMS / rms, BOOST_PEAK / peak))
    );
  }
  for (let b = 0; b < first; b++) gains[b] = gains[first]!;

  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    // Slide between block centres so the volume never jumps.
    const pos = Math.max(0, i / BOOST_BLOCK - 0.5);
    const b = Math.min(gains.length - 1, Math.floor(pos));
    const a = gains[b]!;
    const gain = a + ((gains[b + 1] ?? a) - a) * (pos - b);
    const v = pcm[i]!;
    const limit = Math.max(BOOST_PEAK, Math.abs(v));
    out[i] = Math.max(-limit, Math.min(limit, v * gain));
  }
  return out;
}
