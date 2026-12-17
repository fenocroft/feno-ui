import { markdown } from "@codemirror/lang-markdown";
import { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { createCodeMirrorTheme } from "../../theme/codemirror";
import { useThemeState } from "../../theme/runtime";

const tomlLanguage = StreamLanguage.define(toml);
const shellLanguage = StreamLanguage.define(shell);
const markdownLanguage = markdown();

export interface StudioEditorProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  language: "markdown" | "shell" | "toml";
  minHeight?: string;
}

export default function StudioEditor({
  label, value, onChange, language, minHeight = "22rem",
}: StudioEditorProps) {
  const { scheme } = useThemeState();
  const syntax = { markdown: markdownLanguage, shell: shellLanguage, toml: tomlLanguage }[language];
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      minHeight={minHeight}
      indentWithTab={false}
      theme="none"
      extensions={[
        syntax,
        createCodeMirrorTheme(scheme),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": label }),
      ]}
    />
  );
}
