import type { InlineNode } from '../types/content.ts';

export function headingText(nodes: InlineNode[]): string {
  return nodes.map((node) =>
    node.type === 'text' ? node.text : node.children.map((leaf) => leaf.text).join(''),
  ).join('').replace(/\s+/g, ' ').trim();
}

export function slugifyHeadingId(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u4e00-\u9fa5\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function createHeadingIdGenerator() {
  const seen = new Map<string, number>();

  return (title: string) => {
    const base = slugifyHeadingId(title);
    if (!base) {
      return '';
    }

    // Generated suffixes can also be literal headings (e.g. A, A, A-2).
    let count = (seen.get(base) ?? 0) + 1;
    let id = count === 1 ? base : `${base}-${count}`;
    while (seen.has(id)) id = `${base}-${++count}`;
    seen.set(base, count);
    seen.set(id, 1);
    return id;
  };
}

export function markdownHeadingText(node: unknown): string {
  if (!node || typeof node !== 'object') {
    return '';
  }

  const value = 'value' in node && typeof node.value === 'string' ? node.value : '';
  const children = 'children' in node && Array.isArray(node.children) ? node.children : [];
  return `${value}${children.map(markdownHeadingText).join('')}`;
}
