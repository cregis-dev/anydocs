import { isTopNavDestination } from '@anydocs/core/reader';
import type { ProjectSiteTopNavItem } from '@anydocs/core';
import type { DocsLang, NavigationDoc, PublishedPageSummary } from '../docs/types.ts';
import { findFirstPageIdInGroup, resolveTopNavLabel } from './atlas-nav.ts';

export type ClassicNavLink = { id: string; label: string; href: string; groupId?: string; openInNewTab?: boolean };

export { isTopNavDestination as isClassicNavDestination };

export function buildClassicNavLinks(
  items: ProjectSiteTopNavItem[] | undefined,
  lang: DocsLang,
  nav: NavigationDoc,
  pages: PublishedPageSummary[],
): ClassicNavLink[] {
  const links: ClassicNavLink[] = [];
  for (const item of items ?? []) {
    const label = resolveTopNavLabel(item.label, lang).trim();
    if (!label) continue;
    const id = item.id;
    if (item.type === 'external') {
      if (isTopNavDestination(item.href)) links.push({ id, label, href: item.href, openInNewTab: item.openInNewTab });
      continue;
    }
    // The published tree already excludes hidden pages and unapproved content.
    const targetId = findFirstPageIdInGroup(nav.items, item.groupId);
    const page = pages.find((candidate) => candidate.id === targetId);
    if (page) links.push({ id, label, href: `/${lang}/${page.slug}`, groupId: item.groupId });
  }
  return links;
}

// Switching sections must never make unlinked parts of the site unreachable.
export function coversAllGroups(nav: NavigationDoc, links: ClassicNavLink[]) {
  const groups = new Set(links.map((link) => link.groupId).filter(Boolean));
  if (groups.size < 2) return false;
  const owners = new Map<string, string>();
  function uniqueToGroup(items: NavigationDoc['items'], group: string): boolean {
    return items.every((item) => {
      if (item.type === 'link') return true;
      if (item.type !== 'page') return uniqueToGroup(item.children, group);
      const owner = owners.get(item.pageId);
      owners.set(item.pageId, group);
      return !owner || owner === group;
    });
  }
  return nav.items.every((item) =>
    (item.type === 'folder' || item.type === 'section') && item.id && groups.has(item.id) &&
    uniqueToGroup(item.children, item.id),
  );
}
