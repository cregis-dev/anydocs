import type { ProjectSiteTopNavItem } from '../types/project.ts';

function cleanTarget(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.trim() !== value || value.includes('\\')) return false;
  // URL parsers may silently strip tabs, CR and LF before parsing a scheme.
  return !Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

export function isTopNavDestination(href: unknown): href is string {
  if (!cleanTarget(href)) return false;
  if (href.startsWith('/')) return !href.startsWith('//');
  return /^https?:\/\/[^/\s]/i.test(href) && URL.canParse(href);
}

export function isVisibleTopNavItem(item: ProjectSiteTopNavItem) {
  return item.type !== 'external' || isTopNavDestination(item.href);
}

// Authored document links also include fragments, queries, sibling pages
// and contact links. Never turn a schemeless host into a cross-origin link.
export function isDocumentDestination(href: unknown): href is string {
  if (!cleanTarget(href)) return false;
  if (href.startsWith('/') || /^https?:/i.test(href)) return isTopNavDestination(href);
  if (/^(mailto|tel):\S/i.test(href)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(href);
}
