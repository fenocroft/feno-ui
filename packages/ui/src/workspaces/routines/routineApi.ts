import type { RoutineFileResponse } from "../../api/feno-api-types";
import { studioQuery, type StudioConnection } from "../skills/studioApi";

export function routinePath(id: string) {
  return `/v1/routines/${encodeURIComponent(id)}`;
}

export function routineFileQuery(connection: StudioConnection, id: string) {
  return studioQuery<RoutineFileResponse>(connection, `${routinePath(id)}/file`, "routines", "file", id);
}
