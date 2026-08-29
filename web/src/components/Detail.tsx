import { useState } from "preact/hooks";
import type { CamPublic, CamStat } from "../../../worker/lib/types";
import { posterSvg, localHour } from "../lib/poster";
import { Chat } from "./Chat";

const CAT: Record<string,string> = { beach:"Beach", mountain:"Mountain", city:"City",
  wildlife:"Wildlife", harbour:"Harbour", airport:"Airport", ski:"Ski", traffic:"Traffic",
  weather:"Weather", space:"Space", volcano:"Volcano" };

export function Detail({ cam, stat, signedIn, fav, onFav, onBack, onSignIn, onReport }: {
  cam: CamPublic; stat?: CamStat; signedIn: boolean; fav: boolean;
  onFav: () => void; onBack: () => void; onSignIn: () => void; onReport: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const zoomable = cam.t === "B";           // see the tier table in section 1.2
  const hh = String(localHour(cam.tz)).padStart(2, "0");

  return (
    <div class="detail on" role="dialog" aria-modal="true" aria-label={cam.n}>
      <div class="dhead">
        <button class="back" onClick={onBack}>← Back to the wall</button>
        <span class="mono" style="font-size:11.5px;color:var(--muted)">
          {cam.la.toFixed(3)}, {cam.lo.toFixed(3)}
        </span>
        <div style="margin-left:auto;display:flex;gap:8px">
          <button class="back" onClick={onFav} aria-pressed={fav}>{fav ? "★ Saved" : "☆ Save"}</button>
          <button class="back" onClick={onReport}>Report</button>
        </div>
      </div>

      <div class="dwrap">
        {/* Tier A: the official player, clean. No overlay may sit in front of any
            part of it — not the title, not the watcher count, not a hover state.
            All chrome lives outside this box. */}
        {cam.t === "A" && cam.yt ? (
          <div class="yt-frame">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${cam.yt}?autoplay=1&mute=1&playsinline=1`}
              title={cam.n} allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin" />
          </div>
        ) : (
          <div class="stage">
            <div style={`transform:scale(${zoom});transform-origin:center;transition:transform .18s`}
                 dangerouslySetInnerHTML={{ __html: posterSvg(cam.id, cam.ca, cam.tz) }} />
          </div>
        )}

        {zoomable ? (
          <div class="zoombar">
            <span class="zlabel">Zoom</span>
            <input type="range" min={1} max={6} step={0.1} value={zoom}
                   onInput={(e) => setZoom(+(e.target as HTMLInputElement).value)} aria-label="Zoom" />
            <span class="zlabel mono">{zoom.toFixed(1)}×</span>
            <span class="zlabel">drag to pan · double-tap to reset</span>
          </div>
        ) : (
          <div class="zoombar">
            <div class="zblock">
              <b>Zoom is unavailable on tier {cam.t}.</b>{" "}
              {cam.t === "A"
                ? "YouTube's Required Minimum Functionality forbids any overlay in front of the player, and the frame is theirs, not ours. Theatre mode and the player's own fullscreen are the substitutes."
                : "This camera is embedded with the operator's own snippet, so the frame is not ours to transform."}
            </div>
          </div>
        )}

        <div class="attr">{cam.at}</div>
        <h1 class="dtitle">{cam.n}</h1>
        <div class="dsub">{cam.cn} · {CAT[cam.ca]} · {cam.co}</div>

        <div class="dmeta">
          <div><div class="k">Watching</div><div class="v mono">
            {stat?.v != null ? stat.v.toLocaleString("en-US") : "—"}</div></div>
          <div><div class="k">Source</div><div class="v mono">
            {stat?.s === "yt" ? "YouTube" : stat?.s === "int" ? "here" : "—"}</div></div>
          <div><div class="k">Local time</div><div class="v mono">{hh}:00</div></div>
          <div><div class="k">Trend</div><div class="v mono">z {(stat?.z ?? 0).toFixed(1)}</div></div>
          <div><div class="k">Tier</div><div class="v mono">{cam.t}</div></div>
        </div>

        <Chat camId={cam.id} signedIn={signedIn} viewers={stat?.v ?? null} onSignIn={onSignIn} />
      </div>
    </div>
  );
}
