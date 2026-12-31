import { ValidationError } from '../errors/validation-error.ts';
import { validatePageDoc } from '../schemas/docs-schema.ts';
import { resolvePageBody } from '../publishing/page-body.ts';
import type { DocContentV1 } from '../types/content.ts';
import type { DocsLang, PageDoc } from '../types/docs.ts';
import { validateDocContentV1 } from '../utils/content-schema.ts';
import { docContentToYoopta, yooptaToDocContent } from '../utils/doc-content-adapter.ts';
import { createMarkdownYooptaContent } from '../utils/markdown-content.ts';
import { hasFreshLegacyBody, listPages, loadPage, savePage, type DocsRepository } from './docs-repository.ts';

export type PageReadIssue = {
  file: string;
  reason: 'json' | 'metadata' | 'content';
  pageId?: string;
};

function unreadable(pageId: string) {
  return new ValidationError(`Cannot edit page "${pageId}" because its content is unavailable.`, {
    entity: 'page-content', rule: 'page-content-must-be-readable',
    remediation: 'Repair the source file before editing the page.',
    metadata: { pageId },
  });
}

export function toEditablePage(page: PageDoc): PageDoc<DocContentV1> {
  const body = resolvePageBody(page);
  if (body.kind === 'unavailable') throw unreadable(page.id);
  if (body.kind === 'document') return { ...page, content: body.content };
  try {
    return { ...page, content: yooptaToDocContent(createMarkdownYooptaContent(body.markdown)) };
  } catch {
    throw unreadable(page.id);
  }
}

// A failed conversion is never represented as an editable blank page. Keep
// its reference available to navigation validation without handing the editor
// an empty replacement that could be auto-saved, copied or approved.
export async function listEditablePages(repository: DocsRepository, lang: DocsLang) {
  const issues: PageReadIssue[] = [];
  const stored = await listPages(repository, lang, {
    onInvalidPage: (file, reason) => issues.push({ file, reason }),
  });
  const pages: PageDoc<DocContentV1>[] = [];
  for (const page of stored) {
    try {
      pages.push(toEditablePage(page));
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      issues.push({ pageId: page.id, file: page.id + '.json', reason: 'content' });
    }
  }
  return { pages, ...(issues.length ? { issues } : {}) };
}

export async function saveEditablePage(
  repository: DocsRepository,
  lang: DocsLang,
  page: PageDoc,
  options: { yooptaTransport?: boolean } = {},
): Promise<PageDoc<DocContentV1>> {
  // Reject partial PUTs before the legacy reader can interpret a stale render as a body.
  validatePageDoc(page);
  const stored = await loadPage(repository, lang, page.id);
  const freshLegacyBody = hasFreshLegacyBody(page, stored ?? undefined);
  if (stored) {
    const original = toEditablePage(stored);
    const projected = options.yooptaTransport ? docContentToYoopta(original.content) : original.content;
    if (!freshLegacyBody && JSON.stringify(projected) === JSON.stringify(page.content) &&
        (options.yooptaTransport || !validateDocContentV1(stored.content).ok)) {
      // Desktop HTTP still exchanges Yoopta, including {} for canonical
      // empty pages. Reversing this projection can discard source metadata.
      return toEditablePage(await savePage(repository, lang, {
        ...page, content: stored.content, render: stored.render,
      }));
    }
  }

  if (freshLegacyBody) {
    return toEditablePage(await savePage(repository, lang, page));
  }
  // Validate old Yoopta before writing. In particular, malformed structures
  // are never saved as a blank replacement or converted from the old cache.
  if (stored && page.content === null && stored.content !== null && page.render) throw unreadable(page.id);
  return savePage(repository, lang, toEditablePage(page));
}
