import { DurableObject } from "cloudflare:workers";
import type { Env, RoomState } from "../lib/types";
import { moderate } from "../lib/moderate";

const MAX_HISTORY = 200;
const IDLE_CLOSE_MS = 15 * 60_000;
const OPEN_AT_VIEWERS = 25;
const SHARD_AT_SOCKETS = 2_000;      // see the sharding trap in section 3.4
const RATE_NORMAL = { n: 5, per: 10_000 };
const RATE_SLOW   = { n: 1, per: 10_000 };
const SLOW_AT_MSG_PER_SEC = 20;

interface Att { uid: string | null; handle: string; joined: number; hits: number[] }

/**
 * One chat room. Sockets are accepted with ctx.acceptWebSocket() — NOT
 * ws.accept() — so the runtime evicts this object from memory between messages
 * while the connections stay open. Using ws.accept() silently disables
 * hibernation and turns an $8/month bill into a $500 one with no error message,
 * which is why scripts/ci-guard.mjs greps for it.
 */
export class CamRoom extends DurableObject<Env> {
  private msgs: { id: string; h: string; b: string; t: number }[] = [];
  private state: RoomState = "closed";
  private recent: number[] = [];       // message timestamps, for slow-mode detection

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.msgs = (await ctx.storage.get("msgs")) ?? [];
      this.state = (await ctx.storage.get("state")) ?? "closed";
    });
  }

  private sockets() { return this.ctx.getWebSockets(); }
  private att(ws: WebSocket): Att {
    return (ws.deserializeAttachment() as Att) ?? { uid: null, handle: "guest", joined: Date.now(), hits: [] };
  }
  private broadcast(o: unknown) {
    const s = JSON.stringify(o);
    for (const ws of this.sockets()) { try { ws.send(s); } catch { /* closing */ } }
  }
  private presence() {
    this.broadcast({ k: "presence", n: this.sockets().length, state: this.state });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname.endsWith("/state")) {
      return Response.json({ state: this.state, n: this.sockets().length, msgs: this.msgs.slice(-50) });
    }
    if (url.pathname.endsWith("/admin")) {
      const { action, reason, by } = await req.json<{ action: string; reason?: string; by?: string }>();
      if (action === "freeze") { this.state = "frozen"; await this.ctx.storage.put("state", this.state);
        this.broadcast({ k: "frozen", reason: reason ?? "A moderator froze this room." }); }
      if (action === "open")   { this.state = "open";   await this.ctx.storage.put("state", this.state); }
      if (action === "close")  { this.state = "closed"; await this.ctx.storage.put("state", this.state);
        for (const ws of this.sockets()) { try { ws.close(1000, "room closed"); } catch {} } }
      if (action === "purge")  { this.msgs = []; await this.ctx.storage.put("msgs", this.msgs);
        this.broadcast({ k: "purged", by }); }
      this.presence();
      return Response.json({ ok: true, state: this.state });
    }

    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });

    const pair = new WebSocketPair();
    const [client, server] = [pair[0]!, pair[1]!];

    // HIBERNATION. Do not replace with server.accept().
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      uid: url.searchParams.get("uid"),
      handle: url.searchParams.get("handle") ?? "guest",
      joined: Date.now(), hits: [],
    } satisfies Att);

    if (this.state === "closed" && this.sockets().length >= OPEN_AT_VIEWERS) {
      this.state = "open";
      await this.ctx.storage.put("state", this.state);
    }
    await this.ctx.storage.setAlarm(Date.now() + IDLE_CLOSE_MS);
    server.send(JSON.stringify({ k: "hello", state: this.state, n: this.sockets().length,
                                 msgs: this.msgs.slice(-50) }));
    this.presence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string") return;
    let m: { k: string; b?: string; e?: string };
    try { m = JSON.parse(raw); } catch { return; }

    if (m.k === "rx" && m.e) { this.broadcast({ k: "rx", e: m.e }); return; }
    if (m.k !== "say" || !m.b) return;

    const a = this.att(ws);
    if (this.state === "frozen") return ws.send(JSON.stringify({ k: "nope", why: "This room is read-only." }));
    if (this.state === "closed") return ws.send(JSON.stringify({ k: "nope", why: "Chat is not open on this camera yet." }));
    // Read is open to everyone; posting requires a verified account. This is the
    // only configuration that gives a ban that actually sticks and an audit trail.
    if (!a.uid) return ws.send(JSON.stringify({ k: "nope", why: "Sign in to post." }));

    const lim = this.state === "slow" ? RATE_SLOW : RATE_NORMAL;
    const now = Date.now();
    a.hits = a.hits.filter((t) => now - t < lim.per);
    if (a.hits.length >= lim.n) return ws.send(JSON.stringify({ k: "nope", why: "Slow down." }));
    a.hits.push(now); ws.serializeAttachment(a);

    const v = await moderate(this.env, m.b);
    const id = crypto.randomUUID().replace(/-/g, "");
    // Write the audit row whatever the verdict — a moderation trail with holes
    // in it is worse than none when a regulator asks.
    this.ctx.waitUntil(this.env.DB.prepare(
      `INSERT INTO chat_messages (id,camera_id,user_id,body,created_at,mod_verdict,mod_scores)
       VALUES (?1,?2,?3,?4,?5,?6,?7)`)
      .bind(id, this.ctx.id.name ?? "?", a.uid, m.b, new Date().toISOString(), v.label, v.scores ?? null)
      .run().catch(() => {}));

    if (!v.ok && v.label === "blocked")
      return ws.send(JSON.stringify({ k: "nope", why: "That message was not posted." }));

    const msg = { id, h: a.handle, b: m.b.slice(0, 500), t: now };
    this.msgs.push(msg);
    if (this.msgs.length > MAX_HISTORY) this.msgs = this.msgs.slice(-MAX_HISTORY);
    await this.ctx.storage.put("msgs", this.msgs);

    this.recent = this.recent.filter((t) => now - t < 1000).concat(now);
    const wasSlow = this.state === "slow";
    if (this.recent.length >= SLOW_AT_MSG_PER_SEC && this.state === "open") this.state = "slow";
    else if (this.recent.length < SLOW_AT_MSG_PER_SEC / 2 && wasSlow) this.state = "open";
    if (wasSlow !== (this.state === "slow")) await this.ctx.storage.put("state", this.state);

    this.broadcast({ k: "msg", ...msg, state: this.state });
    await this.ctx.storage.setAlarm(now + IDLE_CLOSE_MS);
  }

  async webSocketClose(_ws: WebSocket) { this.presence(); }
  async webSocketError(_ws: WebSocket) { this.presence(); }

  /** Idle rooms close themselves. This is what keeps the duration budget alive. */
  async alarm() {
    if (this.sockets().length === 0 || this.msgs.length === 0) {
      this.state = "closed";
      await this.ctx.storage.put("state", this.state);
      this.broadcast({ k: "closed" });
      return;
    }
    const last = this.msgs[this.msgs.length - 1]!.t;
    if (Date.now() - last > IDLE_CLOSE_MS) {
      this.state = "closed";
      await this.ctx.storage.put("state", this.state);
      this.broadcast({ k: "closed" });
    } else {
      await this.ctx.storage.setAlarm(Date.now() + IDLE_CLOSE_MS);
    }
  }

  /** Shard indirection is here from the first commit even though shard 0 is the
   *  only one that will exist for a long time. Retrofitting it means rewriting
   *  the room. One DO is one thread: a single room broadcasting to 10,000
   *  sockets at 16 msg/s is 160,000 sends/second and will not hold. */
  static shardName(cameraId: string, shard = 0) { return `${cameraId}:${shard}`; }
  static shardsNeeded(sockets: number) { return Math.max(1, Math.ceil(sockets / SHARD_AT_SOCKETS)); }
}
