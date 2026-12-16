import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Plus, Sparkles, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import type {
  AgentConfigDto,
  DaemonConfigResponse,
  DiscoveredModelDto,
  RepoConfigDto,
} from "../../api/feno-api-types";
import { daemonListKey } from "../../api/sse-sync";
import type { DaemonTransport } from "../../api/transport";
import {
  DiscoveredModelsCatalog,
  suggestProfileId,
  useDiscoveredModels,
} from "./ModelDiscovery";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  admin: boolean;
}

const DEFAULT_AUTO = "fs.read_*, fs.list_*, search.*, git.status, git.diff, git.log, git.history, memory.search*, skills.list, skills.activate, skills.read_reference";
const DEFAULT_APPROVAL = "fs.apply_patch, fs.write_atomic, shell.exec, git.remote.push_branch, scm.open_pull_request, skills.propose, routines.propose";

function splitList(raw: string): string[] {
  return raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

export default function AgentsSettings({ daemonId, transport, admin }: Props) {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: [daemonId, "config"],
    queryFn: () => transport.request<DaemonConfigResponse>(daemonId, "GET", "/v1/config"),
  });

  const [agentId, setAgentId] = useState("");
  const [gateModel, setGateModel] = useState("");
  const [workerModel, setWorkerModel] = useState("");
  const [compactorModel, setCompactorModel] = useState("");
  const [escalationModel, setEscalationModel] = useState("");
  const [croftKind, setCroftKind] = useState("native");
  const [croftImage, setCroftImage] = useState("ghcr.io/fenocroft/feno-croft:latest");
  const [networkMode, setNetworkMode] = useState("allowlist");
  const [allowDomains, setAllowDomains] = useState("crates.io, registry.npmjs.org, pypi.org, github.com");
  const [heartbeat, setHeartbeat] = useState("30m");
  const [skills, setSkills] = useState("*");
  const [allowRepoSkills, setAllowRepoSkills] = useState(false);
  const [autonomousTools, setAutonomousTools] = useState(DEFAULT_AUTO);
  const [approvalTools, setApprovalTools] = useState(DEFAULT_APPROVAL);
  const [denyTools, setDenyTools] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [repos, setRepos] = useState<RepoConfigDto[]>([]);
  const [announceChannels, setAnnounceChannels] = useState("");
  const [mentionApprovers, setMentionApprovers] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  // Inline model discovery & quick-create state
  const [catalogOpen, setCatalogOpen] = useState<boolean>();
  const [assignRole, setAssignRole] = useState<"both" | "worker" | "gate" | "compactor" | "escalation">("both");
  const [quickCreate, setQuickCreate] = useState<{
    providerId: string;
    modelId: string;
    profileId: string;
    maxContext: number;
    maxOutput: number;
  }>();

  const agents = config.data?.agents ?? [];
  const models = config.data?.models ?? [];
  const providers = config.data?.providers ?? [];
  const discovery = useDiscoveredModels(daemonId, transport, providers.length > 0);
  const profileAvailability = discovery.query.data?.profile_availability ?? {};
  const discoveredProviders = discovery.query.data?.providers ?? [];
  const totalDiscoveredModels = discoveredProviders.reduce((sum, p) => sum + p.models.length, 0);
  const showCatalog = catalogOpen ?? (providers.length > 0 && models.length === 0);

  function loadAgent(a: AgentConfigDto) {
    setAgentId(a.id);
    setGateModel(a.gate_model);
    setWorkerModel(a.worker_model);
    setCompactorModel(a.compactor_model ?? "");
    setEscalationModel(a.escalation_model ?? "");
    setCroftKind(a.croft_kind);
    setCroftImage(a.croft_image || "ghcr.io/fenocroft/feno-croft:latest");
    setNetworkMode(a.network_mode);
    setAllowDomains(a.allow_domains.join(", "));
    setHeartbeat(a.heartbeat_interval);
    setSkills(a.skills.join(", "));
    setAllowRepoSkills(a.allow_repo_skills);
    setAutonomousTools(a.autonomous_tools.join(", "));
    setApprovalTools(a.require_approval_tools.join(", "));
    setDenyTools(a.deny_tools.join(", "));
    setSystemPrompt(a.system_prompt);
    setRepos(a.repos);
    setAnnounceChannels(a.announce_channels.join(", "));
    setMentionApprovers(a.mention_approvers_on_gate);
    setFeedback(undefined);
  }

  function resetNew() {
    const firstModel = config.data?.models[0]?.id ?? "";
    setAgentId("");
    setGateModel(firstModel);
    setWorkerModel(firstModel);
    setCompactorModel("");
    setEscalationModel("");
    setCroftKind("native");
    setCroftImage("ghcr.io/fenocroft/feno-croft:latest");
    setNetworkMode("allowlist");
    setAllowDomains("crates.io, registry.npmjs.org, pypi.org, github.com");
    setHeartbeat("30m");
    setSkills("*");
    setAllowRepoSkills(false);
    setAutonomousTools(DEFAULT_AUTO);
    setApprovalTools(DEFAULT_APPROVAL);
    setDenyTools("");
    setSystemPrompt("");
    setRepos([]);
    setAnnounceChannels("");
    setMentionApprovers(true);
    setFeedback(undefined);
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [daemonId, "config"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "discovered-models"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "agents"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "daemon-info"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "doctor"] }),
      queryClient.invalidateQueries({ queryKey: [daemonId, "secrets"] }),
      queryClient.invalidateQueries({ queryKey: daemonListKey }),
    ]);
  }

  function assignProfileToRole(profileId: string) {
    if (assignRole === "both") {
      setWorkerModel(profileId);
      setGateModel(profileId);
    } else if (assignRole === "worker") {
      setWorkerModel(profileId);
    } else if (assignRole === "gate") {
      setGateModel(profileId);
    } else if (assignRole === "compactor") {
      setCompactorModel(profileId);
    } else {
      setEscalationModel(profileId);
    }
  }

  function startQuickCreate(providerId: string, discovered: DiscoveredModelDto) {
    setQuickCreate({
      providerId,
      modelId: discovered.id,
      profileId: suggestProfileId(
        providerId,
        discovered.id,
        models.map((m) => m.id),
      ),
      maxContext: discovered.context_window && discovered.context_window >= 1024 ? discovered.context_window : 32768,
      maxOutput: discovered.max_output_tokens && discovered.max_output_tokens >= 256 ? discovered.max_output_tokens : 4096,
    });
  }

  const createQuickProfile = useMutation({
    mutationFn: async () => {
      if (!quickCreate) throw new Error("No model selected.");
      const id = quickCreate.profileId.trim();
      await transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/models/${encodeURIComponent(id)}`,
        {
          provider: quickCreate.providerId,
          model: quickCreate.modelId,
          max_context_tokens: quickCreate.maxContext,
          max_output_tokens: quickCreate.maxOutput,
        },
      );
      return id;
    },
    onSuccess: async (createdId) => {
      assignProfileToRole(createdId);
      setQuickCreate(undefined);
      setFeedback({ text: `Created model profile '${createdId}' and assigned it to this agent.` });
      await refresh();
    },
    onError: (err) => {
      setFeedback({ text: err instanceof Error ? err.message : "Could not create model profile.", error: true });
    },
  });

  const saveAgent = useMutation({
    mutationFn: () => {
      const fallbackModel = config.data?.models[0]?.id ?? "";
      return transport.request<DaemonConfigResponse>(
        daemonId,
        "PUT",
        `/v1/config/agents/${encodeURIComponent(agentId.trim())}`,
        {
          gate_model: (gateModel || fallbackModel).trim(),
          worker_model: (workerModel || fallbackModel).trim(),
          compactor_model: compactorModel.trim() || undefined,
          escalation_model: escalationModel.trim() || undefined,
          system_prompt: systemPrompt || undefined,
          croft_kind: croftKind,
          croft_image: croftKind !== "native" ? croftImage.trim() || undefined : undefined,
          network_mode: networkMode,
          allow_domains: networkMode === "allowlist" ? splitList(allowDomains) : [],
          heartbeat_interval: heartbeat.trim() || "30m",
          skills: splitList(skills),
          allow_repo_skills: allowRepoSkills,
          autonomous_tools: splitList(autonomousTools),
          require_approval_tools: splitList(approvalTools),
          deny_tools: splitList(denyTools),
          repos: repos.filter((r) => r.id.trim() && r.remote.trim()),
          announce_channels: splitList(announceChannels),
          mention_approvers_on_gate: mentionApprovers,
        },
      );
    },
    onSuccess: async () => {
      setFeedback({ text: `Agent '${agentId.trim()}' saved and reloaded live.` });
      await refresh();
    },
    onError: (err) => {
      setFeedback({ text: err instanceof Error ? err.message : "Could not save agent.", error: true });
    },
  });

  const deleteAgent = useMutation({
    mutationFn: (id: string) =>
      transport.request<DaemonConfigResponse>(daemonId, "DELETE", `/v1/config/agents/${encodeURIComponent(id)}`),
    onSuccess: async () => {
      setConfirmDelete(undefined);
      setFeedback({ text: "Agent removed." });
      await refresh();
    },
    onError: (err) => {
      setFeedback({ text: err instanceof Error ? err.message : "Could not delete agent.", error: true });
    },
  });

  function updateRepo(index: number, patch: Partial<RepoConfigDto>) {
    setRepos((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function addRepo() {
    setRepos((prev) => [
      ...prev,
      {
        id: "",
        remote: "",
        watch_branches: ["main"],
        docs_globs: ["README.md", "docs/**/*.md"],
        scm_kind: null,
        scm_api_base_url: null,
        scm_token_env: null,
        webhook_secret_env: null,
      },
    ]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (admin && !saveAgent.isPending && agentId.trim()) {
      saveAgent.mutate();
    }
  }

  const effectiveWorker = workerModel || models[0]?.id || "";
  const effectiveGate = gateModel || models[0]?.id || "";
  const unavailableSelected = [
    ["Worker model", effectiveWorker],
    ["Gate model", effectiveGate],
    ["Compactor model", compactorModel],
    ["Escalation model", escalationModel],
  ].filter(([, id]) => id && profileAvailability[id] === "unavailable");

  const formatModelOption = (m: { id: string; provider: string; model: string }) => {
    const suffix = profileAvailability[m.id] === "unavailable" ? " [not advertised]" : "";
    return `${m.id} (${m.provider}/${m.model})${suffix}`;
  };

  return (
    <div className="stack">
      {!admin && <p className="notice">Admin access is required to edit agents and repositories.</p>}

      <section className="panel stack" aria-labelledby="agents-heading">
        <div className="panel-header">
          <div>
            <h2 id="agents-heading">Configured agents</h2>
            <p className="muted">Changes hot-reload live into the orchestrator, ingress, and croft manager.</p>
          </div>
          {admin && (
            <button type="button" className="button button-ghost" onClick={resetNew}>
              <Plus size={15} aria-hidden="true" /> New agent
            </button>
          )}
        </div>

        {agents.length === 0 ? (
          <p className="empty-state">No agents configured yet. Add one below or run the Setup wizard.</p>
        ) : (
          <div className="settings-list">
            {agents.map((a) => (
              <article key={a.id} className="settings-list-row">
                <div>
                  <div className="cluster">
                    <strong className="mono">{a.id}</strong>
                    <span className="badge">{a.croft_kind}</span>
                    <span className="badge">{a.network_mode}</span>
                    <span className="muted mono">worker: {a.worker_model}</span>
                  </div>
                  <p className="muted">
                    {a.repos.length} repo(s) · {a.mcp_plugins.length} MCP plugin(s)
                  </p>
                </div>
                <div className="cluster">
                  <button type="button" className="button button-ghost" onClick={() => loadAgent(a)}>
                    Edit
                  </button>
                  {admin && (confirmDelete === a.id ? (
                    <>
                      <button
                        type="button"
                        className="button button-danger"
                        disabled={deleteAgent.isPending}
                        onClick={() => deleteAgent.mutate(a.id)}
                      >
                        Confirm delete
                      </button>
                      <button type="button" className="button button-ghost" onClick={() => setConfirmDelete(undefined)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="button button-ghost"
                      aria-label={`Delete agent ${a.id}`}
                      onClick={() => setConfirmDelete(a.id)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}

        {admin && (
          <form className="stack settings-subform" onSubmit={submit}>
            <h3>{agents.some((a) => a.id === agentId) ? `Edit agent: ${agentId}` : "Create or update agent"}</h3>
            <div className="settings-grid">
              <label className="field">
                Agent ID
                <input className="mono" required value={agentId} onChange={(e) => setAgentId(e.target.value)} placeholder="e.g. workstation" />
              </label>
              <label className="field">
                Worker model
                <select required value={effectiveWorker} onChange={(e) => setWorkerModel(e.target.value)}>
                  {models.length === 0 && <option value="">Create a model profile below</option>}
                  {models.map((m) => <option key={m.id} value={m.id}>{formatModelOption(m)}</option>)}
                </select>
              </label>
              <label className="field">
                Gate / triage model
                <select required value={effectiveGate} onChange={(e) => setGateModel(e.target.value)}>
                  {models.length === 0 && <option value="">Create a model profile below</option>}
                  {models.map((m) => <option key={m.id} value={m.id}>{formatModelOption(m)}</option>)}
                </select>
              </label>
              <label className="field">
                Compactor model (optional)
                <select value={compactorModel} onChange={(e) => setCompactorModel(e.target.value)}>
                  <option value="">Same as worker model</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{formatModelOption(m)}</option>)}
                </select>
              </label>
              <label className="field">
                Escalation model (optional)
                <select value={escalationModel} onChange={(e) => setEscalationModel(e.target.value)}>
                  <option value="">None</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{formatModelOption(m)}</option>)}
                </select>
              </label>
              <label className="field">
                Croft backend
                <select value={croftKind} onChange={(e) => setCroftKind(e.target.value)}>
                  <option value="native">native (bubblewrap / Seatbelt)</option>
                  <option value="podman">podman (rootless OCI)</option>
                  <option value="microvm">microvm (KVM / libkrun)</option>
                </select>
              </label>
              {croftKind !== "native" && (
                <label className="field">
                  Croft OCI image
                  <input className="mono" value={croftImage} onChange={(e) => setCroftImage(e.target.value)} />
                </label>
              )}
              <label className="field">
                Network egress mode
                <select value={networkMode} onChange={(e) => setNetworkMode(e.target.value)}>
                  <option value="allowlist">allowlist</option>
                  <option value="none">none</option>
                  <option value="public_only">public_only</option>
                  <option value="unrestricted">unrestricted</option>
                </select>
              </label>
              <label className="field">
                Heartbeat interval
                <input className="mono" value={heartbeat} onChange={(e) => setHeartbeat(e.target.value)} />
              </label>
            </div>

            {unavailableSelected.length > 0 && (
              <p role="status" className="notice notice-danger">
                Selected model profile(s) were not advertised by their provider during discovery:{" "}
                {unavailableSelected.map(([label, id]) => `${label} (${id})`).join(", ")}.
                Verify the model ID or pick an available model below.
              </p>
            )}

            {providers.length > 0 && (
              <div className="stack">
                <div className="panel-header">
                  <button
                    type="button"
                    className="button button-ghost"
                    aria-expanded={showCatalog}
                    onClick={() => setCatalogOpen(!showCatalog)}
                  >
                    {showCatalog
                      ? <ChevronDown size={14} aria-hidden="true" />
                      : <ChevronRight size={14} aria-hidden="true" />}{" "}
                    <Sparkles size={14} aria-hidden="true" />{" "}
                    Available models from providers
                    {discovery.query.data ? ` (${totalDiscoveredModels})` : ""}
                  </button>
                  {showCatalog && (
                    <label className="cluster">
                      <span className="muted">Assign target:</span>
                      <select
                        aria-label="Target agent model role"
                        value={assignRole}
                        onChange={(e) => setAssignRole(e.target.value as typeof assignRole)}
                      >
                        <option value="both">Worker + Gate</option>
                        <option value="worker">Worker model</option>
                        <option value="gate">Gate model</option>
                        <option value="compactor">Compactor model</option>
                        <option value="escalation">Escalation model</option>
                      </select>
                    </label>
                  )}
                </div>

                {showCatalog && (
                  <>
                    {quickCreate && (
                      <div className="model-quick-create stack" aria-label="Quick-create model profile">
                        <div className="cluster">
                          <strong>Create model profile</strong>
                          <span className="badge">{quickCreate.providerId}</span>
                          <code className="mono">{quickCreate.modelId}</code>
                        </div>
                        <div className="settings-grid">
                          <label className="field">
                            New profile ID
                            <input
                              className="mono"
                              value={quickCreate.profileId}
                              onChange={(e) => setQuickCreate({ ...quickCreate, profileId: e.target.value })}
                            />
                          </label>
                          <label className="field">
                            Quick context window
                            <input
                              type="number"
                              min={1024}
                              value={quickCreate.maxContext}
                              onChange={(e) => setQuickCreate({ ...quickCreate, maxContext: Number(e.target.value) })}
                            />
                          </label>
                          <label className="field">
                            Quick max output
                            <input
                              type="number"
                              min={256}
                              value={quickCreate.maxOutput}
                              onChange={(e) => setQuickCreate({ ...quickCreate, maxOutput: Number(e.target.value) })}
                            />
                          </label>
                        </div>
                        <div className="cluster">
                          <button
                            type="button"
                            className="button button-primary"
                            disabled={!quickCreate.profileId.trim() || createQuickProfile.isPending}
                            onClick={() => createQuickProfile.mutate()}
                          >
                            {createQuickProfile.isPending ? "Creating…" : "Create & assign"}
                          </button>
                          <button
                            type="button"
                            className="button button-ghost"
                            onClick={() => setQuickCreate(undefined)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <DiscoveredModelsCatalog
                      providers={discoveredProviders}
                      configuredProfiles={models}
                      loading={discovery.query.isPending}
                      refreshing={discovery.refresh.isPending}
                      onRefresh={() => discovery.refresh.mutate()}
                      renderActions={(prov, discoveredModel, matchingProfiles) => {
                        const existing = matchingProfiles[0];
                        return (
                          <>
                            {existing && (
                              <button
                                type="button"
                                className="button button-ghost"
                                onClick={() => {
                                  assignProfileToRole(existing.id);
                                  setFeedback({ text: `Selected profile '${existing.id}' (${prov.provider_id}/${discoveredModel.id}).` });
                                }}
                              >
                                Use {existing.id}
                              </button>
                            )}
                            <button
                              type="button"
                              className={existing ? "button button-ghost" : "button button-primary"}
                              onClick={() => startQuickCreate(prov.provider_id, discoveredModel)}
                            >
                              {existing ? "New profile" : "Create & use"}
                            </button>
                          </>
                        );
                      }}
                    />
                  </>
                )}
              </div>
            )}

            {networkMode === "allowlist" && (
              <label className="field">
                Allowed domains (comma-separated)
                <input className="mono" value={allowDomains} onChange={(e) => setAllowDomains(e.target.value)} />
              </label>
            )}

            <div className="settings-grid">
              <label className="field">
                Skills allowlist globs
                <input className="mono" value={skills} onChange={(e) => setSkills(e.target.value)} />
              </label>
              <label className="field">
                Chat announce channels (e.g. slack:C01234)
                <input className="mono" value={announceChannels} onChange={(e) => setAnnounceChannels(e.target.value)} />
              </label>
            </div>

            <div className="cluster">
              <label className="cluster">
                <input type="checkbox" checked={allowRepoSkills} onChange={(e) => setAllowRepoSkills(e.target.checked)} />
                Allow untrusted repository skills (.feno/skills)
              </label>
              <label className="cluster">
                <input type="checkbox" checked={mentionApprovers} onChange={(e) => setMentionApprovers(e.target.checked)} />
                Mention chat approvers on approval gates
              </label>
            </div>

            <div className="stack">
              <div className="panel-header">
                <h4>Attached repositories</h4>
                <button type="button" className="button button-ghost" onClick={addRepo}>
                  <Plus size={14} aria-hidden="true" /> Add repository
                </button>
              </div>
              {repos.map((repo, idx) => (
                <div key={idx} className="panel stack">
                  <div className="settings-grid">
                    <label className="field">
                      Repo ID
                      <input className="mono" value={repo.id} onChange={(e) => updateRepo(idx, { id: e.target.value })} placeholder="my-repo" />
                    </label>
                    <label className="field">
                      Remote URL or path
                      <input className="mono" value={repo.remote} onChange={(e) => updateRepo(idx, { remote: e.target.value })} placeholder="https://github.com/org/repo.git" />
                    </label>
                    <label className="field">
                      Watched branches (comma-separated)
                      <input
                        className="mono"
                        value={repo.watch_branches.join(", ")}
                        onChange={(e) => updateRepo(idx, { watch_branches: splitList(e.target.value) })}
                      />
                    </label>
                    <label className="field">
                      SCM token secret name (optional)
                      <input
                        className="mono"
                        value={repo.scm_token_env ?? ""}
                        onChange={(e) => updateRepo(idx, { scm_token_env: e.target.value || null })}
                        placeholder="GITHUB_TOKEN"
                      />
                    </label>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="button button-ghost"
                      onClick={() => setRepos((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove repository
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="settings-grid">
              <label className="field">
                Autonomous tool globs
                <textarea rows={2} className="mono" value={autonomousTools} onChange={(e) => setAutonomousTools(e.target.value)} />
              </label>
              <label className="field">
                Require approval tool globs
                <textarea rows={2} className="mono" value={approvalTools} onChange={(e) => setApprovalTools(e.target.value)} />
              </label>
              <label className="field">
                Denied tool globs
                <textarea rows={2} className="mono" value={denyTools} onChange={(e) => setDenyTools(e.target.value)} />
              </label>
            </div>

            <label className="field">
              System prompt
              <textarea rows={5} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} placeholder="Instructions saved to ~/.config/feno/prompts/<agent-id>.md" />
            </label>

            <div className="cluster">
              <button type="submit" className="button button-primary" disabled={models.length === 0 || saveAgent.isPending}>
                {saveAgent.isPending ? "Saving…" : "Save agent"}
              </button>
            </div>
            {feedback && (
              <p role={feedback.error ? "alert" : "status"} className={`notice ${feedback.error ? "notice-danger" : ""}`}>
                {feedback.text}
              </p>
            )}
          </form>
        )}
      </section>
    </div>
  );
}
