import assert from 'node:assert/strict';
import test from 'node:test';

import type { ProjectSiteTopNavItem } from '@anydocs/core';
import { buildClassicNavLinks, coversAllGroups } from '../lib/themes/classic-nav.ts';
import type { NavigationDoc, PublishedPageSummary } from '../lib/docs/types.ts';

const nav: NavigationDoc = { version: 1, items: [
  { type: 'section', id: 'manual', title: 'Manual', children: [{ type: 'page', pageId: 'wallet' }] },
  { type: 'folder', id: 'news', title: 'News', children: [{ type: 'page', pageId: 'release' }] },
] };
const pages: PublishedPageSummary[] = [
  { lang: 'zh-Hant', id: 'wallet', slug: 'wallets', title: 'Wallets', status: 'published' },
  { lang: 'zh-Hant', id: 'release', slug: 'news/latest', title: 'Update', status: 'published' },
];
const links: ProjectSiteTopNavItem[] = [
  { id: 'group', type: 'nav-group', groupId: 'manual', label: 'Manual' },
  { id: 'news', type: 'nav-group', groupId: 'news', label: { en: 'News', 'zh-Hant': '公告' } },
];

test('Classic header is opt-in and links to the first published page in each configured group', () => {
  assert.deepEqual(buildClassicNavLinks(undefined, 'zh-Hant', nav, pages), []);
  const resolved = buildClassicNavLinks(links, 'zh-Hant', nav, pages);
  assert.deepEqual(resolved.map(({ href, label }) => [href, label]), [
    ['/zh-Hant/wallets', 'Manual'], ['/zh-Hant/news/latest', '公告'],
  ]);
  assert.equal(coversAllGroups(nav, resolved), true);
  assert.equal(coversAllGroups(nav, resolved.slice(1)), false);
  assert.equal(coversAllGroups({ ...nav, items: [...nav.items, { type: 'page', pageId: 'other' }] }, resolved), false);
  assert.equal(buildClassicNavLinks(links, 'en', nav, pages.slice(0, 1)).length, 1);
  assert.deepEqual(buildClassicNavLinks(links, 'en', { version: 1, items: [] }, pages), []);
});

test('Classic accepts site paths and web links, dropping unsafe or incomplete destinations', () => {
  const urls = ['https://example.org/announcements', '/en/reference', 'https://', '//example.org', 'javascript:void(0)', '/\\example.org'];
  const items = urls.map((href, index) => ({ type: 'external' as const, label: 'News', openInNewTab: true, id: String(index), href }));
  const resolved = buildClassicNavLinks(items, 'en', nav, pages);
  assert.deepEqual(resolved.map((entry) => entry.href), urls.slice(0, 2));
  assert.ok(resolved.every((entry) => entry.openInNewTab));
});

test('sections sharing a page keep the complete sidebar', () => {
  const shared: NavigationDoc = { ...nav, items: nav.items.map((item) =>
    item.type === 'folder' ? { ...item, children: [{ type: 'page', pageId: 'wallet' }, ...item.children] } : item,
  ) };
  assert.equal(coversAllGroups(shared, buildClassicNavLinks(links, 'en', shared, pages)), false);
});
