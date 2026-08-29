import { describe, it, expect } from "vitest";
import { zscore, isAlert, updateBaseline, slotOf } from "../worker/lib/zscore";

describe("zscore — the four rows from section 4.4 of the build plan", () => {
  const cases = [
    { name: "Times Square: famous but not newsworthy", v: 5120, mu: 5000, sd: 400,  z: 0.3,  alert: false },
    { name: "Reykjavik volcano: the event the product exists for", v: 900, mu: 40, sd: 12, z: 71.7, alert: true },
    { name: "Rural crossroads: statistically huge, humanly dull", v: 30, mu: 3, sd: 1, z: 5.4, alert: false },
    { name: "Stable harbour: sigma is zero and must not divide", v: 210, mu: 200, sd: 0, z: 0.7, alert: false },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const z = zscore(c.v, c.mu, c.sd);
      expect(z).toBeCloseTo(c.z, 1);
      expect(Number.isFinite(z)).toBe(true);
      expect(isAlert(z, c.v)).toBe(c.alert);
    });
  }
  it("never returns Infinity when sigma is zero and mu is zero", () => {
    expect(Number.isFinite(zscore(100, 0, 0))).toBe(true);
  });
  it("the absolute floor suppresses the long tail", () => {
    expect(isAlert(50, 149)).toBe(false);
    expect(isAlert(50, 150)).toBe(true);
  });
});

describe("EWMA baseline", () => {
  it("cold-starts on the first observation instead of claiming a mean of zero", () => {
    const [mu, varr] = updateBaseline(0, 0, 500);
    expect(mu).toBe(500);
    expect(varr).toBeGreaterThan(0);
  });
  it("converges toward a stable series and shrinks its variance", () => {
    let mu = 0, varr = 0;
    for (let i = 0; i < 200; i++) [mu, varr] = updateBaseline(mu, varr, 1000);
    expect(mu).toBeCloseTo(1000, 0);
    expect(Math.sqrt(varr)).toBeLessThan(60);
  });
  it("a converged camera flags a genuine spike", () => {
    let mu = 0, varr = 0;
    for (let i = 0; i < 200; i++) [mu, varr] = updateBaseline(mu, varr, 40 + (i % 5));
    expect(isAlert(zscore(900, mu, Math.sqrt(varr)), 900)).toBe(true);
  });
  it("a converged camera does NOT flag ordinary drift", () => {
    let mu = 0, varr = 0;
    for (let i = 0; i < 200; i++) [mu, varr] = updateBaseline(mu, varr, 5000 + (i % 400));
    expect(isAlert(zscore(5300, mu, Math.sqrt(varr)), 5300)).toBe(false);
  });
});

describe("slotOf", () => {
  it("wraps negative offsets into 0..23", () => {
    const t = new Date("2026-08-29T02:00:00Z");
    expect(slotOf(-8, t)).toBe(18);
    expect(slotOf(9, t)).toBe(11);
    expect(slotOf(0, t)).toBe(2);
  });
});
