#!/usr/bin/env node
/**
 * Loads a catalogue JSON file into D1 through wrangler.
 *   node db/seed/load.mjs --local            # demo catalogue, local dev only
 *   node db/seed/load.mjs --remote --file=out/youtube.json
 *
 * The demo catalogue exists so the site runs before any API key exists. Every
 * demo row is stamped with an unverified licence name, and scripts/ci-guard.mjs
 * refuses to deploy while any live camera still carries it — the demo cannot
 * reach production by accident.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const file = (args.find((a) => a.startsWith("--file=")) ?? "--file=db/seed/demo.json").slice(7);
const rows = JSON.parse(readFileSync(file, "utf8"));

const q = (v) => v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`;
const COLS = ["id","tier","name","country","country_name","continent","lat","lon","tz_offset",
  "category","youtube_id","stream_url","embed_html","external_url","poster_key","rights_basis",
  "licence_name","licence_url","licence_seen_at","attribution","takedown_state"];

const stmts = rows.map((r) =>
  `INSERT INTO cameras (${COLS.join(",")}) VALUES (${COLS.map((c) =>
    typeof r[c] === "number" ? r[c] : q(r[c] ?? null)).join(",")})
   ON CONFLICT(id) DO UPDATE SET
     name=excluded.name, stream_url=excluded.stream_url, youtube_id=excluded.youtube_id,
     poster_key=excluded.poster_key, licence_name=excluded.licence_name,
     licence_url=excluded.licence_url, licence_seen_at=excluded.licence_seen_at,
     attribution=excluded.attribution;`);

const sql = "PRAGMA foreign_keys=ON;\n" + stmts.join("\n");
writeFileSync("/tmp/gc-seed.sql", sql);
console.log(`loading ${rows.length} cameras from ${file} into ${remote ? "remote" : "local"} D1`);
execFileSync("npx", ["wrangler", "d1", "execute", "globecams",
  remote ? "--remote" : "--local", "--file=/tmp/gc-seed.sql"], { stdio: "inherit" });
console.log("done");
