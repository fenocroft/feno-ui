import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { type FormEvent, useRef, useState } from "react";
import type { CallerRole, CreatedToken, CreateTokenRequest, ListTokensResponse } from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";

const roles: CallerRole[] = ["viewer", "operator", "approver", "admin"];

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
  browser: boolean;
}

export default function AccessTokens({ daemonId, transport, admin, browser }: Props) {
  const queryClient = useQueryClient();
  const queryKey = [daemonId, "tokens"];
  const tokens = useQuery({
    queryKey,
    queryFn: () => transport.request<ListTokensResponse>(daemonId, "GET", "/v1/auth/tokens"),
    enabled: admin,
  });
  const [revokeId, setRevokeId] = useState<string>();
  const revoke = useMutation({
    mutationFn: (id: string) => transport.request(daemonId, "DELETE", `/v1/auth/tokens/${encodeURIComponent(id)}`),
    onSuccess: async () => {
      setRevokeId(undefined);
      await queryClient.invalidateQueries({ queryKey });
    },
  });

  return (
    <section className="panel stack" aria-labelledby="tokens-title">
      <h2 id="tokens-title">Access tokens</h2>
      <p className="muted">Manage scoped API access to this daemon.</p>
      {!admin && <p className="notice">Admin access is required to manage tokens.</p>}
      {admin && (browser ?
        <CreateToken daemonId={daemonId} transport={transport} /> :
        <p className="notice">To create a token, use the daemon’s browser UI or <code>feno token create</code>.</p>)}
      {admin && tokens.isPending && <p role="status">Loading access tokens…</p>}
      {admin && tokens.isError && <p role="alert">Could not load access tokens.</p>}
      {admin && tokens.data?.tokens.length === 0 && <p className="empty-state">No access tokens.</p>}
      {admin && Boolean(tokens.data?.tokens.length) && <div className="settings-token-table">
        <table className="data-table">
          <caption className="sr-only">Access token metadata</caption>
          <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last used</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {tokens.data?.tokens.map((token) => {
              const revoked = token.revoked_at !== null;
              const expired = token.expires_at !== null && token.expires_at <= Date.now();
              return (
                <tr key={token.id}>
                  <th scope="row">{token.name}<br /><small className="mono muted">{token.token_prefix}…</small></th>
                  <td>{token.role}</td>
                  <td>{revoked ? "Revoked" : expired ? "Expired" : "Active"}</td>
                  <td>{token.last_used_at === null ? "Never" : new Date(token.last_used_at).toLocaleString()}</td>
                  <td>{!revoked && (revokeId === token.id ?
                    <div className="cluster">
                      <button className="button button-danger" type="button" disabled={revoke.isPending} onClick={() => revoke.mutate(token.id)}>Confirm revoke {token.name}</button>
                      <button className="button button-ghost" type="button" disabled={revoke.isPending} onClick={() => { setRevokeId(undefined); revoke.reset(); }}>Cancel</button>
                    </div> :
                    <button className="button button-ghost" type="button" disabled={revoke.isPending} onClick={() => { revoke.reset(); setRevokeId(token.id); }}>Revoke {token.name}</button>
                  )}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
      {revoke.isError && <p role="alert">Could not revoke the access token.</p>}
    </section>
  );
}

function CreateToken({ daemonId, transport }: Pick<Props, "daemonId" | "transport">) {
  const queryClient = useQueryClient();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<CallerRole>("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [raw, setRaw] = useState<string>();

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || raw || !name.trim() || "__TAURI_INTERNALS__" in window) return;
    setBusy(true);
    setError(false);
    try {
      const body: CreateTokenRequest = { name: name.trim(), role };
      const { token } = await transport.request<CreatedToken>(daemonId, "POST", "/v1/auth/tokens", body);
      if (!token) {
        setError(true);
      } else {
        setRaw(token);
        setName("");
        setRole("viewer");
      }
      void queryClient.invalidateQueries({ queryKey: [daemonId, "tokens"] });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="cluster" onSubmit={create}>
        <label className="field">
          Token name
          <input ref={nameInput} value={name} onChange={(event) => setName(event.currentTarget.value)} disabled={busy} required />
        </label>
        <label className="field">
          Token role
          <select value={role} onChange={(event) => setRole(event.currentTarget.value as CallerRole)} disabled={busy}>
            {roles.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <button className="button button-primary" type="submit" disabled={busy || Boolean(raw) || !name.trim()}>{busy ? "Creating…" : "Create token"}</button>
      </form>
      {error && <p role="alert">Could not create an access token.</p>}
      {raw && <TokenCopyDialog raw={raw} onClose={() => setRaw(undefined)} returnFocus={() => nameInput.current?.focus()} />}
    </>
  );
}

function TokenCopyDialog({ raw, onClose, returnFocus }: { raw: string; onClose: () => void; returnFocus: () => void }) {
  const [feedback, setFeedback] = useState("");
  const pairing = new URL("/", window.location.origin);
  pairing.hash = new URLSearchParams({ token: raw }).toString();
  const pairingUrl = pairing.toString();

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`${label} copied.`);
    } catch {
      setFeedback(`Clipboard unavailable. Select and copy the ${label.toLowerCase()} manually.`);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="settings-dialog-overlay" />
        <Dialog.Content className="panel stack settings-dialog" onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus(); }}>
          <Dialog.Title>Copy your new access token</Dialog.Title>
          <Dialog.Description className="muted">This is the only time the bearer token is shown. The pairing link grants the same access as the token.</Dialog.Description>
          <label className="field">
            Bearer token
            <input className="mono" readOnly value={raw} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <button className="button button-ghost" type="button" onClick={() => { void copy(raw, "Token"); }}>Copy token</button>
          <label className="field">
            Mobile pairing URL
            <input className="mono" type="url" readOnly value={pairingUrl} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <div className="cluster">
            <QRCodeSVG className="settings-pairing-code" value={pairingUrl} size={144} marginSize={4} title="Mobile pairing QR code" />
            <button className="button button-ghost" type="button" onClick={() => { void copy(pairingUrl, "Pairing URL"); }}>Copy pairing URL</button>
          </div>
          {feedback && <p role="status">{feedback}</p>}
          <Dialog.Close className="button button-primary">Done</Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
