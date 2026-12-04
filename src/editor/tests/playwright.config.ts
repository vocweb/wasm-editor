import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../tools/config/playwright.config';
import { packageURLs } from './package-ports';

export default defineConfig({
  ...base,
  testDir: fileURLToPath(new URL('./', import.meta.url)),
  testMatch: ['package.spec.ts', 'sdk-isolation.spec.ts'],
  outputDir: fileURLToPath(new URL('../../tests/artifacts/package-e2e', import.meta.url)),
  use: { ...base.use, baseURL: packageURLs.html },
  webServer: [
    { consumer: 'html', url: packageURLs.html },
    { consumer: 'php', url: packageURLs.php },
    { consumer: 'frameworks', url: `${packageURLs.frameworks}react.html` },
  ].map(({ consumer, url }) => ({
    command: `node src/editor/tests/package-server.mjs ${consumer}`,
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    url,
    reuseExistingServer: false,
    timeout: 60_000,
  })),
});
