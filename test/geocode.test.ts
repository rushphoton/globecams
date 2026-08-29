import { describe, it, expect } from "vitest";
import { placePhrase, offsetOf, continentOf } from "../worker/cron/geocode";

describe("placePhrase — pulling a place out of a stream title", () => {
  const cases: [string, string][] = [
    ["🔴 LIVE Reykjavik Harbour Iceland 24/7 Webcam HD", "Reykjavik Harbour Iceland"],
    ["Times Square Live Cam - New York City 4K",         "New York City"],
    ["Shibuya Crossing Tokyo Live Camera 24/7",          "Shibuya Crossing Tokyo"],
    ["Live Aurora Borealis Cam | Abisko Sweden",         "Abisko Sweden"],
    ["South Beach Miami Live Webcam",                    "South Beach Miami"],
  ];
  for (const [title, expected] of cases)
    it(`finds "${expected}" in ${JSON.stringify(title.slice(0, 34))}…`, () =>
      expect(placePhrase(title)).toContain(expected));

  it("does not eat words that are part of place names", () => {
    // 'new', 'south', 'west', 'best' were all in the noise list once. They ate
    // New York, South Beach and West Palm before this test existed.
    for (const t of ["New Orleans Live Cam", "West Palm Beach Webcam", "North Shore Live"])
      expect(placePhrase(t).join(" ")).toMatch(/New|West|North/);
  });
  it("strips emoji, punctuation and resolution noise", () => {
    const p = placePhrase("🌋🔴 LIVE 1080p — Etna Volcano | Sicily 24/7");
    expect(p.join(" ")).not.toMatch(/1080p|LIVE|🔴/);
    expect(p).toContain("Etna Volcano");
  });
  it("returns nothing usable for a title with no place in it", () => {
    expect(placePhrase("live cam 24/7 HD webcam online now")).toEqual([]);
  });
});

describe("offsetOf", () => {
  it("resolves IANA zones to whole-hour offsets", () => {
    expect(offsetOf("UTC")).toBe(0);
    expect([8]).toContain(offsetOf("Asia/Shanghai"));
    expect([9]).toContain(offsetOf("Asia/Tokyo"));
    expect([-5, -4]).toContain(offsetOf("America/New_York"));  // DST-dependent
  });
  it("never throws on a bad zone", () => expect(offsetOf("Not/AZone")).toBe(0));
});

describe("continentOf", () => {
  it("maps country codes to continents", () => {
    expect(continentOf("IS")).toBe("Europe");
    expect(continentOf("JP")).toBe("Asia");
    expect(continentOf("BR")).toBe("South America");
    expect(continentOf("KE")).toBe("Africa");
    expect(continentOf("AU")).toBe("Oceania");
    expect(continentOf("US")).toBe("North America");
  });
  it("falls back rather than throwing on an unknown code", () =>
    expect(typeof continentOf("ZZ")).toBe("string"));
});
