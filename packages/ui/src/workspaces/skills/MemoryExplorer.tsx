import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AgentSummary, MemoryEntry, MemoryScope } from "../../api/feno-api-types";
import { studioQuery, type StudioConnection } from "./studioApi";

type MemoryView = "pinned" | "archival" | "quarantined";
type Action = "pin" | "unpin" | "approve" | "reject";

const views: Record<MemoryView, string> = {
  pinned: "Tier 1 · Pinned core",
  archival: "Tier 2 · Archival facts",
  quarantined: "Quarantined",
};

function scopeKey(scope: MemoryScope) {
  return scope.kind === "global" ? "global" : `${scope.kind}:${scope.id}`;
}

function coreBytes(entries: MemoryEntry[]) {
  const encoder = new TextEncoder();
  return entries.reduce((bytes, entry) => {
    const scope = entry.scope.kind === "global" ? "global:*" : scopeKey(entry.scope);
    return bytes + encoder.encode(`### [${scope}] ${entry.topic}\n${entry.body.trim()}\n\n`).byteLength;
  }, 0);
}

function MemoryHistory({ entry, onClose, ...connection }: StudioConnection & {
  entry: MemoryEntry;
  onClose: () => void;
}) {
  const [versionId, setVersionId] = useState(entry.id);
  const scope = scopeKey(entry.scope);
  const params = new URLSearchParams({ scope, topic: entry.topic });
  const history = useQuery(studioQuery<MemoryEntry[]>(
    connection, `/v1/memory/history?${params}`, "memory", "history", scope, entry.topic,
  ));
  const versions = history.data ?? [];
  const current = versions.find((version) => version.id === versionId) ?? entry;
  const previousId = current.supersedes_id;
  const nextId = current.superseded_by_id;
  return (
    <section className="panel stack" aria-label="Memory history">
      <div className="cluster">
        <h3>History · {entry.topic}</h3>
        <button className="button button-ghost" onClick={onClose}>Close history</button>
      </div>
      {history.isPending && <p role="status">Loading history…</p>}
      {history.error && <p role="alert">{history.error.message}</p>}
      {history.isSuccess && <>
        <label className="field">
          Version
          <select value={current.id} onChange={(event) => setVersionId(event.target.value)}>
            {!versions.some((version) => version.id === entry.id) && (
              <option value={entry.id}>{entry.id} · {entry.trust_level}</option>
            )}
            {versions.map((version) => (
              <option key={version.id} value={version.id}>
                {new Date(version.created_at).toLocaleString()} · {version.trust_level} · {version.id}
              </option>
            ))}
          </select>
        </label>
        <div className="cluster">
          <button className="button" disabled={!previousId || !versions.some((version) => version.id === previousId)}
            onClick={() => previousId && setVersionId(previousId)}>Previous version</button>
          <button className="button" disabled={!nextId || !versions.some((version) => version.id === nextId)}
            onClick={() => nextId && setVersionId(nextId)}>Next version</button>
          {current.archived && <span className="badge">Archived</span>}
        </div>
        <pre className="studio-output">{current.body}</pre>
      </>}
    </section>
  );
}

export default function MemoryExplorer({ agents, ...connection }: StudioConnection & { agents: AgentSummary[] }) {
  const { daemonId, transport } = connection;
  const client = useQueryClient();
  const [view, setView] = useState<MemoryView>("pinned");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [historyEntry, setHistoryEntry] = useState<MemoryEntry>();
  const [agentId, setAgentId] = useState<string>();
  const params = new URLSearchParams({
    pinned: String(view === "pinned"),
    quarantined: String(view === "quarantined"),
  });
  const isSearch = view === "archival" && search !== "";
  const path = isSearch ? `/v1/memory/search?${new URLSearchParams({ query: search })}` : `/v1/memory?${params}`;
  const query = useQuery(studioQuery<MemoryEntry[]>(connection, path, "memory", view, isSearch ? search : ""));
  const review = useMutation({
    mutationFn: ({ id, action }: { id: string; action: Action }) =>
      transport.request<MemoryEntry>(daemonId, "POST", `/v1/memory/${encodeURIComponent(id)}/${action}`),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: [daemonId, "memory"] });
    },
  });
  const agent = agents.find((item) => item.id === agentId) ?? (agentId === "" ? undefined : agents[0]);
  const entries = (query.data ?? []).filter((entry) => {
    if (view === "archival") return !entry.pinned;
    if (!agent || view !== "pinned" || entry.scope.kind === "global") return true;
    const scope = entry.scope;
    return scope.kind === "agent" ? scope.id === agent.id : agent.repos.some((repo) => repo.id === scope.id);
  });
  const bytes = coreBytes(view === "pinned" ? entries : []);
  const budget = 8192;
  return (
    <section className="stack" aria-label="Memory Explorer">
      <div className="tabs studio-tabs" aria-label="Memory tiers">
        {Object.entries(views).map(([key, label]) => (
          <button key={key} className="button button-ghost" aria-pressed={view === key} data-active={view === key}
            onClick={() => {
              setView(key as MemoryView);
              setHistoryEntry(undefined);
              review.reset();
            }}>{label}</button>
        ))}
      </div>
      {view === "pinned" && (
        <section className="panel stack">
          <h3>Block B byte budget</h3>
          {!!agents.length && <label className="field">Pinned memory for
            <select value={agent?.id ?? ""} onChange={(event) => {
              setAgentId(event.target.value);
              setHistoryEntry(undefined);
            }}>
              <option value="">All scopes</option>
              {agents.map((item) => <option key={item.id}>{item.id}</option>)}
            </select>
          </label>}
          <span className="mono">{query.isSuccess ? `${bytes.toLocaleString()} / 8192 bytes` : "— / 8192 bytes"}</span>
          <meter className="studio-meter" aria-label="Block B byte budget" max={budget} value={bytes}
            data-tone={bytes > budget ? "danger" : bytes >= budget * 0.875 ? "warn" : undefined} />
          <p className="muted">{agent ? "Counts the global, agent, and repository facts in this agent’s core memory."
            : "Total across listed scopes. Each agent includes only its applicable scopes."}</p>
        </section>
      )}
      {view === "archival" && (
        <form className="panel cluster" onSubmit={(event) => {
          event.preventDefault();
          setHistoryEntry(undefined);
          setSearch(searchInput.trim());
        }}>
          <label className="field">Search archival facts
            <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
          </label>
          <button className="button" type="submit">Search</button>
          {search && <button className="button button-ghost" type="button" onClick={() => {
            setSearchInput("");
            setSearch("");
            setHistoryEntry(undefined);
          }}>Clear search</button>}
        </form>
      )}
      {query.isPending && <p role="status">Loading memory…</p>}
      {query.error && <p className="notice" role="alert">{query.error.message}</p>}
      {review.error && <p className="notice" role="alert">{review.error.message}</p>}
      {query.isSuccess && entries.length === 0 && <p className="empty-state">No {view === "pinned" ? "pinned facts" : view === "quarantined" ? "quarantined items" : "matching archival facts"}.</p>}
      {historyEntry && <MemoryHistory {...connection} key={historyEntry.id} entry={historyEntry}
        onClose={() => setHistoryEntry(undefined)} />}
      <div className="studio-cards">
        {entries.map((entry) => (
          <article key={entry.id} className="panel stack">
            <div className="cluster">
              <span className="badge">{scopeKey(entry.scope)}</span>
              <span className="badge">{entry.category}</span>
            </div>
            <h3>{entry.topic}</h3>
            {entry.trust_level === "quarantined" && (
              <p className="notice">
                Quarantined · {entry.source_run_id ? `Originated from untrusted run ${entry.source_run_id}` : "Untrusted origin"}
              </p>
            )}
            <pre className="studio-output">{entry.body}</pre>
            <div className="cluster">
              <button className="button button-ghost" onClick={() => setHistoryEntry(entry)}>History</button>
              {entry.trust_level === "quarantined" ? <>
                <button className="button" disabled={review.isPending}
                  onClick={() => review.mutate({ id: entry.id, action: "approve" })}>Approve</button>
                <button className="button button-danger" disabled={review.isPending}
                  onClick={() => review.mutate({ id: entry.id, action: "reject" })}>Reject</button>
              </> : (
                <button className="button" disabled={review.isPending}
                  onClick={() => review.mutate({ id: entry.id, action: entry.pinned ? "unpin" : "pin" })}>
                  {entry.pinned ? "Unpin" : "Pin"}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
