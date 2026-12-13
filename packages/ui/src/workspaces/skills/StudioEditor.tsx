import { markdown } from "@codemirror/lang-markdown";
import { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

const tomlLanguage = StreamLanguage.define(toml);
const shellLanguage = StreamLanguage.define(shell);
const markdownLanguage = markdown();
const theme = EditorView.theme({
  "&": {
    background: "var(--surface)",
    color: "var(--text)",
  },
  ".cm-content, .cm-gutters": { fontFamily: "var(--font-mono)" },
  ".cm-content": { caretColor: "var(--text)" },
  ".cm-gutters": {
    background: "var(--surface-raised)",
    borderColor: "var(--border)",
    color: "var(--muted)",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    background: "color-mix(in srgb, var(--accent) 12%, transparent)",
  },
  ".cm-selectionBackground": {
    background: "color-mix(in srgb, var(--accent) 25%, transparent) !important",
  },
});

export interface StudioEditorProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  language: "markdown" | "shell" | "toml";
  readOnly?: boolean;
  minHeight?: string;
}

export default function StudioEditor({
  label, value, onChange, language, readOnly, minHeight = "22rem",
}: StudioEditorProps) {
  const syntax = { markdown: markdownLanguage, shell: shellLanguage, toml: tomlLanguage }[language];
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      minHeight={minHeight}
      readOnly={readOnly}
      indentWithTab={false}
      extensions={[
        syntax,
        theme,
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": label }),
      ]}
    />
  );
}
