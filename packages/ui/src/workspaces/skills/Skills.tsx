import * as Tabs from "@radix-ui/react-tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type {
  InstallSkillRequest, InstallSkillResponse, SkillCatalogResponse, SkillDetail, SkillListItem, SkillScope,
} from "../../api/feno-api-types";
import MemoryExplorer from "./MemoryExplorer";
import SkillAuthor from "./SkillAuthor";
import { agentsQuery, studioQuery, type StudioConnection, type StudioProps } from "./studioApi";
import "./studio.css";

const categories = ["debugging", "review", "refactoring", "ops", "release"];
const skillTiers = ["official", "verified", "community"];

function Catalog({ agentId, ...connection }: StudioConnection & { agentId: string }) {
  const { daemonId, transport } = connection;
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [tier, setTier] = useState("");
  const params = agentId ? `?${new URLSearchParams({ agent: agentId })}` : "";
  const catalog = useQuery(studioQuery<SkillCatalogResponse>(
    connection, `/v1/skills/catalog${params}`, "skills", "catalog", agentId,
  ));
  const install = useMutation({
    mutationFn: ({ name, scope }: { name: string; scope: SkillScope }) => {
      const body: InstallSkillRequest = { source: name, scope, ...(scope === "repo" && { agent_id: agentId }) };
      return transport.request<InstallSkillResponse>(daemonId, "POST", "/v1/skills/install", body);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: [daemonId, "skills"] });
    },
  });
  const term = search.trim().toLowerCase();
  const visible = (catalog.data?.skills ?? []).filter((skill) =>
    (!category || category === skill.category) && (!tier || tier === skill.tier) &&
    `${skill.name} ${skill.description}`.toLowerCase().includes(term),
  );
  return (
    <section className="stack" aria-label="Skill catalog">
      <div className="panel cluster">
        <label className="field">Search skills
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="field">Category
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {categories.map((key) => <option key={key} value={key}>{key}</option>)}
          </select>
        </label>
        <label className="field">Catalog tier
          <select value={tier} onChange={(event) => setTier(event.target.value)}>
            <option value="">All tiers</option>
            {skillTiers.map((key) => <option key={key} value={key}>{key}</option>)}
          </select>
        </label>
      </div>
      {catalog.isPending && <p role="status">Loading skill catalog…</p>}
      {catalog.error && <p className="notice" role="alert">{catalog.error.message}</p>}
      {install.error && <p className="notice" role="alert">{install.error.message}</p>}
      {install.data && <p className="notice" role="status">Installed {install.variables?.name} at {install.data.path}.</p>}
      {catalog.isSuccess && visible.length === 0 && <p className="empty-state">No skills match your filters.</p>}
      <div className="studio-cards">
        {visible.map((skill) => (
          <article className="panel stack" key={skill.name}>
            <div className="cluster">
              <span className="badge">{skill.tier}</span>
              <span className="badge">{skill.category}</span>
              {skill.installed && <span className="badge badge-ok">Installed</span>}
            </div>
            <h2>{skill.name}</h2>
            <p>{skill.description}</p>
            <div className="cluster">
              <span className="badge">Stage 1 · {skill.stage1_tokens} tokens</span>
              <span className="badge">Stage 2 · {skill.stage2_tokens} tokens</span>
            </div>
            <p className="muted">Tools: {skill.required_tools?.join(", ") || "None listed"}</p>
            <p className="muted">Recommended MCP plugins: {skill.recommended_plugins?.join(", ") || "None listed"}</p>
            <div className="cluster">
              <button className="button button-primary" disabled={install.isPending}
                onClick={() => install.mutate({ name: skill.name, scope: "user" })}>Install to User</button>
              <button className="button" disabled={install.isPending || !agentId}
                onClick={() => install.mutate({ name: skill.name, scope: "repo" })}>Install to Repo</button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function Installed({ agentId, ...connection }: StudioConnection & { agentId: string }) {
  const [selection, setSelection] = useState<{ name: string; isNew: boolean }>();
  const [newName, setNewName] = useState("");
  const params = agentId ? `?${new URLSearchParams({ agent: agentId })}` : "";
  const list = useQuery(studioQuery<SkillListItem[]>(connection, `/v1/skills${params}`, "skills", "installed", agentId));
  const name = selection?.name ?? list.data?.[0]?.manifest.name ?? "";
  const detail = useQuery({
    ...studioQuery<SkillDetail>(connection, `/v1/skills/${encodeURIComponent(name)}${params}`, "skills", "detail", name, agentId),
    enabled: !!name && !selection?.isNew,
  });
  const isNew = selection?.isNew ?? false;
  const validName = /^[a-z0-9][a-z0-9-]{1,48}$/.test(newName);
  return (
    <section className="stack" aria-label="Installed skills">
      <div className="panel cluster">
        <label className="field">Installed skill
          <select value={isNew ? "" : name} onChange={(event) => {
            setSelection(event.target.value ? { name: event.target.value, isNew: false } : undefined);
          }}>
            <option value="" disabled>Choose a skill</option>
            {list.data?.map(({ manifest, origin }) => (
              <option key={manifest.name} value={manifest.name}>{manifest.name} ({origin})</option>
            ))}
          </select>
        </label>
        <form className="cluster" onSubmit={(event) => {
          event.preventDefault();
          if (!validName) return;
          setSelection({ name: newName, isNew: !list.data?.some((entry) => entry.manifest.name === newName) });
          setNewName("");
        }}>
          <label className="field">New skill slug
            <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="example-skill" />
          </label>
          <button className="button" disabled={!validName}>New skill</button>
        </form>
      </div>
      {(list.isPending || (name && !isNew && detail.isPending)) && <p role="status">Loading installed skills…</p>}
      {list.error && <p className="notice" role="alert">{list.error.message}</p>}
      {!isNew && detail.error && <p className="notice" role="alert">{detail.error.message}</p>}
      {!name && list.isSuccess && <p className="empty-state">Install a skill from the catalog or create a new one.</p>}
      {(isNew || detail.data) && <SkillAuthor {...connection} key={`${agentId}/${name}/${isNew}`}
        slug={name} agentId={agentId} skill={isNew ? undefined : detail.data}
        onCreate={() => setSelection({ name, isNew: false })} />}
    </section>
  );
}

function SkillStudio(connection: StudioConnection) {
  const [tab, setTab] = useState("catalog");
  const [selectedAgent, setSelectedAgent] = useState<string>();
  const agentsResult = useQuery(agentsQuery(connection));
  const agents = agentsResult.data?.agents.map((agent) => agent.id) ?? [];
  const agentId = selectedAgent === "" || agents.includes(selectedAgent ?? "")
    ? selectedAgent ?? "" : agents[0] ?? "";
  return (
    <div className="workspace">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">Knowledge</p>
          <h1>Skill Studio</h1>
          <p className="muted">Discover skills, edit their files, and review agent memory.</p>
        </div>
      </header>
      <Tabs.Root value={tab} onValueChange={setTab} className="stack">
        <Tabs.List className="tabs studio-tabs" aria-label="Skill Studio">
          <Tabs.Trigger className="button button-ghost" value="catalog" data-active={tab === "catalog"}>Catalog</Tabs.Trigger>
          <Tabs.Trigger className="button button-ghost" value="installed" data-active={tab === "installed"}>Installed &amp; Authoring</Tabs.Trigger>
          <Tabs.Trigger className="button button-ghost" value="memory" data-active={tab === "memory"}>Memory Explorer</Tabs.Trigger>
        </Tabs.List>
        {tab !== "memory" && (
          <div className="cluster">
            <label className="field">Agent workspace
              <select value={agentId} onChange={(event) => setSelectedAgent(event.target.value)} disabled={!agents.length}>
                <option value="">{agentsResult.isPending ? "Loading agents…" : "Default workspace · all discovered skills"}</option>
                {agents.map((agent) => <option key={agent}>{agent}</option>)}
              </select>
            </label>
            <p className="muted">Repo installs target the selected agent’s primary workspace.</p>
          </div>
        )}
        {agentsResult.error && tab !== "memory" && <p role="alert" className="notice">{agentsResult.error.message}</p>}
        <Tabs.Content value="catalog"><Catalog {...connection} agentId={agentId} /></Tabs.Content>
        <Tabs.Content value="installed"><Installed {...connection} agentId={agentId} /></Tabs.Content>
        <Tabs.Content value="memory"><MemoryExplorer {...connection} agents={agentsResult.data?.agents ?? []} /></Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

export default function Skills({ daemonId, transport }: StudioProps) {
  return <SkillStudio key={daemonId} daemonId={daemonId} transport={transport} />;
}
