import { validateProjectConfig } from '../schemas/project-schema.ts';
import type { ProjectConfig } from '../types/project.ts';
import { isDocumentDestination } from '../utils/reader-links.ts';
import { joinPosix } from '../utils/posix-path.ts';
import { isMissingFileError, type FileSystemPort } from './file-system-port.ts';
import { ValidationError } from '../errors/validation-error.ts';
import { isPageApprovedForPublication } from '../publishing/publication-filter.ts';
import {
  validateNavigationDoc,
  validatePageDoc,
  type PageDocValidationOptions,
} from '../schemas/docs-schema.ts';
import type { DocsLang, NavigationDoc, PageDoc, PageRender } from '../types/docs.ts';
import { normalizeDocContent } from '../utils/doc-content-normalize.ts';
import { assertValidPageId, normalizeSlug } from '../utils/slug.ts';
import { validateDocContentV1 } from '../utils/content-schema.ts';
import { yooptaToDocContent } from '../utils/doc-content-adapter.ts';
import { createMarkdownYooptaContent } from '../utils/markdown-content.ts';

export type DocsRepository = {
  projectRoot: string;
  pagesRoot: string;
  navigationRoot: string;
  /** Injectable filesystem seam (default node-backed; desktop swaps in the Tauri adapter). */
  port: FileSystemPort;
};

export type NavigationValidationOptions = {
  existingPageIds?: Iterable<string>;
  requiredTopLevelGroupIds?: Iterable<string>;
};

export type DeletePageResult = {
  pageId: string;
  lang: DocsLang;
  removedNavigationRefs: number;
};

function createRepositoryValidationError(
  rule: string,
  remediation: string,
  metadata?: Record<string, unknown>,
): ValidationError {
  return new ValidationError(`Docs repository validation failed for rule "${rule}".`, {
    entity: 'docs-repository',
    rule,
    remediation,
    metadata,
  });
}

export function createDocsRepository(projectRoot: string, port: FileSystemPort): DocsRepository {
  if (!projectRoot || projectRoot.includes('..')) {
    throw createRepositoryValidationError(
      'project-root-safe-path',
      'Provide a project root without parent-directory traversal.',
      { projectRoot },
    );
  }

  return {
    projectRoot,
    pagesRoot: joinPosix(projectRoot, 'pages'),
    navigationRoot: joinPosix(projectRoot, 'navigation'),
    port,
  };
}

function pagesDir(repository: DocsRepository, lang: DocsLang): string {
  return joinPosix(repository.pagesRoot, lang);
}

function navigationFile(repository: DocsRepository, lang: DocsLang): string {
  return joinPosix(repository.navigationRoot, `${lang}.json`);
}

async function readJson<T>(port: FileSystemPort, filePath: string): Promise<T> {
  return JSON.parse(await port.readText(filePath)) as T;
}

async function writeJsonAtomic(
  port: FileSystemPort,
  filePath: string,
  value: unknown,
): Promise<void> {
  await port.writeFileAtomic(filePath, JSON.stringify(value, null, 2) + '\n');
}

function findDuplicateSlug<TContent>(
  pages: PageDoc<TContent>[],
  slug: string,
  pageId: string,
): PageDoc<TContent> | undefined {
  return pages.find((page) => page.slug === slug && page.id !== pageId);
}

function collectNavigationPageIds(items: NavigationDoc['items'], out: string[]) {
  for (const item of items) {
    if (item.type === 'page') {
      out.push(item.pageId);
      continue;
    }
    if (item.type === 'section' || item.type === 'folder') {
      collectNavigationPageIds(item.children, out);
    }
  }
}

function legacyInput(render?: PageRender): string | undefined {
  if (typeof render?.markdown === 'string' && render.markdown.trim()) return render.markdown;
  return typeof render?.plainText === 'string' && render.plainText.trim() ? render.plainText : undefined;
}

// Only a write request with an explicit new source is a legacy body import.
// A render copied from a stored page is never evidence of a body edit.
export function hasFreshLegacyBody({ content, render }: Pick<PageDoc, 'content' | 'render'>, stored?: PageDoc) {
  const source = legacyInput(render);
  return !!source && source !== legacyInput(stored?.render) &&
    (content === null || (typeof content === 'object' && !Array.isArray(content) && !Object.keys(content).length));
}

function normalizePersistedPageContent<TContent>(
  { content, render }: PageDoc<TContent>,
  stored?: PageDoc<TContent>,
): TContent {
  // Metadata edits (including batch and review actions) pass an existing
  // snapshot through savePage. It is not a new legacy authoring input.
  const freshRender = hasFreshLegacyBody({ content, render }, stored);
  if (stored && !freshRender && JSON.stringify(content) === JSON.stringify(stored.content)) {
    return stored.content;
  }

  const canonical = validateDocContentV1(content);
  if (canonical.ok) {
    return normalizeDocContent(content as Parameters<typeof normalizeDocContent>[0]) as TContent;
  }

  // Legacy write clients send an empty placeholder plus the only copy of
  // their Markdown or text. Materialize it at save time so the editor and
  // reader have a real body. A canonical empty document already returned above.
  if (freshRender) {
    if (typeof render?.markdown === 'string' && render.markdown.trim()) {
      return normalizeDocContent(yooptaToDocContent(createMarkdownYooptaContent(render.markdown))) as TContent;
    }
    if (typeof render?.plainText === 'string' && render.plainText.trim()) {
      return {
        version: 1,
        blocks: [{ type: 'paragraph', children: [{ type: 'text', text: render.plainText }] }],
      } as TContent;
    }
  }

  try {
    return normalizeDocContent(yooptaToDocContent(content)) as TContent;
  } catch {
    return content;
  }
}

export function collectReferencedTopNavGroupIds(config: ProjectConfig): string[] {
  return (config.site.navigation?.topNav ?? [])
    .filter((item) => item.type === 'nav-group')
    .map((item) => item.groupId);
}

export function collectTopLevelGroupIds(items: NavigationDoc['items'], lang: DocsLang): Set<string> {
  const ids = new Set<string>();

  for (const item of items) {
    if ((item.type === 'section' || item.type === 'folder') && item.id) {
      if (ids.has(item.id)) {
        throw new ValidationError(`Navigation for "${lang}" contains duplicate top-level group id "${item.id}".`, {
          entity: 'navigation-doc',
          rule: 'navigation-top-level-group-id-unique',
          remediation: 'Use unique ids for top-level section and folder items in each language navigation file.',
          metadata: { lang, groupId: item.id },
        });
      }
      ids.add(item.id);
    }
  }

  return ids;
}

function removePageReferences(
  items: NavigationDoc['items'],
  pageId: string,
): { items: NavigationDoc['items']; removed: number } {
  let removed = 0;
  const nextItems: NavigationDoc['items'] = [];

  for (const item of items) {
    if (item.type === 'page') {
      if (item.pageId === pageId) {
        removed += 1;
        continue;
      }

      nextItems.push(item);
      continue;
    }

    if (item.type === 'section' || item.type === 'folder') {
      const cleaned = removePageReferences(item.children, pageId);
      removed += cleaned.removed;
      nextItems.push({ ...item, children: cleaned.items });
      continue;
    }

    nextItems.push(item);
  }

  return { items: nextItems, removed };
}

export async function initializeDocsRepository(
  repository: DocsRepository,
  languages: DocsLang[] = ['en', 'zh'],
): Promise<void> {
  await repository.port.ensureDir(repository.navigationRoot);

  for (const lang of languages) {
    await repository.port.ensureDir(pagesDir(repository, lang));

    const navFile = navigationFile(repository, lang);
    if (!(await repository.port.exists(navFile))) {
      await writeJsonAtomic(repository.port, navFile, {
        version: 1,
        items: [],
      } satisfies NavigationDoc);
    }
  }
}

export async function loadNavigation(
  repository: DocsRepository,
  lang: DocsLang,
): Promise<NavigationDoc> {
  try {
    return validateNavigationDoc(
      await readJson<unknown>(repository.port, navigationFile(repository, lang)),
      { readLegacy: true },
    );
  } catch (error: unknown) {
    if (isMissingFileError(error)) {
      return { version: 1, items: [] };
    }

    throw error;
  }
}

function legacyLinks(items: NavigationDoc['items'], counts = new Map<string, number>()) {
  for (const item of items) {
    if (item.type === 'section' || item.type === 'folder') legacyLinks(item.children, counts);
    if (item.type !== 'link' || isDocumentDestination(item.href)) continue;
    const key = JSON.stringify([item.title, item.href]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

async function validateNavigationWrite(repository: DocsRepository, lang: DocsLang, navigation: NavigationDoc) {
  try {
    return validateNavigationDoc(navigation);
  } catch (error) {
    if (!(error instanceof ValidationError) || error.details.rule !== 'link-href-invalid') throw error;
    // Old links are inert in published output. Allow unrelated edits, but
    // never introduce, change, duplicate or restore an unsupported link.
    const next = validateNavigationDoc(navigation, { readLegacy: true });
    const previous = legacyLinks((await loadNavigation(repository, lang)).items);
    for (const [key, count] of legacyLinks(next.items)) {
      if ((previous.get(key) ?? 0) < count) throw error;
    }
    return next;
  }
}

// The web, desktop HTTP and native IPC hosts enforce the same project
// contract. Native IPC has only a filesystem port, with no Node runtime.
export async function saveProjectNavigation(
  repository: DocsRepository,
  lang: DocsLang,
  navigation: NavigationDoc,
  config?: ProjectConfig,
): Promise<NavigationDoc> {
  const project = config ?? validateProjectConfig(
    await readJson(repository.port, joinPosix(repository.projectRoot, 'anydocs.config.json')),
    { legacyTopNav: 'read' },
  );
  if (!project.languages.includes(lang)) {
    throw createRepositoryValidationError('navigation-language-enabled', 'Enable this language before saving navigation.', { lang });
  }
  const pages = await listPages(repository, lang);
  return saveNavigation(repository, lang, navigation, {
    existingPageIds: pages.map(page => page.id),
    requiredTopLevelGroupIds: collectReferencedTopNavGroupIds(project),
  });
}

export async function saveNavigation(
  repository: DocsRepository,
  lang: DocsLang,
  navigation: NavigationDoc,
  options: NavigationValidationOptions = {},
): Promise<NavigationDoc> {
  const validated = await validateNavigationWrite(repository, lang, navigation);
  if (options.existingPageIds) {
    const knownPageIds = new Set(options.existingPageIds);
    const referencedPageIds: string[] = [];
    collectNavigationPageIds(validated.items, referencedPageIds);
    const missingPageId = referencedPageIds.find((pageId) => !knownPageIds.has(pageId));
    if (missingPageId) {
      throw new ValidationError(`Navigation references missing page "${missingPageId}".`, {
        entity: 'navigation-doc',
        rule: 'navigation-page-reference-must-exist',
        remediation: 'Create the referenced page first or remove the missing page reference from navigation.',
        metadata: { lang, pageId: missingPageId },
      });
    }
  }
  const required = new Set(options.requiredTopLevelGroupIds);
  if (required.size) {
    const availableGroupIds = collectTopLevelGroupIds(validated.items, lang);
    for (const groupId of required) {
      if (availableGroupIds.has(groupId)) {
        continue;
      }

      throw new ValidationError(`Navigation is missing required top-level group "${groupId}".`, {
        entity: 'navigation-doc',
        rule: 'navigation-top-level-group-must-exist',
        remediation:
          'Create the referenced top-level section or folder, or update site.navigation.topNav to reference an existing group id.',
        metadata: { lang, groupId },
      });
    }
  }
  await writeJsonAtomic(repository.port, navigationFile(repository, lang), validated);
  return validated;
}

// A live preview may rescan the same directory many times per request.
// Deduplicate terminal output only. Never cache page data or suppress Studio diagnostics.
const warnedPageFiles = new Map<string, string>();

function warnInvalidPage(path: string, lang: DocsLang, file: string, reason: string) {
  if (warnedPageFiles.get(path) === reason) return;
  if (warnedPageFiles.size >= 256) {
    const oldest = warnedPageFiles.keys().next().value;
    if (oldest) warnedPageFiles.delete(oldest);
  }
  warnedPageFiles.set(path, reason);
  console.warn(`Skipping pages/${lang}/${file} (${reason}).`);
}

export async function listPages<TContent = unknown>(
  repository: DocsRepository,
  lang: DocsLang,
  options: PageDocValidationOptions & {
    onInvalidPage?: (file: string, reason: 'json' | 'metadata') => void;
  } = {},
): Promise<PageDoc<TContent>[]> {
  let entries: string[] = [];
  try {
    entries = await repository.port.readDir(pagesDir(repository, lang));
  } catch (error) {
    if (isMissingFileError(error)) return [];
    throw error;
  }

  const pages: PageDoc<TContent>[] = [];
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue;

    const path = joinPosix(pagesDir(repository, lang), entry);
    let text: string;
    try {
      text = await repository.port.readText(path);
    } catch (error) {
      if (isMissingFileError(error)) continue;
      throw error;
    }

    // A file with no trustworthy metadata cannot be published. Keep it
    // untouched, report the filename locally and continue with its siblings.
    let page: PageDoc<TContent>;
    try {
      page = validatePageDoc<TContent>(JSON.parse(text));
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof ValidationError)) throw error;
      const reason = error instanceof SyntaxError ? 'json' : 'metadata';
      if (options.onInvalidPage) options.onInvalidPage(entry, reason);
      else warnInvalidPage(path, lang, entry, `invalid ${reason}`);
      continue;
    }
    if (page.lang !== lang || entry !== page.id + '.json') {
      if (options.onInvalidPage) options.onInvalidPage(entry, 'metadata');
      else warnInvalidPage(path, lang, entry, 'id or language mismatch');
      continue;
    }
    warnedPageFiles.delete(path);
    options.validateContent?.(page.content);
    pages.push(page);
  }

  pages.sort((left, right) => left.slug.localeCompare(right.slug));
  return pages;
}

export async function loadPage<TContent = unknown>(
  repository: DocsRepository,
  lang: DocsLang,
  pageId: string,
  options: PageDocValidationOptions = {},
): Promise<PageDoc<TContent> | null> {
  assertValidPageId(pageId);

  try {
    const page = validatePageDoc<TContent>(
      await readJson<unknown>(
        repository.port,
        joinPosix(pagesDir(repository, lang), `${pageId}.json`),
      ),
      options,
    );
    if (page.lang !== lang || page.id !== pageId) {
      throw new ValidationError(`Page "${pageId}" does not match its file or language.`, {
        entity: 'page-doc', rule: 'page-file-matches-id-and-language',
        remediation: 'Check the page id and language against the source path.',
      });
    }
    return page;
  } catch (error: unknown) {
    if (isMissingFileError(error)) {
      return null;
    }

    throw error;
  }
}

// Ignore property ordering when a desktop or HTTP round trip rebuilds the
// same JSON object. The order of blocks, children and marks is significant.
function reviewJson(value: unknown) {
  return JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item);
}

function reviewedFieldsChanged(page: PageDoc, stored: PageDoc) {
  return page.title !== stored.title || page.slug !== stored.slug ||
    page.description !== stored.description || page.template !== stored.template ||
    // Both inputs have passed validatePageDoc. Empty SEO and absent SEO
    // both fall back to metadata, but a non-empty override is public copy.
    reviewJson(page.seo ?? {}) !== reviewJson(stored.seo ?? {}) ||
    reviewJson(page.metadata) !== reviewJson(stored.metadata) ||
    reviewJson(page.content) !== reviewJson(stored.content) ||
    hasFreshLegacyBody(page, stored) ||
    (stored.content === null && legacyInput(page.render) !== legacyInput(stored.render));
}

// Shared by batch preflight and the final filesystem write. A full-page PUT
// from an older client may omit review metadata. Omission cannot remove a gate.
export function enforcePageReview<TContent>(
  page: PageDoc<TContent>,
  stored?: PageDoc<TContent>,
): PageDoc<TContent> {
  if (stored?.review?.required) {
    const previous = stored.review;
    const review = page.review ?? previous;
    if (!page.review) page = { ...page, review };
    // A new explicit approval may accompany an edit. A copied timestamp
    // covers only the previous revision. Tags and derived renders are exempt.
    if (review.required && review.approvedAt && previous.approvedAt &&
        Date.parse(review.approvedAt) === Date.parse(previous.approvedAt) &&
        reviewedFieldsChanged(page, stored)) {
      const { approvedAt: _approvedAt, ...pending } = review;
      page = { ...page, review: pending };
    }
  }

  if (page.status === 'published' && !isPageApprovedForPublication(page)) {
    throw new ValidationError('Page review must be explicitly approved before publication.', {
      entity: 'page-doc',
      rule: 'page-review-must-be-approved-before-publication',
      remediation: 'Use the explicit approve-for-publication action on reviewed imported or AI-generated content before setting status to published.',
      metadata: {
        pageId: page.id,
        lang: page.lang,
        reviewRequired: page.review?.required ?? false,
        approvedAt: page.review?.approvedAt ?? null,
      },
    });
  }

  return page;
}

export async function savePage<TContent = unknown>(
  repository: DocsRepository,
  lang: DocsLang,
  page: PageDoc<TContent>,
  options: PageDocValidationOptions = {},
): Promise<PageDoc<TContent>> {
  const validatedPage = validatePageDoc<TContent>(page, options);

  if (validatedPage.lang !== lang) {
    throw new ValidationError(`Page language "${validatedPage.lang}" does not match requested language "${lang}".`, {
      entity: 'page-doc',
      rule: 'page-language-matches-target-language',
      remediation: 'Save the page under the same language as its page.lang field.',
      metadata: { pageId: validatedPage.id, pageLang: validatedPage.lang, targetLang: lang },
    });
  }

  assertValidPageId(validatedPage.id);

  const slug = normalizeSlug(validatedPage.slug);
  if (!slug) {
    throw new ValidationError('Page slug is required.', {
      entity: 'page-doc',
      rule: 'page-slug-required',
      remediation: 'Provide a non-empty slug before saving the page.',
      metadata: { pageId: validatedPage.id },
    });
  }

  // Only the target body must pass the caller's editor validation. Unrelated
  // legacy or damaged bodies still reserve their slugs.
  const existingPages = await listPages<TContent>(repository, lang, {
    onInvalidPage(file, reason) {
      if (file === `${validatedPage.id}.json`) {
        throw new ValidationError(`Cannot overwrite ${file} (invalid ${reason}).`, {
          entity: 'page-doc', rule: 'page-target-must-be-readable',
          remediation: 'Repair the original page file before saving.',
        });
      }
    },
  });
  const stored = existingPages.find((candidate) => candidate.id === validatedPage.id);
  const normalizedPage = enforcePageReview({
    ...validatedPage,
    slug,
    content: normalizePersistedPageContent(validatedPage, stored),
  }, stored);

  const duplicate = findDuplicateSlug(existingPages, normalizedPage.slug, normalizedPage.id);
  if (duplicate) {
    throw new ValidationError(`Duplicate slug "${normalizedPage.slug}" detected.`, {
      entity: 'page-doc',
      rule: 'page-slug-unique-per-language',
      remediation: 'Choose a unique slug for the page within the same language.',
      metadata: {
        pageId: normalizedPage.id,
        duplicatePageId: duplicate.id,
        slug: normalizedPage.slug,
        lang,
      },
    });
  }

  await writeJsonAtomic(
    repository.port,
    joinPosix(pagesDir(repository, lang), `${normalizedPage.id}.json`),
    normalizedPage,
  );

  return normalizedPage;
}

export async function findPageBySlug<TContent = unknown>(
  repository: DocsRepository,
  lang: DocsLang,
  slug: string,
  options: PageDocValidationOptions = {},
): Promise<PageDoc<TContent> | null> {
  const normalizedSlug = normalizeSlug(slug);
  const pages = await listPages<TContent>(repository, lang, options);
  return pages.find((page) => page.slug === normalizedSlug) ?? null;
}

export async function deletePage(
  repository: DocsRepository,
  lang: DocsLang,
  pageId: string,
): Promise<DeletePageResult> {
  const page = await loadPage(repository, lang, pageId);
  if (!page) {
    throw new ValidationError(`Page "${pageId}" not found.`, {
      entity: 'page-doc',
      rule: 'page-delete-target-must-exist',
      remediation: 'Delete an existing page or refresh the page list before retrying.',
      metadata: { lang, pageId },
    });
  }

  // A malformed tree or a failed write must never turn a rejected delete
  // into a lost page. This operation removes only matching page references.
  const { port } = repository;
  const navFile = navigationFile(repository, lang);
  const original = await port.readText(navFile).catch((error: unknown) => {
    if (isMissingFileError(error)) return null;
    throw error;
  });
  const navigation = original === null
    ? { version: 1 as const, items: [] }
    : validateNavigationDoc(JSON.parse(original), { readLegacy: true });
  const cleaned = removePageReferences(navigation.items, pageId);
  let written: string | undefined;
  if (cleaned.removed > 0) {
    const next = { ...navigation, items: cleaned.items };
    written = JSON.stringify(next, null, 2) + '\n';
    await port.writeFileAtomic(navFile, written);
  }
  try {
    await port.remove(joinPosix(pagesDir(repository, lang), `${pageId}.json`));
  } catch (error) {
    // Restore the original bytes, but never overwrite a newer navigation edit.
    if (written !== undefined && original !== null && await port.readText(navFile) === written) {
      await port.writeFileAtomic(navFile, original);
    }
    throw error;
  }

  return {
    pageId,
    lang,
    removedNavigationRefs: cleaned.removed,
  };
}
