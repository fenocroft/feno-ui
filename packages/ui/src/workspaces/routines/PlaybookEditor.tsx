import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import type {
  FireRoutineRequest, FireRoutineResponse, JsonValue, RecentEventsResponse, RoutineDetailResponse,
  RoutineFileResponse, RoutinePreviewRequest, RoutinePreviewResponse, SaveRoutineFileRequest,
} from "../../api/feno-api-types";
import { DaemonRequestError } from "../../api/transport";
import { studioQuery, type StudioConnection } from "../skills/studioApi";
import type { StudioEditorProps } from "../skills/StudioEditor";
import { routineFileQuery, routinePath } from "./routineApi";

const Editor = lazy(() => import("../skills/StudioEditor"));
const frontmatterPattern = /^(\uFEFF?\+\+\+[ \t]*\r?\n)([\s\S]*?)(^\+\+\+[ \t]*(?:\r?\n|$))([\s\S]*)/m;

function CodeField(props: StudioEditorProps) {
  return (
    <Suspense fallback={<p role="status">Loading editor…</p>}>
      <Editor {...props} />
    </Suspense>
  );
}

function PlaybookSource({ raw, onChange }: { raw: string; onChange: (raw: string) => void }) {
  const [fullSource, setFullSource] = useState(false);
  const sections = frontmatterPattern.exec(raw);
  const [, opening, header, closing, body] = sections?.index === 0 ? sections : [];
  const split = opening !== undefined && header !== undefined && closing !== undefined && body !== undefined;
  return (
    <div className="stack">
      <div className="cluster">
        <h3>Playbook source</h3>
        <button className="button button-ghost" aria-pressed={fullSource || !split} disabled={!split}
          onClick={() => setFullSource((previous) => !previous)}>
          {fullSource || !split ? "Show structured editor" : "Show full source"}
        </button>
      </div>
      {!fullSource && split ? <>
        <section className="stack">
          <h4>TOML frontmatter</h4>
          <CodeField key="frontmatter" label="TOML frontmatter editor" language="toml" minHeight="12rem"
            value={header.replace(/\r?\n$/, "")}
            onChange={(text) => onChange(`${opening}${text}${text ? (opening.endsWith("\r\n") ? "\r\n" : "\n") : ""}${closing}${body}`)} />
        </section>
        <section className="stack">
          <h4>Markdown prompt</h4>
          <CodeField key="markdown" label="Markdown prompt editor" language="markdown" minHeight="12rem" value={body}
            onChange={(text) => onChange(`${opening}${header}${closing}${closing.endsWith("\n") || !text ? "" : "\n"}${text}`)} />
        </section>
      </> : <CodeField key="source" label="Full playbook editor" language="markdown" value={raw} onChange={onChange} />}
    </div>
  );
}

function parseMockEvent(raw: string): { mockEvent?: JsonValue; error?: string } {
  if (!raw.trim()) return {};
  try {
    const value: JsonValue = JSON.parse(raw);
    return value === null ? { error: "Use a JSON value other than null, or leave the input blank." } : { mockEvent: value };
  } catch {
    return { error: "Enter valid mock event JSON." };
  }
}

function PredicateTester({
  connection, routine, raw, dirty,
}: { connection: StudioConnection; routine: RoutineDetailResponse; raw?: string; dirty: boolean }) {
  const { daemonId, transport } = connection;
  const [selectedEvent, setSelectedEvent] = useState("");
  const [mockJson, setMockJson] = useState("");
  const historical = selectedEvent !== "";
  const recentParams = new URLSearchParams({ agent_id: routine.summary.agent_id, limit: "30" });
  const recentEvents = useQuery(studioQuery<RecentEventsResponse>(
    connection, `/v1/events/recent?${recentParams}`, "events", "recent", routine.summary.agent_id,
  ));
  const event = recentEvents.data?.events.find((entry) => entry.id === selectedEvent);
  const parsed = historical
    ? (event ? { mockEvent: event.payload } : { error: "Choose an available historical event." })
    : parseMockEvent(mockJson);
  const mockEvent = parsed.mockEvent;
  const eventError = parsed.error;
  const eventKey = JSON.stringify(mockEvent);
  const previewRequest: RoutinePreviewRequest | undefined = raw === undefined ? undefined : {
    raw_markdown: raw,
    ...(mockEvent !== undefined && { mock_event: mockEvent }),
  };
  const previewBody = previewRequest && JSON.stringify(previewRequest);
  const [debouncedBody, setDebouncedBody] = useState(previewBody);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedBody(previewBody), 300);
    return () => window.clearTimeout(timer);
  }, [previewBody]);
  const preview = useQuery({
    queryKey: [daemonId, "routines", "preview", routine.summary.id, debouncedBody],
    queryFn: () => transport.request<RoutinePreviewResponse>(
      daemonId, "POST", "/v1/routines/preview", previewRequest,
    ),
    enabled: debouncedBody !== undefined && debouncedBody === previewBody,
    retry: false,
    gcTime: 0,
  });
  const dryRun = useMutation({
    mutationFn: ({ payload }: { payload: JsonValue | undefined; eventKey: string | undefined }) => {
      const body: FireRoutineRequest = {
        dry_run: true, ...(payload !== undefined && { mock_event: payload }),
      };
      return transport.request<FireRoutineResponse>(daemonId, "POST", `${routinePath(routine.summary.id)}/fire`, body);
    },
  });
  const currentPreview = debouncedBody === previewBody ? preview.data : undefined;
  const currentDryRun = dryRun.variables?.eventKey === eventKey && !eventError ? dryRun.data : undefined;
  return (
    <>
      <section className="stack" aria-label="Cron and timezone preview">
        <h3>Cron &amp; timezone preview</h3>
        {raw !== undefined ? (
          <>
            <p className="muted">Next five fire times, in UTC.</p>
            {(!currentPreview && (preview.isFetching || previewBody !== debouncedBody)) && (
              <p className="muted" role="status">Calculating next fires…</p>
            )}
            {preview.error && previewBody === debouncedBody && <p className="notice" role="alert">{preview.error.message}</p>}
            {currentPreview && (currentPreview.valid ? (
              currentPreview.next_5_fires_iso.length ? (
                <ol className="mono">
                  {currentPreview.next_5_fires_iso.map((time) => <li key={time}><time dateTime={time}>{time}</time></li>)}
                </ol>
              ) : <p className="muted">No upcoming cron fires.</p>
            ) : <ul className="notice" role="alert">{currentPreview.errors.map((error) => <li key={error}>{error}</li>)}</ul>)}
          </>
        ) : <p className="muted">Cron preview is available for source-backed playbooks.</p>}
      </section>
      <section className="stack" aria-label="Predicate filter tester">
        <h3>Predicate filter tester</h3>
        <label className="field">Historical event
          <select value={selectedEvent} onChange={(change) => setSelectedEvent(change.target.value)}>
            <option value="">Use mock JSON (or no event)</option>
            {recentEvents.data?.events.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.source} · {new Date(entry.received_at).toLocaleString()} · {entry.id}
              </option>
            ))}
          </select>
        </label>
        {recentEvents.isPending && <p className="muted" role="status">Loading historical events…</p>}
        {recentEvents.error && <p className="muted">Historical events unavailable: {recentEvents.error.message}</p>}
        {historical ? <pre className="studio-output">{JSON.stringify(event?.payload, null, 2)}</pre> : (
          <label className="field">Mock event JSON
            <textarea className="mono" value={mockJson} rows={5} onChange={(change) => setMockJson(change.target.value)} />
          </label>
        )}
        {eventError && <p className="notice" role="alert">{eventError}</p>}
        {!eventError && currentPreview?.predicate_matches != null && <p role="status">
          Draft predicates: {currentPreview.predicate_matches ? "matched" : "did not match"}
        </p>}
        <button className="button" disabled={dirty || !!eventError || dryRun.isPending}
          onClick={() => dryRun.mutate({ payload: mockEvent, eventKey })}>
          {dryRun.isPending ? "Testing…" : "Dry run & preview prompt"}
        </button>
        {dirty && <p className="muted">Save the playbook to preview its rendered prompt.</p>}
        {dryRun.error && <p className="notice" role="alert">{dryRun.error.message}</p>}
        {currentDryRun && !dirty && (
          <div className="stack" role="status">
            <div className="cluster">
              <span className={`badge ${currentDryRun.predicates_matched ? "badge-ok" : "badge-warn"}`}>
                {currentDryRun.predicates_matched ? "Predicates matched" : "Predicates did not match"}
              </span>
              <span className="muted">Partition: {currentDryRun.partition_key}</span>
            </div>
            <h4>Rendered prompt</h4>
            <pre className="studio-output">{currentDryRun.rendered_prompt}</pre>
          </div>
        )}
      </section>
    </>
  );
}

function PlaybookDetail({ routine, file, ...connection }: StudioConnection & { routine: RoutineDetailResponse; file?: RoutineFileResponse }) {
  const { daemonId, transport } = connection;
  const client = useQueryClient();
  const [draft, setDraft] = useState<string>();
  const raw = draft ?? file?.raw_markdown;
  const baseline = file?.raw_markdown;
  const dirty = raw !== baseline;
  const save = useMutation({
    mutationFn: (markdown: string) => {
      const body: SaveRoutineFileRequest = { raw_markdown: markdown };
      return transport.request<RoutineFileResponse>(daemonId, "PUT", `${routinePath(routine.summary.id)}/file`, body);
    },
    onSuccess: async (result, submitted) => {
      client.setQueryData([daemonId, "routines", "file", routine.summary.id], result);
      setDraft((previous) => previous === submitted ? undefined : previous);
      await Promise.all([
        client.invalidateQueries({ queryKey: [daemonId, "routines", "list"] }),
        client.invalidateQueries({ queryKey: [daemonId, "routines", "detail", routine.summary.id] }),
      ]);
    },
  });
  return (
    <div className="studio-layout">
      <section className="panel stack" aria-label="Playbook editor">
        <h2>{routine.summary.name}</h2>
        {raw !== undefined ? <>
          <PlaybookSource raw={raw} onChange={setDraft} />
          <button className="button button-primary" disabled={!dirty || save.isPending}
            onClick={() => save.mutate(raw)}>{save.isPending ? "Saving…" : "Save playbook"}</button>
          {save.error && <p className="notice" role="alert">{save.error.message}</p>}
          {save.isSuccess && !dirty && <p role="status">Playbook saved.</p>}
        </> : (
          <section className="stack">
            <p className="muted">This routine has no editable playbook file.</p>
            <h3>Prompt template</h3>
            <pre className="studio-output">{routine.prompt_template}</pre>
          </section>
        )}
      </section>
      <aside className="panel stack" aria-label="Live inspector">
        <h2>Live inspector</h2>
        <PredicateTester key={`${routine.summary.id}/${baseline ?? ""}`} connection={connection} routine={routine} raw={raw} dirty={dirty} />
        <details>
          <summary>Configured triggers and predicates</summary>
          <pre className="studio-output">{JSON.stringify({ triggers: routine.triggers, predicates: routine.filter.predicates }, null, 2)}</pre>
        </details>
        <details open>
          <summary>Cursor watermark (cursor_json)</summary>
          <pre className="studio-output">{routine.cursor == null ? "No cursor recorded." : JSON.stringify(routine.cursor, null, 2)}</pre>
        </details>
        <details>
          <summary>Partition activity · {routine.summary.pending_batch_count} pending</summary>
          {!!routine.pending_batches?.length && <>
            <h3>Next batches</h3>
            <ul>
              {routine.pending_batches.map((batch) => (
                <li key={batch.partition_key}><code>{batch.partition_key}</code> · {batch.event_count} events
                  {" · "}due {new Date(batch.fire_after_at).toLocaleString()}</li>
              ))}
            </ul>
            {routine.summary.pending_batch_count > routine.pending_batches.length &&
              <p className="muted">Showing the next {routine.pending_batches.length} partitions.</p>}
            <h3>Recent runs</h3>
          </>}
          {routine.recent_runs.length ? (
            <ul>
              {routine.recent_runs.map((run) => (
                <li key={run.run_id}><code>{run.partition_key}</code> · {run.state ?? run.trigger_summary}</li>
              ))}
            </ul>
          ) : <p className="muted">No partition runs recorded.</p>}
        </details>
      </aside>
    </div>
  );
}

export default function PlaybookEditor({ id, ...connection }: StudioConnection & { id: string }) {
  const routine = useQuery(studioQuery<RoutineDetailResponse>(connection, routinePath(id), "routines", "detail", id));
  const file = useQuery({
    ...routineFileQuery(connection, id),
    enabled: !!routine.data && routine.data.summary.origin === "file",
    retry: false,
  });
  if (routine.isPending || (routine.data?.summary.origin === "file" && file.isPending)) {
    return <p role="status">Loading playbook…</p>;
  }
  if (routine.error) return <p className="notice" role="alert">{routine.error.message}</p>;
  if (!routine.data) return null;
  const missingFile = file.error instanceof DaemonRequestError && [404, 405, 409].includes(file.error.status ?? 0);
  return (
    <div className="stack">
      {file.error && !missingFile && <p className="notice" role="alert">{file.error.message}</p>}
      <PlaybookDetail {...connection} routine={routine.data} file={file.data} />
    </div>
  );
}
