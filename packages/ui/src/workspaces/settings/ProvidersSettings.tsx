import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, TestTube2, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import type {
  DaemonConfigResponse,
  ModelProfileDto,
  ProviderSummaryDto,
  TestProviderResponse,
} from "../../api/feno-api-types";
import { daemonListKey } from "../../api/sse-sync";
import type { DaemonTransport } from "../../api/transport";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
}

export default function ProvidersSettings({ daemonId, transport, admin }: Props) {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: [daemonId, "config"],
    queryFn: () => transport.request<DaemonConfigResponse>(daemonId, "GET", "/v1/config"),
  });

  // Provider form state
  const [provId, setProvId] = useState("");
  const [protocol, setProtocol] = useState("openai_chat");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [apiKeyEnv, setApiKeyEnv] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [cacheBreakpoints, setCacheBreakpoints] = useState(false);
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

  async function refreshConfig() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [daemonId, "config"] }),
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
    setProbe(undefined);
    setProvFeedback(undefined);
  }

  function loadModel(m: ModelProfileDto) {
    setModelProfileId(m.id);
    setModelProvider(m.provider);
    setModelName(m.model);
    setMaxContext(m.max_context_tokens);
    setMaxOutput(m.max_output_tokens);
    setModelFeedback(undefined);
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
          base_url: baseUrl.trim(),
          api_key_env: apiKeyEnv.trim() || undefined,
          api_key: apiKey.trim() || undefined,
        },
      );
      setProbe(res);
      const firstDiscovered = res.models[0];
      if (firstDiscovered && !modelName.trim()) {
        setModelName(firstDiscovered);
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
          base_url: baseUrl.trim(),
          api_key_env: apiKeyEnv.trim() || undefined,
          api_key: secretVal || undefined,
          max_concurrency: maxConcurrency,
          enable_explicit_cache_breakpoints: cacheBreakpoints,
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

  const providers = config.data?.providers ?? [];
  const models = config.data?.models ?? [];

  return (
    <div className="stack">
      {!admin && <p className="notice">Admin access is required to edit providers and models.</p>}
      {config.isPending && <p role="status">Loading configuration…</p>}
      {config.isError && <p role="alert" className="notice notice-danger">Could not load daemon configuration.</p>}

      <section className="panel stack" aria-labelledby="providers-heading">
        <h2 id="providers-heading">AI model providers</h2>
        <p className="muted">
          Configure local (Ollama, vLLM, llama.cpp) or hosted endpoints. API keys are stored write-only in{" "}
          <code>secrets.env</code> and hot-reloaded immediately.
        </p>

        {providers.length > 0 && (
          <div className="settings-list">
            {providers.map((p) => (
              <article key={p.id} className="settings-list-row">
                <div>
                  <div className="cluster">
                    <strong className="mono">{p.id}</strong>
                    <span className="badge">{p.protocol}</span>
                    {p.api_key_env && (
                      <span className={`badge ${p.api_key_configured ? "badge-ok" : "badge-warn"}`}>
                        {p.api_key_env}: {p.api_key_configured ? "set" : "missing"}
                      </span>
                    )}
                  </div>
                  <p className="muted mono">{p.base_url}</p>
                </div>
                <div className="cluster">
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
            ))}
          </div>
        )}

        {admin && (
          <form className="stack settings-subform" onSubmit={saveProvider}>
            <h3>Add or update provider</h3>
            <div className="settings-grid">
              <label className="field">
                Provider ID
                <input className="mono" required value={provId} onChange={(e) => setProvId(e.target.value)} placeholder="e.g. ollama, anthropic, openai" />
              </label>
              <label className="field">
                Protocol
                <select value={protocol} onChange={(e) => setProtocol(e.target.value)}>
                  <option value="openai_chat">openai_chat (Ollama / vLLM / llama.cpp)</option>
                  <option value="openai_responses">openai_responses (OpenAI)</option>
                  <option value="anthropic_messages">anthropic_messages (Anthropic)</option>
                </select>
              </label>
              <label className="field">
                Base URL
                <input className="mono" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
              </label>
              <label className="field">
                Max concurrency
                <input type="number" min={1} max={32} value={maxConcurrency} onChange={(e) => setMaxConcurrency(Number(e.target.value))} />
              </label>
              <label className="field">
                API key secret name (optional)
                <input className="mono" value={apiKeyEnv} onChange={(e) => setApiKeyEnv(e.target.value)} placeholder="e.g. OPENAI_API_KEY" />
              </label>
              <label className="field">
                New API key (write-only, leave blank to keep existing)
                <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
              </label>
            </div>
            <label className="cluster">
              <input type="checkbox" checked={cacheBreakpoints} onChange={(e) => setCacheBreakpoints(e.target.checked)} />
              Enable explicit prompt cache breakpoints (Anthropic)
            </label>
            <div className="cluster">
              <button type="submit" className="button button-primary" disabled={provBusy}>
                <Plus size={15} aria-hidden="true" /> {provBusy ? "Saving…" : "Save provider"}
              </button>
              <button type="button" className="button button-ghost" onClick={() => void testProvider()}>
                <TestTube2 size={15} aria-hidden="true" /> Test connection
              </button>
            </div>
            {probe && (
              <p role="status" className={`notice ${probe.reachable ? "" : "notice-danger"}`}>
                {probe.message}
              </p>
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
            {models.map((m) => (
              <article key={m.id} className="settings-list-row">
                <div>
                  <div className="cluster">
                    <strong className="mono">{m.id}</strong>
                    <span className="badge">{m.provider}</span>
                    <span className="muted mono">{m.model}</span>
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
            ))}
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
                {probe && probe.models.length > 0 ? (
                  <select className="mono" value={modelName} onChange={(e) => setModelName(e.target.value)}>
                    <option value={modelName}>{modelName || "Select discovered model"}</option>
                    {probe.models.filter((m) => m !== modelName).map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                ) : (
                  <input className="mono" required value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder="e.g. qwen3:30b" />
                )}
              </label>
              <label className="field">
                Context window (tokens)
                <input type="number" min={1024} step={1024} value={maxContext} onChange={(e) => setMaxContext(Number(e.target.value))} />
              </label>
              <label className="field">
                Max output tokens
                <input type="number" min={256} step={256} value={maxOutput} onChange={(e) => setMaxOutput(Number(e.target.value))} />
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
