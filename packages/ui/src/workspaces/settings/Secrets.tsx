import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import type { SecretStatus } from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
}

export default function Secrets({ daemonId, transport, admin }: Props) {
  const secrets = useQuery({
    queryKey: [daemonId, "secrets"],
    queryFn: () => transport.request<SecretStatus[]>(daemonId, "GET", "/v1/secrets"),
  });

  return (
    <section className="panel stack" aria-labelledby="secrets-title">
      <h2 id="secrets-title">Write-only secrets vault</h2>
      <p className="muted">Secrets required by AI providers, repositories, webhooks, and enabled plugins. The daemon reports whether each key is configured.</p>
      {!admin && <p className="notice">An admin can set or rotate secrets.</p>}
      {secrets.isPending && <p role="status">Loading secret status…</p>}
      {secrets.isError && <p role="alert">Could not load secret status.</p>}
      {secrets.data?.length === 0 && <p className="empty-state">No managed secrets or required plugin secrets.</p>}
      {secrets.data?.map((secret) => (
        <SecretRow key={secret.key} secret={secret} daemonId={daemonId} transport={transport} admin={admin} />
      ))}
    </section>
  );
}

function SecretRow({ secret, daemonId, transport, admin }: Props & { secret: SecretStatus }) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; failed: boolean }>();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("value") as HTMLInputElement;
    const value = input.value;
    input.value = "";
    if (!admin || pending || !value) return;
    if (/[\r\n\0]/.test(value)) {
      setFeedback({ message: "Secret values cannot contain line breaks or NUL characters.", failed: true });
      return;
    }
    setPending(true);
    setFeedback(undefined);
    try {
      await transport.request(daemonId, "PUT", `/v1/secrets/${encodeURIComponent(secret.key)}`, { value });
      setFeedback({ message: "Secret saved.", failed: false });
      await Promise.all(["secrets", "plugins", "config", "doctor", "daemon-info"].map((resource) =>
        queryClient.invalidateQueries({ queryKey: [daemonId, resource] }),
      ));
    } catch {
      setFeedback({ message: "Could not save the secret. Enter the value to retry.", failed: true });
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="stack settings-secret">
      <div className="cluster">
        <h3 className="mono">{secret.key}</h3>
        <span className={`badge ${secret.configured ? "badge-ok" : "badge-warn"}`}>
          {secret.configured ? "Configured ✓" : "Missing !"}
        </span>
        {secret.sources?.map((source) => (
          <span key={source} className="badge">{source}</span>
        ))}
      </div>
      {secret.updated_at !== null && <small className="muted">Updated {new Date(secret.updated_at).toLocaleString()}</small>}
      {admin && <form className="cluster" onSubmit={save}>
        <label className="field">
          New value for {secret.key}
          <input name="value" type="password" autoComplete="off" spellCheck={false} required disabled={pending} />
        </label>
        <button className="button button-primary" type="submit" disabled={pending}>{pending ? "Saving…" : secret.configured ? "Rotate secret" : "Set secret"}</button>
      </form>}
      {feedback && <p role={feedback.failed ? "alert" : "status"}>{feedback.message}</p>}
    </article>
  );
}
