import { useEffect, useRef } from "react";
import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { createCodeMirrorTheme } from "../../theme/codemirror";
import { useThemeState } from "../../theme/runtime";

const baseExtensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), markdown()];

export default function ProposalDiff({ before, after }: { before: string; after: string }) {
  const host = useRef<HTMLDivElement>(null);
  const { scheme } = useThemeState();
  useEffect(() => {
    if (!host.current) return;
    const extensions = [...baseExtensions, createCodeMirrorTheme(scheme)];
    const merge = new MergeView({
      parent: host.current,
      a: { doc: before, extensions },
      b: { doc: after, extensions },
    });
    return () => merge.destroy();
  }, [before, after, scheme]);
  return <div className="proposal-diff" aria-label="Read-only version comparison" ref={host} />;
}
