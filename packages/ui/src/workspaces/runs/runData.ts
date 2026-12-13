import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ContentBlock, ListAgentsResponse, ListRunStepsResponse, ListRunsResponse, RunDetailResponse,
  RunDiffResponse, RunMode, RunStepDto, RunSummary as WireRunSummary,
} from "../../api/feno-api-types";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";

export type WorkspaceProps = {
  daemonId: string;
  transport: DaemonTransport;
  daemons: DaemonConnectionSummary[];
  runId?: string;
};

export type Mode = RunMode;
export type RunSummary = WireRunSummary & {
  trigger_source?: string;
  trigger_origin?: string;
  worktree_ref?: string;
  created_at?: number;
  provenance_trust?: "trusted" | "untrusted";
};

export type RunDetail = RunDetailResponse & {
  run: RunSummary;
  goal?: string;
  parent_thread_run_id?: string;
};

export type Block = ContentBlock;
export type RunStep = RunStepDto;
export type RunList = Omit<ListRunsResponse, "runs"> & { runs: RunSummary[] };
export type RunDiff = RunDiffResponse;

const activeStates = new Set(["QUEUED", "RUNNING", "WAITING_APPROVAL", "SLEEPING"]);
export const isActive = (state: string) => activeStates.has(state);
export const runPath = (runId: string) => `/v1/runs/${encodeURIComponent(runId)}`;
export const daemonSearch = (daemonId: string) => ({ daemon: daemonId });

export function useAgents(transport: DaemonTransport, daemonId: string) {
  return useQuery({
    queryKey: [daemonId, "agents"],
    queryFn: () => transport.request<ListAgentsResponse>(daemonId, "GET", "/v1/agents"),
  });
}

export function useRun(transport: DaemonTransport, daemonId: string, runId: string) {
  return useQuery({
    queryKey: [daemonId, "run", runId],
    queryFn: () => transport.request<RunDetail>(daemonId, "GET", runPath(runId)),
  });
}

export function useRunSteps(transport: DaemonTransport, daemonId: string, runId: string) {
  return useQuery({
    queryKey: [daemonId, "run-steps", runId],
    queryFn: () => transport.request<ListRunStepsResponse>(daemonId, "GET", `${runPath(runId)}/steps`),
  });
}

export function useRunDiff(
  transport: DaemonTransport, daemonId: string, runId: string, enabled: boolean, toolRevision?: number,
) {
  const client = useQueryClient();
  const lastRevision = useRef(toolRevision);
  useEffect(() => {
    if (lastRevision.current !== toolRevision && toolRevision !== undefined) {
      void client.invalidateQueries({ queryKey: [daemonId, "run-diff", runId] });
    }
    lastRevision.current = toolRevision;
  }, [client, daemonId, runId, toolRevision]);
  return useQuery({
    queryKey: [daemonId, "run-diff", runId],
    queryFn: () => transport.request<RunDiff>(daemonId, "GET", `${runPath(runId)}/diff`),
    enabled,
  });
}

export function latestToolRevision(steps: RunStep[] = []) {
  return steps.reduce<number | undefined>((latest, step) => (
    step.kind === "TOOL_RESULT" || step.turn.blocks.some((block) => block.type === "tool_result")
      ? Math.max(latest ?? 0, step.seq)
      : latest
  ), undefined);
}

export function useRunControl(transport: DaemonTransport, daemonId: string, runId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: { type: "steer"; message: string } | { type: "cancel" }) =>
      transport.request(
        daemonId,
        "POST",
        `${runPath(runId)}/${action.type}`,
        action.type === "steer" ? { author: "ui", message: action.message } : undefined,
      ),
    onSuccess: async (_, action) => {
      await client.invalidateQueries({ queryKey: [daemonId, "run", runId] });
      if (action.type === "cancel") {
        await client.invalidateQueries({ queryKey: [daemonId, "runs"] });
      }
    },
  });
}

export function duration(ms: number) {
  if (ms < 1000) return `${Math.max(0, ms)} ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
