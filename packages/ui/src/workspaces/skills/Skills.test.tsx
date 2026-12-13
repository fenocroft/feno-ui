import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MemoryEntry } from "../../api/feno-api-types";
import Skills from "./Skills";
import { renderStudio } from "./studioTest";
import type { StudioEditorProps } from "./StudioEditor";

vi.mock("./StudioEditor", () => ({
  default: ({ label, value, onChange }: StudioEditorProps) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const manifest = { name: "test-skill", description: "Initial description", allowed_modes: ["readonly"], required_tools: [] };
const installed = { manifest, origin: "user", sandbox_path: "/home/user/.config/feno/skills/test-skill" };
const files = { "scripts/check.sh": "#!/bin/sh\nprintf '%s\\n' \"$1\"\n", "references/example.md": "# Usage" };
const markdown = (description: string) => `---\nname: test-skill\ndescription: ${description}\n---\n# Usage\n`;
const skill = { ...installed, raw_markdown: markdown(manifest.description), files };

describe("Skill Studio", () => {
  it("blocks a 175-character Stage-1 description and saves the corrected Markdown", async () => {
    const { request, user } = renderStudio(Skills, (method, path, body) => {
      if (method === "GET" && path.startsWith("/v1/skills/catalog")) return { skills: [] };
      if (method === "GET" && path.startsWith("/v1/skills?")) return [installed];
      if (method === "GET" && path.startsWith("/v1/skills/test-skill?")) return skill;
      if (method === "PUT" && path === "/v1/skills/test-skill") return {
        ...skill, raw_markdown: (body as { raw_markdown: string }).raw_markdown,
      };
      throw new Error(`Unexpected ${method} ${path}`);
    });
    await user.click(screen.getByRole("tab", { name: "Installed & Authoring" }));
    const editor = await screen.findByRole("textbox", { name: "SKILL.md editor" });
    fireEvent.change(editor, { target: { value: markdown("a".repeat(140)) } });
    expect(screen.getByText("140 / 160 characters")).toHaveClass("badge-warn");
    fireEvent.change(editor, { target: { value: markdown("a".repeat(175)) } });
    expect(screen.getByText("175 / 160 characters")).toHaveClass("badge-danger");
    expect(screen.getByRole("alert")).toHaveTextContent("Stage-1 description exceeds 160 characters");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    const corrected = `+++\nname = "test-skill"\ndescription = "A concise description"\n+++\n# Usage\n`;
    fireEvent.change(editor, { target: { value: corrected } });
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(request).toHaveBeenCalledWith("origin", "PUT", "/v1/skills/test-skill", {
      raw_markdown: corrected, scope: "user", agent_id: "reviewer",
    }));
    expect(await screen.findByText("Skill saved.")).toBeInTheDocument();
  });

  it("sends literal argv to a saved script and shows its stdout and exit code", async () => {
    const { request, user } = renderStudio(Skills, (method, path) => {
      if (method === "GET" && path.startsWith("/v1/skills/catalog")) return { skills: [] };
      if (method === "GET" && path.startsWith("/v1/skills?")) return [installed];
      if (method === "GET" && path.startsWith("/v1/skills/test-skill?")) return skill;
      if (method === "POST" && path === "/v1/skills/test-skill/test") {
        return { exit_code: 0, stdout: "two words", stderr: "", duration_ms: 17, timed_out: false };
      }
      throw new Error(`Unexpected ${method} ${path}`);
    });
    await user.click(screen.getByRole("tab", { name: "Installed & Authoring" }));
    await user.click(await screen.findByRole("button", { name: "Test Script in Readonly Croft" }));
    const drawer = within(screen.getByRole("dialog"));
    await user.type(drawer.getByLabelText("CLI arguments (one per line)"), "--flag{Enter}two words");
    await user.click(drawer.getByRole("button", { name: "Run in Sandbox" }));
    expect(await drawer.findByText("Exit code: 0")).toBeInTheDocument();
    expect(drawer.getByText("two words", { selector: "pre" })).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith("origin", "POST", "/v1/skills/test-skill/test", {
      command: "/run/feno/skills/test-skill/scripts/check.sh", args: ["--flag", "two words"], agent_id: "reviewer",
    });
  });

  it("reviews pinned bytes, searches archival facts and walks the supersedes chain", async () => {
    const old: MemoryEntry = {
      id: "old", scope: { kind: "agent", id: "reviewer" }, category: "gotcha", topic: "test-runner", body: "Use CI",
      pinned: false, archived: false, trust_level: "trusted", source_run_id: null, supersedes_id: null,
      superseded_by_id: "current", hit_count: 0, last_verified_at: 1, created_at: 1,
    };
    let current = { ...old, id: "current", body: "Use café", pinned: true, supersedes_id: old.id, superseded_by_id: null };
    const { request, user } = renderStudio(Skills, (method, path) => {
      if (method === "GET" && path.startsWith("/v1/skills/catalog")) return { skills: [] };
      if (method === "GET" && path === "/v1/memory?pinned=true&quarantined=false") return current.pinned ? [current] : [];
      if (method === "POST" && path === "/v1/memory/current/unpin") {
        current = { ...current, pinned: false };
        return current;
      }
      if (method === "GET" && (path === "/v1/memory?pinned=false&quarantined=false" || path === "/v1/memory/search?query=test+runner")) return [current];
      if (method === "GET" && path === "/v1/memory/history?scope=agent%3Areviewer&topic=test-runner") return [current, old];
      throw new Error(`Unexpected ${method} ${path}`);
    });
    await user.click(screen.getByRole("tab", { name: "Memory Explorer" }));
    const bytes = new TextEncoder().encode("### [agent:reviewer] test-runner\nUse café\n\n").byteLength;
    expect(await screen.findByText(`${bytes} / 8192 bytes`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unpin" }));
    expect(await screen.findByText("No pinned facts.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tier 2 · Archival facts" }));
    await user.type(screen.getByRole("searchbox", { name: "Search archival facts" }), "test runner");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(request).toHaveBeenCalledWith("origin", "GET", "/v1/memory/search?query=test+runner");
    await user.click(await screen.findByRole("button", { name: "History" }));
    const history = within(screen.getByRole("region", { name: "Memory history" }));
    await user.click(await history.findByRole("button", { name: "Previous version" }));
    expect(history.getByText("Use CI")).toBeInTheDocument();
    await user.click(history.getByRole("button", { name: "Next version" }));
    expect(history.getByText("Use café")).toBeInTheDocument();
  });
});
