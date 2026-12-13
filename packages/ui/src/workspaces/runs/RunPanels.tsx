import { useEffect, useState, type ReactNode } from "react";
import { useStepOutput } from "../../api/sse-sync";
import type { DaemonTransport } from "../../api/transport";
import LazyPatch from "../approvals/LazyPatch";
import { fields, text } from "../approvals/approvalData";
import { duration, isActive, useRunControl, type Block, type RunDiff, type RunStep, type RunSummary } from "./runData";
import "../approvals/triage.css";
import "./runs.css";

export function StateBadge({ state }: { state: string }) {
  const tone = state === "COMPLETED" ? "badge-ok" : state === "FAILED" || state === "CANCELLED" ? "badge-danger"
    : state === "WAITING_APPROVAL" || state === "SLEEPING" ? "badge-warn" : "";
  return <span className={`badge ${tone}`}>{state.replaceAll("_", " ")}</span>;
}

function Elapsed({ start, end, active }: { start: number; end: number; active: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return <>{duration((active ? Math.max(now, end) : end) - start)}</>;
}

export function Telemetry({ run, startedAt }: { run: RunSummary; startedAt?: number }) {
  const ratio = run.prompt_tokens > 0 ? Math.min(100, Math.max(0, 100 * run.cached_tokens / run.prompt_tokens)) : 0;
  const sha = run.worktree_ref || run.worktree_head_sha;
  const start = run.created_at ?? startedAt;
  return (
    <dl className="run-telemetry panel">
      <div><dt>State</dt><dd><StateBadge state={run.state} /></dd></div>
      <div><dt>Croft mode</dt><dd><span className="badge">{run.mode}</span></dd></div>
      <div><dt>Repository</dt><dd className="mono">{run.repo_id ?? "—"}{run.worktree_branch && ` · ${run.worktree_branch}`}</dd></div>
      <div><dt>Worktree ref</dt><dd><code title={sha}>{sha ? sha.slice(0, 12) : "—"}</code></dd></div>
      <div><dt>KV prefix cache hit</dt>
        <dd className="cluster"><meter min={0} max={100} value={ratio} aria-label="KV prefix cache hit percentage" />{ratio.toFixed(1)}%</dd>
      </div>
      <div><dt>Total tokens</dt><dd className="mono">{(run.prompt_tokens + run.completion_tokens).toLocaleString()}</dd></div>
      <div><dt>Elapsed wall time</dt><dd className="mono">{start === undefined ? "—"
        : <Elapsed start={start} end={run.updated_at} active={isActive(run.state)} />}</dd></div>
    </dl>
  );
}

export function LogTail({ daemonId, runId, seq, modelText = false }: {
  daemonId: string; runId: string; seq: number; modelText?: boolean;
}) {
  const { stdout, stderr, text, reasoning, tool_call } = useStepOutput(daemonId, runId, seq);
  const out = [
    { label: "stdout", value: stdout }, { label: "stderr", value: stderr },
    { label: "Streaming response", value: modelText ? text : undefined },
    { label: "Reasoning", value: modelText ? reasoning : undefined },
    { label: "Tool arguments", value: modelText ? tool_call : undefined },
  ].filter(({ value }) => value);
  if (!out.length) return null;
  return (
    <div className="stack" aria-label="Live step output">
      {out.map(({ label, value }) => <div key={label}><span className="eyebrow">{label}</span>
        <pre className="triage-output" role="log" aria-label={label}>{value}</pre></div>)}
    </div>
  );
}

export function ToolResult({ content, failed }: { content: string; failed: boolean }) {
  let result: Record<string, unknown> = {};
  try {
    result = fields(JSON.parse(content));
  } catch {
    // A canonical tool result can be plain text.
  }
  const patch = text(result.patch) ?? text(result.diff) ?? (content.startsWith("diff --git ") ? content : undefined);
  const stdout = text(result.stdout);
  const stderr = text(result.stderr);
  return (
    <div className="stack">
      {failed && <span className="badge badge-danger">Tool failed</span>}
      {stdout && <div><p className="eyebrow">stdout</p><pre className="triage-output">{stdout}</pre></div>}
      {stderr && <div><p className="eyebrow">stderr</p><pre className="triage-output">{stderr}</pre></div>}
      {(stdout || stderr || patch)
        ? <details><summary>Full tool result</summary><pre className="triage-output">{content}</pre></details>
        : <pre className="triage-output">{content}</pre>}
      {patch && <LazyPatch patch={patch} />}
    </div>
  );
}

export function StepBlocks({ blocks }: { blocks: Block[] }) {
  return (
    <div className="stack">
      {blocks.map((block, index) => {
        switch (block.type) {
          case "text": return <p key={index} className="run-prose">{block.text}</p>;
          case "reasoning": return <details key={index}><summary>Reasoning</summary><p className="run-prose">{block.text}</p></details>;
          case "tool_use": return <div key={index}><strong className="mono">{block.name}</strong>
            <pre className="triage-output">{JSON.stringify(block.input, null, 2)}</pre></div>;
          case "tool_result": return <ToolResult key={index} content={block.content} failed={block.is_error} />;
        }
      })}
    </div>
  );
}

function stepLabel(step: RunStep) {
  switch (step.kind) {
    case "MODEL_TURN":
    case "LLM_TURN": return "LLM turn";
    case "TOOL_CALL":
    case "TOOL_RESULT": return "Tool execution";
    case "COMPACTION": return "Compaction checkpoint";
    case "SLEEP_WATCH": return "Sleep watch";
    case "STEERING":
    case "STEERING_CONSUMED": return "Steering injection";
    default: return step.kind.replaceAll("_", " ");
  }
}

export function Timeline({ daemonId, runId, steps }: { daemonId: string; runId: string; steps: RunStep[] }) {
  return (
    <ol className="run-timeline stack">
      {steps.map((step) => (
        <li key={step.seq}>
          <details className="panel run-card" open>
            <summary>
              <span className="badge mono">#{step.seq}</span>{" "}
              <strong>{stepLabel(step)}</strong>{" "}
              {step.model_id && <span className="muted">{step.model_id}</span>}{" "}
              {step.duration_ms !== undefined && <span className="mono muted">{duration(step.duration_ms)}</span>}
            </summary>
            <div className="stack">
              <StepBlocks blocks={step.turn.blocks} />
              <LogTail daemonId={daemonId} runId={runId} seq={step.seq} modelText={!step.turn.blocks.length} />
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}

export function DiffPanel({ diff }: { diff: RunDiff }) {
  return (
    <section className="panel stack" aria-label="Worktree diff">
      {diff.files.length > 0 && (
        <ul className="patch-files">
          {diff.files.map((file) => <li key={file.path}><code>{file.old_path && `${file.old_path} → `}{file.path}</code>
            {" "}<span className="badge">{file.status} · +{file.additions} −{file.deletions}</span></li>)}
        </ul>
      )}
      {diff.patch ? <LazyPatch patch={diff.patch} /> : <p className="muted">No textual worktree changes.</p>}
    </section>
  );
}

export function RunControls({
  transport, daemonId, runId, cancel = false, onSteer,
}: {
  transport: DaemonTransport; daemonId: string; runId: string; cancel?: boolean;
  onSteer?: (message: string) => void;
}) {
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const action = useRunControl(transport, daemonId, runId);
  return (
    <form className="panel run-controls stack" onSubmit={(event) => {
      event.preventDefault();
      const value = message.trim();
      if (!value || action.isPending) return;
      action.mutate({ type: "steer", message: value }, { onSuccess: () => {
        setMessage("");
        onSteer?.(value);
      } });
    }}>
      <label className="field">Send Steering Note to Active Run…
        <input value={message} onChange={(event) => setMessage(event.target.value)} disabled={action.isPending} />
      </label>
      <div className="cluster">
        <button className="button button-primary" disabled={action.isPending || !message.trim()}>Send note</button>
        {cancel && !confirm && <button className="button button-danger" type="button" disabled={action.isPending}
          onClick={() => setConfirm(true)}>Cancel Run</button>}
        {cancel && confirm && <>
          <button className="button button-danger" type="button" disabled={action.isPending}
            onClick={() => action.mutate({ type: "cancel" })}>Confirm cancellation</button>
          <button className="button button-ghost" type="button" disabled={action.isPending}
            onClick={() => setConfirm(false)}>Keep running</button>
        </>}
        {action.isSuccess && action.variables?.type === "steer" && <span role="status" className="muted">Steering note queued.</span>}
      </div>
      {action.isError && <p role="alert" className="notice">{action.error.message}</p>}
    </form>
  );
}

export function QueryFailure({ error, retry }: { error: Error; retry: () => unknown }) {
  return <div className="notice cluster" role="alert"><span>{error.message}</span>
    <button className="button" type="button" onClick={retry}>Retry</button></div>;
}

export function ThreadCard({ children, label }: { children: ReactNode; label: string }) {
  return <article className="panel stack thread-card"><p className="eyebrow">{label}</p>{children}</article>;
}
