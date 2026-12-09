#!/usr/bin/env node
/**
 * One-shot setup for the Drift ↔ Pickle relay on the user's own Cloudflare account:
 * D1 database → schema → deploy → OWNER_KEY secret. Safe to re-run; it keeps an
 * existing database and key (pass --rotate-key for a new owner key).
 *
 * Needs `npx wrangler login` first.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_NAME = "drift-pickle-relay";
const rotateKey = process.argv.includes("--rotate-key");
const bin = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");

function wrangler(args, input) {
  const r = spawnSync(bin, args, {
    cwd: root,
    input,
    encoding: "utf8",
    env: { ...process.env, CI: input === undefined ? process.env.CI : "1" },
  });
  if (r.status !== 0) {
    throw new Error(`wrangler ${args.join(" ")} failed:\n${r.stderr || r.stdout}`);
  }
  return `${r.stdout}\n${r.stderr}`;
}

function step(msg) {
  console.log(`\n▸ ${msg}`);
}

if (!existsSync(bin)) {
  step("Installing wrangler");
  execFileSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: root, stdio: "inherit" });
}

step("Checking Cloudflare login");
const who = wrangler(["whoami"]);
if (/not authenticated/i.test(who)) {
  console.error("Not logged in. Run: npx wrangler login (in services/pickle-relay)");
  process.exit(1);
}

step("D1 database");
function listDbs() {
  const out = wrangler(["d1", "list", "--json"]);
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  return start >= 0 && end > start ? JSON.parse(out.slice(start, end + 1)) : [];
}
let db = listDbs().find((d) => d.name === DB_NAME);
if (!db) {
  wrangler(["d1", "create", DB_NAME]);
  db = listDbs().find((d) => d.name === DB_NAME);
}
if (!db?.uuid) throw new Error("Could not find the D1 database id");
const toml = readFileSync(path.join(root, "wrangler.example.toml"), "utf8").replace("__DATABASE_ID__", db.uuid);
writeFileSync(path.join(root, "wrangler.toml"), toml);
console.log(`  ${DB_NAME} (${db.uuid})`);

step("Applying schema");
wrangler(["d1", "execute", DB_NAME, "--remote", "--file", "schema.sql", "--yes"]);

step("Deploying worker");
const deployOut = wrangler(["deploy"]);
const url = deployOut.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i)?.[0];
if (!url) throw new Error(`Deployed, but could not read the URL:\n${deployOut}`);

step("Owner key");
let ownerKey = null;
const secrets = wrangler(["secret", "list", "--format", "json"]);
const hasKey = /"OWNER_KEY"/.test(secrets);
if (!hasKey || rotateKey) {
  ownerKey = randomBytes(32).toString("hex");
  wrangler(["secret", "put", "OWNER_KEY"], ownerKey);
}

console.log("\n────────────────────────────────────────");
console.log(`Relay URL : ${url}`);
if (ownerKey) console.log(`Owner key : ${ownerKey}`);
else console.log("Owner key : unchanged (already set; use --rotate-key for a new one)");
console.log("Paste both into Drift → Agents tab (에이전트). Keep the owner key private.");
