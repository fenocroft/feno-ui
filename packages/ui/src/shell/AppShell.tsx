import { createContext, lazy, Suspense, useContext, useEffect, useState } from "react";
import {
  Link, Outlet, RouterProvider, createRootRouteWithContext, createRoute, createRouter, redirect,
  useRouter, useRouterState, type RouterHistory,
} from "@tanstack/react-router";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { Activity, LogOut, Menu, Moon, Palette, Sparkles, Sun, X } from "lucide-react";
import type { ListApprovalsResponse } from "../api/feno-api-types";
import { daemonQuery } from "../api/queries";
import { daemonListKey, useDaemonStreams } from "../api/sse-sync";
import {
  BrowserHttpTransport, TauriHubTransport,
  type BrowserSession, type DaemonConnectionSummary, type DaemonTransport,
} from "../api/transport";
import type { SettingsSection } from "../workspaces/settings/Settings";
import { AuthGate } from "./AuthGate";
import { Brand } from "./Brand";
import { CommandPalette } from "./CommandPalette";
import { DaemonRail, statusLabel } from "./DaemonRail";
import { workspaces } from "./navigation";
import { initTheme, toggleColorScheme, useThemeState } from "../theme/runtime";

const Approvals = lazy(() => import("../workspaces/approvals/Approvals"));
const Runs = lazy(() => import("../workspaces/runs/Runs"));
const Console = lazy(() => import("../workspaces/console/Console"));
const Skills = lazy(() => import("../workspaces/skills/Skills"));
const Routines = lazy(() => import("../workspaces/routines/Routines"));
const Plugins = lazy(() => import("../workspaces/plugins/Plugins"));
const Settings = lazy(() => import("../workspaces/settings/Settings"));
const ProfileControls = lazy(() => import("./ProfileControls").then(({ ProfileControls }) => ({ default: ProfileControls })));
const LocalDaemonWelcome = lazy(() => import("./LocalDaemonWelcome"));

export interface WorkspaceProps {
  daemonId: string;
  transport: DaemonTransport;
  daemons: DaemonConnectionSummary[];
  runId?: string;
  approvalId?: string;
  section?: SettingsSection;
}

const WorkspaceContext = createContext<WorkspaceProps | null>(null);

function Workspace({ name, ...extras }: { name: (typeof workspaces)[number]["to"] } & Partial<WorkspaceProps>) {
  const props = useContext(WorkspaceContext);
  if (!props) return null;
  const Page = {
    "/approvals": Approvals, "/runs": Runs, "/console": Console, "/skills": Skills,
    "/routines": Routines, "/plugins": Plugins, "/settings": Settings,
  }[name];
  return <Page key={props.daemonId} {...props} {...extras} />;
}

const rootRoute = createRootRouteWithContext<{
  transport: DaemonTransport;
  takePairingToken?: () => string | undefined;
}>()({
  validateSearch: (search: Record<string, unknown>): { daemon?: string; id?: string; acp?: string } => ({
    daemon: typeof search.daemon === "string" ? search.daemon : undefined,
    id: typeof search.id === "string" ? search.id : undefined,
    acp: typeof search.acp === "string" ? search.acp : undefined,
  }),
  component: RootView,
  notFoundComponent: () => (
    <div className="empty-state panel">
      <h2>Workspace not found</h2>
      <Link className="button button-primary" to="/approvals">Open inbox</Link>
    </div>
  ),
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => { throw redirect({ to: "/approvals", search: true }); },
});
const approvalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/approvals",
  component: () => <Workspace name="/approvals" />,
});
const runsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/runs",
  component: () => <Workspace name="/runs" />,
});
const runRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/runs/$runId",
  component: () => <Workspace name="/runs" runId={runRoute.useParams().runId} />,
});
const consoleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/console",
  component: () => <Workspace name="/console" />,
});
const skillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/skills",
  component: () => <Workspace name="/skills" />,
});
const routinesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/routines",
  component: () => <Workspace name="/routines" />,
});
const pluginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/plugins",
  component: () => <Workspace name="/plugins" />,
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: () => <Workspace name="/settings" section="overview" />,
});
const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/overview",
  component: () => <Workspace name="/settings" section="overview" />,
});
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/setup",
  component: () => <Workspace name="/settings" section="setup" />,
});
const providersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/providers",
  component: () => <Workspace name="/settings" section="providers" />,
});
const acpClientsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/acp",
  component: () => <Workspace name="/settings" section="acp" />,
});
const agentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/agents",
  component: () => <Workspace name="/settings" section="agents" />,
});
const daemonSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/daemon",
  component: () => <Workspace name="/settings" section="daemon" />,
});
const secretsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/secrets",
  component: () => <Workspace name="/settings" section="secrets" />,
});
const tokensRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/tokens",
  component: () => <Workspace name="/settings" section="tokens" />,
});
const appearanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/appearance",
  component: () => <Workspace name="/settings" section="appearance" />,
});

const routeTree = rootRoute.addChildren([
  indexRoute, approvalRoute, runsRoute, runRoute, consoleRoute, skillsRoute,
  routinesRoute, pluginRoute, settingsRoute, overviewRoute, setupRoute,
  providersRoute, acpClientsRoute, agentsRoute, daemonSettingsRoute, secretsRoute, tokensRoute, appearanceRoute,
]);

function makeRouter(transport: DaemonTransport, takePairingToken?: () => string | undefined, history?: RouterHistory) {
  return createRouter({ routeTree, history, context: { transport, takePairingToken } });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}

export function AppShell({ transport, takePairingToken, history }: {
  transport: DaemonTransport;
  takePairingToken?: () => string | undefined;
  history?: RouterHistory;
}) {
  const [router] = useState(() => makeRouter(transport, takePairingToken, history));
  return <RouterProvider router={router} context={{ transport, takePairingToken }} />;
}

function RootView() {
  const { transport, takePairingToken } = rootRoute.useRouteContext();
  const theme = useThemeState();
  useEffect(() => {
    initTheme();
  }, []);
  const appearance = <button type="button" className="button button-ghost icon-button"
    title={`Switch to ${theme.scheme === "dark" ? "light" : "dark"} theme`}
    aria-label={`Switch to ${theme.scheme === "dark" ? "light" : "dark"} theme`} onClick={toggleColorScheme}>
    {theme.scheme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
  </button>;
  if (transport instanceof BrowserHttpTransport) {
    return <AuthGate transport={transport} takePairingToken={takePairingToken}>
      {(session) => <Shell transport={transport} session={session} appearance={appearance} />}
    </AuthGate>;
  }
  return <Shell transport={transport} appearance={appearance} />;
}

function Shell({ transport, session, appearance }: {
  transport: DaemonTransport;
  session?: BrowserSession;
  appearance: React.ReactNode;
}) {
  const router = useRouter();
  const { daemon, id: approvalId } = rootRoute.useSearch();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const desktop = transport instanceof TauriHubTransport ? transport : null;
  const browser = transport instanceof BrowserHttpTransport ? transport : null;
  const [preferred, setPreferred] = useState<string>();
  const [mobileOpen, setMobileOpen] = useState(false);
  const signOut = useMutation({ mutationFn: () => browser?.signOut() ?? Promise.resolve() });
  const connections = useQuery({
    queryKey: daemonListKey,
    queryFn: () => transport.listDaemons(),
    refetchInterval: desktop ? 20_000 : false,
  });
  const discovered = connections.data ?? [];
  const statuses = useDaemonStreams(transport, discovered
    .filter((connection) => connection.enabled !== false)
    .map(({ id }) => id));
  const inbox = useQueries({
    queries: discovered.map((connection) => ({
      ...daemonQuery<ListApprovalsResponse>(transport, connection.id, "approvals", "/v1/approvals"),
      enabled: connection.enabled !== false
        && (statuses[connection.id] ?? connection.status) === "connected",
    })),
  });
  const daemons = discovered.map((connection, index): DaemonConnectionSummary => ({
    ...connection,
    status: statuses[connection.id] ?? connection.status,
    pendingApprovals: inbox[index]?.data?.approvals.filter((approval) =>
      approval.decision.toUpperCase() === "PENDING").length ?? connection.pendingApprovals,
  }));

  const totalApprovals = daemons.reduce((sum, connection) => sum + connection.pendingApprovals, 0);
  const canUnify = !browser && daemons.length > 0;
  const concrete = daemons.find((connection) => connection.id === daemon)
    ?? daemons.find((connection) => connection.id === preferred)
    ?? daemons.find((connection) => connection.status === "connected")
    ?? daemons[0];
  const missingDaemon = Boolean(daemon && daemon !== "all" && !daemons.some((connection) => connection.id === daemon));
  const daemonId = canUnify && daemon === "all" && pathname === "/approvals" ? "all" : missingDaemon ? undefined : concrete?.id;
  const activeWorkspace = workspaces.find(({ to }) => pathname === to || pathname.startsWith(`${to}/`));
  const isUnified = daemonId === "all";
  const approvals = isUnified ? totalApprovals : concrete?.pendingApprovals ?? 0;
  const scopeFor = (to: (typeof workspaces)[number]["to"]) => ({
    daemon: isUnified && to === "/approvals" ? "all" : concrete?.id === "origin" ? undefined : concrete?.id,
  });

  useEffect(() => desktop?.listenForNavigation((route) => {
    if (!/^\/(?:approvals|console|runs)(?:[/?#]|$)/.test(route)) return;
    const next = new URL(route, "https://feno.invalid");
    const current = router.history.location.href;
    const target = `${next.pathname}${next.search}${next.hash}`;
    if (current !== target) router.history.push(target);
  }), [desktop, router]);

  function select(id: string) {
    setMobileOpen(false);
    if (id === daemonId) return;
    setPreferred(id === "all" ? concrete?.id : id);
    const to = id === "all" || !activeWorkspace ? "/approvals"
      : pathname.startsWith("/settings/") ? pathname
      : activeWorkspace.to;
    void router.navigate({ to, search: { daemon: id === "origin" ? undefined : id } });
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace-content">Skip to workspace</a>
      <aside className="app-sidebar" data-mobile-open={mobileOpen} id="connections">
        <Brand />
        <DaemonRail daemons={daemons} selected={daemonId} select={select}
          allApprovals={totalApprovals} canUnify={canUnify} />
        <nav className="workspace-nav" aria-label="Workspaces">
          <p className="eyebrow">Workspaces</p>
          {workspaces.map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} search={scopeFor(to)} data-active={activeWorkspace?.to === to}
              onClick={() => setMobileOpen(false)}>
              <Icon size={19} aria-hidden="true" /><span>{label}</span>
              {to === "/approvals" && <span className="rail-count" aria-live="polite"
                aria-label={`${approvals} pending approvals`}>{approvals}</span>}
            </Link>
          ))}
        </nav>
        <div className="rail-footer">
          {desktop && (daemons.length > 0 || connections.isError)
            && <Suspense><ProfileControls transport={desktop} daemons={daemons} /></Suspense>}
          <div className="rail-mode"><span className="status-dot" data-status="connected" />
            {desktop ? "Desktop hub" : "Daemon control"}
          </div>
        </div>
      </aside>

      <div className="app-main">
        <header className="control-bar">
          <button type="button" className="button button-ghost icon-button mobile-connections"
            aria-label={mobileOpen ? "Hide connections" : "Show connections"}
            aria-expanded={mobileOpen} aria-controls="connections" onClick={() => setMobileOpen(!mobileOpen)}>
            {mobileOpen ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
          </button>
          <div className="control-location">
            <p className="eyebrow">Control plane</p>
            <strong>{activeWorkspace?.label ?? "FenoCroft"}</strong>
          </div>
          <CommandPalette navigate={(to) => {
            setMobileOpen(false);
            const scope = to === "/settings/appearance" ? scopeFor("/settings") : scopeFor(to);
            void router.navigate({ to, search: scope });
          }} />
          <div className="control-actions">
            <Link className="button button-ghost icon-button" to="/settings/appearance" search={scopeFor("/settings")}
              data-active={pathname === "/settings/appearance"}
              title="Appearance & themes" aria-label="Appearance & themes">
              <Palette size={17} aria-hidden="true" />
            </Link>
            {appearance}
            {browser && session?.csrf_token && <button type="button" className="button button-ghost icon-button"
              aria-label="Sign out" title="Sign out" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
              <LogOut size={17} aria-hidden="true" />
            </button>}
          </div>
        </header>
        <main id="workspace-content" className="app-content" tabIndex={-1}>
          {signOut.error && <p role="alert" className="notice notice-danger">Sign-out failed. Try again.</p>}
          {daemonId && (
            <div className="context-bar">
              <span><span className="status-dot" data-status={isUnified ? "connected" : concrete?.status} />
                {isUnified ? "All daemons" : concrete?.label}
              </span>
              <span>{isUnified ? `${daemons.length} connections` : concrete && statusLabel[concrete.status]}</span>
              {concrete && !isUnified && (
                <span><Activity size={14} aria-hidden="true" /> {concrete.activeRuns} active runs</span>
              )}
              {!isUnified && (concrete?.info?.caller_role ?? session?.role) && (
                <span className="badge">{concrete?.info?.caller_role ?? session?.role}</span>
              )}
            </div>
          )}
          {!isUnified && concrete?.status === "connected" && concrete.info?.setup_needed
            && concrete.info.caller_role === "admin" && pathname !== "/settings/setup" && (
            <div className="notice cluster" style={{ justifyContent: "space-between", marginBottom: "1rem" }} role="status">
              <span>
                <strong>Setup incomplete:</strong> connect an AI provider and create your first agent to start running tasks.
              </span>
              <Link className="button button-primary" to="/settings/setup" search={scopeFor("/settings")}>
                <Sparkles size={15} aria-hidden="true" /> Open setup wizard
              </Link>
            </div>
          )}
          {connections.isPending ? <p className="notice" role="status">Loading connections…</p>
            : !daemonId ? (
              <div className="panel empty-state">
                <h1>{connections.isError ? "Could not load daemon connections"
                  : missingDaemon ? "Requested daemon is unavailable" : "No daemon connections"}</h1>
                {connections.isError
                  ? <button type="button" className="button button-primary" onClick={() => void connections.refetch()}>Retry</button>
                  : missingDaemon && concrete
                    ? <button type="button" className="button button-primary" onClick={() => select(concrete.id)}>
                      Open {concrete.label}
                    </button>
                  : desktop && <Suspense><ProfileControls transport={desktop} daemons={daemons} /></Suspense>}
              </div>
            ) : desktop && !isUnified && concrete?.kind === "local_unix"
              && (concrete.status === "reconnecting" || concrete.status === "offline") ? (
              <Suspense fallback={<p className="notice" role="status">Checking local daemon…</p>}>
                <LocalDaemonWelcome transport={desktop} daemons={daemons} daemon={concrete} />
              </Suspense>
            ) : (
              <WorkspaceContext.Provider value={{ daemonId, transport, daemons, approvalId }}>
                <Suspense fallback={<p className="notice" role="status">Loading workspace…</p>}>
                  <Outlet />
                </Suspense>
              </WorkspaceContext.Provider>
            )}
        </main>
      </div>
    </div>
  );
}
