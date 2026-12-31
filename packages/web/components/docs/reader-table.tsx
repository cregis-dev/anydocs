'use client';

import { Children, isValidElement, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Search, X } from 'lucide-react';

import { useHydrated } from '@/components/docs/use-hydrated';
import { getDocsUiCopy, inferDocsLangFromPathname } from '@/components/docs/docs-ui-copy';

function visibleText(children: ReactNode): string {
  return Children.toArray(children).map((child) => {
    if (!isValidElement<{ children?: ReactNode; alt?: string }>(child)) return String(child);
    if (child.type === 'br') return ' ';
    if (typeof child.props.alt === 'string') return child.props.alt;
    const text = visibleText(child.props.children);
    return child.type === 'td' || child.type === 'th' ? text + ' ' : text;
  }).join('');
}

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Both canonical and GFM tables supply native thead/tbody rows. Index their
// displayed text once per table; keep the original cells, links and row keys.
export function ReaderTable({ children }: { children?: ReactNode }) {
  const hydrated = useHydrated();
  const { common } = getDocsUiCopy(inferDocsLangFromPathname(usePathname()));
  const tableId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const { head, rows } = useMemo(() => {
    const sections = Children.toArray(children).filter(isValidElement<{ children?: ReactNode }>);
    const head = sections.find((section) => section.type === 'thead');
    const body = sections.find((section) => section.type === 'tbody');
    const rows = Children.toArray(body?.props.children).filter(isValidElement).map((row) => ({
      row, text: normalize(visibleText(row)),
    }));
    return { head, rows };
  }, [children]);
  const term = normalize(query);
  const matches = term ? rows.filter(({ text }) => text.includes(term)) : rows;
  const clear = () => {
    setQuery('');
    input.current?.focus();
  };

  return (
    <div data-doc-table className="my-6 min-w-0">
      {rows.length > 0 && (
        <div className="relative mb-2">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fd-muted-foreground" />
          <input
            type="search"
            disabled={!hydrated}
            ref={input}
            aria-label={common.filterTable}
            aria-controls={tableId}
            placeholder={common.filterTable}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) clear();
            }}
            className="h-10 w-full rounded-lg border border-fd-border bg-fd-background px-10 text-base text-fd-foreground sm:text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-fd-ring [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button type="button" aria-label={common.clearFilter} onClick={clear}
              className="absolute right-1 top-1 grid size-8 place-items-center rounded-md text-fd-muted-foreground hover:bg-fd-muted">
              <X aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-fd-border">
        <table id={tableId}>
          {head}
          <tbody>{matches.map(({ row }) => row)}</tbody>
        </table>
        <div role="status" className="text-center text-sm text-fd-muted-foreground empty:hidden">
          {!matches.length && term && <div className="py-5">{common.noMatchingRows}</div>}
        </div>
      </div>
    </div>
  );
}
