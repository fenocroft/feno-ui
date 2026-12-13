import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RoutineDetailResponse, RoutineFileResponse, RoutineSummaryDto } from "../../api/feno-api-types";
import type { StudioEditorProps } from "../skills/StudioEditor";
import { renderStudio } from "../skills/studioTest";
import Routines from "./Routines";

vi.mock("../skills/StudioEditor", () => ({
  default: ({ label, value, onChange }: StudioEditorProps) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const blueprint = {
  slug: "pr-security-review", name: "PR Security Review", tier: "official", category: "review",
  description: "Review new changes.", version: "0.1.0", mode: "readonly",
  vars: {
    forge_plugin: { type: "enum", values: ["github", "forgejo"], default: "github", required: false },
    repository: { type: "repo_slug", required: true },
    change_limit: { type: "integer", default: "40", required: false },
    comments: { type: "boolean", default: "false", required: false },
  },
};
const id = "review-org-app";
const routine: RoutineSummaryDto = {
  id, agent_id: "reviewer", name: "Review org/app", origin: "file", status: "ACTIVE", mode: "readonly",
  next_fire_at: Date.now() + 60_000, pending_batch_count: 2, run_count: 1, consecutive_failures: 0,
  max_consecutive_failures: 3, created_by: "reviewer", updated_at: Date.now(),
};
const file: RoutineFileResponse = {
  routine_id: id, path: `/config/routines/${id}.md`,
  raw_markdown: `+++\nid = "${id}"\nname = "Review org/app"\n+++\n# Review changes\n`,
};
const detail: RoutineDetailResponse = {
  summary: routine, triggers: [], filter: { predicates: [], triage: "skip" },
  execution: { concurrency: "forbid", debounce_ms: 0, max_batch_wait_ms: 0 },
  cursor: { sha: "abc123" }, prompt_template: "Review changes", recent_runs: [],
  pending_batches: [
    { partition_key: "feature/a", event_count: 3, first_event_at: 1000, fire_after_at: 2000 },
    { partition_key: "feature/b", event_count: 2, first_event_at: 1100, fire_after_at: 2100 },
  ],
};

describe("Playbook Studio", () => {
  it("instantiates pr-security-review with typed bindings instead of client-rendered TOML", async () => {
    const { request, user } = renderStudio(Routines, (method, path) => {
      if (method === "GET" && path === "/v1/routines/playbooks") return { playbooks: [blueprint] };
      if (method === "GET" && path === "/v1/routines") return { routines: [routine] };
      if (method === "GET" && path === `/v1/routines/${id}`) return detail;
      if (method === "GET" && path === `/v1/routines/${id}/file`) return file;
      if (method === "GET" && path.startsWith("/v1/events/recent")) return { events: [] };
      if (method === "POST" && path === "/v1/routines/instantiate") return file;
      if (method === "POST" && path === "/v1/routines/preview") {
        return { valid: true, errors: [], next_5_fires_iso: [], predicate_matches: null };
      }
      throw new Error(`Unexpected ${method} ${path}`);
    });
    await user.click(await screen.findByRole("button", { name: "Configure & Instantiate" }));
    const dialog = within(screen.getByRole("dialog", { name: "Configure PR Security Review" }));
    await user.selectOptions(await dialog.findByLabelText("forge_plugin"), "forgejo");
    await user.type(dialog.getByLabelText("repository"), "org/app");
    await user.click(dialog.getByLabelText("Start paused for dry-run"));
    await user.click(dialog.getByLabelText("Auto-install missing skills"));
    await user.click(dialog.getByRole("button", { name: "Instantiate routine" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("origin", "POST", "/v1/routines/instantiate", {
      slug: "pr-security-review", agent_id: "reviewer",
      bindings: { forge_plugin: "forgejo", repository: "org/app", change_limit: 40, comments: false },
      start_paused: true, auto_install_skills: true,
    }));
    expect(await screen.findByRole("region", { name: "Playbook editor" })).toBeInTheDocument();
  });

  it("renders daemon cron times and uses a historical payload for a dry-run prompt preview", async () => {
    const payload = { action: "opened", repo: "org/app" };
    const times = ["2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z", "2026-11-02T06:30:00Z",
      "2026-11-03T06:30:00Z", "2026-11-04T06:30:00Z"];
    const renderedPrompt = "Review changes\n<untrusted_event_batch>\n{\"action\":\"opened\"}\n</untrusted_event_batch>";
    const { request, user } = renderStudio(Routines, (method, path) => {
      if (method === "GET" && path === "/v1/routines/playbooks") return { playbooks: [] };
      if (method === "GET" && path === "/v1/routines") return { routines: [routine] };
      if (method === "GET" && path === `/v1/routines/${id}`) return detail;
      if (method === "GET" && path === `/v1/routines/${id}/file`) return file;
      if (method === "GET" && path === "/v1/events/recent?agent_id=reviewer&limit=30") return {
        events: [{ id: "event-1", agent_id: "reviewer", source: "mcp_event", received_at: Date.now(), payload }],
      };
      if (method === "POST" && path === "/v1/routines/preview") {
        return { valid: true, errors: [], next_5_fires_iso: times, predicate_matches: null };
      }
      if (method === "POST" && path === `/v1/routines/${id}/fire`) return {
        routine_id: id, dry_run: true, predicates_matched: true, partition_key: "org/app", rendered_prompt: renderedPrompt,
      };
      throw new Error(`Unexpected ${method} ${path}`);
    });
    await user.click(screen.getByRole("tab", { name: "Active Routines & Editor" }));
    await user.click(await screen.findByRole("button", { name: routine.name }));
    const schedule = within(await screen.findByRole("region", { name: "Cron and timezone preview" }));
    expect(await schedule.findByText(times[0]!)).toBeInTheDocument();
    expect(schedule.getAllByRole("listitem")).toHaveLength(5);
    await user.click(screen.getByText(/Partition activity/));
    expect(screen.getByText("feature/a").parentElement).toHaveTextContent("3 events");
    await screen.findByRole("option", { name: /event-1/ });
    await user.selectOptions(screen.getByLabelText("Historical event"), "event-1");
    await user.click(screen.getByRole("button", { name: "Dry run & preview prompt" }));
    expect(await screen.findByText("Predicates matched")).toBeInTheDocument();
    expect(screen.getByText(/<untrusted_event_batch>/)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith("origin", "POST", `/v1/routines/${id}/fire`, {
      dry_run: true, mock_event: payload,
    });
  });
});
