/**
 * Next's App Router supplies URI-encoded dynamic segment values to Page props.
 * Decode at that boundary, exactly once; metadata and authoring/storage slugs
 * are already canonical and must not use this decoder.
 * Reject a decoded separator or dot segment rather than letting one URL segment
 * turn into a different path. A literal "%2F" slug remains "%2F", not "/".
 */
export function decodeReaderSlug(segments?: readonly string[]): string | null {
  if (!segments?.length) return '';

  const decoded: string[] = [];
  for (const segment of segments) {
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (
      !value || value === '.' || value === '..' || /[/\\]/.test(value) ||
      [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    ) {
      return null;
    }
    decoded.push(value);
  }
  return decoded.join('/');
}

/** Match the browser's encoded pathname to canonical page slugs. */
export function findReaderPageId(
  pathname: string,
  lang: string,
  pages: readonly { id: string; slug: string }[],
): string | null {
  const prefix = `/${lang}/`;
  if (!pathname.startsWith(prefix)) return null;
  const suffix = pathname.slice(prefix.length).replace(/\/$/, '');
  if (!suffix) return null;
  const slug = decodeReaderSlug(suffix.split('/'));
  return slug === null ? null : pages.find((page) => page.slug === slug)?.id ?? null;
}
