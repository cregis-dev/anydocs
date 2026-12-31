import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ValidationError } from '../src/errors/validation-error.ts';
import { loadNavigation, loadPage } from '../src/fs/docs-repository.ts';
import { createNodeDocsRepository } from '../src/fs/node-fs-port.ts';
import { updateProjectConfig } from '../src/fs/content-repository.ts';
import {
  createPagesBatch,
  createPage,
  deleteAuthoredPage,
  deleteNavigationItem,
  insertNavigationItem,
  moveNavigationItem,
  replaceNavigationItems,
  setPageStatus,
  setPageStatusesBatch,
  setProjectLanguages,
  setNavigation,
  updatePagesBatch,
  updatePage,
} from '../src/services/authoring-service.ts';
import { loadProjectContract } from '../src/fs/content-repository.ts';
import { resolvePublishedBody } from '../src/publishing/page-body.ts';
import { updatePageFromMarkdown } from '../src/services/markdown-authoring-service.ts';
import { clonePageToLanguage } from '../src/services/multilingual-service.ts';
import { initializeProject } from '../src/services/init-service.ts';

async function createTempProjectRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'anydocs-authoring-'));
}

function createYooptaContent(text: string = 'Body copy') {
  return {
    'block-1': {
      id: 'block-1',
      type: 'Paragraph',
      value: [
        {
          id: 'paragraph-1',
          type: 'paragraph',
          children: [{ text }],
          props: { nodeType: 'block' },
        },
      ],
      meta: {
        order: 0,
        depth: 0,
      },
    },
  };
}

function createDocContent(text: string = 'Body copy') {
  return {
    version: 1 as const,
    blocks: [
      {
        type: 'paragraph' as const,
        children: [{ type: 'text' as const, text }],
      },
    ],
  };
}

test('metadata, status and batch writes never reinterpret stored bodies as fresh legacy input', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await initializeProject({ repoRoot: projectRoot, languages: ['en', 'zh-Hant'], defaultLanguage: 'en' });
  const input = { projectRoot, lang: 'en' };
  const samples = [
    { id: 'stale', content: {}, render: { markdown: 'STALE_BODY', plainText: 'STALE_BODY' } },
    { id: 'legacy', content: createYooptaContent('Original'), render: { plainText: 'STALE_BODY' } },
    { id: 'plain', content: null, render: { plainText: 'Just [plain] text' } },
    { id: 'md', content: null, render: { markdown: '## Real Markdown', plainText: 'real text' } },
    { id: 'cleared', content: { version: 1, blocks: [] }, render: { markdown: 'STALE_BODY' } },
    { id: 'image', content: { version: 1, blocks: [{ type: 'image', src: '' }] }, render: { markdown: 'STALE_BODY' } },
  ];
  for (const sample of samples) {
    const pageId = sample.id;
    const file = path.join(projectRoot, 'pages/en', pageId + '.json');
    await writeFile(file, JSON.stringify({ ...sample, lang: 'en', title: pageId, slug: pageId, status: 'draft' }));
    const check = async () => {
      const disk = JSON.parse(await readFile(file, 'utf8'));
      assert.deepEqual(disk.content, sample.content, pageId);
      assert.deepEqual(disk.render, sample.render, pageId);
      if (pageId === 'stale') assert.equal(resolvePublishedBody(disk).kind, 'unavailable');
    };
    await updatePage({ ...input, pageId, patch: { title: 'Renamed' } });
    await check();
    if (pageId !== 'cleared') {
      await updatePage({ ...input, pageId, patch: { title: 'Metadata only' }, regenerateRender: true });
      await check();
      await updatePagesBatch({ ...input, updates: [{ pageId, patch: { tags: ['Meta'] }, regenerateRender: true }] });
      await check();
    }
    await setPageStatus({ ...input, pageId, status: 'in_review' });
    await check();
    await updatePagesBatch({ ...input, updates: [{ pageId, patch: { tags: ['Tag'] } }] });
    await check();
    await setPageStatusesBatch({ ...input, updates: [{ pageId, status: 'published' }] });
    await check();
  }
  await assert.rejects(() => clonePageToLanguage({
    projectRoot, sourceLang: 'en', sourcePageId: 'stale', targetLang: 'zh-Hant', includeContent: true,
  }), /unavailable/i);
  const append = (pageId: string) => updatePageFromMarkdown({
    ...input, pageId, operation: 'append', markdown: 'Appended',
  });
  await assert.rejects(append('stale'), /unavailable/);
  await assert.rejects(append('image'), /unavailable/);
  for (const [id, expected] of [['md', 'Real Markdown'], ['plain', 'Just [plain] text'], ['legacy', 'Original'], ['cleared', '']]) {
    await append(id);
    const doc = JSON.parse(await readFile(path.join(projectRoot, 'pages/en', id + '.json'), 'utf8'));
    assert.ok(doc.render.plainText.includes(expected));
    assert.match(doc.render.plainText, /Appended/);
    assert.doesNotMatch(JSON.stringify(doc), /STALE_BODY/);
  }
  const fresh = await updatePage({ ...input, pageId: 'stale', patch: { content: {}, render: { markdown: 'Fresh input' } } });
  assert.match(JSON.stringify(fresh.page.content), /Fresh input/);
  const clear = await updatePage({ ...input, pageId: 'stale', patch: { content: {} } });
  assert.doesNotMatch(JSON.stringify(clear.page.content), /Fresh input/);
});

test('createPage writes a canonical page file and returns the created page metadata', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    const result = await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'getting-started/guide',
        title: 'Guide',
        description: 'Authoring guide',
        tags: ['GUIDE'],
        content: createYooptaContent(),
      },
    });

    assert.equal(result.page.id, 'guide');
    assert.equal(result.page.status, 'draft');
    assert.equal(result.page.updatedAt != null, true);
    assert.match(result.filePath, /pages\/en\/guide\.json$/);

    const persisted = JSON.parse(await readFile(result.filePath, 'utf8')) as {
      id: string;
      slug: string;
      updatedAt?: string;
    };
    assert.equal(persisted.id, 'guide');
    assert.equal(persisted.slug, 'getting-started/guide');
    assert.equal(typeof persisted.updatedAt, 'string');
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('createPage persists template and normalized metadata using project authoring rules', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    const configResult = await updateProjectConfig(projectRoot, {
      authoring: {
        pageTemplates: [
          {
            id: 'adr',
            label: 'ADR',
            baseTemplate: 'reference',
            metadataSchema: {
              fields: [
                {
                  id: 'decision-status',
                  label: 'Decision Status',
                  type: 'enum',
                  required: true,
                  options: ['proposed', 'accepted'],
                  visibility: 'public',
                },
                {
                  id: 'author',
                  label: 'Author',
                  type: 'string',
                },
              ],
            },
          },
        ],
      },
    });
    assert.equal(configResult.ok, true);

    const result = await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'adr-001',
        slug: 'architecture/adr-001',
        title: 'Use static search indexes',
        template: 'adr',
        metadata: {
          'decision-status': 'accepted',
          author: '  shawn  ',
        },
        content: createYooptaContent(),
      },
    });

    assert.equal(result.page.template, 'adr');
    assert.deepEqual(result.page.metadata, {
      'decision-status': 'accepted',
      author: 'shawn',
    });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('createPage rejects duplicate slugs with a stable validation error', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'shared-slug',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });

    await assert.rejects(
      () =>
        createPage({
          projectRoot,
          lang: 'en',
          page: {
            id: 'guide-2',
            slug: 'shared-slug',
            title: 'Guide 2',
            content: createYooptaContent(),
          },
        }),
      (error: unknown) =>
        error instanceof ValidationError &&
        error.details.rule === 'page-slug-unique-per-language' &&
        error.details.metadata?.duplicatePageId === 'guide',
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('createPage accepts canonical docs content', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    const result = await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'canonical-guide',
        slug: 'canonical-guide',
        title: 'Canonical Guide',
        content: createDocContent('Canonical body'),
      },
    });

    assert.deepEqual(result.page.content, createDocContent('Canonical body'));
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('createPage rejects content that is neither canonical nor valid legacy Yoopta', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    await assert.rejects(
      () =>
        createPage({
          projectRoot,
          lang: 'en',
          page: {
            id: 'guide',
            slug: 'guide',
            title: 'Guide',
            content: {
              blocks: [],
            },
          },
        }),
      (error: unknown) =>
        error instanceof ValidationError &&
        error.details.rule === 'page-content-must-be-valid-doc-content',
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('updatePage applies a shallow patch and refreshes updatedAt', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    const created = await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        description: 'Before',
        tags: ['GUIDE'],
        content: createYooptaContent(),
      },
    });

    const result = await updatePage({
      projectRoot,
      lang: 'en',
      pageId: 'guide',
      patch: {
        slug: 'guide/updated',
        title: 'Updated Guide',
        description: 'After',
        tags: ['GUIDE', 'UPDATED'],
        render: {
          markdown: '# Updated Guide',
          plainText: 'Updated Guide',
        },
      },
    });

    assert.equal(result.page.slug, 'guide/updated');
    assert.equal(result.page.title, 'Updated Guide');
    assert.deepEqual(result.page.tags, ['GUIDE', 'UPDATED']);
    assert.equal(result.page.render?.plainText, 'Updated Guide');
    assert.notEqual(result.page.updatedAt, created.page.updatedAt);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('updatePage replaces metadata as a whole object while preserving the selected template', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    const configResult = await updateProjectConfig(projectRoot, {
      authoring: {
        pageTemplates: [
          {
            id: 'adr',
            label: 'ADR',
            baseTemplate: 'reference',
            metadataSchema: {
              fields: [
                {
                  id: 'decision-status',
                  label: 'Decision Status',
                  type: 'enum',
                  required: true,
                  options: ['proposed', 'accepted'],
                },
                {
                  id: 'author',
                  label: 'Author',
                  type: 'string',
                },
              ],
            },
          },
        ],
      },
    });
    assert.equal(configResult.ok, true);

    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'adr-001',
        slug: 'architecture/adr-001',
        title: 'Use static search indexes',
        template: 'adr',
        metadata: {
          'decision-status': 'proposed',
          author: 'shawn',
        },
        content: createYooptaContent(),
      },
    });

    const result = await updatePage({
      projectRoot,
      lang: 'en',
      pageId: 'adr-001',
      patch: {
        metadata: {
          'decision-status': 'accepted',
        },
      },
    });

    assert.equal(result.page.template, 'adr');
    assert.deepEqual(result.page.metadata, {
      'decision-status': 'accepted',
    });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('updatePage rejects missing pages', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    await assert.rejects(
      () =>
        updatePage({
          projectRoot,
          lang: 'en',
          pageId: 'missing-page',
          patch: { title: 'Missing' },
        }),
      (error: unknown) =>
        error instanceof ValidationError && error.details.rule === 'page-must-exist',
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('updatePage can regenerate render output from the resulting Yoopta content', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent('Before'),
      },
    });

    const result = await updatePage({
      projectRoot,
      lang: 'en',
      pageId: 'guide',
      patch: {
        content: {
          'block-1': {
            id: 'block-1',
            type: 'HeadingTwo',
            value: [
              {
                id: 'heading-1',
                type: 'heading-two',
                children: [{ text: 'Updated Section' }],
                props: { nodeType: 'block' },
              },
            ],
            meta: { order: 0, depth: 0 },
          },
          'block-2': {
            id: 'block-2',
            type: 'Paragraph',
            value: [
              {
                id: 'paragraph-2',
                type: 'paragraph',
                children: [{ text: 'Updated body copy' }],
                props: { nodeType: 'block' },
              },
            ],
            meta: { order: 1, depth: 0 },
          },
        },
      },
      regenerateRender: true,
    });

    assert.equal(result.page.render?.markdown, '## Updated Section\n\nUpdated body copy');
    assert.equal(result.page.render?.plainText, 'Updated Section\n\nUpdated body copy');
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('setPageStatus persists a valid status transition', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });

    const result = await setPageStatus({
      projectRoot,
      lang: 'en',
      pageId: 'guide',
      status: 'in_review',
    });

    assert.equal(result.page.status, 'in_review');
    const persisted = await loadPage(createNodeDocsRepository(projectRoot), 'en', 'guide');
    assert.equal(persisted?.status, 'in_review');
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('setPageStatus preserves publication approval enforcement', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'imported-guide',
        slug: 'imported-guide',
        title: 'Imported Guide',
        content: createYooptaContent(),
        review: {
          required: true,
          sourceType: 'legacy-import',
          sourceId: 'legacy-1',
        },
      },
    });

    await assert.rejects(
      () =>
        setPageStatus({
          projectRoot,
          lang: 'en',
          pageId: 'imported-guide',
          status: 'published',
        }),
      (error: unknown) =>
        error instanceof ValidationError &&
        error.details.rule === 'page-review-must-be-approved-before-publication',
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('deleteAuthoredPage removes the page file and matching navigation references through authoring service', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });
    await setNavigation({
      projectRoot,
      lang: 'en',
      navigation: {
        version: 1,
        items: [
          {
            type: 'section',
            title: 'Docs',
            children: [
              { type: 'page', pageId: 'welcome' },
              { type: 'page', pageId: 'guide' },
            ],
          },
        ],
      },
    });

    const result = await deleteAuthoredPage({
      projectRoot,
      lang: 'en',
      pageId: 'guide',
    });

    assert.match(result.filePath, /pages\/en\/guide\.json$/);
    assert.equal(result.removedNavigationRefs, 1);
    assert.equal(await loadPage(createNodeDocsRepository(projectRoot), 'en', 'guide'), null);
    const navigation = await loadNavigation(createNodeDocsRepository(projectRoot), 'en');
    assert.deepEqual(navigation.items, [
      {
        type: 'section',
        title: 'Docs',
        children: [{ type: 'page', pageId: 'welcome' }],
      },
    ]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('setNavigation persists canonical navigation with existing page validation', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });

    const result = await setNavigation({
      projectRoot,
      lang: 'en',
      navigation: {
        version: 1,
        items: [
          {
            type: 'section',
            title: 'Docs',
            children: [
              { type: 'page', pageId: 'welcome' },
              { type: 'page', pageId: 'guide' },
            ],
          },
        ],
      },
    });

    assert.equal(result.navigation.items.length, 1);
    const persisted = await loadNavigation(createNodeDocsRepository(projectRoot), 'en');
    assert.deepEqual(persisted.items, result.navigation.items);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('setNavigation rejects missing page references through canonical validation', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    await assert.rejects(
      () =>
        setNavigation({
          projectRoot,
          lang: 'en',
          navigation: {
            version: 1,
            items: [{ type: 'page', pageId: 'missing-page' }],
          },
        }),
      (error: unknown) =>
        error instanceof ValidationError &&
        error.details.rule === 'navigation-page-reference-must-exist',
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('replaceNavigationItems preserves the current version and replaces item structure', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    const result = await replaceNavigationItems({
      projectRoot,
      lang: 'en',
      items: [
        {
          type: 'section',
          title: 'Guides',
          children: [{ type: 'page', pageId: 'welcome' }],
        },
      ],
    });

    assert.equal(result.navigation.version, 1);
    assert.equal(result.navigation.items[0]?.type, 'section');
    assert.equal(result.navigation.items[0]?.title, 'Guides');
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('setProjectLanguages updates enabled languages and refreshes canonical project contract files', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    const result = await setProjectLanguages({
      projectRoot,
      languages: ['en', 'zh'],
      defaultLanguage: 'zh',
    });

    assert.match(result.filePath, /anydocs\.config\.json$/);
    assert.deepEqual(result.config.languages, ['en', 'zh']);
    assert.equal(result.config.defaultLanguage, 'zh');

    const contractResult = await loadProjectContract(projectRoot);
    assert.equal(contractResult.ok, true);
    if (contractResult.ok) {
      assert.deepEqual(contractResult.value.config.languages, ['en', 'zh']);
      assert.equal(contractResult.value.config.defaultLanguage, 'zh');
    }
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('insertNavigationItem inserts into a nested section without replacing the whole document manually', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });
    await setNavigation({
      projectRoot,
      lang: 'en',
      navigation: {
        version: 1,
        items: [
          {
            type: 'section',
            title: 'Docs',
            children: [{ type: 'page', pageId: 'welcome' }],
          },
        ],
      },
    });

    const result = await insertNavigationItem({
      projectRoot,
      lang: 'en',
      parentPath: '0',
      index: 1,
      item: { type: 'page', pageId: 'guide' },
    });

    assert.deepEqual(result.navigation.items, [
      {
        type: 'section',
        title: 'Docs',
        children: [
          { type: 'page', pageId: 'welcome' },
          { type: 'page', pageId: 'guide' },
        ],
      },
    ]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('deleteNavigationItem removes only the targeted item path', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });
    await setNavigation({
      projectRoot,
      lang: 'en',
      navigation: {
        version: 1,
        items: [
          {
            type: 'section',
            title: 'Docs',
            children: [
              { type: 'page', pageId: 'welcome' },
              { type: 'page', pageId: 'guide' },
            ],
          },
        ],
      },
    });

    const result = await deleteNavigationItem({
      projectRoot,
      lang: 'en',
      itemPath: '0/1',
    });

    assert.deepEqual(result.navigation.items, [
      {
        type: 'section',
        title: 'Docs',
        children: [{ type: 'page', pageId: 'welcome' }],
      },
    ]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('moveNavigationItem reorders a nested item into a different top-level group', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });
    await setNavigation({
      projectRoot,
      lang: 'en',
      navigation: {
        version: 1,
        items: [
          {
            type: 'section',
            title: 'Getting Started',
            children: [{ type: 'page', pageId: 'welcome' }],
          },
          {
            type: 'section',
            title: 'Reference',
            children: [{ type: 'page', pageId: 'guide' }],
          },
        ],
      },
    });

    const result = await moveNavigationItem({
      projectRoot,
      lang: 'en',
      itemPath: '1/0',
      parentPath: '0',
      index: 1,
    });

    assert.deepEqual(result.navigation.items, [
      {
        type: 'section',
        title: 'Getting Started',
        children: [
          { type: 'page', pageId: 'welcome' },
          { type: 'page', pageId: 'guide' },
        ],
      },
      {
        type: 'section',
        title: 'Reference',
        children: [],
      },
    ]);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('createPagesBatch creates multiple pages after validating the whole batch', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });

    const result = await createPagesBatch({
      projectRoot,
      lang: 'en',
      pages: [
        {
          id: 'guide',
          slug: 'guide',
          title: 'Guide',
          content: createYooptaContent(),
        },
        {
          id: 'api',
          slug: 'api',
          title: 'API',
          content: createYooptaContent(),
        },
      ],
    });

    assert.equal(result.count, 2);
    assert.deepEqual(result.pages.map((page) => page.id), ['guide', 'api']);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('updatePagesBatch applies multiple page patches atomically', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'api',
        slug: 'api',
        title: 'API',
        content: createYooptaContent(),
      },
    });

    const result = await updatePagesBatch({
      projectRoot,
      lang: 'en',
      updates: [
        {
          pageId: 'guide',
          patch: { title: 'Guide Updated' },
        },
        {
          pageId: 'api',
          patch: { description: 'API Reference' },
        },
      ],
    });

    assert.equal(result.count, 2);
    assert.equal(result.pages[0]?.title, 'Guide Updated');
    assert.equal(result.pages[1]?.description, 'API Reference');
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('setPageStatusesBatch updates multiple page statuses in one validated batch', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent(),
      },
    });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'api',
        slug: 'api',
        title: 'API',
        content: createYooptaContent(),
      },
    });

    const result = await setPageStatusesBatch({
      projectRoot,
      lang: 'en',
      updates: [
        { pageId: 'guide', status: 'in_review' },
        { pageId: 'api', status: 'in_review' },
      ],
    });

    assert.equal(result.count, 2);
    assert.deepEqual(result.pages.map((page) => page.status), ['in_review', 'in_review']);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('batch creation preflights unreadable targets without losing unrelated authoring', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
  const file = path.join(projectRoot, 'pages/en/broken.json');
  await writeFile(file, '{');
  const pages = ['first', 'broken'].map(id => ({ id, title: id, slug: id, content: createDocContent() }));
  await assert.rejects(createPagesBatch({ projectRoot, lang: 'en', pages }), /broken/);
  assert.equal(await loadPage(createNodeDocsRepository(projectRoot), 'en', 'first'), null);
  assert.equal(await readFile(file, 'utf8'), '{');
  assert.equal((await createPagesBatch({ projectRoot, lang: 'en', pages: pages.slice(0, 1) })).count, 1);
});

test('single and batch authoring cannot reuse approval for revised content or partially commit a rejected batch', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await initializeProject({ repoRoot: projectRoot, languages: ['en'], defaultLanguage: 'en' });
  const scope = { projectRoot, lang: 'en' as const };
  const target = { ...scope, pageId: 'guide' };
  const review = { required: true, sourceType: 'legacy-import' as const, sourceId: 'v1', approvedAt: '2026-12-01' };
  const content = createDocContent('Original');
  await createPage({ ...scope, page: { id: 'guide', slug: 'guide', title: 'Guide', content, status: 'published', review } });
  const file = (id: string) => readFile(path.join(projectRoot, 'pages', 'en', id + '.json'), 'utf8');
  // A tag or a refreshed, derived render is not a new document.
  const tagged = await updatePage({ ...target, patch: { tags: ['new'] }, regenerateRender: true });
  assert.deepEqual(tagged.page.review, review);
  const original = await file('guide');
  const welcome = await file('welcome');
  const patch = { content: createDocContent('Unreviewed') };
  await assert.rejects(updatePage({ ...target, patch }), /explicitly approved/);
  await assert.rejects(updatePagesBatch({ ...scope, updates: [
    { pageId: 'welcome', patch: { title: 'Never committed' } },
    { pageId: 'guide', patch: { title: 'Changed' } },
  ] }), /explicitly approved/);
  assert.equal(await file('guide'), original);
  assert.equal(await file('welcome'), welcome);
  await setPageStatus({ ...target, status: 'in_review' });
  const changed = await updatePage({ ...target, patch });
  assert.equal(changed.page.review?.required, true);
  assert.equal(changed.page.review?.approvedAt, undefined);
  await assert.rejects(setPageStatus({ ...target, status: 'published' }), /explicitly approved/);
  const fresh = { ...review, approvedAt: '2026-12-02T01:30:00+08:00' };
  await updatePage({ ...target, patch: { title: 'Current version', review: fresh } });
  const published = await setPageStatus({ ...target, status: 'published' });
  assert.deepEqual(published.page.review, fresh);
});
