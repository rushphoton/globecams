import { useState } from "preact/hooks";
import { api } from "../lib/api";

export function Auth({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    const f = new FormData(e.target as HTMLFormElement);
    try {
      if (mode === "up") {
        await api.signup({ email: f.get("email"), pw: f.get("pw"),
                           handle: f.get("handle"), age16: f.get("age16") === "on" });
        await api.login({ email: f.get("email"), pw: f.get("pw") });
      } else {
        await api.login({ email: f.get("email"), pw: f.get("pw") });
      }
      onDone();
    } catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div class="modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="card" onSubmit={submit}>
        <h2>{mode === "in" ? "Sign in" : "Create an account"}</h2>
        <p class="sub">
          You never need an account to watch or to read chat. An account lets you save
          cameras and post.
        </p>
        {err && <div class="err">{err}</div>}
        <label class="field">Email
          <input name="email" type="email" required autocomplete="email" />
        </label>
        {mode === "up" && (
          <label class="field">Display name
            <input name="handle" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+"
                   autocomplete="username" />
          </label>
        )}
        <label class="field">Password
          <input name="pw" type="password" required minLength={10}
                 autocomplete={mode === "up" ? "new-password" : "current-password"} />
        </label>
        {mode === "up" && (
          <label class="field chk">
            <input name="age16" type="checkbox" required />
            <span>I am 16 or over. This is a self-declaration, not age verification —
                  we say so plainly rather than claiming a check we do not perform.</span>
          </label>
        )}
        <button class="cta" disabled={busy}>
          {busy ? "Working…" : mode === "in" ? "Sign in" : "Create account"}
        </button>
        <p style="margin:12px 0 0;text-align:center">
          <button type="button" class="linkbtn" onClick={() => { setMode(mode === "in" ? "up" : "in"); setErr(null); }}>
            {mode === "in" ? "No account? Create one" : "Already have an account? Sign in"}
          </button>
        </p>
      </form>
    </div>
  );
}
