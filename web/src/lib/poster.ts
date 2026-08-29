/** Generated placeholder frames. Deliberately not hotlinked: a still pulled
 *  from a closed site is a reproduction on a commercial page with no licence.
 *  Tier A uses YouTube's own thumbnail URL, which YouTube serves for embeds.
 *  Tier B/C use a poster we captured under licence and stored in R2.
 *  Everything else falls back to this drawing. */
const SKY: [string,string,string][] = [
 ["#0A1230","#1B2A4A","#0E1526"],["#0A1230","#1B2A4A","#0E1526"],["#0B1332","#1E2B4D","#0E1526"],
 ["#0D1636","#243358","#101829"],["#1B2050","#4A4270","#141B2C"],["#2A2C5A","#C97A55","#1C2033"],
 ["#3A5F96","#E8A878","#25303F"],["#4A90C4","#BCDCEE","#3A4A52"],["#4189C8","#B6D9F0","#3D4E56"],
 ["#3F86C9","#AFD6F1","#3F5158"],["#3D84CA","#A9D4EF","#41545B"],["#3B82CB","#A6D2EE","#41545B"],
 ["#3A81CC","#A4D1EE","#41545B"],["#3B82CB","#A6D2EE","#41545B"],["#3D84CA","#A9D4EF","#40535A"],
 ["#3F86C9","#AFD6F1","#3E5158"],["#3D6BA8","#EBB07A","#39464E"],["#35558F","#F0A862","#333F48"],
 ["#22305C","#D4694E","#252E3B"],["#1A2650","#A8523F","#1B2331"],["#0F1A3E","#3E3059","#12192A"],
 ["#0C1533","#28305A","#101728"],["#0B1331","#1F2A4E","#0F1626"],["#0A1230","#1B2A4A","#0E1526"]];

const SIL: Record<string,string> = {
 mountain:"M0 180 L60 96 L96 128 L142 72 L210 148 L250 118 L320 180 Z",
 ski:"M0 180 L52 88 L88 124 L138 64 L200 142 L246 106 L320 180 Z",
 volcano:"M0 180 L86 180 L132 78 L152 70 L176 78 L228 180 L320 180 Z",
 city:"M0 180 L0 132 L22 132 L22 108 L44 108 L44 138 L66 138 L66 88 L92 88 L92 122 L116 122 L116 66 L140 66 L140 116 L166 116 L166 96 L192 96 L192 130 L216 130 L216 74 L240 74 L240 126 L266 126 L266 106 L292 106 L292 136 L320 136 L320 180 Z",
 airport:"M0 180 L0 152 L118 152 L118 96 L128 96 L128 60 L138 60 L138 152 L320 152 L320 180 Z",
 harbour:"M0 180 L0 140 L46 140 L46 96 L54 96 L54 140 L120 140 L120 84 L128 84 L128 140 L188 140 L188 104 L196 104 L196 140 L320 140 L320 180 Z",
 beach:"M0 180 L0 150 Q80 138 160 150 Q240 162 320 148 L320 180 Z",
 wildlife:"M0 180 L0 146 Q24 116 48 146 Q72 112 100 146 Q126 122 152 146 Q182 108 214 146 Q244 120 272 146 Q296 124 320 146 L320 180 Z",
 traffic:"M0 180 L0 154 L320 154 L320 180 Z",
 weather:"M0 180 L0 158 Q160 150 320 158 L320 180 Z",
 space:"M0 180 Q160 96 320 180 Z"};

export const localHour = (tz: number, d = new Date()) => ((d.getUTCHours() + tz) % 24 + 24) % 24;

export function posterSvg(id: string, cat: string, tz: number): string {
  const h = localHour(tz), s = SKY[h]!, night = h < 6 || h > 19, gid = "g" + id;
  const seed = id.charCodeAt(0) + id.charCodeAt(id.length - 1);
  const sun = night
    ? `<circle cx="248" cy="42" r="11" fill="#E8ECF5" opacity=".85"/><circle cx="243" cy="39" r="10" fill="${s[0]}"/>`
    : `<circle cx="248" cy="44" r="14" fill="#FFF3C9" opacity=".9"/>`;
  const stars = night ? Array.from({ length: 16 }, (_, i) => {
      const x = (i * 97 + seed * 13) % 320, y = (i * 41) % 84 + 6;
      return `<circle cx="${x}" cy="${y}" r="${i % 3 ? .9 : 1.4}" fill="#fff" opacity="${i % 3 ? .5 : .8}"/>`;
    }).join("") : "";
  const hills = (cat === "traffic" || cat === "weather" || cat === "wildlife")
    ? `<path d="M0 154 L44 126 L84 148 L128 114 L176 146 L228 122 L272 148 L320 130 L320 180 L0 180 Z" fill="${s[2]}" opacity=".55"/>` : "";
  const lanes = cat === "traffic"
    ? `<path d="M40 180 L134 154 M150 180 L182 154 M250 180 L214 154" stroke="#E9EDF2" stroke-width="3" stroke-dasharray="9 11" opacity=".75"/>` : "";
  const plume = cat === "volcano"
    ? `<ellipse cx="154" cy="52" rx="30" ry="19" fill="#C9CDD6" opacity=".55"/><ellipse cx="168" cy="34" rx="22" ry="14" fill="#DDE1E8" opacity=".4"/>` : "";
  const lit = (cat === "city" || cat === "harbour" || cat === "airport") && night
    ? Array.from({ length: 26 }, (_, i) =>
        `<rect x="${(i * 23 + 9 + seed) % 310}" y="${100 + ((i * 17) % 56)}" width="3" height="4" fill="#FFD98A" opacity=".85"/>`).join("") : "";
  return `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
<stop offset="0%" stop-color="${s[0]}"/><stop offset="100%" stop-color="${s[1]}"/></linearGradient></defs>
<rect width="320" height="180" fill="url(#${gid})"/>${stars}${sun}${plume}${hills}
<path d="${SIL[cat] ?? SIL.weather}" fill="${s[2]}"/>${lanes}${lit}</svg>`;
}

/** YouTube serves thumbnails for embeddable videos; using them keeps us inside
 *  the embed relationship rather than copying a frame ourselves. */
export const ytThumb = (ytId: string) => `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
