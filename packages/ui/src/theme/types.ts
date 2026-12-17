export type ColorScheme = "light" | "dark";
export type ThemeMode = "system" | "light" | "dark";
export type ThemeCategory = "baseline" | "catppuccin" | "github" | "classics" | "custom";
export type ThemeBadge = "high-contrast" | "low-fatigue" | "cvd-safe";

export const TOKEN_KEYS = (
  "bg surface surface-raised text muted border accent accent-ink accent-soft warn warn-soft danger danger-soft ok focus "
  + "rail rail-hover rail-text rail-muted rail-border rail-icon rail-active rail-badge-bg rail-badge-ink rail-ok rail-warn rail-muted-dot "
  + "scrim shadow chart-skills chart-builtin chart-memory diff-add diff-del diff-mod "
  + "syntax-comment syntax-keyword syntax-string syntax-number syntax-entity syntax-variable"
).split(" ") as readonly ThemeTokenKey[];

export type ThemeTokenKey =
  | "bg" | "surface" | "surface-raised" | "text" | "muted" | "border"
  | "accent" | "accent-ink" | "accent-soft" | "warn" | "warn-soft" | "danger" | "danger-soft" | "ok" | "focus"
  | "rail" | "rail-hover" | "rail-text" | "rail-muted" | "rail-border" | "rail-icon" | "rail-active"
  | "rail-badge-bg" | "rail-badge-ink" | "rail-ok" | "rail-warn" | "rail-muted-dot"
  | "scrim" | "shadow" | "chart-skills" | "chart-builtin" | "chart-memory"
  | "diff-add" | "diff-del" | "diff-mod"
  | "syntax-comment" | "syntax-keyword" | "syntax-string" | "syntax-number" | "syntax-entity" | "syntax-variable";
export type ThemeTokens = Record<ThemeTokenKey, string>;

export interface ThemeDefinition {
  id: string;
  name: string;
  scheme: ColorScheme;
  category: ThemeCategory;
  description: string;
  badges?: ThemeBadge[];
  pairId?: string;
  custom?: boolean;
  tokens: ThemeTokens;
}

export interface ThemePreferences {
  version: 1;
  mode: ThemeMode;
  lightThemeId: string;
  darkThemeId: string;
  customThemes: ThemeDefinition[];
}

export interface ThemeRuntimeSnapshot {
  mode: ThemeMode;
  scheme: ColorScheme;
  themeId: string;
  lightThemeId: string;
  darkThemeId: string;
  highContrast: boolean;
}

export interface ThemeExportV1 {
  schema: "fenocroft.theme.v1";
  exportedAt: string;
  theme: {
    id: string;
    name: string;
    scheme: ColorScheme;
    description: string;
    badges?: ThemeBadge[];
    tokens: ThemeTokens;
  };
}
