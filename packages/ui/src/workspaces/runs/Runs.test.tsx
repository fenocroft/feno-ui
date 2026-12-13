import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { UiSseEvent } from "../../api/feno-api-types";
import { local, mountWorkspace, sampleRun } from "./workspaceTest";

it("sse_query_cache_sync_test: updates the approval badge and streaming log without refetching until resync", async () => {
  const run = sampleRun();
  const { request, emit, client } = mountWorkspace("/runs/demo", (_daemon, method, path) => {
    if (method === "GET" && path === "/v1/runs/demo") return { run, cache_hit_ratio: 0.75, pending_approvals: [] };
    if (method === "GET" && path === "/v1/runs/demo/steps") return { steps: [] };
    if (method === "GET" && path === "/v1/approvals") return { approvals: [] };
    throw new Error(`Unexpected ${method} ${path}`);
  });
  expect(await screen.findByText("No steps recorded yet.")).toBeInTheDocument();
  expect(await screen.findByText("75.0%")).toBeVisible();
  emit({ type: "run.step_started", data: {
    run_id: run.id, agent_id: run.agent_id, step_seq: 1, kind: "TOOL_CALL", created_at: Date.now(),
  } });
  expect(await screen.findByText("Tool execution")).toBeInTheDocument();
  const gate = { id: "pending", run_id: run.id, agent_id: run.agent_id, step_seq: 1, tool_use_id: "tool",
    tool_name: "fs.apply_patch", tool_args: {}, risk_summary: "Review changes", decision: "PENDING", expires_at: Date.now() + 5000 };
  const approval = { run_id: run.id, agent_id: run.agent_id, approval: gate };
  emit({ type: "approval.created", data: approval });
  const nav = within(screen.getByRole("navigation", { name: "Workspaces" }));
  expect(await nav.findByLabelText("1 pending approvals")).toBeInTheDocument();
  const delta = { run_id: run.id, agent_id: run.agent_id, step_seq: 1, kind: "stdout" };
  emit({ type: "run.step_delta", data: { ...delta, delta: "first line\n" } } as UiSseEvent);
  emit({ type: "run.step_delta", data: { ...delta, delta: "second line" } } as UiSseEvent);
  expect(await screen.findByRole("log", { name: "stdout" })).toHaveTextContent("first line second line");
  emit({ type: "approval.decided", data: { ...approval, approval: { ...gate, decision: "DENIED" } } });
  expect(await nav.findByLabelText("0 pending approvals")).toBeInTheDocument();
  expect(request.mock.calls.filter(([, , path]) => path === "/v1/runs/demo/steps")).toHaveLength(1);

  const invalidate = vi.spyOn(client, "invalidateQueries");
  client.setQueryData(["different-daemon", "run", "demo"], run);
  emit({ type: "resync_required", data: {} });
  await waitFor(() => {
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ predicate: expect.any(Function) }));
    expect(request.mock.calls.filter(([, , path]) => path === "/v1/runs/demo/steps")).toHaveLength(2);
  });
  expect(client.getQueryState(["different-daemon", "run", "demo"])?.isInvalidated).toBe(false);
});

it("filters the ledger and steers a sleeping run through its detail page", async () => {
  let run = sampleRun({ state: "SLEEPING", trigger_source: "mcp_event" });
  const user = userEvent.setup();
  const { request } = mountWorkspace("/runs", (_daemon, method, path) => {
    if (method === "GET" && path.startsWith("/v1/runs?")) return { runs: [run] };
    if (method === "GET" && path === "/v1/runs") return { runs: [run, sampleRun({ id: "other", goal_summary: "Manual launch" })] };
    if (method === "GET" && path === "/v1/runs/demo") return { run, cache_hit_ratio: 0.75, pending_approvals: [] };
    if (method === "GET" && path === "/v1/runs/demo/steps") return { steps: [] };
    if (method === "GET" && path === "/v1/agents") return { agents: [{ id: run.agent_id, repos: [] }] };
    if (method === "GET" && path === "/v1/approvals") return { approvals: [] };
    if (method === "POST" && path === "/v1/runs/demo/steer") return { steering_id: "new", run_state: "QUEUED" };
    if (method === "POST" && path === "/v1/runs/demo/cancel") {
      run = { ...run, state: "CANCELLED" };
      return { run_id: run.id, state: run.state };
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });
  expect(await screen.findByText("Manual launch")).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Trigger origin"), "MCP Event");
  expect(screen.queryByText("Manual launch")).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("State"), "SLEEPING");
  await user.click(await screen.findByRole("link", { name: "Review changes" }));
  const input = await screen.findByRole("textbox", { name: /Send Steering Note/ });
  await user.type(input, "Check the latest CI run");
  await user.click(screen.getByRole("button", { name: "Send note" }));
  expect(await screen.findByText("Steering note queued.")).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith(local.id, "GET", "/v1/runs?state=SLEEPING");
  expect(request).toHaveBeenCalledWith(local.id, "POST", "/v1/runs/demo/steer", { author: "ui", message: "Check the latest CI run" });
  await user.click(screen.getByRole("button", { name: "Cancel Run" }));
  await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  expect(await screen.findByText("CANCELLED")).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith(local.id, "POST", "/v1/runs/demo/cancel", undefined);
});
