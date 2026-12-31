import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { filterPublicPageMetadata } from '../services/page-template-service.ts';
import {
  buildReaderSearchFindArtifact,
  READER_SEARCH_CHUNK_MAX_CHARS,
  READER_SEARCH_CHUNK_OVERLAP_CHARS,
} from '../search/index.ts';
import type { ProjectContract, ProjectSiteNavigation, ProjectSiteTopNavItem } from '../types/project.ts';
import type { NavItem, PageDoc, PageSeo } from '../types/docs.ts';
import { loadPublishedOpenApiDocs } from './build-openapi-artifacts.ts';
import { buildOpenApiReaderSearchChunks } from './openapi-search.ts';
import type { BuildWorkflowPublishedSiteResult } from '../services/build-service.ts';
import type { ApiSourceDoc } from '../types/api-source.ts';
import type { DocBlock } from '../types/content.ts';
import { createHeadingIdGenerator, headingText } from '../utils/heading-ids.ts';
import { renderBlockPlainText } from '../utils/canonical-render.ts';
import { isVisibleTopNavItem } from '../utils/reader-links.ts';
import { buildBreadcrumbsByPageId } from '../utils/reader-navigation.ts';
import { readerMarkdownParts, readerPageMarkdown } from '../utils/reader-markdown.ts';
import { resolvePublishedBody } from './page-body.ts';

type ReaderSearchIndexDoc = {
  id: string;
  pageId: string;
  pageSlug: string;
  pageTitle: string;
  sectionTitle: string;
  breadcrumbs: string[];
  href: string;
  text: string;
};

type MachineReadablePageDoc = {
  id: string;
  slug: string;
  href: string;
  sourcePath: string;
  title: string;
  description: string;
  seo?: PageSeo;
  template?: string;
  metadata?: Record<string, unknown>;
  tags: string[];
  updatedAt: string | null;
  breadcrumbs: string[];
  navPath: string[];
  pageHash: string;
};

type MachineReadableChunkDoc = {
  id: string;
  pageId: string;
  lang: string;
  slug: string;
  href: string;
  sourcePath: string;
  title: string;
  pageTitle: string;
  description: string;
  headingPath: string[];
  breadcrumbs: string[];
  navPath: string[];
  order: number;
  tags: string[];
  updatedAt: string | null;
  text: string;
  enrichedText: string;
  summary?: string;
  chunkHash: string;
  tokenEstimate: number;
};

type SearchSection = {
  headingPath: string[];
  headingId: string;
  text: string;
};

type MachineReadableArtifactIndex = {
  version: 1;
  generatedAt: string;
  builtAt: string;
  projectId: string;
  defaultLanguage: string;
  publicationRule: 'published-only';
  site: {
    theme: {
      id: string;
      branding?: {
        siteTitle?: string;
        homeLabel?: string;
        faviconSrc?: string;
      };
      codeTheme?: string;
    };
    navigation?: {
      topNav?: ProjectSiteTopNavItem[];
    };
  };
  languages: Array<{
    lang: string;
    publishedPages: number;
    navigationItems: number;
    files: {
      searchIndex: string;
      searchFind: string;
      navigation: string;
      pages: string;
      chunks: string;
    };
  }>;
};

type SerializedThemeMetadata = {
  id: string;
  branding?: {
    siteTitle?: string;
    homeLabel?: string;
    faviconSrc?: string;
    logoSrc?: string;
    logoAlt?: string;
  };
  chrome?: {
    showSearch?: boolean;
  };
  colors?: {
    primary?: string;
    primaryForeground?: string;
    accent?: string;
    accentForeground?: string;
    sidebarActive?: string;
    sidebarActiveForeground?: string;
  };
  codeTheme?: string;
};

type BuildManifest = {
  version: '1.0.0';
  buildTime: string;
  builder: {
    tool: string;
    version: string;
  };
  source: {
    projectRoot: string;
    projectId: string;
  site: {
    theme: {
      id: string;
      branding?: SerializedThemeMetadata['branding'];
      chrome?: SerializedThemeMetadata['chrome'];
      colors?: SerializedThemeMetadata['colors'];
      codeTheme?: string;
    };
    navigation?: SerializedSiteNavigationMetadata;
  };
  };
  output: {
    directory: string;
    structure: 'flat';
  };
  projects: Array<{
    projectId: string;
    languages: string[];
    site: {
      theme: {
        id: string;
        branding?: SerializedThemeMetadata['branding'];
        chrome?: SerializedThemeMetadata['chrome'];
        colors?: SerializedThemeMetadata['colors'];
        codeTheme?: string;
      };
      navigation?: SerializedSiteNavigationMetadata;
    };
    publishedPages: Record<string, number>;
    artifacts: {
      site: string;
      mcp: string;
      llms: string;
      // Mirrors the new published artifacts surfaced by Story 5.6 so consumers
      // discovering via build-manifest.json see the same artifact set as the
      // mcp/index.json discovery path (avoids two inconsistent discovery views).
      llmsFull: string;
      searchIndexes: string[];
      searchFindIndexes: string[];
      chunks: string[];
    };
  }>;
  deployment: {
    type: 'static';
    serverRequired: false;
    recommended: string[];
  };
};

type SerializedSiteNavigationMetadata = {
  topNav?: ProjectSiteNavigation['topNav'];
};

const MACHINE_READABLE_CHUNK_MAX_CHARS = 2000;
const MACHINE_READABLE_CHUNK_OVERLAP_CHARS = 200;

function hashValue(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function stripLeadingTitleText(plainText: string, title: string): string {
  const normalizedText = plainText.trim();
  const normalizedTitle = title.trim();

  if (!normalizedText || !normalizedTitle) {
    return normalizedText;
  }

  if (normalizedText === normalizedTitle) {
    return '';
  }

  if (normalizedText.startsWith(`${normalizedTitle} `)) {
    return normalizedText.slice(normalizedTitle.length).trimStart();
  }

  return normalizedText;
}

function countNavigationItems(items: NavItem[]): number {
  let count = 0;

  for (const item of items) {
    count += 1;
    if (item.type === 'section' || item.type === 'folder') {
      count += countNavigationItems(item.children);
    }
  }

  return count;
}

function buildLlmsTxt(contract: ProjectContract, siteArtifacts: BuildWorkflowPublishedSiteResult[]): string {
  const baseUrl = contract.config.site.url?.replace(/\/$/, '') ?? '';
  const lines: string[] = [];
  lines.push('# Docs (LLM-friendly index)');
  lines.push('');
  lines.push(`- Languages: ${siteArtifacts.map((entry) => entry.lang).join(', ')}`);
  lines.push(`- Base routes: ${siteArtifacts.map((entry) => `${baseUrl}/${entry.lang}`).join(', ')}`);
  lines.push('');

  for (const site of siteArtifacts) {
    if (site.content.pages.length === 0) {
      continue;
    }

    lines.push(`## ${site.lang}`);
    lines.push('');

    for (const page of site.content.pages) {
      const title = page.title ?? page.slug;
      const description = page.description ? ` — ${page.description}` : '';
      lines.push(`- ${title} — ${baseUrl}/${site.lang}/${page.slug}${description}`);
    }

    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

function buildLlmsFullTxt(
  contract: ProjectContract,
  siteArtifacts: BuildWorkflowPublishedSiteResult[],
  generatedAt: string,
  plainTextByPage: ReadonlyMap<PageDoc, string>,
  breadcrumbsByPage: ReadonlyMap<PageDoc, string[]>,
): string {
  const lines: string[] = [];
  lines.push('# Docs Full Export');
  lines.push(`- Project: ${contract.config.projectId}`);
  lines.push(`- Languages: ${siteArtifacts.map((entry) => entry.lang).join(', ')}`);
  lines.push('- Publication Rule: published-only');
  lines.push(`- Generated At: ${generatedAt}`);
  lines.push('');

  for (const site of siteArtifacts) {
    lines.push(`## Language: ${site.lang}`);
    lines.push('');

    for (const page of site.content.pages) {
      const plainText = plainTextByPage.get(page) ?? '';
      const body = stripLeadingTitleText(plainText, page.title) || plainText.trim() || page.title.trim();
      const breadcrumbs = breadcrumbsByPage.get(page) ?? [];

      const pageUrl = contract.config.site.url
        ? `${contract.config.site.url.replace(/\/$/, '')}/${site.lang}/${page.slug}`
        : `/${site.lang}/${page.slug}`;
      lines.push('### Page');
      lines.push(`- Page ID: ${page.id}`);
      lines.push(`- URL: ${pageUrl}`);
      lines.push(`- Title: ${page.title}`);
      lines.push(`- Breadcrumbs: ${breadcrumbs.length ? breadcrumbs.join(' > ') : '(none)'}`);
      lines.push(`- Tags: ${page.tags?.length ? page.tags.join(', ') : '(none)'}`);
      lines.push(`- Updated At: ${page.updatedAt ?? 'null'}`);
      lines.push('');
      lines.push(body);
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd();
}

type SectionHeading = { depth: number; title: string; id: string };
type SectionEvent = SectionHeading | { text: string };

// Allocate ids for every visible heading, even when the next heading
// immediately follows it. Formatting/escaping in exports must not change ids.
function* canonicalSectionEvents(blocks: DocBlock[], pageTitle: string, texts: string[]): Generator<SectionEvent> {
  const nextId = createHeadingIdGenerator();
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'heading') {
      const title = headingText(block.children);
      if (!index && block.level === 1 && title === pageTitle.trim()) continue;
      yield { depth: block.level, title, id: nextId(title) };
    } else {
      yield { text: texts[index] };
    }
  }
}

function buildSections(events: Iterable<SectionEvent>): SearchSection[] {
  const sections: SearchSection[] = [];
  const stack: SectionHeading[] = [];
  let lines: string[] = [];
  const flush = () => {
    const text = lines.join(' ').trim();
    if (text) {
      sections.push({
        headingPath: stack.map((entry) => entry.title),
        headingId: stack.at(-1)?.id ?? '',
        text,
      });
    }
    lines = [];
  };

  for (const event of events) {
    if ('text' in event) {
      if (event.text) lines.push(event.text);
    } else {
      flush();
      while (stack.length && stack[stack.length - 1].depth >= event.depth) stack.pop();
      stack.push(event);
    }
  }
  flush();
  return sections;
}

function splitChunkText(
  text: string,
  maxChars = MACHINE_READABLE_CHUNK_MAX_CHARS,
  overlapChars = MACHINE_READABLE_CHUNK_OVERLAP_CHARS,
): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  if (normalized.length <= maxChars) {
    return [normalized];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + maxChars);
    if (end < normalized.length) {
      const lastSpace = normalized.lastIndexOf(' ', end);
      if (lastSpace > start + Math.floor(maxChars * 0.6)) {
        end = lastSpace;
      }
    }

    const chunk = normalized.slice(start, end).trim();
    if (chunk) {
      chunks.push(chunk);
    }

    if (end >= normalized.length) {
      break;
    }

    start = Math.max(start + 1, end - overlapChars);
  }

  return chunks;
}

function readPageText(page: PageDoc) {
  const body = resolvePublishedBody(page);
  let plainText = '';
  let sections: SearchSection[] = [];
  if (body.kind === 'document') {
    const texts = body.content.blocks.map(renderBlockPlainText).map((value) => value.trim());
    plainText = texts.filter(Boolean).join('\n\n');
    sections = buildSections(canonicalSectionEvents(body.content.blocks, page.title, texts));
  } else if (body.kind === 'markdown') {
    const parts = readerMarkdownParts(readerPageMarkdown(body.markdown, page.title));
    plainText = parts.map((part) => 'text' in part ? part.text : part.title).join('\n\n');
    sections = buildSections(parts);
  }

  if (!sections.length) {
    const text = stripLeadingTitleText(plainText, page.title) || plainText.trim() || page.title.trim();
    if (text) sections.push({ headingPath: [], headingId: '', text });
  }
  return { plainText, sections };
}

function buildPageHash(
  projectId: string,
  site: BuildWorkflowPublishedSiteResult,
  page: PageDoc,
  breadcrumbs: string[],
  plainText: string,
): string {
  return hashValue({
    projectId,
    lang: site.lang,
    pageId: page.id,
    slug: page.slug,
    href: `/${site.lang}/${page.slug}`,
    title: page.title,
    description: page.description ?? '',
    breadcrumbs,
    tags: page.tags ?? [],
    updatedAt: page.updatedAt ?? null,
    text: plainText,
  });
}

function buildEnrichedText(input: {
  lang: string;
  title: string;
  breadcrumbs: string[];
  headingPath: string[];
  href: string;
  text: string;
}): string {
  const lines = [`Language: ${input.lang}`, `Title: ${input.title}`];

  if (input.breadcrumbs.length > 0) {
    lines.push(`Navigation: ${input.breadcrumbs.join(' > ')}`);
  }

  if (input.headingPath.length > 0) {
    lines.push(`Section: ${input.headingPath.join(' > ')}`);
  }

  lines.push(`Page: ${input.href}`);
  lines.push('Content:');
  lines.push(input.text);

  return lines.join('\n');
}

function buildChunkHash(input: {
  projectId: string;
  lang: string;
  pageId: string;
  chunkId: string;
  href: string;
  title: string;
  headingPath: string[];
  breadcrumbs: string[];
  text: string;
}): string {
  return hashValue(input);
}

function toReaderSearchDocs(
  site: SearchSite,
  page: PageDoc,
  breadcrumbs: string[],
  sections: SearchSection[],
): ReaderSearchIndexDoc[] {
  return sections
    .flatMap((section, sectionIndex) =>
      splitChunkText(section.text).map((chunkText, chunkIndex) => ({
        id: `${page.id}#${String(sectionIndex + 1).padStart(3, '0')}-${String(chunkIndex + 1).padStart(2, '0')}`,
        pageId: page.id,
        pageSlug: page.slug,
        pageTitle: page.title,
        sectionTitle: section.headingPath.at(-1) ?? '',
        breadcrumbs,
        href: section.headingId ? `/${site.lang}/${page.slug}#${section.headingId}` : `/${site.lang}/${page.slug}`,
        text: chunkText,
      })),
    )
    .filter((entry) => entry.text);
}

// Builds chunk docs from pre-computed sections so callers that need multiple
// chunk variants (e.g. MCP chunks vs reader-search chunks) can share the
// expensive `readPageText` work — see `writePublishedArtifacts`.
//
// `readPageText` already guarantees at least one section for any page
// with a non-empty title via its plain-text fallback, so this function does
// not need a degenerate empty-page fallback path. AC5 (every published page
// produces at least one chunk) is enforced upstream by `readPageText`.
function buildChunkDocsFromSections(
  projectId: string,
  site: SearchSite,
  page: PageDoc,
  breadcrumbs: string[],
  sections: SearchSection[],
  options?: {
    maxChars?: number;
    overlapChars?: number;
  },
): MachineReadableChunkDoc[] {
  const chunks: MachineReadableChunkDoc[] = [];
  let order = 1;
  const maxChars = options?.maxChars ?? MACHINE_READABLE_CHUNK_MAX_CHARS;
  const overlapChars = options?.overlapChars ?? MACHINE_READABLE_CHUNK_OVERLAP_CHARS;
  const pageHref = `/${site.lang}/${page.slug}`;

  for (const section of sections) {
    for (const chunkText of splitChunkText(section.text, maxChars, overlapChars)) {
      // Deep-link to the section anchor when the section maps to a heading,
      // matching reader-search docs (see `toReaderSearchDocs`). `sourcePath`
      // stays page-level so it keeps representing the underlying source file.
      const href = section.headingId ? `${pageHref}#${section.headingId}` : pageHref;
      const chunkId = `${page.id}#${String(order).padStart(4, '0')}`;
      const enrichedText = buildEnrichedText({
        lang: site.lang,
        title: page.title,
        breadcrumbs,
        headingPath: section.headingPath,
        // The "Page:" label in enrichedText is intentionally page-level; the
        // "Section:" line already conveys the heading path. Section-level
        // deep-linking is exposed via the chunk's standalone `href` field.
        href: pageHref,
        text: chunkText,
      });

      chunks.push({
        id: chunkId,
        pageId: page.id,
        lang: site.lang,
        slug: page.slug,
        href,
        sourcePath: pageHref,
        title: page.title,
        pageTitle: page.title,
        description: page.description ?? '',
        headingPath: section.headingPath,
        breadcrumbs,
        navPath: breadcrumbs,
        order,
        tags: page.tags ?? [],
        updatedAt: page.updatedAt ?? null,
        text: chunkText,
        enrichedText,
        chunkHash: buildChunkHash({
          projectId,
          lang: site.lang,
          pageId: page.id,
          chunkId,
          href,
          title: page.title,
          headingPath: section.headingPath,
          breadcrumbs,
          text: chunkText,
        }),
        tokenEstimate: Math.max(1, Math.ceil(chunkText.length / 4)),
      });
      order += 1;
    }
  }

  return chunks;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function writeText(filePath: string, value: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${value}\n`, 'utf8');
}

function serializeThemeMetadata(theme: ProjectContract['config']['site']['theme']) {
  return {
    id: theme.id,
    ...(theme.branding ? { branding: theme.branding } : {}),
    ...(theme.chrome ? { chrome: theme.chrome } : {}),
    ...(theme.colors ? { colors: theme.colors } : {}),
    ...(theme.codeTheme ? { codeTheme: theme.codeTheme } : {}),
  } satisfies SerializedThemeMetadata;
}

function serializeSiteNavigationMetadata(navigation: ProjectContract['config']['site']['navigation']) {
  return {
    ...(navigation?.topNav ? { topNav: navigation.topNav.filter(isVisibleTopNavItem) } : {}),
  } satisfies SerializedSiteNavigationMetadata;
}

async function cleanupLegacyLanguageArtifacts(
  artifactRoot: string,
  machineReadableRoot: string,
  enabledLanguages: Set<string>,
): Promise<void> {
  try {
    const artifactFiles = await readdir(artifactRoot);
    for (const fileName of artifactFiles) {
      const searchMatch = /^(search-index|search-find)\.(.+)\.json$/.exec(fileName);
      if (!searchMatch) {
        continue;
      }

      const language = searchMatch[2];
      if (enabledLanguages.has(language)) {
        continue;
      }

      await unlink(path.join(artifactRoot, fileName));
    }
  } catch {
    // Ignore cleanup failures for non-existent directories. Build write step recreates canonical files.
  }

  try {
    const machineReadableFiles = await readdir(machineReadableRoot);
    for (const fileName of machineReadableFiles) {
      const artifactMatch = /^(navigation|pages|chunks)\.(.+)\.json$/.exec(fileName);
      if (!artifactMatch) {
        continue;
      }

      const language = artifactMatch[2];
      if (enabledLanguages.has(language)) {
        continue;
      }

      await unlink(path.join(machineReadableRoot, fileName));
    }
  } catch {
    // Ignore cleanup failures for non-existent directories. Build write step recreates canonical files.
  }
}

type SearchSite = Pick<BuildWorkflowPublishedSiteResult, 'lang' | 'content'>;

// Static export and live preview share the same approved pages, heading IDs,
// breadcrumbs and chunking. Preview requests never write build artifacts.
export function preparePublishedSearch(
  contract: ProjectContract,
  site: SearchSite,
  generatedAt = new Date().toISOString(),
  plainTextByPage = new Map<PageDoc, string>(),
  breadcrumbsByPage = new Map<PageDoc, string[]>(),
) {
  const breadcrumbsById = buildBreadcrumbsByPageId(
    site.content.navigation,
    contract.config.site.theme.id === 'classic-docs' ? site.content.pages : undefined,
  );

  const pageSections = new Map<string, SearchSection[]>();
  for (const page of site.content.pages) {
    const { plainText, sections } = readPageText(page);
    plainTextByPage.set(page, plainText);
    breadcrumbsByPage.set(page, breadcrumbsById.get(page.id) ?? []);
    pageSections.set(page.id, sections);
  }
  const sectionsFor = (page: PageDoc): SearchSection[] => pageSections.get(page.id) ?? [];

  function legacyIndex() {
    return {
      projectId: contract.config.projectId,
      lang: site.lang,
      generatedAt,
      docs: site.content.pages.flatMap((page) =>
        toReaderSearchDocs(site, page, breadcrumbsById.get(page.id) ?? [], sectionsFor(page))
      ),
    };
  }

  function findIndex(apiChunks: ReturnType<typeof buildOpenApiReaderSearchChunks>) {
    const readerSearchChunkDocs = site.content.pages.flatMap((page) =>
      buildChunkDocsFromSections(
        contract.config.projectId,
        site,
        page,
        breadcrumbsById.get(page.id) ?? [],
        sectionsFor(page),
        {
          maxChars: READER_SEARCH_CHUNK_MAX_CHARS,
          overlapChars: READER_SEARCH_CHUNK_OVERLAP_CHARS,
        },
      )
    );
    return buildReaderSearchFindArtifact({
      projectId: contract.config.projectId,
      lang: site.lang,
      generatedAt,
      chunks: [...readerSearchChunkDocs, ...apiChunks],
    });
  }

  return { legacyIndex, findIndex, breadcrumbsById, sectionsFor };
}

type ApiChunks = ReturnType<typeof buildOpenApiReaderSearchChunks>;

// Resolve local sources live. A browser request must never trigger a second
// network fetch. Only reuse the CLI's public operation text for the exact
// remote source that is still published in the active project and language.
export async function loadPreviewApiChunks(
  contract: ProjectContract, lang: ApiSourceDoc['lang'], previewSearchRoot?: string,
): Promise<ApiChunks> {
  const remoteSources = new Map<string, ApiSourceDoc>();
  const local = await loadPublishedOpenApiDocs(contract, { readerRoutes: true, lang, remoteSources, localOnly: true });
  const chunks = local.flatMap(buildOpenApiReaderSearchChunks);
  if (!remoteSources.size || !previewSearchRoot) return chunks;

  const { projectId } = contract.config;
  try {
    const file = path.join(previewSearchRoot, `operations.${lang}.json`);
    const snapshot = JSON.parse(await readFile(file, 'utf8'));
    if (snapshot.projectId !== projectId || snapshot.lang !== lang) return chunks;
    for (const source of remoteSources.values()) {
      const saved = snapshot.previewApiChunks?.[hashValue([contract.paths.projectRoot, projectId, source])];
      if (!Array.isArray(saved)) continue;
      for (const item of saved) {
        if (typeof item?.id === 'string' && item.id.startsWith(`reference:${source.id}:`) &&
            item.pageId === item.id && item.href?.startsWith(`/${lang}/reference/`)) chunks.push(item);
      }
    }
  } catch {
    // A missing or corrupt startup file cannot authorize old results.
  }
  return chunks;
}

export async function writePublishedArtifacts(
  contract: ProjectContract,
  siteArtifacts: BuildWorkflowPublishedSiteResult[],
  options: { previewSearchRoot?: string } = {},
): Promise<void> {
  const generatedAt = new Date().toISOString();
  const enabledLanguages = new Set(siteArtifacts.map((entry) => entry.lang));

  const outputRoot = contract.paths.artifactRoot;

  await mkdir(contract.paths.artifactRoot, { recursive: true });
  await mkdir(contract.paths.machineReadableRoot, { recursive: true });
  await cleanupLegacyLanguageArtifacts(outputRoot, contract.paths.machineReadableRoot, enabledLanguages);

  // 把 published OpenAPI operation 并入 reader 搜索索引（深链到独立 operation 页）。
  const openApiSearchChunksByLang = new Map<string, ApiChunks>();
  const remoteSources = options.previewSearchRoot ? new Map<string, ApiSourceDoc>() : undefined;
  const remoteChunks = new Map<string, Record<string, ApiChunks>>();
  for (const doc of await loadPublishedOpenApiDocs(contract, { readerRoutes: true, remoteSources })) {
    const chunks = buildOpenApiReaderSearchChunks(doc);
    const existing = openApiSearchChunksByLang.get(doc.lang) ?? [];
    openApiSearchChunksByLang.set(doc.lang, [...existing, ...chunks]);
    const source = remoteSources?.get(doc.sourceId);
    if (source) {
      const bySource = remoteChunks.get(doc.lang) ?? {};
      bySource[hashValue([contract.paths.projectRoot, contract.config.projectId, source])] = chunks;
      remoteChunks.set(doc.lang, bySource);
    }
  }

  // Derive each approved body once per build. Reuse its text for search,
  // machine-readable chunks, page hashes and the full plain-text export.
  const plainTextByPage = new Map<PageDoc, string>();
  const breadcrumbsByPage = new Map<PageDoc, string[]>();
  for (const site of siteArtifacts) {
    const languagePaths = contract.paths.languageRoots[site.lang];
    const { legacyIndex, findIndex, breadcrumbsById, sectionsFor } = preparePublishedSearch(
      contract, site, generatedAt, plainTextByPage, breadcrumbsByPage,
    );
    const searchIndex = legacyIndex();
    const searchFindArtifact = findIndex(openApiSearchChunksByLang.get(site.lang) ?? []);
    const navigationArtifact = {
      lang: site.lang,
      version: site.content.navigation.version,
      items: site.content.navigation.items,
    };
    const chunkDocs = site.content.pages.flatMap((page) =>
      buildChunkDocsFromSections(
        contract.config.projectId,
        site,
        page,
        breadcrumbsById.get(page.id) ?? [],
        sectionsFor(page),
      )
    );
    const chunkArtifact = {
      lang: site.lang,
      generatedAt,
      builtAt: generatedAt,
      chunking: {
        strategy: 'heading-aware',
        maxChars: MACHINE_READABLE_CHUNK_MAX_CHARS,
        overlapChars: MACHINE_READABLE_CHUNK_OVERLAP_CHARS,
      },
      chunks: chunkDocs,
    };
    const pagesArtifact = {
      lang: site.lang,
      generatedAt,
      builtAt: generatedAt,
      pages: site.content.pages.map((page): MachineReadablePageDoc => {
        const publicMetadata = filterPublicPageMetadata(page, contract.config);
        const href = `/${site.lang}/${page.slug}`;
        const breadcrumbs = breadcrumbsById.get(page.id) ?? [];

        return {
          id: page.id,
          slug: page.slug,
          href,
          sourcePath: href,
          title: page.title,
          description: page.description ?? '',
          ...(page.seo ? { seo: page.seo } : {}),
          ...(page.template ? { template: page.template } : {}),
          ...(publicMetadata ? { metadata: publicMetadata } : {}),
          tags: page.tags ?? [],
          updatedAt: page.updatedAt ?? null,
          breadcrumbs,
          navPath: breadcrumbs,
          pageHash: buildPageHash(contract.config.projectId, site, page, breadcrumbs, plainTextByPage.get(page) ?? ''),
        };
      }),
    };

    await writeJson(languagePaths.searchIndexFile, searchIndex);
    await writeJson(path.join(outputRoot, `search-find.${site.lang}.json`), searchFindArtifact);
    const previewApiChunks = remoteChunks.get(site.lang);
    if (options.previewSearchRoot && previewApiChunks) {
      await writeJson(path.join(options.previewSearchRoot, `operations.${site.lang}.json`), {
        projectId: contract.config.projectId, lang: site.lang, previewApiChunks,
      });
    }
    await writeJson(path.join(contract.paths.machineReadableRoot, `navigation.${site.lang}.json`), navigationArtifact);
    await writeJson(path.join(contract.paths.machineReadableRoot, `pages.${site.lang}.json`), pagesArtifact);
    await writeJson(path.join(contract.paths.machineReadableRoot, `chunks.${site.lang}.json`), chunkArtifact);
  }

  const machineReadableIndex: MachineReadableArtifactIndex = {
    version: 1,
    generatedAt,
    builtAt: generatedAt,
    projectId: contract.config.projectId,
    defaultLanguage: contract.config.defaultLanguage,
    publicationRule: 'published-only',
    site: {
      theme: serializeThemeMetadata(contract.config.site.theme),
      ...(contract.config.site.navigation ? { navigation: serializeSiteNavigationMetadata(contract.config.site.navigation) } : {}),
    },
    languages: siteArtifacts.map((site) => ({
      lang: site.lang,
      publishedPages: site.content.pages.length,
      navigationItems: countNavigationItems(site.content.navigation.items),
      files: {
        searchIndex: `../search-index.${site.lang}.json`,
        searchFind: `../search-find.${site.lang}.json`,
        navigation: `navigation.${site.lang}.json`,
        pages: `pages.${site.lang}.json`,
        chunks: `chunks.${site.lang}.json`,
      },
    })),
  };
  await writeJson(path.join(contract.paths.machineReadableRoot, 'index.json'), machineReadableIndex);

  const llms = buildLlmsTxt(contract, siteArtifacts);
  await writeText(contract.paths.llmsFile, llms);
  const llmsFull = buildLlmsFullTxt(contract, siteArtifacts, generatedAt, plainTextByPage, breadcrumbsByPage);
  await writeText(path.join(outputRoot, 'llms-full.txt'), llmsFull);

  // Generate build manifest
  const publishedPagesByLang: Record<string, number> = {};
  for (const site of siteArtifacts) {
    publishedPagesByLang[site.lang] = site.content.pages.length;
  }

  const buildManifest: BuildManifest = {
    version: '1.0.0',
    buildTime: generatedAt,
    builder: {
      tool: 'anydocs-cli',
      version: '1.0.0',
    },
    source: {
      projectRoot: contract.paths.projectRoot,
      projectId: contract.config.projectId,
      site: {
        theme: serializeThemeMetadata(contract.config.site.theme),
        ...(contract.config.site.navigation ? { navigation: serializeSiteNavigationMetadata(contract.config.site.navigation) } : {}),
      },
    },
    output: {
      directory: outputRoot,
      structure: 'flat',
    },
    projects: [
      {
        projectId: contract.config.projectId,
        languages: contract.config.languages,
        site: {
          theme: serializeThemeMetadata(contract.config.site.theme),
          ...(contract.config.site.navigation ? { navigation: serializeSiteNavigationMetadata(contract.config.site.navigation) } : {}),
        },
        publishedPages: publishedPagesByLang,
        artifacts: {
          site: '.',
          mcp: path.relative(outputRoot, contract.paths.machineReadableRoot),
          llms: path.relative(outputRoot, contract.paths.llmsFile),
          llmsFull: 'llms-full.txt',
          searchIndexes: contract.config.languages.map((lang) =>
            path.relative(outputRoot, contract.paths.languageRoots[lang].searchIndexFile)
          ),
          searchFindIndexes: contract.config.languages.map((lang) => `search-find.${lang}.json`),
          chunks: contract.config.languages.map(
            (lang) => `${path.relative(outputRoot, contract.paths.machineReadableRoot)}/chunks.${lang}.json`,
          ),
        },
      },
    ],
    deployment: {
      type: 'static',
      serverRequired: false,
      recommended: ['nginx', 'vercel', 'netlify', 'cloudflare-pages', 'github-pages'],
    },
  };

  await writeJson(path.join(outputRoot, 'build-manifest.json'), buildManifest);
}
