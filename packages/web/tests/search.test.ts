import assert from 'node:assert/strict';
import type { SearchResult } from 'minisearch';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildReaderSearchFindArtifact, initializeProject, loadProjectContract, loadPublishedSiteBuildArtifacts,
  writePublishedArtifacts, type ReaderSearchChunkSource,
} from '@anydocs/core';

import { dedupeReaderSearchResults, loadPreferredReaderSearchIndex, searchReaderIndex } from '../lib/docs/search.ts';
import { recentKeywords, searchHistoryKey } from '../lib/docs/search-history.ts';

function chunk(id: string, title: string, heading: string, text: string): ReaderSearchChunkSource {
  return {
    id, title, pageTitle: title, pageId: id, slug: id, href: `/en/${id}#${heading.toLowerCase()}`,
    headingPath: [heading], text, enrichedText: text, breadcrumbs: ['Guide'], description: '',
    navPath: [], tags: [], order: 0, updatedAt: null, chunkHash: id, tokenEstimate: 20,
  };
}

test('search loads the real v2 index and ranks section matches above body-only matches', async (t) => {
  const artifact = buildReaderSearchFindArtifact({
    projectId: 'manual', lang: 'en', generatedAt: '2026-12-01T00:00:00Z',
    chunks: [
      chunk('guide', 'Guide', 'Setup', 'Install the docs runtime. '.repeat(15)),
      chunk('faq', 'FAQ', 'Questions', 'This body text mentions setup once.'),
    ],
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json(artifact));
  const { source, index, config } = await loadPreferredReaderSearchIndex('en');
  assert.equal(source, 'v2');
  const hits = searchReaderIndex(index, 'setup', 'en', source, config);
  assert.deepEqual(hits.map((entry) => entry.href), ['/en/guide#setup', '/en/faq#questions']);
  assert.equal(hits[0].sectionTitle, 'Setup');
  assert.match(hits[0].snippet, /^Install the docs runtime\..*\.\.\.$/);
  assert.ok(hits[0].snippet.length <= 182);
});

test('a Chinese suffix in a published title matches using the artifact tokenizer', async (t) => {
  const artifact = buildReaderSearchFindArtifact({
    projectId: 'manual', lang: 'zh-Hant', generatedAt: '2026-12-01T00:00:00Z',
    chunks: [{ ...chunk('welcome', '頁面模板示例', '介紹', '綜合說明'), href: '/zh-Hant/welcome#介紹' }],
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json(artifact));
  const { source, index, config } = await loadPreferredReaderSearchIndex('zh-Hant');
  assert.equal(searchReaderIndex(index, '示例', 'zh-Hant', source, config)[0]?.pageId, 'welcome');
});

test('a malformed v2 index falls back to the supplied legacy page index and merges loose and strict hits', async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url);
    return Response.json(url === '/chunks' ? {} : { lang: 'en', docs: [
      { id: 'wallet', slug: 'wallets', title: 'Team wallet', text: 'Set up your team wallet.' },
      { id: 'team', slug: 'team', title: 'Team', text: 'People and roles.' },
    ] });
  });
  const { source, index, config } = await loadPreferredReaderSearchIndex('en', { findHref: '/chunks', indexHref: '/pages' });
  assert.deepEqual(requests, ['/chunks', '/pages']);
  assert.equal(source, 'v1');
  assert.deepEqual(searchReaderIndex(index, 'team wallet', 'en', source, config).map((hit) => hit.slug), ['wallets', 'team']);
});

test('a missing or malformed v2 index falls back to actual published sections in each language', async (t) => {
  const repoRoot = await mkdtemp(path.join(os.tmpdir(), 'reader-index-'));
  t.after(() => rm(repoRoot, { recursive: true, force: true }));
  const languages = ['en', 'zh-Hans', 'zh-Hant'] as const;
  await initializeProject({ repoRoot, defaultLanguage: 'en', languages: [...languages] });
  const titles = { en: 'Wallets', 'zh-Hans': '支持币种', 'zh-Hant': '支援幣種' };
  const headings = { en: 'Payment', 'zh-Hans': '钱包管理', 'zh-Hant': '錢包管理' };
  for (const lang of languages) {
    const content = { version: 1, blocks: [
      { type: 'heading', level: 2, children: [{ type: 'text', text: headings[lang] }] },
      { type: 'paragraph', children: [{ type: 'text', text: 'Bitcoin and USDC' }] },
    ] };
    await writeFile(path.join(repoRoot, 'pages', lang, 'tokens.json'), JSON.stringify({
      content, id: 'tokens', slug: 'guide/tokens', title: titles[lang], status: 'published', lang,
    }));
  }
  const contract = await loadProjectContract(repoRoot);
  assert.equal(contract.ok, true);
  await writePublishedArtifacts(contract.value, await loadPublishedSiteBuildArtifacts({ repoRoot }));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('search-find')) return url.includes('zh-Hant')
      ? Response.json({ version: 2, lang: 'zh-Hant', index: {} }) : new Response(null, { status: 404 });
    return new Response(await readFile(path.join(contract.value.paths.artifactRoot, url), 'utf8'));
  });
  for (const lang of languages) {
    const { source, index, config } = await loadPreferredReaderSearchIndex(lang);
    assert.equal(source, 'v1');
    for (const term of ['Bitcoin', titles[lang], headings[lang].slice(0, 2)]) {
      const hit: SearchResult = searchReaderIndex(index, term, lang, source, config)[0];
      assert.equal(hit?.title, titles[lang], lang + '/' + term);
      assert.equal(hit.slug, 'guide/tokens');
      assert.equal(hit.sectionTitle, headings[lang]);
      assert.equal(hit.href, '/' + lang + '/guide/tokens#' + headings[lang].toLowerCase());
      assert.match(hit.text, /Bitcoin/);
    }
  }
});

test('invalid rows and indexes for other projects or languages cannot supply navigation targets', async (t) => {
  const docs = [null, {}, { id: 5, title: 5, text: 'wallet' },
    { id: 'x', title: 'Wallet', slug: 'one', href: '/en/one#first', breadcrumbs: 'bad' },
    { id: 'x', title: 'Duplicate', slug: 'two' },
    { id: 'unsafe', title: 'Wallet', slug: 'bad', href: '//other.invalid/a' },
    { id: 'missing', slug: 'missing', text: 'wallet' },
    { id: 'other', title: 'Wallet', slug: 'other', href: '/zh-Hant/other' },
  ];
  const wrongProject = buildReaderSearchFindArtifact({ projectId: 'other', lang: 'en',
    generatedAt: '2026-12-01T00:00:00Z', chunks: [chunk('external', 'Wallet', 'Other', 'wallet')] });
  t.mock.method(globalThis, 'fetch', async (url: string) => url.includes('find')
    ? Response.json(wrongProject) : Response.json({ lang: 'en', projectId: 'manual', docs }));
  for (const [lang, projectId, expected] of [['en', 'manual', ['/en/one#first']], ['zh-Hant', 'manual', []], ['en', 'another', []]] as const) {
    const { source, index, config } = await loadPreferredReaderSearchIndex(lang, { projectId });
    assert.equal(source, 'v1');
    const hits = searchReaderIndex(index, 'wallet', lang, source, config);
    assert.deepEqual(hits.map((hit) => hit.href), expected);
    assert.ok(hits.every((hit) => !hit.breadcrumbs || Array.isArray(hit.breadcrumbs)));
  }
});

test('custom API routes from existing CLI indexes stay in the active language without changing source aliases', async (t) => {
  const lang = 'zh-Hans';
  const paths = ['/reference/wallet-api-en/listWallets', '/zh-Hans/reference/other/listWallets',
    '/en/reference/wallet-api-en/listWallets', '/reference/../../en/private', '//example.org/reference/other'];
  const chunks = paths.map((href, index) => ({
    ...chunk('reference:' + index, '查询钱包余额', 'GET', '余额'), href, slug: href.slice(1),
  }));
  const v2 = buildReaderSearchFindArtifact({ projectId: 'manual', lang, chunks, generatedAt: '2026-12-01T00:00:00Z' });
  let useV2 = true;
  t.mock.method(globalThis, 'fetch', async (url: string) => url.includes('find')
    ? useV2 ? Response.json(v2) : new Response(null, { status: 404 })
    : Response.json({ projectId: 'manual', lang, docs: chunks }));
  for (const variant of ['v2', 'v1']) {
    const { source, index, config } = await loadPreferredReaderSearchIndex(lang, { projectId: 'manual' });
    assert.equal(source, variant);
    const hits = searchReaderIndex(index, '余额', lang, source, config);
    assert.deepEqual(hits.map((hit) => hit.href).sort(), [
      '/zh-Hans/reference/other/listWallets', '/zh-Hans/reference/wallet-api-en/listWallets',
    ]);
    useV2 = false;
  }
});

test('unavailable search artifacts release both error bodies and degrade to an empty index', async (t) => {
  let cancelled = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    cancel() { cancelled++; },
  }), { status: 404 }));
  const { source, index, config } = await loadPreferredReaderSearchIndex('en');
  assert.equal(cancelled, 2);
  assert.deepEqual(searchReaderIndex(index, 'wallet', 'en', source, config), []);
});

test('deduplication retains the best score for a section and keeps separate anchors', () => {
  const result = { id: 'a', score: 1, href: '/en/guide#one', sectionTitle: 'One', terms: [], queryTerms: [], match: {} };
  const deduped = dedupeReaderSearchResults([result, { ...result, score: 3 }, { ...result, id: 'b', href: '/en/guide#two' }]);
  assert.deepEqual(deduped.map((hit) => hit.score), [3, 1]);
});

test('keywords deduplicate by case, ignore malformed values and keep three per project and locale', () => {
  assert.deepEqual(recentKeywords('bad data'), []);
  assert.deepEqual(recentKeywords(['  A   B ', '', 4, null, '支付', 'a b', 'ETH', 'x']), ['A B', '支付', 'ETH']);
  assert.notEqual(searchHistoryKey('one', 'zh-Hant'), searchHistoryKey('two', 'zh-Hant'));
  assert.notEqual(searchHistoryKey('one', 'zh-Hant'), searchHistoryKey('one', 'zh-Hans'));
});

test('damaged v2 options fall back before a valid MiniSearch index can fail on the first query', async (t) => {
  const artifact = buildReaderSearchFindArtifact({
    projectId: 'manual', lang: 'en', generatedAt: '2026-12-01T00:00:00Z',
    chunks: [chunk('guide', 'Guide', 'Setup', 'Install the runtime')],
  });
  let overrides: Record<string, unknown> = {};
  t.mock.method(globalThis, 'fetch', async (url: string) => Response.json(url.includes('search-find')
    ? { ...artifact, search: { ...artifact.search, ...overrides } }
    : { lang: 'en', projectId: 'manual', docs: [
      { id: 'legacy', pageSlug: 'start', pageTitle: 'Setup', text: 'Setup steps', href: '/en/start#steps' },
    ] }));
  for (overrides of [
    { strict: { ...artifact.search.strict, combineWith: 'bad' } },
    { strict: { ...artifact.search.strict, tokenize: 'not-a-function' } },
    { fallback: { ...artifact.search.fallback, prefix: 'false' } },
    { fallback: { ...artifact.search.fallback, fuzzy: -1 } },
    { boosts: { title: 'high' } }, { fields: [false] }, { fields: ['absent'] }, { tokenizerId: 'unknown' },
  ]) {
    const { source, index, config } = await loadPreferredReaderSearchIndex('en', { projectId: 'manual' });
    const hit = searchReaderIndex(index, 'setup', 'en', source, config)[0];
    assert.equal(source, 'v1', JSON.stringify(overrides));
    assert.equal(hit?.href, '/en/start#steps');
  }
});

test('v2 field matching preserves a partial overlap including numeric field ID zero', async t => {
  const artifact = buildReaderSearchFindArtifact({
    projectId: 'manual', lang: 'en', generatedAt: '2026-12-01T00:00:00Z',
    chunks: [chunk('guide', 'Guide', 'Setup', 'Install the runtime')],
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...artifact,
    search: { ...artifact.search, fields: ['retired', 'title'] },
    index: JSON.stringify(artifact.index),
  }));
  const { source, index, config } = await loadPreferredReaderSearchIndex('en', { projectId: 'manual' });
  assert.equal(source, 'v2');
  assert.equal(searchReaderIndex(index, 'Guide', 'en', source, config)[0].href, '/en/guide#setup');
});
