import type { Env } from "./types";

export type Verdict = { ok: boolean; label: "clean" | "flagged" | "blocked"; layer: number; scores?: string };

/* Layer 2. Deliberately short and boring. The CSAM-adjacent set is a hard block
 * with no appeal and it also pages a human — see routes/admin. Extend by
 * editing this list, never by loosening the layer-4 threshold. */
const HARD_BLOCK = ["__csam_placeholder__"];   // populate from a curated list at deploy time
const DENY = ["kys", "killyourself"];
const LEET: Record<string, string> = { "0":"o","1":"i","3":"e","4":"a","5":"s","7":"t","@":"a","$":"s" };

function fold(s: string): string {
  return s.toLowerCase().replace(/[013457@$]/g, (c) => LEET[c] ?? c).replace(/[^a-z]/g, "");
}

/** Layer 1: structural. No network, sub-millisecond, rejects roughly the cheap
 *  half of abuse before anything else runs. */
export function structural(raw: string): Verdict | null {
  const body = raw.normalize("NFC").replace(/[​-‏‪-‮⁦-⁩﻿]/g, "").trim();
  if (body.length < 1 || body.length > 500) return { ok: false, label: "blocked", layer: 1 };
  if ((body.match(/https?:\/\//g) ?? []).length > 1) return { ok: false, label: "blocked", layer: 1 };
  const letters = body.replace(/[^a-zA-Z]/g, "");
  if (letters.length > 12 && letters === letters.toUpperCase()) return { ok: false, label: "flagged", layer: 1 };
  if (/(.)\1{9,}/.test(body)) return { ok: false, label: "flagged", layer: 1 };
  return null;
}

/** Layer 2: wordlist over a leetspeak-folded copy. */
export function wordlist(raw: string): Verdict | null {
  const f = fold(raw);
  if (HARD_BLOCK.some((w) => w !== "__csam_placeholder__" && f.includes(w)))
    return { ok: false, label: "blocked", layer: 2, scores: JSON.stringify({ hard: true }) };
  if (DENY.some((w) => f.includes(w))) return { ok: false, label: "blocked", layer: 2 };
  return null;
}

/**
 * Layer 4: Workers AI Llama Guard. 10,000 Neurons/day free on the Workers Free
 * plan — no vendor account, no card, no key.
 *
 * Fails OPEN on error or timeout, marking the message `flagged` for retrospective
 * review: a moderation outage must never silence the site. The whole vendor
 * surface is this one function, because Google Perspective — the other free
 * option — is switched off on 31 December 2026 and anything built on it would
 * need a forced migration inside four months.
 */
export async function model(env: Env, body: string): Promise<Verdict> {
  try {
    const r = (await Promise.race([
      env.AI.run("@cf/meta/llama-guard-3-8b" as never, {
        messages: [{ role: "user", content: body }],
      } as never),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2500)),
    ])) as { response?: { safe?: boolean; categories?: string[] } };
    const safe = r?.response?.safe !== false;
    return safe
      ? { ok: true, label: "clean", layer: 4 }
      : { ok: false, label: "blocked", layer: 4, scores: JSON.stringify(r.response?.categories ?? []) };
  } catch {
    return { ok: true, label: "flagged", layer: 4, scores: JSON.stringify({ failOpen: true }) };
  }
}

/** The whole chain, cheapest first. Ordering is a LATENCY optimisation, not a
 *  cost one — layer 4 is free but costs ~200ms on the hot path of a live chat. */
export async function moderate(env: Env, body: string): Promise<Verdict> {
  return structural(body) ?? wordlist(body) ?? (await model(env, body));
}
