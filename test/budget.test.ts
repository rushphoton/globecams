import { describe, it, expect } from "vitest";
import { FREE_GB_S_PER_DAY, DO_MEM_GB, DEGRADE_AT, DEFAULT_ROOM_CAP, canOpenRoom, roomCap } from "../worker/lib/budget";

/* The arithmetic the whole free-tier claim rests on. If Cloudflare changes a
 * rate, this test is where it should break first. */
describe("free-tier duration budget", () => {
  const alwaysOnPerDay = DO_MEM_GB * 86_400;
  it("one always-on room costs 11,059 GB-s/day", () =>
    expect(Math.round(alwaysOnPerDay)).toBe(11059));
  it("the free daily allowance is about 1.18 always-on rooms", () =>
    expect(FREE_GB_S_PER_DAY / alwaysOnPerDay).toBeCloseTo(1.18, 2));
  it("degrades before the ceiling, not at it", () =>
    expect(FREE_GB_S_PER_DAY * DEGRADE_AT).toBeLessThan(FREE_GB_S_PER_DAY));
  it("refuses to open a room once degraded", () =>
    expect(canOpenRoom({ day: "d", gbs: 12000, roomCap: 3, roomsOpen: 0, degraded: true })).toBe(false));
  it("refuses to open past the cap", () =>
    expect(canOpenRoom({ day: "d", gbs: 0, roomCap: 3, roomsOpen: 3, degraded: false })).toBe(false));
  it("opens when there is room and budget", () =>
    expect(canOpenRoom({ day: "d", gbs: 0, roomCap: 3, roomsOpen: 1, degraded: false })).toBe(true));
});

describe("roomCap reads the override safely", () => {
  const fake = (v: string | null) => ({ KV: { get: async () => v } } as any);
  it("an unset key means the default, not zero", async () =>
    expect(await roomCap(fake(null))).toBe(DEFAULT_ROOM_CAP));
  it("an empty string means the default, not zero", async () =>
    expect(await roomCap(fake("  "))).toBe(DEFAULT_ROOM_CAP));
  it("garbage means the default, not zero", async () =>
    expect(await roomCap(fake("lots"))).toBe(DEFAULT_ROOM_CAP));
  it("an explicit 0 is honoured — that is the kill switch", async () =>
    expect(await roomCap(fake("0"))).toBe(0));
  it("an explicit number is honoured", async () =>
    expect(await roomCap(fake("7"))).toBe(7));
});
