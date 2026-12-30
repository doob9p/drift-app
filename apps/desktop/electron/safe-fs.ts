/** File operations that must not destroy data: rename, copy and remote save. */
import { lstat, rename, stat } from "node:fs/promises";
import path from "node:path";

/** Names that differ only in letter case (or Unicode form). */
function sameName(a: string, b: string): boolean {
  return a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
}

/** Whether both paths lead to the same file (symlinks followed). */
export async function isSameFile(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    stat(a, { bigint: true }).catch(() => null),
    stat(b, { bigint: true }).catch(() => null),
  ]);
  return !!x && !!y && x.dev === y.dev && x.ino === y.ino;
}

/** `rename` that refuses to replace another file. Case-only renames still work. */
export async function renameNoClobber(from: string, to: string): Promise<void> {
  const [a, b] = await Promise.all([
    lstat(from, { bigint: true }),
    lstat(to, { bigint: true }).catch(() => null),
  ]);
  if (b && !(a.dev === b.dev && a.ino === b.ino && sameName(path.resolve(from), path.resolve(to)))) {
    throw new Error(`Already exists: ${path.basename(to)}`);
  }
  await rename(from, to);
}

const q = (value: string) => `'${value.replace(/'/g, `'\"'\"'`)}'`;

/** Exit code of `remoteRenameCommand` when the target is taken. */
export const RENAME_TARGET_EXISTS = 17;

export function remoteRenameCommand(from: string, to: string): string {
  const caseOnly = sameName(from, to) ? `[ ${q(from)} -ef ${q(to)} ]` : "false";
  const script =
    `if { [ -e ${q(to)} ] || [ -L ${q(to)} ]; } && ! ${caseOnly}; then exit ${RENAME_TARGET_EXISTS}; fi; ` +
    `mv -- ${q(from)} ${q(to)}`;
  return `sh -c ${q(script)}`;
}

/**
 * Save base64 from stdin to `target`: decode into a temp file, check its size,
 * then move it over. Symlinks are followed and the mode is kept. A file we do
 * not own, or one in a read-only folder, is overwritten in place (after the
 * decode succeeded) so its owner stays the same.
 */
export function remoteWriteCommand(target: string, bytes: number): string {
  const script = [
    `f=${q(target.startsWith("-") ? `./${target}` : target)}`,
    `n=0`,
    `while [ -L "$f" ] && [ $n -lt 16 ]; do l=$(readlink "$f") || exit 1; case $l in /*) f=$l ;; *) f=$(dirname "$f")/$l ;; esac; n=$((n+1)); done`,
    `[ -d "$f" ] && { echo "is a directory" >&2; exit 1; }`,
    `t=$(dirname "$f")/.drift-save.$$`,
    `inplace=`,
    `if [ -e "$f" ] && [ ! -O "$f" ]; then inplace=1; elif [ -e "$f" ]; then cp -p "$f" "$t" 2>/dev/null || inplace=1; else (: > "$t") 2>/dev/null || inplace=1; fi`,
    `if [ -n "$inplace" ]; then t=$(mktemp) || exit 1; fi`,
    `trap 'rm -f "$t"' EXIT`,
    `(base64 -d 2>/dev/null || base64 -D) > "$t" || exit 1`,
    `[ $(wc -c < "$t") -eq ${bytes} ] || { echo "incomplete write" >&2; exit 1; }`,
    `if [ -n "$inplace" ]; then cat "$t" > "$f"; else mv -f "$t" "$f"; fi`,
  ].join("\n");
  return `sh -c ${q(script)}`;
}

const exists = (p: string) => lstat(p).then(() => true, () => false);

/** Names that copying `sources` into `destDir` would overwrite. */
export async function localCopyConflicts(sources: string[], destDir: string): Promise<string[]> {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const src of sources) {
    const name = path.basename(src);
    if (!name || name === "." || name === "..") continue;
    const dest = path.join(destDir, name);
    // Two sources with one name: the second would replace the first.
    if (seen.has(name) || ((await exists(dest)) && !(await isSameFile(src, dest)))) out.add(name);
    seen.add(name);
  }
  return [...out];
}

/** Names that downloading `remotePaths` into `localDir` would overwrite. */
export async function downloadConflicts(remotePaths: string[], localDir: string): Promise<string[]> {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const remote of remotePaths) {
    const name = path.posix.basename(remote);
    if (!name || name === "." || name === "..") continue;
    if (seen.has(name) || (await exists(path.join(localDir, name)))) out.add(name);
    seen.add(name);
  }
  return [...out];
}

/** Prints the index of every name that already exists in the remote folder. */
export function remoteExistingCommand(dir: string, names: string[]): string {
  const home = dir === "~" || dir.startsWith("~/");
  const d = home ? `"$HOME"${q(dir.slice(1))}` : q(dir);
  const script =
    `d=${d}; i=0; for n in ${names.map(q).join(" ")}; do ` +
    `if [ -e "$d/$n" ] || [ -L "$d/$n" ]; then echo $i; fi; i=$((i+1)); done`;
  return `sh -c ${q(script)}`;
}
