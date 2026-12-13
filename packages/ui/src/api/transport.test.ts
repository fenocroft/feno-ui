import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserHttpTransport, DaemonRequestError, TauriHubTransport } from "./transport";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class Channel {
    onmessage?: (frame: unknown) => void;
  },
}));

vi.mock("@tauri-apps/api/core", () => tauri);

class FakeEventSource extends EventTarget {
  static CLOSED = 2;
  static current: FakeEventSource;
  onopen?: () => void;
  onerror?: () => void;
  close = vi.fn();
  readyState = 1;

  constructor(public readonly url: string) {
    super();
    FakeEventSource.current = this;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("BrowserHttpTransport", () => {
  it("restores the CSRF token after reload and uses the token exchange for a new sign-in", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ role: "operator", csrf_token: "restored" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ role: "approver", csrf_token: "exchanged" }))
      .mockResolvedValueOnce(Response.json({ result: "denied" }));
    vi.stubGlobal("fetch", fetch);
    const transport = new BrowserHttpTransport();
    expect(await transport.restoreSession()).toMatchObject({ role: "operator" });
    await transport.request("origin", "POST", "/v1/runs/1/cancel");
    expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get("X-Feno-CSRF")).toBe("restored");
    await transport.signIn("test-token");
    expect(fetch.mock.calls[2]).toEqual(["/v1/auth/session", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ token: "test-token" }),
    })]);
    await transport.request("origin", "POST", "/v1/approvals/1/decide", { approved: false });
    expect(new Headers(fetch.mock.calls[3]?.[1]?.headers).get("X-Feno-CSRF")).toBe("exchanged");
  });

  it("drops an expired session and rejects requests outside the daemon API", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({ error: "expired" }, { status: 401 }),
    );
    vi.stubGlobal("fetch", fetch);
    const transport = new BrowserHttpTransport();
    const expire = vi.fn();
    transport.onSessionExpired(expire);
    await expect(transport.request("origin", "GET", "/v1/runs")).rejects.toMatchObject({ status: 401 });
    expect(expire).toHaveBeenCalledOnce();
    await expect(transport.request("origin", "GET", "/v1/%2e%2e/unrelated")).rejects.toBeInstanceOf(DaemonRequestError);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("wraps named SSE payloads and cleans up the stream", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const transport = new BrowserHttpTransport();
    const onEvent = vi.fn();
    const onStatus = vi.fn();
    const cleanup = transport.subscribeEvents("origin", 8, onEvent, onStatus);
    const source = FakeEventSource.current;
    expect(source.url).toBe("/v1/events/stream?after_seq=8");
    source.onopen?.();
    expect(onStatus).toHaveBeenCalledWith("connected");
    const payload = { run_id: "a", agent_id: "b", state: "RUNNING", updated_at: 45 };
    source.dispatchEvent(new MessageEvent("run.updated", { lastEventId: "9", data: JSON.stringify(payload) }));
    expect(onEvent).toHaveBeenCalledWith(9, { type: "run.updated", data: payload });
    cleanup();
    expect(source.close).toHaveBeenCalledOnce();
  });

  it("reopens a permanently closed stream with the last delivered cursor", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ csrf_token: "csrf", role: "viewer" })));
    const transport = new BrowserHttpTransport();
    const cleanup = transport.subscribeEvents("origin", null, vi.fn(), vi.fn());
    const source = FakeEventSource.current;
    source.dispatchEvent(new MessageEvent("resync_required", { lastEventId: "14", data: "{}" }));
    source.readyState = FakeEventSource.CLOSED;
    source.onerror?.();
    await vi.runOnlyPendingTimersAsync();
    expect(FakeEventSource.current.url).toBe("/v1/events/stream?after_seq=14");
    cleanup();
  });
});

it("uses a native profile prompt and cleans up subscriptions even while registration is pending", async () => {
  const transport = new TauriHubTransport();
  let register: ((id: string) => void) | undefined;
  tauri.invoke.mockImplementation((command: string) => command === "hub_subscribe"
    ? new Promise<string>((resolve) => { register = resolve; })
    : Promise.resolve());
  const spec = { label: "Homelab", transport: { kind: "https", baseUrl: "https://home.example:9470" } } as const;
  await transport.addDaemon(spec);
  expect(tauri.invoke).toHaveBeenCalledWith("hub_add_daemon", { spec });
  const onEvent = vi.fn();
  const onStatus = vi.fn();
  const cleanup = transport.subscribeEvents("homelab", 7, onEvent, onStatus);
  await vi.waitFor(() => expect(register).toBeTypeOf("function"));
  expect(tauri.invoke).toHaveBeenCalledWith("hub_subscribe", {
    daemonId: "homelab", lastSeq: 7, channel: expect.any(tauri.Channel),
  });
  const channel = tauri.invoke.mock.calls.find(([command]) => command === "hub_subscribe")?.[1]?.channel;
  channel.onmessage({ daemonId: "other", status: "reconnecting" });
  channel.onmessage({ daemonId: "homelab", status: "connected" });
  expect(onStatus.mock.calls).toEqual([["connected"]]);
  cleanup();
  register?.("subscription");
  channel.onmessage({ daemonId: "homelab", seq: 8, event: { type: "resync_required", data: {} } });
  expect(onEvent).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("hub_unsubscribe", { subscriptionId: "subscription" }));
});

it("reauthenticates an existing desktop profile by ID without credentials in IPC", async () => {
  const transport = new TauriHubTransport();
  tauri.invoke.mockReset().mockRejectedValueOnce({ code: "auth_required", message: "Unauthorized", status: 401 });
  await expect(transport.reauthenticateDaemon("homelab")).rejects.toMatchObject({
    code: "auth_required", status: 401,
  });
  const summary = { id: "homelab", status: "reconnecting" };
  tauri.invoke.mockResolvedValueOnce(summary);
  await expect(transport.reauthenticateDaemon("homelab")).resolves.toEqual(summary);
  expect(tauri.invoke.mock.calls).toEqual([
    ["hub_reauthenticate_daemon", { daemonId: "homelab" }],
    ["hub_reauthenticate_daemon", { daemonId: "homelab" }],
  ]);
});
