/**
 * Trending = how unusual this camera's audience is *for itself, right now* —
 * never raw popularity, which just ranks famous places.
 *
 * The denominator floor is load-bearing. A camera with a perfectly stable
 * audience has sigma -> 0, and without a floor any twitch produces an infinite
 * score. sqrt(mu) is the Poisson counting-noise floor: the variation you should
 * expect from counting alone.
 */
export function zscore(viewers: number, mu: number, sd: number): number {
  const denom = Math.max(sd, Math.sqrt(Math.max(mu, 1)), 5);
  return (viewers - mu) / denom;
}

export const ALERT_Z = 4;      // statistical gate
export const ALERT_FLOOR = 150; // absolute gate: a jump from 3 to 30 is huge and dull
export const ALERT_COOLDOWN_MS = 6 * 3600_000;

export function isAlert(z: number, viewers: number): boolean {
  return z >= ALERT_Z && viewers >= ALERT_FLOOR;
}

/**
 * Exponentially-weighted baseline, one slot per hour of the local day.
 *
 * The build plan specified 168 hour-of-week slots against 28 days of history in
 * a table. On the free tier there is no history table, and 168 slots need eight
 * weeks to converge — which is exactly when the launch audience is watching. 24
 * slots converge seven times faster and capture the day/night cycle, which is
 * the dominant seasonality. Widen to 168 once eight weeks of data exist.
 */
export const SLOTS = 24;
const ALPHA = 1 / 28;   // ~28-observation memory, one observation per slot per day

export function updateBaseline(mu: number, varr: number, x: number): [number, number] {
  if (mu === 0 && varr === 0) return [x, Math.max(x * 0.15, 1) ** 2];  // cold start
  const d = x - mu;
  const nextMu = mu + ALPHA * d;
  const nextVar = (1 - ALPHA) * (varr + ALPHA * d * d);
  return [nextMu, nextVar];
}

export function slotOf(tzOffset: number, now = new Date()): number {
  return ((now.getUTCHours() + tzOffset) % 24 + 24) % 24;
}
