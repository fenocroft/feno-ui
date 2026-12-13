import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DiffPanel, QueryFailure, RunControls, StateBadge, Telemetry, Timeline } from "./RunPanels";
import {
  daemonSearch, isActive, latestToolRevision, useAgents, useRun, useRunDiff, useRunSteps,
  type RunList, type WorkspaceProps,
} from "./runData";

const origins = ["Manual", "ChatOps", "Routine Cron", "MCP Event", "Webhook"];
const states = ["QUEUED", "RUNNING", "WAITING_APPROVAL", "SLEEPING", "COMPLETED", "FAILED", "CANCELLED"];

function originLabel(source?: string) {
  if (source?.startsWith("chat:")) return "ChatOps";
  if (source?.startsWith("routine:")) return "Routine Cron";
  switch (source?.toLowerCase()) {
    case "manual": case "cli": case "ui": case "console": return "Manual";
    case "chat": case "chatops": case "chat_ops": return "ChatOps";
    case "routine": case "routine_cron": case "cron": return "Routine Cron";
    case "mcp_event": return "MCP Event";
    case "webhook": return "Webhook";
    default: return source ?? "—";
  }
}

function Ledger({ daemonId, transport }: WorkspaceProps) {
  const [agent, setAgent] = useState("");
  const [origin, setOrigin] = useState("");
  const [state, setState] = useState("");
  const [mode, setMode] = useState("");
  const agents = useAgents(transport, daemonId);
  const ledger = useInfiniteQuery({
    queryKey: [daemonId, "runs", { agent, origin, state, mode }],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (agent) params.set("agent_id", agent);
      if (state) params.set("state", state);
      if (mode) params.set("mode", mode);
      if (pageParam) params.set("cursor", pageParam);
      const query = params.toString();
      return transport.request<RunList>(daemonId, "GET", query ? `/v1/runs?${query}` : "/v1/runs");
    },
    getNextPageParam: (page) => page.next_cursor,
  });
  const runs = Array.from(new Map(ledger.data?.pages.flatMap(({ runs }) =>
    runs.map((run) => [run.id, run] as const))).values());
  const filtered = runs.filter((run) => !origin || originLabel(run.trigger_source ?? run.trigger_origin) === origin);
  const agentIds = [...new Set([...(agents.data?.agents.map(({ id }) => id) ?? []), ...runs.map((run) => run.agent_id), ...(agent ? [agent] : [])])];
  return (
    <section className="workspace">
      <header className="workspace-header"><div><p className="eyebrow">Activity</p><h1>Run ledger</h1></div></header>
      <div className="panel run-filters">
        <label className="field">Agent<select value={agent} onChange={(event) => setAgent(event.target.value)}>
          <option value="">All agents</option>{agentIds.map((id) => <option key={id}>{id}</option>)}
        </select></label>
        <label className="field">Trigger origin<select value={origin} onChange={(event) => setOrigin(event.target.value)}>
          <option value="">All origins</option>{origins.map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <label className="field">State<select value={state} onChange={(event) => setState(event.target.value)}>
          <option value="">All states</option>{states.map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
        </select></label>
        <label className="field">Mode<select value={mode} onChange={(event) => setMode(event.target.value)}>
          <option value="">All modes</option><option value="readonly">readonly</option><option value="mutating">mutating</option>
        </select></label>
      </div>
      {ledger.isPending && <p role="status">Loading runs…</p>}
      {ledger.isError && <QueryFailure error={ledger.error} retry={ledger.refetch} />}
      {filtered.length > 0 && <div className="panel ledger-table">
        <table className="data-table">
          <thead><tr><th scope="col">Run</th><th scope="col">Agent</th><th scope="col">Trigger</th>
            <th scope="col">State</th><th scope="col">Mode</th><th scope="col">Last updated</th></tr></thead>
          <tbody>{filtered.map((run) => (
            <tr key={run.id}>
              <td><Link to="/runs/$runId" params={{ runId: run.id }} search={daemonSearch(daemonId)}>
                {run.goal_summary || run.id}</Link></td>
              <td className="mono">{run.agent_id}</td><td>{originLabel(run.trigger_source ?? run.trigger_origin)}</td>
              <td><StateBadge state={run.state} /></td><td>{run.mode}</td>
              <td>{new Date(run.updated_at).toLocaleString()}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
      {!filtered.length && ledger.isSuccess && <p className="empty-state">
        {ledger.hasNextPage ? "No matching runs in the loaded pages." : "No runs match these filters."}
      </p>}
      {ledger.hasNextPage && <button className="button" disabled={ledger.isFetching} onClick={() => void ledger.fetchNextPage()}>
        {ledger.isFetchingNextPage ? "Loading…" : "Load more runs"}
      </button>}
    </section>
  );
}

function Inspector({ daemonId, daemons, transport, runId }: WorkspaceProps & { runId: string }) {
  const [tab, setTab] = useState<"timeline" | "diff">("timeline");
  const detail = useRun(transport, daemonId, runId);
  const steps = useRunSteps(transport, daemonId, runId);
  const diff = useRunDiff(transport, daemonId, runId, tab === "diff", latestToolRevision(steps.data?.steps));
  const run = detail.data?.run;
  const role = daemons.find(({ id }) => id === daemonId)?.info?.caller_role;
  return (
    <section className="workspace">
      <header className="workspace-header">
        <div><Link to="/runs" search={daemonSearch(daemonId)}>Run ledger</Link><h1>{run?.goal_summary || "Run inspector"}</h1>
          <p className="muted mono">{runId}</p></div>
        <Link className="button" to="/console" search={{ ...daemonSearch(daemonId), id: runId }}>Open in console</Link>
      </header>
      {detail.isPending && <p role="status">Loading run…</p>}
      {detail.isError && <QueryFailure error={detail.error} retry={detail.refetch} />}
      {run && <Telemetry run={run} startedAt={steps.data?.steps.find((step) => step.seq === 1)?.created_at} />}
      <div className="cluster tabs" aria-label="Run view">
        <button className="button" type="button" data-active={tab === "timeline"} aria-pressed={tab === "timeline"} onClick={() => setTab("timeline")}>Timeline</button>
        <button className="button" type="button" data-active={tab === "diff"} aria-pressed={tab === "diff"} onClick={() => setTab("diff")}>Diff</button>
      </div>
      {tab === "timeline" ? <>
        {steps.isPending && <p role="status">Loading step history…</p>}
        {steps.isError && <QueryFailure error={steps.error} retry={steps.refetch} />}
        {steps.data && (steps.data.steps.length
          ? <Timeline steps={steps.data.steps} daemonId={daemonId} runId={runId} />
          : <p className="empty-state">No steps recorded yet.</p>)}
      </> : <>
        {diff.isPending && <p role="status">Loading worktree diff…</p>}
        {diff.isError && <QueryFailure error={diff.error} retry={diff.refetch} />}
        {diff.data && <DiffPanel diff={diff.data} />}
      </>}
      {run && isActive(run.state) && (!role || role === "operator" || role === "approver" || role === "admin") &&
        <RunControls transport={transport} daemonId={daemonId} runId={runId} cancel />}
    </section>
  );
}

export default function Runs(props: WorkspaceProps) {
  return props.runId
    ? <Inspector key={`${props.daemonId}:${props.runId}`} {...props} runId={props.runId} />
    : <Ledger key={props.daemonId} {...props} />;
}
