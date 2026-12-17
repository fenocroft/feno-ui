import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Plug, Sparkles, TestTube2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type {
  AcpProviderDto,
  AcpSandboxMode,
  AcpTransportKind,
  CatalogPlugin,
  DaemonConfigResponse,
  DoctorResponse,
  TestProviderResponse,
} from "../../api/feno-api-types";
import { daemonListKey } from "../../api/sse-sync";
import type { DaemonTransport } from "../../api/transport";
import AcpClientsManager from "./AcpClientsManager";
import {
  mergeAllowDomains,
  type AcpAuthMode,
  type ResolvedAcpClientConfig,
} from "./acpClients";
import DetectedAcpClientPicker, { type AcpSelectionKey } from "./DetectedAcpClientPicker";
import {
  ModelCombobox,
  formatTokenCount,
  probeToDiscoveredModels,
} from "./ModelDiscovery";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
  search: { daemon?: string };
}

interface Preset {
  id: string;
  label: string;
  protocol: "openai_chat" | "openai_responses" | "anthropic_messages" | "acp";
  baseUrl: string;
  apiKeyEnv: string;
  needsKey: boolean;
  defaultModel: string;
  maxContext: number;
}

const PRESETS: Preset[] = [
  {
    id: "ollama",
    label: "Ollama (local)",
    protocol: "openai_chat",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKeyEnv: "",
    needsKey: false,
    defaultModel: "qwen3:30b",
    maxContext: 32768,
  },
  {
    id: "local_vllm",
    label: "vLLM / llama.cpp",
    protocol: "openai_chat",
    baseUrl: "http://127.0.0.1:8000/v1",
    apiKeyEnv: "",
    needsKey: false,
    defaultModel: "Qwen3-30B-A3B",
    maxContext: 65536,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    protocol: "anthropic_messages",
    baseUrl: "https://api.anthropic.com",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    needsKey: true,
    defaultModel: "claude-sonnet-4-5",
    maxContext: 200000,
  },
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai_responses",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    needsKey: true,
    defaultModel: "gpt-4.1",
    maxContext: 128000,
  },
  {
    id: "acp",
    label: "ACP Agent",
    protocol: "acp",
    baseUrl: "",
    apiKeyEnv: "",
    needsKey: false,
    defaultModel: "default",
    maxContext: 200000,
  },
  {
    id: "custom",
    label: "Custom OpenAI-compatible",
    protocol: "openai_chat",
    baseUrl: "http://127.0.0.1:8080/v1",
    apiKeyEnv: "FENO_PROVIDER_CUSTOM_API_KEY",
    needsKey: false,
    defaultModel: "",
    maxContext: 32768,
  },
];

const FEATURED_PLUGINS = new Set([
  "github", "forgejo", "gitlab", "containers", "systemd", "slack", "discord", "matrix", "telegram",
]);

export default function SetupWizard({ daemonId, transport, admin, search }: Props) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  const doctor = useQuery({
    queryKey: [daemonId, "doctor"],
    queryFn: () => transport.request<DoctorResponse>(daemonId, "GET", "/v1/doctor"),
  });
  const config = useQuery({
    queryKey: [daemonId, "config"],
    queryFn: () => transport.request<DaemonConfigResponse>(daemonId, "GET", "/v1/config"),
  });
  const catalog = useQuery({
    queryKey: [daemonId, "plugin-catalog"],
    queryFn: () => transport.request<{ plugins: CatalogPlugin[] }>(daemonId, "GET", "/v1/plugins/catalog"),
    enabled: step === 4,
  });

  const initialPreset = PRESETS[0]!;
  // Step 2: provider + model state
  const [presetId, setPresetId] = useState<string>(initialPreset.id);
  const [providerId, setProviderId] = useState<string>(initialPreset.id);
  const [protocol, setProtocol] = useState<string>(initialPreset.protocol);
  const [baseUrl, setBaseUrl] = useState<string>(initialPreset.baseUrl);
  const [apiKeyEnv, setApiKeyEnv] = useState<string>(initialPreset.apiKeyEnv);
  const [apiKey, setApiKey] = useState<string>("");
  const [modelProfileId, setModelProfileId] = useState<string>("primary");
  const [modelId, setModelId] = useState<string>(initialPreset.defaultModel);
  const [maxContext, setMaxContext] = useState<number>(initialPreset.maxContext);
  const [acpTransport, setAcpTransport] = useState<AcpTransportKind>("stdio");
  const [acpAuthMode, setAcpAuthMode] = useState<AcpAuthMode>("croft_proxy");
  const [acpSelection, setAcpSelection] = useState<AcpSelectionKey>("");
  const [acpInstallerOpen, setAcpInstallerOpen] = useState(false);
  const [acpCommand, setAcpCommand] = useState("");
  const [acpArgs, setAcpArgs] = useState("");
  const [acpUpstreamUrl, setAcpUpstreamUrl] = useState("");
  const [acpUpstreamAuthHeader, setAcpUpstreamAuthHeader] = useState("");
  const [acpUpstreamAuthPrefix, setAcpUpstreamAuthPrefix] = useState("");
  const [acpUpstreamEnvUrlVar, setAcpUpstreamEnvUrlVar] = useState("");
  const [acpUpstreamEnvKeyVar, setAcpUpstreamEnvKeyVar] = useState("");
  const [acpConfigHostPath, setAcpConfigHostPath] = useState("");
  const [acpConfigGuestPath, setAcpConfigGuestPath] = useState("");
  const [acpNotes, setAcpNotes] = useState<string>();
  const [acpAllowCredsAck, setAcpAllowCredsAck] = useState(false);
  const [probeResult, setProbeResult] = useState<TestProviderResponse>();
  const [probeError, setProbeError] = useState<string>();
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerError, setProviderError] = useState<string>();

  // Step 3: first agent state
  const [agentId, setAgentId] = useState("workstation");
  const [croftKind, setCroftKind] = useState("native");
  const [croftTouched, setCroftTouched] = useState(false);
  const [networkMode, setNetworkMode] = useState("allowlist");
  const [allowDomains, setAllowDomains] = useState("crates.io, registry.npmjs.org, pypi.org, github.com");
  const [repoId, setRepoId] = useState("");
  const [repoRemote, setRepoRemote] = useState("");
  const [repoBranch, setRepoBranch] = useState("main");
  const [prompt, setPrompt] = useState(
    "# Workstation Agent\n\nYou are a careful background software engineering agent. Verify assumptions with read/search tools, keep changes minimal and well-tested, and respect all house-rule approval boundaries.\n",
  );
  const [agentError, setAgentError] = useState<string>();

  useEffect(() => {
    if (!croftTouched && doctor.data?.recommended_croft_kind) {
      setCroftKind(doctor.data.recommended_croft_kind);
    }
  }, [croftTouched, doctor.data?.recommended_croft_kind]);

  const applyAcpClient = useCallback((client: ResolvedAcpClientConfig) => {
    setPresetId("acp");
    setProtocol("acp");
    setAcpSelection(client.agentId);
    setProviderId(client.providerId);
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
    setModelId(client.defaultModel);
    setMaxContext(client.maxContext);
    setModelProfileId((cur) => (cur.trim() ? cur : "primary"));
    if (client.suggestedDomains.length > 0) {
      setAllowDomains((cur) => mergeAllowDomains(cur, client.suggestedDomains));
    }
    setProbeResult(undefined);
    setProbeError(undefined);
    setProviderError(undefined);
  }, []);

  function applyCustomAcp() {
    setPresetId("acp");
    setProtocol("acp");
    setAcpSelection("custom");
    setProviderId("custom_acp");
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
    setAcpNotes("Enter any ACP-compatible local command and arguments (for example: agy acp).");
    setAcpAllowCredsAck(false);
    setModelId("default");
    setMaxContext(200000);
    setProbeResult(undefined);
    setProbeError(undefined);
    setProviderError(undefined);
  }

  function applyRemoteAcp() {
    setPresetId("acp");
    setProtocol("acp");
    setAcpSelection("remote");
    setProviderId("remote_acp");
    setAcpTransport("websocket");
    setBaseUrl("wss://127.0.0.1:8787/acp");
    setAcpCommand("");
    setAcpArgs("");
    setAcpAuthMode("host");
    setApiKeyEnv("FENO_REMOTE_ACP_TOKEN");
    setAcpUpstreamUrl("");
    setAcpUpstreamAuthHeader("");
    setAcpUpstreamAuthPrefix("");
    setAcpUpstreamEnvUrlVar("");
    setAcpUpstreamEnvKeyVar("");
    setAcpConfigHostPath("");
    setAcpConfigGuestPath("");
    setAcpNotes("Connect to a remote ACP server over WebSocket (ws:// / wss://) or Streamable HTTP+SSE.");
    setAcpAllowCredsAck(false);
    setModelId("default");
    setMaxContext(200000);
    setProbeResult(undefined);
    setProbeError(undefined);
    setProviderError(undefined);
  }

  function applyPreset(preset: Preset) {
    setPresetId(preset.id);
    setProviderId(preset.id);
    setProtocol(preset.protocol);
    setBaseUrl(preset.baseUrl);
    setApiKeyEnv(preset.apiKeyEnv);
    setModelId(preset.defaultModel);
    setMaxContext(preset.maxContext);
    setAcpInstallerOpen(false);
    if (preset.protocol === "acp") {
      setAcpSelection("");
      setAcpTransport("stdio");
      setAcpCommand("");
      setAcpArgs("");
      setAcpUpstreamUrl("");
      setAcpUpstreamAuthHeader("");
      setAcpUpstreamAuthPrefix("");
      setAcpUpstreamEnvUrlVar("");
      setAcpUpstreamEnvKeyVar("");
      setAcpConfigHostPath("");
      setAcpConfigGuestPath("");
      setAcpNotes(undefined);
      setAcpAllowCredsAck(false);
      setAcpAuthMode("croft_proxy");
    }
    setProbeResult(undefined);
    setProbeError(undefined);
    setProviderError(undefined);
  }

  function buildWizardAcp(): AcpProviderDto {
    const isStdio = acpTransport === "stdio";
    const sandbox: AcpSandboxMode = isStdio && acpAuthMode !== "host" ? "croft" : "host";
    const useProxy = isStdio && acpAuthMode === "croft_proxy" && Boolean(acpUpstreamUrl.trim());
    return {
      transport: acpTransport,
      sandbox,
      command: isStdio ? acpCommand.trim() || undefined : undefined,
      args: isStdio ? acpArgs.trim().split(/\s+/).filter(Boolean) : [],
      env_passthrough:
        isStdio && sandbox === "host"
          ? ["PATH", "HOME", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]
          : [],
      env_from_host: {},
      allow_credentials_in_croft: isStdio && acpAuthMode === "croft_mount" && acpAllowCredsAck,
      config_mounts:
        isStdio && acpAuthMode === "croft_mount" && acpConfigHostPath.trim()
          ? [{ host_path: acpConfigHostPath.trim(), guest_path: acpConfigGuestPath.trim(), readonly: false }]
          : [],
      ro_mounts: [],
      upstream_url: useProxy ? acpUpstreamUrl.trim() : undefined,
      upstream_auth_header: useProxy ? acpUpstreamAuthHeader.trim() || undefined : undefined,
      upstream_auth_prefix: useProxy ? acpUpstreamAuthPrefix || undefined : undefined,
      upstream_env_url_var: useProxy ? acpUpstreamEnvUrlVar.trim() || undefined : undefined,
      upstream_env_key_var: useProxy ? acpUpstreamEnvKeyVar.trim() || undefined : undefined,
      expose_mcp_bridge: isStdio,
      config_options: {},
    };
  }

  async function testConnection() {
    setProbeError(undefined);
    setProbeResult(undefined);
    try {
      const res = await transport.request<TestProviderResponse>(
        daemonId,
        "POST",
        "/v1/config/providers/test",
        {
          protocol,
          base_url: protocol === "acp" && acpTransport === "stdio" ? "" : baseUrl.trim(),
          api_key_env: apiKeyEnv.trim() || undefined,
          api_key: apiKey.trim() || undefined,
          acp: protocol === "acp" ? buildWizardAcp() : undefined,
        },
      );
      setProbeResult(res);
      const discovered = probeToDiscoveredModels(res);
      const firstDiscovered = discovered[0];
      if (firstDiscovered && (!modelId.trim() || !discovered.some((m) => m.id === modelId))) {
        setModelId(firstDiscovered.id);
        if (firstDiscovered.context_window && firstDiscovered.context_window >= 1024) {
          setMaxContext(firstDiscovered.context_window);
        }
      }
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "Could not test endpoint.");
    }
  }

  async function saveProviderAndModel(event: FormEvent) {
    event.preventDefault();
    if (!admin || providerBusy) return;
    if (protocol === "acp" && acpTransport === "stdio" && acpAuthMode === "croft_mount" && !acpAllowCredsAck) {
      setProviderError("Please acknowledge the Zero Secrets policy bypass to mount an agent config directory in the croft.");
      return;
    }
    setProviderError(undefined);
    const trimmedKey = apiKey.trim();
    setApiKey("");
    setProviderBusy(true);
    try {
      await transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/providers/${encodeURIComponent(providerId.trim())}`,
        {
          protocol,
          base_url: protocol === "acp" && acpTransport === "stdio" ? "" : baseUrl.trim(),
          api_key_env: apiKeyEnv.trim() || undefined,
          api_key: trimmedKey || undefined,
          max_concurrency: 2,
          enable_explicit_cache_breakpoints: protocol === "anthropic_messages",
          acp: protocol === "acp" ? buildWizardAcp() : undefined,
        },
      );
      await transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/models/${encodeURIComponent(modelProfileId.trim())}`,
        {
          provider: providerId.trim(),
          model: modelId.trim(),
          max_context_tokens: maxContext,
          max_output_tokens: 4096,
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [daemonId, "config"] }),
        queryClient.invalidateQueries({ queryKey: [daemonId, "discovered-models"] }),
        queryClient.invalidateQueries({ queryKey: [daemonId, "secrets"] }),
        queryClient.invalidateQueries({ queryKey: daemonListKey }),
      ]);
      setStep(3);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : "Could not save provider and model.");
    } finally {
      setProviderBusy(false);
    }
  }

  const saveAgent = useMutation({
    mutationFn: async () => {
      const repos = repoId.trim() && repoRemote.trim()
        ? [{
          id: repoId.trim(),
          remote: repoRemote.trim(),
          watch_branches: [repoBranch.trim() || "main"],
          docs_globs: ["README.md", "docs/**/*.md"],
          scm_kind: null,
          scm_api_base_url: null,
          scm_token_env: null,
          webhook_secret_env: null,
        }]
        : [];
      const domains = allowDomains
        .split(/[,\n]/)
        .map((d) => d.trim())
        .filter(Boolean);
      const selectedModel = config.data?.models.some((m) => m.id === modelProfileId.trim())
        ? modelProfileId.trim()
        : config.data?.models[0]?.id ?? modelProfileId.trim();
      return transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/agents/${encodeURIComponent(agentId.trim())}`,
        {
          gate_model: selectedModel,
          worker_model: selectedModel,
          system_prompt: prompt,
          croft_kind: croftKind,
          network_mode: networkMode,
          allow_domains: networkMode === "allowlist" ? domains : [],
          skills: ["*"],
          autonomous_tools: [],
          require_approval_tools: [],
          deny_tools: [],
          repos,
        },
      );
    },
    onSuccess: async () => {
      setAgentError(undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [daemonId, "config"] }),
        queryClient.invalidateQueries({ queryKey: [daemonId, "agents"] }),
        queryClient.invalidateQueries({ queryKey: [daemonId, "daemon-info"] }),
        queryClient.invalidateQueries({ queryKey: [daemonId, "doctor"] }),
        queryClient.invalidateQueries({ queryKey: daemonListKey }),
      ]);
      setStep(4);
    },
    onError: (err) => {
      setAgentError(err instanceof Error ? err.message : "Could not create agent.");
    },
  });

  const enablePlugin = useMutation({
    mutationFn: (pluginId: string) =>
      transport.request(daemonId, "POST", `/v1/plugins/${encodeURIComponent(pluginId)}/enable`, {
        agent_id: agentId.trim() || config.data?.agents[0]?.id,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [daemonId, "plugins"] });
    },
  });

  const featuredPlugins = (catalog.data?.plugins ?? []).filter((p) => FEATURED_PLUGINS.has(p.id));

  return (
    <section className="panel stack" aria-labelledby="wizard-title">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Guided onboarding</p>
          <h2 id="wizard-title">Set up your daemon</h2>
        </div>
        <div className="cluster" role="tablist" aria-label="Setup steps">
          {([
            [1, "1. Environment"],
            [2, "2. Provider & model"],
            [3, "3. First agent"],
            [4, "4. Integrations"],
          ] as const).map(([num, label]) => (
            <button
              key={num}
              type="button"
              role="tab"
              aria-selected={step === num}
              data-active={step === num}
              className="button button-ghost"
              onClick={() => setStep(num)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!admin && (
        <p className="notice">Admin access is required to modify daemon configuration.</p>
      )}

      {step === 1 && (
        <div className="stack">
          <p className="muted">
            Live host readiness checks from <code>fenod</code>. We recommend{" "}
            <strong>{doctor.data?.recommended_croft_kind ?? "native"}</strong> crofts on this machine.
          </p>
          {doctor.isPending && <p role="status">Running host checks…</p>}
          {doctor.isError && <p role="alert" className="notice notice-danger">Could not run doctor checks.</p>}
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
          <div className="cluster">
            <button type="button" className="button button-primary" onClick={() => setStep(2)}>
              Continue to AI provider
            </button>
            <button type="button" className="button button-ghost" onClick={() => void doctor.refetch()}>
              Re-run checks
            </button>
          </div>
        </div>
      )}

      {step === 2 && acpInstallerOpen && (
        <AcpClientsManager
          daemonId={daemonId}
          transport={transport}
          admin={admin}
          search={search}
          onBack={() => setAcpInstallerOpen(false)}
          backLabel="Back to provider setup"
          selectLabel="Use in setup"
          onSelectClient={(client) => {
            applyAcpClient(client);
            setAcpInstallerOpen(false);
          }}
        />
      )}

      {step === 2 && !acpInstallerOpen && (
        <form className="stack" onSubmit={saveProviderAndModel}>
          <p className="muted">
            Choose a local inference server, hosted API, or ACP coding agent. API keys are saved
            write-only in <code>secrets.env</code> and never written to <code>fenod.toml</code>.
          </p>
          <div className="cluster" role="group" aria-label="Provider presets">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="button button-ghost"
                data-active={presetId === preset.id}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {protocol === "acp" && (
            <DetectedAcpClientPicker
              daemonId={daemonId}
              transport={transport}
              selectedKey={acpSelection}
              autoSelectFirst={acpSelection === ""}
              onSelectClient={applyAcpClient}
              onSelectCustom={applyCustomAcp}
              onSelectRemote={applyRemoteAcp}
              onOpenInstaller={() => setAcpInstallerOpen(true)}
              activeNotes={acpNotes}
            />
          )}

          {protocol === "acp" && acpTransport === "stdio" ? (
            <>
              <div className="settings-grid">
                <label className="field">
                  Provider ID
                  <input className="mono" required value={providerId} onChange={(e) => setProviderId(e.target.value)} />
                </label>
                <label className="field">
                  ACP command
                  <input className="mono" required value={acpCommand} onChange={(e) => setAcpCommand(e.target.value)} placeholder="e.g. agy, claude-agent-acp, opencode" />
                </label>
                <label className="field">
                  Arguments (space-separated)
                  <input className="mono" value={acpArgs} onChange={(e) => setAcpArgs(e.target.value)} placeholder="e.g. acp or --acp" />
                </label>
              </div>
              <div className="settings-grid">
                <label className="field">
                  Sandbox &amp; auth mode
                  <select value={acpAuthMode} onChange={(e) => setAcpAuthMode(e.target.value as AcpAuthMode)}>
                    <option value="croft_proxy">Croft sandbox + Host API-key proxy (Zero Secrets)</option>
                    <option value="croft_mount">Croft sandbox + Mount agent config dir (Subscription — Policy Bypass)</option>
                    <option value="host">Host process (Advisory policy)</option>
                  </select>
                </label>
                {acpAuthMode === "croft_proxy" && (
                  <>
                    <label className="field">
                      API key secret name (optional)
                      <input className="mono" value={apiKeyEnv} onChange={(e) => setApiKeyEnv(e.target.value)} placeholder="e.g. ANTHROPIC_API_KEY" />
                    </label>
                    <label className="field">
                      API key value (write-only, stored in secrets vault)
                      <input
                        type="password"
                        autoComplete="off"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder="Leave blank to use existing env var or vault entry"
                      />
                    </label>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="settings-grid">
              <label className="field">
                Provider ID
                <input className="mono" required value={providerId} onChange={(e) => setProviderId(e.target.value)} />
              </label>
              {protocol !== "acp" && (
                <label className="field">
                  Protocol
                  <select
                    value={protocol}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next === "acp") {
                        applyPreset(PRESETS.find((p) => p.id === "acp")!);
                      } else {
                        setProtocol(next);
                      }
                    }}
                  >
                    <option value="openai_chat">OpenAI Chat Completions (Ollama, vLLM, llama.cpp)</option>
                    <option value="openai_responses">OpenAI Responses API</option>
                    <option value="anthropic_messages">Anthropic Messages API</option>
                    <option value="acp">Agent Client Protocol (ACP)</option>
                  </select>
                </label>
              )}
              {protocol === "acp" && (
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
                    <option value="websocket">websocket (Remote ws:// or wss://)</option>
                    <option value="http">http (Remote Streamable HTTP+SSE)</option>
                  </select>
                </label>
              )}
              <label className="field">
                {protocol === "acp" ? "ACP endpoint URL" : "Endpoint base URL"}
                <input className="mono" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://127.0.0.1:11434/v1" />
              </label>
              <label className="field">
                API key secret name (optional for local servers)
                <input className="mono" value={apiKeyEnv} onChange={(e) => setApiKeyEnv(e.target.value)} placeholder="e.g. ANTHROPIC_API_KEY" />
              </label>
              <label className="field">
                API key value (write-only, stored in secrets vault)
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Leave blank if using a local endpoint or existing env var"
                />
              </label>
            </div>
          )}

          {protocol === "acp" && acpTransport === "stdio" && acpAuthMode === "croft_mount" && (
            <div className="stack">
              <p role="alert" className="notice notice-danger">
                <strong>Policy bypass warning:</strong> Mounting <code>{acpConfigHostPath || "~/.claude"}</code>{" "}
                into the croft exposes your subscription credentials inside the sandbox, bypassing FenoCroft&apos;s{" "}
                <em>Zero Secrets in the Croft</em> policy.
              </p>
              <div className="settings-grid">
                <label className="field">
                  Agent config host path
                  <input className="mono" required value={acpConfigHostPath} onChange={(e) => setAcpConfigHostPath(e.target.value)} />
                </label>
                <label className="field">
                  Guest mount path
                  <input className="mono" value={acpConfigGuestPath} onChange={(e) => setAcpConfigGuestPath(e.target.value)} />
                </label>
              </div>
              <label className="cluster">
                <input type="checkbox" checked={acpAllowCredsAck} onChange={(e) => setAcpAllowCredsAck(e.target.checked)} />
                I understand this mounts provider credentials/tokens into the croft sandbox, bypassing FenoCroft&apos;s Zero Secrets policy.
              </label>
            </div>
          )}

          <div className="cluster">
            <button type="button" className="button button-ghost" onClick={() => void testConnection()}>
              <TestTube2 size={15} aria-hidden="true" /> Test connection &amp; discover models
            </button>
          </div>
          {probeError && <p role="alert" className="notice notice-danger">{probeError}</p>}
          {probeResult && (
            <div role="status" className={`notice ${probeResult.reachable ? "" : "notice-danger"}`}>
              <p>{probeResult.message}</p>
              {probeToDiscoveredModels(probeResult).length > 0 && (
                <div className="model-probe-chips" aria-label="Discovered models preview">
                  {probeToDiscoveredModels(probeResult).slice(0, 12).map((m) => (
                    <span key={m.id} className="badge mono">
                      {m.id}
                      {m.context_window ? ` · ${formatTokenCount(m.context_window)}` : ""}
                      {m.is_default ? " (default)" : ""}
                    </span>
                  ))}
                  {probeToDiscoveredModels(probeResult).length > 12 && (
                    <span className="muted">+{probeToDiscoveredModels(probeResult).length - 12} more</span>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="settings-grid">
            <label className="field">
              Model profile name
              <input className="mono" required value={modelProfileId} onChange={(e) => setModelProfileId(e.target.value)} />
            </label>
            <label className="field">
              Model identifier
              <ModelCombobox
                value={modelId}
                onChange={setModelId}
                models={probeToDiscoveredModels(probeResult)}
                onSelectDiscovered={(m) => {
                  if (m.context_window && m.context_window >= 1024) {
                    setMaxContext(m.context_window);
                  }
                }}
                placeholder="e.g. qwen3:30b or claude-sonnet-4-5"
              />
            </label>
            <label className="field">
              Context window (tokens)
              <input type="number" min={1024} step={1} value={maxContext} onChange={(e) => setMaxContext(Number(e.target.value))} />
            </label>
          </div>

          {providerError && <p role="alert" className="notice notice-danger">{providerError}</p>}
          <div className="cluster">
            <button type="submit" className="button button-primary" disabled={!admin || providerBusy}>
              {providerBusy ? "Saving…" : "Save provider & continue"}
            </button>
            <button type="button" className="button button-ghost" onClick={() => setStep(1)}>Back</button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (admin && !saveAgent.isPending) saveAgent.mutate();
          }}
        >
          <p className="muted">
            Create an agent and choose its sandbox isolation and optional repository. Changes hot-reload
            immediately with no restart required.
          </p>
          <p className="muted">
            Model profile:{" "}
            <strong className="mono">{modelProfileId || config.data?.models[0]?.id || "primary"}</strong>
            {modelId ? <> (<code className="mono">{providerId}/{modelId}</code>)</> : null}
          </p>
          <div className="settings-grid">
            <label className="field">
              Agent ID
              <input className="mono" required value={agentId} onChange={(e) => setAgentId(e.target.value)} />
            </label>
            <label className="field">
              Croft sandbox backend
              <select
                value={croftKind}
                onChange={(e) => {
                  setCroftTouched(true);
                  setCroftKind(e.target.value);
                }}
              >
                <option value="native">Native OS sandbox (bubblewrap / Seatbelt — no image required)</option>
                <option value="podman">Rootless Podman container</option>
                <option value="microvm">KVM microVM (libkrun)</option>
              </select>
            </label>
            <label className="field">
              Network egress mode
              <select value={networkMode} onChange={(e) => setNetworkMode(e.target.value)}>
                <option value="allowlist">Allowlist domains</option>
                <option value="none">No network (fully offline)</option>
                <option value="public_only">Public internet only (blocks RFC1918/LAN)</option>
                <option value="unrestricted">Unrestricted</option>
              </select>
            </label>
          </div>

          {networkMode === "allowlist" && (
            <label className="field">
              Allowed egress domains (comma-separated)
              <input className="mono" value={allowDomains} onChange={(e) => setAllowDomains(e.target.value)} />
            </label>
          )}

          <div className="settings-grid">
            <label className="field">
              Repository ID (optional)
              <input className="mono" value={repoId} onChange={(e) => setRepoId(e.target.value)} placeholder="e.g. my-app" />
            </label>
            <label className="field">
              Git remote URL or local path (optional)
              <input className="mono" value={repoRemote} onChange={(e) => setRepoRemote(e.target.value)} placeholder="https://github.com/org/repo.git" />
            </label>
            <label className="field">
              Watched branch
              <input className="mono" value={repoBranch} onChange={(e) => setRepoBranch(e.target.value)} />
            </label>
          </div>

          <label className="field">
            System instructions
            <textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          </label>

          {agentError && <p role="alert" className="notice notice-danger">{agentError}</p>}
          <div className="cluster">
            <button type="submit" className="button button-primary" disabled={!admin || saveAgent.isPending}>
              {saveAgent.isPending ? "Creating agent…" : "Create agent & continue"}
            </button>
            <button type="button" className="button button-ghost" onClick={() => setStep(2)}>Back</button>
          </div>
        </form>
      )}

      {step === 4 && (
        <div className="stack">
          <div className="notice">
            <CheckCircle2 size={16} aria-hidden="true" style={{ verticalAlign: "text-bottom", marginRight: "0.4rem" }} />
            Your daemon is configured and live! Optionally attach MCP or chat plugins below, or jump
            straight into the Agent Console.
          </div>

          {featuredPlugins.length > 0 && (
            <div className="settings-card-grid">
              {featuredPlugins.map((plugin) => (
                <article key={plugin.id} className="panel stack">
                  <div className="cluster">
                    <strong>{plugin.name}</strong>
                    <span className="badge">{plugin.tier}</span>
                  </div>
                  <p className="muted">{plugin.description}</p>
                  <button
                    type="button"
                    className="button button-ghost"
                    disabled={!admin || enablePlugin.isPending}
                    onClick={() => enablePlugin.mutate(plugin.id)}
                  >
                    <Plug size={14} aria-hidden="true" /> Enable for {agentId || "agent"}
                  </button>
                </article>
              ))}
            </div>
          )}
          {enablePlugin.error && (
            <p role="alert" className="notice notice-danger">{enablePlugin.error.message}</p>
          )}
          {enablePlugin.isSuccess && (
            <p role="status" className="notice">Plugin enabled. Configure any required credentials under Settings → Secrets vault.</p>
          )}

          <div className="cluster">
            <Link className="button button-primary" to="/console" search={search}>
              <Sparkles size={15} aria-hidden="true" /> Open Agent Console
            </Link>
            <Link className="button button-ghost" to="/plugins" search={search}>
              Browse all MCP plugins
            </Link>
            <Link className="button button-ghost" to="/settings/overview" search={search}>
              Daemon overview
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
