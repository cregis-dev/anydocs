'use client';

import type { DocContentV1 } from '@anydocs/core';

import { CanonicalDocView } from '@/components/docs/canonical-doc-view';
import { MarkdownView } from '@/components/docs/markdown-view';
import type { ReaderImages } from '@/lib/docs/reader-images';

export function DocContentView({
  docContent,
  readerImages,
  markdown,
  markdownClassName,
  unavailableMessage,
}: {
  docContent: DocContentV1 | null;
  readerImages?: ReaderImages;
  markdown: string;
  markdownClassName?: string;
  unavailableMessage?: string;
}) {
  if (docContent) {
    return <CanonicalDocView content={docContent} className={markdownClassName} images={readerImages} />;
  }

  if (unavailableMessage) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-5 py-4 text-sm leading-6 text-amber-950">
        {unavailableMessage}
      </div>
    );
  }

  return <MarkdownView markdown={markdown} className={markdownClassName} />;
}
