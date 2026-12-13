import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { DaemonTransport } from "./transport";

export function daemonQuery<T>(
  transport: DaemonTransport,
  daemonId: string,
  resource: string,
  path: string,
  ...params: unknown[]
) {
  return queryOptions({
    queryKey: [daemonId, resource, ...params],
    queryFn: () => transport.request<T>(daemonId, "GET", path),
  });
}

export function useDaemonMutation<T, TBody = void>(
  transport: DaemonTransport,
  daemonId: string,
  method: string,
  path: string | ((body: TBody) => string),
  invalidateResources: readonly string[] = [],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => transport.request<T>(
      daemonId, method, typeof path === "string" ? path : path(body), body,
    ),
    onSuccess: async () => {
      await Promise.all(invalidateResources.map((resource) =>
        queryClient.invalidateQueries({ queryKey: [daemonId, resource] }),
      ));
    },
  });
}
