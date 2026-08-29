#!/usr/bin/env node
/**
 * One-time Cloudflare provisioning, run from CI because the authoring machine
 * cannot reach api.cloudflare.com.
 *
 * Idempotent: it looks for each resource before creating it, so re-running is
 * safe and is in fact the recovery path if a later step fails. Writes the real
 * resource ids back into wrangler.toml, which CI then commits.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const DB = "globecams", KVNS = "STATS", BUCKET = "globecams-posters";
const sh = (args, quiet) => {
  try { return execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: quiet ? "pipe" : ["pipe","pipe","inherit"] }); }
  catch (e) { return (e.stdout ?? "") + (e.stderr ?? ""); }
};
const say = (s) => console.log(`  ${s}`);

/* ---- D1 ---------------------------------------------------------------- */
let dbId = null;
const dbList = sh(["d1", "list", "--json"], true);
try { dbId = (JSON.parse(dbList).find((d) => d.name === DB) ?? {}).uuid ?? null; } catch {}
if (!dbId) {
  say(`creating D1 database "${DB}"`);
  const out = sh(["d1", "create", DB], true);
  dbId = out.match(/database_id\s*=\s*"([0-9a-f-]{36})"/i)?.[1]
      ?? out.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)?.[1] ?? null;
  if (!dbId) { console.error(out); throw new Error("could not read the new D1 id"); }
} else say(`D1 "${DB}" already exists`);
say(`D1 id ${dbId}`);

/* ---- KV ---------------------------------------------------------------- */
let kvId = null;
const kvList = sh(["kv", "namespace", "list"], true);
try {
  const j = JSON.parse(kvList.slice(kvList.indexOf("[")));
  kvId = (j.find((n) => n.title === `${DB}-${KVNS}` || n.title.endsWith(KVNS)) ?? {}).id ?? null;
} catch {}
if (!kvId) {
  say(`creating KV namespace "${KVNS}"`);
  const out = sh(["kv", "namespace", "create", KVNS], true);
  kvId = out.match(/id\s*=\s*"([0-9a-f]{32})"/i)?.[1] ?? out.match(/\b([0-9a-f]{32})\b/)?.[1] ?? null;
  if (!kvId) { console.error(out); throw new Error("could not read the new KV id"); }
} else say(`KV "${KVNS}" already exists`);
say(`KV id ${kvId}`);

/* ---- R2 ---------------------------------------------------------------- */
const r2 = sh(["r2", "bucket", "list"], true);
if (!r2.includes(BUCKET)) { say(`creating R2 bucket "${BUCKET}"`); sh(["r2", "bucket", "create", BUCKET], true); }
else say(`R2 bucket "${BUCKET}" already exists`);

/* ---- patch wrangler.toml ------------------------------------------------ */
let t = readFileSync("wrangler.toml", "utf8");
const before = t;
t = t.replace(/database_id = "[^"]*"/, `database_id = "${dbId}"`);
t = t.replace(/(\[\[kv_namespaces\]\][\s\S]*?)id = "[^"]*"/, `$1id = "${kvId}"`);
if (t !== before) { writeFileSync("wrangler.toml", t); say("wrangler.toml updated"); }
else say("wrangler.toml already had the right ids");

if (process.env.GITHUB_OUTPUT)
  writeFileSync(process.env.GITHUB_OUTPUT, `changed=${t !== before}\n`, { flag: "a" });
console.log("\nbootstrap complete");
