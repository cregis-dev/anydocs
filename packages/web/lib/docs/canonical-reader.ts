import type { DocContentV1, PageDoc, ProjectConfig } from '@anydocs/core';
import { filterPublicPageMetadata, findResolvedProjectPageTemplate, headingText, isPageApprovedForPublication, normalizeDocContent, resolvePublishedBody, validateDocContentV1 } from '@anydocs/core';

import { createHeadingIdGenerator, type TocItem } from './markdown.ts';

// Custom template fields use the same allowlist as search and MCP. Unknown
// templates cannot prove visibility. Untemplated/built-in pages still need
// their legacy SEO and API metadata during server rendering.
export function projectReaderMetadata(page: PageDoc, config: ProjectConfig): PageDoc {
  if (!page.metadata || !page.template || findResolvedProjectPageTemplate(config, page.template)?.builtIn) {
    return page;
  }
  return { ...page, metadata: filterPublicPageMetadata(page, config) };
}

// Use the same one-way adaptation as the build, only after approval.
// The reader never mounts a legacy renderer or writes pages back to disk.
export function getApprovedReaderPage(page: PageDoc | null): PageDoc | null {
  if (!page || !isPageApprovedForPublication(page)) return null;
  const body = resolvePublishedBody(page);
  if (body.kind === 'markdown') return page;
  return { ...page, content: body.kind === 'document' ? body.content : page.content, render: undefined };
}

export function getRenderableDocContent(content: unknown, title: string): DocContentV1 | null {
  const canonical = validateDocContentV1(content);
  let nextContent: DocContentV1 | null = canonical.ok ? (content as DocContentV1) : null;

  if (!nextContent) {
    return null;
  }

  // Canonical content can still come from older imports with adjacent list
  // blocks split per item; normalize before rendering.
  nextContent = normalizeDocContent(nextContent);

  const normalizedTitle = title.trim();
  const blocks = [...nextContent.blocks];
  const [firstBlock] = blocks;

  if (
    firstBlock?.type === 'heading' &&
    firstBlock.level === 1 &&
    headingText(firstBlock.children) === normalizedTitle
  ) {
    blocks.shift();
  }

  // Empty canonical bodies (including a duplicate title alone) are not legacy pages.
  return {
    version: 1,
    blocks,
  };
}

export function extractTocFromDocContent(content: DocContentV1 | null): TocItem[] {
  if (!content) {
    return [];
  }

  const nextHeadingId = createHeadingIdGenerator();

  return content.blocks
    .filter(
      (block): block is Extract<DocContentV1['blocks'][number], { type: 'heading' }> =>
        // Allocate ids in the same order as CanonicalDocView, including non-TOC h1s.
        block.type === 'heading',
    )
    .map((block) => {
      const title = headingText(block.children);
      return {
        depth: block.level,
        title,
        id: nextHeadingId(title),
      };
    })
    .filter((item) => item.depth >= 2 && item.title && item.id);
}
