import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ApprovalItem, UiSseEvent } from "../api/feno-api-types";
import { useStepOutput } from "../api/sse-sync";
import type { DaemonTransport } from "../api/transport";
import { AppShell } from "./AppShell";

vi.mock("../workspaces/runs/Runs", () => ({
  default: ({ daemonId, runId }: { daemonId: string; runId: string }) => {
    const output = useStepOutput(daemonId, runId, 3);
    return <pre aria-label="Live step log">{output.stdout}</pre>;
  },
}));
vi.mock("../workspaces/approvals/Approvals", () => ({
  default: () => <h1>Approval inbox</h1>,
}));

function mockTransport() {
  type Handler = (seq: number, event: UiSseEvent) => void;
  const handlers = new Map<string, Handler>();
  const unsubscribe = vi.fn();
  const listDaemons = vi.fn<DaemonTransport["listDaemons"]>().mockResolvedValue([
    { id: "first", label: "Workshop", kind: "local_unix", status: "connected", pendingApprovals: 0, activeRuns: 1 },
    { id: "second", label: "Homelab", kind: "remote_https", status: "connected", pendingApprovals: 0, activeRuns: 0 },
  ]);
  const transport: DaemonTransport = {
    listDaemons,
    request: vi.fn(async () => ({ approvals: [] })) as unknown as DaemonTransport["request"],
    subscribeEvents: vi.fn((id, _, onEvent, onStatus) => {
      handlers.set(id, onEvent);
      onStatus("connected");
      return () => { unsubscribe(id); handlers.delete(id); };
    }),
  };
  const emit = (id: string, seq: number, event: UiSseEvent) => {
    const handler = handlers.get(id);
    if (!handler) throw new Error(`No active stream for ${id}`);
    act(() => handler(seq, event));
  };
  return { transport, emit, unsubscribe };
}

const approval: ApprovalItem = {
  id: "approval", run_id: "run", step_seq: 3, tool_use_id: "tool",
  tool_name: "fs.apply_patch", tool_args: {}, risk_summary: "Patch workspace",
  decision: "PENDING", expires_at: Date.now() + 10_000,
};

describe("AppShell", () => {
  it("hydrates badges and live logs from one stream per daemon and resyncs only the affected daemon", async () => {
    const { transport, emit, unsubscribe } = mockTransport();
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    client.setQueryData(["first", "routines"], []);
    client.setQueryData(["second", "routines"], []);
    const history = createMemoryHistory({ initialEntries: ["/runs/run?daemon=first"] });
    const view = render(
      <QueryClientProvider client={client}><AppShell transport={transport} history={history} /></QueryClientProvider>,
    );
    await screen.findByLabelText("Live step log");
    await waitFor(() => expect(client.getQueryData(["first", "approvals"])).toEqual({ approvals: [] }));
    expect(transport.subscribeEvents).toHaveBeenCalledTimes(2);
    const nav = within(screen.getByRole("navigation", { name: "Workspaces" }));
    expect(nav.getByLabelText("0 pending approvals")).toBeInTheDocument();

    emit("first", 15, { type: "approval.created", data: { agent_id: "agent", run_id: "run", approval } });
    await nav.findByLabelText("1 pending approvals");
    expect(client.getQueryData(["second", "approvals"])).toEqual({ approvals: [] });

    const line = (delta: string): UiSseEvent => ({
      type: "run.step_delta",
      data: { run_id: "run", agent_id: "agent", step_seq: 3, kind: "stdout", delta },
    });
    const requestsBeforeDelta = vi.mocked(transport.request).mock.calls.length;
    emit("first", 16, line("compiling "));
    emit("first", 17, line("done"));
    emit("first", 17, line("duplicate"));
    emit("second", 17, line("another daemon"));
    await waitFor(() => expect(screen.getByLabelText("Live step log")).toHaveTextContent("compiling done"));
    expect(vi.mocked(transport.request).mock.calls).toHaveLength(requestsBeforeDelta);

    emit("first", 18, { type: "approval.decided", data: {
      agent_id: "agent", run_id: "run", approval: { ...approval, decision: "DENIED" },
    } });
    await nav.findByLabelText("0 pending approvals");

    invalidate.mockClear();
    client.setQueryData(["first", "routines"], ["first"]);
    client.setQueryData(["second", "routines"], ["second"]);
    emit("first", 30, { type: "resync_required", data: {} });
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ predicate: expect.any(Function) }));
    expect(client.getQueryState(["first", "routines"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["second", "routines"])?.isInvalidated).toBe(false);
    expect(transport.subscribeEvents).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(unsubscribe.mock.calls).toEqual([["first"], ["second"]]);
  });

  it("keeps the daemon scope when using the keyboard command palette and opens the unified inbox", async () => {
    const user = userEvent.setup();
    const { transport } = mockTransport();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const history = createMemoryHistory({ initialEntries: ["/runs/run?daemon=second"] });
    render(<QueryClientProvider client={client}><AppShell transport={transport} history={history} /></QueryClientProvider>);
    await screen.findByLabelText("Live step log");
    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("textbox", { name: "Search workspaces" });
    await user.type(search, "approval{Enter}");
    await screen.findByRole("heading", { name: "Approval inbox" });
    expect(history.location.href).toBe("/approvals?daemon=second");
    await user.click(screen.getByRole("button", { name: /Unified inbox/ }));
    await waitFor(() => expect(history.location.href).toBe("/approvals?daemon=all"));
  });
});
