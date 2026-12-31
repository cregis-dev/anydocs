import { expect, test, type Locator, type Page } from '@playwright/test';

// Run against either a CLI preview or an HTTP-served export of ../fixtures/reader-manual.mjs.
const baseURL = process.env.ANYDOCS_MANUAL_URL;
test.skip(!baseURL, 'Requires a CLI preview or static export of the reader manual fixture');
test.use({ baseURL, viewport: { width: 1920, height: 1080 } });
test.setTimeout(60_000);

async function openPage(page: Page, slug = '', lang = 'zh-Hant') {
  await page.goto(`/${lang}/${slug}`);
  await expect(page.locator('main h1')).toBeVisible();
  // The server streams headings before the Reader can observe history or input.
  await expect(page.locator('button[data-docs-search-trigger]:disabled')).toHaveCount(0);
}

async function openSearchResult(page: Page, link: Locator, input?: Locator) {
  const href = await link.evaluate((anchor: HTMLAnchorElement) => anchor.href);
  const destination = new URL(href);
  if (input) await input.press('Enter');
  else await link.click();
  // Closing the dialog starts an asynchronous route change. Wait for the
  // chosen article and section before starting another navigation.
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL((url) =>
    url.pathname.replace(/\/$/, '') === destination.pathname.replace(/\/$/, '') &&
    decodeURIComponent(url.hash) === decodeURIComponent(destination.hash),
  );
  await expect(page.locator('main h1')).toBeVisible();
}

async function geometry(locator: Locator) {
  return locator.evaluate((el) => {
    const { left, right, width, top, height } = el.getBoundingClientRect();
    return { left, right, width, top, height };
  });
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test('01/04 · three columns stay together; short articles keep their left edge', async ({ page }) => {
  const widths = [1024, 1280, 1440, 1920, 2560];
  const positions = [];
  await openPage(page, 'overview');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 960 });
    const article = await geometry(page.locator('main h1'));
    const sidebar = await geometry(page.locator('aside').first());
    const toc = await geometry(page.locator('main aside'));
    expect(article.width).toBeLessThanOrEqual(820);
    expect(article.left - sidebar.right).toBeGreaterThanOrEqual(20);
    expect(article.left - sidebar.right).toBeLessThanOrEqual(72);
    expect(toc.left - article.right).toBeLessThanOrEqual(72);
    expect(toc.left).toBeGreaterThan(article.right);
    positions.push([article.left, article.width]);
    await expectNoOverflow(page);
  }
  await openPage(page, 'team');
  await expect(page.locator('main aside')).toHaveCount(0);
  for (const [i, width] of widths.entries()) {
    await page.setViewportSize({ width, height: 960 });
    const article = await geometry(page.locator('main h1'));
    expect([article.left, article.width]).toEqual(positions[i]);
  }
});

test('02 · categories only appear when the persistent sidebar is hidden', async ({ page }) => {
  await openPage(page);
  const categories = page.getByText('按分類瀏覽', { exact: true });
  await expect(categories).toBeHidden();
  await expect(page.locator('main').getByRole('link', { name: '公告中心', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(categories).toBeVisible();
  await expectNoOverflow(page);
});

test('03 · adjacent end sections retain their own highlight through scrolling and history', async ({ page }) => {
  await openPage(page, 'overview');
  const nav = page.locator('main aside');
  const selected = nav.locator('a[aria-current="location"]');
  const changes = await nav.evaluateHandle((el) => {
    const active: string[] = [];
    new MutationObserver(() => {
      active.push(el.querySelector('[aria-current="location"]')?.textContent ?? '');
    }).observe(el, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
    return active;
  });
  await nav.getByText('支付引擎').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)).toBeLessThan(2);
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#支付引擎');
  await expect(selected).toHaveText('支付引擎');
  expect(await changes.jsonValue()).toEqual(['支付引擎']);
  expect((await geometry(nav)).top).toBeGreaterThanOrEqual(0);
  await nav.getByText('應用市場').click();
  await expect(selected).toHaveText('應用市場');
  await page.goBack();
  await expect(selected).toHaveText('支付引擎');
  await page.goForward();
  await expect(selected).toHaveText('應用市場');
  await page.goBack();
  await expect(selected).toHaveText('支付引擎');
  await page.reload();
  await expect(selected).toHaveText('支付引擎');
  await page.keyboard.press('Home');
  // WebKit can settle one CSS pixel from the top. Match the End tolerance.
  await expect.poll(() => page.evaluate(() => Math.abs(scrollY))).toBeLessThan(2);
  await expect(selected).toHaveText('錢包管理');
  await page.keyboard.press('End');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)).toBeLessThan(2);
  await expect(selected).toHaveText('應用市場');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav.getByText('支付引擎').click();
  await expect(selected).toHaveText('支付引擎');
  await page.mouse.move(850, 400);
  await page.mouse.wheel(0, -1000);
  await expect(selected).toHaveText('錢包管理');
});

test('05/09 · table filters stay local, preserve headings, rich text, lines and reset', async ({ page }) => {
  await openPage(page, 'tokens');
  const tables = page.locator('main table');
  const inputs = page.getByRole('searchbox', { name: '搜尋表格' });
  await expect(inputs).toHaveCount(2);
  const header = tables.first().getByRole('columnheader', { name: 'Tokens' });
  await expect(header).toHaveCSS('font-weight', /6\d\d|700/);
  expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  const tokens = tables.first().locator('tbody tr').first().locator('td').last();
  expect((await tokens.innerText()).split('\n')).toHaveLength(4);
  await expect(tokens.getByRole('link')).toHaveText('USDC-Arbitrum One');
  await inputs.first().fill('  usdc-arbitrum   one ');
  await expect(tables.first().locator('tbody tr')).toHaveCount(1);
  await expect(tables.last().locator('tbody tr')).toHaveCount(2);
  await inputs.first().fill('missing');
  await expect(header).toBeVisible();
  await expect(page.getByText('沒有符合的資料列')).toBeVisible();
  await page.getByRole('button', { name: '清除篩選' }).click();
  await expect(inputs.first()).toBeFocused();
  await expect(tables.first().locator('tbody tr')).toHaveCount(4);
  await inputs.last().fill('Multi');
  await expect(tables.last().locator('tbody tr')).toHaveCount(1);
  await inputs.last().press('Escape');
  await expect(tables.last().locator('tbody tr')).toHaveCount(2);
  await page.setViewportSize({ width: 360, height: 760 });
  await expectNoOverflow(page);
  expect((await geometry(tables.first())).width).toBeLessThan(360);
  const firstColumn = tables.first().getByRole('columnheader', { name: 'Protocols' });
  const lines = await firstColumn.evaluate((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    // A styled span and its text can expose two rectangles on the same line.
    return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
  });
  expect(lines).toBe(1);
});

test('05/07/09 · Markdown-only pages retain GFM line breaks, literal code and linked images', async ({ page }) => {
  await openPage(page, 'markdown');
  const main = page.locator('main');
  await expect(main.locator('h1')).toHaveCount(1);
  await expect(main.locator('aside a[href="#網路清單"]')).toHaveCount(1);
  await expect(main.getByRole('columnheader', { name: 'Tokens' })).toBeVisible();
  await expect(main.locator('td code')).toHaveText('<br>');
  await main.getByRole('searchbox').fill('usdc');
  await expect(main.locator('tbody tr')).toHaveCount(1);
  expect(await main.locator('td').last().innerText()).toBe('ETH\nUSDT\nUSDC');
  await expect(main.locator('a[href="https://example.org/help"] img')).toHaveAttribute('alt', '支援');
  await main.getByRole('button', { name: '預覽圖片 · 操作示例' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('06 · a canonical page with just the title never shows migration advice', async ({ page }) => {
  await openPage(page, 'sign');
  await expect(page.locator('main h1')).toHaveText('簽名');
  await expect(page.locator('main')).not.toContainText('Yoopta');
  await expect(page.locator('main a[data-depth]')).toHaveCount(0);
});

test('06 · an approved legacy article shows its body and outline without editor instructions', async ({ page }) => {
  await openPage(page, 'intro');
  const main = page.locator('main');
  await expect(main.locator('h1')).toHaveText('新手入門');
  await expect(main.locator('h2')).toHaveText('交易');
  await expect(main).toContainText('檢查交易記錄。');
  await expect(main).not.toContainText(/Yoopta|DocContentV1|convert-import/);
  await expect(main.locator('aside a[href="#交易"]')).toHaveCount(1);
});

test('06/14 · unpublished, in-review and unapproved pages remain inaccessible', async ({ request }) => {
  for (const lang of ['zh-Hant', 'en']) {
    for (const slug of ['private-draft', 'private-review', 'private-approval']) {
      const response = await request.get(`/${lang}/${slug}`);
      expect(response.status()).toBe(404);
      expect(await response.text()).not.toMatch(/(?:DRAFT|REVIEW|APPROVAL)_SENTINEL/);
    }
  }
});

test('07/10 · image preview is centered, keyboard accessible and keeps the reading position', async ({ page, context }) => {
  await openPage(page, 'approve');
  const trigger = page.getByRole('button', { name: /預覽圖片/ });
  const img = trigger.locator('img');
  await expect.poll(() => img.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const article = await geometry(page.locator('main h1'));
  const thumbnail = await geometry(img);
  expect(Math.abs(thumbnail.left + thumbnail.right - article.left - article.right)).toBeLessThan(2);
  await trigger.focus();
  const scroll = await page.evaluate(() => scrollY);
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: '錢包設定' });
  await expect(dialog).toBeVisible();
  expect(context.pages()).toHaveLength(1);
  const original = dialog.locator('img[src$=".svg"]');
  await expect(original).toBeVisible();
  const initialWidth = (await geometry(original)).width;
  expect(initialWidth).toBeGreaterThan(thumbnail.width);
  await dialog.getByRole('button', { name: '放大圖片' }).click();
  await expect(dialog.getByRole('button', { name: '放大圖片' })).toHaveAttribute('aria-pressed', 'true');
  expect((await geometry(original)).width).toBeGreaterThan(initialWidth);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
  await page.setViewportSize({ width: 375, height: 740 });
  await trigger.click();
  await expect(dialog).toBeVisible();
  expect((await geometry(dialog)).width).toBeLessThanOrEqual(375);
  await page.mouse.click(5, 30);
  await expect(dialog).toBeHidden();
  await trigger.click();
  await dialog.getByRole('button', { name: '關閉預覽' }).click();
  await expect(dialog).toBeHidden();
  await expectNoOverflow(page);
});

test('08/11/12 · list and heading hierarchy, duplicate ids and breadcrumb separator', async ({ page }) => {
  await openPage(page, 'approve');
  const main = page.locator('main');
  const sizes = await main.locator('h2,h3').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
  expect(sizes[0]).toBeGreaterThan(sizes[1]);
  await expect(main.locator('ul').first()).toHaveCSS('list-style-type', 'disc');
  await expect(main.locator('ul ul').first()).toHaveCSS('list-style-type', 'circle');
  await expect(main.locator('ul ul ul')).toHaveCSS('list-style-type', 'square');
  await expect(main.getByText('›', { exact: true })).toHaveCSS('font-size', '20px');
  const last = main.locator('a[data-depth="3"]').last();
  await expect(last).toHaveAttribute('href', '#手機端-2');
  await last.click();
  await expect(last).toHaveAttribute('aria-current', 'location');
  await expect(page.locator('[id="手機端-2"]')).toBeInViewport();
});

test('16 · the group title links to its existing article; the disclosure only toggles children', async ({ page }) => {
  await openPage(page, 'team');
  const sidebar = page.locator('aside').first();
  const title = sidebar.getByRole('link', { name: '團隊協作', exact: true });
  const toggle = sidebar.getByRole('button', { name: /^(收起|展開) 團隊協作$/ });
  await expect(toggle).toHaveAccessibleName('收起 團隊協作');
  const trail = page.getByRole('navigation', { name: '頁面路徑' });
  await expect(trail.getByRole('listitem')).toHaveText(['錢包與賬戶']);
  await expect(page.locator('main a[href*="/approve"]')).toContainText('下一頁');
  await expect(title).toHaveCount(1);
  await expect(title).toHaveAttribute('aria-current', 'page');
  await expect(sidebar.getByText('團隊協作', { exact: true })).toHaveCount(1);
  await expect(page.locator('main').getByText('團隊協作', { exact: true })).toHaveCount(1);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.press('Space');
  await expect(toggle).toHaveAccessibleName('展開 團隊協作');
  await expect(sidebar.getByText('審批')).toBeHidden();
  expect(page.url()).toMatch(/\/team\/?$/);
  await page.locator('main a[href*="/approve"]').click();
  await expect(page.locator('main h1')).toHaveText('審批');
  await expect(title).not.toHaveAttribute('aria-current', 'page');
  await expect(trail.locator('ol > li')).toHaveCount(2);
  await expect(page.locator('main a[href*="/team"]')).toContainText('上一頁');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar.getByRole('link', { name: '審批', exact: true })).toBeVisible();
  await title.click();
  await expect(page.locator('main h1')).toHaveText('團隊協作');
  await expect(page.locator('main a[href*="/approve"]')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打開導航' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toHaveClass(/theme-classic-docs/);
  await drawer.getByRole('link', { name: '審批', exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page.locator('main h1')).toHaveText('審批');
});

test('14 · opt-in announcement group, return path, website link and mobile localization', async ({ page }) => {
  await openPage(page, 'team');
  const header = page.getByRole('navigation', { name: '頂部導航' });
  const news = header.getByRole('link', { name: '公告', exact: true });
  const website = header.getByRole('link', { name: 'News', exact: true });
  await expect(news).toHaveAttribute('href', /\/zh-Hant\/notice\/?$/);
  await expect(website).toHaveAttribute('href', 'https://example.org/news');
  await expect(website).toHaveAttribute('target', '_blank');
  await expect(website).toHaveAttribute('rel', /noopener/);
  await news.click();
  await expect(page.locator('main h1')).toHaveText('公告中心');
  await expect(news).toHaveAttribute('aria-current', 'location');
  await expect(page.locator('aside').first().getByText('動態')).toBeVisible();
  await expect(page.locator('aside').first().getByText('錢包與賬戶')).toHaveCount(0);
  await header.getByRole('link', { name: '產品手冊' }).click();
  await expect(page.locator('main h1')).toHaveText('產品概覽');
  await page.setViewportSize({ width: 360, height: 740 });
  await openPage(page, 'overview', 'en');
  await page.getByRole('navigation', { name: 'Top navigation' }).getByRole('link', { name: 'Announcements' }).click();
  await expect(page.locator('main h1')).toHaveText('公告中心');
  await expectNoOverflow(page);
});

test('13 · legacy CLI search works with v2 missing or invalid and IME does not open a result', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('textbox');
  const cases = [['en', 'Bitcoin'], ['zh-Hant', '支援幣種']];
  if (process.env.ANYDOCS_REVIEW_CASES === '1') cases.push(['zh-Hans', '支持币种']);
  for (const [lang, query] of cases) {
    await page.route('**/reader-runtime.json', (route) => route.fulfill({ json: { ask: lang === 'zh-Hant' } }));
    await page.route('**/search-find*', async (route) => {
      if (lang === 'en') return route.fulfill({ status: 404, body: '' });
      if (lang === 'zh-Hant') return route.fulfill({ json: { lang, version: 2, index: {} } });
      // Leave the actual CLI index intact, corrupt just the query options.
      const response = await route.fetch();
      const artifact = await response.json();
      artifact.search.strict.combineWith = 'invalid';
      return route.fulfill({ json: artifact });
    });
    const actualIndex = page.waitForResponse((response) => response.url().includes('/search-index') && response.ok());
    await openPage(page, 'overview', lang);
    const trigger = page.locator('aside button[data-docs-search-trigger]').first();
    if (lang === 'zh-Hant') await expect(trigger).toHaveAccessibleName('搜尋 / 問 AI');
    await trigger.click();
    await input.fill(query);
    const artifact = await (await actualIndex).json();
    expect(artifact.lang).toBe(lang);
    expect(artifact.docs.some((doc: { pageSlug: string }) => doc.pageSlug === 'tokens')).toBeTruthy();
    const target = dialog.locator('a[href*="/tokens#"], a[href*="/tokens/#"]').first();
    const title = lang === 'zh-Hans' ? '支持币种' : '支援幣種';
    await expect(target).toContainText(title);
    await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
    await expect(dialog).toBeVisible();
    await openSearchResult(page, target);
    await expect(page.locator('main h1')).toContainText(title);
    await expect(page.locator('main h2[id="網路與幣種"]')).toBeVisible();
    expect(errors).toEqual([]);
  }
});

test('13 · confirmed searches persist, cap at three and stay isolated from Ask and other languages', async ({ page }) => {
  // Only the optional feature flag is supplied. Search still uses the actual CLI or export index.
  await page.route('**/reader-runtime.json', (route) => route.fulfill({ json: { ask: true } }));
  const askRequests: string[] = [];
  await page.route('**/ask-api/**', (route) => {
    askRequests.push(route.request().postDataJSON().question);
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: result\ndata: {"type":"answer","answer_md":"Test response","citations":[{"citation_id":"cit_1","title":"Wallet source","url":"/zh-Hant/overview#錢包管理"},{"citation_id":"cit_2","title":"Unsupported source","url":"javascript:void(0)"}]}\n\nevent: done\ndata: {"ok":true}\n\n',
    });
  });
  await openPage(page, 'overview');
  const trigger = page.getByRole('button', { name: '搜尋 / 問 AI' });
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('textbox');
  await trigger.click();
  await expect(dialog.getByRole('tab')).toHaveCount(2);
  await expect(dialog.getByText('搜尋 / 問 AI', { exact: true }).first()).toHaveClass(/sr-only/);
  await expect(input).toHaveAttribute('placeholder', '輸入關鍵詞搜尋...');
  await expect(dialog.getByText('可搜尋頁面標題、章節標題和正文內容。')).toBeVisible();
  const ask = dialog.getByRole('tab', { name: '問 AI' });
  await ask.click();
  await expect(ask).toHaveAttribute('aria-selected', 'true');
  await input.fill('private draft');
  await ask.press('ArrowLeft');
  await expect(dialog.getByRole('tab', { name: '搜尋' })).toHaveAttribute('aria-selected', 'true');
  await expect(input).toHaveValue('');
  await input.fill('not confirmed');
  await ask.click();
  await expect(input).toHaveValue('private draft');
  await input.fill('test question');
  await dialog.getByRole('button', { name: '發送' }).click();
  await expect(dialog.getByText('Test response', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('link', { name: /Wallet source/ })).toHaveAttribute('href', '/zh-Hant/overview#錢包管理');
  await expect(dialog.getByText('Unsupported source', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('link', { name: /Unsupported source/ })).toHaveCount(0);
  await dialog.getByRole('tab', { name: '搜尋' }).click();
  await expect(input).toHaveValue('not confirmed');
  await page.keyboard.press('Escape');
  await trigger.click();
  await expect(input).toHaveValue('');
  await expect(dialog.getByRole('group', { name: '最近搜尋' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (const [index, term] of ['錢包', '支付', 'Bitcoin', '審批', 'bitcoin'].entries()) {
    await trigger.click();
    await input.fill(term);
    const result = dialog.getByRole('link').first();
    await expect(result).toBeVisible({ timeout: 12_000 });
    await expect(result).not.toHaveAttribute('href', /^\/zh-Hant\/?$/);
    await openSearchResult(page, result, index % 2 === 0 ? input : undefined);
  }
  await page.reload();
  await trigger.click();
  const recent = dialog.getByRole('group', { name: '最近搜尋' });
  await expect(recent.getByRole('button')).toHaveText(['清除記錄', 'bitcoin', '審批', '支付']);
  await recent.getByText('支付', { exact: true }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('支付');
  await expect(dialog.getByRole('link').first()).toContainText('支付');
  await page.keyboard.press('Escape');
  await openPage(page, 'overview', 'en');
  await page.getByRole('button', { name: 'Search / Ask AI' }).click();
  await expect(dialog.getByRole('group', { name: 'Recent searches' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await openPage(page, 'team');
  await trigger.click();
  await recent.getByText('清除記錄').click();
  await expect(input).toBeFocused();
  await expect(recent).toHaveCount(0);
  await page.keyboard.press('Escape');
  await trigger.click();
  await expect(recent).toHaveCount(0);
  expect(askRequests).toEqual(['test question']);
});

test('13 · single search modal, keyboard shortcut, no storage and no AI', async ({ page }) => {
  await page.route('**/reader-runtime.json', (route) => route.fulfill({ json: { ask: false } }));
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new Error('Storage disabled for test'); },
  }));
  await openPage(page);
  await expect(page.locator('aside button[data-docs-search-trigger]').first()).toBeEnabled();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await expect(page.locator('[role="dialog"]')).toHaveCount(1);
  await expect(dialog.getByRole('tab')).toHaveCount(0);
  // Both the Markdown and structured article contain Bitcoin. Verify both
  // hits without pinning their relative rank, then navigate by a unique term.
  await dialog.getByRole('textbox').fill('Bitcoin');
  await expect(dialog.getByRole('link').filter({ hasText: '支援幣種' }).first()).toBeVisible();
  await expect(dialog.getByRole('link').filter({ hasText: '表格範例' }).first()).toBeVisible();
  await dialog.getByRole('textbox').fill('Arbitrum');
  await expect(dialog.getByRole('link').filter({ hasText: '表格範例' })).toHaveCount(0);
  await expect(dialog.getByRole('link').first()).toContainText('支援幣種');
  await dialog.getByRole('textbox').press('Enter');
  await expect(page.locator('main h1')).toHaveText('支援幣種');
});

test('07 · a failed full-resolution image still allows zooming the cached preview', async ({ page }) => {
  await page.route('**/assets/example.svg', (route) => route.fulfill({ status: 404, body: '' }));
  await openPage(page, 'approve');
  const trigger = page.getByRole('button', { name: /預覽圖片/ });
  await expect.poll(() => trigger.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);
  await trigger.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('原圖暫時無法載入')).toBeVisible();
  const preview = dialog.locator('img:visible');
  const initial = await geometry(preview);
  await preview.click();
  expect((await geometry(preview)).width).toBeGreaterThan(initial.width);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('13 · narrow desktop shortcut, keyboard selection and project-specific storage', async ({ page }) => {
  await page.route('**/reader-runtime.json', (route) => route.fulfill({ json: { ask: false } }));
  await page.setViewportSize({ width: 800, height: 768 });
  await openPage(page, 'overview');
  const otherProject = 'anydocs:recent-searches:v1:another-manual:zh-Hant';
  await page.evaluate((key) => {
    localStorage.setItem(key, '["another project"]');
    localStorage.setItem('anydocs:recent-searches:v1:manual-fixture:zh-Hant', '{bad json');
  }, otherProject);
  await expect(page.locator('aside button[data-docs-search-trigger]').first()).toBeEnabled();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('textbox');
  await expect(input).toBeFocused();
  await expect(dialog.getByRole('group', { name: '最近搜尋' })).toHaveCount(0);
  await input.fill('錢包');
  const results = dialog.getByRole('link');
  await expect(results.nth(1)).toBeVisible();
  await input.press('ArrowDown');
  await expect(results.nth(1)).toHaveAttribute('aria-current', 'true');
  await openSearchResult(page, results.nth(1), input);
  await openPage(page);
  await page.locator('main button[data-docs-search-trigger]').click();
  await expect(dialog.getByText('錢包', { exact: true })).toBeVisible();
  await dialog.getByText('清除記錄', { exact: true }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), otherProject)).toBe('["another project"]');
});

test('13 · the shortcut honors the focused home or sidebar trigger and returns focus', async ({ page }) => {
  await page.route('**/reader-runtime.json', (route) => route.fulfill({ json: { ask: true } }));
  await openPage(page);
  const sidebar = page.locator('aside').getByRole('button', { name: '搜尋 / 問 AI' });
  const home = page.locator('main button[data-docs-search-trigger]');
  const dialog = page.getByRole('dialog');
  await expect(sidebar).toBeVisible();
  await expect(home).toBeVisible();
  await expect(home).toHaveAccessibleName('搜尋 / 問 AI');
  for (const trigger of [sidebar, home]) {
    await expect(trigger).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');
    await trigger.focus();
    await trigger.press('Control+k');
    await expect(dialog).toHaveCount(1);
    await expect(dialog.getByRole('tab')).toHaveCount(2);
    await expect(dialog.getByRole('textbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await home.click();
  await dialog.getByRole('tab', { name: '問 AI' }).click();
  await expect(dialog.getByRole('tab', { name: '問 AI' })).toHaveAttribute('aria-selected', 'true');
});

test('13 · a late AI configuration never closes an open search or discards input', async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/reader-runtime.json', async (route) => {
    await delayed;
    await route.fulfill({ json: { ask: true } });
  });
  await openPage(page);
  const home = page.locator('main button[data-docs-search-trigger]');
  const dialog = page.getByRole('dialog');
  await home.click();
  const input = dialog.getByRole('textbox');
  await input.fill('Bitcoin');
  await expect(dialog.getByRole('tab')).toHaveCount(0);
  release();
  // The other slot can upgrade immediately. The active dialog must survive.
  // Radix correctly hides the background from the accessibility tree until close.
  await expect(page.locator('aside button[data-docs-search-trigger]').first()).toHaveAttribute('aria-label', '搜尋 / 問 AI');
  await expect(input).toHaveValue('Bitcoin');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(home).toHaveAccessibleName('搜尋 / 問 AI');
  await expect(home).toBeFocused();
  await home.click();
  await expect(dialog.getByRole('tab')).toHaveCount(2);
});

test('07 · list, quote and table images can zoom, linked images keep their destination', async ({ page }) => {
  await openPage(page, 'markdown');
  const main = page.locator('main');
  await expect(main.locator('a button, button a')).toHaveCount(0);
  const linked = main.getByRole('link', { name: '支援', exact: true });
  await expect(linked).toHaveAttribute('href', 'https://example.org/help');
  await expect(linked.locator('img')).toHaveCount(1);
  for (const [selector, alt] of [['li', '清單圖示'], ['blockquote', '引用圖示'], ['td', '表內圖示']]) {
    const trigger = main.locator(selector).getByRole('button', { name: '預覽圖片 · ' + alt });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: alt });
    const icon = dialog.getByRole('img');
    await expect(icon).toBeVisible();
    await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(32);
    await dialog.getByRole('button', { name: '放大圖片' }).click();
    await expect.poll(async () => (await geometry(icon)).width).toBe(64);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  await main.getByRole('searchbox').fill('表內圖示');
  await expect(main.locator('tbody tr')).toHaveCount(1);
  await expect(main.locator('tbody tr')).toContainText('Picture');
});

test('03/13 · formatted and repeated section destinations match rendered headings and TOC', async ({ page }) => {
  for (const slug of ['anchors', 'markdown']) {
    await openPage(page, slug);
    const main = page.locator('main');
    for (const id of ['walletid', 'foobar', 'walletid-2', 'walletid-3']) {
      await expect(main.locator('h2#' + id)).toHaveCount(1);
      const link = main.locator('aside a[href="#' + id + '"]');
      await link.click();
      await expect(link).toHaveAttribute('aria-current', 'location');
      await expect(page).toHaveURL(new RegExp('#' + id + '$'));
    }
    await expect(main.locator('h2#not-a-section')).toHaveCount(0);
    await page.reload();
    await expect(main.locator('aside a[href="#walletid-3"]')).toHaveAttribute('aria-current', 'location');
  }
});

if (process.env.ANYDOCS_REVIEW_CASES === '1') {
  test('05 · exported table markup retains code breaks and supported styles in the Markdown-only reader', async ({ page }) => {
    await openPage(page, 'marks');
    await expect(page.locator('main h2#linebrbreak br')).toHaveCount(1);
    await expect(page.locator('main aside a[href="#linebrbreak"]')).toHaveText('Line break');
    const row = (label: string) => page.locator('tbody tr').filter({ has: page.getByRole('cell', { name: label, exact: true }) });
    await expect(row('Strike').locator('del')).toHaveText('old');
    await expect(row('Underline').locator('u')).toHaveText('note');
    await expect(row('Both').locator('em strong')).toHaveText('both');
    await expect(row('Code').locator('code')).toHaveText(['a', 'b']);
    expect(await row('Code').locator('td').last().innerText()).toBe('a\nb');
    const pipes = row('Pipes').locator('td');
    await expect(pipes).toHaveCount(2);
    expect(await pipes.last().textContent()).toBe('甲\\|（a|b\\|c\\\\|d\n`x`\\\\\\|<Tag><img src="literal">）乙');
    await expect(pipes.locator('strong code')).toHaveCount(2);
    await expect(pipes.locator('img, tag')).toHaveCount(0);
    expect(await row('Legacy').locator('code').textContent()).toBe('a\nb<br>');
    expect(await row('Edge').locator('td').last().textContent()).toBe('\nedge\n');
    await expect(row('CJK').locator('strong')).toHaveText('（备注）');
    await expect(row('CJK').locator('td').last()).toHaveText('中文（备注）测试');
    await expect(row('Amount').locator('strong')).toHaveText('BTC:');
    await expect(row('Amount').locator('td').last()).toHaveText('BTC:100');
    expect(await row('Adjacent').locator('del em').textContent()).toBe(' foo ');
    await expect(row('Adjacent').locator('del').last()).toHaveText('BTC');
    await expect(row('Literal').locator('u')).toHaveCount(0);
    await expect(row('Literal').locator('td').last()).toHaveText('<u>markup</u>');
    await expect(page.locator('tbody')).not.toContainText('&#10;');
  });

  test('06 · broken sources stay isolated and an invalid approval never yields a page', async ({ page, request }) => {
    for (const slug of ['invalid-draft', 'invalid-review', 'invalid-approval', 'invalid-approval-date', 'bad-json']) {
      const response = await request.get('/en/' + slug);
      expect(response.status(), slug).toBe(404);
      expect(await response.text()).not.toContain('_SENTINEL');
    }
    for (const slug of ['invalid-image', 'empty-old', 'unsupported-video']) {
      await openPage(page, slug);
      await expect(page.locator('main')).toContainText('此頁內容暫時無法顯示');
      await expect(page.locator('main')).not.toContainText(/SENTINEL|Yoopta|DocContentV1/);
    }
    for (const slug of ['empty-doc', 'old-blank', 'legacy-text', 'intro']) {
      await openPage(page, slug, 'en');
      await expect(page.locator('main')).not.toContainText(/SENTINEL|unavailable|Yoopta|DocContentV1/);
      if (slug === 'legacy-text') await expect(page.locator('main')).toContainText('**literal**');
    }
    await openPage(page, 'team', 'zh-Hans');
    await expect(page.locator('main')).toContainText('下一页');
  });

  test('14 · old unsupported destinations are inert and ordinary documentation links stay usable', async ({ page }) => {
    for (const slug of ['links', 'links-md']) {
      await openPage(page, slug, 'en');
      const main = page.locator('main');
      await expect(page.getByText('Old invalid URL', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Unsafe sidebar link', { exact: true })).toHaveCount(0);
      await expect(page.locator('a[href^="javascript:" i],a[href^="//"]')).toHaveCount(0);
      for (const label of ['Unusable', 'Protocol-relative']) {
        await expect(main.getByText(label, { exact: true })).toBeVisible();
        await expect(main.getByRole('link', { name: label, exact: true })).toHaveCount(0);
      }
      for (const [name, href] of [
        ['Web', 'https://example.org/docs'], ['Section', '#links'], ['Sibling', '../team'],
        ['Email', 'mailto:help@example.org'], ['Phone', 'tel:+12345'],
      ]) {
        await expect(main.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
      }
      await expect(page.locator('a[href*="/en/reference"]').first()).toBeAttached();
      await expect(page.locator('aside a[href="https://example.org/help"]').first()).toBeAttached();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Open navigation' }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('dialog').locator('a[href^="javascript:" i],a[href^="//"]')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 1920, height: 1080 });
    }
  });
}

for (const ask of [false, true]) {
  test(`03/13 · same-page search selects the requested end section with Ask ${ask ? 'on' : 'off'}`, async ({ page }) => {
    await page.setViewportSize({ width: 1360, height: 830 });
    await page.route('**/reader-runtime.json', route => route.fulfill({ json: { ask } }));
    await openPage(page, 'overview');
    if (ask) {
      await expect(page.locator('aside button[data-docs-search-trigger]').first()).toHaveAttribute('aria-label', '搜尋 / 問 AI');
    }
    const toc = page.locator('main aside');
    const selected = toc.locator('a[aria-current="location"]');
    await toc.getByText('團隊管理', { exact: true }).click();
    await expect(selected).toHaveText('團隊管理');
    for (const keyboard of [true, false]) {
      await page.keyboard.press('Control+k');
      const dialog = page.getByRole('dialog');
      const input = dialog.getByRole('textbox');
      await input.fill('配置收款流程');
      const result = dialog.getByRole('link').first();
      await expect(result).toContainText('支付引擎');
      await openSearchResult(page, result, keyboard ? input : undefined);
      await expect(selected).toHaveText('支付引擎');
      const heading = page.locator('main [id="支付引擎"]').first();
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      // The target can align with its scroll margin before the document ends.
      await expect.poll(() => heading.evaluate((element) => {
        const { top, left } = element.getBoundingClientRect();
        const aligned = Math.abs(top - parseFloat(getComputedStyle(element).scrollMarginTop)) < 2;
        const atEnd = document.documentElement.scrollHeight - innerHeight - scrollY < 2;
        return (aligned || atEnd) && element.contains(document.elementFromPoint(left + 8, top + 6));
      })).toBe(true);
      if (keyboard) {
        // The second selection reuses the hash after the user scrolls away.
        await page.keyboard.press('Home');
        await expect.poll(() => page.evaluate(() => Math.abs(scrollY))).toBeLessThan(2);
        await expect(selected).toHaveText('錢包管理');
      }
    }
    await page.goBack();
    await expect(selected).toHaveText('團隊管理');
    await page.goForward();
    await expect(selected).toHaveText('支付引擎');
  });
}

test('03/13 · selecting Mixed emphasis on the same page selects #foobar', async ({ page }) => {
  await openPage(page, 'anchors');
  const toc = page.locator('main aside');
  await toc.locator('a[href="#walletid"]').click();
  await expect(toc.locator('a[href="#walletid"]')).toHaveAttribute('aria-current', 'location');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Mixed emphasis');
  const link = dialog.locator('a[href$="#foobar"]').first();
  await expect(link).toContainText('Mixed emphasis');
  await openSearchResult(page, link);
  await expect(toc.locator('a[href="#foobar"]')).toHaveAttribute('aria-current', 'location');
  await expect(page.locator('main h2#foobar')).toBeFocused();
});

if (process.env.ANYDOCS_BUILD_ASK === '1') {
  for (const platform of ['MacIntel', 'Linux x86_64']) {
    test('13 · build-time Ask hydrates with the right shortcut on ' + platform, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => {
        if (message.type() === 'error' && /hydration|hydrated|#418/i.test(message.text())) errors.push(message.text());
      });
      await page.addInitScript(value => Object.defineProperty(navigator, 'platform', { value }), platform);
      for (const slug of ['', 'overview']) {
        await openPage(page, slug, 'en');
        const trigger = page.getByRole('button', { name: 'Search / Ask AI' }).first();
        await expect(trigger).toBeEnabled();
        await expect(trigger).toContainText(platform === 'MacIntel' ? '⌘K' : 'Ctrl K');
        await page.keyboard.press(platform === 'MacIntel' ? 'Meta+k' : 'Control+k');
        const dialog = page.getByRole('dialog');
        await expect(dialog).toHaveCount(1);
        await expect(dialog.getByRole('tab', { name: 'Ask AI' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
      expect(errors).toEqual([]);
    });
  }
}
