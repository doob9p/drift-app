/**
 * drift-media://file/?p=<absolute path> — lets the chat view play a local video.
 * Videos only, and ranges are answered here so that seeking works.
 */
import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

/** [first, last] byte asked for; null when the range lies outside the file. */
export function byteRange(header: string | null, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return [0, size - 1];
  const first = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const last = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return first > last ? null : [first, last];
}

export function serveMedia(request: Request): Response {
  try {
    const file = new URL(request.url).searchParams.get("p") ?? "";
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type || !path.isAbsolute(file)) return new Response("Not found", { status: 404 });
    const stat = statSync(file);
    if (!stat.isFile() || !stat.size) return new Response("Not found", { status: 404 });
    const header = request.headers.get("range");
    const range = byteRange(header, stat.size);
    if (!range) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stat.size}` } });
    const [start, end] = range;
    const headers: Record<string, string> = {
      "Content-Type": type,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    };
    if (header) headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;
    return new Response(body, { status: header ? 206 : 200, headers });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
