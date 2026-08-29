import type { Snapshot } from "../../../worker/lib/types";

const j = async (r: Response) => {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as any).e ?? `request failed (${r.status})`);
  return body as any;
};

export const api = {
  snapshot: (): Promise<Snapshot> => fetch("/api/snapshot").then(j),
  where:    (): Promise<{ cc: string }> => fetch("/api/where").then(j),
  me:       () => fetch("/api/me").then(j),
  signup:   (b: unknown) => fetch("/api/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(j),
  login:    (b: unknown) => fetch("/api/auth/login",  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(j),
  logout:   () => fetch("/api/auth/logout", { method: "POST" }).then(j),
  fav:      (id: string, on: boolean) => fetch(`/api/fav/${id}`, { method: on ? "POST" : "DELETE" }).then(j),
  report:   (b: unknown) => fetch("/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(j),
};

/** Approximate home coordinates per country, used only to rank "near you".
 *  Deliberately coarse: we are ordering a grid, not navigating. */
export const CC_HOME: Record<string, [number, number, string]> = {
  CN:[39.9,116.4,"Beijing"], US:[39.8,-98.6,"the United States"], GB:[51.5,-0.1,"London"],
  JP:[35.7,139.7,"Tokyo"], DE:[52.5,13.4,"Berlin"], FR:[48.9,2.3,"Paris"], IT:[41.9,12.5,"Rome"],
  ES:[40.4,-3.7,"Madrid"], NL:[52.4,4.9,"Amsterdam"], SE:[59.3,18.1,"Stockholm"],
  IS:[64.1,-21.9,"Reykjavík"], CA:[45.4,-75.7,"Ottawa"], AU:[-33.9,151.2,"Sydney"],
  NZ:[-41.3,174.8,"Wellington"], IN:[28.6,77.2,"Delhi"], SG:[1.35,103.8,"Singapore"],
  KR:[37.6,127.0,"Seoul"], TW:[25.0,121.6,"Taipei"], HK:[22.3,114.2,"Hong Kong"],
  BR:[-15.8,-47.9,"Brasília"], AR:[-34.6,-58.4,"Buenos Aires"], ZA:[-26.2,28.0,"Johannesburg"],
  KE:[-1.3,36.8,"Nairobi"], AE:[25.2,55.3,"Dubai"], PT:[38.7,-9.1,"Lisbon"],
  CH:[46.9,7.4,"Bern"], NO:[59.9,10.8,"Oslo"], XX:[20,0,"you"],
};

export function haversineKm(a: number, b: number, c: number, d: number): number {
  const R = 6371, p = Math.PI / 180;
  const dLa = (c - a) * p, dLo = (d - b) * p;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
