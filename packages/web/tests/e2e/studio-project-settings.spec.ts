import { existsSync } from 'node:fs';
import { readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import {
  buildLocalApiUrl,
  e2eProjectRoot,
  holdNextLocalResponse,
  studioUrl,
  waitForCliStudioReady,
  waitForStudioSaved,
} from './support/studio';
import { isCliStudio } from './support/studio-mode';

const configPath = path.join(e2eProjectRoot, 'anydocs.config.json');

test.describe.configure({ mode: 'serial' });

test('[P0] cli studio persists project settings and reader theme fields @p0', async ({ page }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  test.setTimeout(60000);

  await page.goto(studioUrl);
  await waitForCliStudioReady(page);

  await page.getByTestId('studio-open-project-settings-button').click();
  await expect(page.getByTestId('studio-settings-sidebar')).toBeVisible();

  await page.getByTestId('studio-project-name-input').fill('Anydocs E2E Workspace');

  await page.getByTestId('studio-project-settings-section-reader').click();
  await page.getByTestId('studio-project-theme-trigger').click();
  await page.getByRole('option', { name: 'Classic Docs' }).click();

  await page.getByTestId('studio-project-settings-section-branding').click();
  await page.getByTestId('studio-site-title-input').fill('Regression Docs');
  await page.getByTestId('studio-home-label-input').fill('Back to Docs');
  await expect(page.getByTestId('studio-classic-docs-logo-src-input')).toBeVisible();

  await page.getByTestId('studio-project-code-theme-trigger').click();
  await page.getByRole('option', { name: 'GitHub Light' }).click();

  await page.getByTestId('studio-classic-docs-logo-src-input').fill('/brand/regression.svg');
  await page.getByTestId('studio-classic-docs-logo-alt-input').fill('Regression mark');

  const showSearchToggle = page.getByTestId('studio-classic-docs-show-search-toggle');
  if (await showSearchToggle.isChecked()) {
    await showSearchToggle.uncheck();
  }

  await page.getByTestId('studio-classic-docs-primary-color-input').fill('#112233');
  await page.getByTestId('studio-classic-docs-primary-foreground-color-input').fill('#f8fafc');
  await page.getByTestId('studio-classic-docs-accent-color-input').fill('#dde7f0');
  await page.getByTestId('studio-classic-docs-accent-foreground-color-input').fill('#1f2937');
  await page.getByTestId('studio-classic-docs-sidebar-active-color-input').fill('#0f172a');
  await page.getByTestId('studio-classic-docs-sidebar-active-foreground-color-input').fill('#ffffff');

  await page.getByTestId('studio-project-settings-section-build').click();
  await page.getByTestId('studio-build-output-dir-input').fill('dist');

  await waitForStudioSaved(page);

  const persistedConfig = JSON.parse(await readFile(configPath, 'utf8')) as {
    name: string;
    site?: {
      theme?: {
        id?: string;
        codeTheme?: string;
        branding?: {
          siteTitle?: string;
          homeLabel?: string;
          logo?: {
            src?: string;
            alt?: string;
          };
        };
        chrome?: {
          showSearch?: boolean;
        };
        colors?: Record<string, string>;
      };
    };
    build?: {
      outputDir?: string;
    };
  };

  expect(persistedConfig.name).toBe('Anydocs E2E Workspace');
  expect(persistedConfig.site?.theme?.id).toBe('classic-docs');
  expect(persistedConfig.site?.theme?.codeTheme).toBe('github-light');
  expect(persistedConfig.site?.theme?.branding).toMatchObject({
    siteTitle: 'Regression Docs',
    homeLabel: 'Back to Docs',
    logoSrc: '/brand/regression.svg',
    logoAlt: 'Regression mark',
  });
  expect(persistedConfig.site?.theme?.chrome?.showSearch).toBe(false);
  expect(persistedConfig.site?.theme?.colors).toMatchObject({
    primary: '#112233',
    primaryForeground: '#f8fafc',
    accent: '#dde7f0',
    accentForeground: '#1f2937',
    sidebarActive: '#0f172a',
  });
  expect(persistedConfig.build?.outputDir).toBe('dist');

  await page.reload();
  await waitForCliStudioReady(page);
  await page.getByTestId('studio-open-project-settings-button').click();

  await expect(page.getByTestId('studio-project-name-input')).toHaveValue('Anydocs E2E Workspace');
  await page.getByTestId('studio-project-settings-section-branding').click();
  await expect(page.getByTestId('studio-site-title-input')).toHaveValue('Regression Docs');
  await expect(page.getByTestId('studio-home-label-input')).toHaveValue('Back to Docs');
  await expect(page.getByTestId('studio-project-code-theme-trigger')).toContainText('GitHub Light');
  await expect(page.getByTestId('studio-classic-docs-logo-src-input')).toHaveValue('/brand/regression.svg');
  await page.getByTestId('studio-project-settings-section-reader').click();
  await expect(page.getByTestId('studio-project-theme-trigger')).toContainText('Classic Docs');
  await page.getByTestId('studio-project-settings-section-build').click();
  await expect(page.getByTestId('studio-build-output-dir-input')).toHaveValue('dist');
});

// CLI scenarios share a temp project. Restore the unkeyed group as well as
// settings after each case so a retry starts from the same project.
const navigationPath = path.join(e2eProjectRoot, 'navigation', 'en.json');
const classicTest = test.extend({
  page: async ({ page }, runTest) => {
    if (!isCliStudio) return runTest(page);
    const files = [configPath, path.join(e2eProjectRoot, 'anydocs.workflow.json'), navigationPath];
    const snapshot = await Promise.all(files.map((file) => readFile(file)));
    try {
      await runTest(page);
    } finally {
      await page.close();
      await Promise.all(files.map((file, index) => writeFile(file, snapshot[index])));
    }
  },
});

classicTest('[P1] a missing translated group shows a recoverable error and permits completing both languages @p1', async ({ page, request }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  test.setTimeout(75_000);
  const secondary = path.join(e2eProjectRoot, 'navigation/zh-Hant.json');
  const before = await readFile(secondary, 'utf8').catch(() => null);
  const secondaryPages = path.join(e2eProjectRoot, 'pages/zh-Hant');
  const pagesExisted = existsSync(secondaryPages);
  const config = async () => JSON.parse(await readFile(configPath, 'utf8'));
  const createGroup = async () => {
    await page.getByTestId('studio-create-menu-trigger').click();
    await page.getByTestId('studio-create-group-button').click();
    await page.getByPlaceholder('Group', { exact: true }).fill('Announcements');
    await page.getByLabel('Group ID (optional)').fill('news-review');
    await page.getByRole('button', { name: 'Create Group', exact: true }).click();
    await waitForStudioSaved(page);
  };
  const settings = async () => {
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByTestId('studio-project-settings-section-reader').click();
  };
  const addNews = async () => {
    await page.getByRole('button', { name: 'Add Group', exact: true }).click();
    const target = page.getByText('Target Group', { exact: true }).locator('..').getByRole('combobox');
    if (!(await target.innerText()).includes('news-review')) {
      await target.click();
      await page.getByRole('option', { name: 'Announcements (news-review)', exact: true }).click();
    }
  };
  const switcher = page.getByTestId('studio-language-switcher');
  try {
    const seed = await request.put(buildLocalApiUrl('project', {}), { data: {
      languages: ['en', 'zh-Hant'], site: { theme: { id: 'classic-docs' }, navigation: { topNav: [] } },
    } });
    expect(seed.ok()).toBeTruthy();
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await createGroup();
    await settings();
    await addNews();
    await expect(page.getByTestId('studio-save-status')).toContainText('Project save failed');
    const error = page.getByRole('alert').filter({ hasText: 'news-review' });
    await expect(error).toContainText('zh-Hant');
    await error.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('translated-navigation.png'), animations: 'disabled' });
    await expect(switcher).toBeDisabled();
    expect((await config()).site.navigation?.topNav ?? []).toEqual([]);
    await error.getByRole('button', { name: 'Undo top navigation changes' }).click();
    await waitForStudioSaved(page);
    await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
    await expect(switcher).toBeEnabled();
    await switcher.click();
    await page.getByRole('option', { name: '繁體中文', exact: true }).click();
    await expect(switcher).toContainText('繁體中文');
    await expect(switcher).toBeEnabled();
    await createGroup();
    await settings();
    await addNews();
    await expect.poll(async () => (await config()).site.navigation?.topNav).toMatchObject([{ groupId: 'news-review' }]);
    await waitForStudioSaved(page);
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await settings();
    await expect(page.getByText('Announcements (news-review)', { exact: true })).toBeVisible();
    const english = page.getByRole('textbox', { name: 'Label (EN)', exact: true }).last();
    const savedLabel = await english.inputValue();
    await english.fill('');
    const labelError = page.getByRole('alert').filter({ hasText: 'label for en' });
    await expect(labelError).toBeVisible();
    await expect(english).toHaveAttribute('aria-invalid', 'true');
    await labelError.getByRole('button', { name: 'Undo top navigation changes' }).click();
    await waitForStudioSaved(page);
    await expect(english).toHaveValue(savedLabel);
    await expect(switcher).toBeEnabled();
  } finally {
    await page.close();
    if (before === null) await unlink(secondary).catch(() => {});
    else await writeFile(secondary, before);
    if (!pagesExisted) await rmdir(secondaryPages).catch(() => {});
  }
});

classicTest('[P1] Classic header links can be configured, reloaded and removed in Studio @p1', async ({ page }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  test.setTimeout(60_000);
  const openSettings = async () => {
    await page.goto(studioUrl);
    await waitForCliStudioReady(page);
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByTestId('studio-project-settings-section-reader').click();
  };
  await openSettings();
  await page.getByTestId('studio-project-theme-trigger').click();
  await page.getByRole('option', { name: 'Classic Docs' }).click();
  await waitForStudioSaved(page);
  await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
  // Projects created before group IDs were supported have an unkeyed first section.
  await page.getByTestId('studio-nav-section-menu-trigger-0').click();
  await page.getByTestId('studio-nav-section-rename-button-0').click();
  await page.getByLabel('Group ID (optional)').fill('manual-start');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await waitForStudioSaved(page);
  await openSettings();
  await page.getByRole('button', { name: 'Add Group', exact: true }).click();
  await expect(page.getByText('Getting Started (manual-start)', { exact: true })).toBeVisible();
  const savedNav = async () => JSON.parse(await readFile(configPath, 'utf8')).site.navigation?.topNav ?? [];
  await expect.poll(savedNav).toMatchObject([{ type: 'nav-group', groupId: 'manual-start' }]);
  await waitForStudioSaved(page);
  await page.getByRole('button', { name: 'Add Link', exact: true }).click();
  const link = page.getByPlaceholder('https://...', { exact: true }).last();
  await expect(link).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('studio-save-status')).toContainText('Project save failed');
  expect(await savedNav()).toHaveLength(1);
  const label = page.getByText('Label (EN)', { exact: true }).last().locator('..').getByRole('textbox');
  const pending = await holdNextLocalResponse(page, 'project', 'PUT');
  try {
    await link.fill('https://example.org/announcements');
    await expect(link).toHaveAttribute('aria-invalid', 'false');
    await label.fill('First edit');
    await pending.wait();
    await label.fill('Announcements');
  } finally {
    pending.release();
  }
  await waitForStudioSaved(page);
  await openSettings();
  await expect(link).toHaveValue('https://example.org/announcements');
  await expect(label).toHaveValue('Announcements');
  await page.getByRole('button', { name: 'Move link up' }).last().click();
  await expect.poll(savedNav).toMatchObject([
    { type: 'external', href: 'https://example.org/announcements' },
    { type: 'nav-group', groupId: 'manual-start' },
  ]);
  await waitForStudioSaved(page);
  await page.getByRole('button', { name: 'Remove link', exact: true }).first().click();
  await page.getByRole('button', { name: 'Remove link', exact: true }).first().click();
  await waitForStudioSaved(page);
  await expect.poll(savedNav).toEqual([]);
});

classicTest('[P1] Classic keeps an unchanged legacy link and ignores a late navigation read @p1', async ({ page }) => {
  test.skip(!isCliStudio, 'Needs CLI Studio runtime.');
  test.setTimeout(60_000);
  const previous = 'mailto:help@example.org';
  const topNav = [{ id: 'contact', type: 'external', href: previous, label: 'Contact' }];
  // Simulate opening a project written by an older version. Current PUTs
  // deliberately reject introducing this URL in a new configuration.
  const config = async () => JSON.parse(await readFile(configPath, 'utf8'));
  const legacy = await config();
  legacy.site.theme.id = 'classic-docs';
  legacy.site.navigation = { topNav };
  await writeFile(configPath, JSON.stringify(legacy));
  await page.goto(studioUrl);
  await waitForCliStudioReady(page);

  // Let settings reach disk, edit the tree, then deliver the stale GET from
  // the settings reload only after the tree's PUT has completed.
  const saving = await holdNextLocalResponse(page, 'project', 'PUT');
  const reloading = await holdNextLocalResponse(page, 'navigation', 'GET');
  try {
    await page.getByTestId('studio-open-project-settings-button').click();
    await page.getByTestId('studio-project-name-input').fill('Changed display name');
    await saving.wait();
    await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
    await page.getByTestId('studio-nav-section-menu-trigger-0').click();
    await page.getByTestId('studio-nav-section-rename-button-0').click();
    await page.getByPlaceholder('Group', { exact: true }).fill('Latest group');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    saving.release();
    await reloading.wait();
    await expect.poll(async () => JSON.parse(await readFile(navigationPath, 'utf8')).items[0].title).toBe('Latest group');
  } finally {
    saving.release();
    reloading.release();
  }
  await waitForStudioSaved(page);
  await expect(page.getByTestId('studio-nav-section-0')).toContainText('Latest group');
  expect((await config()).name).toBe('Changed display name');
  expect((await config()).site.navigation.topNav[0].href).toBe(previous);

  await page.getByTestId('studio-open-project-settings-button').click();
  await page.getByTestId('studio-project-settings-section-reader').click();
  const link = page.getByRole('textbox', { name: 'External URL' });
  await link.fill('mailto:changed@example.org');
  await expect(page.getByTestId('studio-save-status')).toContainText('Project save failed');
  expect((await config()).site.navigation.topNav[0].href).toBe(previous);
  await link.fill('/contact/');
  await waitForStudioSaved(page);
  expect((await config()).site.navigation.topNav[0].href).toBe('/contact/');
});
