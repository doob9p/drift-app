/** New file, new folder and paste for the file tree, here and over SSH. Nothing is ever overwritten. */
import { cp, lstat, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { renameNoClobber } from "./safe-fs";

export type CreateKind = "file" | "dir";

const exists = (p: string) => lstat(p).then(() => true, () => false);

/** `target` may name folders that are not there yet. */
export async function createLocal(target: string, kind: CreateKind): Promise<void> {
  if (await exists(target)) throw new Error(`Already exists: ${path.basename(target)}`);
  await mkdir(path.dirname(target), { recursive: true });
  if (kind === "dir") await mkdir(target);
  else await writeFile(target, "", { flag: "wx" });
}

/** "a.ts" → "a copy.ts", "a copy 2.ts", … */
export function copyName(name: string, n: number): string {
  const ext = path.posix.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  return `${stem} copy${n > 1 ? ` ${n}` : ""}${ext}`;
}

const inside = (parent: string, child: string) => child === parent || child.startsWith(`${parent.replace(/\/+$/, "")}/`);

/** Returns where it landed. A copy takes a free name; a move refuses a taken one. */
export async function pasteLocal(from: string, toDir: string, move: boolean): Promise<string> {
  const source = path.resolve(from);
  const dir = path.resolve(toDir);
  if ((await lstat(source)).isDirectory() && inside(source.split(path.sep).join("/"), dir.split(path.sep).join("/"))) {
    throw new Error("A folder cannot go inside itself");
  }
  const name = path.basename(source);
  let target = path.join(dir, name);
  if (move) {
    if (target !== source) await renameNoClobber(source, target);
    return target;
  }
  for (let n = 1; await exists(target); n++) target = path.join(dir, copyName(name, n));
  await cp(source, target, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  return target;
}

const q = (value: string) => `'${value.replace(/'/g, `'\"'\"'`)}'`;
/** A leading "~" must stay for the remote shell to expand; a leading "-" must not look like an option. */
const remote = (p: string) =>
  p === "~" || p.startsWith("~/") ? `"$HOME"${q(p.slice(1))}` : q(p.startsWith("-") ? `./${p}` : p);

/** Exit code when the name is taken. */
export const TARGET_EXISTS = 17;

export function remoteCreateCommand(target: string, kind: CreateKind): string {
  const t = remote(target);
  const make = kind === "dir" ? `mkdir ${t}` : `(set -C; : > ${t})`;
  return `sh -c ${q(`if [ -e ${t} ] || [ -L ${t} ]; then exit ${TARGET_EXISTS}; fi; mkdir -p "$(dirname ${t})" && ${make}`)}`;
}

/** Prints where it landed. */
export function remotePasteCommand(from: string, toDir: string, move: boolean): string {
  const name = path.posix.basename(from);
  const ext = path.posix.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  const script = [
    `f=${remote(from)}; d=${remote(toDir)}; t="$d"/${q(name)}`,
    `if [ -d "$f" ] && [ ! -L "$f" ]; then case "$d/" in "$f"/*) echo "A folder cannot go inside itself" >&2; exit 1 ;; esac; fi`,
    move
      ? `[ "$f" = "$t" ] || { if [ -e "$t" ] || [ -L "$t" ]; then exit ${TARGET_EXISTS}; fi; mv -- "$f" "$t" || exit 1; }`
      : `n=1; while [ -e "$t" ] || [ -L "$t" ]; do if [ $n -eq 1 ]; then s=" copy"; else s=" copy $n"; fi; t="$d"/${q(stem)}"$s"${q(ext)}; n=$((n+1)); done; cp -R -- "$f" "$t" || exit 1`,
    `printf %s "$t"`,
  ].join("\n");
  return `sh -c ${q(script)}`;
}
