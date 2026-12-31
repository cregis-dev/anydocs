import type {
  CalloutBlock,
  DocBlock,
  DocContentV1,
  InlineNode,
  ListBlock,
  ListItem,
  TextMark,
} from '../types/content.ts';
import type { PageRender } from '../types/docs.ts';

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function renderTextMarks(text: string, marks: TextMark[] | undefined): string {
  if (!marks || marks.length === 0) {
    return text;
  }

  return marks.reduce((current, mark) => {
    switch (mark) {
      case 'bold':
        return `**${current}**`;
      case 'italic':
        return `*${current}*`;
      case 'underline':
        return `<u>${current}</u>`;
      case 'strike':
        return `~~${current}~~`;
      case 'code':
        return `\`${current}\``;
      default:
        return current;
    }
  }, text);
}

const tableTags = { bold: 'strong', italic: 'em', underline: 'u', strike: 'del' } as const;

function renderTableLeaf(text: string, marks: TextMark[] = [], adjacent = false) {
  const flags = marks.filter((mark) => mark !== 'code');
  // CommonMark delimiters can join adjacent runs or be literal next to
  // punctuation/whitespace. Use exact, attribute-free pairs only there.
  const wrap = (value: string) => adjacent || /^\s|\s$/.test(text)
    ? flags.reduce((body, mark) => `<${tableTags[mark]}>${body}</${tableTags[mark]}>`, value)
    : renderTextMarks(value, flags);
  if (!marks.includes('code')) {
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/\\(?!\\*\|)|[`*_~\[\]]/g, '\\$&').replace(/\r\n?|\n/g, '<br>');
    // Table parsing strips unprotected edge whitespace before inline parsing.
    return wrap(escaped.replace(/^[ \t]+|[ \t]+$/g, spaces =>
      spaces.replace(/ /g, '&#32;').replace(/\t/g, '&#9;')));
  }

  // A GFM code span has no newline escape. Close it for each actual break,
  // choosing a delimiter longer than any backtick run in that line.
  const lines = text.replace(/\r\n?/g, '\n');
  const body = lines.replace(/^\n+|\n+$/g, '');
  const start = lines.indexOf(body);
  const leading = '<code><br></code>'.repeat(start);
  const trailing = '<code><br></code>'.repeat(lines.length - start - body.length);
  const code = leading + body.split('\n').map((line) => {
    if (!line) return '';
    const longest = (line.match(/`+/g) ?? []).reduce((n, part) => Math.max(n, part.length), 0);
    const delimiter = '`'.repeat(longest + 1);
    const pad = /^`|`$/.test(line) || (/^ .* $/.test(line) && /[^ ]/.test(line)) ? ' ' : '';
    return delimiter + pad + line.replace(/&(?=amp;|lt;|#10;)/g, '&amp;') + pad + delimiter;
  }).join('<br>') + trailing;
  return wrap(code);
}

function tableRuns(nodes: InlineNode[]) {
  // Adjacent code spans share a delimiter. Plain text can also split a
  // backslash run from its pipe. Escape each continuous run just once.
  const bareCode = (marks?: TextMark[]) => marks?.length === 1 && marks[0] === 'code';
  const runs: InlineNode[] = [];
  for (const node of nodes) {
    const previous = runs.at(-1);
    if (node.type === 'text' && previous?.type === 'text' &&
        ((!node.marks?.length && !previous.marks?.length) ||
         (bareCode(node.marks) && bareCode(previous.marks)))) {
      runs[runs.length - 1] = { ...previous, text: previous.text + node.text };
    } else {
      runs.push(node);
    }
  }
  return runs;
}

function inlineToMarkdown(nodes: InlineNode[], tableCell = false): string {
  const runs = tableCell ? tableRuns(nodes) : nodes;
  return runs
    .map((node) => {
      if (node.type === 'text') {
        return tableCell ? renderTableLeaf(node.text, node.marks, runs.length > 1) : renderTextMarks(node.text, node.marks);
      }

      const label = inlineToMarkdown(node.children, tableCell);
      if (!tableCell) return `[${label}](${node.href})`;
      // Preserve whitespace, parentheses and entity-like text in table links.
      const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r\n?|\n/g, '&#10;');
      const href = escape(node.href);
      const destination = /[\s()]/.test(href) ? '<' + href + '>' : href;
      const title = node.title ? ` "${escape(node.title)}"` : '';
      return `[${label}](${destination}${title})`;
    })
    .join('');
}

function inlineToPlainText(nodes: InlineNode[]): string {
  return collapseWhitespace(
    nodes
      .map((node) => {
        if (node.type === 'text') {
          return node.text;
        }

        return inlineToPlainText(node.children);
      })
      .join(''),
  );
}

function renderListItemMarkdown(item: ListItem, style: ListBlock['style'], index: number, depth: number): string {
  const indent = '  '.repeat(depth);
  const prefix =
    style === 'bulleted'
      ? '-'
      : style === 'numbered'
        ? `${index + 1}.`
        : `- [${item.checked ? 'x' : ' '}]`;
  const current = `${indent}${prefix} ${inlineToMarkdown(item.children)}`.trimEnd();
  const nested = item.items?.map((child, childIndex) => renderListItemMarkdown(child, style, childIndex, depth + 1)) ?? [];
  return [current, ...nested].filter(Boolean).join('\n');
}

function renderListMarkdown(block: ListBlock): string {
  return block.items.map((item, index) => renderListItemMarkdown(item, block.style, index, 0)).join('\n');
}

function renderListPlainText(items: ListItem[]): string {
  return items
    .flatMap((item) => [inlineToPlainText(item.children), ...(item.items ? [renderListPlainText(item.items)] : [])])
    .filter(Boolean)
    .join('\n');
}

function renderCalloutText(block: CalloutBlock): string {
  return [block.title?.trim(), inlineToPlainText(block.children)].filter(Boolean).join(': ');
}

function renderTableMarkdown(block: Extract<DocBlock, { type: 'table' }>): string {
  if (block.rows.length === 0) {
    return '| |\n| --- |\n| |';
  }

  // GFM table cells must stay on one physical line, including marked text and link labels.
  const rows = block.rows.map((row) => row.cells.map((cell) =>
    inlineToMarkdown(cell.children, true).replace(/\\+|\|/g, (part, offset, value) =>
      part === '|' ? '\\|' : value[offset + part.length] === '|' ? part + part : part,
    ),
  ));
  const header = rows[0] ?? [''];
  const separator = header.map(() => '---');
  const body = rows.slice(1);

  return [
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

function renderTablePlainText(block: Extract<DocBlock, { type: 'table' }>): string {
  return block.rows
    .map((row) => row.cells.map((cell) => inlineToPlainText(cell.children)).join(' '))
    .filter(Boolean)
    .join('\n');
}

function renderBlockMarkdown(block: DocBlock): string {
  switch (block.type) {
    case 'paragraph':
      return inlineToMarkdown(block.children);
    case 'heading':
      return `${'#'.repeat(block.level)} ${inlineToMarkdown(block.children)}`.trim();
    case 'list':
      return renderListMarkdown(block);
    case 'codeBlock':
      return `\`\`\`${block.language ?? ''}\n${block.code}\n\`\`\``;
    case 'codeGroup':
      return block.items
        .map((item) => {
          const heading = item.title ? `#### ${item.title}\n\n` : '';
          return `${heading}\`\`\`${item.language ?? ''}\n${item.code}\n\`\`\``;
        })
        .join('\n\n');
    case 'blockquote':
      return inlineToPlainText(block.children)
        .split('\n')
        .filter(Boolean)
        .map((line) => `> ${line}`)
        .join('\n');
    case 'callout': {
      const text = renderCalloutText(block);
      return text ? `> ${text}` : '>';
    }
    case 'table':
      return renderTableMarkdown(block);
    case 'image':
      return `![${block.alt ?? ''}](${block.src})`;
    case 'divider':
      return '---';
    case 'mermaid':
      return `\`\`\`mermaid\n${block.code}\n\`\`\``;
    default:
      return '';
  }
}

export function renderBlockPlainText(block: DocBlock): string {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'blockquote':
      return inlineToPlainText(block.children);
    case 'list':
      return renderListPlainText(block.items);
    case 'codeBlock':
      return collapseWhitespace(block.code);
    case 'codeGroup':
      return block.items.map((item) => collapseWhitespace(item.code)).filter(Boolean).join('\n\n');
    case 'callout':
      return renderCalloutText(block);
    case 'table':
      return renderTablePlainText(block);
    case 'image':
      return [block.alt, block.title, block.caption ? inlineToPlainText(block.caption) : undefined]
        .filter(Boolean)
        .join(' ')
        .trim();
    case 'divider':
      return '';
    case 'mermaid':
      return collapseWhitespace(block.code);
    default:
      return '';
  }
}

export function renderDocContent(content: DocContentV1): PageRender {
  const markdown = content.blocks.map(renderBlockMarkdown).map((value) => value.trim()).filter(Boolean).join('\n\n');
  const plainText = content.blocks.map(renderBlockPlainText).map((value) => value.trim()).filter(Boolean).join('\n\n');
  return { markdown, plainText };
}
