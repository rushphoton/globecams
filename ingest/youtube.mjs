#!/usr/bin/env node
/**
 * Tier A discovery.
 *
 * YouTube's own Terms of Service permit showing videos "through the embeddable
 * YouTube player", and the permission is self-policing: if an owner disables
 * embedding, `status.embeddable` is false and the player refuses to load. That
 * flag IS the licence, which is why this script drops anything where it is
 * false and records the check date on every row it emits.
 *
 * Quota: search.list costs 100 units and is capped at 100 calls/day;
 * videos.list costs 1 unit and takes 50 ids per call. The free allowance is
 * 10,000 units/day. Twenty discovery searches is 2,000 units, leaving the
 * polling budget in worker/cron intact.
 *
 *   YOUTUBE_API_KEY=... node ingest/youtube.mjs --out out/youtube.json
 */
import { writeFileSync, mkdirSync } from "node:fs";

const KEY = process.env.YOUTUBE_API_KEY;
if (!KEY) { console.error("set YOUTUBE_API_KEY"); process.exit(1); }
const out = (process.argv.find((a) => a.startsWith("--out=")) ?? "--out=out/youtube.json").slice(6);
const MAX_SEARCHES = Number(process.env.MAX_SEARCHES ?? 20);   // 2,000 quota units

const QUERIES = [
  "live webcam beach","live cam harbour","live webcam mountain","live cam city square",
  "live wildlife cam","live volcano cam","live ski resort cam","live airport cam",
  "live aurora cam","live surf cam","live bird cam","live safari cam","live port cam",
  "live lighthouse cam","live train station cam","live weather cam","live reef cam",
  "live castle cam","live lake cam","live desert cam",
];
const CATEGORY_OF = [
  [/beach|surf|reef/i, "beach"], [/mountain|alps|summit/i, "mountain"],
  [/harbour|harbor|port|marina|lighthouse/i, "harbour"], [/ski|snow|piste/i, "ski"],
  [/airport|runway|aviation/i, "airport"], [/volcano|eruption|crater/i, "volcano"],
  [/aurora|weather|storm|sky/i, "weather"], [/bird|safari|wildlife|zoo|bear|eagle/i, "wildlife"],
  [/traffic|highway|motorway/i, "traffic"], [/iss|space|earth from/i, "space"],
];

const api = async (path, params) => {
  const u = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  Object.entries({ ...params, key: KEY }).forEach(([k, v]) => u.searchParams.set(k, String(v)));
  const r = await fetch(u);
  if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
  return r.json();
};

const ids = new Set();
let used = 0;
for (const q of QUERIES.slice(0, MAX_SEARCHES)) {
  const j = await api("search", { part: "id", type: "video", eventType: "live",
                                  maxResults: 50, q, relevanceLanguage: "en" });
  used += 100;
  for (const it of j.items ?? []) if (it.id?.videoId) ids.add(it.id.videoId);
  process.stderr.write(`  ${q}: ${ids.size} unique so far (${used} units)\n`);
}

const today = new Date().toISOString().slice(0, 10);
const rows = [];
const all = [...ids];
for (let i = 0; i < all.length; i += 50) {
  const j = await api("videos", { part: "snippet,status,liveStreamingDetails,contentDetails",
                                  id: all.slice(i, i + 50).join(",") });
  used += 1;
  for (const v of j.items ?? []) {
    // The embed flag is the licence. No flag, no card.
    if (v.status?.embeddable !== true) continue;
    if (!v.liveStreamingDetails?.actualStartTime) continue;
    const hours = (Date.now() - Date.parse(v.liveStreamingDetails.actualStartTime)) / 3.6e6;
    if (hours < 20) continue;                       // a 24/7 camera, not a one-off broadcast
    const text = `${v.snippet.title} ${v.snippet.description ?? ""}`;
    const cat = CATEGORY_OF.find(([re]) => re.test(text))?.[1] ?? "city";
    rows.push({
      id: `yt-${v.id}`, tier: "A", name: v.snippet.title.slice(0, 90).trim(),
      country: "XX", country_name: "Unknown", continent: "Europe",
      lat: 0, lon: 0, tz_offset: 0, category: cat,
      youtube_id: v.id, poster_key: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
      rights_basis: "youtube_embed",
      licence_name: "YouTube ToS - embeddable player",
      licence_url: "https://www.youtube.com/static?template=terms",
      licence_seen_at: today,
      attribution: `Streamed on YouTube by ${v.snippet.channelTitle}`,
      takedown_state: "live",
      _needsGeo: true,        // country/lat/lon/tz require the manual pass, see below
    });
  }
}

mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, JSON.stringify(rows, null, 1));
console.error(`\n${rows.length} embeddable 24/7 cameras -> ${out}   (${used} quota units of 10,000)`);
console.error(`
NEXT, AND DO NOT SKIP IT: every row is marked _needsGeo. Country, coordinates and
timezone cannot be inferred from a YouTube title reliably enough to sort a map by,
and a mislabelled location is the fastest way to lose a first-time visitor. Run the
geo pass, then audit 50 random rows by hand - open them, watch ten seconds, check the
place matches. The gate is 48 of 50. This is the one acceptance test no code performs.`);
