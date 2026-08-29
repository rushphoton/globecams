import { useEffect, useRef, useState } from "preact/hooks";
import type { RoomState } from "../../../worker/lib/types";

interface Msg { id: string; h: string; b: string; t: number }
const RX = ["👀","🔥","😍","🌊","❄️","🌅"];
const LABEL: Record<RoomState,string> = { closed:"Closed", open:"Open", slow:"Slow mode", frozen:"Frozen" };

/**
 * Read is open to everyone; posting needs a verified account. Anonymous posting
 * makes a ban unenforceable — the user just reloads — and leaves no audit trail
 * to hand a regulator. Requiring an account to *read* would cut readership by an
 * order of magnitude for no safety gain.
 */
export function Chat({ camId, signedIn, viewers, onSignIn }:
  { camId: string; signedIn: boolean; viewers: number | null; onSignIn: () => void }) {
  const [state, setState] = useState<RoomState>("closed");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [here, setHere] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [rx, setRx] = useState<Record<string, number>>({});
  const ws = useRef<WebSocket | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let closed = false;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const sock = new WebSocket(`${proto}://${location.host}/api/room/${camId}`);
    ws.current = sock;
    sock.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.k === "hello")    { setState(m.state); setMsgs(m.msgs ?? []); setHere(m.n); }
      if (m.k === "presence") { setHere(m.n); setState(m.state); }
      if (m.k === "msg")      { setMsgs((p) => [...p.slice(-199), m]); if (m.state) setState(m.state); }
      if (m.k === "nope")     { setNote(m.why); setTimeout(() => setNote(null), 4000); }
      if (m.k === "frozen")   { setState("frozen"); setNote(m.reason); }
      if (m.k === "closed")   { setState("closed"); }
      if (m.k === "rx")       { setRx((p) => ({ ...p, [m.e]: (p[m.e] ?? 0) + 1 })); }
    };
    sock.onclose = () => { if (!closed) setState("closed"); };
    return () => { closed = true; sock.close(); };
  }, [camId]);

  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs]);

  const send = (e: Event) => {
    e.preventDefault();
    const v = input.current?.value.trim();
    if (!v || !ws.current) return;
    ws.current.send(JSON.stringify({ k: "say", b: v }));
    input.current!.value = "";
  };
  const react = (emoji: string) => ws.current?.send(JSON.stringify({ k: "rx", e: emoji }));

  return (
    <div class="chat">
      <div class="chead">
        <h3>Chat</h3>
        <span class={`state st-${state}`}>{LABEL[state]}</span>
        <span style="font-size:12px;color:var(--muted)">
          {here} here{viewers != null && ` · ${viewers.toLocaleString("en-US")} watching`}
        </span>
      </div>

      {state === "closed" ? (
        <>
          <div class="reactions">
            {RX.map((e) => (
              <button class="rx" key={e} onClick={() => react(e)}>{e}<b>{rx[e] ?? 0}</b></button>
            ))}
          </div>
          <div class="chatnote">
            Chat opens at 25 watchers — <b>{here}</b> here now. Reactions work for everyone,
            signed in or not.
          </div>
        </>
      ) : (
        <>
          <div class="msgs" ref={box}>
            {msgs.map((m) => (
              <div class="msg" key={m.id}>
                <span class="when mono">{new Date(m.t).toISOString().slice(11, 16)}</span>
                <span class="who">{m.h}</span>
                <span>{m.b}</span>
              </div>
            ))}
            {msgs.length === 0 && <div class="chatnote" style="padding:0">Nobody has said anything yet.</div>}
          </div>
          {state === "frozen" ? (
            <div class="gate">{note ?? "This room is read-only. A moderator froze it."}</div>
          ) : signedIn ? (
            <form class="composer" onSubmit={send}>
              <input ref={input} maxLength={500} placeholder="Say something" aria-label="Message" />
              <button class="post" type="submit">Send</button>
            </form>
          ) : (
            <div class="gate">
              Reading is open to everyone. <b style="color:var(--ink)">Sign in to post</b> —
              one verified account, one ban that sticks.
              <button onClick={onSignIn}>Sign in</button>
            </div>
          )}
          {note && state !== "frozen" && <div class="chatnote">{note}</div>}
          {state === "slow" && <div class="chatnote">Slow mode: one message every 10 seconds while the room is this busy.</div>}
        </>
      )}
    </div>
  );
}
