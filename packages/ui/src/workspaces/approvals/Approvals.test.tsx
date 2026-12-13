import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, it, vi } from "vitest";
import { local, mountWorkspace, remote } from "../runs/workspaceTest";
import type { Approval } from "./approvalData";

beforeAll(() => {
  if (!CSSStyleSheet.prototype.replaceSync) CSSStyleSheet.prototype.replaceSync = () => {};
  if (!globalThis.ResizeObserver) vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

const patch = (name: string) => [
  `diff --git a/${name} b/${name}`, `--- a/${name}`, `+++ b/${name}`,
  "@@ -1 +1 @@", "-old", "+new", "",
].join("\n");

function approval(id: string, risk: string): Approval {
  return {
    id, run_id: `run-${id}`, agent_id: "reviewer", step_seq: 1, tool_use_id: id,
    tool_name: "fs.apply_patch", tool_args: {}, risk_summary: risk, decision: "PENDING",
    expires_at: Date.now() + 10_000, diff_preview: patch(`${id}-first.txt`) + patch(`${id}-second.txt`),
  };
}

it("approval_inbox_keyboard_and_diff_test: renders both file hunks and denies the selected daemon's gate", async () => {
  const user = userEvent.setup();
  const first = approval("first", "First change");
  const second = approval("second", "Second change");
  let denied = false;
  const { request } = mountWorkspace("/approvals?daemon=all", (daemon, method, path) => {
    if (method === "GET" && path === "/v1/approvals") {
      return { approvals: daemon === local.id ? [first] : denied ? [] : [second] };
    }
    if (method === "GET" && path === "/v1/memory?quarantined=true") return [];
    if (method === "POST" && path === "/v1/approvals/second/decide") {
      denied = true;
      return { approval_id: second.id, run_id: second.run_id, decision: "DENIED", run_state: "QUEUED" };
    }
    throw new Error(`Unexpected ${method} ${path}`);
  }, [local, remote]);
  const gate = await screen.findByRole("article", { name: "Selected gate" });
  expect(within(gate).getByText("First change")).toBeInTheDocument();
  expect(await within(gate).findByText("first-second.txt")).toBeInTheDocument();
  await waitFor(() => {
    const diffs = gate.querySelectorAll("diffs-container");
    expect(diffs).toHaveLength(2);
    for (const diff of diffs) {
      expect(diff.shadowRoot?.textContent).toContain("old");
      expect(diff.shadowRoot?.textContent).toContain("new");
    }
  });
  await user.keyboard("jv");
  expect(within(gate).getByText("Second change")).toBeInTheDocument();
  expect(within(gate).getByRole("button", { name: "Split diff" })).toHaveAttribute("aria-pressed", "true");
  await user.keyboard("d");
  expect(screen.getByRole("textbox", { name: "Deny with Steering Note…" })).toHaveFocus();
  await user.keyboard("Use sqlx static query literal{Enter}");
  await waitFor(() => expect(request).toHaveBeenCalledWith(remote.id, "POST", "/v1/approvals/second/decide", {
    approved: false, note: "Use sqlx static query literal",
  }));
  expect(await within(gate).findByText("First change")).toBeInTheDocument();
});
