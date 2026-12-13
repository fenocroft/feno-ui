import { useSyncExternalStore } from "react";
import { parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs";
import { FileDiff, PatchDiff } from "@pierre/diffs/react";

function subscribeTheme(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function readTheme() {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" ? theme : "system";
}

export default function PatchPreview({ patch, split = false }: { patch: string; split?: boolean }) {
  const themeType = useSyncExternalStore(subscribeTheme, readTheme);
  let files: FileDiffMetadata[];
  try {
    files = parsePatchFiles(patch).flatMap(({ files }) => files);
  } catch {
    files = [];
  }
  if (!files.length) return <pre className="triage-output">{patch}</pre>;
  const options = { diffStyle: split ? "split" : "unified", overflow: "scroll", themeType } as const;

  return (
    <div className="stack patch-preview">
      <ul className="patch-files mono" aria-label="Changed files">
        {files.map((file, index) => <li key={`${index}:${file.name}`}>
          {file.prevName && file.prevName !== file.name && `${file.prevName} → `}{file.name}
        </li>)}
      </ul>
      {files.length === 1
        ? <PatchDiff patch={patch} options={options} />
        : files.map((file, index) => <FileDiff key={`${index}:${file.name}`} fileDiff={file} options={options} />)}
    </div>
  );
}
