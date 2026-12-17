import {
  TOKEN_KEYS,
  type ColorScheme,
  type ThemeBadge,
  type ThemeCategory,
  type ThemeDefinition,
  type ThemeExportV1,
  type ThemeTokenKey,
  type ThemeTokens,
} from "./types";

const LIGHT_SCRIM = "#111c17a8";
const DARK_SCRIM = "#050908b8";
const LIGHT_SHADOW = "0 16px 72px #1b2a2130";
const DARK_SHADOW = "0 16px 72px #05090590";

const CORE_KEYS: readonly ThemeTokenKey[] = TOKEN_KEYS.slice(0, 14).concat(
  TOKEN_KEYS.slice(15, 20),
  TOKEN_KEYS.slice(36, 40),
);

function p(
  id: string,
  name: string,
  scheme: ColorScheme,
  category: ThemeCategory,
  pairId: string,
  badges: readonly ThemeBadge[],
  description: string,
  coreHexes: string,
  extra?: Partial<ThemeTokens>,
): ThemeDefinition {
  const core = {} as Partial<ThemeTokens>;
  CORE_KEYS.forEach((key, i) => {
    core[key] = `#${coreHexes.slice(i * 6, i * 6 + 6)}`;
  });
  const c = core as ThemeTokens;
  const tokens: ThemeTokens = {
    ...c,
    focus: c.accent,
    "rail-icon": c.accent,
    "rail-active": c.accent,
    "rail-badge-bg": c.warn,
    "rail-badge-ink": c["accent-ink"],
    "rail-ok": c.ok,
    "rail-warn": c.warn,
    "rail-muted-dot": c["rail-muted"],
    scrim: scheme === "dark" ? DARK_SCRIM : LIGHT_SCRIM,
    shadow: scheme === "dark" ? DARK_SHADOW : LIGHT_SHADOW,
    "chart-skills": c["syntax-entity"],
    "chart-builtin": c.muted,
    "chart-memory": c["syntax-keyword"],
    "diff-add": c.ok,
    "diff-del": c.danger,
    "diff-mod": c["syntax-entity"],
    "syntax-comment": c.muted,
    "syntax-variable": c.text,
    ...extra,
  };
  return {
    id,
    name,
    scheme,
    category,
    pairId,
    description,
    ...(badges.length ? { badges: [...badges] } : {}),
    tokens,
  };
}

export const THEME_CATEGORIES: readonly { id: ThemeCategory; label: string; description: string }[] = [
  { id: "baseline", label: "Baseline & accessibility", description: "Paired defaults and WCAG AAA high-contrast modes." },
  { id: "catppuccin", label: "Catppuccin", description: "Four coordinated pastel tiers (Latte to Mocha)." },
  { id: "github", label: "GitHub", description: "Neutral surfaces, diffs, and colorblind-safe variants." },
  { id: "classics", label: "Developer classics", description: "Dracula, One Dark/Light, Tokyo Night, Gruvbox, and Nord." },
  { id: "custom", label: "Imported & custom", description: "Custom themes from FenoCroft JSON or VS Code." },
];

export const BUILT_IN_THEMES: readonly ThemeDefinition[] = [
  p("fenocroft-light", "FenoCroft Light", "light", "baseline", "fenocroft-dark", [],
    "Warm parchment surfaces with deep forest accents.",
    "f3f0e7fcfaf4fffdf8202a25536057d3d5c92c654bfffdf8e1ece2915019fbecd6a33135f9e4df276d501d2c242d4537f5f2e7b8c8b941554974448b2865449d3920245979",
    {
      focus: "#af5419", "rail-icon": "#abcaac", "rail-active": "#c0dbb5",
      "rail-badge-bg": "#f0ce97", "rail-badge-ink": "#392712",
      "rail-ok": "#a9dca3", "rail-warn": "#f0ce97", "rail-muted-dot": "#a1aaa4",
      "chart-skills": "#387aab", "chart-builtin": "#77747a", "chart-memory": "#9464b5",
      "syntax-comment": "#5b6770", "syntax-variable": "#303d31",
    }),
  p("fenocroft-dark", "FenoCroft Dark", "dark", "baseline", "fenocroft-light", [],
    "Balanced moss-charcoal surfaces with sage highlights.",
    "151c181d2721243028f1f1e7bdc5b9445249a4d7ae1433232a4433f5be79422e1dffa8a0492b28a4d7ae111b16273b2ff5f2e7b8c8b934463be4b7fd9fd7a7ffb88aa2d5f5",
    {
      focus: "#f5be79", "rail-icon": "#abcaac", "rail-active": "#c0dbb5",
      "rail-badge-bg": "#f0ce97", "rail-badge-ink": "#392712",
      "rail-ok": "#a9dca3", "rail-warn": "#f0ce97", "rail-muted-dot": "#a1aaa4",
      "chart-skills": "#7bb8e6", "chart-builtin": "#9fa8a3", "chart-memory": "#c79de3",
      "diff-add": "#8fd99f", "diff-del": "#ff9e96", "diff-mod": "#8fc5eb",
      "syntax-comment": "#a9b4bb", "syntax-variable": "#e2eadd",
    }),
  p("high-contrast-light", "High Contrast Light", "light", "baseline", "high-contrast-dark", ["high-contrast", "cvd-safe"],
    "WCAG AAA (>= 7:1) text, >= 3:1 borders, CVD-safe diffs.",
    "f5f7faffffffffffff090c102c354057606a0349b4ffffffddf4ff744500fff1c28c0a18ffeaec055d200e1116212830ffffffd0d7de8b949e82071e055d207445000349b4",
    {
      "rail-icon": "#79c0ff", "rail-active": "#79c0ff",
      "rail-badge-bg": "#ffd33d", "rail-badge-ink": "#090c10",
      "rail-ok": "#56d364", "rail-warn": "#ffd33d",
      "diff-add": "#0349b4", "diff-del": "#9a3412", "diff-mod": "#622cbc",
      "syntax-comment": "#424a53",
    }),
  p("high-contrast-dark", "High Contrast Dark", "dark", "baseline", "high-contrast-light", ["high-contrast", "cvd-safe"],
    "WCAG AAA (>= 7:1) text, >= 3:1 borders, CVD-safe diffs.",
    "0a0c1012161d1a2029ffffffd8dee98b949e71b7ff0a0c10163252f5c5423f2e00ff9e9c3d0e1356e37706080b1b222cffffffd8dee98b949eff94927ee787f5c54271b7ff",
    { focus: "#f5c542", "diff-add": "#71b7ff", "diff-del": "#ffa657", "diff-mod": "#dcbdfb" }),
  p("catppuccin-latte", "Catppuccin Latte", "light", "catppuccin", "catppuccin-mocha", ["low-fatigue"],
    "Soft cool-cream daylight palette with lavender accents.",
    "eff1f5fafbfdffffff4c4f695c5f77ccd0da722ed1ffffffece5fb9c5600fcecd7b81d38fbe1e7256e1ee6e9efdce0e84c4f695c5f77bcc0cc722ed1256e1eb44a001e66f5",
    { "rail-badge-bg": "#df8e1d", "rail-badge-ink": "#1e1e2e" }),
  p("catppuccin-frappe", "Catppuccin Frappé", "dark", "catppuccin", "catppuccin-latte", ["low-fatigue"],
    "Muted slate-pastel contrast for long reading sessions.",
    "292c3c3034463a3f54c6d0f5a5adce51576dca9ee6232634433c59e5c890494035ea999c4e3541a6d189232634363a4fc6d0f5a5adce414559ca9ee6a6d189ef9f768caaee"),
  p("catppuccin-macchiato", "Catppuccin Macchiato", "dark", "catppuccin", "catppuccin-latte", ["low-fatigue"],
    "Medium-dark indigo pastel tier with soft saturation.",
    "1e203024273a2e3249cad3f5a5adcb494d64c6a0f61819263a3454eed49f453d2eed8796492d39a6da951819262b2e42cad3f5a5adcb363a4fc6a0f6a6da95f5a97f8aadf4"),
  p("catppuccin-mocha", "Catppuccin Mocha", "dark", "catppuccin", "catppuccin-latte", [],
    "Deep midnight base with pastel syntax and mauve accents.",
    "1818251e1e2e28283dcdd6f4a6adc845475acba6f711111b352e4ff9e2af413928f38ba8462835a6e3a111111b242437cdd6f4a6adc8313244cba6f7a6e3a1fab38789b4fa"),
  p("github-light", "GitHub Light", "light", "github", "github-dark", [],
    "Crisp neutral daylight surfaces with GitHub blue.",
    "f6f8fafffffffcfdfe1f232859636ed0d7de0969daffffffddf4ff9a6700fff8c5cf222effebe9146c2ef0f3f6e4e9ee1f232859636ed0d7decf222e0a30690550ae8250df",
    { "rail-badge-bg": "#f6c959", "rail-badge-ink": "#1f2328", "diff-mod": "#0969da", "chart-skills": "#0969da" }),
  p("github-dark", "GitHub Dark", "dark", "github", "github-light", [],
    "Balanced #0d1117 / #161b22 dark surfaces.",
    "0d1117161b2221262de6edf39198a13d444d58a6ff0d11171b324ee3b3413b2e13ff7b7244222456d364090d121b212ae6edf39198a130363dff7b72a5d6ff79c0ffd2a8ff",
    { "diff-mod": "#58a6ff", "chart-skills": "#58a6ff", "chart-memory": "#d2a8ff" }),
  p("github-cvd-light", "GitHub Colorblind Light", "light", "github", "github-cvd-dark", ["cvd-safe"],
    "Blue/orange light diffs and statuses for CVD.",
    "f6f8fafffffffcfdfe1f232859636ecbd2da0969daffffffddf4ff8a5a00fff5c2b34700ffebd90969daf0f3f6e4e9ee1f232859636ecbd2dab347000a30690550ae8250df",
    { "rail-badge-bg": "#f5c242", "rail-badge-ink": "#1f2328", "chart-skills": "#0969da" }),
  p("github-cvd-dark", "GitHub Colorblind Dark", "dark", "github", "github-cvd-light", ["cvd-safe"],
    "Blue/orange dark diffs and statuses for CVD.",
    "0d1117161b2221262de6edf39198a13d444d58a6ff0d111718304de3b3413b2e13fdac5445291179c0ff090d121b212ae6edf39198a130363dfdac54a5d6ff79c0ffd2a8ff",
    { "rail-badge-bg": "#fdac54", "diff-add": "#58a6ff", "chart-skills": "#58a6ff", "chart-memory": "#d2a8ff" }),
  p("dracula", "Dracula", "dark", "classics", "one-light", [],
    "Charcoal-violet surfaces with purple, cyan, and pink.",
    "21222c282a36323546f8f8f2b4bcd44c506bbd93f9191a213d3358f1fa8c43442aff79874d273450fa7b191a212c2e3ef8f8f2b4bcd43c3f56ff79c6f1fa8cbd93f98be9fd",
    { "rail-active": "#ff79c6", "chart-memory": "#bd93f9" }),
  p("one-dark", "One Dark", "dark", "classics", "one-light", [],
    "Classic Atom & VS Code slate dark.",
    "21252b282c34323842dcdfe49da5b4464d5b61afef181a1f263b4ee5c07b423927f28b934a2c3298c3791b1e232c313cdcdfe49da5b43b4048d28ee898c379e0a56b61afef"),
  p("one-light", "One Light", "light", "classics", "one-dark", [],
    "Crisp neutral light companion to One Dark.",
    "f0f1f4fafafaffffff2c2f36585c66d2d4dc2d6cdfffffffe1ebfc8f5900faeed4b62d24fde8e5266c2ae7e8ecdcdde32c2f36585c66c9cbd4932098266c2a9850002d6cdf",
    { "rail-badge-bg": "#e5b55c", "rail-badge-ink": "#21252b" }),
  p("tokyo-night", "Tokyo Night", "dark", "classics", "github-light", [],
    "Deep indigo night tones with periwinkle and cyan.",
    "16161e1a1b2624283bc0caf59aa5ce3b42617aa2f715161e283457e0af683d3326f7768e4524329ece6a13141c23263ac0caf59aa5ce343b58bb9af79ece6aff9e647dcfff",
    { "diff-mod": "#7aa2f7", "chart-skills": "#7aa2f7" }),
  p("gruvbox-dark", "Gruvbox Dark", "dark", "classics", "gruvbox-light", ["low-fatigue"],
    "Warm retro earth-and-amber palette for low glare.",
    "1d202128282832302febdbb2bdae93504945fabd2f1d2021473c24fe801949311efb6d5d4c2823b8bb2617191a32302febdbb2bdae933c3836fb6d5db8bb26d3869b83a598",
    { "rail-badge-bg": "#fabd2f", "chart-memory": "#d3869b" }),
  p("gruvbox-light", "Gruvbox Light", "light", "classics", "gruvbox-dark", ["low-fatigue"],
    "Warm cream paper backdrop with olive and terracotta.",
    "f2e5bcfbf1c7fff9df2828285a524cd5c4a168640bfff9dfece4bd8f4c03f6e4bc9d0006f7d7cf4f5f09ebdbb2dfd0a62828285a524ccbb9949d00064f5f098f3f71076678",
    { focus: "#af3a03", "rail-active": "#af3a03", "rail-badge-bg": "#d79921", "rail-badge-ink": "#282828", "chart-memory": "#8f3f71" }),
  p("nord", "Nord", "dark", "classics", "catppuccin-latte", ["low-fatigue"],
    "Arctic slate surfaces with calm frost highlights.",
    "2429332e34403b4252eceff4b8c2d44c566a88c0d01f242d344956ebcb8b494338ea949c4c353da3be8c1e222b353c4aeceff4b8c2d4434c5e8fb7d9a3be8ccf9fc588c0d0",
    { "chart-memory": "#c6a3c0" }),
];

const BUILT_IN_MAP = new Map<string, ThemeDefinition>(
  BUILT_IN_THEMES.map((theme) => [theme.id, theme]),
);

export function getBuiltInTheme(id: string): ThemeDefinition | undefined {
  return BUILT_IN_MAP.get(id);
}

export function findThemeById(id: string, customThemes: readonly ThemeDefinition[] = []): ThemeDefinition | undefined {
  return customThemes.find((theme) => theme.id === id) ?? BUILT_IN_MAP.get(id);
}

// --- WCAG 2.1 Contrast & Color-Vision Simulation ---

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim();
  if (!HEX_COLOR_RE.test(clean)) return null;
  let body = clean.slice(1);
  if (body.length === 3) {
    const [c0 = "0", c1 = "0", c2 = "0"] = body;
    body = `${c0}${c0}${c1}${c1}${c2}${c2}`;
  } else if (body.length === 8) {
    body = body.slice(0, 6);
  }
  return [
    parseInt(body.slice(0, 2), 16) / 255,
    parseInt(body.slice(2, 4), 16) / 255,
    parseInt(body.slice(4, 6), 16) / 255,
  ];
}

function toLinear(channel: number): number {
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function toSrgb(channel: number): number {
  const clamped = Math.max(0, Math.min(1, channel));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * (clamped ** (1 / 2.4)) - 0.055;
}

export function relativeLuminance(hex: string): number | null {
  const rgb = parseHexRgb(hex);
  if (!rgb) return null;
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

export function contrastRatio(foreground: string, background: string): number | null {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  if (l1 == null || l2 == null) return null;
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function simulateCvd(hex: string, kind: "deuteranopia" | "protanopia"): [number, number, number] | null {
  const rgb = parseHexRgb(hex);
  if (!rgb) return null;
  const r = toLinear(rgb[0]);
  const g = toLinear(rgb[1]);
  const b = toLinear(rgb[2]);
  if (kind === "deuteranopia") {
    return [
      toSrgb(0.3673 * r + 0.8606 * g - 0.228 * b),
      toSrgb(0.2801 * r + 0.6725 * g + 0.0474 * b),
      toSrgb(-0.0118 * r + 0.0429 * g + 0.9689 * b),
    ];
  }
  return [
    toSrgb(0.1523 * r + 1.0526 * g - 0.2049 * b),
    toSrgb(0.1145 * r + 0.7863 * g + 0.0992 * b),
    toSrgb(-0.0039 * r - 0.0481 * g + 1.052 * b),
  ];
}

export function cvdColorDistance(hexA: string, hexB: string, kind: "deuteranopia" | "protanopia"): number | null {
  const a = simulateCvd(hexA, kind);
  const b = simulateCvd(hexB, kind);
  if (!a || !b) return null;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export interface ThemeAuditReport {
  textContrast: number;
  mutedContrast: number;
  accentContrast: number;
  borderContrast: number;
  minTextContrast: number;
  minSyntaxContrast: number;
  wcagGrade: "AAA" | "AA" | "Low";
  cvdDiffDistance: number;
  warnings: string[];
}

const TEXT_PAIRS: readonly [ThemeTokenKey, ThemeTokenKey][] = [
  ["text", "bg"], ["text", "surface"], ["text", "surface-raised"],
  ["muted", "bg"], ["muted", "surface"], ["muted", "surface-raised"],
  ["accent", "surface"], ["accent-ink", "accent"], ["text", "accent-soft"],
  ["ok", "accent-soft"], ["warn", "warn-soft"], ["danger", "danger-soft"],
  ["rail-text", "rail"], ["rail-muted", "rail"], ["rail-text", "rail-hover"],
  ["rail-badge-ink", "rail-badge-bg"],
];

const SYNTAX_KEYS: readonly ThemeTokenKey[] = [
  "syntax-comment", "syntax-keyword", "syntax-string", "syntax-number", "syntax-entity", "syntax-variable",
];

export function auditThemeAccessibility(theme: ThemeDefinition): ThemeAuditReport {
  const t = theme.tokens;
  const warnings: string[] = [];
  let minText = Infinity;
  for (const [fg, bg] of TEXT_PAIRS) {
    const ratio = contrastRatio(t[fg], t[bg]);
    if (ratio != null) {
      if (ratio < minText) minText = ratio;
      if (ratio < 4.5) warnings.push(`${fg}/${bg} is ${ratio.toFixed(2)}:1 (< 4.5:1)`);
    }
  }
  let minSyntax = Infinity;
  for (const key of SYNTAX_KEYS) {
    const ratio = contrastRatio(t[key], t.surface);
    if (ratio != null) {
      if (ratio < minSyntax) minSyntax = ratio;
      if (ratio < 4.5) warnings.push(`${key} is ${ratio.toFixed(2)}:1 (< 4.5:1)`);
    }
  }
  const focusRatio = contrastRatio(t.focus, t.surface) ?? 0;
  if (focusRatio < 3) warnings.push(`focus is ${focusRatio.toFixed(2)}:1 (< 3:1)`);

  const textContrast = contrastRatio(t.text, t.surface) ?? 0;
  const mutedContrast = contrastRatio(t.muted, t.surface) ?? 0;
  const accentContrast = contrastRatio(t["accent-ink"], t.accent) ?? 0;
  const borderContrast = contrastRatio(t.border, t.surface) ?? 0;
  const deut = cvdColorDistance(t["diff-add"], t["diff-del"], "deuteranopia") ?? 0;
  const prot = cvdColorDistance(t["diff-add"], t["diff-del"], "protanopia") ?? 0;
  const cvdDiffDistance = Math.min(deut, prot);
  const floor = Math.min(minText, minSyntax);

  return {
    textContrast,
    mutedContrast,
    accentContrast,
    borderContrast,
    minTextContrast: Number.isFinite(minText) ? minText : 0,
    minSyntaxContrast: Number.isFinite(minSyntax) ? minSyntax : 0,
    wcagGrade: floor >= 7 ? "AAA" : floor >= 4.5 ? "AA" : "Low",
    cvdDiffDistance,
    warnings,
  };
}

// --- Export & Import ---

export function exportThemeJson(theme: ThemeDefinition): string {
  const payload: ThemeExportV1 = {
    schema: "fenocroft.theme.v1",
    exportedAt: new Date().toISOString(),
    theme: {
      id: theme.id,
      name: theme.name,
      scheme: theme.scheme,
      description: theme.description,
      ...(theme.badges?.length ? { badges: theme.badges } : {}),
      tokens: theme.tokens,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function exportThemeCss(theme: ThemeDefinition): string {
  return [
    `/* FenoCroft theme: ${theme.name} (${theme.scheme}) */`,
    `:root[data-theme-id="${theme.id}"] {`,
    `  color-scheme: ${theme.scheme};`,
    ...TOKEN_KEYS.map((key) => `  --${key}: ${theme.tokens[key]};`),
    "}",
  ].join("\n");
}

function slugifyId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `custom-${slug || "theme"}`;
}

function sanitizeValue(value: unknown, max: number, allowParens = false): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[;{}<>]/.test(trimmed)) return undefined;
  if (!allowParens && /[()]/.test(trimmed) && !/^rgb\([\d\s./%]+\)$/.test(trimmed)) return undefined;
  return trimmed;
}

function detectSchemeFromBg(bg?: string): ColorScheme {
  const lum = bg ? relativeLuminance(bg) : null;
  return lum != null && lum >= 0.45 ? "light" : "dark";
}

function pickVsCodeTokenColor(tokenColors: unknown, matchers: readonly string[]): string | undefined {
  if (!Array.isArray(tokenColors)) return undefined;
  for (const entry of tokenColors) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as { scope?: string | string[]; settings?: { foreground?: string } };
    const fg = sanitizeValue(rec.settings?.foreground, 80);
    if (!fg) continue;
    const scopes = Array.isArray(rec.scope)
      ? rec.scope
      : typeof rec.scope === "string"
        ? rec.scope.split(",").map((part) => part.trim())
        : [];
    if (scopes.some((scope) => matchers.some((m) => scope === m || scope.startsWith(`${m}.`)))) return fg;
  }
  return undefined;
}

const VSCODE_COLOR_MAP: readonly [ThemeTokenKey, ...string[]][] = [
  ["surface", "editor.background"],
  ["bg", "panel.background", "sideBar.background", "editor.background"],
  ["surface-raised", "input.background", "editor.background"],
  ["text", "editor.foreground", "foreground"],
  ["muted", "descriptionForeground", "editorLineNumber.foreground"],
  ["border", "panel.border", "input.border", "contrastBorder"],
  ["accent", "button.background", "textLink.foreground", "focusBorder"],
  ["accent-ink", "button.foreground"],
  ["accent-soft", "list.activeSelectionBackground", "editor.selectionBackground"],
  ["warn", "editorWarning.foreground", "terminal.ansiYellow"],
  ["danger", "editorError.foreground", "errorForeground", "terminal.ansiRed"],
  ["ok", "gitDecoration.addedResourceForeground", "terminal.ansiGreen"],
  ["focus", "focusBorder", "button.background"],
  ["rail", "sideBar.background", "editor.background"],
  ["rail-hover", "list.hoverBackground", "list.activeSelectionBackground"],
  ["rail-text", "sideBar.foreground", "foreground"],
  ["rail-muted", "sideBarSectionHeader.foreground", "descriptionForeground"],
  ["rail-border", "sideBar.border", "panel.border"],
  ["rail-icon", "activityBar.foreground", "button.background"],
  ["rail-active", "activityBar.activeBorder", "focusBorder", "button.background"],
  ["diff-add", "gitDecoration.addedResourceForeground", "terminal.ansiGreen"],
  ["diff-del", "gitDecoration.deletedResourceForeground", "terminal.ansiRed"],
  ["diff-mod", "gitDecoration.modifiedResourceForeground", "terminal.ansiBlue"],
];

const VSCODE_SYNTAX_MAP: readonly [ThemeTokenKey, ...string[]][] = [
  ["syntax-comment", "comment"],
  ["syntax-keyword", "keyword", "storage"],
  ["syntax-string", "string"],
  ["syntax-number", "constant.numeric", "constant"],
  ["syntax-entity", "entity.name.function", "entity.name", "support.function"],
  ["syntax-variable", "variable", "meta.definition.variable"],
];
export interface ImportThemeResult {
  theme: ThemeDefinition;
  source: "fenocroft" | "vscode";
  audit: ThemeAuditReport;
}

export function importThemeConfig(rawJson: string): ImportThemeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid JSON. Paste a FenoCroft theme JSON or VS Code color theme / settings.json.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Theme config must be a JSON object.");
  }

  const root = parsed as Record<string, unknown>;
  const nativeNode = (root.schema === "fenocroft.theme.v1" && root.theme && typeof root.theme === "object")
    ? root.theme as Record<string, unknown>
    : (root.tokens && typeof root.tokens === "object") ? root : null;

  if (nativeNode && nativeNode.tokens && typeof nativeNode.tokens === "object") {
    const rawTokens = nativeNode.tokens as Record<string, unknown>;
    const scheme: ColorScheme = nativeNode.scheme === "light" || nativeNode.scheme === "dark"
      ? nativeNode.scheme
      : detectSchemeFromBg(sanitizeValue(rawTokens.surface, 80) ?? sanitizeValue(rawTokens.bg, 80));
    const base = BUILT_IN_MAP.get(scheme === "dark" ? "fenocroft-dark" : "fenocroft-light")!;
    const tokens: ThemeTokens = { ...base.tokens };
    let applied = 0;
    for (const key of TOKEN_KEYS) {
      const value = sanitizeValue(rawTokens[key], key === "shadow" ? 100 : 80, key === "shadow");
      if (value) {
        tokens[key] = value;
        applied++;
      }
    }
    if (applied === 0) throw new Error("No valid semantic color tokens found in `tokens`.");
    const name = typeof nativeNode.name === "string" && nativeNode.name.trim()
      ? nativeNode.name.trim().slice(0, 48)
      : "Imported theme";
    const id = typeof nativeNode.id === "string" && nativeNode.id.trim()
      ? (BUILT_IN_MAP.has(nativeNode.id.trim()) ? slugifyId(`${name}-custom`) : slugifyId(nativeNode.id.trim()))
      : slugifyId(name);
    const description = typeof nativeNode.description === "string" && nativeNode.description.trim()
      ? nativeNode.description.trim().slice(0, 140)
      : "Imported from FenoCroft theme JSON.";
    const badges = Array.isArray(nativeNode.badges)
      ? nativeNode.badges.filter((item): item is ThemeBadge =>
        item === "high-contrast" || item === "low-fatigue" || item === "cvd-safe")
      : [];
    const theme: ThemeDefinition = {
      id, name, scheme, category: "custom", description,
      ...(badges.length ? { badges } : {}),
      custom: true, tokens,
    };
    return { theme, source: "fenocroft", audit: auditThemeAccessibility(theme) };
  }

  const vscodeColors = (root.colors && typeof root.colors === "object")
    ? root.colors as Record<string, unknown>
    : (root["workbench.colorCustomizations"] && typeof root["workbench.colorCustomizations"] === "object")
      ? root["workbench.colorCustomizations"] as Record<string, unknown>
      : null;

  if (!vscodeColors) {
    throw new Error("Unrecognized format. Expected FenoCroft `tokens` or VS Code `colors` / `workbench.colorCustomizations`.");
  }

  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const color = sanitizeValue(vscodeColors[key], 80);
      if (color) return color;
    }
    return undefined;
  };

  const scheme: ColorScheme = root.type === "light" || root.type === "hcLight" ? "light"
    : root.type === "dark" || root.type === "hc" || root.type === "hcDark" ? "dark"
    : detectSchemeFromBg(pick("editor.background", "sideBar.background"));

  const base = BUILT_IN_MAP.get(scheme === "dark" ? "fenocroft-dark" : "fenocroft-light")!;
  const tokens: ThemeTokens = { ...base.tokens };
  let count = 0;
  let hasAccent = false;
  let hasAccentInk = false;

  for (const [tokenKey, ...vsKeys] of VSCODE_COLOR_MAP) {
    const value = pick(...vsKeys);
    if (value) {
      tokens[tokenKey] = value;
      count++;
      if (tokenKey === "accent") hasAccent = true;
      if (tokenKey === "accent-ink") hasAccentInk = true;
    }
  }
  for (const [tokenKey, ...scopes] of VSCODE_SYNTAX_MAP) {
    const value = pickVsCodeTokenColor(root.tokenColors, scopes);
    if (value) {
      tokens[tokenKey] = value;
      count++;
    }
  }
  if (count === 0) throw new Error("No mappable VS Code color keys were found.");
  if (hasAccent && !hasAccentInk) {
    const lum = relativeLuminance(tokens.accent);
    if (lum != null) tokens["accent-ink"] = lum > 0.4 ? "#11161b" : "#ffffff";
  }

  const name = typeof root.name === "string" && root.name.trim()
    ? root.name.trim().slice(0, 48)
    : "VS Code imported theme";
  const theme: ThemeDefinition = {
    id: slugifyId(name),
    name,
    scheme,
    category: "custom",
    description: "Imported from VS Code theme / workbench color customizations.",
    custom: true,
    tokens,
  };
  return { theme, source: "vscode", audit: auditThemeAccessibility(theme) };
}
