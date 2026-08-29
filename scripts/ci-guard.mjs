#!/usr/bin/env node
/**
 * The gates that cannot be unit tests, because what they check is the *absence*
 * of a mistake anywhere in the tree. Each one exists because a specific, cheap,
 * plausible future edit would otherwise cost real money or real liability.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const walk = (d, out = []) => {
  for (const e of readdirSync(d)) {
    if (["node_modules", "dist", ".git", ".wrangler"].includes(e)) continue;
    const p = join(d, e);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
};
const files = walk(".")
  .filter((f) => [".ts", ".tsx", ".js", ".mjs", ".sql"].includes(extname(f)))
  .filter((f) => !f.includes("ci-guard"));            // the guard quotes the patterns it hunts
const read = (f) => readFileSync(f, "utf8");
/** Comments describe the mistake; only real code commits it. */
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
let failed = 0;
const check = (name, bad, why) => {
  const hits = bad();
  if (hits.length) {
    failed++;
    console.error(`\n  FAIL  ${name}\n        ${why}`);
    hits.slice(0, 8).forEach((h) => console.error(`          ${h}`));
  } else console.log(`  PASS  ${name}`);
};

// 1. Hibernation. One accidental ws.accept() silently disables it and turns an
//    $8/month bill into a $500 one with no error message anywhere.
check("websocket hibernation is not disabled",
  () => files.filter((f) => /\bws\.accept\s*\(|\bserver\.accept\s*\(/.test(code(f)))
             .map((f) => `${f}: uses .accept() — must be ctx.acceptWebSocket()`),
  "Durable Object sockets must be accepted with ctx.acceptWebSocket().");

// 2. Privacy. Nothing that identifies where a visitor is may reach the database.
const PII = /cf-ipcountry|cf\.latitude|cf\.longitude|x-real-ip|x-forwarded-for|CF-Connecting-IP/i;
check("no visitor location or IP reaches persistence",
  () => files.filter((f) => (f.startsWith("db/") || f.includes("/migrations/")) && PII.test(code(f)))
             .map((f) => `${f}: references a visitor-location identifier`),
  "Geo is read at the edge and discarded. It must never appear under db/.");

// 3. The licensing constraints must stay in the schema.
check("licensing constraints are still in the schema", () => {
  const s = read("db/schema.sql");
  const need = [
    "tier != 'D' OR poster_key   IS NULL",
    "tier != 'D' OR external_url IS NOT NULL",
    "tier != 'A' OR youtube_id   IS NOT NULL",
    "tier != 'A' OR rights_basis = 'youtube_embed'",
    "length(attribution) > 0",
  ];
  return need.filter((n) => !s.includes(n)).map((n) => `missing CHECK: ${n}`);
}, "Section 1 of the build plan is enforced by these CHECKs, not by convention.");

// 4. No overlay may be placed in front of a YouTube player, and no second
//    autoplaying player may exist. Both are YouTube Required Minimum
//    Functionality rules and both are contract breaches, not bugs.
check("no absolutely-positioned overlay inside a youtube player wrapper",
  () => files.filter((f) => f.startsWith("web/") &&
        /class(Name)?=["'][^"']*yt-frame[^"']*["'][\s\S]{0,400}position:\s*absolute/.test(read(f)))
        .map((f) => `${f}: overlay inside .yt-frame`),
  "Chrome sits outside the iframe box. Never over it.");

// 5. Secrets.
check("no secret literals committed",
  () => files.filter((f) => /AIza[0-9A-Za-z_\-]{30,}|sk-[A-Za-z0-9]{32,}/.test(read(f)))
             .map((f) => `${f}: looks like a committed API key`),
  "Keys go in wrangler secrets, never in the tree.");

// 6. KV write budget. The free plan allows 1,000 KV writes/day; the cron
//    cadence in wrangler.toml is what spends them.
check("cron cadence stays inside the 1,000 KV writes/day free ceiling", () => {
  const declared = JSON.parse(read("worker/cron/kv-writes.json"));
  const crons = [...read("wrangler.toml").matchAll(/^\s*"([^"]+)",?\s*(?:#.*)?$/gm)]
    .map((m) => m[1]).filter((c) => c.split(" ").length === 5);
  const runsPerDay = (c) => {
    const [min, hr] = c.split(" ");
    if (min === "*") return 1440;
    if (min.startsWith("*/")) return 1440 / Number(min.slice(2));
    return hr === "*" ? 24 : 1;
  };
  const problems = [];
  let total = 0;
  for (const c of crons) {
    if (!(c in declared)) { problems.push(`cron ${c} is not declared in worker/cron/kv-writes.json`); continue; }
    total += runsPerDay(c) * declared[c];
  }
  if (total > 1000) problems.push(`declared crons spend ${total} KV writes/day against a 1,000/day free ceiling`);
  else console.log(`        (declared KV writes/day: ${total} of 1,000)`);
  return problems;
}, "Add a KV put to a job and you must bump worker/cron/kv-writes.json.");

check("the demo catalogue cannot reach production", () => {
  const demo = JSON.parse(read("db/seed/demo.json"));
  const stamp = "DEMO - unverified, replace before launch";
  const bad = demo.filter((r) => r.licence_name !== stamp)
                  .map((r) => `${r.id}: demo row is not stamped unverified`);
  // and every tier-D row must have no poster, belt and braces alongside the CHECK
  bad.push(...demo.filter((r) => r.tier === "D" && r.poster_key)
                  .map((r) => `${r.id}: tier D row carries a poster`));
  return bad;
}, "Demo rows carry an unverified licence stamp; deploy refuses them at runtime.");

console.log();
if (failed) { console.error(`${failed} guard(s) failed\n`); process.exit(1); }
console.log("all guards passed\n");
