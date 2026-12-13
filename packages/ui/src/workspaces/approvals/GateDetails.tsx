import { lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DaemonTransport } from "../../api/transport";
import { duration, useRun } from "../runs/runData";
import { fields, text, type Approval, type Memory, type QueueEntry } from "./approvalData";
import LazyPatch from "./LazyPatch";

const ProposalDiff = lazy(() => import("./ProposalDiff"));

const labels: Record<string, string> = {
  "fs.apply_patch": "Code patch",
  "git.remote.push_branch": "Git push",
  "routines.propose": "Routine proposal",
  "skills.propose": "Staged skill",
};

export function gateLabel(entry: QueueEntry) {
  if (entry.kind === "memory") return "Quarantined memory";
  return labels[entry.item.tool_name] ?? "Host / operations mutation";
}

export function approvalPatch(item: Approval) {
  if (item.tool_name !== "fs.apply_patch" && item.tool_name !== "git.remote.push_branch") return;
  return item.diff_preview || text(fields(item.tool_args).patch);
}

function TriggerSummary({ triggers }: { triggers: unknown[] }) {
  return (
    <ul className="patch-files">
      {triggers.map((value, index) => {
        const trigger = fields(value);
        let summary: string;
        switch (trigger.kind) {
          case "cron": summary = `Cron · ${trigger.expr} (${trigger.tz ?? "UTC"})`; break;
          case "interval": summary = `Every ${duration(Number(trigger.every_ms))}`; break;
          case "at": summary = `At ${new Date(Number(trigger.timestamp_ms)).toLocaleString()}`; break;
          case "built_in_event": summary = `Event · ${trigger.source}`; break;
          case "mcp_event": summary = `MCP event · ${trigger.plugin}/${trigger.event}`; break;
          default: summary = JSON.stringify(trigger);
        }
        return <li key={index}>{summary}</li>;
      })}
    </ul>
  );
}

function Comparison({ before = "", after }: { before?: string; after: string }) {
  return (
    <Suspense fallback={<p role="status">Loading comparison…</p>}>
      <ProposalDiff before={before} after={after} />
    </Suspense>
  );
}

function MemorySource({ transport, daemonId, runId }: { transport: DaemonTransport; daemonId: string; runId: string }) {
  const run = useRun(transport, daemonId, runId);
  const source = run.data?.run.trigger_source ?? run.data?.run.trigger_origin;
  return (
    <span className="badge badge-warn">
      Originated from untrusted {source === "webhook" ? "webhook " : ""}run #{runId}
    </span>
  );
}

function RunProvenance({ transport, daemonId, runId }: { transport: DaemonTransport; daemonId: string; runId: string }) {
  const run = useRun(transport, daemonId, runId);
  const trust = run.data?.run.provenance_trust;
  return <span className={`badge ${trust === "untrusted" ? "badge-warn" : ""}`}>Sandbox: {trust ?? "not reported"}</span>;
}

function MemoryDetails({ item, daemonId, transport }: { item: Memory; daemonId: string; transport: DaemonTransport }) {
  const scope = item.scope.kind === "global" ? "global" : `${item.scope.kind}:${item.scope.id}`;
  const history = useQuery({
    queryKey: [daemonId, "memory", "history", scope, item.topic],
    queryFn: () => transport.request<Memory[]>(daemonId, "GET", `/v1/memory/history?${new URLSearchParams({ scope, topic: item.topic })}`),
  });
  const tip = history.data?.find((version) =>
    version.trust_level === "trusted" && !version.archived && !version.superseded_by_id);
  return (
    <div className="stack">
      {item.source_run_id
        ? <MemorySource transport={transport} daemonId={daemonId} runId={item.source_run_id} />
        : <span className="badge badge-warn">Untrusted source</span>}
      <h3>{item.topic}</h3>
      <pre className="triage-output">{item.body}</pre>
      {history.isPending && <p role="status">Checking trusted memory…</p>}
      {history.isError && <p role="alert">Could not load trusted memory: {history.error.message}</p>}
      {history.isSuccess && (tip
        ? <><h4>Trusted tip → proposed entry</h4><Comparison before={tip.body} after={item.body} /></>
        : <p className="muted">There is no trusted entry for this topic.</p>)}
    </div>
  );
}

export default function GateDetails({
  entry, split, transport,
}: { entry: QueueEntry; split: boolean; transport: DaemonTransport }) {
  if (entry.kind === "memory") return <MemoryDetails item={entry.item} daemonId={entry.daemonId} transport={transport} />;

  const item = entry.item;
  const args = fields(item.tool_args);
  const patch = approvalPatch(item);
  const isCode = item.tool_name === "fs.apply_patch" || item.tool_name === "git.remote.push_branch";
  const isProposal = item.tool_name === "skills.propose" || item.tool_name === "routines.propose";
  const provenance = item.provenance ?? (item.trusted_origin === undefined
    ? undefined
    : item.trusted_origin ? "trusted" : "untrusted");
  const branch = text(args.branch) ?? text(args.target_branch);
  const host = text(args.host) ?? text(args.target_host) ?? text(args.hostname);
  const service = text(args.unit) ?? text(args.container) ?? text(args.name) ?? text(args.service) ?? text(args.repository);
  const prompt = text(args.prompt_template);
  const markdown = text(args.skill_markdown) ?? text(args.raw_markdown) ?? text(args.playbook_markdown)
    ?? (prompt ? `# ${text(args.name) ?? "Proposed routine"}\n\n${prompt}` : undefined);
  return (
    <div className="stack">
      <p>{item.risk_summary}</p>
      {isCode && (
        <>
          <div className="cluster">
            {provenance
              ? <span className={`badge ${provenance === "untrusted" ? "badge-warn" : ""}`}>Sandbox: {provenance}</span>
              : <RunProvenance daemonId={entry.daemonId} runId={item.run_id} transport={transport} />}
            {branch && <span className="badge">Branch: {branch}</span>}
            {text(args.remote) && <span className="badge">Remote: {text(args.remote)}</span>}
          </div>
          {patch ? <LazyPatch patch={patch} split={split} /> : <p className="muted">No patch preview supplied.</p>}
        </>
      )}
      {isProposal && (
        <>
          {Array.isArray(args.triggers) && <TriggerSummary triggers={args.triggers} />}
          {markdown && <Comparison before={text(args.previous_markdown)} after={markdown} />}
          {item.diff_preview && <details><summary>Full staged changes</summary><pre className="triage-output">{item.diff_preview}</pre></details>}
        </>
      )}
      {!isCode && !isProposal && (
        <div className="cluster">
          {host && <span className="badge">Host: {host}</span>}
          {service && <span className="badge">Target: {service}</span>}
          <span className="badge badge-warn">Policy: {item.policy_rule ?? "Require approval"}</span>
        </div>
      )}
      {!isCode && !isProposal
        ? <section><h3>Exact arguments</h3><pre className="triage-output">{JSON.stringify(item.tool_args, null, 2)}</pre></section>
        : <details><summary>Exact arguments</summary><pre className="triage-output">{JSON.stringify(item.tool_args, null, 2)}</pre></details>}
    </div>
  );
}
