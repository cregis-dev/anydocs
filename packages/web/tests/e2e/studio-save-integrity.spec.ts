import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { buildLocalApiUrl, e2eProjectRoot, holdNextLocalResponse, studioUrl, waitForCliStudioReady, waitForStudioSaved } from './support/studio';
import { isCliStudio } from './support/studio-mode';

test.skip(!isCliStudio, 'Needs the isolated CLI Studio fixture.');

const id = 'save-integrity';
const doc = (lang = 'en') => path.join(e2eProjectRoot, 'pages', lang, id + '.json');
const tree = (lang = 'en') => path.join(e2eProjectRoot, 'navigation', lang + '.json');
const read = async (filename: string) => JSON.parse(await readFile(filename, 'utf8'));
const fixture = { id, slug: id, title: 'Save integrity', lang: 'en', status: 'draft', content: { version: 1, blocks: [] } };
const menu = (page: Page) => page.getByTestId('studio-nav-page-menu-trigger-' + id);
const title = (page: Page) => page.getByTestId('studio-page-title-input');
const switcher = (page: Page) => page.getByTestId('studio-language-switcher');

async function openSettings(page: Page) {
  await menu(page).click();
  await page.getByTestId('studio-nav-page-edit-button-' + id).click();
  await expect(title(page)).toBeVisible();
}

async function renameGroup(page: Page, value: string) {
  await page.getByTestId('studio-nav-section-menu-trigger-0').click();
  await page.getByTestId('studio-nav-section-rename-button-0').click();
  await page.getByPlaceholder('Group', { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}

async function withFixture(page: Page, exercise: () => Promise<void>) {
  const config = path.join(e2eProjectRoot, 'anydocs.config.json');
  const workflow = path.join(e2eProjectRoot, 'anydocs.workflow.json');
  const files = [config, workflow, tree(), tree('zh-Hant'), doc(), doc('zh-Hant'), path.join(e2eProjectRoot, 'pages/en', id + '-copy.json')];
  const originals = await Promise.all(files.map(file => readFile(file).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  })));
  try {
    const nav = await read(tree());
    nav.items.push({ type: 'page', pageId: id });
    await writeFile(doc(), JSON.stringify(fixture));
    await writeFile(tree(), JSON.stringify(nav));
    await exercise();
  } finally {
    await page.close();
    await Promise.all(files.map((file, i) => originals[i] === null
      ? rm(file, { force: true })
      : writeFile(file, originals[i]!)));
  }
}

test('full page PUT cannot publish changed SEO under the prior approval @p0', async ({ page, request }) => {
  await withFixture(page, async () => {
    const original = { ...fixture, status: 'published', seo: { title: 'Original' },
      review: { required: true, sourceType: 'legacy-import', sourceId: 'test', approvedAt: '2026-12-01' } };
    const url = buildLocalApiUrl('page', { lang: 'en', pageId: id });
    const revised = { ...original, seo: { title: 'Revised' } };
    await writeFile(doc(), JSON.stringify(original));
    const rejected = await request.put(url, { data: revised });
    expect(rejected.status()).toBe(400);
    expect(await rejected.json()).toMatchObject({ details: { rule: 'page-review-must-be-approved-before-publication' } });
    expect(await read(doc())).toEqual(original);

    const pending = await request.put(url, { data: { ...revised, status: 'in_review' } });
    expect(pending.ok()).toBeTruthy();
    expect((await read(doc())).review.approvedAt).toBeUndefined();
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await menu(page).click();
    await page.getByTestId('studio-nav-page-approve-button-' + id).click();
    await expect.poll(() => read(doc())).toMatchObject({
      status: 'published', seo: revised.seo, review: { required: true, approvedAt: expect.any(String) },
    });
    expect((await read(doc())).review.approvedAt).not.toBe(original.review.approvedAt);
  });
});

test('sidebar approval persists the current draft before publication @p0', async ({ page }) => {
  await withFixture(page, async () => {
    await writeFile(doc(), JSON.stringify({ ...fixture, status: 'in_review',
      review: { required: true, sourceType: 'ai-generated', sourceId: 'test' } }));
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await openSettings(page);
    await title(page).fill('Reviewed latest draft');
    await menu(page).click();
    await page.getByTestId('studio-nav-page-approve-button-' + id).click();
    await expect.poll(async () => (await read(doc())).review?.approvedAt).toBeTruthy();
    await waitForStudioSaved(page);
    expect(await read(doc())).toMatchObject({ status: 'published', title: 'Reviewed latest draft' });
    await page.reload();
    await openSettings(page);
    await expect(title(page)).toHaveValue('Reviewed latest draft');
  });
});

test('an invalid approval date remains editable for explicit reapproval @p0', async ({ page }) => {
  await withFixture(page, async () => {
    const invalid = { ...fixture, status: 'published', review: {
      required: true, sourceType: 'legacy-import', sourceId: 'test', approvedAt: '2026-02-30',
    } };
    await writeFile(doc(), JSON.stringify(invalid));
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await openSettings(page);
    await expect(page.getByTestId('studio-settings-sidebar').getByText('Needs Review', { exact: true })).toBeVisible();
    expect(await read(doc())).toEqual(invalid);
    await menu(page).click();
    await page.getByTestId('studio-nav-page-approve-button-' + id).click();
    await expect.poll(async () => (await read(doc())).review?.approvedAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('studio-settings-sidebar').getByText('Approved', { exact: true })).toBeVisible();
    expect((await read(doc())).content).toEqual(fixture.content);
  });
});

test('late sidebar status response preserves a newer edit @p0', async ({ page }) => {
  await withFixture(page, async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await openSettings(page);
    const pending = await holdNextLocalResponse(page, 'page', 'PUT');
    try {
      await menu(page).click();
      await page.getByTestId('studio-nav-page-status-in_review-button-' + id).click();
      await pending.wait();
      await title(page).fill('Edited while saving');
    } finally {
      pending.release();
    }
    await waitForStudioSaved(page);
    await expect(title(page)).toHaveValue('Edited while saving');
    expect(await read(doc())).toMatchObject({ status: 'in_review', title: 'Edited while saving' });
  });
});

test('removing the active locale never redirects navigation edits into its fallback @p0', async ({ page, request }) => {
  await withFixture(page, async () => {
    const original = await read(tree());
    const enabled = await request.put(buildLocalApiUrl('project', {}), {
      data: { languages: ['en', 'zh-Hant'], defaultLanguage: 'en' },
    });
    expect(enabled.ok()).toBeTruthy();
    await mkdir(path.dirname(doc('zh-Hant')), { recursive: true });
    await writeFile(doc('zh-Hant'), JSON.stringify({ ...fixture, lang: 'zh-Hant', title: '繁體頁面' }));
    const traditional = { version: 1, items: [{ type: 'section', title: '繁體導航', children: [{ type: 'page', pageId: id }] }] };
    await writeFile(tree('zh-Hant'), JSON.stringify(traditional));
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await switcher(page).click();
    await page.getByRole('option', { name: '繁體中文', exact: true }).click();
    await expect(page.getByTestId('studio-nav-section-0')).toContainText('繁體導航');
    const pending = await holdNextLocalResponse(page, 'project', 'PUT');
    try {
      await page.getByTestId('studio-open-project-settings-button').click();
      await page.getByRole('checkbox', { name: /繁體中文/ }).uncheck();
      await pending.wait();
      await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
      const trigger = page.getByTestId('studio-nav-section-menu-trigger-0');
      if (await trigger.isVisible() && await trigger.isEnabled() && !(await trigger.evaluate(el => !!el.closest('[inert]')))) {
        await renameGroup(page, 'Unexpected cross-language edit');
      }
    } finally {
      pending.release();
    }
    await expect(switcher(page)).toContainText('EN');
    await expect(switcher(page)).toBeEnabled();
    await waitForStudioSaved(page);
    expect(await read(tree())).toEqual(original);
    expect(await read(tree('zh-Hant'))).toEqual(traditional);
    await expect(page.getByTestId('studio-nav-section-0')).toContainText(original.items[0].title);
  });
});

test('deleting a page preserves unsaved edits to the surrounding navigation @p0', async ({ page }) => {
  await withFixture(page, async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await renameGroup(page, 'Keep my navigation edit');
    await menu(page).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByTestId('studio-nav-page-delete-button-' + id).click();
    await expect(menu(page)).toHaveCount(0);
    await waitForStudioSaved(page);
    expect((await read(tree())).items[0].title).toBe('Keep my navigation edit');
    expect(JSON.stringify(await read(tree()))).not.toContain(id);
  });
});

test('saving an active draft holds the language switch until newer edits reach disk @p0', async ({ page }) => {
  await withFixture(page, async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await openSettings(page);
    const pending = await holdNextLocalResponse(page, 'page', 'PUT');
    const writes: string[] = [];
    page.on('request', request => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/local/page') {
        writes.push(request.postData() ?? '');
      }
    });
    try {
      await title(page).fill('Editing once');
      await pending.wait();
      await expect(switcher(page)).toBeDisabled();
      await title(page).fill('Latest revision');
    } finally {
      pending.release();
    }
    await waitForStudioSaved(page);
    await expect(switcher(page)).toBeEnabled();
    expect((await read(doc())).title).toBe('Latest revision');
    expect(writes).toHaveLength(2);
    expect(writes[0]).toContain('Editing once');
    expect(writes[1]).toContain('Latest revision');
  });
});

test('a failed navigation save can be discarded without changing the saved tree @p0', async ({ page }) => {
  await withFixture(page, async () => {
    const saved = await read(tree());
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await page.route('**/api/local/navigation?*', route => route.request().method() === 'PUT'
      ? route.fulfill({ status: 400, json: { error: 'Unable to save this tree' } })
      : route.continue());
    await renameGroup(page, 'Unsaved revision');
    await expect(page.getByTestId('studio-save-status')).toContainText('Navigation save failed');
    await expect(switcher(page)).toBeDisabled();
    await page.getByRole('button', { name: 'Discard unsaved navigation' }).click({ timeout: 5000 });
    await expect(switcher(page)).toBeEnabled();
    await expect(page.getByTestId('studio-nav-section-0')).toContainText(saved.items[0].title);
    await waitForStudioSaved(page);
    expect(await read(tree())).toEqual(saved);
  });
});

test('a pending copy cannot overwrite newer navigation or cross locales @p0', async ({ page }) => {
  await withFixture(page, async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    const pending = await holdNextLocalResponse(page, 'page', 'PUT');
    try {
      await menu(page).click();
      await page.getByTestId('studio-nav-page-duplicate-button-' + id).click();
      await pending.wait();
      await expect(switcher(page)).toBeDisabled();
      await renameGroup(page, 'Changed during copy');
    } finally {
      pending.release();
    }
    await expect(page.getByTestId('studio-nav-page-menu-trigger-' + id + '-copy')).toBeVisible();
    await waitForStudioSaved(page);
    expect((await read(tree())).items[0].title).toBe('Changed during copy');
    expect(JSON.stringify(await read(tree()))).toContain(id + '-copy');
  });
});

test('page settings never expose the previous page while loading a different one @p0', async ({ page }) => {
  await withFixture(page, async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await openSettings(page);
    await expect(title(page)).toHaveValue(fixture.title);
    const pending = await holdNextLocalResponse(page, 'page', 'GET');
    try {
      await page.getByTestId('studio-nav-page-menu-trigger-welcome').click();
      await page.getByTestId('studio-nav-page-edit-button-welcome').click();
      await pending.wait();
      await expect(title(page)).toHaveCount(0);
    } finally {
      pending.release();
    }
    await expect(title(page)).toHaveValue('Welcome');
  });
});

test('changes to an approved publication require a new review and never inherit approval @p0', async ({ page }) => {
  await withFixture(page, async () => {
    const published = { ...fixture, status: 'published', review: {
      required: true, sourceType: 'ai-generated', sourceId: 'test', approvedAt: '2026-12-19T12:00:00Z',
    } };
    await writeFile(doc(), JSON.stringify(published));
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await openSettings(page);
    await title(page).fill('Needs another review');
    await expect(page.getByTestId('studio-save-status')).toContainText('Save failed');
    await expect(page.getByRole('alert').filter({ hasText: 'review' })).toBeVisible();
    await expect(page.getByTestId('studio-settings-sidebar').getByText('Needs Review', { exact: true })).toBeVisible();
    expect(await read(doc())).toEqual(published);
    await menu(page).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByTestId('studio-nav-page-status-in_review-button-' + id).click();
    await waitForStudioSaved(page);
    const saved = await read(doc());
    expect(saved).toMatchObject({ title: 'Needs another review', status: 'in_review' });
    expect(saved.review.approvedAt).toBeUndefined();
  });
});
