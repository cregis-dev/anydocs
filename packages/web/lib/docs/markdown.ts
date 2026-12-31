import { readerMarkdownHeadings } from '@anydocs/core';
import {
  createHeadingIdGenerator as createLocalHeadingIdGenerator,
  slugifyHeadingId as slugifyHeadingIdFromLocal,
} from './heading-ids.ts';

export type TocItem = {
  depth: number;
  title: string;
  id: string;
};

export function slugify(s: string) {
  return slugifyHeadingIdFromLocal(s);
}

export function createHeadingIdGenerator() {
  return createLocalHeadingIdGenerator();
}

export { normalizeMarkdownForRendering, readerPageMarkdown } from '@anydocs/core';

export function extractTocFromMarkdown(md: string): TocItem[] {
  return readerMarkdownHeadings(md)
    .filter((heading) => heading.id)
    .map(({ depth, title, id }) => ({ depth, title, id }));
}

export function injectHeadingIds(md: string) {
  let cursor = 0;
  let output = '';
  for (const { id, start, end } of readerMarkdownHeadings(md)) {
    if (!id) continue;
    const prefix = /^#{2,4}[ \t]+/.exec(md.slice(start, end))?.[0] ?? '';
    const at = start + prefix.length;
    output += md.slice(cursor, at) + `<a id="${id}"></a>`;
    cursor = at;
  }
  return output + md.slice(cursor);
}
