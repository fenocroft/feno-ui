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
  section: "secrets" | "tokens",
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
    },
  };
  const transport: DaemonTransport = {
    listDaemons: async () => [daemon],
    subscribeEvents: () => () => {},
    request: async <T,>(...args: RequestArgs) => await request(...args) as T,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute();
  const routeTree = root.addChildren((["secrets", "tokens"] as const).map((page) => createRoute({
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
});
