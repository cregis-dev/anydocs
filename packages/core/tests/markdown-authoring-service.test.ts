import assert from 'node:assert/strict';
import test from 'node:test';

import { convertMarkdownToPageContent } from '../src/services/markdown-authoring-service.ts';
import { parseReaderMarkdown, readerPageMarkdown, renderDocContent, validateDocContentV1 } from '../src/utils/index.ts';

test('convertMarkdownToPageContent preserves list, todo, and table blocks as canonical content', () => {
  const result = convertMarkdownToPageContent({
    inputMode: 'document',
    markdown: [
      '# Guide',
      '',
      '- bullet item',
      '',
      '1. first step',
      '',
      '- [ ] follow up item',
      '',
      '| Header | Value |',
      '| --- | --- |',
      '| Row | Data |',
    ].join('\n'),
  });

  assert.equal(result.title, 'Guide');
  assert.equal(validateDocContentV1(result.content).ok, true);
  assert.deepEqual(result.content.blocks.map((block) => block.type), [
    'heading',
    'list',
    'list',
    'list',
    'table',
  ]);
  assert.equal(result.warnings.some((warning) => warning.code === 'markdown-construct-review-required'), false);

  const todoBlock = result.content.blocks[3];
  assert.equal(todoBlock?.type, 'list');
  assert.equal(todoBlock?.style, 'todo');
  assert.equal(todoBlock?.items[0]?.checked, false);

  const tableBlock = result.content.blocks[4];
  assert.equal(tableBlock?.type, 'table');
  assert.deepEqual(
    tableBlock?.rows.map((row) =>
      row.cells.map((cell) => cell.children.map((entry) => ('text' in entry ? entry.text : '')).join('')),
    ),
    [
      ['Header', 'Value'],
      ['Row', 'Data'],
    ],
  );
});

test('convertMarkdownToPageContent preserves fenced code blocks and blockquotes as canonical content', () => {
  const result = convertMarkdownToPageContent({
    inputMode: 'document',
    markdown: [
      '# Guide',
      '',
      '> Review the draft before publishing.',
      '',
      '```bash',
      'pnpm --filter @anydocs/cli cli build examples/starter-docs',
      '```',
    ].join('\n'),
  });

  assert.equal(validateDocContentV1(result.content).ok, true);
  assert.deepEqual(result.content.blocks.map((block) => block.type), [
    'heading',
    'blockquote',
    'codeBlock',
  ]);

  const quoteBlock = result.content.blocks[1];
  assert.equal(quoteBlock?.type, 'blockquote');
  assert.deepEqual(quoteBlock?.children, [{ type: 'text', text: 'Review the draft before publishing.' }]);

  const codeBlock = result.content.blocks[2];
  assert.equal(codeBlock?.type, 'codeBlock');
  assert.equal(codeBlock?.language, 'bash');
  assert.equal(codeBlock?.code, 'pnpm --filter @anydocs/cli cli build examples/starter-docs');
});

test('convertMarkdownToPageContent groups contiguous list items into a single canonical list block', () => {
  const result = convertMarkdownToPageContent({
    inputMode: 'document',
    markdown: [
      '# Guide',
      '',
      '1. Open the project',
      '2. Update the welcome page',
      '3. Build the docs',
      '',
      '- verify the preview route',
      '- verify the search index',
    ].join('\n'),
  });

  assert.equal(validateDocContentV1(result.content).ok, true);
  assert.deepEqual(result.content.blocks.map((block) => block.type), ['heading', 'list', 'list']);

  const numberedList = result.content.blocks[1];
  assert.equal(numberedList?.type, 'list');
  assert.equal(numberedList?.style, 'numbered');
  assert.deepEqual(
    numberedList?.items.map((item) => item.children.map((entry) => ('text' in entry ? entry.text : '')).join('')),
    ['Open the project', 'Update the welcome page', 'Build the docs'],
  );

  const bulletList = result.content.blocks[2];
  assert.equal(bulletList?.type, 'list');
  assert.equal(bulletList?.style, 'bulleted');
  assert.deepEqual(
    bulletList?.items.map((item) => item.children.map((entry) => ('text' in entry ? entry.text : '')).join('')),
    ['verify the preview route', 'verify the search index'],
  );
});

test('convertMarkdownToPageContent preserves nested same-style list items', () => {
  const result = convertMarkdownToPageContent({
    inputMode: 'document',
    markdown: [
      '# Guide',
      '',
      '- Parent item',
      '  - Child item',
      '  - Second child',
      '- Next parent',
    ].join('\n'),
  });

  assert.equal(validateDocContentV1(result.content).ok, true);
  assert.deepEqual(result.content.blocks.map((block) => block.type), ['heading', 'list']);

  const listBlock = result.content.blocks[1];
  assert.equal(listBlock?.type, 'list');
  assert.equal(listBlock?.style, 'bulleted');
  assert.equal(listBlock?.items.length, 2);
  assert.deepEqual(
    listBlock?.items[0],
    {
      id: 'element-2-item-1',
      children: [{ type: 'text', text: 'Parent item' }],
      items: [
        { id: 'element-2-item-1-item-1', children: [{ type: 'text', text: 'Child item' }] },
        { id: 'element-2-item-1-item-2', children: [{ type: 'text', text: 'Second child' }] },
      ],
    },
  );
  assert.deepEqual(
    listBlock?.items[1],
    {
      id: 'element-2-item-2',
      children: [{ type: 'text', text: 'Next parent' }],
    },
  );
});

test('table cells round-trip explicit breaks, inline marks, links, code and escaped pipes', () => {
  const { content, render } = convertMarkdownToPageContent({
    markdown: [
      '| Protocols | Tokens |',
      '| --- | --- |',
      '| A\\|B | **ETH<br/>BTC**<BR>USDT<br /><br>[A<br>B](https://example.org/a) |',
      '| X | `<br>\\|literal` |',
    ].join('\n'),
  });
  const table = content.blocks[0];
  assert.equal(table.type, 'table');
  assert.equal(table.rows[1].cells.length, 2);
  assert.deepEqual(table.rows[1].cells[0].children, [{ type: 'text', text: 'A|B' }]);
  assert.deepEqual(table.rows[1].cells[1].children, [
    { type: 'text', text: 'ETH\nBTC', marks: ['bold'] },
    { type: 'text', text: '\nUSDT\n\n' },
    { type: 'link', href: 'https://example.org/a', children: [{ type: 'text', text: 'A\nB' }] },
  ]);
  assert.deepEqual(table.rows[2].cells[1].children, [{ type: 'text', text: '<br>|literal', marks: ['code'] }]);
  assert.equal(render.markdown!.split('\n').length, 4);
  assert.deepEqual(convertMarkdownToPageContent({ markdown: render.markdown! }).content, content);
});

test('short Markdown rows are padded without discarding extra cells from wider rows', () => {
  const { content } = convertMarkdownToPageContent({
    markdown: '| A | B |\n| --- | --- |\n| X\\|Y |\n| 1 | 2 | 3 |',
  });
  const table = content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows.map((row) => row.cells.length), [3, 3, 3]);
  assert.deepEqual(table.rows[1].cells[0].children, [{ type: 'text', text: 'X|Y' }]);
  assert.deepEqual(table.rows[1].cells[2].children, [{ type: 'text', text: '' }]);
  assert.deepEqual(table.rows[2].cells[2].children, [{ type: 'text', text: '3' }]);
});

test('exporting a multiline code leaf preserves literal break tags, backslashes and literal entities', () => {
  const children = [
    { type: 'text' as const, text: 'ETH<br> BTC\\| USD\n&lt;br> ' },
    { type: 'text' as const, text: 'A\nB<br>&#10;', marks: ['code' as const] },
  ];
  const { markdown } = renderDocContent({
    version: 1,
    blocks: [{ type: 'table', rows: [{ cells: [{ header: true, children }] }] }],
  });
  const { content } = convertMarkdownToPageContent({ markdown: markdown! });
  const table = content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells[0].children, children);
});

test('table GFM round-trips combined marks, formatted links and code lines without a literal newline entity', () => {
  const children: import('../src/types/content.ts').InlineNode[] = [
    { type: 'text', text: 'old', marks: ['strike'] },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'note', marks: ['underline'] },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'both', marks: ['bold', 'italic'] },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'a\nb', marks: ['code'] },
    { type: 'text', text: ' ' },
    { type: 'link', href: 'https://example.org/a(b)', children: [
      { type: 'text', text: 'USD|T\nETH', marks: ['bold', 'underline', 'strike'] },
    ] },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'x`y\n\n<code>', marks: ['bold', 'italic', 'underline', 'strike', 'code'] },
  ];
  const { markdown } = renderDocContent({
    version: 1,
    blocks: [{ type: 'table', rows: [{ cells: [{ header: true, children }] }] }],
  });
  assert.ok(markdown);
  assert.equal(markdown.split('\n').length, 2);
  assert.ok(markdown.includes('`a`<br>`b`'), markdown);
  const table = convertMarkdownToPageContent({ markdown }).content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells[0].children, children);
});

test('table imports decode legacy code breaks but never interpret arbitrary HTML as marks or links', () => {
  const { content } = convertMarkdownToPageContent({
    markdown: '| Legacy | Text |\n| --- | --- |\n| `a&#10;b<br>` | <u class="x">literal</u> <i>text</i> <u>unfinished |',
  });
  const table = content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[1].cells[0].children, [{ type: 'text', text: 'a\nb<br>', marks: ['code'] }]);
  assert.deepEqual(table.rows[1].cells[1].children, [
    { type: 'text', text: '<u class="x">literal</u> <i>text</i> <u>unfinished' },
  ]);
});

test('table links preserve titles and code-only edge breaks retain their marks', () => {
  const children: import('../src/types/content.ts').InlineNode[] = [
    { type: 'link', href: '../other unclosed(a?x=1&y=2', title: 'Tips "quoted" & <text>', children: [{ type: 'text', text: 'Help' }] },
    { type: 'text', text: ' label ' },
    { type: 'text', text: '\na', marks: ['code'] },
    { type: 'text', text: ' / ' },
    { type: 'text', text: 'b\n\n', marks: ['strike', 'code'] },
    { type: 'text', text: ' end ' },
    { type: 'text', text: '\n', marks: ['code'] },
  ];
  const { markdown } = renderDocContent({
    version: 1,
    blocks: [{ type: 'table', rows: [{ cells: [{ header: true, children }] }] }],
  });
  assert.ok(markdown);
  const table = convertMarkdownToPageContent({ markdown }).content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells[0].children, children);
});

test('all table mark combinations preserve text, literal markup and multiline content', () => {
  const flags = ['bold', 'italic', 'underline', 'strike', 'code'] as const;
  const cells = Array.from({ length: 32 }, (_, mask) => {
    const marks = flags.filter((_, i) => (1 << i) & mask);
    const text = 'ETH|USDC\nA\\|B <u>literal</u> `USD` **text**';
    return { header: true, children: [{ type: 'text' as const, text, ...(marks.length ? { marks } : {}) }] };
  });
  const { markdown } = renderDocContent({ version: 1, blocks: [{ type: 'table', rows: [{ cells }] }] });
  assert.ok(markdown);
  const table = convertMarkdownToPageContent({ markdown }).content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells.map((cell) => cell.children), cells.map((cell) => cell.children));
});

test('table code preserves literal backslashes before pipes exactly once in the Reader and import', () => {
  const values = Array.from({ length: 8 }, (_, n) => 'a' + '\\'.repeat(n) + '|b');
  values.push('`x``\\|y`', 'c:\\docs\\name', 'a\\|b\\\\|c|d', '<br> &lt; &#10; &amp;');
  const cells = values.map(value => ({ header: true, children: [
    { type: 'text' as const, text: value, marks: ['code' as const] },
  ] }));
  const { markdown } = renderDocContent({ version: 1, blocks: [{ type: 'table', rows: [{ cells }] }] });
  assert.ok(markdown);
  const parsed = parseReaderMarkdown(markdown).children[0];
  assert.equal(parsed.type, 'table');
  assert.deepEqual(parsed.children[0].children.map(cell => {
    const code = cell.children[0];
    assert.equal(code.type, 'inlineCode');
    return code.value;
  }), values);
  const table = convertMarkdownToPageContent({ markdown }).content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells.map(cell => cell.children), cells.map(cell => cell.children));
  const paragraph = parseReaderMarkdown('`a\\\\|b`').children[0];
  assert.equal(paragraph.type, 'paragraph');
  assert.deepEqual(paragraph.children.map(node => 'value' in node && node.value), ['a\\\\|b']);
});

test('table code next to ordinary text, markup and links survives Markdown reader preparation', () => {
  const children: import('../src/types/content.ts').InlineNode[] = [
    { type: 'text', text: '正文\\|（' },
    { type: 'text', text: 'a\\|b\n``\\\\|<Tag><img src="literal">', marks: ['bold', 'code'] },
    { type: 'text', text: '）' },
    { type: 'link', href: '/ref', children: [{ type: 'text', text: 'a\\|b', marks: ['code'] }] },
  ];
  const { markdown } = renderDocContent({ version: 1, blocks: [{ type: 'table', rows: [{ cells: [{ header: true, children }] }] }] });
  assert.ok(markdown);
  const prepared = readerPageMarkdown(markdown, 'Title');
  const table = convertMarkdownToPageContent({ markdown: prepared }).content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells[0].children, children);
});

test('literal table code keeps surrounding Info and Card markup intact', () => {
  const table = '| T |\n| --- |\n| `x < y <Tag> \uE000` |';
  assert.equal(readerPageMarkdown('<Info>\n\n' + table + '\n\n</Info>', 'Title'),
    table.split('\n').map(line => '> ' + line).join('\n'));
  const card = '<CardGroup>\n<Card title="example">\n\n' + table + '\n\n</Card>\n</CardGroup>';
  assert.equal(readerPageMarkdown(card, 'Title'), '- **example**: ' + table.replace(/\n/g, ' '));
});

test('table marks retain CJK punctuation, significant edge whitespace and adjacent styles', () => {
  const flags = ['bold', 'italic', 'underline', 'strike', 'code'] as const;
  type Inline = import('../src/types/content.ts').InlineNode;
  const text = (value: string, mask = 0): Extract<Inline, { type: 'text' }> => ({
    type: 'text', text: value, ...(mask ? { marks: flags.filter((_, i) => mask & (1 << i)) } : {}),
  });
  const cases: Inline[][] = [
    [text('BTC:', 1), text('100')],
    [text('手续费：', 1), text('0.1%')],
    [text('ETH', 8), text('BTC', 8)],
    [text('a', 16), text('b', 16)],
    [text('x\\\\'), text('|y')],
    [text('  x\t  ')],
    [text(' \t ', 16)],
    [{ type: 'link', href: '../wallet', title: '支付', children: [text('费用'), text('（备注）', 3), text('钱包')] }],
    [text('<strong>literal</strong> <del>x</del> <em>text</em>')],
  ];
  for (let mask = 1; mask < 32; mask++) {
    cases.push([text('中文'), text('（备注）', mask), text('测试')]);
    cases.push([text(' foo ', mask), text('x', mask === 1 ? 2 : 1)]);
    cases.push([text(' x\n|y\t', mask)]);
  }
  const cells = cases.map(children => ({ header: true, children }));
  const { markdown } = renderDocContent({ version: 1, blocks: [{ type: 'table', rows: [{ cells }] }] });
  assert.ok(markdown);
  const table = convertMarkdownToPageContent({ markdown }).content.blocks[0];
  assert.equal(table.type, 'table');
  const expected = [...cases];
  expected[3] = [text('ab', 16)];
  expected[4] = [text('x\\\\|y')];
  assert.deepEqual(table.rows[0].cells.map(cell => cell.children), expected);
});

test('table mark parsing ignores attributes, unsupported tags and incomplete pairs', () => {
  const literal = '<strong title="x">label</strong><em class="x">note</em><i>text</i><del>unfinished';
  const table = convertMarkdownToPageContent({ markdown: '| ' + literal + ' |\n| --- |' }).content.blocks[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.rows[0].cells[0].children, [{ type: 'text', text: literal }]);
});
