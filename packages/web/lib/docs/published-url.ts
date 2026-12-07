/** Build a published URL from a canonical (not URL-encoded) route path. */
export function buildPublishedAbsoluteUrl(siteUrl: string | undefined, routePath: string): string | undefined {
  if (!siteUrl) return undefined;

  // Callers supply source slugs/ids. Encode each segment, including literal
  // percent signs, while preserving the separators between nested segments.
  const normalizedRoutePath = routePath.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  const exportCompatiblePath =
    normalizedRoutePath.length === 0 || /\.[a-z0-9]+$/i.test(normalizedRoutePath) || normalizedRoutePath.endsWith('/')
      ? normalizedRoutePath
      : `${normalizedRoutePath}/`;
  const baseUrl = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  return new URL(exportCompatiblePath, baseUrl).toString();
}
