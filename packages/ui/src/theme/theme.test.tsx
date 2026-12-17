import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import AppearanceSettings from "../workspaces/settings/AppearanceSettings";
import {
  BUILT_IN_THEMES,
  auditThemeAccessibility,
  contrastRatio,
  cvdColorDistance,
  exportThemeCss,
  exportThemeJson,
  importThemeConfig,
} from "./palettes";
import { initTheme, resetThemeRuntimeForTests, toggleColorScheme } from "./runtime";
import { TOKEN_KEYS } from "./types";

afterEach(() => {
  resetThemeRuntimeForTests();
});

describe("Theme palette accessibility & CVD verification", () => {
  it("passes WCAG 2.1 AA contrast on every built-in theme and AAA + >= 3:1 borders on high-contrast themes", () => {
    expect(BUILT_IN_THEMES.length).toBeGreaterThanOrEqual(17);
    for (const theme of BUILT_IN_THEMES) {
      const report = auditThemeAccessibility(theme);
      expect(report.warnings, `${theme.id} had contrast warnings: ${report.warnings.join("; ")}`).toEqual([]);
      expect(report.minTextContrast, `${theme.id} min text contrast`).toBeGreaterThanOrEqual(4.5);
      expect(report.minSyntaxContrast, `${theme.id} min syntax contrast`).toBeGreaterThanOrEqual(4.5);

      if (theme.badges?.includes("high-contrast")) {
        expect(report.wcagGrade, `${theme.id} should meet WCAG AAA`).toBe("AAA");
        expect(report.borderContrast, `${theme.id} border contrast`).toBeGreaterThanOrEqual(3.0);
        const railBorder = contrastRatio(theme.tokens["rail-border"], theme.tokens.rail) ?? 0;
        expect(railBorder, `${theme.id} rail border contrast`).toBeGreaterThanOrEqual(3.0);
      }

      if (theme.badges?.includes("cvd-safe")) {
        const deut = cvdColorDistance(theme.tokens["diff-add"], theme.tokens["diff-del"], "deuteranopia") ?? 0;
        const prot = cvdColorDistance(theme.tokens["diff-add"], theme.tokens["diff-del"], "protanopia") ?? 0;
        expect(deut, `${theme.id} deuteranopia diff separation`).toBeGreaterThanOrEqual(0.35);
        expect(prot, `${theme.id} protanopia diff separation`).toBeGreaterThanOrEqual(0.35);
      }
    }
  });
});

describe("Theme export & import portability", () => {
  it("round-trips FenoCroft JSON and exports all CSS tokens", () => {
    const mocha = BUILT_IN_THEMES.find((theme) => theme.id === "catppuccin-mocha")!;
    const json = exportThemeJson(mocha);
    const imported = importThemeConfig(json);
    expect(imported.source).toBe("fenocroft");
    expect(imported.theme.scheme).toBe("dark");
    expect(imported.theme.tokens.accent).toBe(mocha.tokens.accent);
    expect(imported.audit.warnings).toEqual([]);

    const css = exportThemeCss(mocha);
    for (const key of TOKEN_KEYS) {
      expect(css).toContain(`--${key}:`);
    }
  });

  it("imports VS Code color themes and workbench.colorCustomizations with safe fallbacks", () => {
    const vscodeTheme = JSON.stringify({
      name: "Midnight Slate",
      type: "dark",
      colors: {
        "editor.background": "#141821",
        "editor.foreground": "#e6edf3",
        "sideBar.background": "#0e1118",
        "button.background": "#6aa9ff",
        "button.foreground": "#0d1117",
        "gitDecoration.addedResourceForeground": "#6aa9ff",
        "gitDecoration.deletedResourceForeground": "#ffa657",
      },
      tokenColors: [
        { scope: "comment", settings: { foreground: "#8f9bb3" } },
        { scope: ["keyword", "storage"], settings: { foreground: "#d2a8ff" } },
        { scope: "string", settings: { foreground: "#7ee787" } },
      ],
    });
    const imported = importThemeConfig(vscodeTheme);
    expect(imported.source).toBe("vscode");
    expect(imported.theme.name).toBe("Midnight Slate");
    expect(imported.theme.scheme).toBe("dark");
    expect(imported.theme.tokens.surface).toBe("#141821");
    expect(imported.theme.tokens.accent).toBe("#6aa9ff");
    expect(imported.theme.tokens["syntax-keyword"]).toBe("#d2a8ff");
    expect(imported.theme.tokens["diff-add"]).toBe("#6aa9ff");
  });

  it("rejects invalid JSON or unrecognized payloads", () => {
    expect(() => importThemeConfig("{bad")).toThrow(/Invalid JSON/);
    expect(() => importThemeConfig('{"hello":"world"}')).toThrow(/Unrecognized format/);
  });
});

describe("AppearanceSettings UI and runtime sync", () => {
  it("switches palettes live, sets high-contrast attributes, preserves paired day/night selections, and imports custom themes", async () => {
    const user = userEvent.setup();
    initTheme();
    render(<AppearanceSettings />);

    // Select Catppuccin Frappé (low-fatigue dark)
    await user.click(screen.getByRole("button", { name: /Catppuccin Frappé/i }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeId).toBe("catppuccin-frappe");
    expect(document.documentElement.style.getPropertyValue("--bg")).toBe("#292c3c");

    // Select High Contrast Light
    await user.click(screen.getByRole("button", { name: /High Contrast Light/i }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themeId).toBe("high-contrast-light");
    expect(document.documentElement.dataset.contrast).toBe("more");

    // Quick toggle flips back to dark using the paired Catppuccin Frappé selection
    toggleColorScheme();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeId).toBe("catppuccin-frappe");

    // Import a custom VS Code theme via paste box
    const textarea = screen.getByRole("textbox", { name: /Paste FenoCroft theme JSON/i });
    const sample = JSON.stringify({
      name: "Oceanic Custom",
      type: "dark",
      colors: { "editor.background": "#121a24", "editor.foreground": "#e8f1fb", "button.background": "#64b5f6" },
    });
    await user.click(textarea);
    await user.paste(sample);
    await user.click(screen.getByRole("button", { name: /Import & apply theme/i }));

    expect(await screen.findByText(/Imported "Oceanic Custom"/i)).toBeInTheDocument();
    expect(document.documentElement.dataset.themeId).toBe("custom-oceanic-custom");
    expect(document.documentElement.style.getPropertyValue("--surface")).toBe("#121a24");

    // Remove custom theme cleanly
    await user.click(screen.getByRole("button", { name: /Remove Oceanic Custom/i }));
    expect(document.documentElement.dataset.themeId).toBe("fenocroft-dark");
  });
});
