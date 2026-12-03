import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../tools/config/playwright.config';

export default defineConfig({
  ...base,
  testDir: fileURLToPath(new URL('./', import.meta.url)),
  testMatch: 'content.spec.ts',
  outputDir: fileURLToPath(new URL('../../tests/artifacts/content-package', import.meta.url)),
  use: { ...base.use, baseURL: 'http://127.0.0.1:4177/cms/nested/' },
  webServer: { command: 'node src/editor/tests/content-server.mjs', cwd: fileURLToPath(new URL('../../../', import.meta.url)), url: 'http://127.0.0.1:4177/cms/nested/health', reuseExistingServer: false, timeout: 30_000 },
});
