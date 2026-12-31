/**
 * What a paired phone may look at to check an agent's work: the changes and files
 * of that card's project, read only. Secrets and anything outside are refused.
 */
import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RemoteChanges, RemoteDiff, RemoteFile } from "../../src/shared/remote-core";
import { readChangeDiff, readChanges } from "../git-changes";
import { decodeText } from "../text-encoding";

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 300;

const SECRET_NAME =
  /^\.env|\.(pem|key|p12|pfx|keystore|jks|mobileprovision)$|^id_(rsa|dsa|ecdsa|ed25519)|^\.(npmrc|netrc|pypirc)$|(credential|secret)s?[^/]*\.(json|ya?ml|toml|ini|txt)$|\.tfstate/i;

/** `rel` is "/"-separated and inside the project. */
export function isPrivatePath(rel: string): boolean {
  const parts = rel.split("/");
  const name = parts.at(-1) ?? "";
  // Hidden folders and files hold tokens and history; CI files are the exception.
  return SECRET_NAME.test(name) || parts.some((p) => p.startsWith(".") && p !== ".github" && p !== ".gitignore");
}

/** null: outside `root` once links are followed. */
async function within(root: string, target: string): Promise<{ file: string; rel: string } | null> {
  try {
    const top = await realpath(root);
    const file = await realpath(path.resolve(top, target));
    const rel = path.relative(top, file);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return { file, rel: rel.split(path.sep).join("/") };
  } catch {
    return null;
  }
}

/** Tracked and new files, without what .gitignore hides. */
function projectFiles(root: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", root, "ls-files", "-z", "-co", "--exclude-standard"],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, out) => resolve(err ? [] : String(out).split("\0").filter(Boolean))
    );
  });
}

export async function reviewChanges(cwd: string): Promise<RemoteChanges> {
  const changes = await readChanges(cwd);
  if (!changes.repo) return { repo: false };
  return {
    repo: true,
    branch: changes.branch,
    files: changes.files.slice(0, MAX_FILES).map((f) => ({
      path: f.path,
      status: f.conflict ? "!" : (f.unstaged?.status ?? f.staged?.status ?? "M"),
      add: (f.staged?.add ?? 0) + (f.unstaged?.add ?? 0),
      del: (f.staged?.del ?? 0) + (f.unstaged?.del ?? 0),
    })),
  };
}

/** Only for a path that is in the change list, so a phone cannot name anything else. */
export async function reviewDiff(cwd: string, file: string): Promise<RemoteDiff | { error: "no_file" | "private" }> {
  const changes = await readChanges(cwd);
  if (!changes.repo) return { error: "no_file" };
  const found = changes.files.find((f) => f.path === file);
  if (!found) return { error: "no_file" };
  if (isPrivatePath(found.path) || (found.oldPath && isPrivatePath(found.oldPath))) return { error: "private" };
  const sides = [
    ...(found.staged ? [readChangeDiff(changes.root, file, "staged", false)] : []),
    ...(found.unstaged || found.conflict
      ? [readChangeDiff(changes.root, file, "unstaged", found.unstaged?.status === "U")]
      : []),
  ];
  const diffs = await Promise.all(sides);
  return {
    diff: diffs.map((d) => ("diff" in d ? d.diff : "")).join(""),
    truncated: diffs.some((d) => "truncated" in d && d.truncated),
  };
}

/** `ref` as an agent writes it: relative to its folder or the repository, absolute, or a bare file name. */
export async function reviewFile(
  cwd: string,
  ref: string
): Promise<RemoteFile | { error: "no_file" | "private" | "too_big" | "binary" }> {
  if (!ref || ref.includes("\0")) return { error: "no_file" };
  const repo = await readChanges(cwd);
  const root = repo.repo ? repo.root : cwd;
  let at = (await within(root, path.resolve(cwd, ref))) ?? (await within(root, ref));
  if (!at && !path.isAbsolute(ref) && repo.repo) {
    const matches = (await projectFiles(root)).filter((f) => f === ref || f.endsWith(`/${ref}`));
    // Two files of that name: guessing would show the wrong one.
    if (matches.length === 1) at = await within(root, matches[0]!);
  }
  if (!at) return { error: "no_file" };
  if (isPrivatePath(at.rel)) return { error: "private" };
  try {
    const info = await stat(at.file);
    if (!info.isFile()) return { error: "no_file" };
    if (info.size > MAX_FILE_BYTES) return { error: "too_big" };
    const decoded = decodeText(await readFile(at.file));
    return "binary" in decoded ? { error: "binary" } : { path: at.rel, text: decoded.text };
  } catch {
    return { error: "no_file" };
  }
}
