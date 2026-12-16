import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Search } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import type {
  DiscoveredModelDto,
  ListDiscoveredModelsResponse,
  ModelProfileDto,
  ProviderModelsDiscoveryDto,
  TestProviderResponse,
} from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`;
  }
  return String(tokens);
}

export function probeToDiscoveredModels(probe?: TestProviderResponse): DiscoveredModelDto[] {
  if (!probe) return [];
  if (probe.discovered_models && probe.discovered_models.length > 0) {
    return probe.discovered_models;
  }
  return probe.models.map((id) => ({ id, is_default: false }));
}

export function suggestProfileId(
  providerId: string,
  modelId: string,
  existingIds: Iterable<string>,
): string {
  const existing = new Set(existingIds);
  const sanitize = (raw: string) =>
    raw
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/\.{2,}/g, ".")
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  const prov = sanitize(providerId);
  const tail = sanitize(modelId.split("/").pop() ?? modelId);
  const base = [prov, tail].filter(Boolean).join("-").slice(0, 56) || "model";
  if (!existing.has(base)) return base;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base.slice(0, 58)}-${i}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${base.slice(0, 54)}-${Date.now() % 10000}`;
}

export function useDiscoveredModels(
  daemonId: string,
  transport: DaemonTransport,
  enabled: boolean,
) {
  const queryClient = useQueryClient();
  const queryKey = [daemonId, "discovered-models"] as const;

  const query = useQuery({
    queryKey,
    queryFn: () =>
      transport.request<ListDiscoveredModelsResponse>(daemonId, "GET", "/v1/models/discover"),
    enabled,
    staleTime: 60_000,
  });

  const refresh = useMutation({
    mutationFn: () =>
      transport.request<ListDiscoveredModelsResponse>(
        daemonId,
        "GET",
        "/v1/models/discover?refresh=true",
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
    },
  });

  const refreshProvider = useMutation({
    mutationFn: (providerId: string) =>
      transport.request<ProviderModelsDiscoveryDto>(
        daemonId,
        "GET",
        `/v1/config/providers/${encodeURIComponent(providerId)}/models?refresh=true`,
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<ListDiscoveredModelsResponse>(queryKey, (cur) => {
        if (!cur) return cur;
        const exists = cur.providers.some((p) => p.provider_id === updated.provider_id);
        return {
          ...cur,
          providers: exists
            ? cur.providers.map((p) => (p.provider_id === updated.provider_id ? updated : p))
            : [...cur.providers, updated],
        };
      });
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  return { query, refresh, refreshProvider };
}

interface ModelComboboxProps {
  value: string;
  onChange: (value: string) => void;
  onSelectDiscovered?: (model: DiscoveredModelDto) => void;
  models: DiscoveredModelDto[];
  placeholder?: string;
  required?: boolean;
  loading?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  emptyHint?: string;
}

export function ModelCombobox({
  value,
  onChange,
  onSelectDiscovered,
  models,
  placeholder = "e.g. qwen3:30b or claude-sonnet-4-5",
  required = true,
  loading = false,
  onRefresh,
  refreshing = false,
  emptyHint,
}: ModelComboboxProps) {
  const [open, setOpen] = useState(false);

  const filtered = useMemo(() => {
    const needle = value.trim().toLowerCase();
    if (!needle) return models.slice(0, 50);
    // If the exact value matches one option, still show all options when user clicks open so they can switch.
    const exactMatch = models.some((m) => m.id.toLowerCase() === needle);
    if (exactMatch) return models.slice(0, 50);
    return models
      .filter(
        (m) =>
          m.id.toLowerCase().includes(needle) ||
          m.display_name?.toLowerCase().includes(needle) ||
          m.owned_by?.toLowerCase().includes(needle),
      )
      .slice(0, 50);
  }, [models, value]);

  return (
    <div className="model-combobox">
      <div className="model-combobox-row">
        <input
          className="mono"
          required={required}
          value={value}
          onFocus={() => {
            if (models.length > 0) setOpen(true);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            if (models.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
        />
        {models.length > 0 && (
          <button
            type="button"
            className="button button-ghost"
            aria-expanded={open}
            onClick={() => setOpen((cur) => !cur)}
          >
            {open ? "Hide" : `${models.length} discovered`}
          </button>
        )}
        {onRefresh && (
          <button
            type="button"
            className="button button-ghost"
            aria-label="Refresh discovered models"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {loading && models.length === 0 && (
        <span className="muted model-combobox-hint">Discovering available models…</span>
      )}
      {!loading && models.length === 0 && emptyHint && (
        <span className="muted model-combobox-hint">{emptyHint}</span>
      )}

      {open && models.length > 0 && (
        <div className="model-picker-list" role="listbox" aria-label="Discovered models">
          {filtered.length === 0 ? (
            <p className="muted model-picker-empty">
              No discovered model matches &ldquo;{value}&rdquo; — you can still save it as a custom model ID.
            </p>
          ) : (
            filtered.map((m) => {
              const selected = m.id === value;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`model-picker-option ${selected ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange(m.id);
                    onSelectDiscovered?.(m);
                    setOpen(false);
                  }}
                >
                  <span className="cluster">
                    <code className="mono">{m.id}</code>
                    {m.display_name && <span className="muted">{m.display_name}</span>}
                    {m.is_default && <span className="badge badge-ok">default</span>}
                    {m.context_window && (
                      <span className="badge">{formatTokenCount(m.context_window)} ctx</span>
                    )}
                    {m.owned_by && <span className="badge">{m.owned_by}</span>}
                  </span>
                  {m.description && <span className="muted model-picker-desc">{m.description}</span>}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

interface DiscoveredModelsCatalogProps {
  providers: ProviderModelsDiscoveryDto[];
  configuredProfiles: ModelProfileDto[];
  loading?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  renderActions?: (provider: ProviderModelsDiscoveryDto, model: DiscoveredModelDto, matchingProfiles: ModelProfileDto[]) => ReactNode;
  emptyMessage?: string;
}

export function DiscoveredModelsCatalog({
  providers,
  configuredProfiles,
  loading = false,
  refreshing = false,
  onRefresh,
  renderActions,
  emptyMessage = "No providers configured yet.",
}: DiscoveredModelsCatalogProps) {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();

  const totalModels = useMemo(
    () => providers.reduce((acc, p) => acc + p.models.length, 0),
    [providers],
  );

  return (
    <div className="model-discovery-panel stack">
      <div className="panel-header">
        <div className="cluster">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label="Filter available models"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Filter ${totalModels} discovered model(s) by ID, name, or provider…`}
          />
        </div>
        {onRefresh && (
          <button
            type="button"
            className="button button-ghost"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={14} aria-hidden="true" /> {refreshing ? "Refreshing…" : "Refresh models"}
          </button>
        )}
      </div>

      {loading && providers.length === 0 && <p role="status">Discovering available models from providers…</p>}
      {!loading && providers.length === 0 && <p className="muted">{emptyMessage}</p>}

      {providers.map((prov) => {
        const providerMatches = !needle || prov.provider_id.toLowerCase().includes(needle);
        const visibleModels = needle && !providerMatches
          ? prov.models.filter(
              (m) =>
                m.id.toLowerCase().includes(needle) ||
                m.display_name?.toLowerCase().includes(needle) ||
                m.owned_by?.toLowerCase().includes(needle) ||
                m.description?.toLowerCase().includes(needle),
            )
          : prov.models;

        if (needle && !providerMatches && visibleModels.length === 0) {
          return null;
        }

        return (
          <div key={prov.provider_id} className="stack model-discovery-group">
            <div className="cluster">
              <strong className="mono">{prov.provider_id}</strong>
              <span className="badge">{prov.protocol}</span>
              {prov.reachable ? (
                <span className="badge badge-ok">{prov.models.length} model(s)</span>
              ) : (
                <span className="badge badge-warn">unreachable</span>
              )}
              {prov.cached && <span className="muted">cached</span>}
            </div>
            {!prov.reachable && prov.error && (
              <p className="muted">{prov.error}</p>
            )}
            {prov.reachable && visibleModels.length === 0 && (
              <p className="muted">
                {prov.models.length === 0
                  ? "Connected, but this provider did not advertise a model list."
                  : `No models match "${search}".`}
              </p>
            )}
            {visibleModels.length > 0 && (
              <div className="model-discovery-list" role="list" aria-label={`Available models for ${prov.provider_id}`}>
                {visibleModels.map((m) => {
                  const matchingProfiles = configuredProfiles.filter(
                    (p) => p.provider === prov.provider_id && p.model === m.id,
                  );
                  return (
                    <div key={`${prov.provider_id}:${m.id}`} className="model-discovery-row" role="listitem">
                      <div className="stack model-discovery-meta">
                        <div className="cluster">
                          <code className="mono">{m.id}</code>
                          {m.display_name && <span>{m.display_name}</span>}
                          {m.is_default && <span className="badge badge-ok">default</span>}
                          {m.context_window && (
                            <span className="badge">{formatTokenCount(m.context_window)} ctx</span>
                          )}
                          {m.max_output_tokens && (
                            <span className="badge">{formatTokenCount(m.max_output_tokens)} out</span>
                          )}
                          {m.owned_by && <span className="badge">{m.owned_by}</span>}
                          {matchingProfiles.map((mp) => (
                            <span key={mp.id} className="badge badge-ok">
                              profile: {mp.id}
                            </span>
                          ))}
                        </div>
                        {m.description && <span className="muted">{m.description}</span>}
                      </div>
                      {renderActions && (
                        <div className="cluster">
                          {renderActions(prov, m, matchingProfiles)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
