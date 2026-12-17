import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";
import Settings from "./Settings";

type RequestArgs = Parameters<DaemonTransport["request"]>;

function mountSettings(
  requestImpl: (...args: RequestArgs) => unknown,
  section: "overview" | "setup" | "providers" | "acp" | "agents" | "daemon" | "secrets" | "tokens",
  kind: DaemonConnectionSummary["kind"] = "browser_origin",
  role: "admin" | "viewer" = "admin",
) {
  const request = vi.fn(requestImpl);
  const daemon: DaemonConnectionSummary = {
    id: kind === "browser_origin" ? "origin" : "remote",
    label: "Home server", kind, status: "connected", pendingApprovals: 0, activeRuns: 0,
    info: {
      instance_id: "home", hostname: "home", version: "0.1.0", os: "linux", arch: "x86_64", uptime_ms: 1000,
      pending_approvals_count: 0, active_runs_count: 0, caller_role: role, token_budgets_per_agent: {},
      setup_needed: false, restart_required: false, tcp_listening: false, supervised: false,
    },
  };
  const transport: DaemonTransport = {
    listDaemons: async () => [daemon],
    subscribeEvents: () => () => {},
    request: async <T,>(...args: RequestArgs) => await request(...args) as T,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute();
  const routeTree = root.addChildren((["overview", "setup", "providers", "acp", "agents", "daemon", "secrets", "tokens"] as const).map((page) => createRoute({
    getParentRoute: () => root,
    path: `/settings/${page}`,
    component: () => <Settings daemonId={daemon.id} transport={transport} daemons={[daemon]} section={page} />,
  })));
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/settings/${section}`] }),
  });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return { client, request };
}

describe("Daemon settings", () => {
  beforeEach(() => { vi.spyOn(window, "scrollTo").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("clears a submitted secret immediately and caches only its status", async () => {
    let resolveSave: () => void = () => {};
    const saving = new Promise<void>((resolve) => { resolveSave = resolve; });
    let configured = false;
    const { client, request } = mountSettings(async (_daemon, method, path) => {
      if (method === "GET" && path === "/v1/secrets") {
        return [{ key: "FENO_EXAMPLE", configured, updated_at: null }];
      }
      if (method === "PUT" && path === "/v1/secrets/FENO_EXAMPLE") {
        await saving;
        configured = true;
        return;
      }
      throw new Error(`Unexpected ${method} ${path}`);
    }, "secrets");

    expect(await screen.findByText("Missing !")).toBeInTheDocument();
    const field = screen.getByLabelText("New value for FENO_EXAMPLE");
    expect(field).toHaveAttribute("type", "password");
    fireEvent.change(field, { target: { value: "sensitive-example-value" } });
    fireEvent.click(screen.getByRole("button", { name: "Set secret" }));

    expect(field).toHaveValue("");
    expect(request).toHaveBeenCalledWith("origin", "PUT", "/v1/secrets/FENO_EXAMPLE", { value: "sensitive-example-value" });
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    resolveSave();
    expect(await screen.findByText("Configured ✓")).toBeInTheDocument();
    expect(JSON.stringify(client.getQueryData(["origin", "secrets"]))).not.toContain("sensitive-example-value");
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it("shows read-only secret status to a viewer", async () => {
    mountSettings(() => [{ key: "FENO_EXAMPLE", configured: true, updated_at: null }], "secrets", "browser_origin", "viewer");
    expect(await screen.findByText("Configured ✓")).toBeInTheDocument();
    expect(screen.queryByLabelText(/new value/i)).not.toBeInTheDocument();
  });

  it("offers a one-time browser token and pairing code without putting the bearer in the query cache", async () => {
    const token = "feno_pat_test_bearer";
    const metadata = {
      id: "test-token", name: "Phone", role: "approver", token_prefix: "feno_pat_test",
      created_at: 1000, expires_at: null, last_used_at: null, revoked_at: null,
    };
    let created = false;
    const { client, request } = mountSettings((_daemon, method) => {
      if (method === "POST") {
        created = true;
        return { ...metadata, token };
      }
      return { tokens: created ? [metadata] : [] };
    }, "tokens");

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Token name"), "Phone");
    await user.selectOptions(screen.getByLabelText("Token role"), "approver");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    expect(request).toHaveBeenCalledWith("origin", "POST", "/v1/auth/tokens", { name: "Phone", role: "approver" });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Bearer token")).toHaveValue(token);
    const url = new URL((screen.getByLabelText("Mobile pairing URL") as HTMLInputElement).value);
    expect(url.origin).toBe(window.location.origin);
    expect(url.search).toBe("");
    expect(new URLSearchParams(url.hash.slice(1)).get("token")).toBe(token);
    expect(screen.getByTitle("Mobile pairing QR code")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await navigator.clipboard.readText()).toBe(token);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText("Bearer token")).not.toBeInTheDocument();
    expect(await screen.findByText("Phone")).toBeInTheDocument();
    expect(JSON.stringify(client.getQueryData(["origin", "tokens"]))).not.toContain(token);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it("lets desktop admins revoke token metadata without offering a mint or pairing action", async () => {
    let revoked = false;
    const { request } = mountSettings((_daemon, method) => {
      if (method === "DELETE") revoked = true;
      return { tokens: [{
        id: "token-id", name: "Laptop", role: "viewer", token_prefix: "feno_pat_example",
        created_at: 1000, expires_at: null, last_used_at: null, revoked_at: revoked ? 2000 : null,
      }] };
    }, "tokens", "remote_https");
    const user = userEvent.setup();
    const revoke = await screen.findByRole("button", { name: "Revoke Laptop" });
    expect(screen.getByRole("link", { name: "Secrets vault" })).toHaveAttribute("href", "/settings/secrets?daemon=remote");
    expect(screen.queryByRole("button", { name: "Create token" })).not.toBeInTheDocument();
    await user.click(revoke);
    expect(request).not.toHaveBeenCalledWith("remote", "DELETE", expect.anything());
    await user.click(screen.getByRole("button", { name: "Confirm revoke Laptop" }));
    expect(await screen.findByText("Revoked")).toBeInTheDocument();
    await waitFor(() => expect(request).toHaveBeenCalledWith("remote", "DELETE", "/v1/auth/tokens/token-id"));
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });

  it("guides admins through the setup wizard from doctor check to provider and agent creation", async () => {
    const emptyConfig = {
      daemon: {
        config_path: "/home/u/.config/feno/fenod.toml",
        control_unix_socket: "/run/user/1000/feno/control.sock",
        control_tcp_bind: null,
        control_bearer_token_env: null,
        webhook_secret_env: null,
        public_webhook_base_url: null,
        routines_dir: "/home/u/.config/feno/routines",
        state_db: "/home/u/.local/share/feno/state.db",
        mirror_dir: "/home/u/.local/share/feno/mirrors",
        worktree_dir: "/home/u/.local/share/feno/worktrees",
        socket_dir: "/run/user/1000/feno",
      },
      providers: [],
      models: [],
      agents: [],
      chat: { status_edit_interval_ms: 1500, diff_preview_max_chars: 3000, approvers: [], steerers: [], viewers: [] },
      setup_needed: true,
      restart_required: false,
      supervised: true,
    };
    const { request } = mountSettings((_daemon, method, path) => {
      if (path === "/v1/doctor") {
        return {
          ok: true,
          recommended_croft_kind: "native",
          checks: [{ name: "native_sandbox", status: "ok", detail: "bwrap ready" }],
        };
      }
      if (path === "/v1/config") return emptyConfig;
      if (method === "POST" && path === "/v1/config/providers/test") {
        return { reachable: true, status_code: 200, latency_ms: 12, models: ["qwen3:30b"], message: "Connected (HTTP 200, 12ms) — discovered 1 model(s)." };
      }
      if (method === "PUT") return { ...emptyConfig, setup_needed: false };
      if (path === "/v1/plugins/catalog") return { plugins: [] };
      return {};
    }, "setup");

    const user = userEvent.setup();
    expect(await screen.findByText("bwrap ready")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continue to AI provider" }));
    await user.click(screen.getByRole("button", { name: /Test connection/ }));
    expect(await screen.findByText(/discovered 1 model/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save provider & continue" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(
      "origin", "PUT", "/v1/config/providers/ollama", expect.objectContaining({ protocol: "openai_chat" }),
    ));
    await waitFor(() => expect(request).toHaveBeenCalledWith(
      "origin", "PUT", "/v1/config/models/primary", expect.objectContaining({ provider: "ollama", model: "qwen3:30b" }),
    ));
    expect(await screen.findByRole("button", { name: "Create agent & continue" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create agent & continue" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(
      "origin", "PUT", "/v1/config/agents/workstation", expect.objectContaining({ croft_kind: "native" }),
    ));
    expect(await screen.findByText(/Your daemon is configured and live/)).toBeInTheDocument();
  });

  it("enforces explicit policy-bypass acknowledgement for croft ACP config mounts", async () => {
    const baseConfig = {
      daemon: {
        config_path: "/home/u/.config/feno/fenod.toml",
        control_unix_socket: "/run/user/1000/feno/control.sock",
        control_tcp_bind: null,
        control_bearer_token_env: null,
        webhook_secret_env: null,
        public_webhook_base_url: null,
        routines_dir: "/home/u/.config/feno/routines",
        state_db: "/home/u/.local/share/feno/state.db",
        mirror_dir: "/home/u/.local/share/feno/mirrors",
        worktree_dir: "/home/u/.local/share/feno/worktrees",
        socket_dir: "/run/user/1000/feno",
      },
      providers: [],
      models: [],
      agents: [],
      chat: { status_edit_interval_ms: 1500, diff_preview_max_chars: 3000, approvers: [], steerers: [], viewers: [] },
      setup_needed: false,
      restart_required: false,
      supervised: true,
    };

    const { request } = mountSettings((_daemon, method, path) => {
      if (path === "/v1/config") return baseConfig;
      if (path === "/v1/acp/registry") {
        return { version: "1.0.0", source: "cache", fetched_at_ms: 1700000000000, agents: [] };
      }
      if (method === "PUT") return baseConfig;
      return {};
    }, "providers");

    const user = userEvent.setup();
    await screen.findByText("AI model providers");

    await user.type(screen.getByLabelText("Provider ID"), "claude_sub");
    await user.selectOptions(screen.getByLabelText("Protocol"), "acp");
    await user.selectOptions(
      screen.getByLabelText("Sandbox & credential mode"),
      "croft_mount",
    );

    expect(screen.getByText(/Policy bypass warning/)).toBeInTheDocument();

    // Saving without acknowledging the bypass must be blocked client-side.
    await user.click(screen.getByRole("button", { name: "Save provider" }));
    expect(await screen.findByText(/explicitly acknowledge the Zero Secrets policy bypass/i)).toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith(
      "origin",
      "PUT",
      "/v1/config/providers/claude_sub",
      expect.anything(),
    );

    // Acknowledge and save.
    await user.click(screen.getByLabelText(/I understand this mounts provider credentials/i));
    await user.click(screen.getByRole("button", { name: "Save provider" }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "origin",
        "PUT",
        "/v1/config/providers/claude_sub",
        expect.objectContaining({
          protocol: "acp",
          acp: expect.objectContaining({
            transport: "stdio",
            sandbox: "croft",
            allow_credentials_in_croft: true,
            config_mounts: [
              expect.objectContaining({ host_path: "~/.claude", readonly: false }),
            ],
          }),
        }),
      ),
    );
  });

  it("installs an ACP adapter from the dedicated installer screen and populates the provider form", async () => {
    const baseConfig = {
      daemon: {
        config_path: "/home/u/.config/feno/fenod.toml",
        control_unix_socket: "/run/user/1000/feno/control.sock",
        control_tcp_bind: null,
        control_bearer_token_env: null,
        webhook_secret_env: null,
        public_webhook_base_url: null,
        routines_dir: "/home/u/.config/feno/routines",
        state_db: "/home/u/.local/share/feno/state.db",
        mirror_dir: "/home/u/.local/share/feno/mirrors",
        worktree_dir: "/home/u/.local/share/feno/worktrees",
        socket_dir: "/run/user/1000/feno",
      },
      providers: [],
      models: [],
      agents: [],
      chat: { status_edit_interval_ms: 1500, diff_preview_max_chars: 3000, approvers: [], steerers: [], viewers: [] },
      setup_needed: false,
      restart_required: false,
      supervised: true,
    };

    let installed = false;
    const { request } = mountSettings((_daemon, method, path) => {
      if (path === "/v1/config") return baseConfig;
      if (path === "/v1/acp/registry") {
        return {
          version: "1.0.0",
          source: "remote",
          fetched_at_ms: 1700000000000,
          agents: [
            {
              id: "claude-acp",
              name: "Claude Agent",
              version: "0.25.0",
              description: "ACP adapter for Claude Code",
              supported_methods: ["binary", "npx"],
              installed,
              installed_method: installed ? "binary" : undefined,
              installed_command: installed
                ? "/home/u/.local/share/feno/acp/claude-acp/0.25.0/claude-agent-acp"
                : undefined,
              installed_args: [],
              preset_hint: {
                api_key_env: "ANTHROPIC_API_KEY",
                upstream_url: "https://api.anthropic.com",
                upstream_auth_header: "x-api-key",
                upstream_env_url_var: "ANTHROPIC_BASE_URL",
                upstream_env_key_var: "ANTHROPIC_API_KEY",
                config_host_path: "~/.claude",
              },
            },
          ],
        };
      }
      if (method === "POST" && path === "/v1/acp/registry/claude-acp/install") {
        installed = true;
        return {
          id: "claude-acp",
          name: "Claude Agent",
          version: "0.25.0",
          method: "binary",
          install_dir: "/home/u/.local/share/feno/acp/claude-acp/0.25.0",
          command: "/home/u/.local/share/feno/acp/claude-acp/0.25.0/claude-agent-acp",
          args: [],
          env: {},
          suggested_acp: {
            transport: "stdio",
            sandbox: "croft",
            command: "/home/u/.local/share/feno/acp/claude-acp/0.25.0/claude-agent-acp",
            args: [],
            env_passthrough: [],
            env_from_host: {},
            allow_credentials_in_croft: false,
            config_mounts: [],
            ro_mounts: [],
            config_options: {},
          },
          suggested_api_key_env: "ANTHROPIC_API_KEY",
        };
      }
      return {};
    }, "providers");

    const user = userEvent.setup();
    await screen.findByText("AI model providers");
    await user.selectOptions(screen.getByLabelText("Protocol"), "acp");

    // Inline registry catalog should not be embedded in the provider form.
    expect(screen.queryByLabelText("Search ACP clients")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Install ACP clients/i }));
    expect(await screen.findByText("Install & manage ACP clients")).toBeInTheDocument();
    expect(await screen.findByText("Claude Agent")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Install adapter/i }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "origin",
        "POST",
        "/v1/acp/registry/claude-acp/install",
        { method: "auto" },
      ),
    );

    await user.click(await screen.findByRole("button", { name: /Use in provider form Claude Agent/i }));
    expect(await screen.findByText("AI model providers")).toBeInTheDocument();
    expect(screen.getByLabelText("ACP command")).toHaveValue(
      "/home/u/.local/share/feno/acp/claude-acp/0.25.0/claude-agent-acp",
    );
    expect(screen.getByLabelText("Provider ID")).toHaveValue("claude_acp");
  });

  it("unifies ACP under one preset in SetupWizard, auto-populates detected clients, and supports custom CLI", async () => {
    const emptyConfig = {
      daemon: {
        config_path: "/home/u/.config/feno/fenod.toml",
        control_unix_socket: "/run/user/1000/feno/control.sock",
        control_tcp_bind: null,
        control_bearer_token_env: null,
        webhook_secret_env: null,
        public_webhook_base_url: null,
        routines_dir: "/home/u/.config/feno/routines",
        state_db: "/home/u/.local/share/feno/state.db",
        mirror_dir: "/home/u/.local/share/feno/mirrors",
        worktree_dir: "/home/u/.local/share/feno/worktrees",
        socket_dir: "/run/user/1000/feno",
      },
      providers: [],
      models: [],
      agents: [],
      chat: { status_edit_interval_ms: 1500, diff_preview_max_chars: 3000, approvers: [], steerers: [], viewers: [] },
      setup_needed: true,
      restart_required: false,
      supervised: true,
    };

    const { request } = mountSettings((_daemon, method, path) => {
      if (path === "/v1/doctor") {
        return { ok: true, recommended_croft_kind: "native", checks: [{ name: "native_sandbox", status: "ok", detail: "bwrap ready" }] };
      }
      if (path === "/v1/config") return emptyConfig;
      if (path === "/v1/acp/registry") {
        return {
          version: "1.0.0",
          source: "cache",
          fetched_at_ms: 1700000000000,
          agents: [
            {
              id: "claude-acp",
              name: "Claude Agent",
              version: "0.25.0",
              description: "ACP adapter for Claude Code",
              supported_methods: ["binary"],
              installed: true,
              installed_version: "0.25.0",
              installed_method: "binary",
              installed_command: "/home/u/.local/share/feno/acp/claude-acp/0.25.0/claude-agent-acp",
              installed_args: [],
              preset_hint: {
                api_key_env: "ANTHROPIC_API_KEY",
                upstream_url: "https://api.anthropic.com",
                upstream_auth_header: "x-api-key",
                upstream_env_url_var: "ANTHROPIC_BASE_URL",
                upstream_env_key_var: "ANTHROPIC_API_KEY",
                config_host_path: "~/.claude",
              },
            },
            {
              id: "antigravity-acp",
              name: "Antigravity",
              version: "1.0.0",
              description: "Google Antigravity CLI with ACP support",
              supported_methods: ["binary"],
              installed: false,
              installed_args: [],
              on_path_command: "/home/u/bin/Antigravity/antigravity",
              default_command: "antigravity",
              default_args: ["acp", "--process-per-session"],
              default_env: {},
            },
            {
              id: "gemini",
              name: "Gemini CLI",
              version: "0.3.0",
              description: "Google Gemini CLI",
              supported_methods: ["npx"],
              installed: false,
              installed_args: [],
              on_path_command: "/usr/bin/gemini",
              default_command: "gemini-cli",
              default_args: ["--acp"],
              default_env: {},
              preset_hint: {
                api_key_env: "GEMINI_API_KEY",
                upstream_url: "https://generativelanguage.googleapis.com",
                upstream_auth_header: "x-goog-api-key",
                upstream_env_url_var: "GOOGLE_GEMINI_BASE_URL",
                upstream_env_key_var: "GEMINI_API_KEY",
                config_host_path: "~/.gemini",
              },
            },
            {
              id: "amp-acp",
              name: "Amp",
              version: "0.13.0",
              description: "Not installed adapter",
              supported_methods: ["binary"],
              installed: false,
              installed_args: [],
            },
          ],
        };
      }
      if (method === "PUT") return { ...emptyConfig, setup_needed: false };
      return {};
    }, "setup");

    const user = userEvent.setup();
    await screen.findByText("bwrap ready");
    await user.click(screen.getByRole("button", { name: "Continue to AI provider" }));

    // Simplified provider preset bar: only one ACP option instead of 6 separate ACP buttons.
    expect(screen.queryByRole("button", { name: "Claude Code (ACP)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gemini CLI (ACP)" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ACP Agent" }));

    // Only detected clients are shown; uninstalled registry entries stay out of onboarding.
    expect(await screen.findByRole("button", { name: /Claude Agent/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Gemini CLI/i })).toBeInTheDocument();
    expect(screen.queryByText("Amp")).not.toBeInTheDocument();

    // First detected client auto-populates the form immediately.
    await waitFor(() => {
      expect(screen.getByLabelText("Provider ID")).toHaveValue("claude_acp");
      expect(screen.getByLabelText("ACP command")).toHaveValue(
        "/home/u/.local/share/feno/acp/claude-acp/0.25.0/claude-agent-acp",
      );
      expect(screen.getByLabelText(/API key secret name/i)).toHaveValue("ANTHROPIC_API_KEY");
    });

    // Selecting Antigravity populates executable and registry-declared args directly from distribution metadata.
    await user.click(screen.getByRole("button", { name: /Antigravity/i }));
    expect(screen.getByLabelText("Provider ID")).toHaveValue("antigravity_acp");
    expect(screen.getByLabelText("ACP command")).toHaveValue("/home/u/bin/Antigravity/antigravity");
    expect(screen.getByLabelText("Arguments (space-separated)")).toHaveValue("acp --process-per-session");

    // Selecting another detected client repopulates all fields including default CLI args.
    await user.click(screen.getByRole("button", { name: /Gemini CLI/i }));
    expect(screen.getByLabelText("Provider ID")).toHaveValue("gemini");
    expect(screen.getByLabelText("ACP command")).toHaveValue("/usr/bin/gemini");
    expect(screen.getByLabelText("Arguments (space-separated)")).toHaveValue("--acp");
    expect(screen.getByLabelText(/API key secret name/i)).toHaveValue("GEMINI_API_KEY");

    // Switching to Custom local CLI clears command/args for manual entry.
    await user.click(screen.getByRole("button", { name: /Custom local CLI/i }));
    await user.clear(screen.getByLabelText("Provider ID"));
    await user.type(screen.getByLabelText("Provider ID"), "agy");
    await user.type(screen.getByLabelText("ACP command"), "agy");
    await user.type(screen.getByLabelText("Arguments (space-separated)"), "acp");
    await user.click(screen.getByRole("button", { name: "Save provider & continue" }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "origin",
        "PUT",
        "/v1/config/providers/agy",
        expect.objectContaining({
          protocol: "acp",
          acp: expect.objectContaining({
            transport: "stdio",
            sandbox: "croft",
            command: "agy",
            args: ["acp"],
          }),
        }),
      ),
    );
  });

  it("exposes a dedicated ACP clients settings screen for installing and managing adapters", async () => {
    mountSettings((_daemon, _method, path) => {
      if (path === "/v1/acp/registry") {
        return {
          version: "1.0.0",
          source: "cache",
          fetched_at_ms: 1700000000000,
          agents: [
            {
              id: "opencode",
              name: "OpenCode",
              version: "1.0.0",
              description: "OpenCode ACP CLI",
              supported_methods: ["binary"],
              installed: false,
              installed_args: [],
              on_path_command: "/usr/bin/opencode",
            },
            {
              id: "amp-acp",
              name: "Amp",
              version: "0.13.0",
              description: "ACP wrapper for Amp",
              supported_methods: ["binary"],
              installed: false,
              installed_args: [],
            },
          ],
        };
      }
      return {};
    }, "acp");

    expect(await screen.findByText("Install & manage ACP clients")).toBeInTheDocument();
    expect(await screen.findByText("Detected on this host (1)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Configure as provider" })).toHaveAttribute(
      "href",
      "/settings/providers?acp=opencode",
    );
  });

  it("auto-discovers provider models in ProvidersSettings and pre-fills model profiles without cross-provider leaks", async () => {
    const cfg = {
      daemon: {
        config_path: "/home/u/.config/feno/fenod.toml",
        control_unix_socket: "/run/user/1000/feno/control.sock",
        control_tcp_bind: null,
        control_bearer_token_env: null,
        webhook_secret_env: null,
        public_webhook_base_url: null,
        routines_dir: "/home/u/.config/feno/routines",
        state_db: "/home/u/.local/share/feno/state.db",
        mirror_dir: "/home/u/.local/share/feno/mirrors",
        worktree_dir: "/home/u/.local/share/feno/worktrees",
        socket_dir: "/run/user/1000/feno",
      },
      providers: [
        {
          id: "ollama",
          protocol: "openai_chat",
          base_url: "http://127.0.0.1:11434/v1",
          api_key_env: "",
          api_key_configured: false,
          max_concurrency: 2,
          enable_explicit_cache_breakpoints: false,
          extra_headers: {},
        },
        {
          id: "anthropic",
          protocol: "anthropic_messages",
          base_url: "https://api.anthropic.com",
          api_key_env: "ANTHROPIC_API_KEY",
          api_key_configured: true,
          max_concurrency: 2,
          enable_explicit_cache_breakpoints: true,
          extra_headers: {},
        },
      ],
      models: [
        {
          id: "local_primary",
          provider: "ollama",
          model: "qwen3:30b",
          max_context_tokens: 65536,
          max_output_tokens: 4096,
          temperature: 0,
        },
        {
          id: "stale_profile",
          provider: "ollama",
          model: "removed-model",
          max_context_tokens: 32768,
          max_output_tokens: 4096,
          temperature: 0,
        },
      ],
      agents: [],
      chat: { status_edit_interval_ms: 1500, diff_preview_max_chars: 3000, approvers: [], steerers: [], viewers: [] },
      setup_needed: false,
      restart_required: false,
      supervised: true,
    };

    const discovery = {
      providers: [
        {
          provider_id: "ollama",
          protocol: "openai_chat",
          reachable: true,
          status_code: 200,
          latency_ms: 6,
          fetched_at_ms: 1700000000000,
          cached: false,
          models: [
            { id: "qwen3:30b", context_window: 65536, is_default: false },
          ],
        },
        {
          provider_id: "anthropic",
          protocol: "anthropic_messages",
          reachable: true,
          status_code: 200,
          latency_ms: 35,
          fetched_at_ms: 1700000000000,
          cached: false,
          models: [
            {
              id: "claude-sonnet-4-5",
              display_name: "Claude Sonnet 4.5",
              context_window: 200000,
              max_output_tokens: 8192,
              is_default: true,
            },
          ],
        },
      ],
      profile_availability: {
        local_primary: "available",
        stale_profile: "unavailable",
      },
    };

    mountSettings((_daemon, method, path) => {
      if (method === "GET" && path === "/v1/config") return cfg;
      if (method === "GET" && path === "/v1/models/discover") return discovery;
      return cfg;
    }, "providers");

    const user = userEvent.setup();
    expect(await screen.findByText("verified")).toBeInTheDocument();
    expect(screen.getByText("not advertised by provider")).toBeInTheDocument();

    // Expand the second provider (anthropic) and click Create profile.
    const modelButtons = screen.getAllByRole("button", { name: /^Models$/i });
    await user.click(modelButtons[1]!);
    expect(await screen.findByText("Claude Sonnet 4.5")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create profile" }));
    expect(screen.getByLabelText("Profile ID")).toHaveValue("anthropic-claude-sonnet-4-5");
    expect(screen.getByLabelText("Model ID")).toHaveValue("claude-sonnet-4-5");
    expect(screen.getByLabelText("Context window (tokens)")).toHaveValue(200000);
    expect(screen.getByLabelText("Max output tokens")).toHaveValue(8192);
  });

  it("surfaces discovered models in AgentsSettings and quick-creates a profile inline", async () => {
    const models: Array<{
      id: string;
      provider: string;
      model: string;
      max_context_tokens: number;
      max_output_tokens: number;
      temperature: number | null;
    }> = [];

    const makeConfig = () => ({
      daemon: {
        config_path: "/home/u/.config/feno/fenod.toml",
        control_unix_socket: "/run/user/1000/feno/control.sock",
        control_tcp_bind: null,
        control_bearer_token_env: null,
        webhook_secret_env: null,
        public_webhook_base_url: null,
        routines_dir: "/home/u/.config/feno/routines",
        state_db: "/home/u/.local/share/feno/state.db",
        mirror_dir: "/home/u/.local/share/feno/mirrors",
        worktree_dir: "/home/u/.local/share/feno/worktrees",
        socket_dir: "/run/user/1000/feno",
      },
      providers: [
        {
          id: "ollama",
          protocol: "openai_chat",
          base_url: "http://127.0.0.1:11434/v1",
          api_key_env: "",
          api_key_configured: false,
          max_concurrency: 2,
          enable_explicit_cache_breakpoints: false,
          extra_headers: {},
        },
      ],
      models: [...models],
      agents: [],
      chat: { status_edit_interval_ms: 1500, diff_preview_max_chars: 3000, approvers: [], steerers: [], viewers: [] },
      setup_needed: true,
      restart_required: false,
      supervised: true,
    });

    const { request } = mountSettings((_daemon, method, path, body) => {
      if (method === "GET" && path === "/v1/config") return makeConfig();
      if (method === "GET" && path === "/v1/models/discover") {
        return {
          providers: [
            {
              provider_id: "ollama",
              protocol: "openai_chat",
              reachable: true,
              status_code: 200,
              latency_ms: 5,
              fetched_at_ms: 1700000000000,
              cached: false,
              models: [
                { id: "qwen3:30b", context_window: 65536, max_output_tokens: 8192, is_default: false },
              ],
            },
          ],
          profile_availability: Object.fromEntries(models.map((m) => [m.id, "available"])),
        };
      }
      if (method === "PUT" && path.startsWith("/v1/config/models/")) {
        const id = decodeURIComponent(path.slice("/v1/config/models/".length));
        const b = body as { provider: string; model: string; max_context_tokens: number; max_output_tokens: number };
        models.push({
          id,
          provider: b.provider,
          model: b.model,
          max_context_tokens: b.max_context_tokens,
          max_output_tokens: b.max_output_tokens,
          temperature: 0,
        });
        return makeConfig();
      }
      if (method === "PUT" && path.startsWith("/v1/config/agents/")) {
        return makeConfig();
      }
      return {};
    }, "agents");

    const user = userEvent.setup();
    // Because 0 model profiles exist yet, the discovered models catalog opens automatically.
    expect(await screen.findByText("qwen3:30b")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create & use" }));
    expect(screen.getByLabelText("New profile ID")).toHaveValue("ollama-qwen3-30b");
    expect(screen.getByLabelText("Quick context window")).toHaveValue(65536);

    await user.click(screen.getByRole("button", { name: "Create & assign" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "origin",
        "PUT",
        "/v1/config/models/ollama-qwen3-30b",
        expect.objectContaining({
          provider: "ollama",
          model: "qwen3:30b",
          max_context_tokens: 65536,
          max_output_tokens: 8192,
        }),
      ),
    );

    await user.type(screen.getByLabelText("Agent ID"), "workstation");
    await user.click(screen.getByRole("button", { name: "Save agent" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "origin",
        "PUT",
        "/v1/config/agents/workstation",
        expect.objectContaining({
          worker_model: "ollama-qwen3-30b",
          gate_model: "ollama-qwen3-30b",
        }),
      ),
    );
  });
});
