import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { CreateRunRequest, CreateRunResponse, SkillListItem } from "../../api/feno-api-types";
import GateDetails from "../approvals/GateDetails";
import { useApprovalDecision, type Approval, type QueueEntry } from "../approvals/approvalData";
import LazyPatch from "../approvals/LazyPatch";
import { LogTail, QueryFailure, RunControls, StateBadge, ThreadCard, ToolResult } from "../runs/RunPanels";
import {
  daemonSearch, isActive, latestToolRevision, useAgents, useRun, useRunDiff, useRunSteps,
  type Mode, type RunList, type RunStep, type RunSummary, type WorkspaceProps,
} from "../runs/runData";

type SessionProps = WorkspaceProps & { runId: string };

function LaunchForm({
  daemonId, transport, parent, onLaunch,
}: Pick<WorkspaceProps, "daemonId" | "transport"> & { parent?: RunSummary; onLaunch: (id: string) => void }) {
  const agents = useAgents(transport, daemonId);
  const [agentId, setAgentId] = useState(parent?.agent_id ?? "");
  const [mode, setMode] = useState<Mode>(parent?.mode === "mutating" ? "mutating" : "readonly");
  const [repoId, setRepoId] = useState(parent?.repo_id ?? "");
  const [ref, setRef] = useState("");
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [goal, setGoal] = useState("");
  const branchesId = useId();
  const agent = agents.data?.agents.find(({ id }) => id === agentId) ?? (!parent ? agents.data?.agents[0] : undefined);
  const repos = (mode === "mutating" ? agent?.repos.slice(0, 1) : agent?.repos) ?? [];
  const repo = repos.find(({ id }) => id === repoId) ?? repos[0];
  const branches = mode === "mutating" ? repo?.watch_branches.slice(0, 1) : repo?.watch_branches;
  const branch = mode === "readonly" || ref === "HEAD" || branches?.includes(ref) ? ref : "";
  const installed = useQuery({
    queryKey: [daemonId, "skills", "installed", agent?.id],
    queryFn: () => transport.request<SkillListItem[]>(daemonId, "GET", `/v1/skills?agent=${encodeURIComponent(agent?.id ?? "")}`),
    enabled: !!agent,
  });
  const skills = installed.data?.filter(({ manifest }) => !manifest.allowed_modes || manifest.allowed_modes.includes(mode)) ?? [];
  const preload = selectedSkills.filter((name) => skills.some(({ manifest }) => manifest.name === name));
  const client = useQueryClient();
  const launch = useMutation({
    mutationFn: (body: CreateRunRequest) => transport.request<CreateRunResponse>(daemonId, "POST", "/v1/runs", body),
    onSuccess: ({ run_id }) => {
      void client.invalidateQueries({ queryKey: [daemonId, "runs"] });
      onLaunch(run_id);
    },
  });

  return (
    <form className="panel stack" onSubmit={(event) => {
      event.preventDefault();
      if (!agent || !goal.trim() || launch.isPending) return;
      launch.mutate({
        agent_id: agent.id, goal: goal.trim(), mode, preload_skills: preload,
        ...(repo && { repo_id: repo.id, ...(branch.trim() && { branch_or_ref: branch.trim() }) }),
        ...(parent && { parent_thread_run_id: parent.id }),
      });
    }}>
      <h2>{parent ? "Continue from this run" : "Launch a session"}</h2>
      {agents.isPending && <p role="status">Loading agents…</p>}
      {agents.isError && <QueryFailure error={agents.error} retry={agents.refetch} />}
      {agents.isSuccess && !agent && <p className="notice">No matching configured agent.</p>}
      <div className="run-filters">
        <label className="field">Agent
          <select value={agent?.id ?? ""} disabled={!!parent || launch.isPending || !agent} onChange={(event) => {
            setAgentId(event.target.value);
            setRepoId("");
            setRef("");
            setSelectedSkills([]);
          }}>
            {!agent && <option value="">No agent selected</option>}
            {agents.data?.agents.map((option) => <option key={option.id}>{option.id}</option>)}
          </select>
        </label>
        <label className="field">Mode
          <select value={mode} disabled={launch.isPending} onChange={(event) => {
            setMode(event.target.value === "mutating" ? "mutating" : "readonly");
            setRef("");
          }}>
            <option value="readonly">Readonly Explore</option>
            <option value="mutating">Mutating Worktree</option>
          </select>
        </label>
        <label className="field">Repository
          <select value={repo?.id ?? ""} disabled={!repos.length || launch.isPending} onChange={(event) => {
            setRepoId(event.target.value);
            setRef("");
          }}>
            {!repos.length && <option value="">No repository attached</option>}
            {repos.map(({ id }) => <option key={id}>{id}</option>)}
          </select>
        </label>
        <label className="field">Branch or ref
          {mode === "mutating" ? <select value={branch} disabled={!repo || launch.isPending} onChange={(event) => setRef(event.target.value)}>
            <option value="">Default branch</option>
            <option value="HEAD">HEAD</option>
            {branches?.filter((value) => value !== "HEAD").map((value) => <option key={value}>{value}</option>)}
          </select> : <>
            <input list={branchesId} placeholder="Default branch" disabled={!repo || launch.isPending}
              value={branch} onChange={(event) => setRef(event.target.value)} />
            <datalist id={branchesId}>{branches?.map((value) => <option key={value} value={value} />)}</datalist>
          </>}
        </label>
      </div>
      {agent && <fieldset className="stack" disabled={launch.isPending}>
        <legend>Preload skills (optional)</legend>
        {installed.isPending && <p role="status">Loading installed skills…</p>}
        {installed.isError && <QueryFailure error={installed.error} retry={installed.refetch} />}
        {installed.isSuccess && !skills.length && <p className="muted">No installed skills for this mode.</p>}
        <div className="console-options">
          {skills.map(({ manifest }) => {
            const selected = preload.includes(manifest.name);
            return <button className="button" type="button" key={manifest.name} aria-pressed={selected}
              data-active={selected}
              title={manifest.description} disabled={!selected && preload.length >= 32}
              onClick={() => setSelectedSkills(selected
                ? selectedSkills.filter((name) => name !== manifest.name)
                : [...selectedSkills, manifest.name])}>{manifest.name}</button>;
          })}
        </div>
      </fieldset>}
      <label className="field">Prompt
        <textarea rows={4} required value={goal} disabled={launch.isPending} onChange={(event) => setGoal(event.target.value)} />
      </label>
      {launch.isError && <p className="notice" role="alert">{launch.error.message}</p>}
      <div className="cluster">
        <button className="button button-primary" disabled={!agent || !goal.trim() || launch.isPending}>
          {launch.isPending ? "Starting…" : parent ? "Continue session" : "Launch run"}
        </button>
      </div>
    </form>
  );
}

function OpenSession({ daemonId, transport }: Pick<WorkspaceProps, "daemonId" | "transport">) {
  const recent = useQuery({
    queryKey: [daemonId, "runs", "console-recent"],
    queryFn: () => transport.request<RunList>(daemonId, "GET", "/v1/runs?limit=20"),
  });
  return (
    <section className="panel stack">
      <h2>Recent sessions</h2>
      {recent.isPending && <p role="status">Loading recent runs…</p>}
      {recent.isError && <QueryFailure error={recent.error} retry={recent.refetch} />}
      {recent.isSuccess && !recent.data.runs.length && <p className="muted">No sessions to open.</p>}
      {recent.data?.runs.map((run) => (
        <div className="cluster" key={run.id}>
          <Link to="/console" search={{ ...daemonSearch(daemonId), id: run.id }}>{run.goal_summary || run.id}</Link>
          <StateBadge state={run.state} />
        </div>
      ))}
    </section>
  );
}

function ApprovalBanner({ item, daemonId, transport, allow }: Pick<WorkspaceProps, "daemonId" | "transport"> & {
  item: Approval; allow: boolean;
}) {
  const [denyNote, setDenyNote] = useState<string>();
  const [open, setOpen] = useState(false);
  const decide = useApprovalDecision(transport);
  const entry: QueueEntry = { daemonId, item, kind: "approval" };
  return (
    <article className="panel stack" aria-label="House-rule approval">
      <div className="cluster">
        <span className="badge badge-warn">Approval required</span><strong className="mono">{item.tool_name}</strong>
      </div>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}><summary>Inspect gate</summary>
        {open && <GateDetails entry={entry} split={false} transport={transport} />}
      </details>
      {allow && <div className="cluster">
        <button type="button" className="button button-primary" disabled={decide.isPending}
          onClick={() => decide.mutate({ entry, approved: true })}>Approve</button>
        <button type="button" className="button button-danger" disabled={decide.isPending}
          onClick={() => setDenyNote(denyNote ?? "")}>Deny</button>
      </div>}
      {allow && denyNote !== undefined && <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        if (!decide.isPending) decide.mutate({ entry, approved: false, note: denyNote.trim() });
      }}>
        <label className="field">Deny with Steering Note…
          <input autoFocus value={denyNote} disabled={decide.isPending} onChange={(event) => setDenyNote(event.target.value)} />
        </label>
        <div className="cluster">
          <button className="button button-danger" disabled={decide.isPending}>Submit denial</button>
          <button className="button button-ghost" type="button" onClick={() => setDenyNote(undefined)}>Back</button>
        </div>
      </form>}
      {decide.isError && <p className="notice" role="alert">{decide.error.message}</p>}
    </article>
  );
}

function Conversation({ daemonId, runId, steps }: { daemonId: string; runId: string; steps: RunStep[] }) {
  const results = new Map(steps.flatMap((step) => step.turn.blocks.flatMap((block) =>
    block.type === "tool_result" ? [[block.tool_use_id, block] as const] : [])));
  const calls = new Set(steps.flatMap((step) => step.turn.blocks.flatMap((block) => block.type === "tool_use" ? [block.id] : [])));
  return steps.map((step) => {
    const blocks = step.turn.blocks.filter((block) => block.type !== "tool_result" || !calls.has(block.tool_use_id));
    const label = step.turn.role === "assistant" ? "Agent" : step.kind.includes("STEER") ? "Steering" : "Session";
    return (
      <div className="stack" key={step.seq}>
        {blocks.some((block) => block.type === "text" || block.type === "reasoning") && (
          <ThreadCard label={step.kind === "COMPACTION" ? "Context checkpoint" : label}>
            {blocks.map((block, index) => block.type === "text"
              ? <p className="run-prose" key={index}>{block.text}</p>
              : block.type === "reasoning" && <details key={index}><summary>Reasoning</summary><p className="run-prose">{block.text}</p></details>)}
          </ThreadCard>
        )}
        {blocks.map((block, index) => {
          if (block.type === "tool_result") return (
            <details key={index} className="panel run-card"><summary>Tool result</summary>
              <ToolResult content={block.content} failed={block.is_error} />
            </details>
          );
          if (block.type !== "tool_use") return null;
          const result = results.get(block.id);
          return (
            <details key={block.id} className="panel run-card">
              <summary><code>{block.name}</code> · {result ? result.is_error ? "failed" : "finished" : "pending"}</summary>
              <div className="stack">
                <pre className="triage-output">{JSON.stringify(block.input, null, 2)}</pre>
                {result && <ToolResult content={result.content} failed={result.is_error} />}
              </div>
            </details>
          );
        })}
        <LogTail daemonId={daemonId} runId={runId} seq={step.seq} modelText={!step.turn.blocks.length} />
      </div>
    );
  });
}

function Transcript({ runId, daemonId, transport, ancestors = [], detail }: Pick<SessionProps, "runId" | "daemonId" | "transport"> & {
  ancestors?: string[]; detail?: ReturnType<typeof useRun>["data"];
}) {
  const steps = useRunSteps(transport, daemonId, runId);
  const parent = detail?.parent_thread_run_id;
  const prompt = steps.data?.steps.find((step) => step.seq === 1 && step.kind === "SYSTEM_EVENT");
  const turns = prompt ? steps.data?.steps.filter((step) => step !== prompt) : steps.data?.steps;
  return (
    <>
      {parent && !ancestors.includes(parent) && parent !== runId &&
        <ParentTranscript runId={parent} daemonId={daemonId} transport={transport} ancestors={[...ancestors, runId]} />}
      {detail && <div className="console-user"><ThreadCard label={detail.run.trigger_event_id ? "Trigger" : "You"}>
        <p className="run-prose">{detail.goal || prompt?.turn.blocks.find((block) => block.type === "text")?.text || detail.run.goal_summary}</p>
      </ThreadCard></div>}
      {steps.isPending && <p role="status">Loading conversation…</p>}
      {steps.isError && <QueryFailure error={steps.error} retry={steps.refetch} />}
      {turns && <Conversation steps={turns} daemonId={daemonId} runId={runId} />}
    </>
  );
}

function ParentTranscript(props: Pick<SessionProps, "runId" | "daemonId" | "transport"> & { ancestors: string[] }) {
  const parent = useRun(props.transport, props.daemonId, props.runId);
  return (
    <details className="panel run-card">
      <summary>Previous run · {props.runId}</summary>
      {parent.isPending && <p role="status">Loading previous run…</p>}
      {parent.isError && <QueryFailure error={parent.error} retry={parent.refetch} />}
      {parent.data && <div className="stack"><Transcript {...props} detail={parent.data} /></div>}
    </details>
  );
}

function Session({ daemonId, runId, transport, daemons, onLaunch }: SessionProps & { onLaunch: (id: string) => void }) {
  const detail = useRun(transport, daemonId, runId);
  const run = detail.data?.run;
  const steps = useRunSteps(transport, daemonId, runId);
  const diff = useRunDiff(transport, daemonId, runId, run?.mode === "mutating" && !!run.repo_id,
    latestToolRevision(steps.data?.steps));
  const role = daemons.find(({ id }) => id === daemonId)?.info?.caller_role;
  const operator = !role || role !== "viewer";
  const approver = !role || role === "approver" || role === "admin";
  const [pending, setPending] = useState<{ message: string; sent: number }[]>([]);
  const remaining = pending.filter(({ message, sent }) => !steps.data?.steps.some((step) =>
    step.created_at >= sent && step.turn.blocks.some((block) => block.type === "text"
      && block.text.includes(`[USER STEERING (ui)]: ${message}`))));
  return (
    <>
      <section className="panel panel-header">
        <div className="cluster">
          {run && <><StateBadge state={run.state} /><span className="badge">{run.mode}</span><code>{run.agent_id}</code></>}
          <Link to="/runs/$runId" params={{ runId }} search={daemonSearch(daemonId)}>Inspect run {runId}</Link>
        </div>
        <Link className="button" to="/console" search={daemonSearch(daemonId)}>New session</Link>
      </section>
      {detail.isPending && <p role="status">Opening session…</p>}
      {detail.isError && <QueryFailure error={detail.error} retry={detail.refetch} />}
      <section className="stack" aria-label="Conversation thread">
        <Transcript runId={runId} daemonId={daemonId} transport={transport} detail={detail.data} />
        {remaining.map(({ message, sent }, index) => (
          <ThreadCard key={`${sent}:${index}`} label="You · steering queued"><p className="run-prose">{message}</p></ThreadCard>
        ))}
        {detail.data?.pending_approvals.map((item) =>
          <ApprovalBanner key={item.id} item={item} daemonId={daemonId} transport={transport} allow={approver} />)}
        {diff.data?.patch && <ThreadCard label="Worktree changes"><LazyPatch patch={diff.data.patch} /></ThreadCard>}
      </section>
      {run && operator && (isActive(run.state)
        ? <RunControls daemonId={daemonId} transport={transport} runId={runId}
          onSteer={(message) => setPending((old) => [...old, { message, sent: Date.now() }])} />
        : <LaunchForm daemonId={daemonId} transport={transport} parent={run} onLaunch={onLaunch} />)}
    </>
  );
}

export default function Console(props: WorkspaceProps) {
  const { daemonId, daemons, transport } = props;
  const { id } = useSearch({ strict: false });
  const runId = props.runId ?? id;
  const navigate = useNavigate();
  const role = daemons.find(({ id }) => id === daemonId)?.info?.caller_role;
  const onLaunch = (nextRunId: string) => {
    void navigate({ to: "/console", search: { ...daemonSearch(daemonId), id: nextRunId } });
  };
  return (
    <section className="workspace">
      <header className="workspace-header"><div><p className="eyebrow">Interactive</p><h1>Agent console</h1></div></header>
      {runId ? <Session key={`${daemonId}:${runId}`} {...props} runId={runId} onLaunch={onLaunch} /> : <>
        {role !== "viewer" && <LaunchForm key={daemonId} daemonId={daemonId} transport={transport} onLaunch={onLaunch} />}
        <OpenSession daemonId={daemonId} transport={transport} />
      </>}
    </section>
  );
}
