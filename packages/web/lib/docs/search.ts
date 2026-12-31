import MiniSearch, { type AsPlainObject, type Options, type SearchResult } from 'minisearch';

import { isChineseDocsLang, isDocsLang, type DocsLang } from './types.ts';

export type ReaderSearchDoc = {
  id: string;
  slug: string;
  title: string;
  description?: string;
  breadcrumbs?: string[];
  text?: string;
  pageId?: string;
  href?: string;
  sectionTitle?: string;
  snippet?: string;
  order?: number;
  tags?: string[];
  breadcrumbsText?: string;
  tagsText?: string;
};

export type ReaderSearchIndexV1 = {
  lang: DocsLang;
  projectId?: string;
  docs: unknown[];
};

export type ReaderSearchIndexV2 = {
  version: 2;
  projectId?: string;
  lang: DocsLang;
  generatedAt?: string;
  engine?: 'minisearch';
  docType?: 'chunk';
  search?: {
    language?: DocsLang;
    tokenizerId?: 'latin-v1' | 'cjk-bigram-v1';
    fields?: string[];
    storeFields?: string[];
    boosts?: Partial<Record<'title' | 'sectionTitle' | 'description' | 'tagsText' | 'breadcrumbsText' | 'text', number>>;
    strict?: { combineWith: 'AND' | 'OR'; prefix: boolean; fuzzy: number | false };
    fallback?: { combineWith: 'AND' | 'OR'; prefix: boolean; fuzzy: number | false };
  };
  index: unknown;
};

export type LoadedReaderSearchIndex = {
  source: 'v2' | 'v1';
  index: MiniSearch<ReaderSearchDoc>;
  config: ReaderSearchRuntimeConfig;
};

type ReaderSearchHrefOptions = {
  projectId?: string;
  findHref?: string;
  indexHref?: string;
};

const DEFAULT_SEARCH_FIELDS: Array<keyof ReaderSearchDoc> = [
  'title',
  'sectionTitle',
  'description',
  'breadcrumbsText',
  'tagsText',
  'text',
];

const DEFAULT_SEARCH_STORE_FIELDS: Array<keyof ReaderSearchDoc> = [
  'id',
  'slug',
  'title',
  'description',
  'breadcrumbs',
  'text',
  'pageId',
  'href',
  'sectionTitle',
  'snippet',
  'order',
  'tags',
  'breadcrumbsText',
  'tagsText',
];

type ReaderSearchRuntimeConfig = {
  tokenizerId: 'latin-v1' | 'cjk-bigram-v1';
  tokenize: (text: string) => string[];
  fields: Array<keyof ReaderSearchDoc>;
  storeFields: Array<keyof ReaderSearchDoc>;
  boosts: Partial<Record<'title' | 'sectionTitle' | 'description' | 'tagsText' | 'breadcrumbsText' | 'text', number>>;
  strict: { combineWith: 'AND' | 'OR'; prefix: boolean; fuzzy: number | false };
  fallback: { combineWith: 'AND' | 'OR'; prefix: boolean; fuzzy: number | false };
};

function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function isCjkCharacter(char: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(char);
}

function pushUnique(tokens: string[], seen: Set<string>, token: string): void {
  const normalized = token.trim();
  if (!normalized || seen.has(normalized)) {
    return;
  }

  seen.add(normalized);
  tokens.push(normalized);
}

function tokenizeLatinSearchText(value: string): string[] {
  const normalized = normalizeSearchText(value).toLowerCase();
  if (!normalized) {
    return [];
  }

  const tokens = normalized.match(/[a-z0-9]+/g) ?? [];
  return Array.from(new Set(tokens));
}

function tokenizeCjkSearchText(value: string): string[] {
  const normalized = normalizeSearchText(value).toLowerCase();
  if (!normalized) {
    return [];
  }

  const tokens: string[] = [];
  const seen = new Set<string>();
  let latinBuffer = '';
  let cjkBuffer = '';

  const flushLatinBuffer = () => {
    if (!latinBuffer) {
      return;
    }

    for (const token of tokenizeLatinSearchText(latinBuffer)) {
      pushUnique(tokens, seen, token);
    }
    latinBuffer = '';
  };

  const flushCjkBuffer = () => {
    if (!cjkBuffer) {
      return;
    }

    for (const char of cjkBuffer) {
      pushUnique(tokens, seen, char);
    }

    if (cjkBuffer.length > 1) {
      for (let index = 0; index < cjkBuffer.length - 1; index += 1) {
        pushUnique(tokens, seen, cjkBuffer.slice(index, index + 2));
      }
    }

    cjkBuffer = '';
  };

  for (const char of normalized) {
    if (isCjkCharacter(char)) {
      flushLatinBuffer();
      cjkBuffer += char;
      continue;
    }

    if (/[a-z0-9]/.test(char)) {
      flushCjkBuffer();
      latinBuffer += char;
      continue;
    }

    flushLatinBuffer();
    flushCjkBuffer();
  }

  flushLatinBuffer();
  flushCjkBuffer();

  return tokens;
}

function isReaderSearchIndexV2(value: unknown): value is ReaderSearchIndexV2 {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as ReaderSearchIndexV2).version === 2 &&
      (value as ReaderSearchIndexV2).index,
  );
}

function isReaderSearchIndexV1(value: unknown): value is ReaderSearchIndexV1 {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray((value as ReaderSearchIndexV1).docs) &&
      typeof (value as ReaderSearchIndexV1).lang === 'string',
  );
}

function readable(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function matchesScope(
  artifact: ReaderSearchIndexV1 | ReaderSearchIndexV2, lang: DocsLang, projectId?: string,
): boolean {
  // Older page indexes predate projectId. They remain tied to their request.
  return artifact.lang === lang && (artifact.projectId == null || !projectId || artifact.projectId === projectId);
}

function localSearchTarget(href: unknown, lang: DocsLang): string | undefined {
  if (!readable(href) || !href.startsWith('/') || href.startsWith('//') || /[\\\p{Cc}]/u.test(href)) return;
  // Already exported API indexes can contain the configured language-neutral route.
  const target = href.startsWith('/reference/') ? '/' + lang + href : href;
  try {
    const path = new URL(target, 'https://reader.invalid').pathname;
    return path.split('/').find(isDocsLang) === lang ? target : undefined;
  } catch {
    return;
  }
}

// The original index contained title/slug. Current CLI v1 files contain
// pageTitle/pageSlug and may have multiple linked sections for each page.
function legacyDocuments(docs: unknown[], lang: DocsLang): ReaderSearchDoc[] {
  const entries: ReaderSearchDoc[] = [];
  const seen = new Set<string>();
  for (const input of docs) {
    if (!input || typeof input !== 'object') continue;
    const row = input as Record<string, unknown>;
    const title = readable(row.title) ? row.title : row.pageTitle;
    const slug = readable(row.slug) ? row.slug : row.pageSlug;
    const id = row.id;
    if (!readable(title) || !readable(slug) || !readable(id) || seen.has(id)) continue;
    const href = localSearchTarget(row.href ?? '/' + lang + '/' + slug, lang);
    if (!href) continue;
    seen.add(id);
    const breadcrumbs = Array.isArray(row.breadcrumbs) ? row.breadcrumbs.filter(readable) : [];
    const text = readable(row.text) ? row.text : '';
    entries.push({
      id, slug, title, href, text, breadcrumbs, breadcrumbsText: breadcrumbs.join(' '),
      pageId: readable(row.pageId) ? row.pageId : id,
      sectionTitle: readable(row.sectionTitle) ? row.sectionTitle : '',
      description: readable(row.description) ? row.description : '',
      snippet: text.length > 180 ? text.slice(0, 177) + '...' : text || undefined,
    });
  }
  return entries;
}

function usableHits(hit: SearchResult, lang: DocsLang): SearchResult[] {
  if (!readable(hit.slug) || !readable(hit.title)) return [];
  const href = localSearchTarget(hit.href ?? '/' + lang + '/' + hit.slug, lang);
  if (!href ||
      [hit.text, hit.snippet, hit.description, hit.sectionTitle].some((value) => value != null && typeof value !== 'string') ||
      (hit.breadcrumbs != null && (!Array.isArray(hit.breadcrumbs) || !hit.breadcrumbs.every(readable)))) return [];
  return [href === hit.href ? hit : { ...hit, href }];
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function toMiniSearchOptions(config: ReaderSearchRuntimeConfig): Options<ReaderSearchDoc> {
  return {
    fields: [...config.fields] as Array<keyof ReaderSearchDoc>,
    storeFields: [...config.storeFields] as Array<keyof ReaderSearchDoc>,
    tokenize: config.tokenize,
    searchOptions: {
      boost: config.boosts,
      combineWith: config.strict.combineWith,
      prefix: config.strict.prefix,
      fuzzy: config.strict.fuzzy,
    },
    autoVacuum: false,
  };
}

function queryOptions(
  input: ReaderSearchRuntimeConfig['strict'] | undefined,
  combineWith: 'AND' | 'OR',
  isZh: boolean,
): ReaderSearchRuntimeConfig['strict'] {
  if (input === undefined) return { combineWith, prefix: true, fuzzy: isZh ? false : 0.15 };
  // Only the serialized search contract is data. MiniSearch also accepts
  // runtime callbacks; forwarding arbitrary JSON as options can crash a query.
  if (!input || typeof input !== 'object' ||
      !['AND', 'OR'].includes(input.combineWith) || typeof input.prefix !== 'boolean' ||
      !(input.fuzzy === false || (Number.isFinite(input.fuzzy) && input.fuzzy >= 0 && input.fuzzy <= 1)) ||
      Object.keys(input).some((key) => !['prefix', 'fuzzy', 'combineWith'].includes(key))) {
    throw new Error('Invalid search query options.');
  }
  return { combineWith: input.combineWith, prefix: input.prefix, fuzzy: input.fuzzy };
}

function createReaderSearchRuntimeConfig(
  lang: DocsLang,
  artifactConfig?: ReaderSearchIndexV2['search'],
): ReaderSearchRuntimeConfig {
  const isZh = isChineseDocsLang(lang);
  const tokenizerId = artifactConfig?.tokenizerId ?? (isZh ? 'cjk-bigram-v1' : 'latin-v1');
  const tokenize = tokenizerId === 'cjk-bigram-v1' ? tokenizeCjkSearchText : tokenizeLatinSearchText;
  const { fields, storeFields, boosts } = artifactConfig ?? {};
  if ((artifactConfig !== undefined && (!artifactConfig || typeof artifactConfig !== 'object' || Array.isArray(artifactConfig))) ||
      !['latin-v1', 'cjk-bigram-v1'].includes(tokenizerId) ||
      [fields, storeFields].some((names) => names !== undefined &&
        (!Array.isArray(names) || !names.length || !names.every(readable))) ||
      (boosts !== undefined && (!boosts || typeof boosts !== 'object' || Array.isArray(boosts) ||
        Object.values(boosts).some((boost) => !Number.isFinite(boost) || boost < 0)))) {
    throw new Error('Invalid search index settings.');
  }

  return {
    tokenizerId,
    tokenize,
    fields: (artifactConfig?.fields as Array<keyof ReaderSearchDoc> | undefined) ?? DEFAULT_SEARCH_FIELDS,
    storeFields:
      (artifactConfig?.storeFields as Array<keyof ReaderSearchDoc> | undefined) ?? DEFAULT_SEARCH_STORE_FIELDS,
    boosts: artifactConfig?.boosts ?? {
      title: 6,
      sectionTitle: 4,
      description: 2.5,
      tagsText: 2,
      breadcrumbsText: 1.5,
      text: 1,
    },
    strict: queryOptions(artifactConfig?.strict, 'AND', isZh),
    fallback: queryOptions(artifactConfig?.fallback, 'OR', isZh),
  };
}

type ReaderSearchVariant = 'v1' | 'v2';

export function getReaderSearchOptions(
  lang: DocsLang,
  variant: ReaderSearchVariant = 'v2',
): Options<ReaderSearchDoc> {
  if (variant === 'v1') {
    // v1 needs the same locale-aware tokenizer as the generated chunk index.
    return toMiniSearchOptions(createReaderSearchRuntimeConfig(lang, {
      boosts: { title: 4, sectionTitle: 3, description: 2, text: 1 },
    }));
  }
  return toMiniSearchOptions(createReaderSearchRuntimeConfig(lang));
}

function createEmptySearchIndex(lang: DocsLang): MiniSearch<ReaderSearchDoc> {
  return new MiniSearch(toMiniSearchOptions(createReaderSearchRuntimeConfig(lang)));
}

export async function loadReaderSearchIndex(
  lang: DocsLang,
  source: 'v2' | 'v1',
  hrefs: ReaderSearchHrefOptions = {},
): Promise<LoadedReaderSearchIndex> {
  const url = source === 'v2'
    ? hrefs.findHref ?? `/search-find.${lang}.json`
    : hrefs.indexHref ?? `/search-index.${lang}.json`;
  const response = await fetch(url, {
    cache: url.startsWith('/api/docs/') ? 'no-store' : 'force-cache',
  });
  if (!response.ok) {
    // Release the failed download before trying the legacy index.
    await response.body?.cancel();
    throw new Error(`Failed to load ${source} search index for ${lang}.`);
  }
  const artifact: unknown = await response.json();
  if (source === 'v2') {
    if (!isReaderSearchIndexV2(artifact) || !matchesScope(artifact, lang, hrefs.projectId) ||
        (artifact.search?.language != null && artifact.search.language !== lang)) {
      throw new Error(`Invalid v2 search index for ${lang}.`);
    }

    const config = createReaderSearchRuntimeConfig(lang, artifact.search);
    const serialized: AsPlainObject = typeof artifact.index === 'string'
      ? JSON.parse(artifact.index)
      : artifact.index as AsPlainObject;
    // MiniSearch silently skips unknown fields. Preserve partial overlap
    // with older indexes, but fall back when no configured field can match.
    const ids = serialized?.fieldIds;
    if (!ids || typeof ids !== 'object' || Array.isArray(ids) ||
        !config.fields.some(field => Object.hasOwn(ids, field) && Number.isInteger(ids[field]) && ids[field] >= 0)) {
      throw new Error(`Invalid v2 search fields for ${lang}.`);
    }
    const index = await MiniSearch.loadJSAsync(serialized, toMiniSearchOptions(config));

    return {
      source: 'v2',
      index,
      config,
    };
  }

  if (!isReaderSearchIndexV1(artifact) || !matchesScope(artifact, lang, hrefs.projectId)) {
    throw new Error(`Invalid v1 search index for ${lang}.`);
  }

  const miniSearch = new MiniSearch(getReaderSearchOptions(lang, 'v1'));
  miniSearch.addAll(legacyDocuments(artifact.docs, lang));
  return {
    source: 'v1',
    index: miniSearch,
    config: createReaderSearchRuntimeConfig(lang),
  };
}

export async function loadPreferredReaderSearchIndex(
  lang: DocsLang,
  hrefs: ReaderSearchHrefOptions = {},
): Promise<LoadedReaderSearchIndex> {
  try {
    return await loadReaderSearchIndex(lang, 'v2', hrefs);
  } catch {
    try {
      return await loadReaderSearchIndex(lang, 'v1', hrefs);
    } catch {
      return {
        source: 'v1',
        index: createEmptySearchIndex(lang),
        config: createReaderSearchRuntimeConfig(lang),
      };
    }
  }
}

function resultSearchSignature(result: SearchResult): string {
  const href = normalizeWhitespace(result.href ?? `/${result.slug ?? ''}`);
  const sectionTitle = normalizeWhitespace(result.sectionTitle ?? '');
  const snippet = normalizeWhitespace(result.snippet ?? result.text ?? result.description ?? '');
  const stableSuffix = sectionTitle || snippet.slice(0, 120);
  return [href, stableSuffix].join('|');
}

export function dedupeReaderSearchResults(results: SearchResult[]): SearchResult[] {
  const bySignature = new Map<string, SearchResult>();

  for (const result of results) {
    const signature = resultSearchSignature(result);
    const existing = bySignature.get(signature);
    if (!existing || result.score > existing.score) {
      bySignature.set(signature, result);
    }
  }

  return [...bySignature.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;

    const aOrder = a.order ?? Number.MAX_SAFE_INTEGER;
    const bOrder = b.order ?? Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;

    return (a.title ?? '').localeCompare(b.title ?? '');
  });
}

export function searchReaderIndex(
  index: MiniSearch<ReaderSearchDoc>,
  query: string,
  lang: DocsLang,
  source: LoadedReaderSearchIndex['source'],
  config?: ReaderSearchRuntimeConfig,
): SearchResult[] {
  const options = source === 'v2' && config ? config : createReaderSearchRuntimeConfig(lang);
  const modeSearch = (mode: 'strict' | 'loose') =>
    index.search(query, mode === 'strict' ? options.strict : options.fallback)
      .flatMap((hit) => usableHits(hit, lang));

  const strictResults = modeSearch('strict');
  if (strictResults.length >= 5) {
    return dedupeReaderSearchResults(strictResults);
  }

  return dedupeReaderSearchResults([...strictResults, ...modeSearch('loose')]);
}
