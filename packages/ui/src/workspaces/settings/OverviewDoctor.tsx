import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import type {
  DaemonConfigResponse,
  DoctorResponse,
  RestartDaemonResponse,
} from "../../api/feno-api-types";
import { daemonListKey } from "../../api/sse-sync";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  daemon?: DaemonConnectionSummary;
  admin: boolean;
  search: { daemon?: string };
}

export default function OverviewDoctor({ daemonId, transport, daemon, admin, search }: Props) {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: [daemonId, "config"],
    queryFn: () => transport.request<DaemonConfigResponse>(daemonId, "GET", "/v1/config"),
  });
  const doctor = useQuery({
    queryKey: [daemonId, "doctor"],
    queryFn: () => transport.request<DoctorResponse>(daemonId, "GET", "/v1/doctor"),
  });
  const restart = useMutation({
    mutationFn: () =>
      transport.request<RestartDaemonResponse>(daemonId, "POST", "/v1/daemon/restart"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: daemonListKey });
    },
  });

  const info = daemon?.info;
  const cfg = config.data;

  return (
    <div className="stack">
      {(cfg?.setup_needed || info?.setup_needed) && (
        <section className="panel stack" aria-labelledby="setup-cta-title">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Onboarding</p>
              <h2 id="setup-cta-title">Finish setting up this daemon</h2>
              <p className="muted">
                Connect an AI provider, add a model profile, and create your first agent without editing
                TOML files by hand.
              </p>
            </div>
            <Link className="button button-primary" to="/settings/setup" search={search}>
              <Sparkles size={16} aria-hidden="true" /> Open setup wizard
            </Link>
          </div>
        </section>
      )}

      {(cfg?.restart_required || info?.restart_required) && (
        <section className="panel stack" role="status">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Restart pending</p>
              <h2>Daemon restart required</h2>
              <p className="muted">
                Socket or TCP listener settings changed in <code>fenod.toml</code>. Restart <code>fenod</code>{" "}
                for network bind changes to take effect.
              </p>
            </div>
            {admin && (cfg?.supervised || info?.supervised) ? (
              <button
                type="button"
                className="button button-primary"
                disabled={restart.isPending}
                onClick={() => restart.mutate()}
              >
                <RotateCcw size={15} aria-hidden="true" />
                {restart.isPending ? "Restarting…" : "Restart daemon"}
              </button>
            ) : (
              <code className="mono">systemctl --user restart fenod</code>
            )}
          </div>
          {restart.data && <p className="notice">{restart.data.message}</p>}
          {restart.error && <p role="alert" className="notice notice-danger">{restart.error.message}</p>}
        </section>
      )}

      <section className="panel stack" aria-labelledby="daemon-summary-title">
        <div className="panel-header">
          <div>
            <h2 id="daemon-summary-title">Daemon overview</h2>
            <p className="muted">Live configuration summary and host diagnostics.</p>
          </div>
          <Link className="button button-ghost" to="/settings/setup" search={search}>
            <Sparkles size={15} aria-hidden="true" /> Run setup wizard
          </Link>
        </div>

        <div className="settings-stat-grid">
          <div className="settings-stat">
            <span className="eyebrow">Version</span>
            <strong className="mono">{info?.version ?? "—"}</strong>
          </div>
          <div className="settings-stat">
            <span className="eyebrow">Platform</span>
            <strong className="mono">{info ? `${info.os}/${info.arch}` : "—"}</strong>
          </div>
          <div className="settings-stat">
            <span className="eyebrow">Providers</span>
            <strong>{cfg?.providers.length ?? "—"}</strong>
          </div>
          <div className="settings-stat">
            <span className="eyebrow">Agents</span>
            <strong>{cfg?.agents.length ?? "—"}</strong>
          </div>
          <div className="settings-stat">
            <span className="eyebrow">Browser TCP</span>
            <strong className="mono">
              {info?.tcp_listening
                ? info.control_tcp_bind ?? "Listening"
                : cfg?.daemon.control_tcp_bind
                  ? `${cfg.daemon.control_tcp_bind} (pending restart)`
                  : "Disabled (Unix only)"}
            </strong>
          </div>
        </div>
      </section>

      <section className="panel stack" aria-labelledby="doctor-title">
        <div className="panel-header">
          <div>
            <h2 id="doctor-title">Host diagnostics (Doctor)</h2>
            <p className="muted">
              Recommended croft backend: <strong className="mono">{doctor.data?.recommended_croft_kind ?? "…"}</strong>
            </p>
          </div>
          <button
            type="button"
            className="button button-ghost"
            disabled={doctor.isFetching}
            onClick={() => void doctor.refetch()}
          >
            <RefreshCw size={15} aria-hidden="true" /> {doctor.isFetching ? "Checking…" : "Re-run checks"}
          </button>
        </div>

        {doctor.isPending && <p role="status">Running host checks…</p>}
        {doctor.isError && <p role="alert" className="notice notice-danger">Could not run diagnostics.</p>}
        {doctor.data && (
          <div className="settings-check-list">
            {doctor.data.checks.map((check) => (
              <div key={check.name} className="settings-check-row">
                <span className={`badge ${check.status === "ok" ? "badge-ok" : check.status === "warn" ? "badge-warn" : "badge-danger"}`}>
                  {check.status}
                </span>
                <strong className="mono">{check.name}</strong>
                <span className="muted">{check.detail}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
