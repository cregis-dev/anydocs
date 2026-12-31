import assert from 'node:assert/strict';
import test from 'node:test';

import { buildBreadcrumbsByPageId, filterNavPublished, findFirstNavPageId, findNextPrevPageIds, getGroupLandingPage } from '../lib/docs/nav.ts';
import type { NavItem } from '../lib/docs/types.ts';

test('findFirstNavPageId resolves the first visible page recursively', () => {
  const nav: NavItem[] = [
    { type: 'link', title: 'External', href: 'https://example.com' },
    {
      type: 'section',
      title: 'Empty section',
      children: [{ type: 'link', title: 'Nested external', href: '/external' }],
    },
    {
      type: 'folder',
      title: 'Getting Started',
      children: [
        { type: 'page', pageId: 'hidden-intro', hidden: true },
        { type: 'page', pageId: 'introduction' },
      ],
    },
    { type: 'page', pageId: 'later-page' },
  ];

  assert.equal(findFirstNavPageId(nav), 'introduction');
});

test('findFirstNavPageId returns null when navigation has no visible pages', () => {
  assert.equal(
    findFirstNavPageId([
      { type: 'link', title: 'External', href: 'https://example.com' },
      {
        type: 'section',
        title: 'Hidden only',
        children: [{ type: 'page', pageId: 'draft', hidden: true }],
      },
    ]),
    null,
  );
});


test('group links lift only the matching first published child without changing page order', () => {
  const pages = [{ id: 'intro', title: 'Intro' }, { id: 'details', title: 'Details' }];
  const landing = { type: 'page', pageId: 'intro', titleOverride: 'Team' } as const;
  const details = { type: 'page', pageId: 'details' } as const;
  const group = { type: 'folder' as const, title: 'Team', children: [landing, details] };
  assert.equal(getGroupLandingPage(group, pages), landing);
  assert.equal(getGroupLandingPage({ ...group, children: [details, landing] }, pages), null);
  assert.equal(getGroupLandingPage({ ...group, children: [{ ...landing, hidden: true }] }, pages), null);
  assert.equal(getGroupLandingPage(group, []), null);
  const items = filterNavPublished([{
    type: 'section', title: 'Manual', children: [{
      ...group, children: [{ type: 'page', pageId: 'draft' }, ...group.children],
    }],
  }], new Set(['intro', 'details']));
  const nav = { version: 1 as const, items };
  assert.deepEqual(buildBreadcrumbsByPageId(nav, pages).get('intro'), ['Manual']);
  assert.deepEqual(buildBreadcrumbsByPageId(nav, pages).get('details'), ['Manual', 'Team']);
  assert.deepEqual(buildBreadcrumbsByPageId(nav).get('intro'), ['Manual', 'Team']);
  assert.deepEqual(findNextPrevPageIds(items, 'intro'), { prev: null, next: 'details' });
});

test('top-level headings survive matching first pages and customized labels take precedence', () => {
  const pages = [{ id: 'intro', title: 'Team' }, { id: 'private', title: 'Team' }];
  const landing = { type: 'page', pageId: 'intro' } as const;
  const group = { type: 'folder' as const, title: 'Team', children: [landing] };
  const nav = { version: 1 as const, items: [group] };
  assert.deepEqual(buildBreadcrumbsByPageId(nav, pages).get('intro'), ['Team']);
  assert.equal(getGroupLandingPage({ ...group, children: [{ ...landing, titleOverride: 'Overview' }] }, pages), null);
  const items = filterNavPublished([{
    type: 'section', title: 'Manual', children: [
      { ...group, children: [{ type: 'page', pageId: 'private', hidden: true }, landing] },
    ],
  }], new Set(['intro', 'private']));
  assert.deepEqual(buildBreadcrumbsByPageId({ version: 1, items }, pages).get('intro'), ['Manual']);
});
