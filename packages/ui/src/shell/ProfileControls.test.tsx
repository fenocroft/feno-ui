import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DaemonRequestError, TauriHubTransport, type DaemonConnectionSummary } from "../api/transport";
import { ProfileControls } from "./ProfileControls";

it("offers native reauthentication for HTTPS profiles and lets the user retry a rejected token", async () => {
  const remote: DaemonConnectionSummary = {
    id: "remote", label: "Homelab", kind: "remote_https", status: "auth_required",
    pendingApprovals: 0, activeRuns: 0,
  };
  const local: DaemonConnectionSummary = {
    id: "local", label: "Workstation", kind: "local_unix", status: "connected",
    pendingApprovals: 0, activeRuns: 0,
  };
  const user = userEvent.setup();
  const transport = new TauriHubTransport();
  vi.spyOn(transport, "getKeepInTray").mockResolvedValue(true);
  const reauthenticate = vi.spyOn(transport, "reauthenticateDaemon")
    .mockRejectedValueOnce(new DaemonRequestError("Invalid access token", 401, "auth_required"))
    .mockResolvedValueOnce({ ...remote, status: "connected" });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProfileControls transport={transport} daemons={[remote, local]} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Manage connections" }));
  const action = screen.getByRole("button", { name: "Reauthenticate Homelab" });
  expect(screen.queryByRole("button", { name: "Reauthenticate Workstation" })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog").querySelector("input[type=password]")).toBeNull();
  await user.click(action);
  expect(await screen.findByRole("alert")).toHaveTextContent("Invalid access token");
  await user.click(action);
  expect(reauthenticate.mock.calls).toEqual([["remote"], ["remote"]]);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
