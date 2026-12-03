import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDocsUiCopy, inferDocsLangFromPathname } from '../../components/docs/docs-ui-copy.ts';
import { resolveReaderLanguageHref } from './language-switch.ts';

test('language switch preserves a published slug and falls back for localized slugs', async () => {
  const request: typeof fetch = async (url) => {
    assert.equal(url, '/search-index.zh.json');
    return Response.json({ docs: [{ pageSlug: 'overview' }, { pageSlug: 'zh-guide' }] });
  };
  assert.equal(await resolveReaderLanguageHref('/en/overview/', 'en', 'zh', undefined, request), '/zh/overview/');
  assert.equal(await resolveReaderLanguageHref('/en/en-guide/', 'en', 'zh', undefined, request), '/zh/');
});

test('language switch supports zh-Hans and zh-Hant slugs and preview search indexes', async () => {
  const seenUrls: string[] = [];
  const request: typeof fetch = async (url) => {
    seenUrls.push(String(url));
    return Response.json({ docs: [{ pageSlug: 'product-overview' }] });
  };

  assert.equal(
    await resolveReaderLanguageHref('/zh-Hans/product-overview/', 'zh-Hans', 'zh-Hant', undefined, request),
    '/zh-Hant/product-overview/',
  );
  assert.equal(
    await resolveReaderLanguageHref(
      '/zh-Hant/missing-slug/',
      'zh-Hant',
      'zh-Hans',
      '/api/docs/search-index?lang=zh-Hant',
      request,
    ),
    '/zh-Hans/',
  );
  assert.deepEqual(seenUrls, ['/search-index.zh-Hant.json', '/api/docs/search-index?lang=zh-Hans']);
});

test('docs UI copy and pathname language inference support zh-Hans and zh-Hant', () => {
  assert.equal(inferDocsLangFromPathname('/zh-Hans/getting-started'), 'zh-Hans');
  assert.equal(inferDocsLangFromPathname('/zh-Hant/getting-started'), 'zh-Hant');
  assert.equal(inferDocsLangFromPathname('/zh-hans/getting-started'), 'en');
  assert.equal(getDocsUiCopy('zh-Hans').common.docs, '文档');
  assert.equal(getDocsUiCopy('zh-Hant').common.docs, '文檔');
});

test('language homepage and unavailable preview indexes resolve to the target homepage', async () => {
  const request: typeof fetch = async (url) => {
    assert.equal(url, '/api/docs/search-index?lang=en');
    return new Response(null, { status: 404 });
  };
  assert.equal(await resolveReaderLanguageHref('/zh/', 'zh', 'en', undefined, request), '/en/');
  assert.equal(await resolveReaderLanguageHref('/zh/guide', 'zh', 'en', '/api/docs/search-index?lang=zh', request), '/en/');
});

test('language switch finds translated slugs by page id before unrelated matching slugs', async () => {
  const request: typeof fetch = async () => Response.json({ docs: [
    { pageId: 'other-page', pageSlug: 'wallet' },
    { pageId: 'wallet', pageSlug: 'guides/錢包' },
  ] });
  assert.equal(
    await resolveReaderLanguageHref('/zh-Hans/wallet/', 'zh-Hans', 'zh-Hant', undefined, request, 'wallet'),
    '/zh-Hant/guides/%E9%8C%A2%E5%8C%85/',
  );
});

test('language switch falls back safely for missing, malformed and unavailable target indexes', async () => {
  for (const request of [
    async () => Response.json({ docs: [null, {}, { pageId: 'another-page', pageSlug: 'other' }] }),
    async () => Response.json({ docs: null }),
    async () => new Response('not-json'),
    async () => { throw new Error('offline'); },
  ] satisfies Array<typeof fetch>) {
    assert.equal(await resolveReaderLanguageHref('/zh-Hans/wallet/', 'zh-Hans', 'zh-Hant', undefined, request, 'wallet'), '/zh-Hant/');
  }
});

test('language switch verifies reference index, overview and operation routes before navigating', async () => {
  const seen: string[] = [];
  const request: typeof fetch = async (url, options) => {
    assert.equal(options?.method, 'HEAD');
    seen.push(String(url));
    return new Response(null, { status: String(url).includes('/zh-Hant/') ? 404 : 200 });
  };
  assert.equal(await resolveReaderLanguageHref('/zh-Hans/reference/', 'zh-Hans', 'en', undefined, request), '/en/reference/');
  assert.equal(await resolveReaderLanguageHref('/en/reference/wallet-api/', 'en', 'zh-Hans', undefined, request), '/zh-Hans/reference/wallet-api/');
  assert.equal(await resolveReaderLanguageHref('/en/reference/wallet-api/listWallets/', 'en', 'zh-Hans', undefined, request), '/zh-Hans/reference/wallet-api/listWallets/');
  assert.equal(await resolveReaderLanguageHref('/en/reference/wallet-api/', 'en', 'zh-Hant', undefined, request), '/zh-Hant/');
  assert.deepEqual(seen, ['/en/reference/', '/zh-Hans/reference/wallet-api/', '/zh-Hans/reference/wallet-api/listWallets/', '/zh-Hant/reference/wallet-api/']);
  const offline: typeof fetch = async () => { throw new Error('offline'); };
  assert.equal(await resolveReaderLanguageHref('/en/reference/', 'en', 'zh-Hant', undefined, offline), '/zh-Hant/');
});

test('language switch preserves a custom API route ending in -en in both directions', async () => {
  for (const [currentLang, nextLang] of [['en', 'zh-Hans'], ['zh-Hans', 'en']] as const) {
    for (const suffix of ['reference/service-en/', 'reference/service-en/getWallet/']) {
      const seen: string[] = [];
      const request: typeof fetch = async (url, options) => {
        assert.equal(options?.method, 'HEAD');
        seen.push(String(url));
        // Both service-en and service may exist, but they are different API docs.
        return new Response(null, { status: 200 });
      };
      const target = `/${nextLang}/${suffix}`;
      assert.equal(await resolveReaderLanguageHref(`/${currentLang}/${suffix}`, currentLang, nextLang, undefined, request), target);
      assert.deepEqual(seen, [target]);
    }
  }
});

test('a missing custom API translation falls back home without selecting a similarly named API', async () => {
  const seen: string[] = [];
  const request: typeof fetch = async (url) => {
    seen.push(String(url));
    return new Response(null, { status: String(url).includes('/service-en/') ? 404 : 200 });
  };
  assert.equal(
    await resolveReaderLanguageHref('/en/reference/service-en/getWallet/', 'en', 'zh-Hans', undefined, request),
    '/zh-Hans/',
  );
  assert.deepEqual(seen, ['/zh-Hans/reference/service-en/getWallet/']);
});
