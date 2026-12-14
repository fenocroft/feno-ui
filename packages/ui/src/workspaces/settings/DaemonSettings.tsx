import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import type { DaemonConfigResponse, RestartDaemonResponse } from "../../api/feno-api-types";
import { daemonListKey } from "../../api/sse-sync";
import type { DaemonTransport } from "../../api/transport";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
}

function splitList(raw: string): string[] {
  return raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

export default function DaemonSettings({ daemonId, transport, admin }: Props) {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: [daemonId, "config"],
    queryFn: () => transport.request<DaemonConfigResponse>(daemonId, "GET", "/v1/config"),
  });

  const [tcpEnabled, setTcpEnabled] = useState(false);
  const [tcpBind, setTcpBind] = useState("127.0.0.1:9470");
  const [webhookBaseUrl, setWebhookBaseUrl] = useState("");
  const [webhookSecretEnv, setWebhookSecretEnv] = useState("");
  const [routinesDir, setRoutinesDir] = useState("");
  const [daemonMsg, setDaemonMsg] = useState<{ text: string; error?: boolean }>();

  const [statusInterval, setStatusInterval] = useState(1500);
  const [diffMaxChars, setDiffMaxChars] = useState(3000);
  const [approvers, setApprovers] = useState("");
  const [steerers, setSteerers] = useState("");
  const [viewers, setViewers] = useState("");
  const [chatMsg, setChatMsg] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    if (!config.data) return;
    const d = config.data.daemon;
    setTcpEnabled(Boolean(d.control_tcp_bind));
    setTcpBind(d.control_tcp_bind || "127.0.0.1:9470");
    setWebhookBaseUrl(d.public_webhook_base_url ?? "");
    setWebhookSecretEnv(d.webhook_secret_env ?? "");
    setRoutinesDir(d.routines_dir ?? "");
    const c = config.data.chat;
    setStatusInterval(c.status_edit_interval_ms);
    setDiffMaxChars(c.diff_preview_max_chars);
    setApprovers(c.approvers.join(", "));
    setSteerers(c.steerers.join(", "));
    setViewers(c.viewers.join(", "));
  }, [config.data]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [daemonId, "config"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "daemon-info"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "secrets"] }),
      queryClient.invalidateQueries({ queryKey: daemonListKey }),
    ]);
  }

  const saveDaemon = useMutation({
    mutationFn: () =>
      transport.request<DaemonConfigResponse>(daemonId, "PUT", "/v1/config/daemon", {
        control_tcp_bind: tcpEnabled ? tcpBind.trim() || "127.0.0.1:9470" : null,
        public_webhook_base_url: webhookBaseUrl.trim() || null,
        webhook_secret_env: webhookSecretEnv.trim() || null,
        routines_dir: routinesDir.trim() || null,
      }),
    onSuccess: async (res) => {
      setDaemonMsg({
        text: res.restart_required
          ? "Daemon settings saved. Restart fenod to apply TCP bind changes."
          : "Daemon settings saved and applied.",
      });
      await refresh();
    },
    onError: (err) => {
      setDaemonMsg({ text: err instanceof Error ? err.message : "Could not save daemon settings.", error: true });
    },
  });

  const saveChat = useMutation({
    mutationFn: () =>
      transport.request<DaemonConfigResponse>(daemonId, "PUT", "/v1/config/chat", {
        status_edit_interval_ms: statusInterval,
        diff_preview_max_chars: diffMaxChars,
        approvers: splitList(approvers),
        steerers: splitList(steerers),
        viewers: splitList(viewers),
      }),
    onSuccess: async () => {
      setChatMsg({ text: "Chat RBAC and status settings saved and reloaded live." });
      await refresh();
    },
    onError: (err) => {
      setChatMsg({ text: err instanceof Error ? err.message : "Could not save chat settings.", error: true });
    },
  });

  const restart = useMutation({
    mutationFn: () =>
      transport.request<RestartDaemonResponse>(daemonId, "POST", "/v1/daemon/restart"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: daemonListKey });
    },
  });

  const d = config.data?.daemon;

  return (
    <div className="stack">
      {!admin && <p className="notice">Admin access is required to edit daemon and network settings.</p>}

      <section className="panel stack" aria-labelledby="daemon-net-title">
        <h2 id="daemon-net-title">Daemon &amp; browser access</h2>
        <p className="muted">
          The local Unix socket is always active. Enabling loopback TCP lets you open the embedded web UI in
          a browser (a scoped access token is still required).
        </p>

        <form
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (admin && !saveDaemon.isPending) saveDaemon.mutate();
          }}
        >
          <label className="cluster">
            <input
              type="checkbox"
              checked={tcpEnabled}
              disabled={!admin}
              onChange={(e) => setTcpEnabled(e.target.checked)}
            />
            Enable embedded browser UI TCP listener (fail-closed until at least one access token exists)
          </label>

          {tcpEnabled && (
            <label className="field">
              Control TCP bind address
              <input
                className="mono"
                disabled={!admin}
                value={tcpBind}
                onChange={(e) => setTcpBind(e.target.value)}
                placeholder="127.0.0.1:9470"
              />
            </label>
          )}

          <div className="settings-grid">
            <label className="field">
              Public webhook base URL (optional)
              <input
                className="mono"
                disabled={!admin}
                value={webhookBaseUrl}
                onChange={(e) => setWebhookBaseUrl(e.target.value)}
                placeholder="https://feno.example.com"
              />
            </label>
            <label className="field">
              Webhook secret key name (optional)
              <input
                className="mono"
                disabled={!admin}
                value={webhookSecretEnv}
                onChange={(e) => setWebhookSecretEnv(e.target.value)}
                placeholder="FENO_WEBHOOK_SECRET"
              />
            </label>
            <label className="field">
              Routines directory
              <input
                className="mono"
                disabled={!admin}
                value={routinesDir}
                onChange={(e) => setRoutinesDir(e.target.value)}
              />
            </label>
          </div>

          {admin && (
            <div className="cluster">
              <button type="submit" className="button button-primary" disabled={saveDaemon.isPending}>
                {saveDaemon.isPending ? "Saving…" : "Save daemon settings"}
              </button>
              {config.data?.restart_required && config.data.supervised && (
                <button
                  type="button"
                  className="button button-ghost"
                  disabled={restart.isPending}
                  onClick={() => restart.mutate()}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  {restart.isPending ? "Restarting…" : "Restart daemon now"}
                </button>
              )}
            </div>
          )}
          {daemonMsg && (
            <p role={daemonMsg.error ? "alert" : "status"} className={`notice ${daemonMsg.error ? "notice-danger" : ""}`}>
              {daemonMsg.text}
            </p>
          )}
          {restart.data && <p className="notice">{restart.data.message}</p>}
        </form>

        {d && (
          <dl className="settings-paths">
            <div><dt>Config file</dt><dd className="mono">{d.config_path}</dd></div>
            <div><dt>Control Unix socket</dt><dd className="mono">{d.control_unix_socket}</dd></div>
            <div><dt>State database</dt><dd className="mono">{d.state_db}</dd></div>
            <div><dt>Worktrees</dt><dd className="mono">{d.worktree_dir}</dd></div>
          </dl>
        )}
      </section>

      <section className="panel stack" aria-labelledby="chat-rbac-title">
        <h2 id="chat-rbac-title">Chat adapters &amp; approval RBAC</h2>
        <p className="muted">
          Control which chat actors (e.g. <code>slack:U0123456</code>, <code>discord:123456789</code>) can
          approve gated tool calls, steer runs, or view status updates. Changes hot-reload live.
        </p>
        <form
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (admin && !saveChat.isPending) saveChat.mutate();
          }}
        >
          <div className="settings-grid">
            <label className="field">
              Approvers (comma-separated actor IDs)
              <input className="mono" disabled={!admin} value={approvers} onChange={(e) => setApprovers(e.target.value)} placeholder="slack:U0123456, discord:987654" />
            </label>
            <label className="field">
              Steerers (comma-separated actor IDs)
              <input className="mono" disabled={!admin} value={steerers} onChange={(e) => setSteerers(e.target.value)} />
            </label>
            <label className="field">
              Viewers (comma-separated actor IDs)
              <input className="mono" disabled={!admin} value={viewers} onChange={(e) => setViewers(e.target.value)} />
            </label>
            <label className="field">
              Status edit interval (ms)
              <input type="number" min={250} step={250} disabled={!admin} value={statusInterval} onChange={(e) => setStatusInterval(Number(e.target.value))} />
            </label>
            <label className="field">
              Max diff preview chars
              <input type="number" min={200} step={100} disabled={!admin} value={diffMaxChars} onChange={(e) => setDiffMaxChars(Number(e.target.value))} />
            </label>
          </div>
          {admin && (
            <div>
              <button type="submit" className="button button-primary" disabled={saveChat.isPending}>
                {saveChat.isPending ? "Saving…" : "Save chat settings"}
              </button>
            </div>
          )}
          {chatMsg && (
            <p role={chatMsg.error ? "alert" : "status"} className={`notice ${chatMsg.error ? "notice-danger" : ""}`}>
              {chatMsg.text}
            </p>
          )}
        </form>
      </section>
    </div>
  );
}
