import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createPage } from '../src/services/authoring-service.ts';
import { initializeProject } from '../src/services/init-service.ts';
import { clonePageToLanguage, listTranslationStatus } from '../src/services/multilingual-service.ts';
import { buildReaderSearchFindArtifact, createReaderSearchRuntimeConfig } from '../src/search/search-find.ts';
import { ValidationError } from '../src/errors/validation-error.ts';
import type { DocsLang } from '../src/types/docs.ts';

async function createTempProjectRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'anydocs-multilingual-'));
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

test('clonePageToLanguage creates a draft skeleton unless content copying is requested', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en', 'zh'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent('English body'),
      },
    });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'with-content',
        slug: 'with-content',
        title: 'With Content',
        content: createYooptaContent('Copied body'),
      },
    });

    const skeleton = await clonePageToLanguage({
      projectRoot,
      sourceLang: 'en',
      targetLang: 'zh',
      sourcePageId: 'guide',
    });
    assert.equal(skeleton.page.status, 'draft');
    assert.deepEqual(skeleton.page.content, {
      version: 1,
      blocks: [],
    });

    const copied = await clonePageToLanguage({
      projectRoot,
      sourceLang: 'en',
      targetLang: 'zh',
      sourcePageId: 'with-content',
      includeContent: true,
    });
    assert.equal(Object.keys(copied.page.content as Record<string, unknown>).length > 0, true);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('listTranslationStatus reports matched, missing target, and missing source page ids', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    await initializeProject({ repoRoot: projectRoot, languages: ['en', 'zh'], defaultLanguage: 'en' });
    await createPage({
      projectRoot,
      lang: 'en',
      page: {
        id: 'guide',
        slug: 'guide',
        title: 'Guide',
        content: createYooptaContent('Guide'),
      },
    });
    await clonePageToLanguage({
      projectRoot,
      sourceLang: 'en',
      targetLang: 'zh',
      sourcePageId: 'guide',
    });
    await createPage({
      projectRoot,
      lang: 'zh',
      page: {
        id: 'target-only',
        slug: 'target-only',
        title: 'Target Only',
        content: createYooptaContent('Only target'),
      },
    });

    const status = await listTranslationStatus(projectRoot, 'en', 'zh');

    assert.ok(status.some((entry) => entry.pageId === 'guide' && entry.relation === 'matched'));
    assert.ok(status.some((entry) => entry.pageId === 'welcome' && entry.relation === 'matched'));
    assert.ok(status.some((entry) => entry.pageId === 'target-only' && entry.relation === 'missing_source'));
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test('supports en, zh-Hans, and zh-Hant projects with strict BCP 47 casing and CJK search tokenization', async () => {
  const projectRoot = await createTempProjectRoot();

  try {
    const initialized = await initializeProject({
      repoRoot: projectRoot,
      languages: ['en', 'zh-Hans', 'zh-Hant'],
      defaultLanguage: 'en',
    });

    assert.deepEqual(initialized.contract.config.languages, ['en', 'zh-Hans', 'zh-Hant']);

    await createPage({
      projectRoot,
      lang: 'zh-Hans',
      page: {
        id: 'wallet-guide',
        slug: 'wallet-guide',
        title: '钱包操作指南',
        content: createYooptaContent('简体中文钱包说明'),
      },
    });

    const cloned = await clonePageToLanguage({
      projectRoot,
      sourceLang: 'zh-Hans',
      targetLang: 'zh-Hant',
      sourcePageId: 'wallet-guide',
      includeContent: true,
    });
    assert.equal(cloned.page.lang, 'zh-Hant');
    assert.equal(cloned.page.status, 'draft');

    const status = await listTranslationStatus(projectRoot, 'zh-Hans', 'zh-Hant');
    assert.ok(status.some((entry) => entry.pageId === 'wallet-guide' && entry.relation === 'matched'));
    assert.ok(status.some((entry) => entry.pageId === 'welcome' && entry.relation === 'matched'));

    // Both zh-Hans and zh-Hant must use CJK bigram tokenization with fuzzy disabled.
    const hansConfig = createReaderSearchRuntimeConfig('zh-Hans');
    const hantConfig = createReaderSearchRuntimeConfig('zh-Hant');
    assert.equal(hansConfig.tokenizerId, 'cjk-bigram-v1');
    assert.equal(hantConfig.tokenizerId, 'cjk-bigram-v1');
    assert.equal(hansConfig.strict.fuzzy, false);
    assert.equal(hantConfig.strict.fuzzy, false);
    assert.ok(hansConfig.tokenize('钱包管理').includes('钱包'));
    assert.ok(hantConfig.tokenize('錢包管理').includes('錢包'));

    const hantArtifact = buildReaderSearchFindArtifact({
      projectId: 'manual',
      lang: 'zh-Hant',
      generatedAt: '2026-11-30T00:00:00.000Z',
      chunks: [
        {
          id: 'chunk-1',
          pageId: 'wallet-guide',
          slug: 'wallet-guide',
          href: '/zh-Hant/wallet-guide',
          title: '錢包操作指南',
          pageTitle: '錢包操作指南',
          description: '繁體中文錢包指南',
          headingPath: ['錢包操作指南'],
          breadcrumbs: ['產品手冊'],
          navPath: ['產品手冊'],
          order: 0,
          tags: ['錢包'],
          updatedAt: null,
          text: '繁體中文錢包操作與提幣流程。',
          enrichedText: '錢包操作指南 繁體中文錢包操作與提幣流程。',
          chunkHash: 'hash-1',
          tokenEstimate: 12,
        },
      ],
    });
    assert.equal(hantArtifact.lang, 'zh-Hant');
    assert.equal(hantArtifact.search.tokenizerId, 'cjk-bigram-v1');

    // Wrong case must be rejected to avoid macOS vs Linux mismatch.
    await assert.rejects(
      () =>
        initializeProject({
          repoRoot: `${projectRoot}-bad-case`,
          languages: ['en', 'zh-hans' as DocsLang],
          defaultLanguage: 'en',
        }),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.details.rule, 'language-variant-invalid');
        return true;
      },
    );
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
    await rm(`${projectRoot}-bad-case`, { recursive: true, force: true });
  }
});
