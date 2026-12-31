import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { createHeadingIdGenerator, markdownHeadingText } from './heading-ids.ts';
import { decodeTableCode } from './reader-table.ts';

const SUPPORTED_HTML_ATTRIBUTES = new Set(['alt', 'src', 'title']);

function isHtmlAttributeNameChar(char: string | undefined) {
  return char !== undefined && /[A-Za-z0-9_:-]/.test(char);
}

function getAttributeValue(source: string, name: string) {
  const attributeName = name.trim().toLowerCase();
  if (!SUPPORTED_HTML_ATTRIBUTES.has(attributeName)) {
    return '';
  }

  const lowerSource = source.toLowerCase();

  for (let index = 0; index < source.length; index += 1) {
    if (!lowerSource.startsWith(attributeName, index)) {
      continue;
    }

    if (isHtmlAttributeNameChar(source[index - 1])) {
      continue;
    }

    let cursor = index + attributeName.length;
    while (/\s/.test(source[cursor] ?? '')) {
      cursor += 1;
    }

    if (source[cursor] !== '=') {
      continue;
    }

    cursor += 1;
    while (/\s/.test(source[cursor] ?? '')) {
      cursor += 1;
    }

    if (source[cursor] !== '"') {
      continue;
    }

    const valueStart = cursor + 1;
    const valueEnd = source.indexOf('"', valueStart);
    if (valueEnd < 0) {
      return '';
    }

    return source.slice(valueStart, valueEnd).trim();
  }

  return '';
}

function collapseWhitespace(value: string) {
  return value.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

function quoteBlock(content: string) {
  const lines = content
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return '';
  }

  return lines.map((line) => `> ${line}`).join('\n');
}

function imageTagToMarkdown(tag: string) {
  const src = getAttributeValue(tag, 'src');
  if (!src) {
    return '';
  }

  const alt = getAttributeValue(tag, 'alt').replace(/\]/g, '\\]');
  return `![${alt}](${src})`;
}

function normalizeCardGroups(md: string) {
  return md.replace(/<CardGroup\b[^>]*>([\s\S]*?)<\/CardGroup>/gi, (_group, content: string) => {
    const cards = [...content.matchAll(/<Card\b([^>]*)>([\s\S]*?)<\/Card>/gi)];
    if (cards.length === 0) {
      return '';
    }

    return cards
      .map((match) => {
        const title = getAttributeValue(match[1] ?? '', 'title');
        const body = collapseWhitespace(match[2] ?? '');
        if (!title && !body) {
          return null;
        }

        if (!title) {
          return `- ${body}`;
        }

        return body ? `- **${title}**: ${body}` : `- **${title}**`;
      })
      .filter((value): value is string => Boolean(value))
      .join('\n');
  });
}

function normalizeInfoBlocks(md: string) {
  return md.replace(/<Info>\s*([\s\S]*?)\s*<\/Info>/gi, (_info, content: string) => {
    const quoted = quoteBlock(content);
    return quoted ? `\n${quoted}\n` : '';
  });
}

function normalizeHtmlImages(md: string) {
  return md
    .replace(/<p\b[^>]*>\s*(<img\b[\s\S]*?\/?>)\s*<\/p>/gi, (_paragraph, imageTag: string) => {
      const imageMarkdown = imageTagToMarkdown(imageTag);
      return imageMarkdown ? `\n${imageMarkdown}\n` : '\n';
    })
    .replace(/<img\b[\s\S]*?\/?>/gi, (imageTag) => imageTagToMarkdown(imageTag))
    .replace(/<\/?p\b[^>]*>/gi, '\n');
}

function parseGfm(markdown: string) {
  return fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

function visitTableCode(
  tree: ReturnType<typeof fromMarkdown>,
  visit: (code: Extract<MarkdownNode, { type: 'inlineCode' }>) => void,
) {
  function walk(node: MarkdownNode, inCell: boolean) {
    if (inCell && node.type === 'inlineCode') visit(node);
    if ('children' in node) {
      for (const child of node.children) walk(child, inCell || node.type === 'tableCell');
    }
  }
  for (const child of tree.children) walk(child, false);
}

export function normalizeMarkdownForRendering(md: string) {
  const source = String(md ?? '').replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
  let input = source;
  let marker = '\uE000';
  // Protect literal tags at GFM code offsets. Process the whole document
  // together so enclosing Info and CardGroup tags still have their pairs.
  if (source.includes('|') && source.includes('`') && /<\/?(?:[A-Z]|img\b|p\b)/.test(source)) {
    let suffix = 0;
    while (source.includes(marker)) marker = '\uE000' + ++suffix + '\uE001';
    let cursor = 0;
    let masked = '';
    visitTableCode(parseGfm(source), ({ position, value }) => {
      const start = position?.start.offset;
      const end = position?.end.offset;
      if (start == null || end == null || !value.includes('<')) return;
      masked += source.slice(cursor, start) + source.slice(start, end).replace(/</g, marker);
      cursor = end;
    });
    if (cursor) input = masked + source.slice(cursor);
  }
  const normalized = normalizeHtmlImages(normalizeInfoBlocks(normalizeCardGroups(input)))
    .replace(/<\/?[A-Z][A-Za-z0-9-]*\b[^>]*>/g, (tag) => /^<br\s*\/?>$/i.test(tag) ? tag : '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return input === source ? normalized : normalized.split(marker).join('<');
}

export function parseReaderMarkdown(markdown: string): ReturnType<typeof fromMarkdown> {
  const tree = parseGfm(markdown);
  if (markdown.includes('|') && markdown.includes('`')) {
    visitTableCode(tree, code => { code.value = decodeTableCode(code.value); });
  }
  return tree;
}

function stripLeadingTitleHeading(markdown: string, title: string): string {
  const lines = markdown.split('\n');
  let index = 0;

  while (index < lines.length && lines[index]?.trim() === '') {
    index += 1;
  }

  const firstLine = lines[index]?.trim();
  if (!firstLine) {
    return markdown;
  }

  const expectedHeading = `# ${title.trim()}`;
  if (firstLine !== expectedHeading) {
    return markdown;
  }

  index += 1;
  while (index < lines.length && lines[index]?.trim() === '') {
    index += 1;
  }

  return lines.slice(index).join('\n');
}

export function readerPageMarkdown(markdown: string, title: string) {
  return normalizeMarkdownForRendering(stripLeadingTitleHeading(markdown, title));
}

type MarkdownHeading = { depth: number; title: string; id: string; start: number; end: number };
type MarkdownNode = ReturnType<typeof fromMarkdown>['children'][number];

function visibleText(node: MarkdownNode): string {
  if (node.type === 'image' || node.type === 'imageReference') return node.alt ?? '';
  if (node.type === 'break' || (node.type === 'html' && /^<br\s*\/?>$/i.test(node.value))) return ' ';
  if (node.type === 'html') return '';
  if ('value' in node) return node.value;
  if (!('children' in node)) return '';
  const separator = node.type === 'table' || node.type === 'tableRow' ? ' ' : '';
  return node.children.map(visibleText).join(separator);
}

// Read the same GFM tree as ReactMarkdown. A code block is searchable text
// in its containing section, never a new heading or an HTML fragment.
export function readerMarkdownParts(markdown: string): Array<MarkdownHeading | { text: string }> {
  const nextId = createHeadingIdGenerator();
  const parts: Array<MarkdownHeading | { text: string }> = [];
  function visit(node: MarkdownNode) {
    if (node.type === 'heading' && node.position) {
      // Existing URLs include the historical raw tag spelling. Use the
      // visible heading for search/TOC without changing the fragment.
      const legacyTitle = markdownHeadingText(node).replace(/`/g, '').trim();
      const title = visibleText(node).replace(/\s+/g, ' ').trim();
      const { depth, position } = node;
      const id = depth >= 2 && depth <= 4 ? nextId(legacyTitle) : '';
      parts.push({ depth, title, id, start: position.start.offset!, end: position.end.offset! });
    } else if (node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote' ||
               node.type === 'footnoteDefinition') {
      node.children.forEach(visit);
    } else {
      const text = visibleText(node).trim();
      if (text) parts.push({ text });
    }
  }
  parseReaderMarkdown(markdown).children.forEach(visit);
  return parts;
}

export function readerMarkdownHeadings(markdown: string) {
  return readerMarkdownParts(markdown).filter((part): part is MarkdownHeading => 'depth' in part);
}
