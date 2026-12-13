import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { BrowserHttpTransport, DaemonRequestError, type BrowserSession } from "../api/transport";
import { Brand } from "./Brand";

type GateState =
  | { phase: "checking" }
  | { phase: "authenticated"; session: BrowserSession }
  | { phase: "token" }
  | { phase: "unavailable"; message: string };

export function AuthGate({
  transport, takePairingToken, children,
}: {
  transport: BrowserHttpTransport;
  takePairingToken?: () => string | undefined;
  children: (session: BrowserSession) => ReactNode;
}) {
  const client = useQueryClient();
  const [gate, setGate] = useState<GateState>({ phase: "checking" });
  const [attempt, setAttempt] = useState(0);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    let disposed = false;
    const unsubscribe = transport.onSessionExpired(() => {
      // A new token may have different privileges; don't reuse the previous cache.
      client.clear();
      setGate({ phase: "token" });
    });
    void transport.restoreSession().then((session) => {
      if (!disposed) {
        takePairingToken?.();
        setToken("");
        setGate({ phase: "authenticated", session });
      }
    }).catch((failure: unknown) => {
      if (disposed) return;
      if (failure instanceof DaemonRequestError && failure.status === 401) {
        const paired = takePairingToken?.();
        if (paired) setToken(paired);
        setGate({ phase: "token" });
      } else {
        setGate({ phase: "unavailable", message: "Could not reach the daemon to check your session." });
      }
    });
    return () => { disposed = true; unsubscribe(); };
  }, [attempt, client, takePairingToken, transport]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !token.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      const session = await transport.signIn(token.trim());
      setToken("");
      setGate({ phase: "authenticated", session });
    } catch (failure) {
      setError(failure instanceof DaemonRequestError && failure.status === 401
        ? "That access token was rejected." : "Sign-in failed. Check the daemon connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (gate.phase === "authenticated") return children(gate.session);
  return (
    <main className="auth-screen">
      <div className="auth-card panel">
        <Brand variant="gate" />
        <p className="eyebrow"><ShieldCheck size={15} aria-hidden="true" /> Authorized access</p>
        <h1>Connect to your daemon.</h1>
        {gate.phase === "checking" && <p role="status" className="muted">Checking your session…</p>}
        {gate.phase === "unavailable" && (
          <>
            <p role="alert" className="notice">{gate.message}</p>
            <button type="button" className="button button-primary" onClick={() => {
              setGate({ phase: "checking" });
              setAttempt((previous) => previous + 1);
            }}>Retry connection</button>
          </>
        )}
        {gate.phase === "token" && (
          <form className="stack" onSubmit={submit}>
            <p className="muted">Enter an access token issued by this FenoCroft server.</p>
            <label className="field">
              <span><KeyRound size={15} aria-hidden="true" /> Access token</span>
              <input type="password" required placeholder="feno_pat_…" value={token}
                autoComplete="off" spellCheck={false} onChange={(event) => setToken(event.target.value)} />
            </label>
            {error && <p role="alert" className="notice notice-danger">{error}</p>}
            <button type="submit" className="button button-primary" disabled={submitting || !token.trim()}>
              {submitting ? "Signing in…" : "Sign in"} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
