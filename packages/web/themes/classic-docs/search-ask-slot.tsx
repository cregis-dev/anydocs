'use client';

// Tiny client wrapper that owns the pathname → activePageId derivation for the
// classic-docs sidebar Search + Ask AI panel. Extracted from `reader-layout.tsx`
// so the layout itself can stay a Server Component (and benefit from RSC
// streaming) — the only piece of the layout that actually needed `usePathname`
// was this slot.

import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

import { SearchAskPanel } from '@/components/docs/search-ask-panel';
import { SearchPanel } from '@/components/docs/search-panel';
import { getDocsUiCopy } from '@/components/docs/docs-ui-copy';
import type { DocsLang, PublishedPageSummary } from '@/lib/docs/types';
import { findReaderPageId } from '@/lib/docs/reader-slug';
import { CLASSIC_DOCS_THEME_CLASS_NAME } from '@/themes/classic-docs/manifest';

type ClassicDocsSearchAskSlotProps = {
  lang: DocsLang;
  pages: PublishedPageSummary[];
  findHref?: string;
  indexHref?: string;
  documentationName: string;
  endpointBaseUrl?: string;
  inputClassName?: string;
  resultsClassName?: string;
};

export function ClassicDocsSearchAskSlot({
  lang,
  pages,
  findHref,
  indexHref,
  documentationName,
  endpointBaseUrl,
  inputClassName = 'h-9 rounded-md border bg-fd-background px-3.5 text-[13px]',
  resultsClassName = 'rounded-lg',
}: ClassicDocsSearchAskSlotProps) {
  const [runtimeAsk, setRuntimeAsk] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [restoreFocus, setRestoreFocus] = useState(false);
  useEffect(() => {
    if (endpointBaseUrl) return;
    const controller = new AbortController();
    fetch('/reader-runtime.json', { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) return response.json();
        // The optional file can be a large HTML 404 in CLI preview.
        await response.body?.cancel();
        return null;
      })
      .then((config) => { if (config?.ask === true) setRuntimeAsk(true); })
      .catch(() => {});
    return () => controller.abort();
  }, [endpointBaseUrl]);
  const pathname = usePathname();
  const activePageId = useMemo(
    () => findReaderPageId(pathname, lang, pages),
    [lang, pathname, pages],
  );

  // Never replace a live dialog when the runtime capability arrives late.
  // Upgrade its trigger only after the user closes their search.
  if (searchOpen || (!endpointBaseUrl && !runtimeAsk)) {
    return <SearchPanel
      onOpenChange={(open) => {
        setSearchOpen(open);
        setRestoreFocus(!open && (runtimeAsk || Boolean(endpointBaseUrl)));
      }}
      lang={lang}
      findHref={findHref}
      indexHref={indexHref}
      placeholder={getDocsUiCopy(lang).sidebar.searchPlaceholder}
      inputClassName={inputClassName}
      resultsClassName={resultsClassName}
    />;
  }

  return (
    <SearchAskPanel
      restoreTriggerFocus={restoreFocus}
      lang={lang}
      findHref={findHref}
      indexHref={indexHref}
      currentPageId={activePageId}
      documentationName={documentationName}
      endpointBaseUrl={endpointBaseUrl || '/ask-api'}
      portalClassName={CLASSIC_DOCS_THEME_CLASS_NAME}
      inputClassName={inputClassName}
      resultsClassName={resultsClassName}
    />
  );
}
