import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useId, useState } from "react";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import type { SaveSkillRequest, SkillDetail, SkillScope, TestSkillRequest, TestSkillResponse } from "../../api/feno-api-types";
import type { StudioConnection } from "./studioApi";

const Editor = lazy(() => import("./StudioEditor"));
const manifestFile = "SKILL.md";
const descriptionLimit = 160;
const bodyLimit = 2500;
const encoder = new TextEncoder();

function estimateTokens(text: string) {
  return Math.ceil(encoder.encode(text).byteLength / 4);
}

function inspectMarkdown(raw: string, slug: string) {
  const lines = raw.split(/(?<=\n)/);
  const delimiter = lines[0]?.trimEnd();
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === delimiter);
  const result = { name: "", description: "", category: "", body: "", error: "" };
  if ((delimiter !== "---" && delimiter !== "+++") || end < 0) {
    return { ...result, error: "SKILL.md needs a complete YAML (---) or TOML (+++) frontmatter block." };
  }
  result.body = lines.slice(end + 1).join("");
  try {
    const frontmatter = lines.slice(1, end).join("");
    const metadata: unknown = delimiter === "+++" ? parseToml(frontmatter) : parseYaml(frontmatter);
    if (!metadata || typeof metadata !== "object") {
      return { ...result, error: "Frontmatter must define a name and description." };
    }
    if ("name" in metadata && typeof metadata.name === "string") result.name = metadata.name;
    if ("description" in metadata && typeof metadata.description === "string") result.description = metadata.description;
    if ("category" in metadata && typeof metadata.category === "string") result.category = metadata.category;
    if (result.name !== slug) result.error = `Frontmatter name must match the skill slug, ${slug}.`;
    else if (!result.description.trim()) result.error = "Frontmatter description is required.";
  } catch (error) {
    result.error = error instanceof Error ? error.message : "Invalid skill frontmatter.";
  }
  return result;
}

function initialMarkdown(slug: string, skill?: SkillDetail) {
  if (skill?.raw_markdown !== undefined) return skill.raw_markdown;
  if (!skill) return `---\nname: ${slug}\ndescription: ""\n---\n# ${slug}\n`;
  return `---\n${JSON.stringify(skill.manifest, null, 2)}\n---\n${skill.body ?? skill.instructions ?? ""}`;
}

function SandboxTest({ daemonId, transport, slug, agentId, scriptPaths, dirty }: StudioConnection & {
  slug: string;
  agentId: string;
  scriptPaths: string[];
  dirty: boolean;
}) {
  const [script, setScript] = useState("");
  const [args, setArgs] = useState("");
  const selected = scriptPaths.includes(script) ? script : (scriptPaths[0] ?? "");
  const run = useMutation({
    mutationFn: () => {
      const body: TestSkillRequest = {
        command: `/run/feno/skills/${slug}/${selected}`,
        args: args === "" ? [] : args.split(/\r?\n/),
        ...(agentId && { agent_id: agentId }),
      };
      return transport.request<TestSkillResponse>(daemonId, "POST", `/v1/skills/${encodeURIComponent(slug)}/test`, body);
    },
  });
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button className="button" title={dirty ? "Save changes before testing a script." : undefined}
          disabled={dirty || !scriptPaths.length}>Test Script in Readonly Croft</button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-overlay" />
        <Dialog.Content className="panel stack studio-dialog">
          <div className="cluster">
            <Dialog.Title>Test Script in Readonly Croft</Dialog.Title>
            <Dialog.Close asChild><button className="button button-ghost">Close</button></Dialog.Close>
          </div>
          <Dialog.Description className="muted">Run a saved shell script from this skill in the daemon’s readonly sandbox.</Dialog.Description>
          <form className="stack" onSubmit={(event) => {
            event.preventDefault();
            if (selected && !dirty) run.mutate();
          }}>
            <label className="field">Script
              <select value={selected} onChange={(event) => setScript(event.target.value)}>
                {scriptPaths.map((path) => <option key={path}>{path}</option>)}
              </select>
            </label>
            <label className="field">CLI arguments (one per line)
              <textarea rows={4} value={args} onChange={(event) => setArgs(event.target.value)} />
            </label>
            <button type="submit" className="button button-primary" disabled={run.isPending || dirty || !selected}>
              {run.isPending ? "Running…" : "Run in Sandbox"}
            </button>
          </form>
          {run.error && <p role="alert" className="notice">{run.error.message}</p>}
          {run.data && (
            <div className="stack" role="status">
              <p><strong>Exit code: {run.data.exit_code ?? "—"}</strong> · {run.data.duration_ms} ms
                {run.data.timed_out && " · Timed out"}</p>
              <h3>stdout</h3><pre className="studio-output">{run.data.stdout || "—"}</pre>
              <h3>stderr</h3><pre className="studio-output">{run.data.stderr || "—"}</pre>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
      {run.data && <p className="muted" role="status">Last test: exit code {run.data.exit_code ?? "—"} · {run.data.duration_ms} ms</p>}
    </Dialog.Root>
  );
}

function validSupportPath(path: string) {
  const segments = path.split("/");
  return /^(scripts|references)\//.test(path) && !/[\\\p{Cc}]/u.test(path)
    && encoder.encode(path).byteLength <= 512 && segments.length <= 8
    && segments.every((part) => part && part !== "." && part !== "..");
}

function Meter({ label, count, limit, unit, warning }: {
  label: string;
  count: number;
  limit: number;
  unit: string;
  warning?: number;
}) {
  const id = useId();
  const tone = count > limit ? "danger" : warning !== undefined && count >= warning ? "warn" : undefined;
  return (
    <div className="stack">
      <label htmlFor={id}>{label}</label>
      <meter id={id} className="studio-meter" value={count} max={limit} data-tone={tone} />
      <span className={`badge${tone ? ` badge-${tone}` : ""}`}>{count.toLocaleString()} / {limit.toLocaleString()} {unit}</span>
    </div>
  );
}

export default function SkillAuthor({
  daemonId, transport, slug, agentId, skill, onCreate,
}: StudioConnection & { slug: string; agentId: string; skill?: SkillDetail; onCreate: () => void }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ raw: string; files: NonNullable<SaveSkillRequest["files"]>; scope: SkillScope }>(() => ({
    raw: initialMarkdown(slug, skill),
    files: skill?.files ?? {},
    scope: skill?.origin === "repo" ? "repo" : "user",
  }));
  const [saved, setSaved] = useState(draft);
  const [selectedFile, setSelectedFile] = useState(manifestFile);
  const [newFile, setNewFile] = useState("");
  const readOnly = skill?.origin === "system" || (!!skill && skill.raw_markdown === undefined);
  const oldFilePaths = skill && !skill.files ? [
    ...(skill.scripts ?? []).map((name) => `scripts/${name.replace(/^scripts\//, "")}`),
    ...(skill.references ?? []).map((name) => `references/${name.replace(/^references\//, "")}`),
  ] : [];
  const paths = [...new Set([...Object.keys(draft.files), ...oldFilePaths])].sort();
  const metadata = inspectMarkdown(draft.raw, slug);
  const descriptionLength = Array.from(metadata.description).length;
  const bodyTokens = estimateTokens(metadata.body);
  const dirty = !skill || draft.raw !== saved.raw || draft.files !== saved.files || draft.scope !== saved.scope;
  const describeError = descriptionLength > descriptionLimit
    ? "Stage-1 description exceeds 160 characters." : "";
  const bodyError = bodyTokens > bodyLimit ? "Stage-2 body exceeds 2,500 estimated tokens." : "";
  const canSave = !readOnly && dirty && !metadata.error && !describeError && !bodyError && (draft.scope !== "repo" || !!agentId);
  const save = useMutation({
    mutationFn: (value: typeof draft) => {
      const body: SaveSkillRequest = {
        raw_markdown: value.raw, scope: value.scope,
        ...((!skill || value.files !== saved.files) && { files: value.files }),
        ...(agentId && { agent_id: agentId }),
      };
      return transport.request<SkillDetail>(daemonId, "PUT", `/v1/skills/${encodeURIComponent(slug)}`, body);
    },
    onSuccess: async (detail, submitted) => {
      setSaved(submitted);
      client.setQueryData([daemonId, "skills", "detail", slug, agentId], detail);
      if (!skill) onCreate();
      await client.invalidateQueries({ queryKey: [daemonId, "skills"] });
    },
  });
  const addingFile = validSupportPath(newFile) && !paths.some(
    (path) => path === newFile || path.startsWith(`${newFile}/`) || newFile.startsWith(`${path}/`),
  );
  const selectedContent = selectedFile === manifestFile ? draft.raw : draft.files[selectedFile];
  const updateText = (value: string) => setDraft((previous) => selectedFile === manifestFile
    ? { ...previous, raw: value }
    : { ...previous, files: { ...previous.files, [selectedFile]: value } });
  const language = selectedFile.endsWith(".sh") ? "shell" : draft.raw.startsWith("+++") && selectedFile === manifestFile
    ? "toml" : "markdown";
  return (
    <div className="studio-layout skill-editor">
      <aside className="panel stack studio-files" aria-label="Skill files">
        <h2>Files</h2>
        <button className="button button-ghost" aria-pressed={selectedFile === manifestFile}
          data-active={selectedFile === manifestFile} onClick={() => setSelectedFile(manifestFile)}>{manifestFile}</button>
        {paths.map((path) => (
          <button className="button button-ghost mono" key={path} aria-pressed={selectedFile === path}
            data-active={selectedFile === path} onClick={() => setSelectedFile(path)}>{path}</button>
        ))}
        {!readOnly && <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          if (!addingFile) return;
          setDraft((previous) => ({ ...previous, files: { ...previous.files, [newFile]: "" } }));
          setSelectedFile(newFile);
          setNewFile("");
        }}>
          <label className="field">New file
            <input placeholder="scripts/check.sh" value={newFile} onChange={(event) => setNewFile(event.target.value)} />
          </label>
          <button type="submit" className="button" disabled={!addingFile}>Add file</button>
        </form>}
      </aside>
      <section className="panel stack" aria-label="Skill editor">
        <div className="cluster">
          <h2>{selectedFile}</h2>
          {!skill && <label className="field">Save to
            <select value={draft.scope} onChange={(event) => {
              const scope = event.target.value === "repo" ? "repo" : "user";
              setDraft((previous) => ({ ...previous, scope }));
            }}>
              <option value="user">User skills</option>
              <option value="repo" disabled={!agentId}>Repository skills</option>
            </select>
          </label>}
          {!readOnly && selectedFile !== manifestFile && <button className="button button-danger" onClick={() => {
            const files = { ...draft.files };
            delete files[selectedFile];
            setDraft({ ...draft, files });
            setSelectedFile(manifestFile);
          }}>Remove file</button>}
        </div>
        {selectedContent === undefined ? <p className="empty-state">This daemon did not return the contents of this file.</p> : (
          <Suspense fallback={<p role="status">Loading editor…</p>}>
            <Editor key={selectedFile} label={`${selectedFile} editor`} value={selectedContent} onChange={updateText}
              readOnly={readOnly} language={language} />
          </Suspense>
        )}
        <div className="cluster">
          <button className="button button-primary" disabled={!canSave || save.isPending}
            onClick={() => save.mutate(draft)}>{save.isPending ? "Saving…" : "Save"}</button>
          {skill && <SandboxTest daemonId={daemonId} transport={transport} slug={slug} agentId={agentId}
            scriptPaths={paths.filter((path) => path.startsWith("scripts/") && path.endsWith(".sh"))}
            dirty={dirty} />}
        </div>
        {readOnly && <p className="muted">{skill?.origin === "system" ? "System skills are read-only." : "Source editing requires a daemon that serves raw skill files."}</p>}
        {save.error && <p className="notice" role="alert">{save.error.message}</p>}
        {save.isSuccess && <p role="status">Skill saved.</p>}
      </section>
      <aside className="panel stack studio-inspector" aria-label="Skill validation">
        <h2>Live validation</h2>
        <p><strong>{metadata.name || slug}</strong> · {skill?.origin ?? draft.scope}</p>
        {metadata.category && <p className="muted">Category: {metadata.category}</p>}
        <Meter label="Stage-1 description budget" count={descriptionLength} limit={descriptionLimit} unit="characters" warning={140} />
        <span className="muted">~{estimateTokens(metadata.description)} description tokens</span>
        <Meter label="Stage-2 body budget" count={bodyTokens} limit={bodyLimit} unit="estimated tokens" />
        {metadata.error && <p className="notice" role="alert">{metadata.error}</p>}
        {describeError && <p className="notice" role="alert">{describeError}</p>}
        {bodyError && <p className="notice" role="alert">{bodyError}</p>}
      </aside>
    </div>
  );
}
