'use client';

import { useRouter } from 'next/navigation';
import { type MouseEvent, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { History } from 'lucide-react';

import { loadPreferredReaderSearchIndex, type LoadedReaderSearchIndex } from '@/lib/docs/search';
import { getDocsUiCopy } from '@/components/docs/docs-ui-copy';
import { samePageHeading, selectHeading } from './heading-navigation';
import { clearSearchHistory, readSearchHistory, rememberSearch } from '@/lib/docs/search-history';
import type { DocsLang } from '@/lib/docs/types';

// Share keyboard and pointer behavior across the standard and Ask dialogs.
// Let Next handle other routes and the browser handle modified clicks.
export function useSearchResultNavigation(lang: DocsLang, query: string, close: () => void) {
  const router = useRouter();
  const pending = useRef<HTMLElement | null>(null);

  function openResult(href: string, event?: MouseEvent<HTMLAnchorElement>) {
    if (event && (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
      return;
    }
    rememberSearch(lang, query);
    pending.current = samePageHeading(href);
    if (pending.current) event?.preventDefault();
    close();
    if (!pending.current && !event) router.push(href);
  }

  function onCloseAutoFocus(event: Event) {
    const heading = pending.current;
    pending.current = null;
    if (!heading?.isConnected) return;
    // Wait until the focus trap releases the document. Returning focus to
    // the trigger here would scroll away from the selected search result.
    event.preventDefault();
    selectHeading(heading, true);
  }

  return { openResult, onCloseAutoFocus };
}

// The two dialogs share the same index contract. Ignore completions from
// a previous language or project, including deferred loads during navigation.
export function useReaderSearchIndex(
  lang: DocsLang, findHref: string | undefined, indexHref: string | undefined,
  requested: boolean, query: string, prefetch = false,
) {
  const projectId = typeof document === 'undefined' ? undefined : document.documentElement.dataset.docsProject;
  const scope = JSON.stringify([projectId, lang, findHref, indexHref]);
  // A live preview can withdraw a page between prefetch and opening the
  // dialog, or between two searches without changing the URL.
  const live = Boolean(findHref?.startsWith('/api/docs/') || indexHref?.startsWith('/api/docs/'));
  // The query stays in the browser. Refresh only after a pause in typing.
  const liveQuery = live && requested ? query.trim() : '';
  const key = useMemo(() => ({ scope, liveQuery }), [scope, liveQuery]);
  const [loaded, setLoaded] = useState<{ key: typeof key; data: LoadedReaderSearchIndex } | null>(null);
  const pending = useRef<{ key: typeof key; promise: Promise<LoadedReaderSearchIndex> } | null>(null);
  const current = loaded?.key === key ? loaded.data : null;

  useEffect(() => {
    if (current || (!requested && (!prefetch || loaded?.key.scope === key.scope))) return;
    let cancelled = false;
    const start = () => {
      if (pending.current?.key !== key) {
        pending.current = { key, promise: loadPreferredReaderSearchIndex(lang, { findHref, indexHref, projectId }) };
      }
      void pending.current.promise.then((data) => {
        if (!cancelled) setLoaded({ key, data });
      });
    };
    let cancelIdle: (() => void) | undefined;
    if (requested && live) {
      if (!key.liveQuery) return;
      const id = window.setTimeout(start, 180);
      cancelIdle = () => window.clearTimeout(id);
    } else if (requested) {
      start();
    } else if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(start, { timeout: 10_000 });
      cancelIdle = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(start, 4_000);
      cancelIdle = () => window.clearTimeout(id);
    }
    return () => { cancelled = true; cancelIdle?.(); };
  }, [current, findHref, indexHref, key, lang, live, loaded?.key.scope, prefetch, projectId, requested]);

  return current;
}

// A landing page can have two triggers, and the desktop sidebar is also
// mounted on mobile. Prefer a visible trigger; allow keyboard access on an
// article when the entire navigation is collapsed.
export function useSearchShortcut(open: () => void) {
  const trigger = useRef<HTMLButtonElement>(null);
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))) return;
    const current = trigger.current;
    if (!current || current.closest('[aria-hidden="true"]')) return;
    // The landing-page search and sidebar Ask dialog can both be visible.
    const focusedTrigger = target instanceof Element && target.closest('[data-docs-search-trigger]');
    if (focusedTrigger && focusedTrigger !== current) return;
    if (!current.getClientRects().length &&
        Array.from(document.querySelectorAll('[data-docs-search-trigger]')).some((item) => item.getClientRects().length)) return;
    event.preventDefault();
    open();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return trigger;
}

export function SearchStart({ lang, onSelect }: { lang: DocsLang; onSelect: (query: string) => void }) {
  // Dialog contents mount on open, so both entry points read the latest history.
  const [recent, setRecent] = useState(() => readSearchHistory(lang));
  const copy = getDocsUiCopy(lang);
  return (
    <div className="space-y-5 px-3 py-4">
      <div className="text-sm leading-6 text-fd-muted-foreground">{copy.sidebar.searchHint}</div>
      {recent.length > 0 && (
        <div role="group" aria-label={copy.search.recent}>
          <div className="mb-2 flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-fd-foreground">{copy.search.recent}</span>
            <button type="button" className="min-h-7 text-xs text-fd-muted-foreground hover:underline"
              onClick={() => {
                clearSearchHistory(lang);
                setRecent([]);
                onSelect('');
              }}>
              {copy.search.clearHistory}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {recent.map((term) => (
              <button type="button" key={term} onClick={() => onSelect(term)}
                className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-md border border-fd-border bg-fd-background px-3 text-sm text-fd-foreground hover:bg-fd-muted">
                <History aria-hidden="true" className="size-3.5 shrink-0 text-fd-muted-foreground" />
                <span className="truncate">{term}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-fd-muted-foreground">
        <span><kbd>↑↓</kbd> {copy.search.navigate}</span>
        <span><kbd>Enter</kbd> {copy.search.select}</span>
        <span><kbd>Esc</kbd> {copy.search.close}</span>
      </div>
    </div>
  );
}
