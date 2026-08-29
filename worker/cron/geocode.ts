/**
 * Turning "🔴 LIVE Reykjavik Harbour Iceland 24/7 Webcam HD" into coordinates.
 *
 * Every YouTube camera arrives with a title and nothing else. Without a location
 * it cannot be sorted by distance, placed on a map, or given a local time — so
 * an unlocated camera is barely a product. The build plan assumed a manual geo
 * pass; this does the first 80% of it deterministically and leaves the rest
 * honestly marked.
 *
 * Uses Open-Meteo's geocoding API: free, no key, no account, and it returns the
 * IANA timezone alongside the coordinates, which is exactly what the schema
 * wants. A camera that does not resolve confidently stays at country XX and is
 * shown under "Unlocated" rather than being placed at 0,0 in the Atlantic.
 */

const NOISE = new RegExp(
  "\\b(live|livestream|live stream|streaming|webcam|web cam|cam|camera|24\\s*[/x-]?\\s*7|hd|4k|1080p|720p|" +
  "now|today|online|view|views|panorama|weather|real\\s*time|realtime|watch|feed|" +
  "official|channel|relaxing|ambience|asmr)\\b", "gi");
// Words deliberately NOT treated as noise: new, north, south, east, west, best,
// beautiful, sounds, music. Every one of them is more often part of a place name
// (New York, South Beach, West Palm, Sound of Mull) than it is filler, and
// stripping them turns "New York City" into "York City".
const PUNCT = /[|•·—–\-_:;,!?()\[\]{}"'“”‘’]+/g;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/gu;

/** Best-effort place phrase from a stream title. */
export function placePhrase(title: string): string[] {
  const cleaned = title.replace(EMOJI, " ").replace(PUNCT, " ")
    .replace(NOISE, " ").replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").filter((w) => w.length > 1 && !/^\d+$/.test(w));
  // Try the longest plausible phrase first, then shorter ones. Place names in
  // these titles are almost always at the start or the very end.
  const tries: string[] = [];
  for (const n of [3, 2, 1]) {
    if (words.length >= n) tries.push(words.slice(0, n).join(" "));
    if (words.length > n) tries.push(words.slice(-n).join(" "));
  }
  return [...new Set(tries)];
}

export interface Place {
  name: string; country: string; country_name: string; lat: number; lon: number;
  timezone: string; population: number | null;
}

const CONTINENT_OF: Record<string, string> = {
  AF: "Africa", AN: "Antarctica", AS: "Asia", EU: "Europe",
  NA: "North America", OC: "Oceania", SA: "South America",
};
/** Open-Meteo does not return a continent, so it is derived from the country. */
const CC_CONTINENT: Record<string, string> = {
  US:"NA",CA:"NA",MX:"NA",GT:"NA",CU:"NA",CR:"NA",PA:"NA",JM:"NA",BS:"NA",
  BR:"SA",AR:"SA",CL:"SA",PE:"SA",CO:"SA",EC:"SA",UY:"SA",BO:"SA",VE:"SA",PY:"SA",
  GB:"EU",IE:"EU",FR:"EU",DE:"EU",IT:"EU",ES:"EU",PT:"EU",NL:"EU",BE:"EU",CH:"EU",
  AT:"EU",SE:"EU",NO:"EU",DK:"EU",FI:"EU",IS:"EU",PL:"EU",CZ:"EU",SK:"EU",HU:"EU",
  RO:"EU",BG:"EU",GR:"EU",HR:"EU",SI:"EU",RS:"EU",BA:"EU",AL:"EU",ME:"EU",MK:"EU",
  EE:"EU",LV:"EU",LT:"EU",UA:"EU",BY:"EU",MD:"EU",RU:"EU",TR:"EU",CY:"EU",MT:"EU",LU:"EU",
  CN:"AS",JP:"AS",KR:"AS",TW:"AS",HK:"AS",MO:"AS",SG:"AS",MY:"AS",TH:"AS",VN:"AS",
  PH:"AS",ID:"AS",IN:"AS",PK:"AS",BD:"AS",LK:"AS",NP:"AS",MM:"AS",KH:"AS",LA:"AS",
  AE:"AS",SA:"AS",QA:"AS",KW:"AS",OM:"AS",BH:"AS",IL:"AS",JO:"AS",LB:"AS",GE:"AS",
  AM:"AS",AZ:"AS",KZ:"AS",UZ:"AS",MN:"AS",
  ZA:"AF",KE:"AF",TZ:"AF",UG:"AF",NG:"AF",GH:"AF",EG:"AF",MA:"AF",TN:"AF",DZ:"AF",
  ET:"AF",NA:"AF",BW:"AF",ZW:"AF",ZM:"AF",MZ:"AF",SN:"AF",CI:"AF",CM:"AF",MU:"AF",SC:"AF",
  AU:"OC",NZ:"OC",FJ:"OC",PG:"OC",NC:"OC",PF:"OC",WS:"OC",TO:"OC",VU:"OC",GU:"OC",
};

/** Standard UTC offset in whole hours, derived from the IANA zone. Deliberately
 *  ignores daylight saving: it drives a "local time of day" label and a
 *  sunrise/sunset band, neither of which is worth a tz database for. */
export function offsetOf(tz: string, when = new Date()): number {
  try {
    const s = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" })
      .formatToParts(when).find((p) => p.type === "timeZoneName")?.value ?? "GMT+0";
    const m = s.match(/GMT([+-]\d{1,2})/);
    return m ? Number(m[1]) : 0;
  } catch { return 0; }
}

export async function geocode(query: string): Promise<Place | null> {
  const u = new URL("https://geocoding-api.open-meteo.com/v1/search");
  u.searchParams.set("name", query);
  u.searchParams.set("count", "1");
  u.searchParams.set("language", "en");
  u.searchParams.set("format", "json");
  try {
    const r = await fetch(u, { cf: { cacheTtl: 86400, cacheEverything: true } });
    if (!r.ok) return null;
    const j = await r.json<any>();
    const h = j.results?.[0];
    if (!h?.latitude || !h?.country_code) return null;
    return { name: h.name, country: h.country_code, country_name: h.country ?? h.country_code,
             lat: h.latitude, lon: h.longitude, timezone: h.timezone ?? "UTC",
             population: h.population ?? null };
  } catch { return null; }
}

/** Resolve a title to a place, trying the most specific phrase first. */
export async function locate(title: string): Promise<
  { ok: true; place: Place; matched: string } | { ok: false }> {
  for (const phrase of placePhrase(title)) {
    if (phrase.length < 3) continue;
    const p = await geocode(phrase);
    // A one-word match to a tiny hamlet is usually a coincidence; require either
    // a multi-word phrase or a place with real population behind it.
    if (p && (phrase.includes(" ") || (p.population ?? 0) > 20_000))
      return { ok: true, place: p, matched: phrase };
  }
  return { ok: false };
}

export const continentOf = (cc: string) => CONTINENT_OF[CC_CONTINENT[cc] ?? ""] ?? "Europe";
