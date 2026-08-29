/**
 * Geo-personalisation with zero privacy exposure.
 *
 * Cloudflare hands the Worker the visitor's country at the edge. We read it,
 * rank with it, and discard it. No IP is stored, no third-party geo-IP vendor
 * is called, and nothing here is ever written to D1 — which is why the site
 * needs no consent banner for personalisation. The CI grep in scripts/ci-guard
 * fails the build if any of these identifiers appear under db/.
 */
export function countryOf(req: Request): string {
  return (req.headers.get("cf-ipcountry") ?? "XX").toUpperCase();
}

/** The UK is geo-blocked at launch. The Online Safety Act binds user-to-user
 *  services "likely to be accessed by children" with no small-service exemption,
 *  requires "highly effective" age assurance, and carries a ceiling of the
 *  greater of GBP 18m or 10% of qualifying worldwide revenue. A one-person site
 *  with free-text chat cannot discharge those duties. Revisit when it can. */
export const BLOCKED = new Set(["GB"]);
export const isBlocked = (cc: string) => BLOCKED.has(cc);

export function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371, p = Math.PI / 180;
  const dLa = (bLat - aLat) * p, dLo = (bLon - aLon) * p;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(aLat * p) * Math.cos(bLat * p) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
