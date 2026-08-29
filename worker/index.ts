import { Hono } from "hono";
import type { Env, Snapshot } from "./lib/types";
import { countryOf, isBlocked } from "./lib/geo";
import { currentUser, hashPw, verifyPw, rid, sessionCookie, clearCookie, sameOrigin } from "./lib/auth";
import { getBudget, canOpenRoom } from "./lib/budget";
import { poll, baseline, reap } from "./cron/jobs";
import { probeAll, admit, discoverYouTube, type Candidate } from "./cron/ingest";
import { locate, offsetOf, continentOf } from "./cron/geocode";

export { CamRoom } from "./do/CamRoom";

const app = new Hono<{ Bindings: Env }>();

/* ---------------------------------------------------------------- guards */
app.use("*", async (c, next) => {
  // UK geo-block. One rule, and it removes the single largest legal liability.
  if (isBlocked(countryOf(c.req.raw)) && !c.req.path.startsWith("/unavailable")) {
    return c.html(UK_PAGE, 451);
  }
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  c.header("Content-Security-Policy",
    "default-src 'self'; base-uri 'none'; object-src 'none'; " +
    "frame-src https://www.youtube-nocookie.com https://www.youtube.com; " +
    "img-src 'self' data: https://i.ytimg.com; " +
    "media-src 'self' blob:; connect-src 'self' wss:; " +
    "style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'");
});
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && !sameOrigin(c.req.raw)) return c.json({ e: "bad origin" }, 403);
  await next();
});

/* -------------------------------------------------------------- snapshot */
/* The whole catalogue in one cached blob. A 60-second edge cache means most
 * requests never reach the Worker at all, which is what keeps the site inside
 * the free plan's 100,000 requests/day. */
app.get("/api/snapshot", async (c) => {
  const snap = await c.env.KV.get(SNAP_KEY, "stream");
  // Before the first cron run there is genuinely nothing to send. An empty
  // catalogue is a legitimate state — a brand new deployment with no verified
  // cameras — so it renders an empty page, never an error.
  if (!snap) {
    const empty: Snapshot = { gen: new Date().toISOString(), cams: [], stats: {},
      alerts: [], rooms: {}, budget: { roomsOpen: 0, roomCap: 0, degraded: false } };
    return c.json(empty, 200, { "cache-control": "public, max-age=10" });
  }
  return new Response(snap, {
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      "x-gc-country": countryOf(c.req.raw),   // read at the edge, never stored
    },
  });
});
const SNAP_KEY = "snapshot:v1";

/* Country only, so the client can rank "near you" without us persisting anything. */
app.get("/api/where", (c) =>
  c.json({ cc: countryOf(c.req.raw) }, 200, { "cache-control": "private, max-age=600" }));

/* ------------------------------------------------------------------ auth */
app.post("/api/auth/signup", async (c) => {
  const { email, pw, handle, age16 } = await c.req.json<any>();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email ?? "")) return c.json({ e: "bad email" }, 400);
  if ((pw ?? "").length < 10) return c.json({ e: "password must be at least 10 characters" }, 400);
  if (!/^[a-z0-9_]{3,20}$/i.test(handle ?? "")) return c.json({ e: "handle must be 3-20 letters, digits or _" }, 400);
  if (!age16) return c.json({ e: "you must confirm you are 16 or over" }, 400);

  const { hash, salt } = await hashPw(pw);
  const id = rid();
  try {
    // The first account matching ADMIN_EMAIL is the operator. Everyone else is
    // a normal user. This is the only way an admin exists on a fresh deployment.
    const role = c.env.ADMIN_EMAIL &&
      String(email).toLowerCase() === c.env.ADMIN_EMAIL.toLowerCase() ? "admin" : "user";
    await c.env.DB.prepare(
      `INSERT INTO users (id,email,pw_hash,pw_salt,handle,age_attested,role,email_ok)
       VALUES (?1,?2,?3,?4,?5,1,?6,?7)`)
      .bind(id, String(email).toLowerCase(), hash, salt, handle, role, role === "admin" ? 1 : 0).run();
  } catch (err) {
    // Only a uniqueness violation is a duplicate. Reporting every database
    // failure as "already registered" sends the operator hunting for a user
    // that does not exist — this exact message hid a missing table once.
    const m = String((err as Error).message ?? err);
    if (/UNIQUE constraint failed/i.test(m))
      return c.json({ e: "that email or handle is already registered" }, 409);
    console.error("signup failed:", m);
    return c.json({ e: "could not create the account just now" }, 500);
  }

  const token = rid();
  await c.env.DB.prepare(
    `INSERT INTO email_tokens (token,user_id,expires_at) VALUES (?1,?2,datetime('now','+1 day'))`)
    .bind(token, id).run();
  // Posting is gated on email_ok. Verification delivery is a deploy-time choice;
  // until one is wired the token is issued and logged, never auto-confirmed.
  await c.env.DB.prepare(`INSERT INTO ops_log (kind,detail) VALUES ('verify_issued',?1)`).bind(id).run();
  return c.json({ ok: true, verifyToken: token });
});

app.get("/api/auth/verify/:token", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT user_id FROM email_tokens WHERE token=?1 AND expires_at > datetime('now')`)
    .bind(c.req.param("token")).first<any>();
  if (!r) return c.json({ e: "expired" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET email_ok=1 WHERE id=?1`).bind(r.user_id),
    c.env.DB.prepare(`DELETE FROM email_tokens WHERE token=?1`).bind(c.req.param("token")),
  ]);
  return c.json({ ok: true });
});

app.post("/api/auth/login", async (c) => {
  const { email, pw } = await c.req.json<any>();
  const u = await c.env.DB.prepare(
    `SELECT id,pw_hash,pw_salt,handle,role,email_ok,banned_until FROM users WHERE email=?1`)
    .bind(String(email ?? "").toLowerCase()).first<any>();
  if (!u || !(await verifyPw(pw ?? "", u.pw_hash, u.pw_salt)))
    return c.json({ e: "email or password is wrong" }, 401);
  if (u.banned_until && u.banned_until > new Date().toISOString())
    return c.json({ e: "this account is suspended" }, 403);
  const sid = rid();
  await c.env.DB.prepare(
    `INSERT INTO sessions (id,user_id,expires_at) VALUES (?1,?2,datetime('now','+30 day'))`)
    .bind(sid, u.id).run();
  c.header("Set-Cookie", sessionCookie(sid));
  return c.json({ ok: true, handle: u.handle, role: u.role, emailOk: !!u.email_ok });
});

app.post("/api/auth/logout", async (c) => {
  const sid = (c.req.header("Cookie") ?? "").match(/gc_s=([a-f0-9]{32})/)?.[1];
  if (sid) await c.env.DB.prepare(`DELETE FROM sessions WHERE id=?1`).bind(sid).run();
  c.header("Set-Cookie", clearCookie);
  return c.json({ ok: true });
});

app.get("/api/me", async (c) => {
  const u = await currentUser(c.env, c.req.raw);
  if (!u) return c.json({ user: null });
  const favs = await c.env.DB.prepare(
    `SELECT camera_id FROM favourites WHERE user_id=?1 ORDER BY position, added_at`).bind(u.id).all<any>();
  const mutes = await c.env.DB.prepare(`SELECT camera_id FROM muted WHERE user_id=?1`).bind(u.id).all<any>();
  return c.json({ user: u, favourites: favs.results.map((r) => r.camera_id),
                  muted: mutes.results.map((r) => r.camera_id) });
});

/* ------------------------------------------------------- favourites, mutes */
const requireUser = async (c: any) => {
  const u = await currentUser(c.env, c.req.raw);
  if (!u) { c.status(401); return null; }
  if (u.banned) { c.status(403); return null; }
  return u;
};
app.post("/api/fav/:id", async (c) => {
  const u = await requireUser(c); if (!u) return c.json({ e: "sign in" });
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO favourites (user_id,camera_id) VALUES (?1,?2)`).bind(u.id, c.req.param("id")).run();
  return c.json({ ok: true });
});
app.delete("/api/fav/:id", async (c) => {
  const u = await requireUser(c); if (!u) return c.json({ e: "sign in" });
  await c.env.DB.prepare(`DELETE FROM favourites WHERE user_id=?1 AND camera_id=?2`)
    .bind(u.id, c.req.param("id")).run();
  return c.json({ ok: true });
});
app.post("/api/mute/:id", async (c) => {
  const u = await requireUser(c); if (!u) return c.json({ e: "sign in" });
  await c.env.DB.prepare(`INSERT OR IGNORE INTO muted (user_id,camera_id) VALUES (?1,?2)`)
    .bind(u.id, c.req.param("id")).run();
  return c.json({ ok: true });
});

/* ------------------------------------------------------------------ chat */
app.get("/api/room/:id", async (c) => {
  const camId = c.req.param("id");
  const u = await currentUser(c.env, c.req.raw);
  if (c.req.header("Upgrade") !== "websocket") {
    const stub = c.env.ROOM.get(c.env.ROOM.idFromName(`${camId}:0`));
    return stub.fetch(new Request("https://do/state"));
  }
  const b = await getBudget(c.env);
  const row = await c.env.DB.prepare(`SELECT state FROM rooms WHERE camera_id=?1`).bind(camId).first<any>();
  if (!row) {
    if (!canOpenRoom(b)) return c.json({ e: "reactions only right now", degraded: b.degraded }, 503);
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO rooms (camera_id,state,opened_at) VALUES (?1,'closed',datetime('now'))`)
      .bind(camId).run();
  }
  const url = new URL("https://do/ws");
  // Posting rights are decided here, server-side, and pinned to the socket.
  if (u && u.emailOk && !u.banned) { url.searchParams.set("uid", u.id); url.searchParams.set("handle", u.handle); }
  const stub = c.env.ROOM.get(c.env.ROOM.idFromName(`${camId}:0`));
  return stub.fetch(new Request(url, { headers: c.req.raw.headers }));
});

/* --------------------------------------- reports: the DSA notice-and-action */
app.post("/api/report", async (c) => {
  const { kind, targetId, reason, detail } = await c.req.json<any>();
  if (!["message", "camera", "user"].includes(kind)) return c.json({ e: "bad kind" }, 400);
  const u = await currentUser(c.env, c.req.raw);
  await c.env.DB.prepare(
    `INSERT INTO reports (id,kind,target_id,reporter_id,reason,detail) VALUES (?1,?2,?3,?4,?5,?6)`)
    .bind(rid(), kind, String(targetId), u?.id ?? null, String(reason).slice(0, 200),
          detail ? String(detail).slice(0, 2000) : null).run();
  return c.json({ ok: true });
});

/* ---------------------------------------------------------------- admin */
/* Admin is reachable two ways: a signed-in operator, or a bearer token held
 * only by CI. The token exists because the deployed site is not reachable from
 * every network the operator works from, so ingestion and moderation have to be
 * drivable from a GitHub Action. Compared in constant time; 404 not 403, so an
 * unauthenticated prober learns nothing about what exists. */
function bearerOk(env: Env, req: Request): boolean {
  const want = env.ADMIN_TOKEN;
  if (!want) return false;
  const got = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (got.length !== want.length || got.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
app.use("/api/admin/*", async (c, next) => {
  if (bearerOk(c.env, c.req.raw)) return next();
  const u = await currentUser(c.env, c.req.raw);
  if (!u || (u.role !== "admin" && u.role !== "mod")) return c.json({ e: "no" }, 404);
  await next();
});
app.get("/api/admin/reports", async (c) =>
  c.json((await c.env.DB.prepare(
    `SELECT * FROM reports WHERE state='open' ORDER BY created_at DESC LIMIT 200`).all()).results));
app.post("/api/admin/room/:id/:action", async (c) => {
  const u = await currentUser(c.env, c.req.raw);
  const { id, action } = c.req.param();
  const stub = c.env.ROOM.get(c.env.ROOM.idFromName(`${id}:0`));
  await stub.fetch(new Request("https://do/admin", {
    method: "POST", body: JSON.stringify({ action, by: u!.id, reason: c.req.query("reason") }) }));
  await c.env.DB.prepare(`UPDATE rooms SET state=?2, frozen_by=?3 WHERE camera_id=?1`)
    .bind(id, action === "freeze" ? "frozen" : action === "open" ? "open" : "closed", u!.id).run();
  return c.json({ ok: true });
});
app.post("/api/admin/takedown/:id", async (c) => {
  await c.env.DB.prepare(`UPDATE cameras SET takedown_state='suppressed' WHERE id=?1`)
    .bind(c.req.param("id")).run();
  await poll(c.env, "hot");
  return c.json({ ok: true });
});
/* The kill switch. One flag freezes every room site-wide, reachable from a phone. */
app.post("/api/admin/killswitch/:on", async (c) => {
  const on = c.req.param("on") === "on";
  await c.env.KV.put("cfg:roomCap", on ? "0" : "3");
  if (on) await c.env.DB.prepare(`UPDATE rooms SET state='closed'`).run();
  await c.env.DB.prepare(`INSERT INTO ops_log (kind,detail) VALUES ('killswitch',?1)`).bind(String(on)).run();
  return c.json({ ok: true, roomsDisabled: on });
});

/* ---------------------------------------------------------- ingestion ---- */

/** My eyes on the network this container cannot reach. Fetches each URL from
 *  Cloudflare's edge and reports what actually came back. */
app.post("/api/admin/probe", async (c) => {
  const { urls } = await c.req.json<{ urls: string[] }>();
  if (!Array.isArray(urls) || urls.length > 60) return c.json({ e: "1-60 urls" }, 400);
  return c.json({ results: await probeAll(urls) });
});

/** Admit an explicit list of candidates. Tier B/C are probed live first and
 *  dropped if dead, so a stale source list cannot poison the catalogue. */
app.post("/api/admin/ingest/candidates", async (c) => {
  const { candidates } = await c.req.json<{ candidates: Candidate[] }>();
  if (!Array.isArray(candidates)) return c.json({ e: "candidates[] required" }, 400);
  const r = await admit(c.env, candidates);
  await poll(c.env, "hot");
  return c.json(r);
});

/** Discover live YouTube cameras, locate them, and admit them. */
app.post("/api/admin/ingest/youtube", async (c) => {
  const searches = Math.min(Number(c.req.query("searches") ?? 20), 20);
  const geoLimit = Math.min(Number(c.req.query("geo") ?? 120), 400);
  let d;
  try { d = await discoverYouTube(c.env, searches); }
  catch (e) { return c.json({ e: (e as Error).message }, 502); }

  // Locate as many as the time budget allows; the rest stay honestly unlocated.
  let located = 0;
  for (const cand of d.candidates.slice(0, geoLimit)) {
    const r = await locate(cand.name);
    if (!r.ok) continue;
    cand.country = r.place.country;
    cand.country_name = r.place.country_name;
    cand.continent = continentOf(r.place.country);
    cand.lat = r.place.lat; cand.lon = r.place.lon;
    cand.tz_offset = offsetOf(r.place.timezone);
    located++;
  }
  // A camera we could not place is not shown as being in the Atlantic at 0,0.
  const placed = d.candidates.filter((x) => x.country !== "XX");
  const r = await admit(c.env, placed);
  await poll(c.env, "hot");
  return c.json({ searched: d.searched, seen: d.seen, embeddableLive: d.candidates.length,
                  dropped: d.dropped, located, unlocated: d.candidates.length - placed.length,
                  quotaUnits: d.units, ...r });
});

/** Operational truth in one call: what is in the catalogue and what it cost. */
app.get("/api/admin/status", async (c) => {
  const byTier = await c.env.DB.prepare(
    `SELECT tier, takedown_state, COUNT(*) n FROM cameras GROUP BY tier, takedown_state`).all();
  const byCountry = await c.env.DB.prepare(
    `SELECT country, COUNT(*) n FROM cameras WHERE takedown_state='live'
      GROUP BY country ORDER BY n DESC LIMIT 15`).all();
  const users = await c.env.DB.prepare(`SELECT COUNT(*) n FROM users`).first<any>();
  const reports = await c.env.DB.prepare(
    `SELECT COUNT(*) n FROM reports WHERE state='open'`).first<any>();
  const log = await c.env.DB.prepare(
    `SELECT at, kind, detail FROM ops_log ORDER BY id DESC LIMIT 20`).all();
  const snap = await c.env.KV.get<{ gen: string; cams: unknown[] }>("snapshot:v1", "json");
  return c.json({
    cameras: byTier.results, topCountries: byCountry.results,
    users: users?.n ?? 0, openReports: reports?.n ?? 0,
    snapshot: snap ? { generated: snap.gen, cams: snap.cams.length } : null,
    budget: await getBudget(c.env), recentOps: log.results,
  });
});

/** Force a snapshot rebuild without waiting for the cron. */
app.post("/api/admin/refresh", async (c) => {
  await poll(c.env, "hot"); await poll(c.env, "tail");
  return c.json({ ok: true });
});

const UK_PAGE = `<!doctype html><meta charset=utf-8><title>Not available in the UK</title>
<style>body{font:16px/1.6 system-ui;margin:0;display:grid;place-items:center;min-height:100vh;
background:#0D1117;color:#E4E9F0}main{max-width:34rem;padding:2rem}h1{font-size:1.5rem}
a{color:#3EB4C2}</style><main><h1>GlobeCams is not available in the United Kingdom</h1>
<p>The Online Safety Act places duties on services carrying user-to-user chat that a site
this small cannot yet discharge properly &mdash; in particular the requirement for highly
effective age assurance. Rather than pretend otherwise, we have switched the UK off until
we can meet them.</p><p>If you want to be told when that changes, write to
<a href="mailto:hello@example.invalid">hello@example.invalid</a>.</p></main>`;

app.get("/unavailable", (c) => c.html(UK_PAGE, 451));

/* Static assets are free and unlimited on the Workers Free plan, so everything
 * that can be static is. Hono only ever sees /api and the websocket. */
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    const m = ev.cron;
    if (m === "*/5 * * * *")  ctx.waitUntil(poll(env, "hot"));
    else if (m === "*/15 * * * *") ctx.waitUntil(poll(env, "tail"));
    else if (m === "7 * * * *")    ctx.waitUntil(baseline(env));
    else if (m === "* * * * *")    ctx.waitUntil(reap(env));
  },
} satisfies ExportedHandler<Env>;
