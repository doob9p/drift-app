/**
 * OCR for image-only PDF pages (macOS Vision via JXA — nothing to install).
 *
 * The renderer sends a page rendered to PNG; we run VNRecognizeTextRequest
 * (Korean + English) and return lines with page-fraction boxes. Results are
 * cached on disk by PDF path + size + mtime + page so reopening is instant.
 * Other platforms return { unsupported: true } and the viewer keeps box
 * selection only.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export type OcrLine = { t: string; x: number; y: number; w: number; h: number };
export type OcrResult = { lines: OcrLine[] } | { unsupported: true } | { error: string };

const JXA_OCR = `
ObjC.import('Vision');
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0;
  req.usesLanguageCorrection = true;
  req.recognitionLanguages = $(["ko-KR", "en-US"]);
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({}));
  const err = Ref();
  if (!handler.performRequestsError($([req]), err)) {
    return JSON.stringify({ error: String(err[0] && err[0].localizedDescription) });
  }
  const out = [];
  const results = req.results;
  for (let i = 0; i < results.count; i++) {
    const obs = results.objectAtIndex(i);
    const cand = obs.topCandidates(1).objectAtIndex(0);
    const b = obs.boundingBox;
    out.push({ t: cand.string.js, x: b.origin.x, y: 1 - b.origin.y - b.size.height, w: b.size.width, h: b.size.height });
  }
  return JSON.stringify({ lines: out });
}`;

export function createPdfOcr(cacheDir: string) {
  let queue: Promise<unknown> = Promise.resolve();

  function cacheFile(pdfPath: string, page: number): string | null {
    try {
      const st = statSync(pdfPath);
      const key = createHash("sha1")
        .update(`${path.resolve(pdfPath)}|${st.size}|${st.mtimeMs}|${page}|v1`)
        .digest("hex");
      return path.join(cacheDir, `${key}.json`);
    } catch {
      return null;
    }
  }

  function runJxa(pngPath: string): Promise<OcrResult> {
    return new Promise((resolve) => {
      execFile(
        "osascript",
        ["-l", "JavaScript", "-e", JXA_OCR, pngPath],
        { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
        (err, stdout) => {
          if (err) return resolve({ error: err.message });
          try {
            resolve(JSON.parse(String(stdout)) as OcrResult);
          } catch {
            resolve({ error: "Bad OCR output" });
          }
        }
      );
    });
  }

  /** OCR one page. `png` is a data URL or raw base64 of the rendered page. */
  async function recognize(input: { path: string; page: number; png: string }): Promise<OcrResult> {
    if (process.platform !== "darwin") return { unsupported: true };
    const cached = cacheFile(input.path, input.page);
    if (cached) {
      try {
        return JSON.parse(readFileSync(cached, "utf8")) as OcrResult;
      } catch {
        /* miss */
      }
    }
    // One page at a time: Vision is CPU-heavy and pages arrive in bursts.
    const job = queue.then(async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "drift-ocr-"));
      try {
        const file = path.join(dir, "page.png");
        const b64 = input.png.replace(/^data:image\/\w+;base64,/, "");
        writeFileSync(file, Buffer.from(b64, "base64"));
        const res = await runJxa(file);
        if ("lines" in res && cached) {
          try {
            mkdirSync(cacheDir, { recursive: true });
            writeFileSync(cached, JSON.stringify(res));
          } catch {
            /* cache is best effort */
          }
        }
        return res;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
    queue = job.catch(() => undefined);
    return job;
  }

  /** Cached result only (no OCR run) — lets search skip pages not seen yet. */
  function peek(pdfPath: string, page: number): OcrResult | null {
    const cached = cacheFile(pdfPath, page);
    if (!cached) return null;
    try {
      return JSON.parse(readFileSync(cached, "utf8")) as OcrResult;
    } catch {
      return null;
    }
  }

  return { recognize, peek };
}
