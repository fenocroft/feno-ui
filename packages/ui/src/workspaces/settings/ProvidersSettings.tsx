import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Plus, RefreshCw, TestTube2, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type {
  AcpConfigMount,
  AcpProviderDto,
  AcpSandboxMode,
  AcpTransportKind,
  DaemonConfigResponse,
  DiscoveredModelDto,
  ModelProfileDto,
  ProviderSummaryDto,
  TestProviderResponse,
} from "../../api/feno-api-types";
import { daemonListKey } from "../../api/sse-sync";
import type { DaemonTransport } from "../../api/transport";
import AcpClientsManager from "./AcpClientsManager";
import {
  resolveAcpClientConfig,
  useAcpRegistry,
  type AcpAuthMode,
  type ResolvedAcpClientConfig,
} from "./acpClients";
import DetectedAcpClientPicker, { type AcpSelectionKey } from "./DetectedAcpClientPicker";
import {
  DiscoveredModelsCatalog,
  ModelCombobox,
  formatTokenCount,
  probeToDiscoveredModels,
  suggestProfileId,
  useDiscoveredModels,
} from "./ModelDiscovery";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
  initialAcpClientId?: string;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitArgs(raw: string): string[] {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function postureBadge(acp: AcpProviderDto): { label: string; cls: string } {
  if (acp.security_posture === "croft_credentials_bypass" || (acp.sandbox === "croft" && acp.allow_credentials_in_croft)) {
    return { label: "croft · credentials mounted (policy bypass)", cls: "badge-warn" };
  }
  if (acp.sandbox === "croft") {
    return { label: "croft · zero-secrets", cls: "badge-ok" };
  }
  return { label: "host · advisory policy", cls: "badge-warn" };
}

export default function ProvidersSettings({ daemonId, transport, admin, initialAcpClientId }: Props) {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: [daemonId, "config"],
    queryFn: () => transport.request<DaemonConfigResponse>(daemonId, "GET", "/v1/config"),
  });

  // Provider form state
  const [provId, setProvId] = useState("");
  const [protocol, setProtocol] = useState(initialAcpClientId ? "acp" : "openai_chat");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [apiKeyEnv, setApiKeyEnv] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [cacheBreakpoints, setCacheBreakpoints] = useState(false);

  // ACP-specific form state
  const [acpTransport, setAcpTransport] = useState<AcpTransportKind>("stdio");
  const [acpAuthMode, setAcpAuthMode] = useState<AcpAuthMode>("croft_proxy");
  const [acpSelection, setAcpSelection] = useState<AcpSelectionKey>("");
  const [acpInstallerOpen, setAcpInstallerOpen] = useState(false);
  const [acpCommand, setAcpCommand] = useState("claude-agent-acp");
  const [acpArgs, setAcpArgs] = useState("");
  const [acpEnvPassthrough, setAcpEnvPassthrough] = useState("PATH, HOME, XDG_CONFIG_HOME");
  const [acpRoMounts, setAcpRoMounts] = useState("");
  const [acpConfigHostPath, setAcpConfigHostPath] = useState("~/.claude");
  const [acpConfigGuestPath, setAcpConfigGuestPath] = useState("/tmp/feno-home/.claude");
  const [acpConfigReadonly, setAcpConfigReadonly] = useState(false);
  const [acpAllowCredsAck, setAcpAllowCredsAck] = useState(false);
  const [acpUpstreamUrl, setAcpUpstreamUrl] = useState("https://api.anthropic.com");
  const [acpUpstreamAuthHeader, setAcpUpstreamAuthHeader] = useState("x-api-key");
  const [acpUpstreamAuthPrefix, setAcpUpstreamAuthPrefix] = useState("");
  const [acpUpstreamEnvUrlVar, setAcpUpstreamEnvUrlVar] = useState("ANTHROPIC_BASE_URL");
  const [acpUpstreamEnvKeyVar, setAcpUpstreamEnvKeyVar] = useState("ANTHROPIC_API_KEY");
  const [acpExposeMcpBridge, setAcpExposeMcpBridge] = useState(true);
  const [acpNotes, setAcpNotes] = useState<string>();

  const [provFeedback, setProvFeedback] = useState<{ text: string; error?: boolean }>();
  const [provBusy, setProvBusy] = useState(false);
  const [probe, setProbe] = useState<TestProviderResponse>();
  const [confirmDeleteProv, setConfirmDeleteProv] = useState<string>();

  // Model profile form state
  const [modelProfileId, setModelProfileId] = useState("");
  const [modelProvider, setModelProvider] = useState("");
  const [modelName, setModelName] = useState("");
  const [maxContext, setMaxContext] = useState(32768);
  const [maxOutput, setMaxOutput] = useState(4096);
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<string>();
  const [modelFeedback, setModelFeedback] = useState<{ text: string; error?: boolean }>();
  const [expandedProviderModels, setExpandedProviderModels] = useState<string>();

  const providers = config.data?.providers ?? [];
  const models = config.data?.models ?? [];
  const discovery = useDiscoveredModels(daemonId, transport, providers.length > 0);

  async function refreshConfig() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [daemonId, "config"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "discovered-models"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "secrets"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "doctor"] }),
      queryClient.invalidateQueries({ queryKey: daemonListKey }),
    ]);
  }

  function loadProvider(p: ProviderSummaryDto) {
    setProvId(p.id);
    setProtocol(p.protocol);
    setBaseUrl(p.base_url);
    setApiKeyEnv(p.api_key_env);
    setApiKey("");
    setMaxConcurrency(p.max_concurrency);
    setCacheBreakpoints(p.enable_explicit_cache_breakpoints);
    if (p.acp) {
      setAcpTransport(p.acp.transport);
      setAcpSelection(p.acp.transport === "stdio" ? "custom" : "remote");
      setAcpCommand(p.acp.command ?? "");
      setAcpArgs(p.acp.args.join(" "));
      setAcpEnvPassthrough(p.acp.env_passthrough.join(", "));
      setAcpRoMounts(p.acp.ro_mounts.join(", "));
      setAcpExposeMcpBridge(p.acp.expose_mcp_bridge ?? p.acp.transport === "stdio");
      setAcpUpstreamUrl(p.acp.upstream_url ?? "");
      setAcpUpstreamAuthHeader(p.acp.upstream_auth_header ?? "");
      setAcpUpstreamAuthPrefix(p.acp.upstream_auth_prefix ?? "");
      setAcpUpstreamEnvUrlVar(p.acp.upstream_env_url_var ?? "");
      setAcpUpstreamEnvKeyVar(p.acp.upstream_env_key_var ?? "");
      setAcpNotes(undefined);
      const firstMount = p.acp.config_mounts[0];
      if (firstMount) {
        setAcpConfigHostPath(firstMount.host_path);
        setAcpConfigGuestPath(firstMount.guest_path);
        setAcpConfigReadonly(firstMount.readonly);
      }
      setAcpAllowCredsAck(p.acp.allow_credentials_in_croft);
      if (p.acp.sandbox === "host") {
        setAcpAuthMode("host");
      } else if (p.acp.allow_credentials_in_croft) {
        setAcpAuthMode("croft_mount");
      } else {
        setAcpAuthMode("croft_proxy");
      }
    }
    setProbe(undefined);
    setProvFeedback(undefined);
  }

  const applyAcpClient = useCallback((client: ResolvedAcpClientConfig) => {
    setProvId(client.providerId);
    setProtocol("acp");
    setAcpSelection(client.agentId);
    setAcpTransport("stdio");
    setBaseUrl("");
    setAcpCommand(client.command);
    setAcpArgs(client.args.join(" "));
    setAcpAuthMode(client.authMode);
    setApiKeyEnv(client.apiKeyEnv);
    setAcpUpstreamUrl(client.upstreamUrl);
    setAcpUpstreamAuthHeader(client.upstreamAuthHeader);
    setAcpUpstreamAuthPrefix(client.upstreamAuthPrefix);
    setAcpUpstreamEnvUrlVar(client.upstreamEnvUrlVar);
    setAcpUpstreamEnvKeyVar(client.upstreamEnvKeyVar);
    setAcpConfigHostPath(client.configHostPath);
    setAcpConfigGuestPath(client.configGuestPath);
    setAcpNotes(client.notes);
    setAcpAllowCredsAck(false);
    setProbe(undefined);
    setProvFeedback({
      text: `Loaded ${client.name} (${client.command}) into provider form. Click "Test connection" or "Save provider".`,
    });
  }, []);

  const preselectRegistry = useAcpRegistry(daemonId, transport, Boolean(initialAcpClientId));
  const appliedInitialAcpRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialAcpClientId || appliedInitialAcpRef.current === initialAcpClientId) return;
    const entry = preselectRegistry.data?.agents.find((a) => a.id === initialAcpClientId);
    if (!entry) return;
    appliedInitialAcpRef.current = initialAcpClientId;
    applyAcpClient(resolveAcpClientConfig(entry));
  }, [applyAcpClient, initialAcpClientId, preselectRegistry.data?.agents]);

  function applyCustomAcp() {
    setProtocol("acp");
    setAcpSelection("custom");
    setAcpTransport("stdio");
    setBaseUrl("");
    setAcpCommand("");
    setAcpArgs("");
    setAcpAuthMode("croft_proxy");
    setApiKeyEnv("");
    setAcpUpstreamUrl("");
    setAcpUpstreamAuthHeader("");
    setAcpUpstreamAuthPrefix("");
    setAcpUpstreamEnvUrlVar("");
    setAcpUpstreamEnvKeyVar("");
    setAcpConfigHostPath("");
    setAcpConfigGuestPath("");
    setAcpNotes("Enter any ACP-compatible local command and arguments (e.g. agy acp).");
    setAcpAllowCredsAck(false);
    setProbe(undefined);
  }

  function applyRemoteAcp() {
    setProtocol("acp");
    setAcpSelection("remote");
    if (!provId.trim()) setProvId("remote_acp");
    setAcpTransport("websocket");
    if (!baseUrl.startsWith("ws")) setBaseUrl("wss://127.0.0.1:8787/acp");
    setAcpCommand("");
    setAcpArgs("");
    setAcpAuthMode("host");
    if (!apiKeyEnv.trim()) setApiKeyEnv("FENO_REMOTE_ACP_TOKEN");
    setAcpNotes("Connect to a remote ACP server over WebSocket (ws:// / wss://) or Streamable HTTP+SSE.");
    setProbe(undefined);
  }

  function prefillProfileFromDiscovered(providerId: string, discovered: DiscoveredModelDto) {
    setModelProvider(providerId);
    setModelName(discovered.id);
    setModelProfileId(
      suggestProfileId(
        providerId,
        discovered.id,
        models.map((m) => m.id),
      ),
    );
    if (discovered.context_window && discovered.context_window >= 1024) {
      setMaxContext(discovered.context_window);
    }
    if (discovered.max_output_tokens && discovered.max_output_tokens >= 256) {
      setMaxOutput(discovered.max_output_tokens);
    }
    setModelFeedback({
      text: `Pre-filled model profile for ${providerId}/${discovered.id}. Review limits and click "Save model profile".`,
    });
  }

  function loadModel(m: ModelProfileDto) {
    setModelProfileId(m.id);
    setModelProvider(m.provider);
    setModelName(m.model);
    setMaxContext(m.max_context_tokens);
    setMaxOutput(m.max_output_tokens);
    setModelFeedback(undefined);
  }

  function buildAcpPayload(): AcpProviderDto {
    const isStdio = acpTransport === "stdio";
    const sandbox: AcpSandboxMode = isStdio && acpAuthMode !== "host" ? "croft" : "host";
    const configMounts: AcpConfigMount[] =
      isStdio && acpAuthMode === "croft_mount" && acpConfigHostPath.trim()
        ? [{
            host_path: acpConfigHostPath.trim(),
            guest_path: acpConfigGuestPath.trim(),
            readonly: acpConfigReadonly,
          }]
        : [];
    const useProxy = isStdio && acpAuthMode === "croft_proxy" && Boolean(acpUpstreamUrl.trim());
    return {
      transport: acpTransport,
      sandbox,
      command: isStdio ? acpCommand.trim() || undefined : undefined,
      args: isStdio ? splitArgs(acpArgs) : [],
      env_passthrough: isStdio && sandbox === "host" ? splitList(acpEnvPassthrough) : [],
      env_from_host: {},
      allow_credentials_in_croft: isStdio && acpAuthMode === "croft_mount" && acpAllowCredsAck,
      config_mounts: configMounts,
      ro_mounts: isStdio && sandbox === "croft" ? splitList(acpRoMounts) : [],
      upstream_url: useProxy ? acpUpstreamUrl.trim() : undefined,
      upstream_auth_header: useProxy ? acpUpstreamAuthHeader.trim() || undefined : undefined,
      upstream_auth_prefix: useProxy ? acpUpstreamAuthPrefix || undefined : undefined,
      upstream_env_url_var: useProxy ? acpUpstreamEnvUrlVar.trim() || undefined : undefined,
      upstream_env_key_var: useProxy ? acpUpstreamEnvKeyVar.trim() || undefined : undefined,
      expose_mcp_bridge: isStdio ? acpExposeMcpBridge : false,
      config_options: {},
    };
  }

  async function testProvider() {
    setProbe(undefined);
    setProvFeedback(undefined);
    try {
      const res = await transport.request<TestProviderResponse>(
        daemonId,
        "POST",
        "/v1/config/providers/test",
        {
          provider_id: provId.trim() || undefined,
          protocol,
          base_url: protocol === "acp" && acpTransport === "stdio" ? "" : baseUrl.trim(),
          api_key_env: apiKeyEnv.trim() || undefined,
          api_key: apiKey.trim() || undefined,
          acp: protocol === "acp" ? buildAcpPayload() : undefined,
        },
      );
      setProbe(res);
      const discovered = probeToDiscoveredModels(res);
      const firstDiscovered = discovered[0];
      if (firstDiscovered && !modelName.trim()) {
        setModelName(firstDiscovered.id);
        if (firstDiscovered.context_window && firstDiscovered.context_window >= 1024) {
          setMaxContext(firstDiscovered.context_window);
        }
        if (firstDiscovered.max_output_tokens && firstDiscovered.max_output_tokens >= 256) {
          setMaxOutput(firstDiscovered.max_output_tokens);
        }
      }
    } catch (err) {
      setProvFeedback({ text: err instanceof Error ? err.message : "Connection test failed.", error: true });
    }
  }

  async function saveProvider(event: FormEvent) {
    event.preventDefault();
    if (!admin || provBusy) return;
    const id = provId.trim();
    if (!id) return;
    if (protocol === "acp" && acpTransport === "stdio" && acpAuthMode === "croft_mount" && !acpAllowCredsAck) {
      setProvFeedback({
        text: "You must explicitly acknowledge the Zero Secrets policy bypass to mount an agent config directory in the croft.",
        error: true,
      });
      return;
    }
    const secretVal = apiKey.trim();
    setApiKey("");
    setProvBusy(true);
    setProvFeedback(undefined);
    try {
      await transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/providers/${encodeURIComponent(id)}`,
        {
          protocol,
          base_url: protocol === "acp" && acpTransport === "stdio" ? "" : baseUrl.trim(),
          api_key_env: apiKeyEnv.trim() || undefined,
          api_key: secretVal || undefined,
          max_concurrency: maxConcurrency,
          enable_explicit_cache_breakpoints: protocol === "anthropic_messages" ? cacheBreakpoints : false,
          acp: protocol === "acp" ? buildAcpPayload() : undefined,
        },
      );
      await refreshConfig();
      if (!modelProvider) setModelProvider(id);
      setProvFeedback({ text: `Provider '${id}' saved and reloaded live.` });
    } catch (err) {
      setProvFeedback({ text: err instanceof Error ? err.message : "Could not save provider.", error: true });
    } finally {
      setProvBusy(false);
    }
  }

  const deleteProvider = useMutation({
    mutationFn: (id: string) =>
      transport.request<DaemonConfigResponse>(daemonId, "DELETE", `/v1/config/providers/${encodeURIComponent(id)}`),
    onSuccess: async () => {
      setConfirmDeleteProv(undefined);
      await refreshConfig();
    },
    onError: (err) => {
      setProvFeedback({ text: err instanceof Error ? err.message : "Could not delete provider.", error: true });
    },
  });

  const saveModel = useMutation({
    mutationFn: () =>
      transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/models/${encodeURIComponent(modelProfileId.trim())}`,
        {
          provider: (modelProvider || config.data?.providers[0]?.id || "").trim(),
          model: modelName.trim(),
          max_context_tokens: maxContext,
          max_output_tokens: maxOutput,
        },
      ),
    onSuccess: async () => {
      setModelFeedback({ text: `Model profile '${modelProfileId.trim()}' saved and reloaded live.` });
      await refreshConfig();
    },
    onError: (err) => {
      setModelFeedback({ text: err instanceof Error ? err.message : "Could not save model profile.", error: true });
    },
  });

  const deleteModel = useMutation({
    mutationFn: (id: string) =>
      transport.request<DaemonConfigResponse>(daemonId, "DELETE", `/v1/config/models/${encodeURIComponent(id)}`),
    onSuccess: async () => {
      setConfirmDeleteModel(undefined);
      await refreshConfig();
    },
    onError: (err) => {
      setModelFeedback({ text: err instanceof Error ? err.message : "Could not delete model profile.", error: true });
    },
  });

  const isAcp = protocol === "acp";
  const isAcpStdio = isAcp && acpTransport === "stdio";
  const selectedModelProvider = modelProvider || providers[0]?.id || "";
  const discoveryByProvider = new Map(
    (discovery.query.data?.providers ?? []).map((entry) => [entry.provider_id, entry]),
  );
  const selectedProviderDiscovery = selectedModelProvider
    ? discoveryByProvider.get(selectedModelProvider)
    : undefined;
  const formDiscoveredModels: DiscoveredModelDto[] =
    selectedProviderDiscovery && selectedProviderDiscovery.models.length > 0
      ? selectedProviderDiscovery.models
      : probe && provId.trim() === selectedModelProvider
        ? probeToDiscoveredModels(probe)
        : [];
  const profileAvailability = discovery.query.data?.profile_availability ?? {};
  const probeModels = probeToDiscoveredModels(probe);

  if (acpInstallerOpen) {
    return (
      <AcpClientsManager
        daemonId={daemonId}
        transport={transport}
        admin={admin}
        onBack={() => setAcpInstallerOpen(false)}
        backLabel="Back to providers"
        selectLabel="Use in provider form"
        onSelectClient={(client) => {
          applyAcpClient(client);
          setAcpInstallerOpen(false);
        }}
      />
    );
  }

  return (
    <div className="stack">
      {!admin && <p className="notice">Admin access is required to edit providers and models.</p>}
      {config.isPending && <p role="status">Loading configuration…</p>}
      {config.isError && <p role="alert" className="notice notice-danger">Could not load daemon configuration.</p>}

      <section className="panel stack" aria-labelledby="providers-heading">
        <h2 id="providers-heading">AI model providers</h2>
        <p className="muted">
          Configure local (Ollama, vLLM, llama.cpp), hosted HTTP APIs, or Agent Client Protocol (ACP)
          coding agents. API keys are stored write-only in <code>secrets.env</code> and hot-reloaded immediately.
        </p>

        {providers.length > 0 && (
          <div className="settings-list">
            {providers.map((p) => {
              const acpBadge = p.acp ? postureBadge(p.acp) : undefined;
              const disc = discoveryByProvider.get(p.id);
              const modelsOpen = expandedProviderModels === p.id;
              if (acpInstallerOpen) {
    return (
      <AcpClientsManager
        daemonId={daemonId}
        transport={transport}
        admin={admin}
        onBack={() => setAcpInstallerOpen(false)}
        backLabel="Back to providers"
        selectLabel="Use in provider form"
        onSelectClient={(client) => {
          applyAcpClient(client);
          setAcpInstallerOpen(false);
        }}
      />
    );
  }

  return (
                <div key={p.id} className="stack">
                  <article className="settings-list-row">
                    <div>
                      <div className="cluster">
                        <strong className="mono">{p.id}</strong>
                        <span className="badge">
                          {p.acp ? `acp · ${p.acp.transport}` : p.protocol}
                        </span>
                        {acpBadge && <span className={`badge ${acpBadge.cls}`}>{acpBadge.label}</span>}
                        {p.api_key_env && (
                          <span className={`badge ${p.api_key_configured ? "badge-ok" : "badge-warn"}`}>
                            {p.api_key_env}: {p.api_key_configured ? "set" : "missing"}
                          </span>
                        )}
                        {discovery.query.isPending && !disc && (
                          <span className="badge">discovering…</span>
                        )}
                        {disc && disc.reachable && (
                          <span className="badge badge-ok">{disc.models.length} model(s)</span>
                        )}
                        {disc && !disc.reachable && (
                          <span className="badge badge-warn">unreachable</span>
                        )}
                      </div>
                      <p className="muted mono">
                        {p.acp && p.acp.transport === "stdio"
                          ? [p.acp.command, ...p.acp.args].filter(Boolean).join(" ")
                          : p.base_url}
                      </p>
                    </div>
                    <div className="cluster">
                      <button
                        type="button"
                        className="button button-ghost"
                        aria-expanded={modelsOpen}
                        onClick={() => setExpandedProviderModels(modelsOpen ? undefined : p.id)}
                      >
                        {modelsOpen
                          ? <ChevronDown size={14} aria-hidden="true" />
                          : <ChevronRight size={14} aria-hidden="true" />}{" "}
                        Models
                      </button>
                      <button
                        type="button"
                        className="button button-ghost"
                        aria-label={`Refresh models for ${p.id}`}
                        disabled={discovery.refreshProvider.isPending}
                        onClick={() => discovery.refreshProvider.mutate(p.id)}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                      </button>
                      <button type="button" className="button button-ghost" onClick={() => loadProvider(p)}>
                        Edit
                      </button>
                      {admin && (confirmDeleteProv === p.id ? (
                        <>
                          <button
                            type="button"
                            className="button button-danger"
                            disabled={deleteProvider.isPending}
                            onClick={() => deleteProvider.mutate(p.id)}
                          >
                            Confirm delete
                          </button>
                          <button type="button" className="button button-ghost" onClick={() => setConfirmDeleteProv(undefined)}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="button button-ghost"
                          aria-label={`Delete provider ${p.id}`}
                          onClick={() => setConfirmDeleteProv(p.id)}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </article>
                  {modelsOpen && (
                    <DiscoveredModelsCatalog
                      providers={disc ? [disc] : []}
                      configuredProfiles={models}
                      loading={discovery.query.isPending}
                      refreshing={discovery.refreshProvider.isPending}
                      onRefresh={() => discovery.refreshProvider.mutate(p.id)}
                      emptyMessage="No model discovery data yet. Click Refresh models to probe this provider."
                      renderActions={
                        admin
                          ? (prov, discoveredModel) => (
                              <button
                                type="button"
                                className="button button-ghost"
                                onClick={() => prefillProfileFromDiscovered(prov.provider_id, discoveredModel)}
                              >
                                Create profile
                              </button>
                            )
                          : undefined
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {admin && (
          <form className="stack settings-subform" onSubmit={saveProvider}>
            <h3>Add or update provider</h3>
            {isAcp && (
              <DetectedAcpClientPicker
                daemonId={daemonId}
                transport={transport}
                selectedKey={acpSelection}
                onSelectClient={applyAcpClient}
                onSelectCustom={applyCustomAcp}
                onSelectRemote={applyRemoteAcp}
                onOpenInstaller={() => setAcpInstallerOpen(true)}
                activeNotes={acpNotes}
              />
            )}
            <div className="settings-grid">
              <label className="field">
                Provider ID
                <input className="mono" required value={provId} onChange={(e) => setProvId(e.target.value)} placeholder="e.g. ollama, anthropic, claude_acp" />
              </label>
              <label className="field">
                Protocol
                <select value={protocol} onChange={(e) => setProtocol(e.target.value)}>
                  <option value="openai_chat">openai_chat (Ollama / vLLM / llama.cpp)</option>
                  <option value="openai_responses">openai_responses (OpenAI)</option>
                  <option value="anthropic_messages">anthropic_messages (Anthropic)</option>
                  <option value="acp">acp (Agent Client Protocol — Claude Code / Codex / Gemini / OpenCode / Remote)</option>
                </select>
              </label>

              {isAcp && (
                <label className="field">
                  ACP transport
                  <select
                    value={acpTransport}
                    onChange={(e) => {
                      const next = e.target.value as AcpTransportKind;
                      setAcpTransport(next);
                      if (next === "websocket" && !baseUrl.startsWith("ws")) {
                        setBaseUrl("wss://127.0.0.1:8787/acp");
                      } else if (next === "http" && !baseUrl.startsWith("http")) {
                        setBaseUrl("https://127.0.0.1:8787/acp");
                      }
                    }}
                  >
                    <option value="stdio">stdio (Local ACP CLI subprocess)</option>
                    <option value="websocket">websocket (Remote ws:// or wss:// ACP server)</option>
                    <option value="http">http (Remote Streamable HTTP+SSE ACP server)</option>
                  </select>
                </label>
              )}

              {!isAcpStdio && (
                <label className="field">
                  {isAcp ? "ACP endpoint URL" : "Base URL"}
                  <input className="mono" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
                </label>
              )}

              {isAcpStdio && (
                <>
                  <label className="field">
                    ACP command
                    <input className="mono" required value={acpCommand} onChange={(e) => setAcpCommand(e.target.value)} placeholder="e.g. agy, claude-agent-acp, codex-acp, gemini, opencode" />
                  </label>
                  <label className="field">
                    Command arguments (space-separated)
                    <input className="mono" value={acpArgs} onChange={(e) => setAcpArgs(e.target.value)} placeholder="e.g. --acp or acp" />
                  </label>
                  <label className="field">
                    Sandbox &amp; credential mode
                    <select value={acpAuthMode} onChange={(e) => setAcpAuthMode(e.target.value as AcpAuthMode)}>
                      <option value="croft_proxy">Croft sandbox + Host API-key proxy (Recommended — Zero Secrets)</option>
                      <option value="croft_mount">Croft sandbox + Mount agent config dir (Subscription — Policy Bypass)</option>
                      <option value="host">Host process (Advisory policy; fs/terminal routed to croft)</option>
                    </select>
                  </label>
                </>
              )}

              <label className="field">
                Max concurrency
                <input type="number" min={1} max={32} value={maxConcurrency} onChange={(e) => setMaxConcurrency(Number(e.target.value))} />
              </label>

              {(!isAcpStdio || acpAuthMode === "croft_proxy") && (
                <>
                  <label className="field">
                    API key / Bearer token secret name (optional)
                    <input className="mono" value={apiKeyEnv} onChange={(e) => setApiKeyEnv(e.target.value)} placeholder="e.g. ANTHROPIC_API_KEY" />
                  </label>
                  <label className="field">
                    New API key / token (write-only, leave blank to keep existing)
                    <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                  </label>
                </>
              )}
            </div>

            {isAcpStdio && acpAuthMode === "croft_proxy" && (
              <div className="settings-grid">
                <label className="field">
                  Upstream LLM proxy URL (optional, keeps secrets on host)
                  <input className="mono" value={acpUpstreamUrl} onChange={(e) => setAcpUpstreamUrl(e.target.value)} placeholder="https://api.anthropic.com" />
                </label>
                <label className="field">
                  Upstream auth header
                  <input className="mono" value={acpUpstreamAuthHeader} onChange={(e) => setAcpUpstreamAuthHeader(e.target.value)} placeholder="x-api-key or authorization" />
                </label>
                <label className="field">
                  Guest base-URL env var
                  <input className="mono" value={acpUpstreamEnvUrlVar} onChange={(e) => setAcpUpstreamEnvUrlVar(e.target.value)} placeholder="ANTHROPIC_BASE_URL" />
                </label>
                <label className="field">
                  Guest API-key env var (receives dummy placeholder)
                  <input className="mono" value={acpUpstreamEnvKeyVar} onChange={(e) => setAcpUpstreamEnvKeyVar(e.target.value)} placeholder="ANTHROPIC_API_KEY" />
                </label>
              </div>
            )}

            {isAcpStdio && acpAuthMode === "croft_mount" && (
              <div className="stack">
                <p role="alert" className="notice notice-danger">
                  <strong>Policy bypass warning:</strong> Mounting an agent configuration directory (such as{" "}
                  <code>~/.claude</code>, <code>~/.codex</code>, or <code>~/.gemini</code>) into the croft
                  makes your OAuth/subscription tokens readable by processes inside the sandbox, explicitly
                  bypassing FenoCroft&apos;s <em>Zero Secrets in the Croft</em> invariant.
                </p>
                <div className="settings-grid">
                  <label className="field">
                    Agent config host path
                    <input className="mono" required value={acpConfigHostPath} onChange={(e) => setAcpConfigHostPath(e.target.value)} placeholder="~/.claude" />
                  </label>
                  <label className="field">
                    Guest mount path (inside croft)
                    <input className="mono" value={acpConfigGuestPath} onChange={(e) => setAcpConfigGuestPath(e.target.value)} placeholder="/tmp/feno-home/.claude" />
                  </label>
                </div>
                <label className="cluster">
                  <input type="checkbox" checked={acpConfigReadonly} onChange={(e) => setAcpConfigReadonly(e.target.checked)} />
                  Mount config directory read-only (leave unchecked if CLI refreshes OAuth tokens on disk)
                </label>
                <label className="cluster">
                  <input type="checkbox" checked={acpAllowCredsAck} onChange={(e) => setAcpAllowCredsAck(e.target.checked)} />
                  I understand this mounts provider credentials/tokens into the croft sandbox, bypassing FenoCroft&apos;s Zero Secrets policy.
                </label>
              </div>
            )}

            {isAcpStdio && acpAuthMode === "host" && (
              <div className="stack">
                <p className="notice">
                  Host-process ACP runs outside the croft namespace. FenoCroft routes ACP <code>fs/*</code> and{" "}
                  <code>terminal/*</code> callbacks into <code>feno-croft</code> and gates{" "}
                  <code>session/request_permission</code> through policy, which is advisory per the ACP spec.
                </p>
                <label className="field">
                  Host env passthrough (comma-separated)
                  <input className="mono" value={acpEnvPassthrough} onChange={(e) => setAcpEnvPassthrough(e.target.value)} placeholder="PATH, HOME, XDG_CONFIG_HOME" />
                </label>
              </div>
            )}

            {isAcpStdio && acpAuthMode !== "host" && (
              <label className="field">
                Additional read-only host mounts (optional — resolved binary toolchain prefix is auto-mounted)
                <input className="mono" value={acpRoMounts} onChange={(e) => setAcpRoMounts(e.target.value)} placeholder="Optional comma-separated paths" />
              </label>
            )}

            {isAcpStdio && (
              <label className="cluster">
                <input type="checkbox" checked={acpExposeMcpBridge} onChange={(e) => setAcpExposeMcpBridge(e.target.checked)} />
                Expose FenoCroft policy-gated Host MCP Bridge (memory, skills, scm, attached MCP plugins)
              </label>
            )}

            {protocol === "anthropic_messages" && (
              <label className="cluster">
                <input type="checkbox" checked={cacheBreakpoints} onChange={(e) => setCacheBreakpoints(e.target.checked)} />
                Enable explicit prompt cache breakpoints (Anthropic)
              </label>
            )}

            <div className="cluster">
              <button type="submit" className="button button-primary" disabled={provBusy}>
                <Plus size={15} aria-hidden="true" /> {provBusy ? "Saving…" : "Save provider"}
              </button>
              <button type="button" className="button button-ghost" onClick={() => void testProvider()}>
                <TestTube2 size={15} aria-hidden="true" /> Test connection
              </button>
            </div>
            {probe && (
              <div role="status" className={`notice ${probe.reachable ? "" : "notice-danger"}`}>
                <p>{probe.message}</p>
                {probe.acp_agent && probe.acp_agent.auth_methods.length > 0 && (
                  <p className="muted">Auth methods: {probe.acp_agent.auth_methods.join(", ")}</p>
                )}
                {probeModels.length > 0 && (
                  <div className="model-probe-chips" aria-label="Discovered models preview">
                    {probeModels.slice(0, 12).map((m) => (
                      <span key={m.id} className="badge mono">
                        {m.id}
                        {m.context_window ? ` · ${formatTokenCount(m.context_window)}` : ""}
                        {m.is_default ? " (default)" : ""}
                      </span>
                    ))}
                    {probeModels.length > 12 && (
                      <span className="muted">+{probeModels.length - 12} more</span>
                    )}
                  </div>
                )}
              </div>
            )}
            {provFeedback && (
              <p role={provFeedback.error ? "alert" : "status"} className={`notice ${provFeedback.error ? "notice-danger" : ""}`}>
                {provFeedback.text}
              </p>
            )}
          </form>
        )}
      </section>

      <section className="panel stack" aria-labelledby="models-heading">
        <h2 id="models-heading">Model profiles</h2>
        <p className="muted">
          Map named model profiles (used by agents for gate, worker, compactor, and escalation roles) to a
          configured provider.
        </p>

        {models.length > 0 && (
          <div className="settings-list">
            {models.map((m) => {
              const availability = profileAvailability[m.id];
              if (acpInstallerOpen) {
    return (
      <AcpClientsManager
        daemonId={daemonId}
        transport={transport}
        admin={admin}
        onBack={() => setAcpInstallerOpen(false)}
        backLabel="Back to providers"
        selectLabel="Use in provider form"
        onSelectClient={(client) => {
          applyAcpClient(client);
          setAcpInstallerOpen(false);
        }}
      />
    );
  }

  return (
                <article key={m.id} className="settings-list-row">
                  <div>
                    <div className="cluster">
                      <strong className="mono">{m.id}</strong>
                      <span className="badge">{m.provider}</span>
                      <span className="muted mono">{m.model}</span>
                      {availability === "available" && (
                        <span className="badge badge-ok">verified</span>
                      )}
                      {availability === "unavailable" && (
                        <span className="badge badge-warn">not advertised by provider</span>
                      )}
                    </div>
                    <p className="muted">
                      Context: {m.max_context_tokens.toLocaleString()} tokens · Max output: {m.max_output_tokens.toLocaleString()} tokens
                    </p>
                  </div>
                  <div className="cluster">
                    <button type="button" className="button button-ghost" onClick={() => loadModel(m)}>
                      Edit
                    </button>
                    {admin && (confirmDeleteModel === m.id ? (
                      <>
                        <button
                          type="button"
                          className="button button-danger"
                          disabled={deleteModel.isPending}
                          onClick={() => deleteModel.mutate(m.id)}
                        >
                          Confirm delete
                        </button>
                        <button type="button" className="button button-ghost" onClick={() => setConfirmDeleteModel(undefined)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="button button-ghost"
                        aria-label={`Delete model ${m.id}`}
                        onClick={() => setConfirmDeleteModel(m.id)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {admin && (
          <form
            className="stack settings-subform"
            onSubmit={(e) => {
              e.preventDefault();
              if (!saveModel.isPending) saveModel.mutate();
            }}
          >
            <h3>Add or update model profile</h3>
            <div className="settings-grid">
              <label className="field">
                Profile ID
                <input className="mono" required value={modelProfileId} onChange={(e) => setModelProfileId(e.target.value)} placeholder="e.g. primary, cloud_frontier" />
              </label>
              <label className="field">
                Provider
                <select
                  required
                  value={modelProvider || providers[0]?.id || ""}
                  onChange={(e) => setModelProvider(e.target.value)}
                >
                  {providers.length === 0 && <option value="">Add a provider first</option>}
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
                </select>
              </label>
              <label className="field">
                Model ID
                <ModelCombobox
                  value={modelName}
                  onChange={setModelName}
                  models={formDiscoveredModels}
                  loading={discovery.query.isPending && Boolean(selectedModelProvider)}
                  refreshing={discovery.refreshProvider.isPending}
                  onRefresh={
                    selectedModelProvider
                      ? () => discovery.refreshProvider.mutate(selectedModelProvider)
                      : undefined
                  }
                  onSelectDiscovered={(m) => {
                    if (m.context_window && m.context_window >= 1024) {
                      setMaxContext(m.context_window);
                    }
                    if (m.max_output_tokens && m.max_output_tokens >= 256) {
                      setMaxOutput(m.max_output_tokens);
                    }
                  }}
                  placeholder="e.g. qwen3:30b or default"
                  emptyHint={
                    selectedProviderDiscovery && !selectedProviderDiscovery.reachable
                      ? `Could not query '${selectedModelProvider}': enter a model ID manually.`
                      : undefined
                  }
                />
              </label>
              <label className="field">
                Context window (tokens)
                <input type="number" min={1024} step={1} value={maxContext} onChange={(e) => setMaxContext(Number(e.target.value))} />
              </label>
              <label className="field">
                Max output tokens
                <input type="number" min={256} step={1} value={maxOutput} onChange={(e) => setMaxOutput(Number(e.target.value))} />
              </label>
            </div>
            <div className="cluster">
              <button type="submit" className="button button-primary" disabled={providers.length === 0 || saveModel.isPending}>
                <Plus size={15} aria-hidden="true" /> {saveModel.isPending ? "Saving…" : "Save model profile"}
              </button>
            </div>
            {modelFeedback && (
              <p role={modelFeedback.error ? "alert" : "status"} className={`notice ${modelFeedback.error ? "notice-danger" : ""}`}>
                {modelFeedback.text}
              </p>
            )}
          </form>
        )}
      </section>
    </div>
  );
}
