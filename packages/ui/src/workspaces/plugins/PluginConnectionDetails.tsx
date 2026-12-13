import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { PluginDiscoveryItem, PluginDiscoveryResponse, PluginRow } from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  plugin: PluginRow;
}

export default function PluginConnectionDetails({ daemonId, transport, plugin }: Props) {
  const [open, setOpen] = useState(false);
  const discovery = useQuery({
    queryKey: [daemonId, "plugins", "discovery", plugin.id],
    queryFn: () => transport.request<PluginDiscoveryResponse>(
      daemonId, "GET", `/v1/plugins/${encodeURIComponent(plugin.id)}/discovery`,
    ),
    enabled: open && plugin.enabled,
    retry: false,
  });

  return (
    <details className="plugin-details" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary aria-label={`Connection details for ${plugin.name}`}>Connection details</summary>
      <div className="stack plugin-connection-details">
        <ul>
          <li>{plugin.tools_count} tools reported by the daemon</li>
          {plugin.connected && <li>Live schema estimate: {plugin.schema_tokens.toLocaleString()} tokens</li>}
          <li>MCP events: {plugin.events_supported ? "supported" : "not reported"}</li>
          {Boolean(plugin.catalog?.capabilities.events.length) &&
            <li>Catalog events: {plugin.catalog?.capabilities.events.join(", ")}</li>}
          {plugin.required_host_env.length > 0 &&
            <li>Required secrets: {plugin.required_host_env.join(", ")}</li>}
          {plugin.last_error && <li>Last connection error: {plugin.last_error}</li>}
        </ul>
        {open && (!plugin.enabled ?
          <p className="muted">Enable this plugin to inspect its live tools and events.</p> :
          <>
            {discovery.isFetching &&
              <p role="status">{discovery.data ? "Refreshing live tools and events…" : "Loading live tools and events…"}</p>}
            {discovery.isError && <p role="alert">
              {discovery.data ? "Could not refresh discovery. Showing the last successful result." : "Could not load live tools and events."}
            </p>}
            {discovery.data && <>
              <DescriptorList label="Live tools" entries={discovery.data.tools} empty="No tools advertised." />
              <DescriptorList label="Live events" entries={discovery.data.events} empty="No events advertised." />
            </>}
            {(discovery.isError || discovery.data) && <div className="cluster">
              <button className="button button-ghost" type="button" disabled={discovery.isFetching} onClick={() => { void discovery.refetch(); }}>
                {discovery.isError ? "Retry discovery" : "Refresh discovery"}
              </button>
            </div>}
          </>)}
      </div>
    </details>
  );
}

function DescriptorList({ label, entries, empty }: { label: string; entries: PluginDiscoveryItem[]; empty: string }) {
  return (
    <div className="stack">
      <h4>{label} ({entries.length})</h4>
      {entries.length === 0 ? <p className="muted">{empty}</p> :
        <ul className="plugin-discovery-list">
          {entries.map(({ name, description }) => (
            <li key={name}>
              <span className="mono">{name}</span>
              {description && <p className="muted">{description}</p>}
            </li>
          ))}
        </ul>}
    </div>
  );
}
