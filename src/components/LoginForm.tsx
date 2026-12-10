import { Eye, EyeOff, Lock, Mail } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import type { Credentials } from "../api";
import { Turnstile, type TurnstileHandle } from "./Turnstile";

export function LoginForm({ onSubmit }: { onSubmit: (credentials: Credentials) => Promise<void> }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const check = useRef<TurnstileHandle | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!token) {
      setNote("Still verifying you are human. Try again in a moment.");
      return;
    }
    setNote("");
    setBusy(true);
    try {
      await onSubmit({ identifier: identifier.trim(), password, turnstileToken: token });
    } finally {
      check.current?.reset(); // tokens are single-use
      setBusy(false);
    }
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <label className="field">
        <Mail />
        <input
          type="text"
          placeholder="Email or username"
          aria-label="Email or username"
          autoComplete="username"
          autoFocus
          required
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
        />
      </label>
      <label className="field">
        <Lock />
        <input
          type={reveal ? "text" : "password"}
          placeholder="Password"
          aria-label="Password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button
          type="button"
          className="ghost reveal"
          tabIndex={-1}
          title={reveal ? "Hide password" : "Show password"}
          aria-label={reveal ? "Hide password" : "Show password"}
          onClick={() => setReveal((on) => !on)}
        >
          {reveal ? <EyeOff /> : <Eye />}
        </button>
      </label>
      <Turnstile onToken={setToken} onError={setNote} handle={check} />
      {note && <small className="note">{note}</small>}
      <button className="primary" type="submit" disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
