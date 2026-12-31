import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { DocsLang } from '@anydocs/core';

import { buildLocalApiUrl, e2eProjectRoot, holdNextLocalResponse, studioUrl, waitForCliStudioReady, waitForStudioSaved } from './support/studio';
import { isCliStudio } from './support/studio-mode';

test.describe.configure({ mode: 'serial' });
test.skip(!isCliStudio, 'Needs CLI Studio runtime and built workspace packages.');

async function screenshot(page: Page, info: TestInfo, name: string) {
  const filename = info.outputPath(`${name}.png`);
  await page.screenshot({ path: filename, fullPage: true });
  await info.attach(name, { path: filename, contentType: 'image/png' });
}

test('[P0] cli studio saves simplified and traditional navigation labels without losing other languages @p0', async ({ page, request }, info) => {
  test.setTimeout(90000);
  const configPath = path.join(e2eProjectRoot, 'anydocs.config.json');
  const workflowPath = path.join(e2eProjectRoot, 'anydocs.workflow.json');
  const navigationPath = path.join(e2eProjectRoot, 'navigation/en.json');
  const originalConfig = await readFile(configPath, 'utf8');
  const originalWorkflow = await readFile(workflowPath, 'utf8');
  const originalNavigation = await readFile(navigationPath, 'utf8');
  const newPaths = [];
  for (const lang of ['zh-Hans', 'zh-Hant']) {
    for (const filename of [path.join('pages', lang), path.join('navigation', `${lang}.json`)]) {
      const candidate = path.join(e2eProjectRoot, filename);
      if (!(await access(candidate).then(() => true, () => false))) newPaths.push(candidate);
    }
  }
  const readConfig = async () => JSON.parse(await readFile(configPath, 'utf8'));
  const labelInput = (language: string) => page.getByText(`Label (${language})`, { exact: true }).locator('..').getByRole('textbox');

  try {
    // Reproduce upgrading an existing project with a referenced top-level group.
    const navigation = JSON.parse(originalNavigation);
    navigation.items.push({ type: 'section', id: 'language-guides', title: 'Guides', children: [] });
    await writeFile(navigationPath, JSON.stringify(navigation));
    const groupResponse = await request.put(buildLocalApiUrl('project', {}), { data: {
      site: { navigation: { topNav: [{ id: 'guides', type: 'nav-group', groupId: 'language-guides', label: 'Guides' }] } },
    } });
    expect(groupResponse.ok()).toBeTruthy();
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByRole('checkbox', { name: /简体中文/ }).check();
    await expect.poll(async () => (await readConfig()).languages).toContain('zh-Hans');
    await page.getByRole('checkbox', { name: /繁體中文/ }).check();
    await expect.poll(async () => (await readConfig()).languages).toContain('zh-Hant');
    await waitForStudioSaved(page);
    for (const lang of ['zh-Hans', 'zh-Hant']) {
      const seeded = JSON.parse(await readFile(path.join(e2eProjectRoot, 'navigation', `${lang}.json`), 'utf8'));
      expect(seeded.items).toContainEqual({ type: 'section', id: 'language-guides', title: 'Guides', children: [] });
    }
    const clearGroupResponse = await request.put(buildLocalApiUrl('project', {}), { data: { site: { navigation: { topNav: [] } } } });
    expect(clearGroupResponse.ok()).toBeTruthy();
    await page.reload();
    await waitForCliStudioReady(page);
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByTestId('studio-project-settings-section-reader').click();
    await page.getByTestId('studio-project-theme-trigger').click();
    await page.getByRole('option', { name: 'Atlas Docs', exact: false }).click();
    await page.getByRole('button', { name: 'Add Link', exact: true }).click();
    await page.getByPlaceholder('https://...', { exact: true }).fill('https://example.com/multilang');
    await labelInput('EN').fill('Support');
    await labelInput('zh-Hans').fill('简体支持');
    await labelInput('zh-Hant').fill('繁體支援');
    const localizedLabels = { en: 'Support', 'zh-Hans': '简体支持', 'zh-Hant': '繁體支援' };
    await expect.poll(async () => (await readConfig()).site.navigation?.topNav?.[0]?.label).toEqual(localizedLabels);
    await waitForStudioSaved(page);

    await page.reload();
    await waitForCliStudioReady(page);
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByTestId('studio-project-settings-section-reader').click();
    await expect(labelInput('EN')).toHaveValue('Support');
    await expect(labelInput('zh-Hans')).toHaveValue('简体支持');
    await expect(labelInput('zh-Hant')).toHaveValue('繁體支援');
    await labelInput('zh-Hant').scrollIntoViewIfNeeded();
    await screenshot(page, info, 'studio-three-language-navigation');

    // A shared string label must survive converting just one language to a translation map.
    const config = await readConfig();
    const topNav = [{ ...config.site.navigation.topNav[0], label: 'Shared support' }];
    const response = await request.put(buildLocalApiUrl('project', {}), {
      data: { site: { navigation: { topNav } } },
    });
    expect(response.ok()).toBeTruthy();
    await page.reload();
    await waitForCliStudioReady(page);
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByTestId('studio-project-settings-section-reader').click();
    await labelInput('zh-Hans').fill('单独更新简体');
    await expect.poll(async () => (await readConfig()).site.navigation?.topNav?.[0]?.label).toEqual({
      en: 'Shared support', 'zh-Hans': '单独更新简体', 'zh-Hant': 'Shared support',
    });
    await waitForStudioSaved(page);
    await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
    const switcher = page.getByTestId('studio-language-switcher');
    const traditionalNav = path.join(e2eProjectRoot, 'navigation', 'zh-Hant.json');
    const originalTraditionalNav = await readFile(traditionalNav, 'utf8');
    const renameFirstGroup = async (title: string) => {
      await page.getByTestId('studio-nav-section-menu-trigger-0').click();
      await page.getByTestId('studio-nav-section-rename-button-0').click();
      await page.getByPlaceholder('Group', { exact: true }).fill(title);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
    };
    const pending = await holdNextLocalResponse(page, 'navigation', 'PUT');
    try {
      await renameFirstGroup('First English edit');
      await expect(switcher).toBeDisabled();
      await pending.wait();
      await renameFirstGroup('Latest English edit');
      await expect(switcher).toBeDisabled();
    } finally {
      pending.release();
    }
    await expect.poll(async () => JSON.parse(await readFile(navigationPath, 'utf8')).items[0].title).toBe('Latest English edit');
    await expect(switcher).toBeEnabled();
    const loading = await holdNextLocalResponse(page, 'navigation', 'GET');
    try {
      await switcher.click();
      await page.getByRole('option', { name: '繁體中文', exact: true }).click();
      await loading.wait();
      await expect(switcher).toContainText('繁體中文');
      await expect(switcher).toBeDisabled();
      await expect(page.getByTestId('studio-create-menu-trigger')).toBeDisabled();
    } finally {
      loading.release();
    }
    await expect(switcher).toBeEnabled();
    await expect(page.getByTestId('studio-create-menu-trigger')).toBeEnabled();
    await expect(page.getByTestId('studio-nav-section-0')).not.toContainText('Latest English edit');
    await waitForStudioSaved(page);
    expect(await readFile(traditionalNav, 'utf8')).toBe(originalTraditionalNav);
  } finally {
    // The CLI P0 specs share a temporary project; return it to the state this test found.
    await page.close();
    await writeFile(configPath, originalConfig);
    await writeFile(workflowPath, originalWorkflow);
    await writeFile(navigationPath, originalNavigation);
    for (const filename of newPaths) await rm(filename, { recursive: true, force: true });
  }
});

const samples = {
  en: { title: 'Wallet Guide', body: 'Wallet management and withdrawal instructions.', support: 'Support', translatedSlug: 'translated-guide' },
  'zh-Hans': { title: '钱包指南', body: '钱包管理与提币操作说明。', support: '简体支持', translatedSlug: '指南/钱包' },
  'zh-Hant': { title: '錢包指南', body: '錢包管理與提幣操作說明。', support: '繁體支援', translatedSlug: '指南/錢包' },
} as const;

const runNode = promisify(execFile);

async function serveArtifacts(root: string) {
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  };
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      let filename = path.resolve(root, `.${pathname}`);
      if (filename !== root && !filename.startsWith(`${root}${path.sep}`)) {
        response.writeHead(403).end();
        return;
      }
      if ((await stat(filename)).isDirectory()) filename = path.join(filename, 'index.html');
      const bytes = await readFile(filename);
      response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(filename)] ?? 'text/plain' }).end(bytes);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address.');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

for (const scenario of [
  { name: 'product manual', languages: ['en', 'zh-Hans', 'zh-Hant'] as const },
  { name: 'API documentation', languages: ['en', 'zh-Hans'] as const },
]) {
  test(`[P0] ${scenario.name} builds only enabled languages and supports Chinese reader search @p0`, async ({ page, request }, info) => {
    test.setTimeout(180000);
    const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'anydocs-language-e2e-'));
    let server: Awaited<ReturnType<typeof serveArtifacts>> | undefined;
    try {
      // Run the native ESM authoring/build APIs outside Playwright's CommonJS transform.
      const { stdout } = await runNode(process.execPath, [
        '--experimental-strip-types', path.join(__dirname, 'support/multilingual-fixture.mjs'),
        projectRoot, scenario.languages.join(','),
      ], { timeout: 150000, maxBuffer: 4 * 1024 * 1024 });
      const build = JSON.parse(stdout) as { artifactRoot: string; languages: Array<{ lang: DocsLang }> };
      expect(build.languages.map((entry) => entry.lang)).toEqual(scenario.languages);
      server = await serveArtifacts(build.artifactRoot);
      // Verify the real reader request contract without a production Ask/LLM.
      await page.route('**/ask-api/v1/ask/stream', (route) => route.fulfill({
        contentType: 'text/event-stream',
        body: 'event: result\ndata: {"type":"answer","answer_md":"Language context received","citations":[]}\n\nevent: done\ndata: {"ok":true}\n\n',
      }));
      for (const lang of scenario.languages) {
        // A successful build must contain real content and metadata, not a
        // Next not-found document saved under a valid Unicode route.
        const sample = samples[lang];
        const exportedPage = await readFile(path.join(build.artifactRoot, lang, sample.translatedSlug, 'index.html'), 'utf8');
        expect(exportedPage).not.toContain('NEXT_HTTP_ERROR_FALLBACK;404');
        expect(exportedPage).toContain(`<title>${sample.title} Translation`);
        const encodedSlug = sample.translatedSlug.split('/').map(encodeURIComponent).join('/');
        await page.goto(`${server.origin}/${lang}/${encodedSlug}/`);
        await expect(page.getByRole('heading', { name: `${sample.title} Translation`, exact: true })).toBeVisible();
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://docs.example.test/${lang}/${encodedSlug}/`);
        const askCopy = {
          en: { ask: 'Ask AI', send: 'Send', close: 'Close' },
          'zh-Hans': { ask: '问 AI', send: '发送', close: '关闭' },
          'zh-Hant': { ask: '問 AI', send: '發送', close: '關閉' },
        }[lang];
        await page.getByRole('button', { name: askCopy.ask, exact: true }).click();
        await page.getByRole('textbox').fill('wallet');
        const askRequest = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/v1/ask/stream'));
        await page.getByRole('button', { name: askCopy.send, exact: true }).click();
        expect((await askRequest).postDataJSON().context).toEqual({ current_page_id: 'translated-guide', lang });
        await expect(page.getByText('Language context received', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: askCopy.close, exact: true }).click();
        const index = JSON.parse(await readFile(path.join(build.artifactRoot, `search-find.${lang}.json`), 'utf8'));
        expect(index.search.tokenizerId).toBe(lang === 'en' ? 'latin-v1' : 'cjk-bigram-v1');
        for (const status of ['draft', 'in_review']) {
          expect((await request.get(`${server.origin}/${lang}/hidden-${status}/`)).status()).toBe(404);
        }
        for (const filename of [`search-index.${lang}.json`, `mcp/pages.${lang}.json`, `mcp/chunks.${lang}.json`]) {
          expect(await readFile(path.join(build.artifactRoot, filename), 'utf8')).not.toContain('HIDDEN_');
        }
      }
      await page.goto(`${server.origin}/zh-Hans/wallet-guide/`);
      await expect(page.getByRole('heading', { name: samples['zh-Hans'].title, exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: samples['zh-Hans'].support, exact: true })).toBeVisible();
      await page.getByRole('button', { name: '查找页面、章节或关键词', exact: true }).click();
      await page.getByRole('textbox', { name: '查找页面、章节或关键词', exact: true }).fill('提币');
      await expect(page.getByRole('dialog').getByRole('link', { name: /钱包指南/ })).toBeVisible();
      await page.getByRole('button', { name: '关闭搜索', exact: true }).click();
      await screenshot(page, info, 'reader-simplified');
      await page.getByRole('button', { name: '切换语言', exact: true }).click();
      const languages: readonly DocsLang[] = scenario.languages;
      if (languages.includes('zh-Hant')) {
        await page.getByRole('menuitem', { name: '繁體中文', exact: true }).click();
        await expect(page).toHaveURL(/\/zh-Hant\/wallet-guide\/?$/);
        await expect(page.getByRole('heading', { name: samples['zh-Hant'].title, exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: samples['zh-Hant'].support, exact: true })).toBeVisible();
        await screenshot(page, info, 'reader-traditional');
        await page.getByRole('button', { name: '查找頁面、章節或關鍵詞', exact: true }).click();
        await page.getByRole('textbox', { name: '查找頁面、章節或關鍵詞', exact: true }).fill('提幣');
        await expect(page.getByRole('dialog').getByRole('link', { name: /錢包指南/ })).toBeVisible();
        await screenshot(page, info, 'reader-traditional-search');
        await page.getByRole('button', { name: '關閉搜尋', exact: true }).click();
        await page.getByRole('button', { name: '切換語言', exact: true }).click();
      } else {
        await expect(page.getByRole('menuitem', { name: '繁體中文', exact: true })).toHaveCount(0);
        expect((await request.get(`${server.origin}/zh-Hant/wallet-guide/`)).status()).toBe(404);
        expect((await request.get(`${server.origin}/search-index.zh-Hant.json`)).status()).toBe(404);
      }
      await page.getByRole('menuitem', { name: 'English', exact: true }).click();
      await expect(page).toHaveURL(/\/en\/wallet-guide\/?$/);
      await expect(page.getByRole('heading', { name: samples.en.title, exact: true })).toBeVisible();

      if (languages.includes('zh-Hant')) {
        // Match a published translation by id even when its slug differs.
        await page.goto(`${server.origin}/zh-Hans/${samples['zh-Hans'].translatedSlug}/`);
        await page.getByRole('button', { name: '切换语言', exact: true }).click();
        await page.getByRole('menuitem', { name: '繁體中文', exact: true }).click();
        await expect.poll(() => decodeURIComponent(new URL(page.url()).pathname)).toBe('/zh-Hant/指南/錢包/');
        await expect(page.getByRole('heading', { name: '錢包指南 Translation', exact: true })).toBeVisible();
        await screenshot(page, info, 'reader-translated-slug');

        // A draft translation must fall back to the published landing page.
        await page.goto(`${server.origin}/zh-Hans/untranslated-guide/`);
        await page.getByRole('button', { name: '切换语言', exact: true }).click();
        await page.getByRole('menuitem', { name: '繁體中文', exact: true }).click();
        await expect(page).toHaveURL(/\/zh-Hant\/wallet-guide\/?$/);
        await expect(page.getByRole('heading', { name: samples['zh-Hant'].title, exact: true })).toBeVisible();

        // The mobile switcher uses the same safe destination resolution.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${server.origin}/zh-Hans/${samples['zh-Hans'].translatedSlug}/`);
        await page.getByRole('button', { name: '打开导航', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: '切换语言', exact: true }).click();
        await page.getByRole('menuitem', { name: '繁體中文', exact: true }).click();
        await expect.poll(() => decodeURIComponent(new URL(page.url()).pathname)).toBe('/zh-Hant/指南/錢包/');
        await expect(page.getByRole('heading', { name: '錢包指南 Translation', exact: true })).toBeVisible();

        // Render actual exported diagrams after the security dependency upgrade.
        // A document-level init directive must not downgrade the host security mode.
        await page.addInitScript(() => {
          (window as Window & { anydocsSecurityProbe?: () => void }).anydocsSecurityProbe = () => {
            document.documentElement.dataset.securityProbe = 'executed';
          };
        });
        await page.goto(`${server.origin}/en/diagram-security/`);
        await expect(page.locator('.mermaid-wrapper svg')).toHaveCount(2);
        await expect(page.locator('.mermaid-wrapper').first()).toContainText('Wallet');
        await expect(page.locator('.mermaid-wrapper [onerror], .mermaid-wrapper script')).toHaveCount(0);
        // Mermaid retains a styling class even when strict mode disables the
        // callback. Exercise the node and assert that no code actually runs.
        await page.locator('.mermaid-wrapper').nth(1).locator('g.node').first().click();
        await expect(page.locator('html')).not.toHaveAttribute('data-security-probe', 'executed');
      } else {
        // Exercise actual OpenAPI routes, rather than only a two-language page fixture.
        await page.goto(`${server.origin}/zh-Hans/reference/wallet-api/listWallets/`);
        await expect(page.getByRole('heading', { name: '查询钱包余额', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: '请求', exact: true })).toBeVisible();
        const apiIndex = JSON.parse(await readFile(path.join(build.artifactRoot, 'search-find.zh-Hans.json'), 'utf8'));
        const targets = Object.values(apiIndex.index.storedFields).map((row) => (row as { href: string }).href);
        expect(targets).toContain('/zh-Hans/reference/wallet-api/listWallets');
        expect(targets).toContain('/zh-Hans/reference/wallet-api-en/listWallets');
        await page.goto(`${server.origin}/zh-Hans/reference/wallet-api/hansOnly/`);
        await page.getByRole('button', { name: '查找页面、章节或关键词', exact: true }).click();
        await page.getByRole('textbox', { name: '查找页面、章节或关键词', exact: true }).fill('余额');
        const result = page.getByRole('dialog').getByRole('link', { name: /查询钱包余额/ });
        await expect(result).toHaveAttribute('href', /^\/zh-Hans\/reference\/wallet-api\/listWallets\/?$/);
        await result.click();
        await expect(page).toHaveURL(/\/zh-Hans\/reference\/wallet-api\/listWallets\/?$/);
        await expect(page.getByRole('heading', { name: '查询钱包余额', exact: true })).toBeVisible();
        await page.getByRole('button', { name: '切换语言', exact: true }).click();
        await page.getByRole('menuitem', { name: 'English', exact: true }).click();
        await expect(page).toHaveURL(/\/en\/reference\/wallet-api\/listWallets\/?$/);
        await expect(page.getByRole('heading', { name: 'List wallets', exact: true })).toBeVisible();
        await page.goto(`${server.origin}/zh-Hans/reference/wallet-api/hansOnly/`);
        await page.getByRole('button', { name: '切换语言', exact: true }).click();
        await page.getByRole('menuitem', { name: 'English', exact: true }).click();
        await expect(page).toHaveURL(/\/en\/wallet-guide\/?$/);
        await expect(page.getByRole('heading', { name: samples.en.title, exact: true })).toBeVisible();

        // Keep custom -en routes distinct from the existing wallet-api routes.
        // Check the overview and operation, both language directions and menus.
        await page.goto(`${server.origin}/en/reference/wallet-api-en/`);
        await page.getByRole('button', { name: 'Switch language', exact: true }).click();
        await page.getByRole('menuitem', { name: '简体中文', exact: true }).click();
        await expect(page).toHaveURL(/\/zh-Hans\/reference\/wallet-api-en\/?$/);
        await expect(page.getByRole('heading', { name: 'Custom Wallet API', exact: true })).toBeVisible();
        await page.goto(`${server.origin}/zh-Hans/reference/wallet-api-en/listWallets/`);
        await expect(page.getByRole('heading', { name: '自定义钱包列表', exact: true })).toBeVisible();
        await page.getByRole('button', { name: '切换语言', exact: true }).click();
        await page.getByRole('menuitem', { name: 'English', exact: true }).click();
        await expect(page).toHaveURL(/\/en\/reference\/wallet-api-en\/listWallets\/?$/);
        await expect(page.getByRole('heading', { name: 'Custom wallet list', exact: true })).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Switch language', exact: true }).click();
        await page.getByRole('menuitem', { name: '简体中文', exact: true }).click();
        await expect(page).toHaveURL(/\/zh-Hans\/reference\/wallet-api-en\/listWallets\/?$/);
        await expect(page.getByRole('heading', { name: '自定义钱包列表', exact: true })).toBeVisible();
        await screenshot(page, info, 'reader-api-custom-language-route');
      }
    } finally {
      await page.close();
      await server?.close();
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
}
