import { Layers3, Monitor, Server } from "lucide-react";
import type { DaemonConnectionSummary, DaemonStatus } from "../api/transport";

export const statusLabel: Record<DaemonStatus, string> = {
  connected: "Connected", reconnecting: "Reconnecting", offline: "Offline", auth_required: "Sign-in required",
};

export function DaemonRail({ daemons, selected, select, allApprovals, canUnify }: {
  daemons: DaemonConnectionSummary[];
  selected?: string;
  select: (id: string) => void;
  allApprovals: number;
  canUnify: boolean;
}) {
  return (
    <div className="daemon-rail">
      <p className="eyebrow">Connections <span>{daemons.length}</span></p>
      {canUnify && (
        <button type="button" className="daemon-choice unified-choice" aria-pressed={selected === "all"}
          onClick={() => select("all")}>
          <Layers3 size={17} aria-hidden="true" />
          <span>Unified inbox</span>
          <span className="rail-count" aria-label={`${allApprovals} pending approvals`}>{allApprovals}</span>
        </button>
      )}
      {daemons.map((daemon) => {
        const Icon = daemon.kind === "local_unix" ? Monitor : Server;
        return (
          <button type="button" key={daemon.id} className="daemon-choice" aria-pressed={selected === daemon.id}
            onClick={() => select(daemon.id)} title={daemon.diagnostic}>
            <Icon size={17} aria-hidden="true" />
            <span className="daemon-choice-text">
              <strong>{daemon.label}</strong>
              <small><span className="status-dot" data-status={daemon.status} />{statusLabel[daemon.status]}</small>
            </span>
            {daemon.pendingApprovals > 0 && (
              <span className="rail-count" aria-label={`${daemon.pendingApprovals} pending approvals`}>
                {daemon.pendingApprovals}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
