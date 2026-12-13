import { useEffect, useRef } from "react";
import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";

const extensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), markdown()];

export default function ProposalDiff({ before, after }: { before: string; after: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const merge = new MergeView({
      parent: host.current,
      a: { doc: before, extensions },
      b: { doc: after, extensions },
    });
    return () => merge.destroy();
  }, [before, after]);
  return <div className="proposal-diff" aria-label="Read-only version comparison" ref={host} />;
}
