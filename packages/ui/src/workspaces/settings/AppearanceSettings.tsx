import { useRef, useState, type ChangeEvent } from "react";
import { Moon, Palette, RefreshCw, Sun, Trash2 } from "lucide-react";
import {
  BUILT_IN_THEMES,
  THEME_CATEGORIES,
  auditThemeAccessibility,
  exportThemeCss,
  exportThemeJson,
  findThemeById,
  importThemeConfig,
} from "../../theme/palettes";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  getThemePreferences,
  saveThemePreferences,
  useThemeState,
} from "../../theme/runtime";
import type { ThemeBadge, ThemeDefinition, ThemeMode, ThemePreferences } from "../../theme/types";

type FilterOption = "all" | "light" | "dark" | "high-contrast" | "low-fatigue" | "cvd-safe" | "custom";

const BADGE_LABELS: Record<ThemeBadge, string> = {
  "high-contrast": "High contrast",
  "low-fatigue": "Low-fatigue",
  "cvd-safe": "CVD-safe",
};

const FILTERS: readonly [FilterOption, string][] = [
  ["all", "All themes"],
  ["light", "Light"],
  ["dark", "Dark"],
  ["high-contrast", "High contrast"],
  ["low-fatigue", "Low-fatigue"],
  ["cvd-safe", "Colorblind-safe"],
  ["custom", "Custom"],
];

function matchesFilter(theme: ThemeDefinition, filter: FilterOption): boolean {
  if (filter === "all") return true;
  if (filter === "light" || filter === "dark") return theme.scheme === filter;
  return filter === "custom" ? Boolean(theme.custom) : Boolean(theme.badges?.includes(filter));
}

export default function AppearanceSettings() {
  const runtime = useThemeState();
  const [prefs, setPrefs] = useState<ThemePreferences>(getThemePreferences);
  const [filter, setFilter] = useState<FilterOption>("all");
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string>();
  const [importFeedback, setImportFeedback] = useState<string>();
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState<string>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const allThemes = [...BUILT_IN_THEMES, ...prefs.customThemes];
  const lightThemes = allThemes.filter((t) => t.scheme === "light");
  const darkThemes = allThemes.filter((t) => t.scheme === "dark");
  const activeTheme = findThemeById(runtime.themeId, prefs.customThemes)
    ?? findThemeById(runtime.scheme === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID)!;
  const audit = auditThemeAccessibility(activeTheme);
  const grouped = THEME_CATEGORIES
    .map((category) => ({ ...category, themes: allThemes.filter((t) => t.category === category.id && matchesFilter(t, filter)) }))
    .filter((group) => group.themes.length > 0);

  function commit(next: ThemePreferences, resolved?: ThemeDefinition) {
    setPrefs(next);
    saveThemePreferences(next, resolved);
  }

  function changeMode(mode: ThemeMode) {
    const scheme = mode === "system" ? runtime.scheme : mode;
    const targetId = scheme === "dark" ? prefs.darkThemeId : prefs.lightThemeId;
    commit({ ...prefs, mode }, findThemeById(targetId, prefs.customThemes));
  }

  function selectTheme(theme: ThemeDefinition) {
    const nextMode: ThemeMode = prefs.mode === "system" && theme.scheme === runtime.scheme ? "system" : theme.scheme;
    commit({
      ...prefs,
      mode: nextMode,
      lightThemeId: theme.scheme === "light" ? theme.id : prefs.lightThemeId,
      darkThemeId: theme.scheme === "dark" ? theme.id : prefs.darkThemeId,
    }, theme);
  }

  function pairFamily(theme: ThemeDefinition) {
    const partner = theme.pairId ? findThemeById(theme.pairId, prefs.customThemes) : undefined;
    const lightThemeId = theme.scheme === "light" ? theme.id : partner?.scheme === "light" ? partner.id : prefs.lightThemeId;
    const darkThemeId = theme.scheme === "dark" ? theme.id : partner?.scheme === "dark" ? partner.id : prefs.darkThemeId;
    const activeId = runtime.scheme === "dark" ? darkThemeId : lightThemeId;
    commit({ ...prefs, mode: "system", lightThemeId, darkThemeId }, findThemeById(activeId, prefs.customThemes));
  }

  function changePair(slot: "light" | "dark", themeId: string) {
    const next = slot === "light" ? { ...prefs, lightThemeId: themeId } : { ...prefs, darkThemeId: themeId };
    const activeId = runtime.scheme === "dark" ? next.darkThemeId : next.lightThemeId;
    commit(next, findThemeById(activeId, next.customThemes));
  }

  function resetDefaults() {
    const next: ThemePreferences = {
      version: 1, mode: "system", lightThemeId: DEFAULT_LIGHT_THEME_ID, darkThemeId: DEFAULT_DARK_THEME_ID,
      customThemes: prefs.customThemes,
    };
    commit(next, findThemeById(runtime.scheme === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID));
  }

  function removeCustom(id: string) {
    const customThemes = prefs.customThemes.filter((t) => t.id !== id);
    const lightThemeId = prefs.lightThemeId === id ? DEFAULT_LIGHT_THEME_ID : prefs.lightThemeId;
    const darkThemeId = prefs.darkThemeId === id ? DEFAULT_DARK_THEME_ID : prefs.darkThemeId;
    commit({ ...prefs, lightThemeId, darkThemeId, customThemes }, findThemeById(runtime.scheme === "dark" ? darkThemeId : lightThemeId, customThemes));
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(label);
      window.setTimeout(() => setCopyStatus(undefined), 2400);
    } catch {
      setCopyStatus("Clipboard unavailable — use Download JSON.");
    }
  }

  function downloadJson() {
    const url = URL.createObjectURL(new Blob([exportThemeJson(activeTheme)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeTheme.id}.feno-theme.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function runImport(raw: string) {
    setImportError(undefined);
    setImportFeedback(undefined);
    setImportWarnings([]);
    if (!raw.trim()) {
      setImportError("Paste a FenoCroft or VS Code theme JSON first.");
      return;
    }
    try {
      const result = importThemeConfig(raw);
      const customThemes = [...prefs.customThemes.filter((item) => item.id !== result.theme.id), result.theme];
      commit({
        ...prefs,
        mode: result.theme.scheme,
        lightThemeId: result.theme.scheme === "light" ? result.theme.id : prefs.lightThemeId,
        darkThemeId: result.theme.scheme === "dark" ? result.theme.id : prefs.darkThemeId,
        customThemes,
      }, result.theme);
      setImportFeedback(`Imported "${result.theme.name}" (${result.source === "vscode" ? "VS Code" : "FenoCroft JSON"}).`);
      setImportWarnings(result.audit.warnings);
      setImportText("");
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Could not import theme JSON.");
    }
  }

  function onFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setImportText(content);
      runImport(content);
    };
    reader.readAsText(file);
  }

  return (
    <div className="stack">
      <section className="panel stack">
        <div className="panel-header">
          <div>
            <p className="eyebrow"><Palette size={14} aria-hidden="true" /> Color mode &amp; pairing</p>
            <h2>Appearance preferences</h2>
            <p className="muted">Stored locally per browser or desktop window. Pair day and night palettes for Follow system mode, or lock one theme.</p>
          </div>
          <button type="button" className="button" onClick={resetDefaults}>
            <RefreshCw size={15} aria-hidden="true" /> Reset defaults
          </button>
        </div>

        <div className="cluster" role="group" aria-label="Color mode">
          <button type="button" className="button" data-active={prefs.mode === "system"}
            aria-pressed={prefs.mode === "system"} onClick={() => changeMode("system")}>
            Follow system ({runtime.scheme})
          </button>
          <button type="button" className="button" data-active={prefs.mode === "light"}
            aria-pressed={prefs.mode === "light"} onClick={() => changeMode("light")}>
            <Sun size={15} aria-hidden="true" /> Light
          </button>
          <button type="button" className="button" data-active={prefs.mode === "dark"}
            aria-pressed={prefs.mode === "dark"} onClick={() => changeMode("dark")}>
            <Moon size={15} aria-hidden="true" /> Dark
          </button>
        </div>

        <div className="settings-grid">
          <label className="field">
            <span>Day (light) palette</span>
            <select value={prefs.lightThemeId} onChange={(e) => changePair("light", e.target.value)}>
              {lightThemes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Night (dark) palette</span>
            <select value={prefs.darkThemeId} onChange={(e) => changePair("dark", e.target.value)}>
              {darkThemes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section className="panel stack">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Active palette audit</p>
            <h2>{activeTheme.name}</h2>
            <p className="muted">{activeTheme.description}</p>
          </div>
          <div className="cluster">
            <span className={`badge ${audit.wcagGrade === "Low" ? "badge-warn" : "badge-ok"}`}>WCAG {audit.wcagGrade}</span>
            {activeTheme.badges?.map((b) => <span key={b} className="badge">{BADGE_LABELS[b]}</span>)}
            {activeTheme.pairId && (
              <button type="button" className="button" onClick={() => pairFamily(activeTheme)}>Pair with system</button>
            )}
          </div>
        </div>

        <div className="settings-stat-grid" aria-label="Contrast and accessibility metrics">
          <div className="settings-stat"><span className="eyebrow">Body / Muted</span><strong className="mono">{audit.textContrast.toFixed(1)}:1 / {audit.mutedContrast.toFixed(1)}:1</strong></div>
          <div className="settings-stat"><span className="eyebrow">Primary button</span><strong className="mono">{audit.accentContrast.toFixed(1)}:1</strong></div>
          <div className="settings-stat"><span className="eyebrow">Min syntax</span><strong className="mono">{audit.minSyntaxContrast.toFixed(1)}:1</strong></div>
          <div className="settings-stat"><span className="eyebrow">Borders / CVD gap</span><strong className="mono">{audit.borderContrast.toFixed(1)}:1 / {audit.cvdDiffDistance.toFixed(2)}</strong></div>
        </div>

        <div className="theme-live-preview stack">
          <div className="cluster">
            <button type="button" className="button button-primary">Approve change</button>
            <button type="button" className="button">Inspect run</button>
            <span className="badge badge-ok">Connected</span>
            <span className="badge badge-warn">Pending</span>
            <span className="badge badge-danger">Denied</span>
          </div>
          <div className="theme-code-sample mono" aria-label="Syntax and diff token preview">
            <div className="tok-c">// Semantic syntax &amp; diff tokens update live</div>
            <div>
              <span className="tok-k">const</span>{" "}
              <span className="tok-v">budget</span> ={" "}
              <span className="tok-n">4096</span>;{" "}
              <span className="tok-e">applyTheme</span>(
              <span className="tok-s">&quot;{activeTheme.id}&quot;</span>);
            </div>
            <div className="theme-diff-line theme-diff-del">- timeout_secs = 6</div>
            <div className="theme-diff-line theme-diff-add">+ timeout_secs = 10</div>
          </div>
        </div>
      </section>

      <section className="panel stack">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Curated palettes</p>
            <h2>Theme library</h2>
          </div>
          <div className="cluster" role="group" aria-label="Filter themes">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" className="button" data-active={filter === id}
                aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
        </div>

        {grouped.length === 0 ? (
          <p className="notice muted">No themes match this filter.</p>
        ) : grouped.map((group) => (
          <div key={group.id} className="stack theme-category-group">
            <div><h3>{group.label}</h3><p className="muted">{group.description}</p></div>
            <div className="theme-grid">
              {group.themes.map((theme) => {
                const active = runtime.themeId === theme.id;
                const t = theme.tokens;
                return (
                  <article key={theme.id} className={`theme-card ${active ? "is-active" : ""}`}>
                    <button type="button" className="theme-card-trigger" aria-pressed={active} onClick={() => selectTheme(theme)}>
                      <div className="theme-swatch-preview" style={{ background: t.bg, borderColor: t.border }} aria-hidden="true">
                        <span className="theme-swatch-rail" style={{ background: t.rail, borderRightColor: t["rail-border"] }}>
                          <i style={{ background: t["rail-active"] }} /><i style={{ background: t["rail-muted"] }} /><i style={{ background: t["rail-badge-bg"] }} />
                        </span>
                        <span className="theme-swatch-main">
                          <span className="theme-swatch-card" style={{ background: t.surface, borderColor: t.border }}>
                            <span className="theme-swatch-line" style={{ background: t.text }} />
                            <span className="theme-swatch-line is-muted" style={{ background: t.muted }} />
                            <span className="theme-swatch-dots">
                              <i style={{ background: t.accent }} /><i style={{ background: t.ok }} /><i style={{ background: t.warn }} /><i style={{ background: t.danger }} />
                            </span>
                          </span>
                        </span>
                      </div>
                      <div className="theme-card-body">
                        <div className="theme-card-head">
                          <strong>{theme.name}</strong>
                          {active && <span className="badge badge-ok">Active</span>}
                        </div>
                        <p className="muted theme-card-desc">{theme.description}</p>
                        <div className="cluster theme-card-tags">
                          <span className="badge">{theme.scheme === "dark" ? "Dark" : "Light"}</span>
                          {theme.badges?.map((b) => <span key={b} className="badge">{BADGE_LABELS[b]}</span>)}
                          {!active && prefs.lightThemeId === theme.id && <span className="badge">Day pair</span>}
                          {!active && prefs.darkThemeId === theme.id && <span className="badge">Night pair</span>}
                        </div>
                      </div>
                    </button>
                    {theme.custom && (
                      <div className="theme-card-actions">
                        <button type="button" className="button button-danger" aria-label={`Remove ${theme.name}`} onClick={() => removeCustom(theme.id)}>
                          <Trash2 size={14} aria-hidden="true" /> Remove
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <section className="panel stack">
        <div>
          <p className="eyebrow">Portability &amp; team sync</p>
          <h2>Export &amp; import theme config</h2>
          <p className="muted">Export JSON or CSS tokens, or import FenoCroft JSON or VS Code color themes / <code>settings.json</code>.</p>
        </div>

        <div className="cluster">
          <button type="button" className="button" onClick={() => void copyText(exportThemeJson(activeTheme), "Copied theme JSON.")}>Copy JSON</button>
          <button type="button" className="button" onClick={downloadJson}>Download JSON</button>
          <button type="button" className="button" onClick={() => void copyText(exportThemeCss(activeTheme), "Copied CSS variables.")}>Copy CSS variables</button>
          <button type="button" className="button" onClick={() => fileInputRef.current?.click()}>Import JSON file</button>
          <input ref={fileInputRef} type="file" accept=".json,application/json" hidden aria-label="Upload theme JSON file" onChange={onFileUpload} />
        </div>
        {copyStatus && <p className="notice" role="status">{copyStatus}</p>}

        <label className="field">
          <span>Paste FenoCroft theme JSON or VS Code <code>settings.json</code> / color theme</span>
          <textarea rows={4} className="mono"
            placeholder='{"name":"My Theme","type":"dark","colors":{"editor.background":"#161b22"}}'
            value={importText} onChange={(e) => setImportText(e.target.value)} />
        </label>
        <div className="cluster">
          <button type="button" className="button button-primary" onClick={() => runImport(importText)}>Import &amp; apply theme</button>
        </div>

        {importError && <p className="notice notice-danger" role="alert">{importError}</p>}
        {importFeedback && <p className="notice" role="status">{importFeedback}</p>}
        {importWarnings.length > 0 && (
          <div className="notice" role="status">
            <strong>Contrast warnings:</strong>
            <ul className="theme-warning-list">{importWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
        )}
      </section>
    </div>
  );
}
