import { lazy, Suspense } from "react";

const PatchPreview = lazy(() => import("./PatchPreview"));

export default function LazyPatch({ patch, split }: { patch: string; split?: boolean }) {
  return (
    <Suspense fallback={<p role="status" className="muted">Loading patch…</p>}>
      <PatchPreview patch={patch} split={split} />
    </Suspense>
  );
}
