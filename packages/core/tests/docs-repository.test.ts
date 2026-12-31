import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deletePage,
  findPageBySlug,
  initializeDocsRepository,
  listPages,
  loadNavigation,
  loadPage,
  saveNavigation,
  savePage,
} from '../src/fs/docs-repository.ts';
import { createNodeDocsRepository } from '../src/fs/node-fs-port.ts';
import { ValidationError } from '../src/errors/validation-error.ts';
import { saveEditablePage, toEditablePage } from '../src/fs/editable-pages.ts';
import { docContentToYoopta } from '../src/utils/doc-content-adapter.ts';

async function createTempProjectRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'anydocs-docs-repo-'));
}

test('initializeDocsRepository creates canonical pages and navigation structure', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en', 'zh']);
    const navigation = await loadNavigation(repository, 'en');
    assert.deepEqual(navigation, { version: 1, items: [] });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('scans isolate invalid files, still reserve readable slugs, and never overwrite corrupt targets', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en']);
  const fixture = { lang: 'en', title: 'Guide', id: 'guide', slug: 'guide', status: 'draft', content: {} } as const;
  const file = (id: string) => path.join(projectRoot, 'pages/en', id + '.json');
  await writeFile(file('corrupt'), '{');
  await writeFile(file('wrong-id'), JSON.stringify({ ...fixture, id: 'someone-else' }));
  await writeFile(file('wrong-lang'), JSON.stringify({ ...fixture, id: 'wrong-lang', lang: 'zh' }));
  await writeFile(file('invalid'), JSON.stringify({ ...fixture, id: 'invalid', review: { required: 'no' } }));
  await writeFile(file('video'), JSON.stringify({ ...fixture, id: 'video', slug: 'reserved', content: { unsupported: true } }));
  const issues: string[] = [];
  const pages = await listPages(repository, 'en', { onInvalidPage: (entry, reason) => issues.push(entry + ':' + reason) });
  assert.deepEqual(pages.map(page => page.id), ['video']);
  assert.deepEqual(issues.sort(), [
    'corrupt.json:json', 'invalid.json:metadata', 'wrong-id.json:metadata', 'wrong-lang.json:metadata',
  ]);
  const validateContent = (body: unknown) => assert.deepEqual(body, {});
  await savePage(repository, 'en', fixture, { validateContent });
  await assert.rejects(savePage(repository, 'en', { ...fixture, slug: 'reserved' }, { validateContent }), /Duplicate slug/);
  await assert.rejects(savePage(repository, 'en', { ...fixture, id: 'corrupt', slug: 'new' }), /corrupt/);
  await assert.rejects(loadPage(repository, 'en', 'corrupt'), SyntaxError);
  for (const id of ['wrong-id', 'wrong-lang']) {
    await assert.rejects(loadPage(repository, 'en', id), ValidationError);
    await assert.rejects(savePage(repository, 'en', { ...fixture, id }), /Cannot overwrite/);
  }
  await assert.rejects(listPages({ ...repository, port: {
    ...repository.port, readDir: async () => { throw new Error('Access denied'); },
  } }, 'en'), /Access denied/);
});

test('live scans report a recurring invalid file once until it recovers, while callbacks see every scan', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en', 'zh']);
  const file = path.join(projectRoot, 'pages/en/doc.json');
  await writeFile(file, '{');
  await writeFile(path.join(projectRoot, 'pages/zh/doc.json'), '{');
  const warn = t.mock.method(console, 'warn', () => {});
  const onInvalidPage = t.mock.fn();
  for (let i = 0; i < 3; i++) {
    await listPages(repository, 'en');
    await listPages(repository, 'en', { onInvalidPage });
  }
  assert.equal(onInvalidPage.mock.callCount(), 3);
  assert.equal(warn.mock.callCount(), 1);
  await listPages(repository, 'zh');
  assert.equal(warn.mock.callCount(), 2);
  await writeFile(file, '{}');
  await listPages(repository, 'en');
  assert.equal(warn.mock.callCount(), 3);
  await writeFile(file, JSON.stringify({ lang: 'en', title: 'Doc', id: 'doc', slug: 'doc', status: 'draft', content: {} }));
  assert.equal((await listPages(repository, 'en')).length, 1);
  await writeFile(file, '{}');
  await listPages(repository, 'en');
  assert.equal(warn.mock.callCount(), 4);
});

test('savePage and loadPage persist validated page content through shared repository logic', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await savePage(repository, 'en', {
      id: 'welcome',
      lang: 'en',
      slug: ' getting-started / welcome ',
      title: 'Welcome',
      status: 'draft',
      content: { blocks: [] },
    });

    const page = await loadPage(repository, 'en', 'welcome');
    assert.equal(page?.slug, 'getting-started/welcome');

    const found = await findPageBySlug(repository, 'en', 'getting-started/welcome');
    assert.equal(found?.id, 'welcome');
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('savePage canonicalizes legacy Yoopta content before writing page files', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await savePage(
      repository,
      'en',
      {
        id: 'welcome',
        lang: 'en',
        slug: 'welcome',
        title: 'Welcome',
        status: 'draft',
        content: {
          'block-1': {
            id: 'block-1',
            type: 'Paragraph',
            value: [
              {
                id: 'paragraph-1',
                type: 'paragraph',
                children: [{ text: 'Legacy body copy' }],
                props: { nodeType: 'block' },
              },
            ],
            meta: {
              order: 0,
              depth: 0,
            },
          },
        },
      },
      {
        validateContent(value) {
          const isCanonical = typeof value === 'object' && value !== null && 'version' in (value as Record<string, unknown>);
          if (!isCanonical) {
            return;
          }
        },
      },
    );

    const page = await loadPage(repository, 'en', 'welcome');
    assert.deepEqual(page?.content, {
      version: 1,
      blocks: [
        {
          type: 'paragraph',
          id: 'block-1',
          children: [{ type: 'text', text: 'Legacy body copy' }],
        },
      ],
    });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('legacy render-only writes preserve a real body without reviving cleared documents', async () => {
  const root = await createTempProjectRoot();
  const repository = createNodeDocsRepository(root);
  try {
    await initializeDocsRepository(repository, ['en']);
    const page = { lang: 'en', title: 'Guide', id: 'guide', slug: 'guide', status: 'draft' } as const;
    const render = { markdown: '## Accounts\n\nManage accounts.', plainText: 'Old text' };
    await savePage(repository, 'en', { ...page, content: {}, render });
    assert.deepEqual((await loadPage(repository, 'en', 'guide'))?.content, {
      version: 1,
      blocks: [
        { id: 'block-1', type: 'heading', level: 2, children: [{ type: 'text', text: 'Accounts' }] },
        { id: 'block-2', type: 'paragraph', children: [{ type: 'text', text: 'Manage accounts.' }] },
      ],
    });
    await savePage(repository, 'en', { ...page, content: null, render: { plainText: '**literal**' } });
    assert.deepEqual((await loadPage(repository, 'en', 'guide'))?.content, {
      version: 1,
      blocks: [{ type: 'paragraph', children: [{ type: 'text', text: '**literal**' }] }],
    });
    const empty = { version: 1, blocks: [] };
    await savePage(repository, 'en', { ...page, content: empty, render });
    assert.deepEqual((await loadPage(repository, 'en', 'guide'))?.content, empty);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('savePage merges adjacent canonical list blocks before persisting', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await savePage(repository, 'en', {
      id: 'guide',
      lang: 'en',
      slug: 'guide',
      title: 'Guide',
      status: 'draft',
      content: {
        version: 1,
        blocks: [
          {
            type: 'list',
            id: 'block-1',
            style: 'bulleted',
            items: [{ id: 'item-1', children: [{ type: 'text', text: 'First item' }] }],
          },
          {
            type: 'list',
            id: 'block-2',
            style: 'bulleted',
            items: [{ id: 'item-2', children: [{ type: 'text', text: 'Second item' }] }],
          },
        ],
      },
    });

    const page = await loadPage(repository, 'en', 'guide');
    assert.deepEqual(page?.content, {
      version: 1,
      blocks: [
        {
          type: 'list',
          id: 'block-1',
          style: 'bulleted',
          items: [
            { id: 'item-1', children: [{ type: 'text', text: 'First item' }] },
            { id: 'item-2', children: [{ type: 'text', text: 'Second item' }] },
          ],
        },
      ],
    });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('savePage rejects duplicate slugs within the same language', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await savePage(repository, 'en', {
      id: 'welcome',
      lang: 'en',
      slug: 'getting-started/welcome',
      title: 'Welcome',
      status: 'draft',
      content: { blocks: [] },
    });

    await assert.rejects(
      () =>
        savePage(repository, 'en', {
          id: 'intro',
          lang: 'en',
          slug: 'getting-started/welcome',
          title: 'Intro',
          status: 'draft',
          content: { blocks: [] },
        }),
      /Duplicate slug/,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('saveNavigation validates and persists structured navigation items', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await saveNavigation(repository, 'en', {
      version: 1,
      items: [
        {
          type: 'section',
          title: 'Getting Started',
          children: [{ type: 'page', pageId: 'welcome' }],
        },
      ],
    });

    const navigation = await loadNavigation(repository, 'en');
    assert.equal(navigation.items[0]?.type, 'section');
    const pages = await listPages(repository, 'en');
    assert.deepEqual(pages, []);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('loadNavigation throws when persisted navigation is invalid instead of silently masking corruption', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await writeFile(
      path.join(projectRoot, 'navigation', 'en.json'),
      `${JSON.stringify({ version: 1, items: [{ type: 'page' }] }, null, 2)}\n`,
      'utf8',
    );

    await assert.rejects(() => loadNavigation(repository, 'en'), ValidationError);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('loadPage throws when persisted page content is invalid instead of returning null', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await writeFile(
      path.join(projectRoot, 'pages', 'en', 'welcome.json'),
      `${JSON.stringify({ id: 'welcome', lang: 'en', slug: 'welcome' }, null, 2)}\n`,
      'utf8',
    );

    await assert.rejects(() => loadPage(repository, 'en', 'welcome'), ValidationError);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('saveNavigation rejects references to missing pages', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);

    await assert.rejects(
      () =>
        saveNavigation(
          repository,
          'en',
          {
            version: 1,
            items: [{ type: 'page', pageId: 'missing-page' }],
          },
          { existingPageIds: ['welcome'] },
        ),
      /missing page "missing-page"/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('savePage rejects publishing reviewed content before explicit approval', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);

    await assert.rejects(
      () =>
        savePage(repository, 'en', {
          id: 'imported-guide',
          lang: 'en',
          slug: 'imported-guide',
          title: 'Imported Guide',
          status: 'published',
          content: { blocks: [] },
          review: {
            required: true,
            sourceType: 'legacy-import',
            sourceId: 'legacy-1',
          },
        }),
      /explicitly approved before publication/i,
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('deletePage removes the page file and all matching navigation references', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);
    await savePage(repository, 'en', {
      id: 'welcome',
      lang: 'en',
      slug: 'welcome',
      title: 'Welcome',
      status: 'draft',
      content: { blocks: [] },
    });
    await savePage(repository, 'en', {
      id: 'guide',
      lang: 'en',
      slug: 'guide',
      title: 'Guide',
      status: 'draft',
      content: { blocks: [] },
    });
    await saveNavigation(
      repository,
      'en',
      {
        version: 1,
        items: [
          {
            type: 'section',
            title: 'Getting Started',
            children: [
              { type: 'page', pageId: 'welcome' },
              {
                type: 'folder',
                title: 'Nested',
                children: [
                  { type: 'page', pageId: 'welcome' },
                  { type: 'page', pageId: 'guide' },
                ],
              },
            ],
          },
        ],
      },
      { existingPageIds: ['welcome', 'guide'] },
    );

    const result = await deletePage(repository, 'en', 'welcome');

    assert.deepEqual(result, {
      pageId: 'welcome',
      lang: 'en',
      removedNavigationRefs: 2,
    });
    assert.equal(await loadPage(repository, 'en', 'welcome'), null);
    assert.deepEqual(await listPages(repository, 'en'), [
      {
        id: 'guide',
        lang: 'en',
        slug: 'guide',
        title: 'Guide',
        status: 'draft',
        content: { blocks: [] },
      },
    ]);
    assert.deepEqual(await loadNavigation(repository, 'en'), {
      version: 1,
      items: [
        {
          type: 'section',
          title: 'Getting Started',
          children: [
            {
              type: 'folder',
              title: 'Nested',
              children: [{ type: 'page', pageId: 'guide' }],
            },
          ],
        },
      ],
    });
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('deletePage rejects deleting a missing page', async () => {
  const projectRoot = await createTempProjectRoot();
  const repository = createNodeDocsRepository(projectRoot);

  try {
    await initializeDocsRepository(repository, ['en']);

    await assert.rejects(
      () => deletePage(repository, 'en', 'missing-page'),
      (error: unknown) =>
        error instanceof ValidationError &&
        error.details.rule === 'page-delete-target-must-exist',
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('editable saves preserve source projections and only import fresh, explicit legacy bodies', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en']);
  const base = { lang: 'en', title: 'Guide', id: 'guide', slug: 'guide', status: 'draft' } as const;
  const empty = { version: 1 as const, blocks: [] };
  const stored = { ...base, content: empty, render: { markdown: '# Guide' } };
  await savePage(repository, 'en', stored);
  const projected = await saveEditablePage(repository, 'en', {
    ...stored, content: docContentToYoopta(empty), title: 'Renamed',
  }, { yooptaTransport: true });
  assert.deepEqual(projected.content, empty);
  const legacy = await saveEditablePage(repository, 'en', {
    ...base, content: {}, render: { markdown: '## Fresh body' },
  });
  assert.match(JSON.stringify(legacy.content), /Fresh body/);
  const fresh = await saveEditablePage(repository, 'en', {
    ...base, content: docContentToYoopta({ version: 1, blocks: [
      { type: 'paragraph', children: [{ type: 'text', text: 'Old client' }] },
    ] }),
  });
  assert.match(JSON.stringify(fresh.content), /Old client/);
  await assert.rejects(saveEditablePage(repository, 'en', { ...base, content: { unknown: true } }), /unavailable/);
  const raw = { ...base, content: null, render: { markdown: '## Real MD', plainText: 'STALE' } };
  const file = path.join(projectRoot, 'pages/en/guide.json');
  await writeFile(file, JSON.stringify(raw));
  await saveEditablePage(repository, 'en', { ...toEditablePage(raw), title: 'Still old format' });
  const disk = await loadPage(repository, 'en', 'guide');
  assert.equal(disk?.content, null);
  assert.deepEqual(disk?.render, raw.render);
  await writeFile(file, JSON.stringify({ ...raw, content: {} }));
  await assert.rejects(saveEditablePage(repository, 'en', stored), /unavailable/);
  assert.deepEqual((await loadPage(repository, 'en', 'guide'))?.content, {});
});

test('editable saves require an explicit body before any legacy projection', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en']);
  const file = path.join(projectRoot, 'pages/en/guide.json');
  const fields = {
    id: 'guide', title: 'Guide', slug: 'guide', lang: 'en', status: 'published',
    render: { markdown: 'OUTDATED' },
  } as const;
  const original = JSON.stringify({
    ...fields,
    content: { version: 1, blocks: [{ type: 'paragraph', children: [{ type: 'text', text: 'CURRENT' }] }] },
  });
  await writeFile(file, original);
  for (const yooptaTransport of [true, false]) {
    for (const partial of [fields, { ...fields, content: undefined }]) {
      await assert.rejects(
        saveEditablePage(repository, 'en', partial as Parameters<typeof saveEditablePage>[2], { yooptaTransport }),
        /page-content-required/,
      );
      assert.equal(await readFile(file, 'utf8'), original);
    }
  }
});

test('delete preflights navigation and preserves the original files on failure', async (t) => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en']);
  const file = path.join(projectRoot, 'pages/en/guide.json');
  const nav = path.join(projectRoot, 'navigation/en.json');
  const original = JSON.stringify({
    lang: 'en', id: 'guide', slug: 'guide', title: 'Title', status: 'draft', content: {},
  });
  const ref = { type: 'page', pageId: 'guide' };
  const valid = JSON.stringify({ version: 1, items: [ref] });
  const oldLink = { type: 'link', title: 'Old', href: '//example.org/old' };
  const fail = async () => { throw new Error('Simulated disk error'); };
  for (const [source, overrides, error] of [
    ['{', {}, SyntaxError],
    [JSON.stringify({ version: 1, items: [ref, { type: 'link', title: 'Broken' }] }), {}, ValidationError],
    [valid, { writeFileAtomic: fail }, /disk error/],
    [valid, { remove: fail }, /disk error/],
  ] as const) {
    await writeFile(file, original);
    await writeFile(nav, source);
    await assert.rejects(deletePage({ ...repository, port: { ...repository.port, ...overrides } }, 'en', 'guide'), error);
    assert.equal(await readFile(file, 'utf8'), original);
    assert.equal(await readFile(nav, 'utf8'), source);
  }
  const unrelated = JSON.stringify({ version: 1, items: [oldLink] });
  await writeFile(nav, unrelated);
  assert.equal((await deletePage(repository, 'en', 'guide')).removedNavigationRefs, 0);
  assert.equal(await readFile(nav, 'utf8'), unrelated);
  await writeFile(file, original);
  await writeFile(nav, JSON.stringify({ version: 1, items: [ref, oldLink] }));
  assert.equal((await deletePage(repository, 'en', 'guide')).removedNavigationRefs, 1);
  assert.deepEqual(await loadNavigation(repository, 'en'), { version: 1, items: [oldLink] });
});

test('legacy navigation links may survive unrelated edits but cannot be created, altered or copied', async t => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en', 'zh']);
  const file = path.join(projectRoot, 'navigation/en.json');
  const old = { type: 'link' as const, title: 'Old', href: 'javascript:void(0)' };
  const group = { type: 'section' as const, title: 'Group', children: [old] };
  const nav = { version: 1 as const, items: [group] };
  await assert.rejects(saveNavigation(repository, 'en', nav), /link-href-invalid/);
  await writeFile(file, JSON.stringify(nav));
  await assert.rejects(saveNavigation(repository, 'zh', nav), /link-href-invalid/);
  const updated = await saveNavigation(repository, 'en', { ...nav, items: [{ ...group, title: 'Updated' }] });
  const before = await readFile(file, 'utf8');
  for (const children of [[old, old], [{ ...old, href: '//example.org' }], [{ ...old, title: 'Altered' }]]) {
    await assert.rejects(saveNavigation(repository, 'en', { ...nav, items: [{ ...group, children }] }), /link-href-invalid/);
    assert.equal(await readFile(file, 'utf8'), before);
  }
  assert.deepEqual(await loadNavigation(repository, 'en'), updated);
  await saveNavigation(repository, 'en', { ...nav, items: [{ ...old, href: '/en/guide' }] });
  await assert.rejects(saveNavigation(repository, 'en', nav), /link-href-invalid/);
});

test('published SEO changes require a fresh approval, even when the client omits review', async t => {
  const root = await createTempProjectRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(root);
  await initializeDocsRepository(repository, ['en']);
  const review = { required: true, sourceType: 'legacy-import', sourceId: 'test', approvedAt: '2026-12-01' } as const;
  const seo = { title: 'Original', description: 'Summary', keywords: ['a', 'b'] };
  const page = await savePage(repository, 'en', {
    id: 'seo', slug: 'seo', lang: 'en', title: 'Page', status: 'published',
    review, seo, content: { version: 1, blocks: [] },
  });
  const file = path.join(root, 'pages/en/seo.json');
  const before = await readFile(file, 'utf8');
  for (const changed of [
    { ...seo, title: 'Revised' }, { ...seo, description: 'Revised' },
    { ...seo, keywords: ['c'] }, { ...seo, keywords: ['b', 'a'] }, {}, undefined,
  ]) {
    await assert.rejects(savePage(repository, 'en', { ...page, seo: changed }), /explicitly approved/);
    await assert.rejects(saveEditablePage(repository, 'en', {
      ...page, seo: changed, review: undefined,
    }), /explicitly approved/);
    assert.equal(await readFile(file, 'utf8'), before);
  }
  const draft = await savePage(repository, 'en', {
    ...page, status: 'draft', seo: { title: 'Revised' },
    review: { ...review, approvedAt: '2026-12-01T08:00:00+08:00' },
  });
  assert.equal(draft.review?.required, true);
  assert.equal(draft.review?.approvedAt, undefined);
  await assert.rejects(savePage(repository, 'en', { ...draft, status: 'published' }), /explicitly approved/);
  const approved = await savePage(repository, 'en', {
    ...draft, status: 'published', review: { ...review, approvedAt: '2026-12-02' },
  });
  assert.equal(approved.seo?.title, 'Revised');
  assert.equal(approved.review?.approvedAt, '2026-12-02');
});

test('normalized SEO, legacy defaults, tags and exempt pages keep their existing review policy', async t => {
  const root = await createTempProjectRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(root);
  await initializeDocsRepository(repository, ['en']);
  const review = { required: true, sourceType: 'legacy-import', sourceId: 'test', approvedAt: '2026-12-01' } as const;
  const legacy = { lang: 'en', id: 'old', slug: 'old', title: 'Old', status: 'published',
    content: null, render: { markdown: 'Original' }, review } as const;
  await writeFile(path.join(root, 'pages/en/old.json'), JSON.stringify(legacy));
  const empty = await savePage(repository, 'en', {
    ...legacy, seo: { title: ' ', description: '', keywords: [' '] },
  });
  assert.deepEqual(empty.review, review);
  assert.deepEqual((await savePage(repository, 'en', legacy)).review, review);
  await assert.rejects(savePage(repository, 'en', { ...legacy, seo: { title: 'New' } }), /explicitly approved/);
  const seo = { title: 'Title', description: 'Desc', keywords: ['A', 'B'] };
  const page = await savePage(repository, 'en', { ...legacy, id: 'same', slug: 'same', seo });
  const saved = await savePage(repository, 'en', { ...page, tags: ['docs'], review: undefined,
    seo: { keywords: [' A', '', 'B', 'A'], description: ' Desc ', title: 'Title ' } });
  assert.deepEqual(saved.seo, seo);
  assert.deepEqual(saved.review, review);
  const exempt = await savePage(repository, 'en', { ...legacy, id: 'free', slug: 'free', review: undefined });
  const edited = await savePage(repository, 'en', { ...exempt, seo });
  assert.equal(edited.status, 'published');
  assert.equal(edited.review, undefined);
});

test('editable saves preserve review constraints across legacy projections and omitted review metadata', async t => {
  const projectRoot = await createTempProjectRoot();
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const repository = createNodeDocsRepository(projectRoot);
  await initializeDocsRepository(repository, ['en']);
  const review = { required: true, sourceType: 'ai-generated', sourceId: 'v1', approvedAt: '2026-12-01' } as const;
  const file = path.join(projectRoot, 'pages/en/legacy.json');
  const page = { lang: 'en', title: 'Legacy', id: 'legacy', slug: 'legacy', status: 'published',
    content: null, render: { markdown: 'Original' }, review } as const;
  await writeFile(file, JSON.stringify(page));
  const editable = toEditablePage(page);
  const retained = await saveEditablePage(repository, 'en', { ...editable, tags: ['docs'] });
  assert.deepEqual(retained.review, review);
  const original = await readFile(file, 'utf8');
  await assert.rejects(saveEditablePage(repository, 'en', { ...editable, title: 'Revised', review: undefined }), /explicitly approved/);
  await assert.rejects(savePage(repository, 'en', { ...page, render: { markdown: 'Changed' } }), /explicitly approved/);
  assert.equal(await readFile(file, 'utf8'), original);
  const pending = await saveEditablePage(repository, 'en', { ...editable, status: 'draft', title: 'Changed', review: undefined });
  assert.equal(pending.review?.required, true);
  assert.equal(pending.review?.approvedAt, undefined);
  await writeFile(file, JSON.stringify({ ...page, review: { ...review, approvedAt: 'invalid' } }));
  const recovered = await loadPage(repository, 'en', 'legacy');
  assert.equal(recovered?.review?.required, true);
  assert.equal(recovered?.review?.approvedAt, undefined);
  assert.match(await readFile(file, 'utf8'), /invalid/);
});
