import type { DocsLang } from './types.ts';

export async function resolveReaderLanguageHref(
  pathname: string,
  currentLang: DocsLang,
  nextLang: DocsLang,
  searchIndexHref?: string,
  request: typeof fetch = fetch,
  currentPageId?: string | null,
): Promise<string> {
  const home = `/${nextLang}/`;
  const prefix = `/${currentLang}/`;
  if (!pathname.startsWith(prefix)) return home;
  const suffix = pathname.slice(prefix.length);
  if (!suffix) return home;

  // API references are not included in the legacy page index. Verify their
  // published route instead of guessing that every language has the same API.
  if (suffix === 'reference' || suffix.startsWith('reference/')) {
    // The pathname already contains the published route, not a source id.
    // Keep it intact: a configured routeBase can legitimately end in "-en".
    const target = `${home}${suffix}`;
    try {
      const response = await request(target, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
      return response.ok ? target : home;
    } catch {
      return home;
    }
  }

  // Languages may be maintained independently and have different slugs.
  // Prefer the shared page id, then a published matching slug, then the home.
  const index = searchIndexHref?.startsWith('/api/docs/search-index?')
    ? `/api/docs/search-index?lang=${nextLang}`
    : `/search-index.${nextLang}.json`;
  try {
    const slug = decodeURIComponent(suffix.replace(/\/$/, ''));
    const response = await request(index, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return home;
    const data = await response.json() as { docs?: Array<{ pageId?: string; pageSlug?: string; slug?: string } | null> };
    if (!Array.isArray(data?.docs)) return home;
    const translated = currentPageId ? data.docs.find((doc) => doc?.pageId === currentPageId) : undefined;
    const translatedSlug = translated?.pageSlug ?? translated?.slug;
    if (typeof translatedSlug === 'string' && translatedSlug.length > 0) {
      return `${home}${translatedSlug.split('/').map(encodeURIComponent).join('/')}/`;
    }
    if (data.docs.some((doc) => (doc?.pageSlug ?? doc?.slug) === slug)) {
      return `${home}${suffix}`;
    }
  } catch {
    // An unavailable or stale index must not send the reader to a missing page.
  }
  return home;
}
