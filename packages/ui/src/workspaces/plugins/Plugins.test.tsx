import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { DaemonInfo } from "../../api/feno-api-types";
import { DaemonRequestError, type DaemonConnectionSummary, type DaemonTransport } from "../../api/transport";
import Plugins from "./Plugins";

it("filters the catalog, previews budgets, enables for an agent, and discovers live capabilities on demand", async () => {
  const info: DaemonInfo = {
    instance_id: "home", hostname: "home", version: "0.1.0", os: "linux", arch: "x86_64", uptime_ms: 1000,
    pending_approvals_count: 0, active_runs_count: 0, caller_role: "admin",
    setup_needed: false, restart_required: false, tcp_listening: false, supervised: false,
    token_budgets_per_agent: {
      review: { context_window: 65_536, system_tokens: 1000, skill_tokens: 200, schema_tokens: 33_000, memory_tokens: 50 },
    },
  };
  const daemon: DaemonConnectionSummary = {
    id: "home", label: "Home", kind: "remote_ssh", status: "connected", pendingApprovals: 0, activeRuns: 0, info,
  };
  const base = {
    description: "An integration", installed: false, installed_methods: [], enabled: false, enabled_agents: [],
    connected: false, tools_count: 0, schema_tokens: 0, events_supported: false, last_error: null, required_host_env: [],
  };
  const tools = {
    ...base, id: "repo-tools", name: "Repository tools",
    catalog: {
      tier: "official", capabilities: { roles: ["tools"], events: [], estimated_schema_tokens: 768 },
      distribution: { kind: "native_binary" },
    },
  };
  const chat = {
    ...base, id: "chat", name: "Chat bridge",
    catalog: {
      tier: "community", capabilities: { roles: ["feno_chat"], events: [], estimated_schema_tokens: 100 },
      distribution: { kind: "native_binary" },
    },
  };
  let enabled = false;
  let discoveryCalls = 0;
  const request = vi.fn((_daemon: string, method: string, path: string, _body?: unknown) => {
    if (path === "/v1/daemon/info") return info;
    if (path === "/v1/agents") return { agents: [{ id: "ops" }, { id: "review" }] };
    const row = { ...tools, installed: enabled, enabled, connected: enabled, enabled_agents: enabled ? ["review"] : [], schema_tokens: enabled ? 768 : 0 };
    if (path === "/v1/plugins/catalog") return { plugins: [row, chat] };
    if (method === "POST" && path.endsWith("/install")) return { id: tools.id, message: "Installed" };
    if (method === "POST" && path.endsWith("/enable")) {
      enabled = true;
      return { ...row, installed: true, connected: true, enabled: true, enabled_agents: ["review"] };
    }
    if (method === "GET" && path === "/v1/plugins/repo-tools/discovery") {
      discoveryCalls += 1;
      if (discoveryCalls === 1) throw new DaemonRequestError("could not discover MCP plugin capabilities", 503);
      return {
        tools: [{ name: "get_issue", description: "Load an issue by number." }, { name: "list_labels", description: null }],
        events: [{ name: "issue.labeled" }],
      };
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });
  const transport: DaemonTransport = {
    listDaemons: async () => [daemon],
    subscribeEvents: () => () => {},
    request: async <T,>(...args: Parameters<DaemonTransport["request"]>) => request(...args) as T,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Plugins daemonId="home" daemons={[daemon]} transport={transport} /></QueryClientProvider>);

  const user = userEvent.setup();
  expect(await screen.findByText("~768 schema tokens")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Chat bridge" })).toBeInTheDocument();
  await user.click(screen.getByLabelText("Connection details for Repository tools"));
  expect(await screen.findByText("Enable this plugin to inspect its live tools and events.")).toBeInTheDocument();
  expect(discoveryCalls).toBe(0);
  await user.click(screen.getByLabelText("Connection details for Repository tools"));
  await user.selectOptions(screen.getByLabelText("Role"), "tools");
  expect(screen.queryByRole("heading", { name: "Chat bridge" })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Tier"), "community");
  expect(screen.getByText("No plugins match these filters.")).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Tier"), "official");

  await user.selectOptions(screen.getByLabelText("Context window"), "32768");
  expect(screen.getByText(/1,482 tokens over budget/)).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Context window"), "131072");
  expect(screen.queryByText(/tokens over budget/)).not.toBeInTheDocument();

  await user.selectOptions(screen.getByLabelText("Enable for agent"), "review");
  await user.click(screen.getByRole("button", { name: "Install & enable for agent" }));
  expect(await screen.findByText("Connected")).toBeInTheDocument();
  expect(screen.getByText("Attached MCP tool schemas:")).toHaveTextContent("Attached MCP tool schemas: 768");
  expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
    ["home", "POST", "/v1/plugins/repo-tools/install", { method: "auto" }],
    ["home", "POST", "/v1/plugins/repo-tools/enable", { agent_id: "review" }],
  ]);
  expect(discoveryCalls).toBe(0);
  await user.click(screen.getByLabelText("Connection details for Repository tools"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load live tools and events.");
  expect(request).toHaveBeenCalledWith("home", "GET", "/v1/plugins/repo-tools/discovery");
  expect(discoveryCalls).toBe(1);

  await user.click(screen.getByRole("button", { name: "Retry discovery" }));
  expect(await screen.findByRole("heading", { name: "Live tools (2)" })).toBeInTheDocument();
  expect(screen.getByText("get_issue")).toBeInTheDocument();
  expect(screen.getByText("Load an issue by number.")).toBeInTheDocument();
  expect(screen.getByText("list_labels")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Live events (1)" })).toBeInTheDocument();
  expect(screen.getByText("issue.labeled")).toBeInTheDocument();
  expect(discoveryCalls).toBe(2);
});
