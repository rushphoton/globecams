import type { Env } from "./types";

/* PBKDF2-SHA256 via WebCrypto. No native module, no dependency, works in the
 * Workers runtime. 210,000 iterations is the OWASP 2023 figure for PBKDF2-SHA256. */
const ITER = 210_000;
const enc = new TextEncoder();

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));

export async function hashPw(pw: string, saltB64?: string) {
  const salt = saltB64
    ? Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, key, 256);
  return { hash: b64(bits), salt: b64(salt.buffer as ArrayBuffer) };
}

export async function verifyPw(pw: string, hash: string, salt: string) {
  const got = await hashPw(pw, salt);
  // constant-time compare
  if (got.hash.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= got.hash.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

export const rid = () => crypto.randomUUID().replace(/-/g, "");

export interface SessionUser { id: string; handle: string; role: string; emailOk: boolean; banned: boolean }

export async function currentUser(env: Env, req: Request): Promise<SessionUser | null> {
  const sid = (req.headers.get("Cookie") ?? "").match(/(?:^|;\s*)gc_s=([a-f0-9]{32})/)?.[1];
  if (!sid) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.handle, u.role, u.email_ok, u.banned_until
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ?1 AND s.expires_at > datetime('now')`).bind(sid).first<any>();
  if (!row) return null;
  return {
    id: row.id, handle: row.handle, role: row.role,
    emailOk: !!row.email_ok,
    banned: !!row.banned_until && row.banned_until > new Date().toISOString(),
  };
}

export function sessionCookie(id: string, days = 30) {
  return `gc_s=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${days * 86400}`;
}
export const clearCookie = "gc_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";

/** CSRF: every mutation checks Origin against the request host. Combined with
 *  SameSite=Lax this closes cross-site posting and cross-site socket hijack. */
export function sameOrigin(req: Request): boolean {
  const o = req.headers.get("Origin");
  if (!o) return req.method === "GET" || req.method === "HEAD";
  try { return new URL(o).host === new URL(req.url).host; } catch { return false; }
}
