import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserHttpTransport } from "../api/transport";
import { AuthGate } from "./AuthGate";
import { capturePairingToken } from "./pairing";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("strips a mobile pairing fragment on bootstrap and exchanges the token only after confirmation", async () => {
  const token = "feno_pat_test_record_example";
  window.history.replaceState(null, "", `/?daemon=origin#token=${encodeURIComponent(token)}`);
  const takePairingToken = capturePairingToken();
  expect(window.location.href).not.toContain(token);
  expect(window.location.hash).toBe("");
  expect(window.location.search).toBe("?daemon=origin");
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, options) => {
    if (options?.method === "POST") return Response.json({ role: "approver", csrf_token: "csrf" });
    return Response.json({ error: "unauthorized" }, { status: 401 });
  });
  vi.stubGlobal("fetch", fetch);
  const localStorage = { setItem: vi.fn() };
  const sessionStorage = { setItem: vi.fn() };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("sessionStorage", sessionStorage);
  const user = userEvent.setup();
  const client = new QueryClient();
  render(<StrictMode>
    <QueryClientProvider client={client}>
      <AuthGate transport={new BrowserHttpTransport()} takePairingToken={takePairingToken}>
        {(session) => <p>Signed in as {session.role}</p>}
      </AuthGate>
    </QueryClientProvider>
  </StrictMode>);
  const input = await screen.findByLabelText("Access token");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveValue(token);
  expect(fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  expect(takePairingToken()).toBeUndefined();
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("Signed in as approver");
  expect(fetch).toHaveBeenCalledWith("/v1/auth/session", expect.objectContaining({
    method: "POST", body: JSON.stringify({ token }),
  }));
  expect(screen.queryByLabelText("Access token")).not.toBeInTheDocument();
  expect(JSON.stringify(client.getQueryCache().getAll())).not.toContain(token);
  expect(localStorage.setItem).not.toHaveBeenCalled();
  expect(sessionStorage.setItem).not.toHaveBeenCalled();
});
