import { lazy, Suspense } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import type { DaemonConnectionSummary, DaemonTransport } from "../../api/transport";
import AccessTokens from "./AccessTokens";
import AcpClientsManager from "./AcpClientsManager";
import AgentsSettings from "./AgentsSettings";
import DaemonSettings from "./DaemonSettings";
import OverviewDoctor from "./OverviewDoctor";
import ProvidersSettings from "./ProvidersSettings";
import Secrets from "./Secrets";
import SetupWizard from "./SetupWizard";
import "./settings.css";

const AppearanceSettings = lazy(() => import("./AppearanceSettings"));

export type SettingsSection =
  | "overview"
  | "setup"
  | "providers"
  | "acp"
  | "agents"
  | "daemon"
  | "secrets"
  | "tokens"
  | "appearance";

interface Props {
  daemonId: string;
  transport: DaemonTransport;
  daemons: DaemonConnectionSummary[];
  runId?: string;
  section?: SettingsSection;
}

export default function Settings({ daemonId, transport, daemons, section = "overview" }: Props) {
  const daemon = daemons.find(({ id }) => id === daemonId);
  const admin = daemon?.info?.caller_role === "admin";
  const browser = daemon?.kind === "browser_origin" && !("__TAURI_INTERNALS__" in window);
  const search = { daemon: daemon?.kind === "browser_origin" ? undefined : daemonId };
  const preselectAcpId = useRouterState({
    select: (state) => {
      const val = (state.location.search as Record<string, unknown> | undefined)?.acp;
      return typeof val === "string" && val.trim() ? val.trim() : undefined;
    },
  });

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
        <Link className="button button-ghost" to="/settings/overview" search={search} data-active={section === "overview"}>Overview &amp; doctor</Link>
        <Link className="button button-ghost" to="/settings/setup" search={search} data-active={section === "setup"}>Setup wizard</Link>
        <Link className="button button-ghost" to="/settings/providers" search={search} data-active={section === "providers"}>Providers &amp; models</Link>
        <Link className="button button-ghost" to="/settings/acp" search={search} data-active={section === "acp"}>ACP clients</Link>
        <Link className="button button-ghost" to="/settings/agents" search={search} data-active={section === "agents"}>Agents &amp; repos</Link>
        <Link className="button button-ghost" to="/settings/daemon" search={search} data-active={section === "daemon"}>Daemon &amp; network</Link>
        <Link className="button button-ghost" to="/settings/secrets" search={search} data-active={section === "secrets"}>Secrets vault</Link>
        <Link className="button button-ghost" to="/settings/tokens" search={search} data-active={section === "tokens"}>Access tokens</Link>
        <Link className="button button-ghost" to="/settings/appearance" search={search} data-active={section === "appearance"}>Appearance</Link>
      </nav>
      {section === "overview" && (
        <OverviewDoctor key={`${daemonId}:overview`} daemonId={daemonId} transport={transport} daemon={daemon} admin={admin} search={search} />
      )}
      {section === "setup" && (
        <SetupWizard key={`${daemonId}:setup`} daemonId={daemonId} transport={transport} admin={admin} search={search} />
      )}
      {section === "providers" && (
        <ProvidersSettings
          key={`${daemonId}:providers:${admin}`}
          daemonId={daemonId}
          transport={transport}
          admin={admin}
          initialAcpClientId={preselectAcpId}
        />
      )}
      {section === "acp" && (
        <AcpClientsManager key={`${daemonId}:acp:${admin}`} daemonId={daemonId} transport={transport} admin={admin} search={search} />
      )}
      {section === "agents" && (
        <AgentsSettings key={`${daemonId}:agents:${admin}`} daemonId={daemonId} transport={transport} admin={admin} />
      )}
      {section === "daemon" && (
        <DaemonSettings key={`${daemonId}:daemon:${admin}`} daemonId={daemonId} transport={transport} admin={admin} />
      )}
      {section === "secrets" && (
        <Secrets key={`${daemonId}:${admin}`} daemonId={daemonId} transport={transport} admin={admin} />
      )}
      {section === "tokens" && (
        <AccessTokens key={`${daemonId}:${admin}:${browser}`} daemonId={daemonId} transport={transport} admin={admin} browser={browser} />
      )}
      {section === "appearance" && (
        <Suspense fallback={<p className="notice" role="status">Loading themes…</p>}>
          <AppearanceSettings />
        </Suspense>
      )}
    </div>
  );
}
