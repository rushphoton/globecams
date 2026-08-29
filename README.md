# GlobeCams

Live cameras from around the world in one place. Geo-personalised home grid, sorting by
country / continent / popularity / watchers, alerts when a camera is unusually busy, and
live chat under each one.

**Runs on the Cloudflare free tier at $0/month.** The only money anywhere near this
project is $6 every three years for a DMCA agent, and that is optional.

---

## What you need before you start

Three accounts, all free, none needs a card:

| # | Account | Where | Why |
|---|---|---|---|
| 1 | GitHub | github.com | Holds the code and does the deploying |
| 2 | Cloudflare | dash.cloudflare.com/sign-up | Runs the site |
| 3 | Google Cloud | console.cloud.google.com | The YouTube key that finds cameras |

---

## Part 1 — get it running on your own computer

Everything below is typed into a **terminal**. On Windows that is the app called
**PowerShell**: press the Windows key, type `powershell`, press Enter. A window with a
text prompt appears. You type a line, press Enter, and wait for the prompt to come back
before typing the next one.

**Step 1. Install Node.js.** Go to https://nodejs.org and download the button marked
**LTS**. Run the installer, click Next until it finishes. Then close PowerShell, open it
again, and check it worked:

```
node --version
```
*You should see something like `v22.11.0`. If you see "not recognized", the installer did
not finish — run it again.*

**Step 2. Get the code into a folder.** This puts it on your Desktop:

```
cd $HOME\Desktop
git clone https://github.com/YOUR-USERNAME/globecams.git
cd globecams
```
*If `git` is "not recognized", install it from https://git-scm.com/download/win first,
then close and reopen PowerShell.*

**Step 3. Install the project's own pieces.** This downloads about 200 small libraries
into the folder. It takes a minute and prints a lot of text; warnings are normal.

```
npm install
```
*You should end with a line like `added 204 packages`.*

**Step 4. Create the local database and fill it with demo cameras.**

```
npm run db:local
npm run seed:local
```
*You should see `16 cameras` loaded. These are demonstration entries so the site has
something to show. They are stamped as unverified and the code physically refuses to
publish them — see "Why the site looks empty" below.*

**Step 5. Start it.**

```
npm run dev
```
*Leave this window open — it keeps the site running. Open a browser and go to
**http://localhost:5173**. To stop it later, click the PowerShell window and press
`Ctrl` and `C` together.*

---

## Part 2 — put it on the internet, still free

### The short way: let GitHub do it

If the repository is on GitHub with three secrets set, the whole of Part 2 is two
clicks. Go to the repository's **Actions** tab, pick **bootstrap cloudflare**, press
**Run workflow**. It creates the database, the key-value store and the file bucket,
writes their ids back into `wrangler.toml`, applies the schema, stores the Worker's
secrets, builds, and deploys. It is safe to run more than once — every step checks
whether the thing already exists before creating it.

The secrets it needs, under **Settings → Secrets and variables → Actions**:

| Secret | Where it comes from | Required |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare dashboard → My Profile → API Tokens → *Edit Cloudflare Workers* template, plus **D1: Edit** | yes |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard, right-hand side of the Workers overview page | yes |
| `ADMIN_TOKEN` | Invent a long random string. It is what lets CI drive the admin routes | yes |
| `SITE_URL` | The `https://…workers.dev` address the first deploy prints | after the first deploy |
| `YOUTUBE_API_KEY` | Google Cloud → enable YouTube Data API v3 → create an API key | for real cameras |
| `ADMIN_EMAIL` | The email you will sign up with. That account becomes the operator | recommended |

### Filling it with cameras, without touching a terminal

**Actions → ingest cameras → Run workflow**, and choose:

| Choice | What it does |
|---|---|
| `status` | Prints what is in the catalogue, the budget spent, and the last twenty operations |
| `refresh` | Rebuilds the public snapshot immediately instead of waiting for the cron |
| `youtube` | Discovers live YouTube cameras, geolocates them from their titles, verifies each one is embeddable, and admits the ones that pass |
| `probe` | Fetches a list of URLs **from Cloudflare's network** and reports what actually came back — the way to test a candidate feed before trusting it |

Ingestion deliberately runs inside the deployed Worker rather than on a build
machine, so a camera is admitted only if it was observed working from the same
network that will serve it.

### The long way: do it yourself from a terminal

**Step 1. Log in to Cloudflare from the terminal.** This opens your browser once:

```
npx wrangler login
```

**Step 2. Create the three free resources.** Each command prints a block of text
containing an `id`.

```
npx wrangler d1 create globecams
npx wrangler kv namespace create STATS
npx wrangler r2 bucket create globecams-posters
```

**Step 3. Paste those two ids into `wrangler.toml`.** Open that file in Notepad and
replace the two lines that say `PLACEHOLDER_...` with the ids the commands printed. The
D1 id goes on the `database_id` line; the KV id goes on the `id` line under
`kv_namespaces`.

**Step 4. Add the YouTube key.** Get one at
https://console.cloud.google.com/apis/library/youtube.googleapis.com — click **Enable**,
then **Create credentials → API key**. Then:

```
npx wrangler secret put YOUTUBE_API_KEY
```
*It asks you to paste the key. Nothing appears on screen as you paste — that is normal.
Press Enter.*

**Step 5. Create the tables on the real database and deploy.**

```
npm run db:remote
npm run deploy
```
*The last line printed is your address, something like
`https://globecams.YOUR-NAME.workers.dev`. That is the live site.*

---

## Part 3 — fill it with real cameras

The demo entries are placeholders. Real ones come from the ingestion scripts:

```
$env:YOUTUBE_API_KEY="paste-your-key-here"
node ingest/youtube.mjs --out=out/youtube.json
```

This searches YouTube for cameras that have been streaming continuously for more than
twenty hours **and** whose owner has left embedding switched on — that flag is the
licence, which is why anything without it is dropped. It writes a file listing what it
found, and then tells you the one thing you have to do by hand:

> **Open fifty of them at random, watch ten seconds of each, and check the place matches
> the name.** The gate is 48 out of 50. This is the only test no code can perform, it
> takes about twenty minutes, and skipping it is how the site ships broken.

Then load them:

```
node db/seed/load.mjs --remote --file=out/youtube.json
```

---

## Why the site looks empty at first

By design. A camera only appears once someone has actually read its licence and recorded
the date. The demo entries are stamped `DEMO - unverified`, and two separate things
refuse them: the query that builds the public list, and a check that runs before every
deploy. An unverified camera cannot reach the public site by accident.

---

## Everyday commands

| What you want | Type this |
|---|---|
| Run it locally | `npm run dev` |
| Run the tests | `npm test` |
| Check for mistakes | `npm run typecheck` |
| Check the safety guards | `node scripts/ci-guard.mjs` |
| Publish a change | `git add -A; git commit -m "what changed"; git push` |

Pushing to `main` deploys automatically. **Never deploy from your own machine** — if the
Cloudflare dashboard is slow or blocked where you are, GitHub is the path that still
works.

---

## Emergency

| Situation | Do this |
|---|---|
| Chat is being abused | `POST /api/admin/killswitch/on` — freezes every room instantly, works from a phone |
| A camera owner objects | `POST /api/admin/takedown/:id` — hides it in seconds, argue afterwards |
| The bill is not zero | Open `/admin`, look at duration by room, lower the room cap in KV (`cfg:roomCap`) |

---

## What it costs

| Resource | Free allowance | What we use | Source |
|---|---|---|---|
| Workers requests | 100,000/day | ~60,000/day at 5k visitors | Cloudflare Workers pricing |
| Static assets | free and unlimited | the entire front end | Cloudflare Workers pricing |
| D1 rows written | 100,000/day | under 5,000/day | Cloudflare D1 pricing |
| KV writes | 1,000/day | 432/day, enforced by a CI guard | Cloudflare KV pricing |
| Durable Object duration | 13,000 GB-s/day | capped at 3 open rooms | Cloudflare DO pricing |
| R2 | 10 GB, egress free | posters, well under | Cloudflare R2 pricing |
| Workers AI | 10,000 Neurons/day | chat moderation | Cloudflare Workers AI pricing |
| YouTube Data API | 10,000 units/day | 8,912/day | YouTube quota docs |
| Domain | `*.workers.dev` free | the launch address | — |

**Total: $0/month.** The one thing free tiers do not buy is headroom: the ceilings are
listed above so you can see which one you hit first. It is Durable Object duration, and
it arrives at roughly four simultaneously-busy chat rooms.

## Licence and conduct

Cameras are shown through their own platform's embed player or under an open licence,
credited on every card. Cameras that permit neither are catalogue entries that open on
the operator's own site — no image, no embed, no chat. Takedown requests are honoured
within 24 hours before any argument about whether they are correct.

Not available in the United Kingdom. See §5.3 of the build plan.
