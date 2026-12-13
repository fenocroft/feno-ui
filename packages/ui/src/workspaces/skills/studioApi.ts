import { daemonQuery } from "../../api/queries";
import type { ListAgentsResponse } from "../../api/feno-api-types";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";

export interface StudioConnection {
  daemonId: string;
  transport: DaemonTransport;
}

export interface StudioProps extends StudioConnection {
  daemons: DaemonConnectionSummary[];
  runId?: string;
}

export function studioQuery<T>(
  { daemonId, transport }: StudioConnection,
  path: string,
  resource: string,
  ...key: string[]
) {
  return daemonQuery<T>(transport, daemonId, resource, path, ...key);
}

export function agentsQuery(connection: StudioConnection) {
  return studioQuery<ListAgentsResponse>(connection, "/v1/agents", "agents");
}
