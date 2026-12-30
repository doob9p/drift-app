import { createHash, randomBytes } from "node:crypto";
import { chmodSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { chmod, copyFile, readFile, rename, rm, stat, writeFile, constants } from "node:fs/promises";
import path from "node:path";

/**
 * Crash-safe writes for the app's data files: write a temp file next to the
 * target, then rename it over. A file that exists but cannot be read or parsed
 * is copied aside before anything may overwrite it.
 */

const queues = new Map<string, Promise<unknown>>();
/** Unreadable files whose copy failed too: never overwrite these. */
const blocked = new Set<string>();

/** Run `fn` after every earlier call with the same key has finished. */
export function withFileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(key, next);
  const done = () => {
    if (queues.get(key) === next) queues.delete(key);
  };
  next.then(done, done);
  return next;
}

/** Follow symlinks so the rename replaces the file, not the link. */
function writeTarget(file: string): string {
  let p = path.resolve(file);
  try {
    return realpathSync(p);
  } catch {
    /* missing file or dangling link */
  }
  for (let i = 0; i < 16; i++) {
    try {
      p = path.resolve(path.dirname(p), readlinkSync(p));
    } catch {
      break;
    }
  }
  return p;
}

const tmpFor = (target: string) =>
  path.join(path.dirname(target), `.${path.basename(target).slice(0, 80)}.${randomBytes(6).toString("hex")}.tmp`);

function assertWritable(file: string): void {
  if (blocked.has(path.resolve(file))) {
    throw new Error(`Refusing to overwrite a file that could not be read or backed up: ${file}`);
  }
}

export function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const target = writeTarget(file);
  return withFileLock(`write:${target}`, async () => {
    assertWritable(file);
    const mode = await stat(target).then((s) => s.mode & 0o7777, () => null);
    const tmp = tmpFor(target);
    try {
      await writeFile(tmp, data, mode == null ? {} : { mode });
      if (mode != null) await chmod(tmp, mode);
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(tmp, target);
          break;
        } catch (err) {
          // Windows: a scanner or indexer can hold the target for a moment.
          const code = (err as NodeJS.ErrnoException).code;
          if (attempt >= 5 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw err;
          await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
        }
      }
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  });
}

export function writeFileAtomicSync(file: string, data: string): void {
  assertWritable(file);
  const target = writeTarget(file);
  let mode: number | null = null;
  try {
    mode = statSync(target).mode & 0o7777;
  } catch {
    /* new file */
  }
  const tmp = tmpFor(target);
  try {
    writeFileSync(tmp, data, mode == null ? {} : { mode });
    if (mode != null) chmodSync(tmp, mode);
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

async function keepCopy(file: string, content: string | null): Promise<void> {
  // Named after the content, so re-reading the same bad file makes one copy.
  const tag = content == null ? Date.now().toString(36) : createHash("sha1").update(content).digest("hex").slice(0, 10);
  try {
    await copyFile(file, `${file}.corrupt-${tag}`, constants.COPYFILE_EXCL);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
      blocked.add(path.resolve(file));
      console.warn("[atomic-file] could not keep a copy of", file, err);
      return;
    }
  }
  blocked.delete(path.resolve(file));
  console.warn("[atomic-file] unreadable file, copy kept:", `${file}.corrupt-${tag}`);
}

/** Text of a file; undefined when it is missing or unreadable (a copy is kept). */
export async function readTextSafe(file: string): Promise<string | undefined> {
  try {
    const text = await readFile(file, "utf8");
    blocked.delete(path.resolve(file));
    return text;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") await keepCopy(file, null);
    return undefined;
  }
}

/**
 * Parsed JSON; undefined when the file is missing, unreadable or not what
 * `isValid` expects. In the last two cases a copy is kept next to it.
 */
export async function readJsonSafe<T = unknown>(
  file: string,
  isValid?: (value: unknown) => boolean
): Promise<T | undefined> {
  const text = await readTextSafe(file);
  if (text === undefined) return undefined;
  try {
    const value = JSON.parse(text) as unknown;
    if (!isValid || isValid(value)) return value as T;
  } catch {
    /* fall through */
  }
  await keepCopy(file, text);
  return undefined;
}
