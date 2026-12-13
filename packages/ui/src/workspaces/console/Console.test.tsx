import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { local, mountWorkspace, sampleRun } from "../runs/workspaceTest";

it("launches a typed session, approves its inline gate, and continues the run's thread", async () => {
  const user = userEvent.setup();
  const run = sampleRun({ state: "COMPLETED", mode: "mutating" });
  let approved = false;
  const gate = { id: "gate", run_id: run.id, agent_id: run.agent_id, step_seq: 1, tool_use_id: "tool",
    tool_name: "fs.apply_patch", tool_args: {}, risk_summary: "Review changes", decision: "PENDING", expires_at: Date.now() + 5000 };
  const { request, history } = mountWorkspace("/console", (_daemon, method, path) => {
    if (method === "GET" && path === "/v1/agents") {
      return { agents: [{ id: run.agent_id, model_id: "agent-model", repos: [{ id: "org/app", watch_branches: ["main"] }] }] };
    }
    if (method === "GET" && path === "/v1/skills?agent=reviewer") {
      return [{ manifest: { name: "review", description: "Review changes", allowed_modes: ["readonly", "mutating"] } }];
    }
    if (method === "GET" && path === "/v1/runs?limit=20") return { runs: [] };
    if (method === "GET" && path === "/v1/approvals") return { approvals: [] };
    if (method === "POST" && path === "/v1/runs") return { run_id: "demo" };
    if (method === "GET" && path === "/v1/runs/demo") {
      return { run, goal: "Inspect the changes", cache_hit_ratio: 0.75, pending_approvals: approved ? [] : [gate] };
    }
    if (method === "GET" && path === "/v1/runs/demo/steps") {
      return { steps: [{ run_id: run.id, seq: 1, kind: "MODEL_TURN", created_at: Date.now(),
        turn: { role: "assistant", blocks: [{ type: "text", text: "Here is my analysis." }] } }] };
    }
    if (method === "GET" && path === "/v1/runs/demo/diff") return { run_id: run.id, patch: "", files: [] };
    if (method === "POST" && path === "/v1/approvals/gate/decide") {
      approved = true;
      return { approval_id: gate.id, run_id: run.id, decision: "APPROVED", run_state: "QUEUED" };
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });

  await user.selectOptions(await screen.findByLabelText("Mode"), "mutating");
  await user.click(await screen.findByRole("button", { name: /^review$/ }));
  await user.selectOptions(screen.getByLabelText("Branch or ref"), "main");
  await user.type(screen.getByRole("textbox", { name: "Prompt" }), "Inspect the changes");
  await user.click(screen.getByRole("button", { name: "Launch run" }));
  expect(await screen.findByText("Here is my analysis.")).toBeInTheDocument();
  expect(history.location.search).toContain("id=demo");
  expect(request).toHaveBeenCalledWith(local.id, "POST", "/v1/runs", {
    agent_id: "reviewer", goal: "Inspect the changes", mode: "mutating",
    repo_id: "org/app", branch_or_ref: "main", preload_skills: ["review"],
  });

  const banner = screen.getByRole("article", { name: "House-rule approval" });
  await user.click(within(banner).getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(banner).not.toBeInTheDocument());
  expect(request).toHaveBeenCalledWith(local.id, "POST", "/v1/approvals/gate/decide", { approved: true });
  await user.type(screen.getByRole("textbox", { name: "Prompt" }), "Check one more file");
  await user.click(screen.getByRole("button", { name: "Continue session" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(local.id, "POST", "/v1/runs", expect.objectContaining({
    goal: "Check one more file", parent_thread_run_id: run.id,
  })));
});
