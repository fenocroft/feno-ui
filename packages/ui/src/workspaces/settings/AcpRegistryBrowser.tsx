import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, ChevronRight, Download, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
  AcpProviderPresetHint,
  AcpRegistryEntryDto,
  InstallAcpAgentResponse,
  ListAcpRegistryResponse,
} from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";

export interface SelectedRegistryAgent {
  providerId: string;
  name: string;
  command: string;
  args: string[];
  presetHint?: AcpProviderPresetHint;
  installed?: InstallAcpAgentResponse;
}

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
  defaultOpen?: boolean;
  onSelect: (agent: SelectedRegistryAgent) => void;
}

function toProviderId(agentId: string): string {
  return agentId.replace(/[^a-zA-Z0-9_]/g, "_");
}

export default function AcpRegistryBrowser({
  daemonId,
  transport,
  admin,
  defaultOpen = true,
  onSelect,
}: Props) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(defaultOpen);
  const [search, setSearch] = useState("");
  const [installingId, setInstallingId] = useState<string>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    setOpen(defaultOpen);
  }, [defaultOpen]);

  const registry = useQuery({
    queryKey: [daemonId, "acp-registry"],
    queryFn: () => transport.request<ListAcpRegistryResponse>(daemonId, "GET", "/v1/acp/registry"),
    enabled: open,
  });

  const refreshMutation = useMutation({
    mutationFn: () =>
      transport.request<ListAcpRegistryResponse>(daemonId, "GET", "/v1/acp/registry?refresh=true"),
    onSuccess: (data) => {
      queryClient.setQueryData([daemonId, "acp-registry"], data);
      setFeedback({ text: `Refreshed ACP Registry v${data.version} (${data.agents.length} agents).` });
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
      await queryClient.invalidateQueries({ queryKey: [daemonId, "acp-registry"] });
      setFeedback({
        text: `Installed ${res.name} v${res.version} (${res.method}) -> ${res.command}`,
      });
      onSelect({
        providerId: toProviderId(res.id),
        name: res.name,
        command: res.command,
        args: res.args,
        presetHint: entry.preset_hint,
        installed: res,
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

  const filteredAgents = useMemo(() => {
    const all = registry.data?.agents ?? [];
    const needle = search.trim().toLowerCase();
    if (!needle) return all;
    return all.filter(
      (a) =>
        a.id.toLowerCase().includes(needle) ||
        a.name.toLowerCase().includes(needle) ||
        a.description.toLowerCase().includes(needle),
    );
  }, [registry.data?.agents, search]);

  return (
    <div className="panel stack" aria-label="Official ACP Registry">
      <div className="panel-header">
        <div>
          <button
            type="button"
            className="button button-ghost"
            aria-expanded={open}
            onClick={() => setOpen((cur) => !cur)}
          >
            {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}{" "}
            Official ACP Registry (optional)
          </button>
          <p className="muted">
            Install an adapter from the official catalog, or leave collapsed and enter any custom ACP
            command (e.g. <code>agy acp</code>) below.
          </p>
        </div>
        {open && (
          <button
            type="button"
            className="button button-ghost"
            disabled={refreshMutation.isPending}
            onClick={() => refreshMutation.mutate()}
          >
            <RefreshCw size={14} aria-hidden="true" />{" "}
            {refreshMutation.isPending ? "Refreshing…" : "Refresh"}
          </button>
        )}
      </div>

      {open && (
        <>
          <label className="field">
            Search ACP agents
            <div className="cluster">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by name or ID (e.g. claude, codex, opencode, gemini, copilot)"
              />
            </div>
          </label>

          {registry.isPending && <p role="status">Loading official ACP Registry…</p>}
          {registry.isError && (
            <p role="alert" className="notice notice-danger">
              Could not load the official ACP Registry. You can still enter an ACP command manually below.
            </p>
          )}
          {registry.data?.refresh_error && (
            <p className="notice">
              Registry refresh warning: {registry.data.refresh_error} (showing cached copy).
            </p>
          )}
          {feedback && (
            <p role="status" className={`notice ${feedback.error ? "notice-danger" : ""}`}>
              {feedback.text}
            </p>
          )}

          {registry.data && (
            <div
              className="settings-list"
              style={{ maxHeight: "18rem", overflowY: "auto" }}
              role="list"
              aria-label="ACP Registry agents"
            >
              {filteredAgents.length === 0 && (
                <p className="muted">No ACP Registry agents match &ldquo;{search}&rdquo;.</p>
              )}
              {filteredAgents.map((agent) => {
                const busy = installingId === agent.id;
                const canInstall = admin && agent.supported_methods.length > 0;
                return (
                  <article key={agent.id} className="settings-list-row" role="listitem">
                    <div>
                      <div className="cluster">
                        <strong>{agent.name}</strong>
                        <code className="mono">{agent.id}</code>
                        <span className="badge">v{agent.version}</span>
                        {agent.installed && (
                          <span className="badge badge-ok">
                            <CheckCircle2 size={12} aria-hidden="true" /> installed ({agent.installed_method})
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
                    </div>
                    <div className="cluster">
                      {agent.installed && agent.installed_command && (
                        <button
                          type="button"
                          className="button button-primary"
                          onClick={() =>
                            onSelect({
                              providerId: toProviderId(agent.id),
                              name: agent.name,
                              command: agent.installed_command!,
                              args: agent.installed_args,
                              presetHint: agent.preset_hint,
                            })
                          }
                        >
                          Use installed
                        </button>
                      )}
                      {!agent.installed && agent.on_path_command && (
                        <button
                          type="button"
                          className="button button-ghost"
                          onClick={() =>
                            onSelect({
                              providerId: toProviderId(agent.id),
                              name: agent.name,
                              command: agent.on_path_command!,
                              args: agent.id === "opencode" ? ["acp"] : agent.id === "gemini" ? ["--acp"] : [],
                              presetHint: agent.preset_hint,
                            })
                          }
                        >
                          Use on PATH
                        </button>
                      )}
                      {canInstall && (
                        <button
                          type="button"
                          className={agent.installed ? "button button-ghost" : "button button-primary"}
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
          )}
        </>
      )}
    </div>
  );
}
