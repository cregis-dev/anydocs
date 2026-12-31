'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';

import { getDocsUiCopy } from '@/components/docs/docs-ui-copy';
import { findReaderPageId } from '@/lib/docs/reader-slug';
import type { DocsLang, NavigationDoc, PublishedPageSummary } from '@/lib/docs/types';
import { normalizeRoutePath, pageBelongsToGroup } from '@/lib/themes/atlas-nav';
import type { ClassicNavLink } from '@/lib/themes/classic-nav';
import { cn } from '@/lib/utils';

export function ClassicTopNavigation({ links, nav, lang, pages }: {
  links: ClassicNavLink[];
  nav: NavigationDoc;
  lang: DocsLang;
  pages: PublishedPageSummary[];
}) {
  const pathname = usePathname();
  const pageId = findReaderPageId(pathname, lang, pages);
  const matches = links.filter((link) => link.groupId && pageId && pageBelongsToGroup(nav.items, link.groupId, pageId));
  return (
    <nav aria-label={getDocsUiCopy(lang).sidebar.topNavigation}
      className="flex min-w-0 items-center gap-6 overflow-x-auto border-b border-fd-border px-5 sm:px-7 lg:px-9">
      {links.map((link) => {
        const group = link.groupId;
        const active = group
          ? matches.length === 1 && matches[0].id === link.id
          : normalizeRoutePath(pathname) === normalizeRoutePath(link.href);
        const className = cn(
          'inline-flex min-h-12 shrink-0 items-center gap-1 border-b-2 px-0.5 text-sm font-medium focus-visible:outline-offset-[-2px]',
          active ? 'border-fd-primary text-fd-foreground' : 'border-transparent text-fd-muted-foreground hover:text-fd-foreground',
        );
        return group ? (
          <Link key={link.id} href={link.href} aria-current={active ? 'location' : undefined} className={className}>
            {link.label}
          </Link>
        ) : (
          <a key={link.id} href={link.href} className={className} aria-current={active ? 'page' : undefined}
            target={link.openInNewTab ? '_blank' : undefined} rel={link.openInNewTab ? 'noopener noreferrer' : undefined}>
            {link.label}
            {link.openInNewTab && <ArrowUpRight className="size-3.5" aria-hidden="true" />}
          </a>
        );
      })}
    </nav>
  );
}
