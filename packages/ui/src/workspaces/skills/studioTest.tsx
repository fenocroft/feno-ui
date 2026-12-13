import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { vi } from "vitest";
import type { DaemonTransport } from "../../api/transport";
import type { StudioProps } from "./studioApi";

export const agentResponse = {
  agents: [{ id: "reviewer", status: "idle", model_id: "local", repos: [{ id: "org/app", watch_branches: ["main"] }] }],
};

export function renderStudio(
  Workspace: ComponentType<StudioProps>,
  handle: (method: string, path: string, body?: unknown) => unknown,
) {
  const request = vi.fn(async (_daemonId: string, method: string, path: string, body?: unknown) => {
    if (method === "GET" && path === "/v1/agents") return agentResponse;
    return handle(method, path, body);
  });
  const transport: DaemonTransport = {
    listDaemons: async () => [],
    request: async <T,>(...args: Parameters<DaemonTransport["request"]>) => await request(...args) as T,
    subscribeEvents: () => () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(<QueryClientProvider client={client}>
    <Workspace daemonId="origin" daemons={[]} transport={transport} />
  </QueryClientProvider>);
  return { request, user: userEvent.setup() };
}
