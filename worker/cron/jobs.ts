import type { Env, CamPublic, CamStat, Snapshot } from "../lib/types";
import { zscore, isAlert, updateBaseline, slotOf, SLOTS } from "../lib/zscore";
import { getBudget, spend } from "../lib/budget";

/* Baselines live in one packed Float32Array in KV, not in a history table.
 * 2,400 tier-A cameras x 24 slots x 2 floats x 4 bytes = 460 KB, one KV write
 * per hour = 24/day against the 1,000/day free write ceiling. The build plan's
 * 168-slot hour-of-week version needs a D1 history table writing ~864,000
 * rows/day, which is 8.6x the free ceiling on its own. */
const BASE_KEY = "baseline:v1";
const INDEX_KEY = "baseline:index";
const SNAP_KEY = "snapshot:v1";

type Index = Record<string, number>;   // camera id -> row offset

async function loadBaseline(env: Env): Promise<{ buf: Float32Array; idx: Index }> {
  const [raw, idx] = await Promise.all([
    env.KV.get(BASE_KEY, "arrayBuffer"),
    env.KV.get<Index>(INDEX_KEY, "json"),
  ]);
  return { buf: raw ? new Float32Array(raw) : new Float32Array(0), idx: idx ?? {} };
}

function slotAt(buf: Float32Array, idx: Index, id: string, slot: number): [number, number] {
  const row = idx[id];
  if (row === undefined) return [0, 0];
  const o = row * SLOTS * 2 + slot * 2;
  return [buf[o] ?? 0, buf[o + 1] ?? 0];
}

/** YouTube Data API v3: videos.list?part=liveStreamingDetails is 1 quota unit
 *  per call and takes up to 50 ids, with an API key and no OAuth. Budget:
 *  top 200 every 5 min (1,152/day) + tail every 15 min (see wrangler crons)
 *  + discovery, all inside the free 10,000 units/day. */
async function fetchViewers(env: Env, ytIds: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  if (!env.YOUTUBE_API_KEY) return out;
  for (let i = 0; i < ytIds.length; i += 50) {
    const batch = ytIds.slice(i, i + 50);
    const u = new URL("https://www.googleapis.com/youtube/v3/videos");
    u.searchParams.set("part", "liveStreamingDetails");
    u.searchParams.set("id", batch.join(","));
    u.searchParams.set("key", env.YOUTUBE_API_KEY);
    try {
      const r = await fetch(u, { cf: { cacheTtl: 60 } });
      if (!r.ok) continue;
      const j = await r.json<{ items?: { id: string; liveStreamingDetails?: { concurrentViewers?: string } }[] }>();
      for (const id of batch) out.set(id, null);
      for (const it of j.items ?? []) {
        const cv = it.liveStreamingDetails?.concurrentViewers;
        out.set(it.id, cv === undefined ? null : Number(cv));
      }
    } catch { /* leave unset; the previous snapshot value survives */ }
  }
  return out;
}

/** Rebuild the whole public snapshot. One KV write per run. The browser fetches
 *  this once through a 60-second edge cache, so the catalogue costs the Worker
 *  almost nothing to serve. */
export async function poll(env: Env, scope: "hot" | "tail") {
  // A camera whose licence has not actually been read never reaches the public
  // snapshot. The demo catalogue is stamped so that it fails this test.
  // A camera whose licence has not actually been read never reaches the public
  // snapshot. Demo rows are stamped so they fail this test; ALLOW_DEMO is set
  // only in .dev.vars, which is gitignored and never deployed.
  const demoOk = env.ALLOW_DEMO === "1";
  const cams = await env.DB.prepare(
    `SELECT id,tier,name,country,country_name,continent,lat,lon,tz_offset,category,
            youtube_id,stream_url,external_url,poster_key,attribution
       FROM cameras
      WHERE takedown_state='live'
        AND length(attribution) > 0
        AND (?1 = 1 OR licence_name NOT LIKE 'DEMO%')`).bind(demoOk ? 1 : 0).all<any>();

  const prev = (await env.KV.get<Snapshot>(SNAP_KEY, "json")) ?? null;
  const { buf, idx } = await loadBaseline(env);

  const tierA = cams.results.filter((c) => c.tier === "A" && c.youtube_id);
  const ranked = tierA.sort((a, b) => (prev?.stats[b.id]?.v ?? 0) - (prev?.stats[a.id]?.v ?? 0));
  const target = scope === "hot" ? ranked.slice(0, 200) : ranked.slice(200);
  const live = await fetchViewers(env, target.map((c) => c.youtube_id));

  const stats: Record<string, CamStat> = { ...(prev?.stats ?? {}) };
  const alerts: Snapshot["alerts"] = [];

  for (const c of cams.results) {
    if (c.tier === "D") { stats[c.id] = { v: null, s: null, z: 0, live: 1 }; continue; }
    // Liveness and audience are different facts. Only tier A has an external
    // viewer count; a tier-B camera with no number is not offline, it is simply
    // a camera nobody publishes a count for. Conflating the two made every
    // open-licence camera render as dead.
    if (c.tier !== "A") { stats[c.id] = { v: null, s: "int", z: 0, live: 1 }; continue; }
    const fresh = live.get(c.youtube_id);
    const v = fresh !== undefined ? fresh : (stats[c.id]?.v ?? null);
    if (v === null) { stats[c.id] = { v: null, s: "yt", z: 0, live: 0 }; continue; }
    const [mu, varr] = slotAt(buf, idx, c.id, slotOf(c.tz_offset));
    const z = mu > 0 ? zscore(v, mu, Math.sqrt(Math.max(varr, 0))) : 0;
    stats[c.id] = { v, s: "yt", z: Math.round(z * 10) / 10, live: 1 };
    if (isAlert(z, v)) alerts.push({ id: c.id, z: Math.round(z * 10) / 10, v, mu: Math.round(mu) });
  }

  const roomRows = await env.DB.prepare(`SELECT camera_id,state FROM rooms WHERE state != 'closed'`).all<any>();
  const rooms: Snapshot["rooms"] = {};
  for (const r of roomRows.results) rooms[r.camera_id] = r.state;
  const b = await getBudget(env);

  const snap: Snapshot = {
    gen: new Date().toISOString(),
    cams: cams.results.map((c): CamPublic => ({
      id: c.id, t: c.tier, n: c.name, cc: c.country, cn: c.country_name, co: c.continent,
      la: c.lat, lo: c.lon, tz: c.tz_offset, ca: c.category,
      yt: c.youtube_id ?? undefined, su: c.stream_url ?? undefined,
      xu: c.external_url ?? undefined, pk: c.poster_key ?? undefined, at: c.attribution,
    })),
    stats,
    alerts: alerts.sort((x, y) => y.z - x.z).slice(0, 8),
    rooms,
    budget: { roomsOpen: b.roomsOpen, roomCap: b.roomCap, degraded: b.degraded },
  };
  await env.KV.put(SNAP_KEY, JSON.stringify(snap));
}

/** Hourly: fold the current observation into each camera's EWMA baseline for
 *  this slot. O(1) per camera, no history table, one KV write. */
export async function baseline(env: Env) {
  const snap = await env.KV.get<Snapshot>(SNAP_KEY, "json");
  if (!snap) return;
  const withViewers = snap.cams.filter((c) => snap.stats[c.id]?.v != null);
  const { buf: old, idx: oldIdx } = await loadBaseline(env);

  const idx: Index = {};
  withViewers.forEach((c, i) => (idx[c.id] = i));
  const buf = new Float32Array(withViewers.length * SLOTS * 2);
  // carry existing rows forward
  for (const c of withViewers) {
    const from = oldIdx[c.id], to = idx[c.id]!;
    if (from === undefined) continue;
    buf.set(old.subarray(from * SLOTS * 2, (from + 1) * SLOTS * 2), to * SLOTS * 2);
  }
  for (const c of withViewers) {
    const v = snap.stats[c.id]!.v!;
    const s = slotOf(c.tz), o = idx[c.id]! * SLOTS * 2 + s * 2;
    const [mu, varr] = updateBaseline(buf[o] ?? 0, buf[o + 1] ?? 0, v);
    buf[o] = mu; buf[o + 1] = varr;
  }
  await env.KV.put(BASE_KEY, buf.buffer as ArrayBuffer);
  await env.KV.put(INDEX_KEY, JSON.stringify(idx));
}

/** Every minute: close idle rooms, enforce the cap, meter the duration budget.
 *  This job is what protects the bill. */
export async function reap(env: Env) {
  const open = await env.DB.prepare(
    `SELECT camera_id, state, last_msg_at FROM rooms WHERE state != 'closed'
      ORDER BY last_msg_at ASC`).all<any>();
  const cutoff = Date.now() - 15 * 60_000;
  let survivors = 0;
  const b = await getBudget(env);

  for (const r of open.results) {
    const idle = !r.last_msg_at || Date.parse(r.last_msg_at + "Z") < cutoff;
    const overCap = survivors >= b.roomCap;
    if (idle || overCap || b.degraded) {
      await env.DB.prepare(`UPDATE rooms SET state='closed' WHERE camera_id=?1`).bind(r.camera_id).run();
      const id = env.ROOM.idFromName(`${r.camera_id}:0`);
      await env.ROOM.get(id).fetch("https://do/admin", {
        method: "POST", body: JSON.stringify({ action: "close" }),
      }).catch(() => {});
      await env.DB.prepare(`INSERT INTO ops_log (kind,detail) VALUES ('room_closed',?1)`)
        .bind(`${r.camera_id} idle=${idle} overCap=${overCap} degraded=${b.degraded}`).run();
    } else survivors++;
  }
  await spend(env, survivors * 60, survivors);
}
