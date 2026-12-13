import { useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Network, Plus, X } from "lucide-react";
import { daemonListKey } from "../api/sse-sync";
import { DaemonRequestError, type DaemonConnectionSummary, type ProfileTransport, type TauriHubTransport } from "../api/transport";

export function ProfileControls({ transport, daemons }: {
  transport: TauriHubTransport;
  daemons: DaemonConnectionSummary[];
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ProfileTransport["kind"]>("ssh");
  const [confirmRemove, setConfirmRemove] = useState<string>();
  const refresh = () => client.invalidateQueries({ queryKey: daemonListKey });
  const add = useMutation({
    mutationFn: ({ label, profile }: { label: string; profile: ProfileTransport }) =>
      transport.addDaemon({ label, transport: profile }),
    onSuccess: async () => { await refresh(); setOpen(false); },
  });
  const remove = useMutation({
    mutationFn: (daemonId: string) => transport.removeDaemon(daemonId),
    onSuccess: async (_, daemonId) => {
      client.removeQueries({ queryKey: [daemonId] });
      setConfirmRemove(undefined);
      await refresh();
    },
  });
  const reauthenticate = useMutation({
    mutationFn: (daemonId: string) => transport.reauthenticateDaemon(daemonId),
    onSuccess: async (_, daemonId) => {
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: [daemonId] })]);
    },
  });
  const reauthError = reauthenticate.error;
  const cancelled = reauthError instanceof DaemonRequestError && reauthError.code === "cancelled";
  const busy = add.isPending || remove.isPending || reauthenticate.isPending;
  const trayKey = ["shell", "keep-in-tray"] as const;
  const tray = useQuery({ queryKey: trayKey, queryFn: () => transport.getKeepInTray(), enabled: open });
  const toggleTray = useMutation({
    mutationFn: (enabled: boolean) => transport.setKeepInTray(enabled),
    onSuccess: (_, enabled) => client.setQueryData(trayKey, enabled),
  });
  const [validation, setValidation] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const text = (field: string) => String(values.get(field) ?? "").trim();
    const label = text("label");
    const address = text("address");
    const auxiliary = text("auxiliary") || undefined;
    setValidation("");
    if (!label || (kind !== "unix" && !address)) {
      setValidation("Enter a label and connection address.");
      return;
    }
    let profile: ProfileTransport;
    if (kind === "unix") {
      profile = { kind, socketPath: address || undefined };
    } else if (kind === "ssh") {
      profile = { kind, destination: address, remoteSocketPath: auxiliary };
    } else {
      if (!address.startsWith("https://")) {
        setValidation("Enter an HTTPS address beginning with https://.");
        return;
      }
      profile = { kind, baseUrl: address, caPath: auxiliary };
    }
    add.mutate({ label, profile });
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      if (busy) return;
      setOpen(next);
      if (next) {
        add.reset();
        remove.reset();
        reauthenticate.reset();
        toggleTray.reset();
        setConfirmRemove(undefined);
        setValidation("");
      }
    }}>
      <Dialog.Trigger asChild>
        <button type="button" className="button button-ghost profile-trigger">
          <Network size={16} aria-hidden="true" /> Manage connections
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content panel stack">
          <div className="dialog-heading">
            <div>
              <p className="eyebrow">Desktop hub</p>
              <Dialog.Title>Daemon connections</Dialog.Title>
            </div>
            <Dialog.Close className="button button-ghost icon-button" aria-label="Close connections"
            disabled={busy}>
              <X size={20} aria-hidden="true" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="muted">
            Connect to a workstation socket, an SSH host, or a remote HTTPS daemon.
          </Dialog.Description>
          {daemons.length > 0 && (
            <ul className="profile-list">
              {daemons.map((daemon) => (
                <li key={daemon.id}>
                  <div>
                    <strong>{daemon.label}</strong>
                    {daemon.diagnostic && <p className="muted">{daemon.diagnostic}</p>}
                  </div>
                  {confirmRemove === daemon.id ? (
                    <div className="cluster">
                       <button type="button" className="button button-danger" disabled={busy}
                        onClick={() => remove.mutate(daemon.id)}>Confirm removal</button>
                       <button type="button" className="button button-ghost" disabled={busy}
                        onClick={() => setConfirmRemove(undefined)}>Keep</button>
                    </div>
                  ) : (
                    <div className="cluster">
                      {daemon.kind === "remote_https" && (
                        <button type="button" className="button button-ghost" disabled={busy}
                          aria-label={`Reauthenticate ${daemon.label}`}
                          onClick={() => reauthenticate.mutate(daemon.id)}>
                          {reauthenticate.isPending && reauthenticate.variables === daemon.id
                            ? "Reauthenticating…" : "Reauthenticate"}
                        </button>
                      )}
                      <button type="button" className="button button-ghost" disabled={busy}
                        aria-label={`Remove ${daemon.label}`} onClick={() => setConfirmRemove(daemon.id)}>Remove</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {remove.error && <p role="alert" className="notice notice-danger">{remove.error.message}</p>}
          {reauthError && !cancelled &&
            <p role="alert" className="notice notice-danger">{reauthError.message}</p>}
          <form className="stack profile-form" onSubmit={submit}>
            <h3>Add a daemon</h3>
            <div className="cluster profile-fields">
              <label className="field">Label<input name="label" required placeholder="e.g. Homelab" /></label>
              <label className="field">
                Connection
                <select value={kind} onChange={(event) => setKind(event.target.value as ProfileTransport["kind"])}>
                  <option value="ssh">SSH socket</option>
                  <option value="https">HTTPS</option>
                  <option value="unix">Local socket</option>
                </select>
              </label>
            </div>
            <label className="field" key={kind}>
              {kind === "ssh" ? "SSH destination" : kind === "https" ? "HTTPS address" : "Socket path (optional)"}
              <input name="address" required={kind !== "unix"} className="mono"
                placeholder={kind === "ssh" ? "user@host" : kind === "https" ? "https://server:9470" : "Use automatic discovery"} />
            </label>
            {kind !== "unix" && (
              <label className="field" key={`${kind}-options`}>
                {kind === "ssh" ? "Remote socket path (optional)" : "Custom CA path (optional)"}
                <input name="auxiliary" className="mono" placeholder="/absolute/path" />
              </label>
            )}
            {kind === "https" && <p className="muted">A native prompt will ask for the access token.</p>}
            {(validation || add.error) && <p role="alert" className="notice notice-danger">{validation || add.error?.message}</p>}
            <button type="submit" className="button button-primary" disabled={busy}>
              <Plus size={16} aria-hidden="true" /> {add.isPending ? "Connecting…" : "Connect daemon"}
            </button>
          </form>
          <label className="tray-option">
            <input type="checkbox" checked={tray.data ?? false}
              disabled={tray.data === undefined || toggleTray.isPending}
              onChange={(event) => toggleTray.mutate(event.target.checked)} />
            Keep running in system tray
          </label>
          {(tray.error || toggleTray.error) && <p role="alert" className="notice notice-danger">
            {(tray.error || toggleTray.error)?.message}
          </p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
