import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, RefreshCw, Terminal } from "lucide-react";
import { daemonListKey } from "../api/sse-sync";
import type { DaemonConnectionSummary, TauriHubTransport } from "../api/transport";
import { ProfileControls } from "./ProfileControls";

export default function LocalDaemonWelcome({
  transport,
  daemons,
  daemon,
}: {
  transport: TauriHubTransport;
  daemons: DaemonConnectionSummary[];
  daemon: DaemonConnectionSummary;
}) {
  const client = useQueryClient();
  const localStatus = useQuery({
    queryKey: ["shell", "local-daemon-status"],
    queryFn: () => transport.getLocalDaemonStatus(),
  });
  const start = useMutation({
    mutationFn: () => transport.startLocalDaemon(),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: daemonListKey }),
        client.invalidateQueries({ queryKey: ["shell", "local-daemon-status"] }),
      ]);
    },
  });

  const info = localStatus.data;

  return (
    <section className="panel stack" style={{ maxWidth: "46rem" }} aria-labelledby="local-welcome-title">
      <p className="eyebrow">First-run setup</p>
      <h1 id="local-welcome-title">Connect or start your FenoCroft daemon</h1>
      <p className="muted">
        <strong>{daemon.label}</strong> is not responding on its local Unix socket yet. Start the daemon on
        this machine in one click, or connect to a remote workstation or homelab over SSH or HTTPS.
      </p>

      <div className="split">
        <article className="panel stack">
          <p className="eyebrow">This machine</p>
          <h2>Local daemon</h2>
          {localStatus.isPending ? (
            <p className="muted" role="status">Checking local installation…</p>
          ) : localStatus.isError ? (
            <>
              <p role="alert" className="notice notice-danger">
                Could not inspect the local daemon installation: {localStatus.error.message}
              </p>
              <div className="cluster">
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => void localStatus.refetch()}
                >
                  <RefreshCw size={15} aria-hidden="true" /> Retry check
                </button>
              </div>
            </>
          ) : info?.fenoInstalled ? (
            <>
              <p className="muted">
                <code>feno</code> is installed. Starting the service will automatically create a minimal
                configuration if needed and connect this desktop app.
              </p>
              <div className="cluster">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={start.isPending}
                  onClick={() => start.mutate()}
                >
                  <Play size={16} aria-hidden="true" />
                  {start.isPending ? "Starting fenod…" : "Start local daemon"}
                </button>
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => void client.invalidateQueries({ queryKey: daemonListKey })}
                >
                  <RefreshCw size={15} aria-hidden="true" /> Check again
                </button>
              </div>
              {start.isSuccess && (
                <p role="status" className="notice">{start.data} Connecting…</p>
              )}
              {start.error && (
                <p role="alert" className="notice notice-danger">{start.error.message}</p>
              )}
            </>
          ) : (
            <>
              <p className="muted">
                The <code>feno</code> daemon package was not found on this machine. Install it locally or
                connect to a remote daemon instead.
              </p>
              <pre className="mono" style={{ overflowX: "auto", margin: 0, padding: "0.7rem", borderRadius: "var(--radius)", border: "1px solid var(--border)" }}>
                <code>curl -fsSL https://fenocroft.dev/install.sh | sh</code>
              </pre>
              <div className="cluster">
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => void localStatus.refetch()}
                >
                  <Terminal size={15} aria-hidden="true" /> Recheck local binary
                </button>
              </div>
            </>
          )}
        </article>

        <article className="panel stack">
          <p className="eyebrow">Homelab or server</p>
          <h2>Remote daemon</h2>
          <p className="muted">
            You do not need a local daemon to manage remote servers. Forward a remote Unix socket over SSH
            or connect to a trusted HTTPS endpoint.
          </p>
          <div>
            <ProfileControls transport={transport} daemons={daemons} />
          </div>
        </article>
      </div>
    </section>
  );
}
