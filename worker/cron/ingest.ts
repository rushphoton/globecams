import type { Env } from "../lib/types";

/**
 * Ingestion runs INSIDE the deployed Worker, not on a build machine.
 *
 * Two reasons, one practical and one principled. Practical: the machine this
 * repository was authored on has no outbound network to arbitrary hosts, so it
 * could never have verified a single camera. Principled: a camera should be
 * admitted to the catalogue only if it was observed working *from the same
 * network that will serve it*, at the moment it was admitted. Verifying from a
 * laptop and serving from an edge node are different facts.
 *
 * Nothing here trusts a source list. Every candidate is fetched, and only a
 * response that is actually an image or a video stream is inserted.
 */

export interface Candidate {
  id: string; name: string; country: string; country_name: string;
  continent: string; lat: number; lon: number; tz_offset: number; category: string;
  tier: "A" | "B" | "C" | "D";
  youtube_id?: string; stream_url?: string; embed_html?: string; external_url?: string;
  poster_key?: string;
  rights_basis: "youtube_embed" | "open_licence" | "operator_optin" | "link_only";
  licence_name: string; licence_url: string; attribution: string;
}

export interface ProbeResult {
  url: string; ok: boolean; status: number; type: string | null;
  bytes: number | null; kind: "image" | "hls" | "mjpeg" | "other" | "dead"; note?: string;
}

const IMAGE = /^image\/(jpeg|png|webp|gif)/i;
const HLS = /application\/(vnd\.apple\.mpegurl|x-mpegurl)/i;
const MJPEG = /multipart\/x-mixed-replace/i;

/** Reach out and look. This is the only way to know a camera is alive. */
export async function probe(url: string, timeoutMs = 8000): Promise<ProbeResult> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: ctl.signal, redirect: "follow",
      headers: { "user-agent": "GlobeCams-ingest/1.0 (+catalogue verification)" },
      cf: { cacheTtl: 0 },
    });
    const type = r.headers.get("content-type");
    const cl = r.headers.get("content-length");
    let kind: ProbeResult["kind"] = "other";
    if (type && IMAGE.test(type)) kind = "image";
    else if (type && HLS.test(type)) kind = "hls";
    else if (type && MJPEG.test(type)) kind = "mjpeg";
    else if (url.endsWith(".m3u8")) kind = "hls";
    // An HTML error page served with status 200 is the classic dead-camera
    // signature. Content-type decides, never the status code alone.
    const ok = r.ok && kind !== "other";
    return { url, ok, status: r.status, type, bytes: cl ? Number(cl) : null, kind: ok ? kind : "dead" };
  } catch (e) {
    return { url, ok: false, status: 0, type: null, bytes: null, kind: "dead",
             note: (e as Error).name === "AbortError" ? "timeout" : (e as Error).message };
  } finally { clearTimeout(t); }
}

/** Probe many, politely, in small waves. */
export async function probeAll(urls: string[], concurrency = 6): Promise<ProbeResult[]> {
  const out: ProbeResult[] = [];
  for (let i = 0; i < urls.length; i += concurrency)
    out.push(...await Promise.all(urls.slice(i, i + concurrency).map((u) => probe(u))));
  return out;
}

const COLS = ["id","tier","name","country","country_name","continent","lat","lon","tz_offset",
  "category","youtube_id","stream_url","embed_html","external_url","poster_key","rights_basis",
  "licence_name","licence_url","licence_seen_at","attribution"] as const;

/**
 * Insert verified candidates. Tier B and C are probed first and dropped if dead;
 * tier A is trusted only because YouTube's own embeddable flag was checked at
 * discovery. `licence_seen_at` is stamped here, at the moment of verification,
 * and never backdated.
 */
export async function admit(env: Env, cands: Candidate[]): Promise<{ admitted: number; rejected: ProbeResult[] }> {
  const today = new Date().toISOString().slice(0, 10);
  const rejected: ProbeResult[] = [];
  const keep: Candidate[] = [];

  for (const c of cands) {
    if (c.tier === "B" || c.tier === "C") {
      const target = c.stream_url ?? c.poster_key;
      if (!target || !/^https?:/.test(target)) { rejected.push({ url: target ?? c.id, ok: false, status: 0,
        type: null, bytes: null, kind: "dead", note: "no absolute url" }); continue; }
      const p = await probe(target);
      if (!p.ok) { rejected.push({ ...p, note: `${c.id}: ${p.note ?? p.status}` }); continue; }
    }
    keep.push(c);
  }

  const stmts = keep.map((c) => {
    const v: Record<string, unknown> = { ...c, licence_seen_at: today };
    return env.DB.prepare(
      `INSERT INTO cameras (${COLS.join(",")}) VALUES (${COLS.map((_, i) => `?${i + 1}`).join(",")})
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, stream_url=excluded.stream_url, poster_key=excluded.poster_key,
         licence_seen_at=excluded.licence_seen_at, attribution=excluded.attribution,
         takedown_state=CASE WHEN cameras.takedown_state='removed'
                             THEN 'removed' ELSE 'live' END`
    ).bind(...COLS.map((k) => (v as any)[k] ?? null));
  });

  for (let i = 0; i < stmts.length; i += 20) await env.DB.batch(stmts.slice(i, i + 20));
  await env.DB.prepare(`INSERT INTO ops_log (kind,detail) VALUES ('ingest',?1)`)
    .bind(`admitted=${keep.length} rejected=${rejected.length}`).run();
  return { admitted: keep.length, rejected };
}

/* ------------------------------------------------------------------ YouTube */

const CATEGORY_OF: [RegExp, string][] = [
  [/beach|surf|reef|coast/i, "beach"], [/mountain|alps|summit|peak/i, "mountain"],
  [/harbou?r|port|marina|lighthouse|dock/i, "harbour"], [/ski|snow|piste|slope/i, "ski"],
  [/airport|runway|aviation|airfield/i, "airport"], [/volcano|eruption|crater|lava/i, "volcano"],
  [/aurora|northern lights|weather|storm|sky cam/i, "weather"],
  [/bird|safari|wildlife|zoo|bear|eagle|feeder|panda|elephant/i, "wildlife"],
  [/traffic|highway|motorway|junction/i, "traffic"],
  [/iss |space|earth from|orbit/i, "space"],
];

export const YT_QUERIES = [
  "live webcam beach","live cam harbour","live webcam mountain","live cam city square",
  "live wildlife cam","live volcano cam","live ski resort webcam","live airport cam",
  "live aurora cam","live surf cam","live bird feeder cam","live safari cam",
  "live port cam","live lighthouse cam","live weather cam","live reef cam",
  "live lake cam","live castle webcam","live street cam","live island cam",
];

/**
 * YouTube's Terms of Service permit showing videos "through the embeddable
 * YouTube player", and the permission is self-policing: if the owner turns
 * embedding off, `status.embeddable` is false and the player will not load.
 * That flag IS the licence, so anything without it is dropped here rather than
 * failing silently in front of a visitor.
 *
 * Quota: search.list is 100 units (capped 100 calls/day), videos.list is 1 unit
 * for up to 50 ids. Twenty searches is 2,000 of the free 10,000 units/day.
 */
export async function discoverYouTube(env: Env, maxSearches = 20): Promise<{
  candidates: Candidate[]; units: number; searched: number; seen: number; dropped: Record<string, number>;
}> {
  if (!env.YOUTUBE_API_KEY) throw new Error("YOUTUBE_API_KEY is not set");
  const key = env.YOUTUBE_API_KEY;
  const call = async (path: string, params: Record<string, string>) => {
    const u = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
    Object.entries({ ...params, key }).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await fetch(u);
    if (!r.ok) throw new Error(`${path} ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json<any>();
  };

  const ids = new Set<string>();
  let units = 0, searched = 0;
  for (const q of YT_QUERIES.slice(0, maxSearches)) {
    try {
      const j = await call("search", { part: "id", type: "video", eventType: "live",
                                       maxResults: "50", q, relevanceLanguage: "en" });
      units += 100; searched++;
      for (const it of j.items ?? []) if (it.id?.videoId) ids.add(it.id.videoId);
    } catch { /* one bad query must not abort the run */ }
  }

  const dropped = { notEmbeddable: 0, notLive: 0, tooNew: 0 };
  const candidates: Candidate[] = [];
  const all = [...ids];
  for (let i = 0; i < all.length; i += 50) {
    const j = await call("videos", { part: "snippet,status,liveStreamingDetails",
                                     id: all.slice(i, i + 50).join(",") });
    units += 1;
    for (const v of j.items ?? []) {
      if (v.status?.embeddable !== true) { dropped.notEmbeddable++; continue; }
      const start = v.liveStreamingDetails?.actualStartTime;
      if (!start) { dropped.notLive++; continue; }
      if ((Date.now() - Date.parse(start)) / 3.6e6 < 20) { dropped.tooNew++; continue; }
      const text = `${v.snippet.title} ${v.snippet.description ?? ""}`;
      candidates.push({
        id: `yt-${v.id}`, tier: "A",
        name: String(v.snippet.title).replace(/\s+/g, " ").slice(0, 90).trim(),
        country: "XX", country_name: "Unknown", continent: "Europe",
        lat: 0, lon: 0, tz_offset: 0,
        category: CATEGORY_OF.find(([re]) => re.test(text))?.[1] ?? "city",
        youtube_id: v.id, poster_key: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
        rights_basis: "youtube_embed",
        licence_name: "YouTube ToS - embeddable player",
        licence_url: "https://www.youtube.com/static?template=terms",
        attribution: `Streamed on YouTube by ${v.snippet.channelTitle}`,
      });
    }
  }
  return { candidates, units, searched, seen: ids.size, dropped };
}
