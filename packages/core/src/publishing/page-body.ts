import type { DocContentV1 } from '../types/content.ts';
import type { PageDoc } from '../types/docs.ts';
import { validateDocContentV1 } from '../utils/content-schema.ts';
import { yooptaToDocContent } from '../utils/doc-content-adapter.ts';

type PublishedBody =
  | { kind: 'document'; content: DocContentV1 }
  | { kind: 'markdown'; markdown: string; plainText?: string }
  | { kind: 'unavailable' };

// This adapts stored content only. Reader/build callers must check approval
// before using it. Studio may also open drafts through this function.
// Empty documents and empty Yoopta objects are intentional empty sources.
// Only the legacy null marker has no structural source on disk.
export function resolvePageBody({ content, render }: Pick<PageDoc, 'content' | 'render'>): PublishedBody {
  const text = typeof render?.plainText === 'string' ? render.plainText : '';
  const markdown = typeof render?.markdown === 'string' ? render.markdown : '';
  if (content == null) {
    if (markdown.trim()) return { kind: 'markdown', markdown, plainText: text || undefined };
    // Keep literal plain text out of the Markdown parser.
    return {
      kind: 'document',
      content: { version: 1, blocks: text.trim() ? [
        { type: 'paragraph', children: [{ type: 'text', text }] },
      ] : [] },
    };
  }
  if (typeof content === 'object' && !Array.isArray(content) && !Object.keys(content).length &&
      (markdown.trim() || text.trim())) {
    // An empty stored object with an old snapshot has no recoverable blocks.
    return { kind: 'unavailable' };
  }
  if (validateDocContentV1(content).ok) {
    return { kind: 'document', content: content as DocContentV1 };
  }
  try {
    return { kind: 'document', content: yooptaToDocContent(content) };
  } catch {
    // A damaged structured body cannot be replaced by a possibly stale snapshot.
    return { kind: 'unavailable' };
  }
}

export { resolvePageBody as resolvePublishedBody };
