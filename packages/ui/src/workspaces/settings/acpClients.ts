import { useQuery } from "@tanstack/react-query";
import type {
  AcpProviderPresetHint,
  AcpRegistryEntryDto,
  InstallAcpAgentResponse,
  ListAcpRegistryResponse,
} from "../../api/feno-api-types";
import type { DaemonTransport } from "../../api/transport";

export type AcpAuthMode = "croft_proxy" | "croft_mount" | "host";

export interface ResolvedAcpClientConfig {
  agentId: string;
  providerId: string;
  name: string;
  source: "installed" | "path";
  version: string;
  installedMethod?: string;
  command: string;
  args: string[];
  apiKeyEnv: string;
  upstreamUrl: string;
  upstreamAuthHeader: string;
  upstreamAuthPrefix: string;
  upstreamEnvUrlVar: string;
  upstreamEnvKeyVar: string;
  configHostPath: string;
  configGuestPath: string;
  authMode: AcpAuthMode;
  defaultModel: string;
  maxContext: number;
  suggestedDomains: string[];
  notes?: string;
}

interface FallbackAcpMetadata {
  onPathArgs?: string[];
  apiKeyEnv?: string;
  upstreamUrl?: string;
  upstreamAuthHeader?: string;
  upstreamAuthPrefix?: string;
  upstreamEnvUrlVar?: string;
  upstreamEnvKeyVar?: string;
  configHostPath?: string;
  suggestedDomains?: string[];
  maxContext?: number;
  notes?: string;
}

const KNOWN_ACP_METADATA: Record<string, FallbackAcpMetadata> = {
  "antigravity-acp": {
    onPathArgs: ["acp", "--process-per-session"],
    configHostPath: "~/.gemini/antigravity-cli",
    suggestedDomains: ["daily-cloudcode-pa.googleapis.com", "cloudcode-pa.googleapis.com", "oauth2.googleapis.com"],
    maxContext: 200000,
    notes: "Uses Google Antigravity login (OS keyring in host mode, or opt-in ~/.gemini/antigravity-cli mount with AGY_ACP_FORCE_FILE_STORAGE=1).",
  },
  "claude-acp": {
    onPathArgs: [],
    apiKeyEnv: "ANTHROPIC_API_KEY",
    upstreamUrl: "https://api.anthropic.com",
    upstreamAuthHeader: "x-api-key",
    upstreamEnvUrlVar: "ANTHROPIC_BASE_URL",
    upstreamEnvKeyVar: "ANTHROPIC_API_KEY",
    configHostPath: "~/.claude",
    suggestedDomains: ["api.anthropic.com", "claude.ai"],
    maxContext: 200000,
    notes: "Supports Zero-Secrets Anthropic API key proxy in feno-croft, or opt-in ~/.claude subscription mount.",
  },
  "codex-acp": {
    onPathArgs: [],
    apiKeyEnv: "OPENAI_API_KEY",
    upstreamUrl: "https://api.openai.com/v1",
    upstreamAuthHeader: "authorization",
    upstreamAuthPrefix: "Bearer ",
    upstreamEnvUrlVar: "OPENAI_BASE_URL",
    upstreamEnvKeyVar: "OPENAI_API_KEY",
    configHostPath: "~/.codex",
    suggestedDomains: ["api.openai.com", "chatgpt.com"],
    maxContext: 200000,
    notes: "Supports Zero-Secrets OpenAI API key proxy in feno-croft, or opt-in ~/.codex ChatGPT login mount.",
  },
  gemini: {
    onPathArgs: ["--acp"],
    apiKeyEnv: "GEMINI_API_KEY",
    upstreamUrl: "https://generativelanguage.googleapis.com",
    upstreamAuthHeader: "x-goog-api-key",
    upstreamEnvUrlVar: "GOOGLE_GEMINI_BASE_URL",
    upstreamEnvKeyVar: "GEMINI_API_KEY",
    configHostPath: "~/.gemini",
    suggestedDomains: [
      "generativelanguage.googleapis.com",
      "oauth2.googleapis.com",
      "cloudcode-pa.googleapis.com",
    ],
    maxContext: 200000,
    notes: "Supports Zero-Secrets Gemini API key proxy in feno-croft, or opt-in ~/.gemini Google login mount.",
  },
  opencode: {
    onPathArgs: ["acp"],
    configHostPath: "~/.local/share/opencode",
    maxContext: 200000,
    notes: "Runs sandboxed in feno-croft. Opt into mounting ~/.local/share/opencode if using saved OpenCode provider logins.",
  },
  "github-copilot-cli": {
    onPathArgs: ["--acp"],
    configHostPath: "~/.copilot",
    suggestedDomains: ["api.github.com", "api.githubcopilot.com"],
    maxContext: 200000,
    notes: "Uses GitHub Copilot credentials; opt into mounting ~/.copilot in croft or select host sandbox mode.",
  },
  goose: {
    onPathArgs: ["acp"],
    configHostPath: "~/.config/goose",
    maxContext: 200000,
  },
  cursor: {
    onPathArgs: ["acp"],
    configHostPath: "~/.cursor",
    maxContext: 200000,
  },
};

export function acpRegistryQueryKey(daemonId: string) {
  return [daemonId, "acp-registry"] as const;
}

export function useAcpRegistry(daemonId: string, transport: DaemonTransport, enabled = true) {
  return useQuery({
    queryKey: acpRegistryQueryKey(daemonId),
    queryFn: () => transport.request<ListAcpRegistryResponse>(daemonId, "GET", "/v1/acp/registry"),
    enabled,
  });
}

export function toProviderId(agentId: string): string {
  return agentId.replace(/[^a-zA-Z0-9_]/g, "_");
}

export function toGuestConfigPath(hostPath: string): string {
  const trimmed = hostPath.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("~/")) {
    return `/tmp/feno-home/${trimmed.slice(2)}`;
  }
  const base = trimmed.split("/").filter(Boolean).pop() ?? "agent";
  return `/tmp/feno-home/${base}`;
}

export function isDetectedAcpEntry(entry: AcpRegistryEntryDto): boolean {
  return Boolean((entry.installed && entry.installed_command) || entry.on_path_command);
}

export function getDetectedAcpEntries(agents: AcpRegistryEntryDto[]): AcpRegistryEntryDto[] {
  return agents
    .filter(isDetectedAcpEntry)
    .sort((a, b) => {
      const aInstalled = a.installed && Boolean(a.installed_command) ? 0 : 1;
      const bInstalled = b.installed && Boolean(b.installed_command) ? 0 : 1;
      if (aInstalled !== bInstalled) return aInstalled - bInstalled;
      return a.name.localeCompare(b.name);
    });
}

export function resolveAcpClientConfig(
  entry: AcpRegistryEntryDto,
  installedOverride?: InstallAcpAgentResponse,
): ResolvedAcpClientConfig {
  const fallback = KNOWN_ACP_METADATA[entry.id];
  const hint: AcpProviderPresetHint | undefined = entry.preset_hint;

  const isManaged = Boolean(installedOverride) || Boolean(entry.installed && entry.installed_command);
  const registryDefaultArgs = Array.isArray(entry.default_args) ? entry.default_args : [];
  const command =
    installedOverride?.command ??
    (entry.installed && entry.installed_command
      ? entry.installed_command
      : entry.on_path_command ?? entry.default_command ?? "");
  const args = installedOverride
    ? installedOverride.args
    : entry.installed && entry.installed_command
      ? entry.installed_args.length > 0
        ? entry.installed_args
        : registryDefaultArgs
      : registryDefaultArgs.length > 0
        ? registryDefaultArgs
        : fallback?.onPathArgs ?? [];

  const apiKeyEnv =
    installedOverride?.suggested_api_key_env ??
    hint?.api_key_env ??
    fallback?.apiKeyEnv ??
    "";
  const upstreamUrl =
    installedOverride?.suggested_acp?.upstream_url ??
    hint?.upstream_url ??
    fallback?.upstreamUrl ??
    "";
  const upstreamAuthHeader =
    installedOverride?.suggested_acp?.upstream_auth_header ??
    hint?.upstream_auth_header ??
    fallback?.upstreamAuthHeader ??
    "";
  const upstreamAuthPrefix =
    installedOverride?.suggested_acp?.upstream_auth_prefix ??
    hint?.upstream_auth_prefix ??
    fallback?.upstreamAuthPrefix ??
    "";
  const upstreamEnvUrlVar =
    installedOverride?.suggested_acp?.upstream_env_url_var ??
    hint?.upstream_env_url_var ??
    fallback?.upstreamEnvUrlVar ??
    "";
  const upstreamEnvKeyVar =
    installedOverride?.suggested_acp?.upstream_env_key_var ??
    hint?.upstream_env_key_var ??
    fallback?.upstreamEnvKeyVar ??
    "";
  const configHostPath = hint?.config_host_path ?? fallback?.configHostPath ?? "";
  const configGuestPath = configHostPath ? toGuestConfigPath(configHostPath) : "";

  return {
    agentId: entry.id,
    providerId: toProviderId(entry.id),
    name: installedOverride?.name ?? entry.name,
    source: isManaged ? "installed" : "path",
    version: installedOverride?.version ?? entry.installed_version ?? entry.version,
    installedMethod: installedOverride?.method ?? entry.installed_method,
    command,
    args,
    apiKeyEnv,
    upstreamUrl,
    upstreamAuthHeader,
    upstreamAuthPrefix,
    upstreamEnvUrlVar,
    upstreamEnvKeyVar,
    configHostPath,
    configGuestPath,
    authMode: "croft_proxy",
    defaultModel: "default",
    maxContext: fallback?.maxContext ?? 200000,
    suggestedDomains: fallback?.suggestedDomains ?? [],
    notes: hint?.notes ?? fallback?.notes,
  };
}

export function mergeAllowDomains(current: string, suggested: string[]): string {
  if (suggested.length === 0) return current;
  const existing = current
    .split(/[,\n]/)
    .map((d) => d.trim())
    .filter(Boolean);
  const existingLower = new Set(existing.map((d) => d.toLowerCase()));
  const additions = suggested.filter((d) => !existingLower.has(d.toLowerCase()));
  if (additions.length === 0) return current;
  return [...existing, ...additions].join(", ");
}
