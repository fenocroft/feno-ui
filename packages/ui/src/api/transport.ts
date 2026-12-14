import type { CallerRole, DaemonInfo, UiSseEvent } from "./feno-api-types";

export type DaemonStatus = "connected" | "reconnecting" | "auth_required" | "offline";

export interface DaemonConnectionSummary {
  id: string;
  label: string;
  kind: "local_unix" | "remote_ssh" | "remote_https" | "browser_origin";
  status: DaemonStatus;
  pendingApprovals: number;
  activeRuns: number;
  enabled?: boolean;
  info?: DaemonInfo;
  diagnostic?: string;
}

export interface DaemonTransport {
  listDaemons(): Promise<DaemonConnectionSummary[]>;
  request<T>(daemonId: string, method: string, path: string, body?: unknown): Promise<T>;
  subscribeEvents(
    daemonId: string,
    lastSeq: number | null,
    onEvent: (seq: number, event: UiSseEvent) => void,
    onStatus: (status: DaemonStatus) => void,
  ): () => void;
}

export type ProfileTransport =
  | { kind: "unix"; socketPath?: string }
  | { kind: "ssh"; destination: string; port?: number; remoteSocketPath?: string }
  | { kind: "https"; baseUrl: string; caPath?: string };

export interface NewDaemonProfileInput {
  id?: string;
  label: string;
  enabled?: boolean;
  transport: ProfileTransport;
}

export interface LocalDaemonStatus {
  fenoInstalled: boolean;
  fenodInstalled: boolean;
  socketPath: string;
  socketPresent: boolean;
  canManageService: boolean;
}

export interface BrowserSession {
  csrf_token: string | null;
  role: CallerRole;
}

export class DaemonRequestError extends Error {
  constructor(message: string, public readonly status?: number, public readonly code?: string) {
    super(message);
    this.name = "DaemonRequestError";
  }
}

const EVENT_TYPES = [
  "run.created", "run.updated", "run.finished",
  "run.step_started", "run.step_delta", "run.step_completed",
  "approval.created", "approval.decided", "routine.updated", "routine.batch_staged",
  "plugin.health_changed", "memory.quarantined", "config.updated", "resync_required",
] as const satisfies ReadonlyArray<UiSseEvent["type"]>;

function assertApiPath(path: string) {
  if (!path.startsWith("/v1/") || path.includes("\\") || /[\x00-\x1f]/.test(path)) {
    throw new DaemonRequestError("Expected a daemon API path beginning with /v1/.");
  }
  const parsed = new URL(path, "https://feno.invalid");
  if (!parsed.pathname.startsWith("/v1/") || parsed.hash) {
    throw new DaemonRequestError("Expected a daemon API path beginning with /v1/.");
  }
}

export class BrowserHttpTransport implements DaemonTransport {
  private session: BrowserSession | null = null;
  private sessionVersion = 0;
  private invalidationListeners = new Set<() => void>();

  onSessionExpired(listener: () => void) {
    this.invalidationListeners.add(listener);
    return () => { this.invalidationListeners.delete(listener); };
  }

  async restoreSession(): Promise<BrowserSession> {
    const version = this.sessionVersion;
    const session = await this.request<BrowserSession>("origin", "GET", "/v1/auth/session");
    if (version === this.sessionVersion) this.session = session;
    return session;
  }

  async signIn(token: string): Promise<BrowserSession> {
    const session = await this.request<BrowserSession>("origin", "POST", "/v1/auth/session", { token });
    this.sessionVersion++;
    this.session = session;
    return session;
  }

  async signOut() {
    await this.request("origin", "DELETE", "/v1/auth/session");
    this.sessionVersion++;
    this.session = null;
    for (const listener of this.invalidationListeners) listener();
  }

  async listDaemons(): Promise<DaemonConnectionSummary[]> {
    const info = await this.request<DaemonInfo>("origin", "GET", "/v1/daemon/info");
    return [{
      id: "origin",
      label: info.hostname || "This server",
      kind: "browser_origin",
      status: "connected",
      pendingApprovals: Number(info.pending_approvals_count),
      activeRuns: Number(info.active_runs_count),
      info,
    }];
  }

  async request<T>(daemonId: string, method: string, path: string, body?: unknown): Promise<T> {
    if (daemonId !== "origin") throw new DaemonRequestError("Unknown daemon.");
    assertApiPath(path);
    const sessionVersion = this.sessionVersion;
    const headers = new Headers({ Accept: "application/json" });
    const hasBody = body !== undefined;
    const verb = method.toUpperCase();
    if (hasBody) headers.set("Content-Type", "application/json");
    if (/^(POST|PUT|PATCH|DELETE)$/.test(verb) && this.session?.csrf_token) {
      headers.set("X-Feno-CSRF", this.session.csrf_token);
    }
    const response = await fetch(path, {
      method: verb,
      credentials: "same-origin",
      redirect: "error",
      headers,
      body: hasBody ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401 && sessionVersion === this.sessionVersion
      && !(path === "/v1/auth/session" && verb === "POST")) {
      this.session = null;
      this.sessionVersion++;
      for (const listener of this.invalidationListeners) listener();
    }
    const raw = await response.text();
    const json = response.headers.get("content-type")?.includes("json");
    if (!response.ok) {
      let message = response.statusText || "The daemon rejected the request.";
      if (raw && json) {
        try {
          const error = JSON.parse(raw) as { error?: string; message?: string };
          message = error.error || error.message || message;
        } catch {
          // Proxies may emit invalid JSON on failed requests.
        }
      }
      throw new DaemonRequestError(message, response.status);
    }
    return (raw ? (json ? JSON.parse(raw) : raw) : null) as T;
  }

  subscribeEvents(
    daemonId: string,
    lastSeq: number | null,
    onEvent: (seq: number, event: UiSseEvent) => void,
    onStatus: (status: DaemonStatus) => void,
  ) {
    if (daemonId !== "origin") throw new DaemonRequestError("Unknown daemon.");
    let cursor = lastSeq;
    let source: EventSource | undefined;
    let disposed = false;
    let checkingSession = false;
    let retryDelay = 1_000;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const suffix = cursor === null ? "" : `?after_seq=${cursor}`;
      const stream = new EventSource(`/v1/events/stream${suffix}`);
      source = stream;
      stream.onopen = () => {
        retryDelay = 1_000;
        onStatus("connected");
      };
      stream.onerror = () => {
        if (disposed) return;
        onStatus(stream.readyState === EventSource.CLOSED ? "offline" : "reconnecting");
        if (checkingSession) return;
        checkingSession = true;
        const version = this.sessionVersion;
        void this.restoreSession().catch((error: unknown) => {
          if (!disposed && error instanceof DaemonRequestError && error.status === 401
            && this.sessionVersion === version + 1 && !this.session) {
            stream.close();
            onStatus("auth_required");
            disposed = true;
          }
        }).finally(() => {
          checkingSession = false;
          // EventSource automatically reconnects while CONNECTING. HTTP errors can
          // instead close the source permanently; resume those with our cursor.
          if (!disposed && stream.readyState === EventSource.CLOSED) {
            retryTimer = setTimeout(connect, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 30_000);
          }
        });
      };
      for (const type of EVENT_TYPES) {
        stream.addEventListener(type, (message: MessageEvent<string>) => {
          if (disposed || !/^\d+$/.test(message.lastEventId)) return;
          const seq = Number(message.lastEventId);
          if (!Number.isSafeInteger(seq)) return;
          let data: unknown;
          try {
            data = JSON.parse(message.data);
          } catch {
            cursor = seq;
            onEvent(seq, { type: "resync_required", data: {} });
            return;
          }
          if (type === "resync_required" || cursor === null || seq > cursor) cursor = seq;
          onEvent(seq, { type, data } as UiSseEvent);
        });
      }
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      source?.close();
    };
  }
}

type HubFrame = { daemonId: string; seq: number; event: UiSseEvent }
  | { daemonId: string; status: DaemonStatus };

function hubError(error: unknown): DaemonRequestError {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    const status = "status" in error && typeof error.status === "number" ? error.status : undefined;
    const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
    return new DaemonRequestError(error.message, status, code);
  }
  return new DaemonRequestError(typeof error === "string" ? error : "Desktop connection failed.");
}

export class TauriHubTransport implements DaemonTransport {
  private async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<T>(command, args);
    } catch (error) {
      throw hubError(error);
    }
  }

  listDaemons() {
    return this.invoke<DaemonConnectionSummary[]>("hub_list_daemons");
  }

  request<T>(daemonId: string, method: string, path: string, body?: unknown) {
    assertApiPath(path);
    return this.invoke<T>("hub_request", { daemonId, method: method.toUpperCase(), path, body });
  }

  addDaemon(spec: NewDaemonProfileInput) {
    return this.invoke<DaemonConnectionSummary>("hub_add_daemon", { spec });
  }

  reauthenticateDaemon(daemonId: string) {
    return this.invoke<DaemonConnectionSummary>("hub_reauthenticate_daemon", { daemonId });
  }

  removeDaemon(daemonId: string) {
    return this.invoke<void>("hub_remove_daemon", { daemonId });
  }

  getKeepInTray() {
    return this.invoke<boolean>("hub_get_keep_in_tray");
  }

  setKeepInTray(enabled: boolean) {
    return this.invoke<void>("hub_set_keep_in_tray", { enabled });
  }

  getLocalDaemonStatus() {
    return this.invoke<LocalDaemonStatus>("hub_local_daemon_status");
  }

  startLocalDaemon() {
    return this.invoke<string>("hub_start_local_daemon");
  }

  subscribeEvents(
    daemonId: string,
    lastSeq: number | null,
    onEvent: (seq: number, event: UiSseEvent) => void,
    onStatus: (status: DaemonStatus) => void,
  ) {
    let disposed = false;
    const registration = import("@tauri-apps/api/core").then(async ({ Channel }) => {
      if (disposed) return;
      const channel = new Channel<HubFrame>();
      channel.onmessage = (frame) => {
        if (disposed || frame.daemonId !== daemonId) return;
        if ("event" in frame) onEvent(frame.seq, frame.event);
        else onStatus(frame.status);
      };
      return this.invoke<string>("hub_subscribe", { daemonId, lastSeq, channel });
    }).catch((error: unknown) => {
      if (!disposed) onStatus(hubError(error).status === 401 ? "auth_required" : "offline");
    });
    return () => {
      disposed = true;
      void registration.then((subscriptionId) => {
        if (subscriptionId) return this.invoke("hub_unsubscribe", { subscriptionId });
      }).catch(() => { /* The native subscription was already torn down. */ });
    };
  }

  listenForNavigation(onRoute: (route: string) => void) {
    let disposed = false;
    const registration = import("@tauri-apps/api/event").then(async ({ listen }) => {
      if (disposed) return;
      const unlisten = await listen<string>("feno:navigate", ({ payload }) => {
        if (!disposed) onRoute(payload);
      });
      void this.invoke<string | null>("hub_take_navigation").then((route) => {
        if (!disposed && route) onRoute(route);
      }).catch(() => { /* Live navigation can still arrive. */ });
      return unlisten;
    }).catch(() => undefined);
    return () => {
      disposed = true;
      void registration.then((unlisten) => unlisten?.());
    };
  }
}

export function createDaemonTransport(): DaemonTransport {
  return "__TAURI_INTERNALS__" in window ? new TauriHubTransport() : new BrowserHttpTransport();
}
