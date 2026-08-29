import type { CamPublic, CamStat } from "../../../worker/lib/types";
import { posterSvg, ytThumb, localHour } from "../lib/poster";

const CAT: Record<string, string> = { beach:"Beach", mountain:"Mountain", city:"City",
  wildlife:"Wildlife", harbour:"Harbour", airport:"Airport", ski:"Ski", traffic:"Traffic",
  weather:"Weather", space:"Space", volcano:"Volcano" };
const fmt = (n: number) => n.toLocaleString("en-US");

export function Tile({ cam, stat, km, onOpen }:
  { cam: CamPublic; stat?: CamStat; km: number; onOpen: (id: string) => void }) {
  const linkOut = cam.t === "D";
  const hh = String(localHour(cam.tz)).padStart(2, "0");
  const spike = (stat?.z ?? 0) >= 4 && stat?.v ? stat.v : 0;

  return (
    <button class="tile" onClick={() => (linkOut ? window.open(cam.xu, "_blank", "noopener") : onOpen(cam.id))}>
      <div class="poster">
        {cam.t === "A" && cam.yt
          ? <img src={ytThumb(cam.yt)} alt="" loading="lazy" decoding="async"
                 width={320} height={180} style="width:100%;height:100%;object-fit:cover;display:block" />
          : <div dangerouslySetInnerHTML={{ __html: posterSvg(cam.id, cam.ca, cam.tz) }} />}
        {!linkOut && stat?.live === 1 && <span class="tally"><i />LIVE</span>}
        <span class="tierbadge" style={`background:var(--tile${cam.t})`} title={`Tier ${cam.t}`}>{cam.t}</span>
        {!linkOut && stat?.v != null && <span class="watch mono">{fmt(stat.v)}</span>}
      </div>
      <div class="tmeta">
        <div class="tname">{cam.n}</div>
        <div class="tsub">
          {cam.cn}<span class="sep">·</span>{CAT[cam.ca]}<span class="sep">·</span>
          <span class="mono">{fmt(Math.round(km))} km</span>
        </div>
        <div class="tsub">
          {linkOut
            ? <span class="linkout">opens on the operator's own site</span>
            : <>
                {spike > 0 && <><span class="trend">▲ z {stat!.z.toFixed(1)}</span><span class="sep">·</span></>}
                <span class="mono">{hh}:00 local</span>
              </>}
        </div>
      </div>
    </button>
  );
}
