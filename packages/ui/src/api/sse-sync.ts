import { useEffect, useRef, useState } from "react";
import { skipToken, useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import type {
  ApprovalItem, ListApprovalsResponse, RunDetailResponse, RunStepDto, UiSseEvent,
} from "./feno-api-types";
import type { DaemonStatus, DaemonTransport } from "./transport";

export interface StepOutput {
  stdout: string;
  stderr: string;
  text: string;
  reasoning: string;
  tool_call: string;
}

const emptyOutput: StepOutput = { stdout: "", stderr: "", text: "", reasoning: "", tool_call: "" };
const outputGcTime = 5 * 60_000;
const maxOutputChars = 64 * 1024;

const stepOutputKey = (daemonId: string, runId: string, stepSeq: number) =>
  [daemonId, "step-output", runId, stepSeq] as const;

export function useStepOutput(daemonId: string, runId: string, stepSeq: number) {
  const { data } = useQuery<StepOutput>({
    queryKey: stepOutputKey(daemonId, runId, stepSeq),
    queryFn: skipToken,
    gcTime: outputGcTime,
    staleTime: Infinity,
  });
  return data ?? emptyOutput;
}

function invalidate(client: QueryClient, daemonId: string, ...resources: string[]) {
  for (const resource of resources) {
    void client.invalidateQueries({ queryKey: [daemonId, resource] });
  }
}

function upsertPending(approvals: ApprovalItem[], approval: ApprovalItem, created: boolean) {
  const remaining = approvals.filter((entry) => entry.id !== approval.id);
  return created && approval.decision.toUpperCase() === "PENDING"
    ? [approval, ...remaining]
    : remaining;
}

function patchSnapshot<T>(client: QueryClient, key: QueryKey, update: (current: T) => T) {
  const pending = client.getQueryCache().find({ queryKey: key, exact: true });
  const inFlight = pending?.state.fetchStatus === "fetching" ? pending.promise : undefined;
  const apply = () => client.setQueryData<T>(key, (current) => current === undefined ? undefined : update(current));
  apply();
  // REST may have taken its snapshot just before this event; merge the event again
  // if that same request replaces the freshly patched cache.
  void inFlight?.then(apply, () => undefined);
}

export const daemonListKey = ["shell", "daemons"] as const;

export function applyDaemonEvent(client: QueryClient, daemonId: string, event: UiSseEvent) {
  switch (event.type) {
    case "approval.created":
    case "approval.decided": {
      const { approval, run_id } = event.data;
      const created = event.type === "approval.created";
      patchSnapshot<ListApprovalsResponse>(client, [daemonId, "approvals"], (current) => ({
        ...current, approvals: upsertPending(current.approvals, approval, created),
      }));
      patchSnapshot<RunDetailResponse>(client, [daemonId, "run", run_id], (current) => ({
        ...current, pending_approvals: upsertPending(current.pending_approvals, approval, created),
      }));
      break;
    }
    case "run.created":
    case "run.updated":
    case "run.finished": {
      const { run_id, state, updated_at } = event.data;
      patchSnapshot<RunDetailResponse>(client, [daemonId, "run", run_id], (current) => ({
        ...current, run: { ...current.run, state, updated_at },
      }));
      invalidate(client, daemonId, "runs");
      void client.invalidateQueries({ queryKey: daemonListKey });
      if (event.type === "run.finished") {
        void client.invalidateQueries({ queryKey: [daemonId, "run-diff", run_id] });
      }
      break;
    }
    case "run.step_delta": {
      const { run_id, step_seq, kind, delta } = event.data;
      if (typeof delta !== "string" || !Object.hasOwn(emptyOutput, kind)) return;
      const channel = kind;
      client.setQueryData<StepOutput>(stepOutputKey(daemonId, run_id, Number(step_seq)), (current = emptyOutput) => ({
        ...current,
        [channel]: (current[channel] + delta).slice(-maxOutputChars),
      }));
      break;
    }
    case "run.step_started": {
      const { run_id, step_seq, kind, created_at } = event.data;
      const step: RunStepDto = {
        run_id, seq: step_seq, kind, created_at, turn: { role: "assistant", blocks: [] },
      };
      patchSnapshot<{ steps: RunStepDto[] }>(client, [daemonId, "run-steps", run_id], (current) => {
        if (current.steps.some((existing) => existing.seq === step.seq)) return current;
        return { steps: [...current.steps, step].sort((a, b) => Number(a.seq) - Number(b.seq)) };
      });
      break;
    }
    case "run.step_completed": {
      const { step, prompt_tokens, cached_tokens, completion_tokens } = event.data;
      patchSnapshot<{ steps: RunStepDto[] }>(client, [daemonId, "run-steps", step.run_id], (current) => ({
        steps: [...current.steps.filter((old) => old.seq !== step.seq), step]
          .sort((a, b) => Number(a.seq) - Number(b.seq)),
      }));
      patchSnapshot<RunDetailResponse>(client, [daemonId, "run", step.run_id], (current) => ({
        ...current,
        cache_hit_ratio: Number(prompt_tokens) > 0 ? Number(cached_tokens) / Number(prompt_tokens) : 0,
        run: {
          ...current.run,
          step_count: Math.max(Number(current.run.step_count), Number(step.seq)),
          prompt_tokens, cached_tokens, completion_tokens,
        },
      }));
      break;
    }
    case "routine.updated":
    case "routine.batch_staged":
      invalidate(client, daemonId, "routines", "routine");
      break;
    case "plugin.health_changed":
      invalidate(client, daemonId, "plugins", "plugin-catalog", "daemon-info");
      break;
    case "memory.quarantined":
      invalidate(client, daemonId, "memory");
      break;
    case "config.updated":
      invalidate(client, daemonId, "config", "agents", "daemon-info", "doctor", "secrets");
      void client.invalidateQueries({ queryKey: daemonListKey });
      break;
    case "resync_required":
      client.setQueriesData({ queryKey: [daemonId, "step-output"] }, emptyOutput);
      void client.invalidateQueries({
        predicate: (query) => query.queryKey[0] === daemonId && query.queryKey[1] !== "step-output",
      });
      void client.invalidateQueries({ queryKey: daemonListKey });
      break;
  }
}

export function startDaemonStream(
  client: QueryClient,
  transport: DaemonTransport,
  daemonId: string,
  onStatus: (status: DaemonStatus) => void,
) {
  client.setQueryDefaults([daemonId, "step-output"], { gcTime: outputGcTime });
  let lastSeq: number | null = null;
  return transport.subscribeEvents(daemonId, lastSeq, (seq, event) => {
    if (event.type !== "resync_required" && lastSeq !== null && seq <= lastSeq) return;
    lastSeq = seq;
    applyDaemonEvent(client, daemonId, event);
  }, (status) => {
    onStatus(status);
    if (status === "connected" && lastSeq === null) {
      // The initial snapshot can miss the hand-off interval, and a reconnect can
      // only replay once the daemon has sent an event ID.
      void client.invalidateQueries({ queryKey: [daemonId] });
    }
  });
}

export function useDaemonStreams(transport: DaemonTransport, daemonIds: string[]) {
  const client = useQueryClient();
  const [statuses, setStatuses] = useState<Record<string, DaemonStatus>>({});
  const subscriptions = useRef(new Map<string, () => void>());
  const selection = JSON.stringify([...daemonIds].sort());
  useEffect(() => {
    const active: string[] = JSON.parse(selection);
    const streams = subscriptions.current;
    for (const [id, unsubscribe] of streams) {
      if (active.includes(id)) continue;
      unsubscribe();
      streams.delete(id);
      setStatuses((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    }
    for (const id of active) {
      if (streams.has(id)) continue;
      streams.set(id, startDaemonStream(client, transport, id, (status) => {
        setStatuses((previous) => previous[id] === status ? previous : { ...previous, [id]: status });
      }));
    }
  }, [client, selection, transport]);
  useEffect(() => {
    const streams = subscriptions.current;
    return () => {
      for (const unsubscribe of streams.values()) unsubscribe();
      streams.clear();
    };
  }, [client, transport]);
  return statuses;
}
