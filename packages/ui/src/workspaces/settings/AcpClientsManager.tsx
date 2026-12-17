import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Download, RefreshCw, Search, Terminal } from "lucide-react";
import { useMemo, useState } from "react";
import type {
  AcpRegistryEntryDto,
  InstallAcpAgentResponse,
  ListAcpRegistryResponse,
} from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";
import {
  acpRegistryQueryKey,
  getDetectedAcpEntries,
  isDetectedAcpEntry,
  resolveAcpClientConfig,
  useAcpRegistry,
  type ResolvedAcpClientConfig,
} from "./acpClients";

type FilterMode = "all" | "detected" | "available";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
  search?: { daemon?: string };
  /** When embedded as a dedicated sub-screen in SetupWizard or ProvidersSettings. */
  onBack?: () => void;
  backLabel?: string;
  onSelectClient?: (client: ResolvedAcpClientConfig) => void;
  selectLabel?: string;
}

export default function AcpClientsManager({
  daemonId,
  transport,
  admin,
  search,
  onBack,
  backLabel = "Back to provider setup",
  onSelectClient,
  selectLabel = "Configure",
}: Props) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [installingId, setInstallingId] = useState<string>();
  const [lastInstalled, setLastInstalled] = useState<ResolvedAcpClientConfig>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  const registry = useAcpRegistry(daemonId, transport, true);

  const refreshMutation = useMutation({
    mutationFn: () =>
      transport.request<ListAcpRegistryResponse>(daemonId, "GET", "/v1/acp/registry?refresh=true"),
    onSuccess: (data) => {
      queryClient.setQueryData(acpRegistryQueryKey(daemonId), data);
      setFeedback({ text: `Refreshed ACP Registry v${data.version} (${data.agents.length} clients).` });
    },
    onError: (err) => {
      setFeedback({
        text: err instanceof Error ? err.message : "Could not refresh ACP Registry.",
        error: true,
      });
    },
  });

  const installMutation = useMutation({
    mutationFn: async (entry: AcpRegistryEntryDto) => {
      setInstallingId(entry.id);
      setFeedback(undefined);
      const res = await transport.request<InstallAcpAgentResponse>(
        daemonId,
        "POST",
        `/v1/acp/registry/${encodeURIComponent(entry.id)}/install`,
        { method: "auto" },
      );
      return { entry, res };
    },
    onSuccess: async ({ entry, res }) => {
      setInstallingId(undefined);
      const resolved = resolveAcpClientConfig(entry, res);
      setLastInstalled(resolved);
      await queryClient.invalidateQueries({ queryKey: acpRegistryQueryKey(daemonId) });
      setFeedback({
        text: `Installed ${res.name} v${res.version} (${res.method}) -> ${res.command}`,
      });
    },
    onError: (err) => {
      setInstallingId(undefined);
      setFeedback({
        text: err instanceof Error ? err.message : "Adapter installation failed.",
        error: true,
      });
    },
  });

  const allAgents = registry.data?.agents ?? [];
  const detectedAgents = useMemo(() => getDetectedAcpEntries(allAgents), [allAgents]);

  const filteredAgents = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allAgents.filter((agent) => {
      if (filter === "detected" && !isDetectedAcpEntry(agent)) return false;
      if (filter === "available" && isDetectedAcpEntry(agent)) return false;
      if (!needle) return true;
      return (
        agent.id.toLowerCase().includes(needle) ||
        agent.name.toLowerCase().includes(needle) ||
        agent.description.toLowerCase().includes(needle)
      );
    });
  }, [allAgents, filter, query]);

  return (
    <div className="stack" aria-label="ACP Clients">
      <section className="panel stack">
        <div className="panel-header">
          <div>
            {onBack && (
              <div className="cluster" style={{ marginBottom: "0.45rem" }}>
                <button type="button" className="button button-ghost" onClick={onBack}>
                  <ArrowLeft size={14} aria-hidden="true" /> {backLabel}
                </button>
              </div>
            )}
            <p className="eyebrow">Agent Client Protocol</p>
            <h2>Install &amp; manage ACP clients</h2>
            <p className="muted">
              Install adapters from the Official ACP Registry into FenoCroft&apos;s managed directory, or
              use compatible ACP CLIs already installed on your host <code>PATH</code>.
            </p>
          </div>
          <button
            type="button"
            className="button button-ghost"
            disabled={refreshMutation.isPending}
            onClick={() => refreshMutation.mutate()}
          >
            <RefreshCw size={14} aria-hidden="true" />{" "}
            {refreshMutation.isPending ? "Refreshing…" : "Refresh catalog"}
          </button>
        </div>

        {!admin && (
          <p className="notice">Admin access is required to install ACP adapters on this daemon.</p>
        )}

        {registry.isPending && <p role="status">Loading Official ACP Registry…</p>}
        {registry.isError && (
          <p role="alert" className="notice notice-danger">
            Could not load the Official ACP Registry. You can still configure a custom ACP command manually.
          </p>
        )}
        {registry.data?.refresh_error && (
          <p className="notice">
            Registry refresh warning: {registry.data.refresh_error} (showing cached copy).
          </p>
        )}
        {feedback && (
          <div role="status" className={`notice acp-feedback-bar ${feedback.error ? "notice-danger" : ""}`}>
            <span>{feedback.text}</span>
            {!feedback.error && lastInstalled && (
              onSelectClient ? (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => onSelectClient(lastInstalled)}
                >
                  {selectLabel} {lastInstalled.name}
                </button>
              ) : (
                <Link
                  className="button button-primary"
                  to="/settings/providers"
                  search={{ ...search, acp: lastInstalled.agentId }}
                >
                  Configure as provider
                </Link>
              )
            )}
          </div>
        )}

        {registry.data && (
          <div className="stack">
            <div className="panel-header">
              <div>
                <h3>Detected on this host ({detectedAgents.length})</h3>
                <p className="muted">
                  Ready to select during onboarding or provider configuration.
                </p>
              </div>
            </div>

            {detectedAgents.length === 0 ? (
              <p className="muted">
                No ACP clients detected yet. Install an adapter from the catalog below to make it
                available in the setup wizard.
              </p>
            ) : (
              <div className="settings-list" role="list" aria-label="Detected ACP clients">
                {detectedAgents.map((agent) => {
                  const resolved = resolveAcpClientConfig(agent);
                  const busy = installingId === agent.id;
                  const canInstall = admin && agent.supported_methods.length > 0;
                  return (
                    <article key={agent.id} className="settings-list-row" role="listitem">
                      <div className="stack" style={{ gap: "0.25rem" }}>
                        <div className="cluster">
                          <strong>{agent.name}</strong>
                          <code className="mono">{agent.id}</code>
                          <span className="badge">v{resolved.version}</span>
                          {resolved.source === "installed" ? (
                            <span className="badge badge-ok">
                              <CheckCircle2 size={12} aria-hidden="true" /> installed
                              {resolved.installedMethod ? ` (${resolved.installedMethod})` : ""}
                            </span>
                          ) : (
                            <span className="badge badge-ok">
                              <Terminal size={12} aria-hidden="true" /> on PATH
                            </span>
                          )}
                        </div>
                        <p className="muted mono" style={{ fontSize: "0.82rem" }}>
                          {resolved.command}
                          {resolved.args.length > 0 ? ` ${resolved.args.join(" ")}` : ""}
                        </p>
                      </div>
                      <div className="cluster">
                        {onSelectClient ? (
                          <button
                            type="button"
                            className="button button-primary"
                            onClick={() => onSelectClient(resolved)}
                          >
                            {selectLabel}
                          </button>
                        ) : (
                          <Link
                            className="button button-primary"
                            to="/settings/providers"
                            search={{ ...search, acp: agent.id }}
                          >
                            Configure as provider
                          </Link>
                        )}
                        {canInstall && (
                          <button
                            type="button"
                            className="button button-ghost"
                            disabled={installMutation.isPending}
                            onClick={() => installMutation.mutate(agent)}
                          >
                            <Download size={14} aria-hidden="true" />{" "}
                            {busy ? "Installing…" : agent.installed ? "Reinstall" : "Install managed"}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {registry.data && (
        <section className="panel stack" aria-label="Official ACP Registry catalog">
          <div className="panel-header">
            <div>
              <h3>Official ACP Registry ({allAgents.length})</h3>
              <p className="muted">
                Browse and install adapters. Installed clients are automatically detected by the setup
                wizard and Providers page.
              </p>
            </div>
            <div className="cluster" role="group" aria-label="Filter ACP catalog">
              {([
                ["all", `All (${allAgents.length})`],
                ["detected", `Detected (${detectedAgents.length})`],
                ["available", `Not installed (${allAgents.length - detectedAgents.length})`],
              ] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className="button button-ghost"
                  data-active={filter === mode}
                  onClick={() => setFilter(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <label className="field">
            Search ACP clients
            <div className="acp-search-input">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by name, ID, or description (e.g. claude, codex, opencode, gemini, copilot)"
              />
            </div>
          </label>

          <div className="settings-list" role="list" aria-label="ACP Registry agents">
            {filteredAgents.length === 0 && (
              <p className="muted">
                {query.trim()
                  ? `No ACP clients match "${query.trim()}".`
                  : "No ACP clients in this filter."}
              </p>
            )}
            {filteredAgents.map((agent) => {
              const detected = isDetectedAcpEntry(agent);
              const busy = installingId === agent.id;
              const canInstall = admin && agent.supported_methods.length > 0;
              return (
                <article key={agent.id} className="settings-list-row" role="listitem">
                  <div className="stack" style={{ gap: "0.25rem" }}>
                    <div className="cluster">
                      <strong>{agent.name}</strong>
                      <code className="mono">{agent.id}</code>
                      <span className="badge">v{agent.version}</span>
                      {agent.installed && (
                        <span className="badge badge-ok">
                          <CheckCircle2 size={12} aria-hidden="true" /> installed
                          {agent.installed_method ? ` (${agent.installed_method})` : ""}
                        </span>
                      )}
                      {!agent.installed && agent.on_path_command && (
                        <span className="badge badge-ok">on PATH</span>
                      )}
                      {agent.supported_methods.map((m) => (
                        <span key={m} className="badge">
                          {m}
                        </span>
                      ))}
                    </div>
                    <p className="muted">{agent.description}</p>
                    {agent.default_command && (
                      <p className="muted mono" style={{ fontSize: "0.8rem" }}>
                        {agent.default_command}
                        {agent.default_args?.length ? ` ${agent.default_args.join(" ")}` : ""}
                      </p>
                    )}
                  </div>
                  <div className="cluster">
                    {detected && (
                      onSelectClient ? (
                        <button
                          type="button"
                          className="button button-ghost"
                          onClick={() => onSelectClient(resolveAcpClientConfig(agent))}
                        >
                          {selectLabel}
                        </button>
                      ) : (
                        <Link
                          className="button button-ghost"
                          to="/settings/providers"
                          search={{ ...search, acp: agent.id }}
                        >
                          Configure
                        </Link>
                      )
                    )}
                    {canInstall && (
                      <button
                        type="button"
                        className={detected ? "button button-ghost" : "button button-primary"}
                        disabled={installMutation.isPending}
                        onClick={() => installMutation.mutate(agent)}
                      >
                        <Download size={14} aria-hidden="true" />{" "}
                        {busy ? "Installing…" : agent.installed ? "Reinstall" : "Install adapter"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
