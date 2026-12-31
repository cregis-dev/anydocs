import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocContentV1, ProjectConfig } from '@anydocs/core';

import { extractTocFromDocContent, getApprovedReaderPage, getRenderableDocContent, projectReaderMetadata } from '../lib/docs/canonical-reader.ts';
import { normalizeEditorInput } from '../lib/editor-host/normalize-input.ts';

test('empty and title-only canonical pages still have valid bodies', () => {
  const empty = { version: 1, blocks: [] };
  assert.deepEqual(getRenderableDocContent(empty, 'Guide'), empty);
  const page = { id: 'intro', slug: 'intro', lang: 'en', title: 'Guide', status: 'published' } as const;
  assert.deepEqual(getApprovedReaderPage({ ...page, content: {}, render: { markdown: ' ' } })?.content, empty);
  assert.equal(getApprovedReaderPage({ ...page, content: empty, render: { markdown: '## Old body' } })?.render, undefined);
  const fallback = getApprovedReaderPage({ ...page, content: null, render: { markdown: '## Old Markdown' } });
  assert.equal(fallback?.render?.markdown, '## Old Markdown');
  assert.deepEqual(getRenderableDocContent({
    version: 1,
    blocks: [{ type: 'heading', level: 1, children: [{ type: 'text', text: 'Guide' }] }],
  }, 'Guide'), empty);
});

test('the publication boundary normalizes supported old pages in memory only after approval', () => {
  const content = {
    body: { id: 'body', type: 'Paragraph', value: [
      { id: 'p', type: 'paragraph', children: [{ text: 'Account settings' }] },
    ] },
  };
  const page = {
    id: 'intro', slug: 'intro', lang: 'en', title: 'Guide', status: 'published', content,
    render: { markdown: 'obsolete copy' },
  } as const;
  const before = structuredClone(page);
  for (const status of ['draft', 'in_review'] as const) {
    assert.equal(getApprovedReaderPage({ ...page, status }), null);
  }
  const review = { required: true, sourceType: 'legacy-import' as const, sourceId: 'sample' };
  assert.equal(getApprovedReaderPage({ ...page, review }), null);
  const approved = getApprovedReaderPage({ ...page, review: { ...review, approvedAt: '2026-12-01' } });
  assert.deepEqual(approved?.content, normalizeEditorInput(content));
  assert.deepEqual(page, before);
  for (const unsupported of [{}, { missing: { type: 'UnknownBlock', value: [] } }, { version: 1, blocks: 'invalid' }]) {
    const untouched = getApprovedReaderPage({ ...page, content: unsupported });
    assert.equal(untouched?.content, unsupported);
    assert.equal(untouched?.render, undefined);
    assert.equal(getRenderableDocContent(untouched?.content, page.title), null);
  }
});

test('toc ids account for other headings with the same label', () => {
  const blocks = ([1, 2, 3] as const).map((level) => ({
    type: 'heading' as const, level, children: [{ type: 'text' as const, text: '幫助' }],
  }));
  assert.deepEqual(extractTocFromDocContent({ version: 1, blocks }), [
    { title: '幫助', depth: 2, id: '幫助-2' },
    { title: '幫助', depth: 3, id: '幫助-3' },
  ]);
});

test('getRenderableDocContent removes a leading H1 that duplicates the page title', () => {
  const content = {
    version: 1,
    blocks: [
      {
        type: 'heading',
        id: 'hero',
        level: 1,
        children: [{ type: 'text', text: 'Guide' }],
      },
      {
        type: 'paragraph',
        id: 'body',
        children: [{ type: 'text', text: 'Body copy' }],
      },
    ],
  };

  assert.deepEqual(getRenderableDocContent(content, 'Guide'), {
    version: 1,
    blocks: [
      {
        type: 'paragraph',
        id: 'body',
        children: [{ type: 'text', text: 'Body copy' }],
      },
    ],
  });
});

test('getRenderableDocContent merges adjacent canonical numbered lists to preserve sequence numbering', () => {
  const content = {
    version: 1,
    blocks: [
      {
        type: 'heading',
        id: 'hero',
        level: 1,
        children: [{ type: 'text', text: 'Guide' }],
      },
      {
        type: 'list',
        id: 'step1',
        style: 'numbered',
        items: [
          {
            id: 'item-1',
            children: [{ type: 'text', text: '第一步' }],
          },
        ],
      },
      {
        type: 'list',
        id: 'step2',
        style: 'numbered',
        items: [
          {
            id: 'item-2',
            children: [{ type: 'text', text: '第二步' }],
          },
        ],
      },
    ],
  };

  assert.deepEqual(getRenderableDocContent(content, 'Guide'), {
    version: 1,
    blocks: [
      {
        type: 'list',
        id: 'step1',
        style: 'numbered',
        items: [
          {
            id: 'item-1',
            children: [{ type: 'text', text: '第一步' }],
          },
          {
            id: 'item-2',
            children: [{ type: 'text', text: '第二步' }],
          },
        ],
      },
    ],
  });
});
test('Studio converts renderable legacy Yoopta content to canonical blocks', () => {
  const legacyContent = {
    intro: {
      id: 'intro',
      type: 'HeadingOne',
      value: [
        {
          id: 'heading',
          type: 'heading-one',
          children: [{ text: 'Guide' }],
          props: { nodeType: 'block' },
        },
      ],
      meta: { order: 0, depth: 0 },
    },
    steps: {
      id: 'steps',
      type: 'NumberedList',
      value: [
        {
          id: 'steps-value',
          type: 'numbered-list',
          children: [
            {
              id: 'item-1',
              type: 'list-item',
              children: [{ text: '和空值参数外，其他参数按字典序排序。' }],
              props: { nodeType: 'block' },
            },
          ],
          props: { nodeType: 'block' },
        },
      ],
      meta: { order: 1, depth: 0 },
    },
  };

  assert.equal(getRenderableDocContent(legacyContent, 'Guide'), null);
  assert.deepEqual(getRenderableDocContent(normalizeEditorInput(legacyContent), 'Guide'), {
    version: 1,
    blocks: [
      {
        type: 'list',
        id: 'steps',
        style: 'numbered',
        items: [
          {
            id: 'item-1',
            children: [{ type: 'text', text: '和空值参数外，其他参数按字典序排序。' }],
          },
        ],
      },
    ],
  });
});

test('Studio converts legacy numbered-list entry arrays with url links', () => {
  const legacyContent = {
    steps: {
      id: 'steps',
      type: 'NumberedList',
      value: [
        {
          id: 'item-1',
          type: 'numbered-list',
          children: [
            { text: '访问 ' },
            {
              id: 'link-1',
              type: 'link',
              children: [{ text: 'https://www.cregis.com/download' }],
              props: {
                url: 'https://www.cregis.com/download',
                title: '下载地址',
              },
            },
            { text: ' 下载客户端' },
          ],
          props: { nodeType: 'block' },
        },
        {
          id: 'item-2',
          type: 'numbered-list',
          children: [{ text: '安装并启动 Cregis App' }],
          props: { nodeType: 'block' },
        },
      ],
      meta: { order: 0, depth: 0 },
    },
  };

  assert.equal(getRenderableDocContent(legacyContent, 'Guide'), null);
  assert.deepEqual(getRenderableDocContent(normalizeEditorInput(legacyContent), 'Guide'), {
    version: 1,
    blocks: [
      {
        type: 'list',
        id: 'steps',
        style: 'numbered',
        items: [
          {
            id: 'item-1',
            children: [
              { type: 'text', text: '访问 ' },
              {
                type: 'link',
                href: 'https://www.cregis.com/download',
                title: '下载地址',
                children: [{ type: 'text', text: 'https://www.cregis.com/download' }],
              },
              { type: 'text', text: ' 下载客户端' },
            ],
          },
          {
            id: 'item-2',
            children: [{ type: 'text', text: '安装并启动 Cregis App' }],
          },
        ],
      },
    ],
  });
});
test('Reader merges adjacent Studio-converted numbered lists to preserve sequence numbering', () => {
  const legacyContent = {
    step1: {
      id: 'step1',
      type: 'NumberedList',
      value: [
        {
          id: 'step1-value',
          type: 'numbered-list',
          children: [
            {
              id: 'item-1',
              type: 'list-item',
              children: [{ text: '第一步' }],
              props: { nodeType: 'block' },
            },
          ],
          props: { nodeType: 'block' },
        },
      ],
      meta: { order: 0, depth: 0 },
    },
    step2: {
      id: 'step2',
      type: 'NumberedList',
      value: [
        {
          id: 'step2-value',
          type: 'numbered-list',
          children: [
            {
              id: 'item-2',
              type: 'list-item',
              children: [{ text: '第二步' }],
              props: { nodeType: 'block' },
            },
          ],
          props: { nodeType: 'block' },
        },
      ],
      meta: { order: 1, depth: 0 },
    },
  };

  assert.equal(getRenderableDocContent(legacyContent, 'Guide'), null);
  assert.deepEqual(getRenderableDocContent(normalizeEditorInput(legacyContent), 'Guide'), {
    version: 1,
    blocks: [
      {
        type: 'list',
        id: 'step1',
        style: 'numbered',
        items: [
          {
            id: 'item-1',
            children: [{ type: 'text', text: '第一步' }],
          },
          {
            id: 'item-2',
            children: [{ type: 'text', text: '第二步' }],
          },
        ],
      },
    ],
  });
});

test('getRenderableDocContent does not render legacy markup payloads directly', () => {
  const legacyMarkupContent = {
    body: {
      id: 'body',
      type: 'Paragraph',
      value: [
        {
          id: 'paragraph',
          type: 'paragraph',
          children: [{ text: '<Card>legacy block</Card>' }],
          props: { nodeType: 'block' },
        },
      ],
      meta: { order: 0, depth: 0 },
    },
  };

  assert.equal(getRenderableDocContent(legacyMarkupContent, 'Guide'), null);
});

test('extractTocFromDocContent derives stable heading ids from canonical headings', () => {
  const content = {
    version: 1,
    blocks: [
      {
        type: 'heading',
        id: 'overview',
        level: 2,
        children: [{ type: 'text', text: 'Overview' }],
      },
      {
        type: 'heading',
        id: 'details',
        level: 3,
        children: [{ type: 'text', text: 'Details' }],
      },
      {
        type: 'heading',
        id: 'details-2',
        level: 3,
        children: [{ type: 'text', text: 'Details' }],
      },
    ],
  } satisfies DocContentV1;

  assert.deepEqual(extractTocFromDocContent(content), [
    { depth: 2, title: 'Overview', id: 'overview' },
    { depth: 3, title: 'Details', id: 'details' },
    { depth: 3, title: 'Details', id: 'details-2' },
  ]);
});

test('extractTocFromDocContent preserves shared heading id behavior for punctuation and CJK text', () => {
  const content = {
    version: 1,
    blocks: [
      {
        type: 'heading',
        id: 'post-register',
        level: 2,
        children: [{ type: 'text', text: 'POST /register' }],
      },
      {
        type: 'heading',
        id: 'params-1',
        level: 3,
        children: [{ type: 'text', text: '请求参数' }],
      },
      {
        type: 'heading',
        id: 'params-2',
        level: 3,
        children: [{ type: 'text', text: '请求参数' }],
      },
    ],
  } satisfies DocContentV1;

  assert.deepEqual(extractTocFromDocContent(content), [
    { depth: 2, title: 'POST /register', id: 'post-register' },
    { depth: 3, title: '请求参数', id: '请求参数' },
    { depth: 3, title: '请求参数', id: '请求参数-2' },
  ]);
});

test('Reader uses the public schema for custom metadata without changing the source or legacy SEO', () => {
  const config: ProjectConfig = {
    version: 1, projectId: 'example', name: 'Example', languages: ['en'], defaultLanguage: 'en',
    site: { theme: { id: 'classic-docs' } },
    authoring: { pageTemplates: [{
      id: 'blueprint', label: 'Blueprint', baseTemplate: 'reference',
      metadataSchema: { fields: [
        { id: 'owner', label: 'Owner', type: 'string', visibility: 'internal' },
        { id: 'doc-type', label: 'Type', type: 'string', visibility: 'public' },
      ] },
    }] },
  };
  const metadata = { owner: 'Internal', 'doc-type': 'Spec', extra: 'Undeclared' };
  const page = {
    id: 'p', slug: 'p', lang: 'en', title: 'Page', status: 'published', content: null,
    template: 'blueprint', metadata,
  } as const;
  assert.deepEqual(projectReaderMetadata(page, config).metadata, { 'doc-type': 'Spec' });
  assert.equal(projectReaderMetadata({ ...page, template: 'missing' }, config).metadata, undefined);
  assert.equal(page.metadata.owner, 'Internal');
  const legacy = { seo: { title: 'Title' }, 'api-source': 'public-api' };
  for (const template of [undefined, 'reference']) {
    assert.deepEqual(projectReaderMetadata({ ...page, template, metadata: legacy }, config).metadata, legacy);
  }
});
