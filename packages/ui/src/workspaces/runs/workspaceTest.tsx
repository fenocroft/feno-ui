import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, configure, render } from "@testing-library/react";
import { beforeEach, vi } from "vitest";
import type { UiSseEvent } from "../../api/feno-api-types";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";
import { AppShell } from "../../shell/AppShell";
import type { RunSummary } from "./runData";

configure({ asyncUtilTimeout: 5000 });
beforeEach(() => { vi.stubGlobal("scrollTo", vi.fn()); });

export const local: DaemonConnectionSummary = {
  id: "workstation", label: "Workstation", kind: "local_unix", status: "connected",
  pendingApprovals: 0, activeRuns: 0,
};

export const remote: DaemonConnectionSummary = {
  id: "homelab", label: "Homelab", kind: "remote_ssh", status: "connected",
  pendingApprovals: 0, activeRuns: 0,
};

export function sampleRun(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    id: "demo", agent_id: "reviewer", state: "RUNNING", mode: "readonly", goal_summary: "Review changes",
    trigger_source: "cli", repo_id: "org/app", worktree_branch: "main", worktree_head_sha: "abc123456789def",
    prompt_tokens: 1000, cached_tokens: 750, completion_tokens: 100, step_count: 1,
    created_at: Date.now() - 5800, updated_at: Date.now(), ...overrides,
  };
}

type RequestArgs = Parameters<DaemonTransport["request"]>;

export function mountWorkspace(
  path: string,
  handle: (...args: RequestArgs) => unknown,
  daemons = [local],
) {
  const request = vi.fn(handle);
  let seq = 0;
  const listeners = new Map<string, (seq: number, event: UiSseEvent) => void>();
  const transport: DaemonTransport = {
    listDaemons: async () => daemons,
    request: async <T,>(...args: RequestArgs) => await request(...args) as T,
    subscribeEvents: (daemonId, _seq, onEvent) => {
      listeners.set(daemonId, onEvent);
      return () => { listeners.delete(daemonId); };
    },
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<QueryClientProvider client={client}><AppShell transport={transport} history={history} /></QueryClientProvider>);
  return {
    client, history, request,
    emit: (event: UiSseEvent, daemonId = local.id) => act(() => listeners.get(daemonId)?.(++seq, event)),
  };
}
