import test from 'node:test';
import assert from 'node:assert/strict';

import { filterNavigationToPublished } from '../src/publishing/publication-filter.ts';
import { validateNavigationDoc, validatePageDoc } from '../src/schemas/docs-schema.ts';

test('validatePageDoc accepts a canonical page document', () => {
  const page = validatePageDoc({
    id: 'welcome',
    lang: 'en',
    slug: 'getting-started/welcome',
    title: 'Welcome',
    template: 'adr',
    metadata: {
      decisionStatus: 'accepted',
    },
    status: 'draft',
    content: { blocks: [] },
    tags: ['intro'],
    render: {
      markdown: '# Welcome',
    },
    review: {
      required: true,
      sourceType: 'legacy-import',
      sourceId: 'legacy-1',
      itemId: 'welcome',
      warnings: [
        {
          code: 'needs-review',
          message: 'Review imported markdown formatting.',
        },
      ],
    },
  });

  assert.equal(page.id, 'welcome');
  assert.equal(page.lang, 'en');
  assert.equal(page.status, 'draft');
  assert.equal(page.template, 'adr');
  assert.deepEqual(page.metadata, { decisionStatus: 'accepted' });
  assert.deepEqual(page.tags, ['intro']);
  assert.equal(page.review?.sourceType, 'legacy-import');
});

test('validatePageDoc rejects an unsupported status', () => {
  assert.throws(
    () =>
      validatePageDoc({
        id: 'welcome',
        lang: 'en',
        slug: 'getting-started/welcome',
        title: 'Welcome',
        status: 'archived',
        content: {},
      }),
    /page-status-invalid/,
  );
});

test('validatePageDoc rejects non-object metadata values', () => {
  assert.throws(
    () =>
      validatePageDoc({
        id: 'welcome',
        lang: 'en',
        slug: 'getting-started/welcome',
        title: 'Welcome',
        template: 'adr',
        metadata: ['bad'],
        status: 'draft',
        content: {},
      }),
    /page-metadata-object/,
  );
});

test('validatePageDoc preserves standalone seo metadata without a template', () => {
  const page = validatePageDoc({
    id: 'welcome',
    lang: 'en',
    slug: 'welcome',
    title: 'Welcome',
    status: 'published',
    content: {},
    seo: {
      title: 'Cregis Developer Center | API Docs & Quickstart Guide',
      description: 'Start building with Cregis APIs & SDKs.',
      keywords: ['Cregis developer center', 'API documentation', 'SDK'],
    },
  });

  assert.deepEqual(page.seo, {
    title: 'Cregis Developer Center | API Docs & Quickstart Guide',
    description: 'Start building with Cregis APIs & SDKs.',
    keywords: ['Cregis developer center', 'API documentation', 'SDK'],
  });
  assert.equal(page.template, undefined);
});

test('validateNavigationDoc accepts nested section and page items', () => {
  const navigation = validateNavigationDoc({
    version: 1,
    items: [
      {
        type: 'section',
        title: 'Getting Started',
        children: [
          {
            type: 'page',
            pageId: 'welcome',
          },
        ],
      },
    ],
  });

  assert.equal(navigation.version, 1);
  assert.equal(navigation.items[0]?.type, 'section');
});

test('validateNavigationDoc preserves optional group ids on section and folder items', () => {
  const navigation = validateNavigationDoc({
    version: 2,
    items: [
      {
        type: 'section',
        id: 'guides',
        title: 'Guides',
        children: [
          {
            type: 'folder',
            id: 'tutorials',
            title: 'Tutorials',
            children: [],
          },
        ],
      },
    ],
  });

  assert.equal(navigation.version, 2);
  assert.deepEqual(navigation.items[0], {
    type: 'section',
    id: 'guides',
    title: 'Guides',
    children: [
      {
        type: 'folder',
        id: 'tutorials',
        title: 'Tutorials',
        children: [],
      },
    ],
  });
});

test('validateNavigationDoc rejects invalid page navigation items', () => {
  assert.throws(
    () =>
      validateNavigationDoc({
        version: 1,
        items: [
          {
            type: 'page',
            pageId: '',
          },
        ],
      }),
    /page-id-required/,
  );
});

test('validateNavigationDoc rejects invalid group id formats', () => {
  assert.throws(
    () =>
      validateNavigationDoc({
        version: 2,
        items: [
          {
            type: 'section',
            id: 'Guides Root',
            title: 'Guides',
            children: [],
          },
        ],
      }),
    /group-id-format/,
  );
});

test('navigation links accept document targets, reject unsupported schemes and filter legacy links from output', () => {
  const nav = (href: string) => ({ version: 1, items: [{ type: 'folder', title: 'Guide', children: [
    { type: 'link', title: 'External', href },
  ] }] });
  for (const href of ['javascript:void(0)', 'data:text/plain,test', 'jAvA\tscript:void(0)', '//elsewhere', '/\\elsewhere', 'https://']) {
    assert.throws(() => validateNavigationDoc(nav(href)), /href/i);
    assert.deepEqual(filterNavigationToPublished(validateNavigationDoc(nav(href), { readLegacy: true }).items, new Set()), []);
  }
  for (const href of ['https://example.org', '/here', '#plain', '?i=5', '../other', 'other.md', 'mailto:help@example.org', 'tel:+12345']) {
    assert.deepEqual(validateNavigationDoc(nav(href)), nav(href));
  }
});
