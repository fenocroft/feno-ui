import * as Tabs from "@radix-ui/react-tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { FireRoutineResponse, ListRoutinesResponse, RoutineMutationResponse } from "../../api/feno-api-types";
import { studioQuery, type StudioConnection, type StudioProps } from "../skills/studioApi";
import "../skills/studio.css";
import BlueprintGallery from "./BlueprintGallery";
import PlaybookEditor from "./PlaybookEditor";
import { routinePath } from "./routineApi";

function countdown(timestamp: number, now: number) {
  const seconds = Math.max(0, Math.ceil((timestamp - now) / 1000));
  if (!seconds) return "Due now";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  if (days) return `in ${days}d ${hours}h`;
  if (hours) return `in ${hours}h ${minutes}m`;
  if (minutes) return `in ${minutes}m ${seconds % 60}s`;
  return `in ${seconds}s`;
}

function Timestamp({ ms }: { ms: number }) {
  const date = new Date(ms);
  return <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>;
}

function ActiveRoutines({ selected, onSelect, ...connection }: StudioConnection & {
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { daemonId, transport } = connection;
  const client = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const routines = useQuery(studioQuery<ListRoutinesResponse>(connection, "/v1/routines", "routines", "list"));
  const hasUpcoming = (routines.data?.routines ?? []).some((routine) => routine.next_fire_at != null);
  useEffect(() => {
    if (!hasUpcoming) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasUpcoming]);
  const change = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "pause" | "resume" | "fire" }) =>
      transport.request<FireRoutineResponse | RoutineMutationResponse>(daemonId, "POST", `${routinePath(id)}/${action}`,
        action === "fire" ? { dry_run: false } : undefined),
    onSuccess: async (_response, { id }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: [daemonId, "routines", "list"] }),
        client.invalidateQueries({ queryKey: [daemonId, "routines", "detail", id] }),
      ]);
    },
  });
  const records = routines.data?.routines ?? [];
  return (
    <section className="stack" aria-label="Active routines">
      {routines.isPending && <p role="status">Loading routines…</p>}
      {routines.error && <p className="notice" role="alert">{routines.error.message}</p>}
      {change.error && <p className="notice" role="alert">{change.error.message}</p>}
      {change.data && <p className="notice" role="status">
        {change.variables?.id}: {"status" in change.data ? change.data.status
          : change.data.run_id ? `queued run ${change.data.run_id}` : "no run was queued"}.
      </p>}
      {routines.isSuccess && !records.length && !selected && <p className="empty-state">No routines yet. Instantiate a blueprint to get started.</p>}
      {!!records.length && (
        <div className="panel studio-table-wrap" tabIndex={0} role="region" aria-label="Routine status table">
          <table className="data-table">
            <thead>
              <tr><th scope="col">Routine</th><th scope="col">State</th><th scope="col">Next fire</th>
                <th scope="col">Last success</th><th scope="col">Partition batches</th><th scope="col">Controls</th></tr>
            </thead>
            <tbody>
              {records.map((row) => {
                const state = row.status.toUpperCase();
                const active = state === "ACTIVE";
                const canResume = state === "PAUSED" || state === "ERROR";
                return (
                  <tr key={row.id}>
                    <th scope="row">
                      <button className="button button-ghost" data-active={selected === row.id} aria-pressed={selected === row.id}
                        onClick={() => onSelect(row.id)}>{row.name}</button>
                      <p className="muted">{row.agent_id} · {row.mode}</p>
                    </th>
                    <td>
                      <span className={`badge ${active ? "badge-ok" : state === "ERROR" ? "badge-danger" : "badge-warn"}`}>{row.status}</span>
                      {row.last_error && <p className="muted">{row.last_error}</p>}
                    </td>
                    <td>{row.next_fire_at == null ? "—" : <>
                      <span className="mono">{countdown(row.next_fire_at, now)}</span>
                      <p className="muted"><Timestamp ms={row.next_fire_at} /></p>
                    </>}</td>
                    <td>{row.last_success_at == null ? "—" : <Timestamp ms={row.last_success_at} />}</td>
                    <td>{row.pending_batch_count}</td>
                    <td>
                      <div className="cluster">
                        <button className="button" disabled={change.isPending || (!active && !canResume)}
                          aria-label={`${active ? "Pause" : "Resume"} ${row.name}`}
                          onClick={() => change.mutate({ id: row.id, action: active ? "pause" : "resume" })}>
                          {active ? "Pause" : "Resume"}
                        </button>
                        <button className="button button-primary" disabled={change.isPending || state === "PENDING_APPROVAL"}
                          aria-label={`Fire Now: ${row.name}`}
                          onClick={() => change.mutate({ id: row.id, action: "fire" })}>Fire Now</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {selected ? <PlaybookEditor {...connection} key={selected} id={selected} /> : (
        !!records.length && <p className="empty-state">Select a routine to open its playbook and inspect its schedule, predicates, and cursor.</p>
      )}
    </section>
  );
}

function RoutineStudio(connection: StudioConnection) {
  const [tab, setTab] = useState("gallery");
  const [selected, setSelected] = useState("");
  return (
    <div className="workspace">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">Automation</p>
          <h1>Playbook &amp; Routine Studio</h1>
          <p className="muted">Configure blueprint instances and inspect scheduled or event-driven routines.</p>
        </div>
      </header>
      <Tabs.Root value={tab} onValueChange={setTab} className="stack">
        <Tabs.List className="tabs studio-tabs" aria-label="Playbook & Routine Studio">
          <Tabs.Trigger className="button button-ghost" value="gallery" data-active={tab === "gallery"}>Blueprint Gallery</Tabs.Trigger>
          <Tabs.Trigger className="button button-ghost" value="active" data-active={tab === "active"}>Active Routines &amp; Editor</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="gallery">
          <BlueprintGallery {...connection} onInstantiated={(id) => {
            setSelected(id);
            setTab("active");
          }} />
        </Tabs.Content>
        <Tabs.Content value="active"><ActiveRoutines {...connection} selected={selected} onSelect={setSelected} /></Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

export default function Routines({ daemonId, transport }: StudioProps) {
  return <RoutineStudio key={daemonId} daemonId={daemonId} transport={transport} />;
}
