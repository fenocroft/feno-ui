import { Link } from "@tanstack/react-router";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";
import AccessTokens from "./AccessTokens";
import Secrets from "./Secrets";
import "./settings.css";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  daemons: DaemonConnectionSummary[];
  runId?: string;
  section?: "secrets" | "tokens";
}

export default function Settings({ daemonId, transport, daemons, section = "secrets" }: Props) {
  const daemon = daemons.find(({ id }) => id === daemonId);
  const admin = daemon?.info?.caller_role === "admin";
  const browser = daemon?.kind === "browser_origin" && !("__TAURI_INTERNALS__" in window);
  const search = { daemon: daemon?.kind === "browser_origin" ? undefined : daemonId };

  return (
    <div className="workspace">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Daemon settings</h1>
          {daemon && <p className="muted">{daemon.label}</p>}
        </div>
      </header>
      <nav className="tabs" aria-label="Settings sections">
        <Link className="button button-ghost" to="/settings/secrets" search={search} data-active={section === "secrets"}>Secrets vault</Link>
        <Link className="button button-ghost" to="/settings/tokens" search={search} data-active={section === "tokens"}>Access tokens</Link>
      </nav>
      {section === "secrets" ?
        <Secrets key={`${daemonId}:${admin}`} daemonId={daemonId} transport={transport} admin={admin} /> :
        <AccessTokens key={`${daemonId}:${admin}:${browser}`} daemonId={daemonId} transport={transport} admin={admin} browser={browser} />}
    </div>
  );
}
