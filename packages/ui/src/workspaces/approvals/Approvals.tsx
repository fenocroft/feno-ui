import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { daemonSearch, type WorkspaceProps } from "../runs/runData";
import GateDetails, { approvalPatch, gateLabel } from "./GateDetails";
import { type ApprovalList, type Memory, type QueueEntry, useApprovalDecision } from "./approvalData";
import "./triage.css";

const queueKey = (entry: QueueEntry) => JSON.stringify([entry.daemonId, entry.kind, entry.item.id]);

export default function Approvals({
  daemonId, daemons, transport, approvalId,
}: WorkspaceProps & { approvalId?: string }) {
  const navigate = useNavigate();
  const [selection, setSelection] = useState<{ key: string; index: number }>();
  const [split, setSplit] = useState(false);
  const [denial, setDenial] = useState<{ key: string; note: string }>();
  const denyInput = useRef<HTMLInputElement>(null);
  const allDaemons = daemonId === "all";
  const available = daemons.filter(({ enabled, status }) => enabled !== false && status !== "auth_required" && status !== "offline");
  const ids = allDaemons ? available.map(({ id }) => id) : [daemonId];
  const gates = useQueries({
    queries: ids.map((id) => ({
      queryKey: [id, "approvals"],
      queryFn: () => transport.request<ApprovalList>(id, "GET", "/v1/approvals"),
    })),
  });
  const memories = useQueries({
    queries: ids.map((id) => ({
      queryKey: [id, "memory", "quarantined"],
      queryFn: () => transport.request<Memory[]>(id, "GET", "/v1/memory?quarantined=true"),
    })),
  });
  const queue: QueueEntry[] = [];
  ids.forEach((id, index) => {
    for (const item of gates[index]?.data?.approvals ?? []) {
      if (item.decision.toUpperCase() === "PENDING") queue.push({ daemonId: id, item, kind: "approval" });
    }
    for (const item of memories[index]?.data ?? []) {
      if (item.trust_level === "quarantined") queue.push({ daemonId: id, item, kind: "memory" });
    }
  });
  const selectedIndex = queue.findIndex((entry) => selection
    ? queueKey(entry) === selection.key
    : entry.item.id === approvalId);
  const index = selectedIndex >= 0 ? selectedIndex : Math.min(selection?.index ?? 0, queue.length - 1);
  const active = queue[index];
  const activeKey = active && queueKey(active);
  const note = denial?.key === activeKey ? denial?.note : undefined;
  const denialOpen = note !== undefined;
  const decision = useApprovalDecision(transport);
  const role = daemons.find(({ id }) => id === active?.daemonId)?.info?.caller_role;
  const canDecide = !role || role === "approver" || role === "admin";

  function choose(entry: QueueEntry, position: number) {
    setSelection({ key: queueKey(entry), index: position });
    setDenial(undefined);
    decision.reset();
  }

  function deny() {
    if (!activeKey) return;
    setDenial({ key: activeKey, note: note ?? "" });
    denyInput.current?.focus();
  }

  useEffect(() => {
    if (denialOpen) denyInput.current?.focus();
  }, [denialOpen]);

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey ||
      (event.target instanceof Element && event.target.closest(
        "input, textarea, select, [contenteditable=true], [role=dialog], [role=combobox]",
      ))) return;
    if (!active || decision.isPending) return;
    const key = event.key.toLowerCase();
    if (key === "j" || key === "k") {
      const nextIndex = index + (key === "j" ? 1 : -1);
      const next = queue[nextIndex];
      if (next) choose(next, nextIndex);
    } else if (key === "v") {
      setSplit(!split);
    } else if (key === "a" && canDecide && !event.repeat) {
      decision.mutate({ entry: active, approved: true });
    } else if (key === "d" && active.kind === "approval" && canDecide && !event.repeat) {
      deny();
    } else {
      return;
    }
    event.preventDefault();
  });
  useEffect(() => {
    const handler = (event: KeyboardEvent) => onShortcut(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const checking = [...gates, ...memories].some((query) => query.isPending);
  const errors = ids.flatMap((id, position) => {
    const label = daemons.find((daemon) => daemon.id === id)?.label ?? id;
    return [
      gates[position]?.error && `${label} approvals: ${gates[position]?.error?.message}`,
      memories[position]?.error && `${label} memory review: ${memories[position]?.error?.message}`,
    ].filter(Boolean);
  });

  return (
    <section className="workspace">
      <header className="workspace-header">
        <div><p className="eyebrow">House rules</p><h1>Approval inbox</h1></div>
        {daemons.length > 1 && (
          <button type="button" className="button" aria-pressed={allDaemons} onClick={() => {
            void navigate({ to: "/approvals", search: allDaemons ? {} : { daemon: "all" } });
          }}>
            All Daemons
          </button>
        )}
      </header>
      <p className="muted triage-hints"><kbd>J</kbd> / <kbd>K</kbd> select · <kbd>V</kbd> diff view · <kbd>A</kbd> approve · <kbd>D</kbd> deny</p>
      {allDaemons && available.length < daemons.length && <p className="muted">
        {daemons.length - available.length} unavailable {daemons.length - available.length === 1 ? "daemon" : "daemons"} omitted.
      </p>}
      {errors.map((error, i) => <p className="notice" role="alert" key={i}>{error}</p>)}
      {checking && !active && <p role="status">Loading pending gates…</p>}
      {!checking && !active && <div className="empty-state">{errors.length ? "No gates from responding queues." : "No pending gates."}</div>}
      {active && (
        <div className="triage-layout">
          <aside className="panel">
            <div className="panel-header"><h2>Queue</h2><span className="badge">{queue.length}</span></div>
            <ol className="triage-queue">
              {queue.map((entry, position) => (
                <li key={queueKey(entry)}>
                  <button className="button button-ghost triage-entry" type="button"
                    data-active={queueKey(entry) === activeKey} aria-current={queueKey(entry) === activeKey ? "true" : undefined}
                    disabled={decision.isPending} onClick={() => choose(entry, position)}>
                    <span className="eyebrow">{gateLabel(entry)}</span>
                    <strong>{entry.kind === "approval" ? entry.item.tool_name : entry.item.topic}</strong>
                    <span className="muted">{daemons.find(({ id }) => id === entry.daemonId)?.label ?? entry.daemonId}</span>
                  </button>
                </li>
              ))}
            </ol>
          </aside>
          <article className="panel stack triage-detail" aria-label="Selected gate">
            <header className="panel-header">
              <div>
                <p className="eyebrow">{gateLabel(active)}</p>
                <h2>{active.kind === "approval" ? active.item.tool_name : active.item.topic}</h2>
                {active.kind === "approval" && <Link to="/runs/$runId" params={{ runId: active.item.run_id }}
                  search={daemonSearch(active.daemonId)}>Run {active.item.run_id}</Link>}
              </div>
              {active.kind === "approval" && approvalPatch(active.item) &&
                <button type="button" className="button" aria-pressed={split} onClick={() => setSplit(!split)}>
                  {split ? "Split" : "Unified"} diff
                </button>}
            </header>
            <GateDetails key={activeKey} entry={active} split={split} transport={transport} />
            {canDecide && (
              <div className="cluster">
                <button type="button" className="button button-primary" disabled={decision.isPending}
                  onClick={() => decision.mutate({ entry: active, approved: true })}>Approve</button>
                {active.kind === "memory"
                  ? <button type="button" className="button button-danger" disabled={decision.isPending}
                    onClick={() => decision.mutate({ entry: active, approved: false })}>Reject memory</button>
                  : <button type="button" className="button button-danger" disabled={decision.isPending} onClick={deny}>Deny</button>}
              </div>
            )}
            {note !== undefined && activeKey && (
              <form className="stack" onSubmit={(event) => {
                event.preventDefault();
                if (!decision.isPending && canDecide) decision.mutate({ entry: active, approved: false, note: note.trim() });
              }}>
                <label className="field">Deny with Steering Note…
                  <input ref={denyInput} value={note} onChange={(event) => setDenial({ key: activeKey, note: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setDenial(undefined);
                    }}
                    disabled={decision.isPending} />
                </label>
                <div className="cluster">
                  <button className="button button-danger" disabled={decision.isPending}>Submit denial</button>
                  <button className="button button-ghost" type="button" onClick={() => setDenial(undefined)}>Back</button>
                </div>
              </form>
            )}
            {decision.isError && decision.variables && queueKey(decision.variables.entry) === activeKey &&
              <p role="alert" className="notice">{decision.error.message}</p>}
          </article>
        </div>
      )}
    </section>
  );
}
