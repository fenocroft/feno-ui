import { HighlightStyle, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ColorScheme } from "./types";

const COLOR_TO_VAR: Record<string, string> = {
  "#404740": "var(--syntax-comment)",
  "#940": "var(--syntax-comment)",
  "#708": "var(--syntax-keyword)",
  "#219": "var(--syntax-number)",
  "#164": "var(--syntax-number)",
  "#a11": "var(--syntax-string)",
  "#e40": "var(--syntax-string)",
  "#00f": "var(--syntax-entity)",
  "#085": "var(--syntax-entity)",
  "#167": "var(--syntax-entity)",
  "#256": "var(--syntax-entity)",
  "#30a": "var(--syntax-variable)",
  "#00c": "var(--syntax-variable)",
  "#f00": "var(--danger)",
};

const tokenHighlightStyle = HighlightStyle.define(
  defaultHighlightStyle.specs.map((spec) => {
    const mapped = typeof spec.color === "string" ? COLOR_TO_VAR[spec.color] : undefined;
    return mapped ? { ...spec, color: mapped } : spec;
  }),
);

function buildEditorChrome(dark: boolean): Extension {
  return EditorView.theme({
    "&": {
      background: "var(--surface)",
      color: "var(--text)",
    },
    ".cm-content, .cm-gutters": { fontFamily: "var(--font-mono)" },
    ".cm-content": { caretColor: "var(--text)" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
    ".cm-gutters": {
      background: "var(--surface-raised)",
      borderColor: "var(--border)",
      color: "var(--muted)",
    },
    ".cm-activeLine, .cm-activeLineGutter": {
      background: "color-mix(in srgb, var(--accent) 12%, transparent)",
    },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
      background: "color-mix(in srgb, var(--accent) 26%, transparent) !important",
    },
    "&.cm-merge-a .cm-changedLine, .cm-deletedChunk": {
      background: "color-mix(in srgb, var(--diff-del) 14%, transparent)",
    },
    "&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine": {
      background: "color-mix(in srgb, var(--diff-add) 14%, transparent)",
    },
    "&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText": {
      background: "linear-gradient(color-mix(in srgb, var(--diff-del) 55%, transparent), color-mix(in srgb, var(--diff-del) 55%, transparent)) bottom/100% 2px no-repeat",
    },
    "&.cm-merge-b .cm-changedText": {
      background: "linear-gradient(color-mix(in srgb, var(--diff-add) 55%, transparent), color-mix(in srgb, var(--diff-add) 55%, transparent)) bottom/100% 2px no-repeat",
    },
    "&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter": {
      background: "var(--diff-del)",
    },
    "&.cm-merge-b .cm-changedLineGutter": {
      background: "var(--diff-add)",
    },
  }, { dark });
}

const lightChrome = buildEditorChrome(false);
const darkChrome = buildEditorChrome(true);
const highlightExtension = syntaxHighlighting(tokenHighlightStyle);

export function createCodeMirrorTheme(scheme: ColorScheme): Extension {
  return [scheme === "dark" ? darkChrome : lightChrome, highlightExtension];
}
