'use client';

import { createContext, isValidElement, useContext, type ComponentPropsWithoutRef } from 'react';
import ReactMarkdown, { defaultUrlTransform, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { contentLinkTargetProps } from '@/components/docs/content-link-target';
import { ReaderImage } from '@/components/docs/reader-image';
import { ReaderTable } from '@/components/docs/reader-table';
import { createHeadingIdGenerator, decodeTableCode, isDocumentDestination, markdownHeadingText, normalizeTableMarkup } from '@anydocs/core/reader';
import { cn } from '@/lib/utils';

function remarkDeduplicateHeadingIds() {
  return (tree: unknown) => {
    const nextHeadingId = createHeadingIdGenerator();

    const visit = (node: unknown, inCell = false) => {
      if (!node || typeof node !== 'object') {
        return;
      }

      if (inCell && 'type' in node && node.type === 'inlineCode' &&
          'value' in node && typeof node.value === 'string') {
        const value = decodeTableCode(node.value);
        node.value = value;
        // The default inlineCode handler folds line breaks into spaces.
        // Preserve legacy code breaks as text, never as raw HTML.
        if (value.includes('\n')) {
          Object.assign(node, { data: { hChildren: [{ type: 'text', value }] } });
        }
        return;
      }

      // Defer break handling until after GFM has parsed rows and code spans.
      // Raw HTML is never enabled.
      if ('type' in node && node.type === 'html' && 'value' in node &&
          typeof node.value === 'string' && /^<br\s*\/?>$/i.test(node.value)) {
        node.type = inCell ? 'text' : 'break';
        node.value = '\n';
        return;
      }

      const depth = 'depth' in node && typeof node.depth === 'number' ? node.depth : null;
      if ('type' in node && node.type === 'heading' && depth && depth >= 2 && depth <= 4) {
        const title = markdownHeadingText(node).replace(/`/g, '').trim();
        const id = nextHeadingId(title);
        if (id) {
          const data =
            'data' in node && node.data && typeof node.data === 'object'
              ? (node.data as Record<string, unknown>)
              : {};
          const hProperties =
            data.hProperties && typeof data.hProperties === 'object'
              ? (data.hProperties as Record<string, unknown>)
              : {};

          hProperties.id = id;
          data.hProperties = hProperties;
          (node as Record<string, unknown>).data = data;
        }
      }

      const insideTableCell = inCell || ('type' in node && node.type === 'tableCell');
      if ('children' in node && Array.isArray(node.children)) {
        const children = insideTableCell ? normalizeTableMarkup(node.children) : node.children;
        if (insideTableCell) node.children = children;
        for (const child of children) visit(child, insideTableCell);
      }
    };

    visit(tree);
  };
}

function withHeadingClass(tag: 'h2' | 'h3' | 'h4') {
  return function Heading({ className: extraClassName, ...props }: ComponentPropsWithoutRef<'h2'> & ExtraProps) {
    delete props.node;
    const className = ['scroll-mt-24', extraClassName].filter(Boolean).join(' ');
    if (tag === 'h2') return <h2 {...props} className={className} />;
    if (tag === 'h3') return <h3 {...props} className={className} />;
    return <h4 {...props} className={className} />;
  };
}

const InsideLink = createContext(false);

function MarkdownImage({ src, alt, title }: ComponentPropsWithoutRef<'img'> & ExtraProps) {
  const linked = useContext(InsideLink);
  if (!src || typeof src !== 'string') return alt ?? null;
  if (linked) {
    // Explicit links retain their own target. Never nest a button in a link.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt ?? ''} title={title} />;
  }
  return <ReaderImage inline src={src} alt={alt} title={title} />;
}

function MarkdownLink({ href, ...props }: ComponentPropsWithoutRef<'a'> & ExtraProps) {
  delete props.node;
  if (!isDocumentDestination(href)) return <span>{props.children}</span>;
  return <InsideLink.Provider value={true}><a {...props} href={href} {...contentLinkTargetProps(href)} /></InsideLink.Provider>;
}

function MarkdownParagraph({ children, ...props }: ComponentPropsWithoutRef<'p'> & ExtraProps) {
  delete props.node;
  // Standalone images retain the centered block layout.
  if (isValidElement<ComponentPropsWithoutRef<'img'>>(children) && children.type === MarkdownImage) {
    const { src, alt, title } = children.props;
    if (src && typeof src === 'string') return <ReaderImage src={src} alt={alt} title={title} />;
  }
  return <p {...props}>{children}</p>;
}

export function MarkdownView({ markdown, className }: { markdown: string; className?: string }) {
  return (
    <div
      className={cn(
        'docs-markdown-view prose prose-neutral max-w-none prose-headings:scroll-mt-24 prose-headings:font-bold prose-headings:tracking-[-0.025em] prose-headings:text-fd-foreground prose-h2:mb-4 prose-h2:mt-10 prose-h2:text-[30px] prose-h2:leading-[1.5] prose-h3:mb-3 prose-h3:mt-8 prose-h3:text-[20px] prose-h3:leading-[1.5] prose-h4:mb-3 prose-h4:mt-6 prose-h4:text-[16px] prose-h4:leading-7 prose-p:my-4 prose-p:pr-px prose-p:text-[16px] prose-p:leading-7 prose-p:text-[color:var(--docs-body-copy,var(--fd-muted-foreground))] prose-li:pr-px prose-li:text-[16px] prose-li:leading-7 prose-li:text-[color:var(--docs-body-copy,var(--fd-muted-foreground))] prose-strong:text-[color:var(--docs-body-copy,var(--fd-foreground))] prose-a:font-semibold prose-a:text-[color:var(--docs-link,var(--fd-primary))] prose-a:underline prose-a:decoration-[color:var(--docs-link-underline,var(--fd-primary))] prose-a:decoration-[1.5px] prose-a:underline-offset-4 hover:prose-a:text-[color:var(--docs-link-hover,var(--fd-primary))] hover:prose-a:decoration-current prose-code:rounded-md prose-code:bg-fd-muted prose-code:px-1.5 prose-code:py-0.5 prose-code:text-[0.875em] prose-code:text-fd-foreground prose-pre:overflow-x-auto prose-pre:rounded-2xl prose-pre:border prose-pre:border-fd-border prose-pre:bg-[#0f172a] prose-pre:p-4 prose-pre:text-[13px] prose-pre:leading-6 prose-pre:text-slate-100 prose-pre:shadow-sm prose-pre:[&_code]:whitespace-pre prose-pre:[&_code]:bg-transparent prose-pre:[&_code]:p-0 prose-pre:[&_code]:text-inherit prose-blockquote:border-l-[3px] prose-blockquote:border-fd-border prose-blockquote:text-[color:var(--docs-body-copy,var(--fd-muted-foreground))] prose-hr:border-fd-border',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkDeduplicateHeadingIds]}
        urlTransform={(url, key) => key === 'href' && isDocumentDestination(url) ? url : defaultUrlTransform(url)}
        components={{
          a: MarkdownLink,
          img: MarkdownImage,
          table: ReaderTable,
          p: MarkdownParagraph,
          h2: withHeadingClass('h2'),
          h3: withHeadingClass('h3'),
          h4: withHeadingClass('h4'),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
