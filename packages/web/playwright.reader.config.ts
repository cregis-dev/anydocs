import { defineConfig, devices } from '@playwright/test';

// A CLI preview or an HTTP-served export of tests/fixtures/reader-manual.mjs.
// Plain web dev intentionally does not expose the published reader.
if (!process.env.ANYDOCS_MANUAL_URL) {
  throw new Error('Set ANYDOCS_MANUAL_URL to the local reader manual fixture server before running test:reader.');
}

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/reader-manual.spec.ts',
  workers: 1,
  forbidOnly: true,
  reporter: 'list',
  use: { screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
  ],
});
