import { readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';

import type { DocContentV1 } from '@anydocs/core';
import { expect, test } from '@playwright/test';

import { buildLocalApiUrl, e2eProjectRoot, studioUrl, waitForCliStudioReady, waitForStudioSaved } from './support/studio';
import { isCliStudio } from './support/studio-mode';

const pagePath = path.join(e2eProjectRoot, 'pages', 'en', 'editor-regression.json');

async function readDocument(): Promise<DocContentV1> {
  const { content } = JSON.parse(await readFile(pagePath, 'utf8')) as { content: DocContentV1 };
  return content;
}

function inspectDocument(content: DocContentV1) {
  const table = content.blocks.find((block) => block.type === 'table');
  if (!table) throw new Error('Editor Regression must include a table');
  // The editor omits the optional false header flag on ordinary cells.
  for (const row of table.rows) {
    for (const cell of row.cells) cell.header ??= false;
  }
  const target = table.rows[1].cells[1];
  const { children } = target;
  target.children = [];
  return {
    unchanged: content,
    value: children.map((node) => node.type === 'text' ? node.text : '').join(''),
  };
}

test('[P1] a broken sibling cannot disable Studio or replace its content with an empty page @p1', async ({ page, request }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  const fixture = { lang: 'en', title: 'Bad legacy image', id: 'a-damaged', slug: 'a-damaged', status: 'draft',
    content: { one: { id: 'one', type: 'Image', value: [{ type: 'image', props: {}, children: [{ text: '' }] }],
      meta: { depth: 0, order: 0 } } }, render: { markdown: 'STALE_IMAGE_MARKER' } };
  const directory = path.dirname(pagePath);
  const source = JSON.stringify(fixture);
  const navFile = path.join(e2eProjectRoot, 'navigation/en.json');
  const navBytes = await readFile(navFile, 'utf8');
  const nav = JSON.parse(navBytes);
  nav.items.push({ type: 'page', pageId: fixture.id });
  const brokenFile = path.join(directory, 'a-damaged.json');
  const invalidFile = path.join(directory, 'a-corrupt.json');
  await writeFile(brokenFile, source, { flag: 'wx' });
  try {
    await writeFile(invalidFile, '{', { flag: 'wx' });
    try {
      await writeFile(navFile, JSON.stringify(nav));
      await page.goto(studioUrl);
      await waitForCliStudioReady(page);
      const log = page.getByRole('alert').filter({ hasText: 'a-damaged.json' });
      await expect(log).toContainText('Unreadable content');
      await expect(log).toContainText('a-corrupt.json');
      await expect(log).toContainText('Invalid JSON');
      await page.getByRole('button', { name: 'Editor Regression', exact: true }).click();
      await expect(page.locator('[data-anydocs-editor-host] table td').last()).toBeVisible();
      await expect(page.getByRole('button', { name: fixture.id, exact: true })).toBeDisabled();
      await expect(page.getByTestId('studio-nav-page-menu-trigger-' + fixture.id)).toBeDisabled();
      const resource = buildLocalApiUrl('page', { lang: 'en', pageId: fixture.id });
      expect((await request.get(resource)).ok()).toBeFalsy();
      const replacement = { ...fixture, content: { version: 1, blocks: [] } };
      expect((await request.put(resource, { data: replacement })).ok()).toBeFalsy();
      expect(await readFile(brokenFile, 'utf8')).toBe(source);
      expect(await readFile(invalidFile, 'utf8')).toBe('{');
    } finally {
      await writeFile(navFile, navBytes);
      await unlink(invalidFile);
    }
  } finally {
    await unlink(brokenFile);
  }
});

test('[P0] editing one multiline cell preserves all other blocks through autosave and reload @p0', async ({ page }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  test.setTimeout(75_000);
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  const before = inspectDocument(await readDocument());
  expect(before.value).toBe('CLI Studio');
  expect(before.unchanged.blocks.map((block) => block.type)).toEqual([
    'heading', 'paragraph', 'heading', 'heading', 'list', 'list', 'list', 'blockquote',
    'codeBlock', 'codeGroup', 'image', 'table', 'callout', 'divider', 'mermaid',
  ]);
  const openEditor = async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await page.getByRole('button', { name: 'Editor Regression', exact: true }).click();
  };
  const cell = page.locator('[data-anydocs-editor-host] table td').last();
  await openEditor();
  await expect(cell).toContainText('CLI Studio', { timeout: 30_000 });
  await cell.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await expect(page.locator('[data-anydocs-slash-menu]')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/eth');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('USDT');
  await waitForStudioSaved(page);
  const expected = { ...before, value: 'CLI Studio\n/\n/eth\nUSDT' };
  await expect.poll(async () => inspectDocument(await readDocument())).toEqual(expected);
  await openEditor();
  await expect(cell).toContainText('USDT');
  expect(await cell.innerText()).toContain(expected.value);
  expect(inspectDocument(await readDocument())).toEqual(expected);
  // Tab inside a different cell must not turn a slash into a heading.
  const header = page.locator('[data-anydocs-editor-host] table th').first();
  await header.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.keyboard.press('Tab');
  await waitForStudioSaved(page);
  await openEditor();
  await expect(header).toContainText('/');
  await expect(cell).toContainText('/eth');
  await cell.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('table-slash-reopened.png'), animations: 'disabled' });
  expect(errors).toEqual([]);
});

test('[P0] editing a code group keeps both examples intact after saving and reopening @p0', async ({ page }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  test.setTimeout(60_000);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  const expectedDoc = await readDocument();
  const expected = expectedDoc.blocks.find(block => block.type === 'codeGroup');
  if (!expected) throw new Error('Missing code group fixture');
  const api = expected.items.find(item => item.title === 'API');
  if (!api) throw new Error('Missing API example');
  expect(api.code).toContain('page_set_status');

  const open = async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await page.getByRole('button', { name: 'Editor Regression', exact: true }).click();
  };
  await open();
  const code = page.locator('[data-anydocs-editor-host] pre').filter({ hasText: 'page_set_status' });
  await expect(code).toBeVisible({ timeout: 30_000 });
  await code.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' // edited');
  await page.keyboard.press('Enter');
  await page.keyboard.type('return result');
  const pasted = ';\n\n  finish();';
  await code.evaluate((node, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data });
    // Gecko drops the supplied clipboardData on synthetic events.
    if (event.clipboardData?.getData('text/plain') !== text) {
      Object.defineProperty(event, 'clipboardData', { value: data });
    }
    node.closest('[contenteditable="true"]')!.dispatchEvent(event);
  }, pasted);
  api.code += ' // edited\nreturn result' + pasted;
  await waitForStudioSaved(page);
  const result = inspectDocument(expectedDoc);
  await expect.poll(async () => inspectDocument(await readDocument())).toEqual(result);
  await open();
  await expect(code).toContainText('finish();');
  expect(inspectDocument(await readDocument())).toEqual(result);
  expect(errors).toEqual([]);
});

test('[P1] an ordinary paragraph still offers slash commands and saves the chosen heading @p1', async ({ page }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  const id = 'paragraph-slash-control';
  const title = 'Paragraph slash control';
  const file = path.join(e2eProjectRoot, 'pages/en', id + '.json');
  const navFile = path.join(e2eProjectRoot, 'navigation/en.json');
  const original = await readFile(navFile);
  const nav = JSON.parse(original.toString());
  nav.items.push({ type: 'page', pageId: id });
  await writeFile(file, JSON.stringify({
    id, title, slug: id, lang: 'en', status: 'draft',
    content: { version: 1, blocks: [{ type: 'paragraph', children: [{ type: 'text', text: 'Start here' }] }] },
  }), { flag: 'wx' });
  try {
    await writeFile(navFile, JSON.stringify(nav));
    const open = async () => {
      await page.goto(studioUrl);
      await waitForCliStudioReady(page);
      await page.getByRole('button', { name: title, exact: true }).click();
      await expect(page.locator('[data-anydocs-editor-host]')).toContainText('Start here');
    };
    await open();
    const blocks = page.locator('[data-anydocs-editor-host] [data-slate-editor] > [data-slate-node="element"]');
    // Click the full-width paragraph beyond the text. End can scroll the page
    // instead of moving the caret on macOS.
    await expect(blocks.first()).toHaveText('Start here');
    await blocks.first().click();
    await expect.poll(() => blocks.first().evaluate((block) => {
      const selection = window.getSelection();
      return selection?.isCollapsed && block.contains(selection.anchorNode) &&
        selection.anchorOffset === block.textContent?.length;
    })).toBe(true);
    await page.keyboard.press('Enter');
    await expect(blocks).toHaveCount(2);
    await expect(blocks.last().locator('[data-slate-zero-width]')).toBeAttached();
    // Slate can commit the new line one frame before it moves the DOM caret.
    await expect.poll(() => blocks.last().evaluate((block) => {
      const selection = window.getSelection();
      return selection?.isCollapsed && block.contains(selection.anchorNode);
    })).toBe(true);
    await page.keyboard.type('/');
    const menu = page.locator('[data-anydocs-slash-menu]');
    await expect(menu).toBeVisible();
    await menu.getByRole('option', { name: /Heading 2/ }).click();
    await page.keyboard.type('Selected heading');
    await waitForStudioSaved(page);
    await expect.poll(async () => JSON.parse(await readFile(file, 'utf8')).content.blocks).toMatchObject([
      { type: 'paragraph', children: [{ text: 'Start here' }] },
      { type: 'heading', level: 2, children: [{ text: 'Selected heading' }] },
    ]);
    await open();
    await expect(page.locator('[data-anydocs-editor-host]')).toContainText('Selected heading');
  } finally {
    await page.close();
    await writeFile(navFile, original);
    await unlink(file);
  }
});
