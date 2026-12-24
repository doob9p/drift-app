/**
 * Local Whisper (whisper.cpp via pyannote-cpp-node) for meeting transcripts.
 *
 * Models are public ggerganov/whisper.cpp files downloaded once into
 * userData/drift/models/stt. If Ario/Alt already downloaded the same files we
 * read them in place instead of fetching another ~550 MB.
 */
import { createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { app } from "electron";
import type { TranscribeResult } from "pyannote-cpp-node";

type SttModule = typeof import("pyannote-cpp-node");
type WhisperContext = InstanceType<SttModule["WhisperContext"]>;
type VadContext = InstanceType<SttModule["VadContext"]>;

type ModelSpec = {
  file: string;
  url: string;
  minBytes: number;
  expectedBytes: number;
  /** Other apps' model dirs (relative to appData) that may hold the same file. */
  shared: string[];
};

const WHISPER: ModelSpec = {
  file: "ggml-large-v3-turbo-q5_0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  minBytes: 400_000_000,
  expectedBytes: 574_041_195,
  shared: [
    "Ario/models/whisper-cpp",
    "ario/models/whisper-cpp",
    "alt/models/whisper-cpp",
  ],
};

const VAD: ModelSpec = {
  file: "ggml-silero-v6.2.0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-silero-v6.2.0.bin",
  minBytes: 500_000,
  expectedBytes: 885_098,
  shared: ["Ario/models/vad", "ario/models/vad", "alt/models/vad"],
};

export type SttProgress = {
  phase: "download" | "load";
  /** 0..100, null when unknown. */
  percent: number | null;
};

let sttModule: SttModule | null = null;

/** Lazy-require: the native addon only exists on darwin-arm64 / win32-x64. */
function loadModule(): SttModule {
  if (sttModule) return sttModule;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  sttModule = require("pyannote-cpp-node") as SttModule;
  return sttModule;
}

export function isSttSupported(): boolean {
  try {
    const caps = loadModule().getCapabilities();
    return caps.whisper && caps.vad;
  } catch {
    return false;
  }
}

function modelsDir(): string {
  return path.join(app.getPath("userData"), "drift", "models", "stt");
}

function isReady(file: string, minBytes: number): boolean {
  try {
    return existsSync(file) && statSync(file).size >= minBytes;
  } catch {
    return false;
  }
}

function findModel(spec: ModelSpec): string | null {
  const own = path.join(modelsDir(), spec.file);
  if (isReady(own, spec.minBytes)) return own;
  const appData = app.getPath("appData");
  for (const rel of spec.shared) {
    const p = path.join(appData, rel, spec.file);
    if (isReady(p, spec.minBytes)) return p;
  }
  return null;
}

export function areSttModelsReady(): boolean {
  return Boolean(findModel(WHISPER) && findModel(VAD));
}

async function download(
  spec: ModelSpec,
  onBytes: (n: number) => void
): Promise<string> {
  const target = path.join(modelsDir(), spec.file);
  await mkdir(path.dirname(target), { recursive: true });
  const partial = `${target}.partial`;
  await rm(partial, { force: true }).catch(() => undefined);
  const res = await fetch(spec.url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`model download failed (HTTP ${res.status})`);
  }
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(res.body as unknown as WebReadableStream),
    counter,
    createWriteStream(partial)
  );
  if (!isReady(partial, spec.minBytes)) {
    await rm(partial, { force: true }).catch(() => undefined);
    throw new Error("model download incomplete");
  }
  await rename(partial, target);
  return target;
}

let ensuring: Promise<{ whisper: string; vad: string }> | null = null;

/** Find or download both models (single flight). */
export function ensureSttModels(
  onProgress?: (p: SttProgress) => void
): Promise<{ whisper: string; vad: string }> {
  if (ensuring) return ensuring;
  ensuring = (async () => {
    const need = [WHISPER, VAD].filter((s) => !findModel(s));
    const total = need.reduce((n, s) => n + s.expectedBytes, 0);
    let done = 0;
    let lastPct = -1;
    for (const spec of need) {
      await download(spec, (n) => {
        done += n;
        const pct = total ? Math.min(99, Math.floor((done / total) * 100)) : null;
        if (pct !== lastPct) {
          lastPct = pct ?? -1;
          onProgress?.({ phase: "download", percent: pct });
        }
      });
    }
    const whisper = findModel(WHISPER);
    const vad = findModel(VAD);
    if (!whisper || !vad) throw new Error("speech model missing");
    return { whisper, vad };
  })();
  ensuring.catch(() => undefined).finally(() => {
    ensuring = null;
  });
  return ensuring;
}

// ---------------------------------------------------------------------------
// Engine (one Whisper context, serial jobs)

let whisperCtx: WhisperContext | null = null;
let whisperLoading: Promise<WhisperContext> | null = null;
let vadPath: string | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let jobChain: Promise<unknown> = Promise.resolve();
let activeJobs = 0;

/** Free the ~1 GB Whisper context after a quiet spell. */
const IDLE_FREE_MS = 10 * 60_000;

function touchIdle(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeJobs > 0 || holdCount > 0) return touchIdle();
    freeSttEngine();
  }, IDLE_FREE_MS);
}

let holdCount = 0;

/** Keep the engine loaded while a recording is live. Returns a release fn. */
export function holdSttEngine(): () => void {
  holdCount++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holdCount = Math.max(0, holdCount - 1);
    touchIdle();
  };
}

export async function loadSttEngine(
  onProgress?: (p: SttProgress) => void
): Promise<void> {
  if (whisperCtx) return;
  if (!whisperLoading) {
    whisperLoading = (async () => {
      const models = await ensureSttModels(onProgress);
      onProgress?.({ phase: "load", percent: null });
      const mod = loadModule();
      vadPath = models.vad;
      // Construct off the current tick so the progress event reaches the UI first.
      await new Promise((r) => setImmediate(r));
      const ctx = new mod.WhisperContext({
        model: models.whisper,
        use_gpu: true,
        no_prints: true,
      });
      whisperCtx = ctx;
      touchIdle();
      return ctx;
    })();
    whisperLoading.catch(() => undefined).finally(() => {
      whisperLoading = null;
    });
  }
  await whisperLoading;
}

export function isSttEngineLoaded(): boolean {
  return whisperCtx != null;
}

export function freeSttEngine(): void {
  const ctx = whisperCtx;
  whisperCtx = null;
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  try {
    ctx?.free();
  } catch {
    /* ignore */
  }
}

/** A Silero VAD context for live segmentation (cheap; one per recording). */
export function createVad(): VadContext {
  if (!vadPath) throw new Error("vad not ready");
  return new (loadModule().VadContext)({
    model: vadPath,
    threshold: 0.5,
    no_prints: true,
  });
}

function runJob<T>(fn: (ctx: WhisperContext) => Promise<T>): Promise<T> {
  activeJobs++;
  const job = jobChain.then(async () => {
    if (!whisperCtx) throw new Error("engine not loaded");
    return fn(whisperCtx);
  });
  jobChain = job.catch(() => undefined);
  return job.finally(() => {
    activeJobs--;
    touchIdle();
  });
}

/** Normalize quiet speech before Whisper (does not touch saved audio). */
function agc(pcm: Float32Array): Float32Array {
  try {
    const out = loadModule().processAgc(pcm, 16000);
    return out.length >= pcm.length ? out.subarray(0, pcm.length) : pcm;
  } catch {
    return pcm;
  }
}

/** Transcribe one short live utterance. */
export function transcribeUtterance(
  pcm: Float32Array,
  language: string
): Promise<TranscribeResult> {
  return runJob((ctx) =>
    loadModule().transcribeAsync(ctx, {
      pcmf32: agc(pcm),
      language,
      n_threads: 4,
      no_context: true,
      single_segment: false,
      no_timestamps: true,
    })
  );
}

/** Full-take pass after recording, with VAD and timestamps. */
export function transcribeTake(
  pcm: Float32Array,
  language: string,
  onProgress?: (pct: number) => void
): Promise<TranscribeResult> {
  return runJob((ctx) =>
    loadModule().transcribeAsync(ctx, {
      pcmf32: agc(pcm),
      language,
      n_threads: 4,
      ...(vadPath ? { vad: true, vad_model: vadPath } : {}),
      progress_callback: onProgress,
    })
  );
}
