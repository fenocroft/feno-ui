import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserHttpTransport, DaemonRequestError, createDaemonTransport } from "./api/transport";
import { AppShell } from "./shell/AppShell";
import { capturePairingToken } from "./shell/pairing";
import { initTheme } from "./theme/runtime";
import "./styles.css";

initTheme();

const transport = createDaemonTransport();
const takePairingToken = transport instanceof BrowserHttpTransport ? capturePairingToken() : undefined;

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: (count, error) => !(error instanceof DaemonRequestError && (error.status ?? 0) >= 400
        && (error.status ?? 0) < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root.");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <AppShell transport={transport} takePairingToken={takePairingToken} />
    </QueryClientProvider>
  </StrictMode>,
);
