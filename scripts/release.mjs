/**
 * Publish a Drift release without a broken window for auto-update.
 *
 *   GH_TOKEN=… npm run release            # mac + win
 *   GH_TOKEN=… npm run release -- mac     # one platform
 *
 * Why: `electron-builder --publish always` uploads dmg + zip in parallel; when
 * the GitHub release doesn't exist yet both try to create it, one gets 422
 * already_exists and the upload stops half way — while the release is already
 * public as "Latest" without latest-mac.yml, so installed apps hit 404.
 *
 * Flow: create a DRAFT release (electron-builder uploads into an existing
 * draft and never publishes it) → build/upload each platform → verify every
 * expected asset, filling gaps from apps/desktop/release → publish → confirm
 * the public update feeds serve the new version.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OWNER = "doob9p";
const REPO = "drift-app";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = path.join(root, "apps/desktop/release");
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) fail("GH_TOKEN is not set (e.g. GH_TOKEN=$(gh auth token --user doob9p)).");

const version = JSON.parse(
  readFileSync(path.join(root, "apps/desktop/package.json"), "utf8")
).version;
const tag = `v${version}`;
const args = process.argv.slice(2);
const platforms = args.length ? args : ["mac", "win"];
for (const p of platforms) {
  if (p !== "mac" && p !== "win") fail(`Unknown platform "${p}" (use mac / win).`);
}

const expected = {
  mac: {
    feed: "latest-mac.yml",
    files: [
      `Drift-${version}-mac-arm64.dmg`,
      `Drift-${version}-mac-arm64.dmg.blockmap`,
      `Drift-${version}-mac-arm64.zip`,
      `Drift-${version}-mac-arm64.zip.blockmap`,
    ],
  },
  win: {
    feed: "latest.yml",
    files: [
      `Drift-${version}-win-x64.exe`,
      `Drift-${version}-win-x64.exe.blockmap`,
      `Drift-${version}-win-x64.zip`,
    ],
  },
};

function fail(msg) {
  console.error(`\n✘ release: ${msg}`);
  process.exit(1);
}

function step(msg) {
  console.log(`\n▶ ${msg}`);
}

function git(...a) {
  const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) fail(`git ${a.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

async function gh(method, url, body, extraHeaders = {}) {
  const res = await fetch(url.startsWith("http") ? url : `${API}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}),
      ...extraHeaders,
    },
    body: body == null ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${method} ${url} → ${res.status} ${text.slice(0, 300)}`);
  }
  return res.status === 204 ? null : res.json();
}

async function findRelease() {
  for (let page = 1; page <= 3; page++) {
    const list = await gh("GET", `/releases?per_page=100&page=${page}`);
    const hit = list.find((r) => r.tag_name === tag || r.tag_name === version);
    if (hit) return hit;
    if (list.length < 100) break;
  }
  return null;
}

// ── 1. Preconditions: ship exactly what's committed and pushed ──
step(`Preparing ${tag} (${platforms.join(" + ")})`);
const dirty = git("status", "--porcelain")
  .split("\n")
  .filter(Boolean)
  .map((l) => l.slice(3))
  .filter((f) => !f.includes("dist-electron/") && f !== "pnpm-workspace.yaml");
if (dirty.length) {
  fail(`Uncommitted changes would be built into the app:\n  ${dirty.join("\n  ")}\nCommit or stash them first.`);
}
git("fetch", "--quiet", "origin", "main");
const head = git("rev-parse", "HEAD");
if (spawnSync("git", ["merge-base", "--is-ancestor", head, "origin/main"], { cwd: root }).status !== 0) {
  fail(`HEAD ${head.slice(0, 7)} is not on origin/main — push first.`);
}

// Nothing is drafted or uploaded from code that fails its checks.
for (const a of [["run", "typecheck"], ["test"]]) {
  step(`Checking: npm ${a.join(" ")}`);
  const r = spawnSync("npm", a, { cwd: root, stdio: "inherit" });
  if (r.status !== 0) fail(`npm ${a.join(" ")} failed — nothing was released.`);
}

// ── 2. Draft release (reuse an existing draft from a previous failed run) ──
let release = await findRelease();
if (release && !release.draft) {
  fail(`${tag} is already published. Bump the version, or finish it by hand.`);
}
if (!release) {
  step(`Creating draft release ${tag} @ ${head.slice(0, 7)}`);
  release = await gh("POST", "/releases", {
    tag_name: tag,
    target_commitish: head,
    name: version,
    draft: true,
  });
} else {
  step(`Reusing draft release ${tag}`);
}

// ── 3. Build + upload into the draft ──
for (const p of platforms) {
  step(`Building and uploading ${p}`);
  const r = spawnSync("npm", ["run", `release:${p}`], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, GH_TOKEN: token },
  });
  // A 422 race can fail the run after the build — gaps are filled below.
  if (r.status !== 0) console.warn(`  (release:${p} exited ${r.status}; checking assets)`);
}

// ── 4. Verify assets, upload anything missing from the local build ──
step("Verifying assets");
const assets = new Map(
  (await gh("GET", `/releases/${release.id}/assets?per_page=100`)).map((a) => [a.name, a])
);
const uploadBase = release.upload_url.replace(/\{.*$/, "");
for (const p of platforms) {
  const { feed, files } = expected[p];
  for (const name of [...files, feed]) {
    const local = path.join(releaseDir, name);
    const remote = assets.get(name);
    if (remote && remote.state === "uploaded" && (!existsSync(local) || name === feed || remote.size === statSync(local).size)) {
      console.log(`  ✓ ${name}`);
      continue;
    }
    if (!existsSync(local)) fail(`${name} missing on GitHub and not built locally (${local}).`);
    if (name === feed) {
      const firstLine = readFileSync(local, "utf8").split("\n")[0].trim();
      if (firstLine !== `version: ${version}`) {
        fail(`Local ${feed} is "${firstLine}", not ${version} — the ${p} build didn't finish. Draft kept; rerun after fixing.`);
      }
    }
    if (remote) await gh("DELETE", `/releases/assets/${remote.id}`);
    console.log(`  ↑ uploading ${name}`);
    await gh(
      "POST",
      `${uploadBase}?name=${encodeURIComponent(name)}`,
      new Uint8Array(readFileSync(local)),
      { "Content-Type": "application/octet-stream" }
    );
  }
}

// ── 5. Publish ──
step(`Publishing ${tag}`);
await gh("PATCH", `/releases/${release.id}`, { draft: false, make_latest: "true" });

// ── 6. Confirm the update feeds installed apps read ──
step("Checking public update feeds");
for (const p of platforms) {
  const url = `https://github.com/${OWNER}/${REPO}/releases/latest/download/${expected[p].feed}`;
  let ok = false;
  // Freshly published assets can 404 publicly for ~20s.
  for (let i = 0; i < 12 && !ok; i++) {
    const res = await fetch(url, { redirect: "follow" });
    const first = res.ok ? (await res.text()).split("\n")[0].trim() : "";
    ok = first === `version: ${version}`;
    if (!ok) await new Promise((r) => setTimeout(r, 5000));
  }
  if (!ok) fail(`${expected[p].feed} does not serve ${version} yet: ${url}`);
  console.log(`  ✓ ${expected[p].feed} → ${version}`);
}

console.log(`\n✔ ${tag} released: https://github.com/${OWNER}/${REPO}/releases/tag/${tag}`);
