import { lazy, Suspense } from "react";
import type { MarkdownPreviewProps } from "./MarkdownPreview";

const LazyMarkdownPreview = lazy(() =>
  import("./MarkdownPreview").then(({ MarkdownPreview }) => ({ default: MarkdownPreview })),
);

export function MarkdownPreviewLazy(props: MarkdownPreviewProps) {
  return (
    <Suspense fallback={null}>
      <LazyMarkdownPreview {...props} />
    </Suspense>
  );
}
