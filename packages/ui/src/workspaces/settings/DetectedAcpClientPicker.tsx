import { CheckCircle2, Download, Globe, RefreshCw, Terminal, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { DaemonTransport } from "../../api/transport";
import {
  getDetectedAcpEntries,
  resolveAcpClientConfig,
  useAcpRegistry,
  type ResolvedAcpClientConfig,
} from "./acpClients";

export type AcpSelectionKey = "custom" | "remote" | (string & {});

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  selectedKey: AcpSelectionKey;
  onSelectClient: (client: ResolvedAcpClientConfig) => void;
  onSelectCustom: () => void;
  onSelectRemote: () => void;
  onOpenInstaller: () => void;
  /** Automatically select the first detected client when none is chosen yet. */
  autoSelectFirst?: boolean;
  activeNotes?: string;
}

export default function DetectedAcpClientPicker({
  daemonId,
  transport,
  selectedKey,
  onSelectClient,
  onSelectCustom,
  onSelectRemote,
  onOpenInstaller,
  autoSelectFirst = false,
  activeNotes,
}: Props) {
  const registry = useAcpRegistry(daemonId, transport, true);
  const autoSelectedRef = useRef(false);

  const detected = useMemo(
    () => getDetectedAcpEntries(registry.data?.agents ?? []),
    [registry.data?.agents],
  );

  useEffect(() => {
    if (!autoSelectFirst || autoSelectedRef.current) return;
    if (selectedKey !== "") return;
    const first = detected[0];
    if (!first) return;
    autoSelectedRef.current = true;
    onSelectClient(resolveAcpClientConfig(first));
  }, [autoSelectFirst, detected, onSelectClient, selectedKey]);

  return (
    <div className="acp-picker stack" aria-label="ACP client selection">
      <div className="panel-header">
        <div>
          <strong>ACP client</strong>
          <p className="muted">
            Select a detected ACP client to auto-fill its command and security settings, or configure a
            custom or remote connection.
          </p>
        </div>
        <div className="cluster">
          <button
            type="button"
            className="button button-ghost"
            aria-label="Re-detect ACP clients"
            disabled={registry.isFetching}
            onClick={() => void registry.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />{" "}
            {registry.isFetching ? "Scanning…" : "Re-scan"}
          </button>
          <button type="button" className="button button-primary" onClick={onOpenInstaller}>
            <Download size={14} aria-hidden="true" /> Install ACP clients
          </button>
        </div>
      </div>

      {registry.isPending && <p role="status" className="muted">Detecting installed ACP clients…</p>}

      {registry.isError && (
        <p role="alert" className="notice notice-danger">
          Could not scan installed ACP clients. You can still enter a custom ACP command or remote URL below.
        </p>
      )}

      {!registry.isPending && (
        <div className="stack" style={{ gap: "0.65rem" }}>
          {detected.length > 0 ? (
            <div className="acp-client-grid" role="group" aria-label="Detected ACP clients">
              {detected.map((agent) => {
                const resolved = resolveAcpClientConfig(agent);
                const active = selectedKey === agent.id;
                return (
                  <button
                    key={agent.id}
                    type="button"
                    className={`acp-client-option ${active ? "is-selected" : ""}`}
                    aria-pressed={active}
                    onClick={() => onSelectClient(resolved)}
                  >
                    <div className="acp-client-option-head">
                      <strong>{agent.name}</strong>
                      <span className="badge badge-ok">
                        {resolved.source === "installed" ? (
                          <>
                            <CheckCircle2 size={11} aria-hidden="true" /> installed
                          </>
                        ) : (
                          <>
                            <Terminal size={11} aria-hidden="true" /> on PATH
                          </>
                        )}
                      </span>
                    </div>
                    <span className="muted mono acp-client-option-sub">
                      {agent.id} · v{resolved.version}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            !registry.isError && (
              <div className="notice acp-empty-notice">
                <span>
                  No ACP clients detected on this host yet. Install one from the ACP Clients catalog, or
                  use a custom CLI / remote ACP server.
                </span>
              </div>
            )
          )}

          <div className="cluster" role="group" aria-label="Manual ACP connection options">
            <button
              type="button"
              className="button button-ghost"
              data-active={selectedKey === "custom"}
              onClick={onSelectCustom}
            >
              <Wrench size={14} aria-hidden="true" /> Custom local CLI (stdio)
            </button>
            <button
              type="button"
              className="button button-ghost"
              data-active={selectedKey === "remote"}
              onClick={onSelectRemote}
            >
              <Globe size={14} aria-hidden="true" /> Remote ACP server
            </button>
          </div>
        </div>
      )}

      {activeNotes && <p className="muted acp-picker-note">{activeNotes}</p>}
    </div>
  );
}
