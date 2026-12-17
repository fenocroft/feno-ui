import { useSyncExternalStore } from "react";
import type {
  ColorScheme,
  ThemeDefinition,
  ThemeMode,
  ThemePreferences,
  ThemeRuntimeSnapshot,
  ThemeTokens,
} from "./types";

export const DEFAULT_LIGHT_THEME_ID = "fenocroft-light";
export const DEFAULT_DARK_THEME_ID = "fenocroft-dark";

const PREFS_KEY = "feno-ui-theme-prefs";
const LEGACY_KEY = "feno-ui-theme";
const CACHE_KEY = "feno-ui-theme-resolved";

interface CachedResolvedTheme {
  themeId: string;
  scheme: ColorScheme;
  highContrast: boolean;
  tokens?: ThemeTokens;
}

const listeners = new Set<() => void>();
const appliedProps = new Set<string>();
let initialized = false;
let memoryPreferences: ThemePreferences | null = null;
let memoryCache: CachedResolvedTheme | null = null;
let currentSnapshot: ThemeRuntimeSnapshot = {
  mode: "system",
  scheme: "light",
  themeId: DEFAULT_LIGHT_THEME_ID,
  lightThemeId: DEFAULT_LIGHT_THEME_ID,
  darkThemeId: DEFAULT_DARK_THEME_ID,
  highContrast: false,
};

function notify() {
  for (const listener of listeners) listener();
}

function getSystemScheme(): ColorScheme {
  if (typeof window === "undefined") return "light";
  try {
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

function isDefaultBuiltIn(themeId: string, scheme: ColorScheme): boolean {
  return (scheme === "light" && themeId === DEFAULT_LIGHT_THEME_ID)
    || (scheme === "dark" && themeId === DEFAULT_DARK_THEME_ID);
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Optional browser preference. */
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* Optional browser preference. */
  }
}

export function getThemePreferences(): ThemePreferences {
  if (memoryPreferences) return memoryPreferences;
  const raw = readStorage(PREFS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<ThemePreferences>;
      const mode: ThemeMode = parsed.mode === "light" || parsed.mode === "dark" || parsed.mode === "system"
        ? parsed.mode
        : "system";
      const lightThemeId = typeof parsed.lightThemeId === "string" && parsed.lightThemeId.trim()
        ? parsed.lightThemeId
        : DEFAULT_LIGHT_THEME_ID;
      const darkThemeId = typeof parsed.darkThemeId === "string" && parsed.darkThemeId.trim()
        ? parsed.darkThemeId
        : DEFAULT_DARK_THEME_ID;
      const customThemes = Array.isArray(parsed.customThemes)
        ? parsed.customThemes.filter(isValidStoredTheme)
        : [];
      memoryPreferences = { version: 1, mode, lightThemeId, darkThemeId, customThemes };
      return memoryPreferences;
    } catch {
      /* Fall back to legacy/default preferences. */
    }
  }
  const legacy = readStorage(LEGACY_KEY);
  const mode: ThemeMode = legacy === "light" || legacy === "dark" ? legacy : "system";
  memoryPreferences = {
    version: 1,
    mode,
    lightThemeId: DEFAULT_LIGHT_THEME_ID,
    darkThemeId: DEFAULT_DARK_THEME_ID,
    customThemes: [],
  };
  return memoryPreferences;
}

function isValidStoredTheme(value: unknown): value is ThemeDefinition {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ThemeDefinition>;
  return typeof candidate.id === "string"
    && typeof candidate.name === "string"
    && (candidate.scheme === "light" || candidate.scheme === "dark")
    && Boolean(candidate.tokens && typeof candidate.tokens === "object");
}

function readCachedTheme(): CachedResolvedTheme | null {
  if (memoryCache) return memoryCache;
  const raw = readStorage(CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedResolvedTheme>;
    if (typeof parsed.themeId === "string" && (parsed.scheme === "light" || parsed.scheme === "dark")) {
      memoryCache = {
        themeId: parsed.themeId,
        scheme: parsed.scheme,
        highContrast: Boolean(parsed.highContrast),
        tokens: parsed.tokens,
      };
      return memoryCache;
    }
  } catch {
    /* Ignore invalid cache. */
  }
  return null;
}

function writeCachedTheme(entry: CachedResolvedTheme | null): void {
  memoryCache = entry;
  if (entry) writeStorage(CACHE_KEY, JSON.stringify(entry));
  else removeStorage(CACHE_KEY);
}

function applyDocumentTheme(
  themeId: string,
  scheme: ColorScheme,
  highContrast: boolean,
  tokens?: ThemeTokens,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = scheme;
  root.dataset.themeId = themeId;
  root.dataset.contrast = highContrast ? "more" : "standard";

  if (!tokens || isDefaultBuiltIn(themeId, scheme)) {
    for (const prop of appliedProps) root.style.removeProperty(prop);
    appliedProps.clear();
  } else {
    for (const [key, value] of Object.entries(tokens)) {
      const prop = `--${key}`;
      if (typeof value === "string" && value.trim()) {
        root.style.setProperty(prop, value);
        appliedProps.add(prop);
      } else {
        root.style.removeProperty(prop);
        appliedProps.delete(prop);
      }
    }
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const fallbackRail = scheme === "dark" ? "#111b16" : "#1d2c24";
    meta.setAttribute("content", tokens?.rail ?? fallbackRail);
  }
}

function updateSnapshot(
  prefs: ThemePreferences,
  scheme: ColorScheme,
  themeId: string,
  highContrast: boolean,
): void {
  const unchanged = currentSnapshot.mode === prefs.mode
    && currentSnapshot.scheme === scheme
    && currentSnapshot.themeId === themeId
    && currentSnapshot.lightThemeId === prefs.lightThemeId
    && currentSnapshot.darkThemeId === prefs.darkThemeId
    && currentSnapshot.highContrast === highContrast;
  if (unchanged) return;
  currentSnapshot = {
    mode: prefs.mode,
    scheme,
    themeId,
    lightThemeId: prefs.lightThemeId,
    darkThemeId: prefs.darkThemeId,
    highContrast,
  };
  notify();
}

function resolveScheme(mode: ThemeMode): ColorScheme {
  return mode === "system" ? getSystemScheme() : mode;
}

async function hydrateBuiltInTheme(prefs: ThemePreferences, scheme: ColorScheme, targetId: string): Promise<void> {
  try {
    const { getBuiltInTheme } = await import("./palettes");
    const resolved = getBuiltInTheme(targetId)
      ?? getBuiltInTheme(scheme === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID);
    if (!resolved) return;
    // Verify preferences have not moved away while palettes chunk loaded.
    const latest = getThemePreferences();
    const latestScheme = resolveScheme(latest.mode);
    const latestTarget = latestScheme === "dark" ? latest.darkThemeId : latest.lightThemeId;
    if (latestTarget !== targetId) return;
    const highContrast = Boolean(resolved.badges?.includes("high-contrast"));
    applyDocumentTheme(resolved.id, resolved.scheme, highContrast, resolved.tokens);
    writeCachedTheme({
      themeId: resolved.id,
      scheme: resolved.scheme,
      highContrast,
      tokens: isDefaultBuiltIn(resolved.id, resolved.scheme) ? undefined : resolved.tokens,
    });
    updateSnapshot(latest, resolved.scheme, resolved.id, highContrast);
  } catch {
    /* Fall back cleanly to base CSS tokens. */
  }
}

export function applyPreferences(prefs: ThemePreferences, resolvedTheme?: ThemeDefinition): void {
  const scheme = resolveScheme(prefs.mode);
  const targetId = scheme === "dark" ? prefs.darkThemeId : prefs.lightThemeId;
  const custom = prefs.customThemes.find((item) => item.id === targetId);
  const exact = resolvedTheme?.id === targetId ? resolvedTheme : custom;

  if (exact) {
    const highContrast = Boolean(exact.badges?.includes("high-contrast"));
    applyDocumentTheme(exact.id, exact.scheme, highContrast, exact.tokens);
    writeCachedTheme({
      themeId: exact.id,
      scheme: exact.scheme,
      highContrast,
      tokens: isDefaultBuiltIn(exact.id, exact.scheme) ? undefined : exact.tokens,
    });
    updateSnapshot(prefs, exact.scheme, exact.id, highContrast);
    return;
  }

  if (isDefaultBuiltIn(targetId, scheme)) {
    applyDocumentTheme(targetId, scheme, false);
    writeCachedTheme(null);
    updateSnapshot(prefs, scheme, targetId, false);
    return;
  }

  const cached = readCachedTheme();
  if (cached && cached.themeId === targetId) {
    applyDocumentTheme(cached.themeId, cached.scheme, cached.highContrast, cached.tokens);
    updateSnapshot(prefs, cached.scheme, cached.themeId, cached.highContrast);
    return;
  }

  // Apply base scheme immediately while hydrating the requested built-in palette.
  applyDocumentTheme(targetId, scheme, targetId.startsWith("high-contrast-"));
  updateSnapshot(prefs, scheme, targetId, targetId.startsWith("high-contrast-"));
  void hydrateBuiltInTheme(prefs, scheme, targetId);
}

export function saveThemePreferences(prefs: ThemePreferences, resolvedTheme?: ThemeDefinition): void {
  memoryPreferences = prefs;
  writeStorage(PREFS_KEY, JSON.stringify(prefs));
  if (prefs.mode === "light" || prefs.mode === "dark") {
    writeStorage(LEGACY_KEY, prefs.mode);
  } else {
    removeStorage(LEGACY_KEY);
  }
  applyPreferences(prefs, resolvedTheme);
}

export function toggleColorScheme(): void {
  const prefs = getThemePreferences();
  const currentScheme = resolveScheme(prefs.mode);
  const nextMode: ThemeMode = currentScheme === "dark" ? "light" : "dark";
  saveThemePreferences({ ...prefs, mode: nextMode });
}

export function initTheme(): void {
  const prefs = getThemePreferences();
  applyPreferences(prefs);
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  try {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onChange = () => {
      const latest = getThemePreferences();
      if (latest.mode === "system") applyPreferences(latest);
    };
    media?.addEventListener?.("change", onChange);
  } catch {
    /* Optional OS theme synchronization. */
  }
}

export function resetThemeRuntimeForTests(): void {
  initialized = false;
  memoryPreferences = null;
  memoryCache = null;
  removeStorage(PREFS_KEY);
  removeStorage(LEGACY_KEY);
  removeStorage(CACHE_KEY);
  if (typeof document !== "undefined") {
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themeId;
    delete document.documentElement.dataset.contrast;
    for (const prop of appliedProps) document.documentElement.style.removeProperty(prop);
    appliedProps.clear();
  }
  currentSnapshot = {
    mode: "system",
    scheme: "light",
    themeId: DEFAULT_LIGHT_THEME_ID,
    lightThemeId: DEFAULT_LIGHT_THEME_ID,
    darkThemeId: DEFAULT_DARK_THEME_ID,
    highContrast: false,
  };
}

export function subscribeThemeState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getThemeSnapshot(): ThemeRuntimeSnapshot {
  return currentSnapshot;
}

export function useThemeState(): ThemeRuntimeSnapshot {
  return useSyncExternalStore(subscribeThemeState, getThemeSnapshot, getThemeSnapshot);
}
