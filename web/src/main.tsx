import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Snapshot, CamPublic } from "../../worker/lib/types";
import { api, CC_HOME, haversineKm } from "./lib/api";
import { localHour } from "./lib/poster";
import { Tile } from "./components/Tile";
import { Detail } from "./components/Detail";
import { Auth } from "./components/Auth";
import "./app.css";

type Sort = "trend" | "watch" | "near" | "time" | "az";
const SORT_LABEL: Record<Sort, string> = { trend:"Trending", watch:"Most watched",
  near:"Nearest", time:"Local time", az:"A–Z" };
const CAT: Record<string,string> = { beach:"Beach", mountain:"Mountain", city:"City",
  wildlife:"Wildlife", harbour:"Harbour", airport:"Airport", ski:"Ski", traffic:"Traffic",
  weather:"Weather", space:"Space", volcano:"Volcano" };

/** Filter state lives in the URL so every view is shareable and the back button
 *  works. `/?sort=trending&continent=Asia` must survive a paste into a message. */
function readUrl() {
  const p = new URLSearchParams(location.search);
  return {
    sort: (p.get("sort") as Sort) ?? "trend",
    cont: p.get("continent") ?? "",
    cat:  p.get("category") ?? "",
    min:  Number(p.get("min") ?? 0),
    cam:  p.get("cam") ?? "",
  };
}
function writeUrl(s: ReturnType<typeof readUrl>) {
  const p = new URLSearchParams();
  if (s.sort !== "trend") p.set("sort", s.sort);
  if (s.cont) p.set("continent", s.cont);
  if (s.cat)  p.set("category", s.cat);
  if (s.min)  p.set("min", String(s.min));
  if (s.cam)  p.set("cam", s.cam);
  const q = p.toString();
  history.replaceState(null, "", q ? `?${q}` : location.pathname);
}

function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cc, setCc] = useState("XX");
  const [me, setMe] = useState<{ user: any; favourites: string[]; muted: string[] } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [q, setQ] = useState(readUrl());

  const refresh = () => api.snapshot().then(setSnap).catch((e) => setErr(e.message));
  useEffect(() => {
    refresh();
    api.where().then((w) => setCc(w.cc)).catch(() => {});
    api.me().then(setMe).catch(() => {});
    const t = setInterval(refresh, 60_000);   // matches the snapshot's edge cache
    return () => clearInterval(t);
  }, []);
  useEffect(() => writeUrl(q), [q]);

  const home = CC_HOME[cc] ?? CC_HOME.XX!;
  const signedIn = !!me?.user && me.user.emailOk && !me.user.banned;
  const favs = new Set(me?.favourites ?? []);
  const mutes = new Set(me?.muted ?? []);

  const withDistance = useMemo(() => {
    if (!snap) return [];
    return snap.cams
      .filter((c) => !mutes.has(c.id))
      .map((c) => ({ c, km: haversineKm(home[0], home[1], c.la, c.lo) }));
  }, [snap, cc, me]);

  const list = useMemo(() => {
    const st = snap?.stats ?? {};
    return withDistance
      .filter(({ c }) => (!q.cont || c.co === q.cont) && (!q.cat || c.ca === q.cat)
                      && (!q.min || (st[c.id]?.v ?? 0) >= q.min))
      .sort((a, b) => {
        const A = st[a.c.id], B = st[b.c.id];
        if (q.sort === "trend") return (B?.z ?? 0) - (A?.z ?? 0) || (B?.v ?? 0) - (A?.v ?? 0);
        if (q.sort === "watch") return (B?.v ?? 0) - (A?.v ?? 0);
        if (q.sort === "near")  return a.km - b.km;
        if (q.sort === "time")  return localHour(a.c.tz) - localHour(b.c.tz) || a.c.n.localeCompare(b.c.n);
        return a.c.n.localeCompare(b.c.n);
      });
  }, [withDistance, q, snap]);

  const near = useMemo(() =>
    withDistance.filter(({ c }) => c.t !== "D").sort((a, b) => a.km - b.km).slice(0, 6),
    [withDistance]);

  const open = q.cam ? snap?.cams.find((c) => c.id === q.cam) : undefined;
  const setCam = (id: string) => setQ({ ...q, cam: id });

  const toggleFav = async (id: string) => {
    if (!signedIn) return setAuthOpen(true);
    const on = !favs.has(id);
    await api.fav(id, on).catch(() => {});
    setMe((m) => m && ({ ...m, favourites: on ? [...m.favourites, id] : m.favourites.filter((x) => x !== id) }));
  };
  const report = async (kind: string, targetId: string) => {
    const reason = prompt("What is wrong with this? A short reason is enough.");
    if (!reason) return;
    await api.report({ kind, targetId, reason }).catch(() => {});
    alert("Thank you — this is now in the moderation queue.");
  };

  if (err) return <main style="padding:40px"><div class="err">Could not load the camera list: {err}</div></main>;

  const totalWatching = snap
    ? Object.values(snap.stats).reduce((s, x) => s + (x.v ?? 0), 0) : 0;
  const liveCount = snap ? Object.values(snap.stats).filter((s) => s.live === 1).length : 0;
  const conts = snap ? [...new Set(snap.cams.map((c) => c.co))].sort() : [];
  const cats  = snap ? [...new Set(snap.cams.map((c) => c.ca))].sort() : [];

  return (
    <>
      <header>
        <div class="brand"><span class="dot" />GlobeCams<small>live wall</small></div>
        <div class="geochip">
          <span>Near</span>
          <select value={cc} onChange={(e) => setCc((e.target as HTMLSelectElement).value)} aria-label="Your location">
            {Object.entries(CC_HOME).map(([k, v]) => <option value={k} key={k}>{v[2]}</option>)}
          </select>
        </div>
        <div class="hstat">
          <div class="s"><div class="v mono">{liveCount.toLocaleString("en-US")}</div><div class="k">cameras live</div></div>
          <div class="s"><div class="v mono">{totalWatching.toLocaleString("en-US")}</div><div class="k">watching now</div></div>
          {me?.user
            ? <button class="signin" onClick={() => api.logout().then(() => setMe(null))}>{me.user.handle} · sign out</button>
            : <button class="signin" onClick={() => setAuthOpen(true)}>Sign in</button>}
        </div>
      </header>

      {!!snap?.alerts.length && (
        <div class="rail">
          <div class="railhead">
            <h2>Unusual activity</h2>
            <span>cameras running far above their own normal audience for this hour</span>
          </div>
          <div class="railscroll">
            {snap.alerts.map((a) => {
              const c = snap.cams.find((x) => x.id === a.id);
              if (!c) return null;
              const mult = (a.v / Math.max(a.mu, 1)).toFixed(1);
              return (
                <button class="alert" key={a.id} onClick={() => setCam(a.id)}>
                  <div class="an">{c.n}</div>
                  <div class="ar">{mult}× its usual audience for this hour — {a.v.toLocaleString("en-US")} watching,
                    normally about {a.mu.toLocaleString("en-US")}</div>
                  <div class="az mono">z = {a.z.toFixed(1)} · {c.cn}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div class="bar">
        <div class="pills" role="group" aria-label="Sort">
          {(Object.keys(SORT_LABEL) as Sort[]).map((s) => (
            <button key={s} aria-pressed={q.sort === s} onClick={() => setQ({ ...q, sort: s })}>
              {SORT_LABEL[s]}
            </button>
          ))}
        </div>
        <label class="sel">Continent
          <select value={q.cont} onChange={(e) => setQ({ ...q, cont: (e.target as HTMLSelectElement).value })}>
            <option value="">All</option>{conts.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
        <label class="sel">Category
          <select value={q.cat} onChange={(e) => setQ({ ...q, cat: (e.target as HTMLSelectElement).value })}>
            <option value="">All</option>{cats.map((v) => <option key={v} value={v}>{CAT[v] ?? v}</option>)}
          </select>
        </label>
        <label class="sel">Watchers
          <select value={String(q.min)} onChange={(e) => setQ({ ...q, min: Number((e.target as HTMLSelectElement).value) })}>
            <option value="0">Any</option><option value="100">&gt;100</option>
            <option value="1000">&gt;1,000</option><option value="5000">&gt;5,000</option>
          </select>
        </label>
        <div class="pills">
          <button onClick={() => {
            const pool = list.filter(({ c }) => c.t !== "D");
            if (pool.length) setCam(pool[Math.floor(Math.random() * pool.length)]!.c.id);
          }}>Surprise me</button>
        </div>
        <div class="count">{snap ? `${list.length} of ${snap.cams.length} cameras` : "loading…"}</div>
      </div>

      <main>
        {!snap && (
          <section><div class="grid">
            {Array.from({ length: 12 }, (_, i) => <div class="skel" key={i} style="aspect-ratio:16/9" />)}
          </div></section>
        )}

        {snap && (
          <>
            <section>
              <div class="sechead"><h2>Live near {home[2]}</h2><p>ranked by distance, live cameras only</p></div>
              <div class="strip">
                {near.map(({ c, km }) => (
                  <Tile key={c.id} cam={c} stat={snap.stats[c.id]} km={km} onOpen={setCam} />
                ))}
              </div>
            </section>
            <section>
              <div class="sechead">
                <h2>{SORT_LABEL[q.sort]}</h2>
                <p>{q.sort === "trend"
                  ? "z-score against each camera's own baseline for this hour — not raw audience"
                  : q.sort === "time" ? "sorted by the hour where the camera is, not where you are" : ""}</p>
              </div>
              <div class="grid">
                {list.map(({ c, km }) => (
                  <Tile key={c.id} cam={c} stat={snap.stats[c.id]} km={km} onOpen={setCam} />
                ))}
              </div>
              {list.length === 0 && snap.cams.length > 0 &&
                <p style="color:var(--muted)">No cameras match those filters.</p>}
              {snap.cams.length === 0 && (
                <div class="err" style="background:var(--surface2);border-color:var(--rule)">
                  <b>No cameras are published yet.</b> A camera only appears here once
                  someone has read its licence and recorded the date, so a fresh deployment
                  starts empty on purpose. Run <code>node ingest/youtube.mjs</code>, audit
                  fifty of the results by hand, then load them.
                </div>
              )}
            </section>
          </>
        )}
      </main>

      <footer>
        Live cameras are shown either through their own platform's embed player or under an
        open licence, with the source credited on every camera. Cameras marked <b>D</b> are
        catalogue entries only and open on the operator's own site.{" "}
        <b>Not available in the United Kingdom</b> while the Online Safety Act's age-assurance
        duties are beyond what a site this size can properly discharge.
        <div class="legend">
          <span><i style="background:var(--tileA)" /> Tier A — platform embed</span>
          <span><i style="background:var(--tileB)" /> Tier B — open licence, zoomable</span>
          <span><i style="background:var(--tileC)" /> Tier C — operator opt-in</span>
          <span><i style="background:var(--tileD)" /> Tier D — link-out</span>
        </div>
      </footer>

      {open && (
        <Detail cam={open} stat={snap?.stats[open.id]} signedIn={signedIn}
                fav={favs.has(open.id)} onFav={() => toggleFav(open.id)}
                onBack={() => setQ({ ...q, cam: "" })} onSignIn={() => setAuthOpen(true)}
                onReport={() => report("camera", open.id)} />
      )}
      {authOpen && <Auth onClose={() => setAuthOpen(false)}
                         onDone={() => { setAuthOpen(false); api.me().then(setMe); }} />}
    </>
  );
}

render(<App />, document.getElementById("app")!);
