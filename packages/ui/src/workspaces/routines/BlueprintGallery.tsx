import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type {
  BlueprintBinding, BlueprintVarSpec, CatalogPlaybook, InstantiateRoutineRequest, PlaybooksCatalogIndex,
  RoutineFileResponse,
} from "../../api/feno-api-types";
import { agentsQuery, studioQuery, type StudioConnection } from "../skills/studioApi";

function BlueprintField({ name, spec, value, onChange, repoOptions }: {
  name: string;
  spec: BlueprintVarSpec;
  value: string;
  onChange: (value: string) => void;
  repoOptions: string[];
}) {
  const id = useId();
  const label = spec.type === "channel" ? `${name} · ChatOps channel` : name;
  const options = spec.type === "boolean" ? ["true", "false"] : spec.values ?? [];
  const integer = spec.type === "integer";
  const example = spec.example === undefined ? undefined : String(spec.example);
  const suggestions = spec.type === "repo_slug" ? repoOptions : spec.type === "channel" && example ? [example] : [];
  return (
    <div className="stack">
      <label className="field" htmlFor={id}>
        <span>{label}</span>
        {spec.type === "enum" || spec.type === "boolean" ? (
          <select id={id} value={value} required={spec.required} aria-describedby={spec.description ? `${id}-help` : undefined}
            onChange={(event) => onChange(event.target.value)}>
            <option value="">Choose a value</option>
            {options.map((option) => <option key={option}>{option}</option>)}
          </select>
        ) : (
          <input id={id} type={integer ? "number" : "text"} step={integer ? 1 : undefined}
            list={suggestions.length ? `${id}-options` : undefined}
            placeholder={example ?? (spec.type === "channel" ? "plugin_id:channel_id" : undefined)}
            aria-describedby={spec.description ? `${id}-help` : undefined}
            value={value} required={spec.required} onChange={(event) => onChange(event.target.value)} />
        )}
      </label>
      {spec.description && <small className="muted" id={`${id}-help`}>{spec.description}</small>}
      {!!suggestions.length && <datalist id={`${id}-options`}>
        {suggestions.map((option) => <option key={option} value={option} />)}
      </datalist>}
    </div>
  );
}

function makeBindings(fields: [string, BlueprintVarSpec][], values: Partial<Record<string, string>>) {
  const bindings: Record<string, BlueprintBinding> = Object.create(null);
  for (const [name, spec] of fields) {
    const value = values[name] ?? (spec.default === undefined ? "" : String(spec.default));
    if (!value.trim()) {
      if (spec.required) throw new Error(`${name} is required.`);
      if (values[name] !== undefined && typeof spec.default === "string" && spec.default !== "") bindings[name] = value;
      continue;
    }
    if (spec.type === "integer") {
      const number = Number(value);
      if (!Number.isSafeInteger(number)) throw new Error(`${name} must be a whole number.`);
      bindings[name] = number;
    } else if (spec.type === "boolean") {
      bindings[name] = value === "true";
    } else {
      bindings[name] = value;
    }
  }
  return bindings;
}

function InstantiateForm({ blueprint, onInstantiated, ...connection }: StudioConnection & {
  blueprint: CatalogPlaybook;
  onInstantiated: (id: string) => void;
}) {
  const { daemonId, transport } = connection;
  const client = useQueryClient();
  const agentsResult = useQuery(agentsQuery(connection));
  const agents = agentsResult.data?.agents ?? [];
  const [agent, setAgent] = useState<string>();
  const [values, setValues] = useState<Partial<Record<string, string>>>(() => Object.create(null));
  const [startPaused, setStartPaused] = useState(false);
  const [installSkills, setInstallSkills] = useState(false);
  const agentId = agents.find((entry) => entry.id === agent)?.id ?? agents[0]?.id ?? "";
  const repoOptions = agents.find((entry) => entry.id === agentId)?.repos.map((repo) => repo.id)
    .filter((id) => id.includes("/")) ?? [];
  const fields = Object.entries(blueprint.vars ?? {}).filter(
    (entry): entry is [string, BlueprintVarSpec] => entry[1] !== undefined,
  );
  const instantiate = useMutation({
    mutationFn: () => {
      const body: InstantiateRoutineRequest = {
        slug: blueprint.slug, agent_id: agentId, bindings: makeBindings(fields, values),
        start_paused: startPaused, auto_install_skills: installSkills,
      };
      return transport.request<RoutineFileResponse>(daemonId, "POST", "/v1/routines/instantiate", body);
    },
    onSuccess: (file) => {
      client.setQueryData([daemonId, "routines", "file", file.routine_id], file);
      void client.invalidateQueries({ queryKey: [daemonId, "routines", "list"] });
      if (installSkills) void client.invalidateQueries({ queryKey: [daemonId, "skills"] });
      onInstantiated(file.routine_id);
    },
  });
  return (
    <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      if (agentId && !instantiate.isPending) instantiate.mutate();
    }}>
      <label className="field">Agent
        <select value={agentId} required onChange={(event) => setAgent(event.target.value)}>
          {!agents.length && <option value="">{agentsResult.isPending ? "Loading agents…" : "No agents available"}</option>}
          {agents.map((entry) => <option key={entry.id}>{entry.id}</option>)}
        </select>
      </label>
      {agentsResult.error && <p className="notice" role="alert">{agentsResult.error.message}</p>}
      {fields.map(([name, spec]) => (
        <BlueprintField key={name} name={name} spec={spec} repoOptions={repoOptions}
          value={values[name] ?? (spec.default === undefined ? "" : String(spec.default))}
          onChange={(value) => setValues((previous) => Object.assign(Object.create(null), previous, { [name]: value }))} />
      ))}
      <label className="cluster">
        <input type="checkbox" checked={startPaused} onChange={(event) => setStartPaused(event.target.checked)} />
        Start paused for dry-run
      </label>
      <label className="cluster">
        <input type="checkbox" checked={installSkills} onChange={(event) => setInstallSkills(event.target.checked)} />
        Auto-install missing skills
      </label>
      {instantiate.error && <p className="notice" role="alert">{instantiate.error.message}</p>}
      <button className="button button-primary" type="submit" disabled={!agentId || instantiate.isPending}>
        {instantiate.isPending ? "Instantiating…" : "Instantiate routine"}
      </button>
    </form>
  );
}

export default function BlueprintGallery({ onInstantiated, ...connection }: StudioConnection & {
  onInstantiated: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const gallery = useQuery(studioQuery<PlaybooksCatalogIndex>(
    connection, "/v1/routines/playbooks", "routines", "playbooks",
  ));
  const term = search.trim().toLowerCase();
  const blueprints = (gallery.data?.playbooks ?? []).filter((blueprint) =>
    `${blueprint.name} ${blueprint.slug} ${blueprint.description} ${blueprint.category}`.toLowerCase().includes(term));
  return (
    <section className="stack" aria-label="Blueprint Gallery">
      <div className="panel cluster">
        <label className="field">Search blueprints
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        {gallery.data && <span className="muted">{blueprints.length} of {gallery.data.playbooks.length} blueprints</span>}
      </div>
      {gallery.isPending && <p role="status">Loading playbook blueprints…</p>}
      {gallery.error && <p className="notice" role="alert">{gallery.error.message}</p>}
      {gallery.isSuccess && !blueprints.length && <p className="empty-state">No matching playbook blueprints.</p>}
      <div className="studio-cards">
        {blueprints.map((blueprint) => (
          <article className="panel stack" key={blueprint.slug}>
            <div className="cluster">
              <span className="badge">{blueprint.category}</span>
              <span className="badge">{blueprint.mode}</span>
              <span className="badge">{blueprint.tier}</span>
            </div>
            <div><h2>{blueprint.name}</h2><code>{blueprint.slug}</code></div>
            <p>{blueprint.description}</p>
            <p className="muted">Triggers: {blueprint.triggers_summary?.join(", ") || "None listed"}</p>
            <p className="muted">Required plugins: {blueprint.required_plugins?.join(", ") || "None listed"}</p>
            <p className="muted">Recommended skills: {blueprint.recommended_skills?.join(", ") || "None listed"}</p>
            <Dialog.Root>
              <Dialog.Trigger asChild><button className="button button-primary">Configure &amp; Instantiate</button></Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="studio-overlay" />
                <Dialog.Content className="panel stack studio-dialog">
                  <div className="cluster">
                    <Dialog.Title>Configure {blueprint.name}</Dialog.Title>
                    <Dialog.Close asChild><button className="button button-ghost">Close</button></Dialog.Close>
                  </div>
                  <Dialog.Description className="muted">{blueprint.description}</Dialog.Description>
                  <InstantiateForm {...connection} blueprint={blueprint} onInstantiated={onInstantiated} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </article>
        ))}
      </div>
    </section>
  );
}
