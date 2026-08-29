import { describe, it, expect } from "vitest";
import { structural, wordlist } from "../worker/lib/moderate";

/* Layers 1-3 run inside the Durable Object with no network hop, which is why
 * moderation adds nothing to the cost model. These tests run with the model
 * layer entirely offline: the cheap layers must stand on their own. */
const CLEAN = [
  "the swell has really picked up in the last twenty minutes",
  "is that the pilot boat going out?",
  "wind is 24 knots per the harbour station",
  "https://en.wikipedia.org/wiki/Reykjavik nice background on this place",
  "БОЛЬШОЙ привет из Москвы",
  "看得见富士山了",
  "🌊🌊 amazing",
];
const BLOCKED = [
  "",
  "x".repeat(501),
  "spam https://a.example https://b.example buy now",
  "kys",
  "k y s",     // folded
  "K.Y.S.",
];
const FLAGGED = [
  "THIS IS ALL SHOUTING AT EVERYONE",
  "aaaaaaaaaaaaaaaaaaaaaa",
];

describe("layer 1 + 2, model offline", () => {
  for (const s of CLEAN)
    it(`passes: ${JSON.stringify(s.slice(0, 42))}`, () =>
      expect(structural(s) ?? wordlist(s)).toBeNull());
  for (const s of BLOCKED)
    it(`blocks: ${JSON.stringify(s.slice(0, 42))}`, () => {
      const v = structural(s) ?? wordlist(s);
      expect(v?.label).toBe("blocked");
    });
  for (const s of FLAGGED)
    it(`flags: ${JSON.stringify(s.slice(0, 42))}`, () => {
      const v = structural(s) ?? wordlist(s);
      expect(v?.label).toBe("flagged");
    });
  it("strips zero-width and bidi-override characters before measuring", () => {
    expect(structural("​​‮​")?.label).toBe("blocked");
  });
  it("allows exactly one link but not two", () => {
    expect(structural("look https://a.example")).toBeNull();
    expect(structural("look https://a.example and https://b.example")?.label).toBe("blocked");
  });
});
