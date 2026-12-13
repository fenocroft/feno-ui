import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  ApprovalDecisionRequest, ApprovalItem, ListApprovalsResponse, MemoryEntry, UiApprovalDecisionRequest,
} from "../../api/feno-api-types";
import { DaemonRequestError, type DaemonTransport } from "../../api/transport";
import type { RunDetail } from "../runs/runData";

export type Approval = ApprovalItem & {
  policy_rule?: string;
  provenance?: string;
  trusted_origin?: boolean;
};

export type Memory = MemoryEntry;
export type ApprovalList = ListApprovalsResponse & { approvals: Approval[] };
export type QueueEntry = { daemonId: string } & (
  | { kind: "approval"; item: Approval }
  | { kind: "memory"; item: Memory }
);

export function useApprovalDecision(transport: DaemonTransport) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ entry, approved, note }: { entry: QueueEntry } & UiApprovalDecisionRequest) => {
      const id = encodeURIComponent(entry.item.id);
      if (entry.kind === "memory") {
        return transport.request(entry.daemonId, "POST", `/v1/memory/${id}/${approved ? "approve" : "reject"}`);
      }
      const path = `/v1/approvals/${id}/decide`;
      const body: UiApprovalDecisionRequest = { approved, ...(note ? { note } : {}) };
      try {
        return await transport.request(entry.daemonId, "POST", path, body);
      } catch (error) {
        // Older control handlers reject the UI body during JSON extraction, before deciding the approval.
        if (!(error instanceof DaemonRequestError) || error.status !== 422) throw error;
        const legacy: ApprovalDecisionRequest = {
          decision: approved ? "APPROVED" : "DENIED", decided_by: "ui", ...(note ? { note } : {}),
        };
        return transport.request(entry.daemonId, "POST", path, legacy);
      }
    },
    onSuccess: async (_, { entry }) => {
      const { daemonId, item } = entry;
      if (entry.kind === "memory") {
        client.setQueryData<Memory[]>([daemonId, "memory", "quarantined"], (old) =>
          old?.filter((memory) => memory.id !== item.id));
        await client.invalidateQueries({ queryKey: [daemonId, "memory"] });
        return;
      }
      const runId = entry.item.run_id;
      client.setQueryData<ApprovalList>([daemonId, "approvals"], (old) =>
        old && { ...old, approvals: old.approvals.filter((approval) => approval.id !== item.id) });
      client.setQueryData<RunDetail>([daemonId, "run", runId], (old) =>
        old && { ...old, pending_approvals: old.pending_approvals.filter((approval) => approval.id !== item.id) });
      await Promise.all([
        client.invalidateQueries({ queryKey: [daemonId, "approvals"] }),
        client.invalidateQueries({ queryKey: [daemonId, "run", runId] }),
      ]);
    },
  });
}

export function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function text(value: unknown) {
  return typeof value === "string" ? value : undefined;
}
