# GlobeCams — notes for any session picking this up

Read `01_GlobeCams_Build_Plan.pdf` (§1 licensing, §3 architecture, §6 cost) before changing
anything structural. The short version of what will bite you:

## Five things that look like details and are not

1. **`ctx.acceptWebSocket()`, never `ws.accept()`.** The second one silently disables
   Durable Object hibernation and turns an $8/month bill into a $500 one with no error
   message. `scripts/ci-guard.mjs` greps for it.

2. **Tier D rows must never have a `poster_key`.** A still hotlinked from a closed
   aggregator is a reproduction on a commercial page with no licence. It is a database
   CHECK, so the insert simply fails — do not "fix" the constraint.

3. **One autoplaying player per route, and nothing may overlap the YouTube iframe.** Both
   are YouTube Required Minimum Functionality rules, i.e. contract terms. Zoom therefore
   exists on tier B only. This is not a gap to close.

4. **KV writes are capped at 1,000/day on the free plan.** Every cron that writes KV is
   declared in `worker/cron/kv-writes.json` and the guard multiplies it out. The budget
   counter deliberately lives in D1 (100,000 writes/day) because the reaper runs every
   minute.

5. **No ads on any page carrying tier-A content.** YouTube's ToS bars selling advertising
   where its content is "the primary basis for such sales."

## Layout
```
db/schema.sql          the licensing rules, as CHECK constraints
worker/index.ts        Hono API — auth, chat upgrade, reports, admin, cron dispatch
worker/do/CamRoom.ts   one chat room, hibernating sockets, sharded naming from day one
worker/cron/jobs.ts    poll -> KV snapshot; hourly EWMA baseline; room reaper
worker/lib/            zscore, moderation chain, auth, geo, free-tier budget
web/                   Preact SPA, served as static assets (free and unlimited)
ingest/                catalogue builders — the actual asset
scripts/ci-guard.mjs   the gates that cannot be unit tests
```

## Commands
`npm run dev` · `npm test` · `npm run typecheck` · `node scripts/ci-guard.mjs` ·
`npm run db:local` · `npm run seed:local` · `npm run build`

Deploy only through GitHub Actions.
