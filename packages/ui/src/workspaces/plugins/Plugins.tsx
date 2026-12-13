import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CatalogRole, CatalogTier, DaemonInfo, EnablePluginRequest, InstallPluginRequest, ListAgentsResponse, ListPluginsResponse, PluginRow } from "../../api/feno-api-types";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";
import ContextBudgets from "./ContextBudgets";
import PluginConnectionDetails from "./PluginConnectionDetails";
import "./plugins.css";

const roles: Record<CatalogRole, string> = { feno_chat: "ChatOps", mcp_events: "Events", tools: "Tools" };
const tiers: Record<CatalogTier, string> = { official: "Official", verified: "Verified", community: "Community" };

function schemaEstimate(plugin: PluginRow) {
  if (plugin.connected) return plugin.schema_tokens;
  return plugin.catalog?.capabilities.estimated_schema_tokens ?? (plugin.enabled ? plugin.schema_tokens : null);
}

function needsInstall(plugin: PluginRow) {
  return !plugin.installed && !plugin.enabled && plugin.catalog?.distribution.kind !== "remote_http";
}

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  daemons: DaemonConnectionSummary[];
  runId?: string;
}

export default function Plugins(props: Props) {
  return <PluginWorkspace key={props.daemonId} {...props} />;
}

function PluginWorkspace({ daemonId, transport, daemons }: Props) {
  const queryClient = useQueryClient();
  const [role, setRole] = useState<CatalogRole | "">("");
  const [tier, setTier] = useState<CatalogTier | "">("");
  const [search, setSearch] = useState("");
  const [agentId, setAgentId] = useState("");
  const [action, setAction] = useState<{ pluginId: string; message: string; failed: boolean }>();

  const daemon = daemons.find(({ id }) => id === daemonId);
  const info = useQuery({
    queryKey: [daemonId, "daemon-info"],
    queryFn: () => transport.request<DaemonInfo>(daemonId, "GET", "/v1/daemon/info"),
  });
  const catalog = useQuery({
    queryKey: [daemonId, "plugins", "catalog"],
    queryFn: () => transport.request<ListPluginsResponse>(daemonId, "GET", "/v1/plugins/catalog"),
  });
  const canEdit = (daemon?.info?.caller_role ?? info.data?.caller_role) === "admin";
  const agents = useQuery({
    queryKey: [daemonId, "agents"],
    queryFn: () => transport.request<ListAgentsResponse>(daemonId, "GET", "/v1/agents"),
    enabled: canEdit,
  });
  const agentChoices = agents.data?.agents ?? [];
  const selectedAgent = agentChoices.find(({ id }) => id === agentId)?.id ?? agentChoices[0]?.id ?? "";

  const enable = useMutation({
    mutationFn: async ({ plugin, target }: { plugin: PluginRow; target: string }) => {
      const path = `/v1/plugins/${encodeURIComponent(plugin.id)}`;
      if (needsInstall(plugin)) {
        const body: InstallPluginRequest = { method: "auto" };
        await transport.request(daemonId, "POST", `${path}/install`, body);
      }
      const body: EnablePluginRequest = { agent_id: target };
      return transport.request<PluginRow>(daemonId, "POST", `${path}/enable`, body);
    },
    onMutate: () => setAction(undefined),
    onSuccess: (updated, { target }) => setAction({
      pluginId: updated.id,
      message: `Enabled for ${target}${updated.connected ? "." : " · Plugin is not connected."}`,
      failed: false,
    }),
    onError: (error, { plugin }) => setAction({
      pluginId: plugin.id,
      message: error.message || "Could not install and enable this plugin.",
      failed: true,
    }),
    onSettled: async () => {
      await Promise.all(["plugins", "secrets", "daemon-info"].map((resource) =>
        queryClient.invalidateQueries({ queryKey: [daemonId, resource] }),
      ));
    },
  });

  const filter = search.trim().toLowerCase();
  const pluginTokens = catalog.data ? new Map<string, number>() : undefined;
  if (pluginTokens) {
    for (const plugin of catalog.data?.plugins ?? []) {
      const tokens = schemaEstimate(plugin) ?? 0;
      for (const agent of plugin.enabled_agents) {
        pluginTokens.set(agent, (pluginTokens.get(agent) ?? 0) + tokens);
      }
    }
  }
  const plugins = (catalog.data?.plugins ?? []).filter((plugin) => (
    (!role || (plugin.catalog?.capabilities.roles.includes(role) ??
      (role === "tools" && plugin.tools_count > 0 || role === "mcp_events" && plugin.events_supported))) &&
    (!tier || plugin.catalog?.tier === tier) &&
    (!filter || `${plugin.id} ${plugin.name} ${plugin.description}`.toLowerCase().includes(filter))
  ));

  return (
    <div className="workspace">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">Integrations</p>
          <h1>Plugins</h1>
          <p className="muted">Browse the curated MCP catalog, inspect plugin health, and see the context cost of agent integrations.</p>
        </div>
      </header>

      {info.isPending ? <p role="status">Loading agent budgets…</p> : info.isError && !info.data ?
        <p role="alert">Could not load agent context budgets.</p> :
        <ContextBudgets budgets={info.data?.token_budgets_per_agent ?? {}} pluginTokens={pluginTokens} />}

      <section className="panel stack" aria-labelledby="catalog-title">
        <h2 id="catalog-title">Plugin catalog</h2>
        <div className="cluster">
          <label className="field">
            Search plugins
            <input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
          </label>
          <label className="field">
            Role
            <select value={role} onChange={(event) => setRole(event.currentTarget.value as CatalogRole | "")}>
              <option value="">All roles</option>
              {Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="field">
            Tier
            <select value={tier} onChange={(event) => setTier(event.currentTarget.value as CatalogTier | "")}>
              <option value="">All tiers</option>
              {Object.entries(tiers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {canEdit &&
            <label className="field">
              Enable for agent
              <select value={selectedAgent} onChange={(event) => setAgentId(event.currentTarget.value)} disabled={!agentChoices.length || enable.isPending}>
                {!agentChoices.length && <option value="">{agents.isPending ? "Loading agents…" : "No agents available"}</option>}
                {agentChoices.map(({ id }) => <option key={id}>{id}</option>)}
              </select>
            </label>}
        </div>
        {agents.isError && canEdit && !agents.data && <p role="alert">Could not load agents.</p>}
        {catalog.isPending && <p role="status">Loading plugin catalog…</p>}
        {catalog.isError && <p role="alert">{catalog.error.message || "Could not load the plugin catalog."}</p>}
        {catalog.data && plugins.length === 0 && <p className="empty-state">No plugins match these filters.</p>}

        <div className="plugin-grid">
          {plugins.map((plugin) => {
            const catalogSchemaTokens = plugin.catalog?.capabilities.estimated_schema_tokens ?? null;
            const attached = plugin.enabled_agents.includes(selectedAgent);
            const working = enable.isPending && enable.variables.plugin.id === plugin.id;
            const health = plugin.connected ? "Connected" : plugin.enabled ? "Disconnected" : plugin.installed ? "Installed" : "Available";
            return (
              <article key={plugin.id} className="panel stack plugin-card">
                <div className="panel-header cluster">
                  <h3>{plugin.name}</h3>
                  <span className={`badge${plugin.connected ? " badge-ok" : plugin.enabled ? " badge-warn" : ""}`}>
                    {health}
                  </span>
                </div>
                <p>{plugin.description}</p>
                <div className="cluster">
                  <span className="badge">{plugin.catalog ? tiers[plugin.catalog.tier] : "Local"}</span>
                  {plugin.catalog?.capabilities.roles.map((item) => <span className="badge" key={item}>{roles[item]}</span>)}
                  {catalogSchemaTokens !== null && <span className="badge">~{catalogSchemaTokens.toLocaleString()} schema tokens</span>}
                </div>
                {plugin.enabled_agents.length > 0 && <p className="muted">Enabled for {plugin.enabled_agents.join(", ")}</p>}
                <PluginConnectionDetails daemonId={daemonId} transport={transport} plugin={plugin} />
                {canEdit && plugin.catalog && <div className="cluster">
                  <button type="button" className="button button-primary" disabled={!selectedAgent || attached || enable.isPending} onClick={() => enable.mutate({ plugin, target: selectedAgent })}>
                    {working ? "Enabling…" : attached ? "Enabled for agent" : needsInstall(plugin) ? "Install & enable for agent" : "Enable for agent"}
                  </button>
                </div>}
                {action?.pluginId === plugin.id && <p role={action.failed ? "alert" : "status"}>{action.message}</p>}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
