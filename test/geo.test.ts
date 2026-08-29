import { describe, it, expect } from "vitest";
import { countryOf, isBlocked, haversineKm } from "../worker/lib/geo";

describe("geo", () => {
  it("reads the country from the edge header and nothing else", () => {
    const r = new Request("https://x/", { headers: { "cf-ipcountry": "cn" } });
    expect(countryOf(r)).toBe("CN");
  });
  it("falls back to XX rather than guessing", () => {
    expect(countryOf(new Request("https://x/"))).toBe("XX");
  });
  it("blocks the UK and nowhere else", () => {
    expect(isBlocked("GB")).toBe(true);
    ["US", "DE", "CN", "IE", "AU"].forEach((cc) => expect(isBlocked(cc)).toBe(false));
  });
  it("measures distance sanely", () => {
    expect(haversineKm(39.9, 116.4, 39.9, 116.4)).toBeCloseTo(0, 5);
    expect(haversineKm(39.9, 116.4, 35.68, 139.69)).toBeGreaterThan(2000);
    expect(haversineKm(39.9, 116.4, 35.68, 139.69)).toBeLessThan(2300);
  });
});
