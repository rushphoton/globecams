import type { Env } from "./types";

/**
 * The free-tier survival mechanism.
 *
 * Durable Object duration on the Workers Free plan is 13,000 GB-s/day. A DO is
 * billed at a 128 MB floor, so one room that never falls idle consumes
 * 0.128 * 86,400 = 11,059 GB-s — about 1.18 always-on rooms for a whole day.
 * Hibernation makes idle rooms free, so many quiet rooms are fine and two
 * permanently busy ones are not.
 *
 * Cap concurrently-open rooms, meter duration as it is spent, and degrade to
 * reactions-only at 80% of the daily budget rather than discovering the ceiling
 * as an outage.
 *
 * State lives in D1, NOT KV. The reaper runs every minute; at one KV write per
 * run that is 1,440 writes/day against a 1,000/day free ceiling — it would take
 * the whole site down by lunchtime. D1 allows 100,000 row writes/day free.
 * scripts/ci-guard.mjs enforces the KV side of this arithmetic.
 */
export const FREE_GB_S_PER_DAY = 13_000;
export const DO_MEM_GB = 0.128;
export const DEGRADE_AT = 0.8;
export const DEFAULT_ROOM_CAP = 3;

export interface Budget { day: string; gbs: number; roomCap: number; roomsOpen: number; degraded: boolean }

export async function getBudget(env: Env): Promise<Budget> {
  const day = new Date().toISOString().slice(0, 10);
  const r = await env.DB.prepare(
    `SELECT detail FROM ops_log WHERE kind='budget' AND detail LIKE ?1
      ORDER BY id DESC LIMIT 1`).bind(`${day}|%`).first<any>();
  const cap = await roomCap(env);
  if (!r) return { day, gbs: 0, roomCap: cap, roomsOpen: 0, degraded: false };
  const [, gbs, roomsOpen] = String(r.detail).split("|");
  const g = Number(gbs) || 0;
  return { day, gbs: g, roomCap: cap, roomsOpen: Number(roomsOpen) || 0,
           degraded: g >= FREE_GB_S_PER_DAY * DEGRADE_AT };
}

/** The room cap lives in KV so it can be lowered from a phone without a deploy.
 *  Read-only on the hot path: KV reads are 100,000/day free, writes are 1,000. */
export async function roomCap(env: Env): Promise<number> {
  const v = await env.KV.get("cfg:roomCap", { cacheTtl: 300 });
  // Number(null) is 0, not NaN. Without the null check a fresh deployment gets a
  // cap of zero and chat can never open — found by running it, not by testing it.
  if (v === null || v.trim() === "") return DEFAULT_ROOM_CAP;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_ROOM_CAP;
}

export async function spend(env: Env, activeSeconds: number, roomsOpen: number): Promise<Budget> {
  const b = await getBudget(env);
  b.gbs = Math.round((b.gbs + activeSeconds * DO_MEM_GB) * 10) / 10;
  b.roomsOpen = roomsOpen;
  b.degraded = b.gbs >= FREE_GB_S_PER_DAY * DEGRADE_AT;
  await env.DB.prepare(`INSERT INTO ops_log (kind,detail) VALUES ('budget',?1)`)
    .bind(`${b.day}|${b.gbs}|${b.roomsOpen}`).run();
  // keep the log from growing without bound
  await env.DB.prepare(
    `DELETE FROM ops_log WHERE kind='budget' AND id < (SELECT MAX(id)-8 FROM ops_log WHERE kind='budget')`).run();
  return b;
}

export function canOpenRoom(b: Budget): boolean {
  return !b.degraded && b.roomsOpen < b.roomCap;
}
