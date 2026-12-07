import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createNodeApiSourceRepository,
  createPage,
  initializeProject,
  runBuildWorkflow,
  saveApiSource,
  setNavigation,
  updateProjectConfig,
} from '../../../../core/src/index.ts';

const [projectRoot, languageList] = process.argv.slice(2);
const languages = languageList.split(',');
const samples = {
  en: { title: 'Wallet Guide', body: 'Wallet management and withdrawal instructions.' },
  'zh-Hans': { title: '钱包指南', body: '钱包管理与提币操作说明。' },
  'zh-Hant': { title: '錢包指南', body: '錢包管理與提幣操作說明。' },
};

await initializeProject({ repoRoot: projectRoot, languages, defaultLanguage: 'en' });
const update = await updateProjectConfig(projectRoot, {
  site: {
    url: 'https://docs.example.test',
    theme: { id: 'atlas-docs' },
    navigation: { topNav: [{
      id: 'support', type: 'external', href: 'https://example.com/support',
      label: { en: 'Support', 'zh-Hans': '简体支持', 'zh-Hant': '繁體支援' },
    }] },
  },
});
if (!update.ok) throw update.error;

for (const lang of languages) {
  const sample = samples[lang];
  for (const status of ['published', 'draft', 'in_review']) {
    await createPage({ projectRoot, lang, page: {
      id: status === 'published' ? 'wallet-guide' : `hidden-${status}`,
      slug: status === 'published' ? 'wallet-guide' : `hidden-${status}`,
      title: status === 'published' ? sample.title : `HIDDEN_${status}`,
      status,
      content: { version: 1, blocks: [{ type: 'paragraph', children: [{ type: 'text', text: sample.body }] }] },
    } });
  }
  await createPage({ projectRoot, lang, page: {
    id: 'translated-guide',
    slug: lang === 'en' ? 'translated-guide' : lang === 'zh-Hans' ? '指南/钱包' : '指南/錢包',
    title: `${sample.title} Translation`, status: 'published',
    content: { version: 1, blocks: [{ type: 'paragraph', children: [{ type: 'text', text: 'Translated content with a localized slug.' }] }] },
  } });
  await createPage({ projectRoot, lang, page: {
    id: 'untranslated-guide', slug: 'untranslated-guide',
    title: lang === 'zh-Hans' ? '仅简体发布' : 'HIDDEN_translation',
    status: lang === 'zh-Hans' ? 'published' : 'draft',
    content: { version: 1, blocks: [{ type: 'paragraph', children: [{ type: 'text', text: 'A page without a published translation.' }] }] },
  } });
  await setNavigation({ projectRoot, lang, navigation: {
    version: 1, items: [{ type: 'page', pageId: 'wallet-guide' }],
  } });
}

if (languages.length === 3) {
  await createPage({ projectRoot, lang: 'en', page: {
    id: 'diagram-security', slug: 'diagram-security', title: 'Diagram security', status: 'published',
    content: { version: 1, blocks: [
      { type: 'mermaid', code: 'flowchart TD\n A[Wallet] --> B[Ready]' },
      { type: 'mermaid', code: [
        '%%{init: {"securityLevel":"loose","flowchart":{"htmlLabels":true}}}%%',
        'flowchart TD',
        'A["<img src=x onerror=anydocsSecurityProbe()>"] --> B[Safe]',
        'click A call anydocsSecurityProbe()',
      ].join('\n') },
    ] },
  } });
}

if (languages.length === 2) {
  await mkdir(path.join(projectRoot, 'openapi'));
  const repository = createNodeApiSourceRepository(projectRoot);
  for (const lang of languages) {
    const operation = {
      operationId: 'listWallets', summary: lang === 'en' ? 'List wallets' : '查询钱包余额',
      parameters: [{ in: 'query', name: 'limit', required: true, schema: { type: 'integer' } }],
      responses: { 200: { description: 'OK' } },
    };
    const spec = {
      openapi: '3.0.0', info: { title: 'Wallet API', version: '1.0.0' },
      paths: {
        '/wallets': { get: operation },
        ...(lang === 'zh-Hans' ? { '/balances': { get: { ...operation, operationId: 'hansOnly', summary: '仅简体接口' } } } : {}),
      },
    };
    await writeFile(path.join(projectRoot, 'openapi', `${lang}.json`), JSON.stringify(spec));
    await saveApiSource(repository, {
      id: lang === 'en' ? 'wallet-api-en' : 'wallet-api', type: 'openapi', lang, status: 'published',
      source: { kind: 'file', path: `openapi/${lang}.json` }, display: { title: 'Wallet API' },
      runtime: { routeBase: '/reference/wallet-api' },
    });
    // A custom canonical route may end in -en and coexist with wallet-api.
    // Switching languages must not confuse these independently published APIs.
    const customSpec = {
      ...spec,
      info: { ...spec.info, title: 'Custom Wallet API' },
      paths: { '/wallets': { get: {
        ...operation,
        summary: lang === 'en' ? 'Custom wallet list' : '自定义钱包列表',
      } } },
    };
    await writeFile(path.join(projectRoot, 'openapi', `custom-${lang}.json`), JSON.stringify(customSpec));
    await saveApiSource(repository, {
      id: lang === 'en' ? 'custom-wallet-en' : 'custom-wallet', type: 'openapi', lang, status: 'published',
      source: { kind: 'file', path: `openapi/custom-${lang}.json` }, display: { title: 'Custom Wallet API' },
      runtime: { routeBase: '/reference/wallet-api-en' },
    });
  }
}

process.stdout.write(JSON.stringify(await runBuildWorkflow({ repoRoot: projectRoot })));
