import type { NavItem, NavigationDoc } from '../types/docs.ts';

type Group = Extract<NavItem, { type: 'section' | 'folder' }>;
type PageTitle = { id: string; title: string };

// Called on the published navigation only. Keep the source tree intact so
// pagination, language switching and existing deep links retain their order.
export function getGroupLandingPage(group: Group, pages: readonly PageTitle[]) {
  const first = group.children[0];
  if (first?.type !== 'page' || first.hidden) return null;
  const page = pages.find((entry) => entry.id === first.pageId);
  if (!page || (first.titleOverride ?? page.title).trim() !== group.title.trim()) return null;
  return first;
}

export function buildBreadcrumbsByPageId(nav: NavigationDoc, linkGroupPages?: readonly PageTitle[]) {
  const map = new Map<string, string[]>();
  const walk = (items: NavItem[], trail: string[]) => {
    for (const item of items) {
      if (item.type === 'page') {
        map.set(item.pageId, trail);
        continue;
      }
      if (item.type === 'link') continue;
      const nextTrail = item.title ? [...trail, item.title] : trail;
      walk(item.children, nextTrail);
      if (linkGroupPages && trail.length > 0) {
        const landing = getGroupLandingPage(item, linkGroupPages);
        if (landing) map.set(landing.pageId, trail);
      }
    }
  };
  walk(nav.items, []);
  return map;
}
