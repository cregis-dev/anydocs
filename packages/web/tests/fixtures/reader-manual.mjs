// Create an isolated, synthetic docs project for reader-manual.spec.ts.
// Usage after building @anydocs/core: node reader-manual.mjs <new directory> [theme]
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createProjectPathContract, createWorkflowStandardDefinition, docContentToYoopta, renderDocContent } from '@anydocs/core';

const [, , target, theme = 'classic-docs'] = process.argv;
if (!target) throw new Error('Pass a new directory for the sample manual');
await mkdir(target);
const write = (file, value) => writeFile(path.join(target, file), JSON.stringify(value, null, 2));
const review = process.argv.includes('--review');
const languages = review ? ['zh-Hant', 'en', 'zh-Hans'] : ['zh-Hant', 'en'];
const topNav = [
  { id: 'docs', type: 'nav-group', groupId: 'guide', label: { 'zh-Hant': '產品手冊', en: 'Manual' } },
  { id: 'news', type: 'nav-group', groupId: 'updates', label: { 'zh-Hant': '公告', en: 'Announcements' } },
  { id: 'site', type: 'external', href: 'https://example.org/news', label: 'News', openInNewTab: true },
];
if (review) topNav.push(
  { id: 'old-url', type: 'external', href: 'javascript:void(0)', label: 'Old invalid URL' },
  { id: 'local', type: 'external', href: '/reference', label: 'API' },
);
const config = {
  version: 1, projectId: 'manual-fixture', name: 'Example Docs',
  ...(review ? { authoring: { pageTemplates: [{
    id: 'adr', label: 'ADR', baseTemplate: 'reference',
    metadataSchema: { fields: [
      { id: 'decision-status', label: 'Decision Status', type: 'enum', options: ['proposed', 'accepted'], visibility: 'public' },
      { id: 'author', label: 'Author', type: 'string', visibility: 'internal' },
    ] },
  }] } } : {}),
  defaultLanguage: languages[0], languages, site: { theme: { id: theme }, navigation: { topNav } },
};
await write('anydocs.config.json', config);
await write('anydocs.workflow.json', createWorkflowStandardDefinition({
  config, paths: createProjectPathContract(target, config),
}));
await mkdir(path.join(target, 'imports'));
await mkdir(path.join(target, 'navigation'));
await mkdir(path.join(target, 'assets'));
await writeFile(path.join(target, 'assets', 'example.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="300">
  <rect width="640" height="300" fill="#eff6ff"/><g fill="#1e40af" font-family="sans-serif" font-size="26">
  <text x="46" y="65">Wallets</text><text x="46" y="149">Team members</text><text x="46" y="232">Approvals</text></g>
  <path d="M46 96h540M46 182h540" stroke="#93c5fd"/></svg>`);
await writeFile(path.join(target, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="15" fill="#176445"/></svg>');
// A valid 320×150 WebP and an existing full-size SVG exercise the manifest path.
const preview = '/assets/.reader-images/' + 'a'.repeat(64) + '.webp';
await mkdir(path.join(target, 'assets', '.reader-images'));
await writeFile(path.join(target, preview), Buffer.from(
  'UklGRiYAAABXRUJQVlA4TBkAAAAvP0ElAAfQs3I0r/8BAUni//9RRP/T/vcWAA==', 'base64',
));
await write('assets/.reader-images/manifest.json', {
  version: 1, images: { '/assets/example.svg': { width: 640, height: 300, preview } },
});
const text = (value) => [{ type: 'text', text: value }];
const p = (value) => ({ type: 'paragraph', children: text(value) });
const h = (value, level = 2) => ({ type: 'heading', level, children: text(value) });
const rows = (...data) => data.map((row, i) => ({
  cells: row.map((value) => ({ header: i === 0, children: typeof value === 'string' ? text(value) : value })),
}));
const page = (pageId) => ({ type: 'page', pageId });

for (const lang of languages) {
  await mkdir(path.join(target, 'pages', lang), { recursive: true });
  const add = (id, title, blocks, status = 'published', extra = {}) => {
    const content = { version: 1, blocks };
    return write(`pages/${lang}/${id}.json`, {
      id, title, slug: id, lang, status, content, render: renderDocContent(content), ...extra,
    });
  };
  await add('overview', '產品概覽', [
    h('錢包管理'), p('管理團隊資產和錢包。'), ...Array.from({ length: 9 }, (_, i) => p(`步驟 ${i + 1} · 檢查錢包設定與成員權限。`)),
    h('團隊管理'), p('分配簽名與審批權限。'), h('支付引擎'), p('配置收款流程。'), h('應用市場'), p('選擇應用。'),
  ], 'published', review ? {
    template: 'adr', metadata: { 'decision-status': 'accepted', author: 'QA_PRIVATE_AUTHOR_SENTINEL' },
  } : {});
  await add('team', '團隊協作', [p('團隊設定及權限清單。')]);
  await add('approve', '審批', [h('使用助記詞重置'), h('電腦端', 3), p('選擇錢包。'), h('手機端', 3),
    { type: 'list', style: 'bulleted', items: [
      { children: text('安全設定'), items: [{ children: text('開啟驗證'), items: [{ children: text('驗證碼') }] }] },
      { children: text('登入裝置') },
    ] },
    { type: 'image', alt: '錢包設定', src: '/assets/example.svg', width: 320, height: 150, caption: text('錢包與團隊設定') },
    h('手機端', 3), p('檢查結果。'),
  ]);
  await add('sign', '簽名', [h('簽名', 1)]);
  await add('tokens', lang === 'zh-Hans' ? '支持币种' : '支援幣種', [
    h('網路與幣種'),
    { type: 'table', rows: rows(['Protocols', 'Tokens'],
      ['Arbitrum One', [...text('• ETH\n• USDT-Arbitrum One\n• '),
        { type: 'link', href: `/${lang}/team`, children: text('USDC-Arbitrum One') }, ...text('\n• USDT0 (=USDT)')]],
      ['Bitcoin', 'BTC'], ['Solana', 'SOL'], ['Ethereum', 'ETH\nERC20-' + '1234567890'.repeat(7)]) },
    { type: 'table', rows: rows(['Wallet', 'Type'], ['Primary', 'Multisig'], ['Secondary', 'Standard']) },
  ]);
  await add('notice', '公告中心', [p('最新公告。')]);
  const original = { version: 1, blocks: [h('新手入門', 1), h('交易'), p('檢查交易記錄。')] };
  await add('intro', '新手入門', original.blocks, 'published', {
    content: docContentToYoopta(original),
    review: { required: true, sourceType: 'legacy-import', sourceId: 'sample', approvedAt: '2026-12-01T00:00:00Z' },
  });
  // Existing Markdown-only pages have no structured source. Exercise the
  // reader's GFM fallback independently of the canonical table component.
  await add('markdown', '表格範例', [], 'published', {
    content: null,
    render: {
      markdown: [
        '# 表格範例', '', '## 網路清單', '', '| Network | Tokens |', '| --- | --- |',
        '| Bitcoin | BTC |', '| L2 | ETH<br>USDT<br />USDC |', '| Markup | `<br>` |',
        '| Picture | ![表內圖示](/assets/icon.svg) |',
        '', '![操作示例](/assets/example.svg)', '', '[![支援](/assets/example.svg)](https://example.org/help)',
        '', '- ![清單圖示](/assets/icon.svg)', '', '> ![引用圖示](/assets/icon.svg)',
        '', '## wallet_id', '```sh', 'pnpm install', '## Not a section', '```',
        '', '## foo**bar**', 'Mixed formatting.', '', '## wallet_id', '## wallet_id', 'Final example.',
      ].join('\n'),
      plainText: '網路清單 Bitcoin BTC L2 ETH USDT USDC',
    },
  });
  await add('anchors', 'Anchor examples', [
    h('wallet_id'), p('Account identifier'), { type: 'heading', level: 2, children: [
      ...text('foo'), { type: 'text', text: 'bar', marks: ['bold'] },
    ] }, p('Mixed emphasis'), h('wallet_id'), h('wallet_id'), p('Repeated section'),
  ]);

  if (review) {
    // Deliberately mixed project. Only approved, readable sources should yield body text.
    const video = { one: { id: 'one', type: 'Video', value: [], meta: { order: 0, depth: 0 } } };
    const image = { one: { id: 'one', type: 'Image', value: [{ type: 'image', props: {}, children: [{ text: '' }] }],
      meta: { order: 0, depth: 0 } } };
    const stale = { markdown: '## STALE_SENTINEL', plainText: 'STALE_SENTINEL' };
    await add('invalid-draft', 'DRAFT_BAD_SENTINEL', [], 'draft', { content: video, render: stale });
    await add('invalid-review', 'REVIEW_BAD_SENTINEL', [], 'in_review', { content: image, render: stale });
    await add('invalid-approval', 'REVIEW_METADATA_SENTINEL', [], 'published', {
      review: { required: 'false' }, content: null, render: stale,
    });
    await add('invalid-approval-date', 'APPROVAL_DATE_SENTINEL', [p('APPROVAL_DATE_SENTINEL')], 'published', {
      review: { required: true, sourceType: 'legacy-import', sourceId: 'sample', approvedAt: '2026-02-30' },
    });
    await writeFile(path.join(target, 'pages', lang, 'bad-json.json'), '{"title":"INVALID_JSON_SENTINEL"');
    for (const [id, content] of Object.entries({ 'unsupported-video': video, 'invalid-image': image, 'empty-old': {} })) {
      await add(id, 'Unavailable ' + id, [], 'published', { content, render: stale });
    }
    await add('empty-doc', 'Empty document', [], 'published', { render: stale });
    await add('old-blank', 'Empty legacy page', [], 'published', { content: {}, render: {} });
    await add('legacy-text', 'Plain characters', [], 'published', { content: null, render: { plainText: '**literal**' } });
    const formatted = { version: 1, blocks: [{ type: 'table', rows: rows(
      ['Format', 'Value'],
      ['Strike', [{ type: 'text', text: 'old', marks: ['strike'] }]],
      ['Underline', [{ type: 'text', text: 'note', marks: ['underline'] }]],
      ['Both', [{ type: 'text', text: 'both', marks: ['bold', 'italic'] }]],
      ['Code', [{ type: 'text', text: 'a\nb', marks: ['code'] }]],
      ['Pipes', [
        ...text('甲\\|（'),
        { type: 'text', text: 'a|b\\|c\\\\|d\n`x`\\\\\\|<Tag><img src="literal">', marks: ['bold', 'code'] },
        ...text('）乙'),
      ]],
      ['Edge', [{ type: 'text', text: '\nedge\n', marks: ['code'] }]],
      ['Literal', text('<u>markup</u>')],
      ['CJK', [...text('中文'), { type: 'text', text: '（备注）', marks: ['bold'] }, ...text('测试')]],
      ['Amount', [{ type: 'text', text: 'BTC:', marks: ['bold'] }, ...text('100')]],
      ['Adjacent', [
        { type: 'text', text: ' foo ', marks: ['italic', 'strike'] },
        { type: 'text', text: 'BTC', marks: ['strike'] },
      ]],
    ) }] };
    await add('marks', 'Markdown table marks', [], 'published', {
      content: null, render: { markdown: '## Line<br>break\n\n' + renderDocContent(formatted).markdown +
        '\n| Legacy | `a&#10;b<br>` |' },
    });
    const docLinks = [
      ['Unusable', 'javascript:void(0)'], ['Protocol-relative', '//example.org'], ['Web', 'https://example.org/docs'],
      ['Section', '#links'], ['Sibling', '../team'], ['Email', 'mailto:help@example.org'], ['Phone', 'tel:+12345'],
    ];
    await add('links', 'Document destinations', [h('Links'), ...docLinks.map(([label, href]) => ({
      type: 'paragraph', children: [{ type: 'link', href, children: text(label) }],
    }))]);
    await add('links-md', 'Markdown destinations', [], 'published', {
      content: null, render: { markdown: '## Links\n\n' + docLinks.map(([label, href]) => '[' + label + '](' + href + ')').join('\n\n') },
    });
  }
  await add('hidden', '獨立連結', [p('已發佈但隱藏於側欄。')]);
  await add('private-draft', 'DRAFT_SENTINEL', [p('DRAFT_SENTINEL')], 'draft');
  await add('private-review', 'REVIEW_SENTINEL', [p('REVIEW_SENTINEL')], 'in_review');
  await add('private-approval', 'APPROVAL_SENTINEL', [p('APPROVAL_SENTINEL')], 'published', {
    review: { required: true, sourceType: 'ai-generated', sourceId: 'example' },
  });
  await write(`navigation/${lang}.json`, {
    version: 1,
    items: [
      { type: 'section', id: 'guide', title: '錢包與賬戶', children: [
        page('overview'), { type: 'folder', title: '團隊協作', children: [
          page('private-draft'), { ...page('hidden'), hidden: true }, page('team'), page('approve'), page('sign'),
        ] }, page('tokens'), page('intro'), page('private-review'), page('private-approval'),
        ...(review ? [
          { type: 'link', title: 'Unsafe sidebar link', href: 'javascript:void(0)' },
          { type: 'link', title: 'Public website', href: 'https://example.org/help' },
        ] : []),
      ] },
      { type: 'section', id: 'updates', title: '動態', children: [page('notice')] },
    ],
  });
}
