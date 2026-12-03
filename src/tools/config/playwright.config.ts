import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const port = process.env.WASM_EDITOR_TEST_PORT ?? '4173';
if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid WASM_EDITOR_TEST_PORT');
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: fileURLToPath(new URL('../../tests/e2e', import.meta.url)),
  outputDir: fileURLToPath(new URL('../../tests/artifacts/playwright', import.meta.url)),
  testMatch: '**/*.spec.ts',
  forbidOnly: true,
  fullyParallel: false,
  retries: 0,
  workers: 1,
  timeout: 30_000,
  globalTimeout: 300_000,
  reporter: [['list']],
  webServer: {
    command: `pnpm exec vite --config src/tools/config/vite.config.ts --port ${port} --bypass-lock`,
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: process.env.WASM_EDITOR_CHROMIUM_EXECUTABLE ? { executablePath: process.env.WASM_EDITOR_CHROMIUM_EXECUTABLE } : {} } },
    // 既存の Firefox を標準 BiDi で使い、同梱 fork の版依存を避ける。
    // Dùng Firefox có sẵn qua BiDi chuẩn để không phụ thuộc phiên bản fork đi kèm.
    { name: 'firefox', use: { browserName: 'firefox', channel: 'moz-firefox', launchOptions: process.env.WASM_EDITOR_FIREFOX_EXECUTABLE ? { executablePath: process.env.WASM_EDITOR_FIREFOX_EXECUTABLE } : {} } },
    { name: 'webkit', use: { browserName: 'webkit', launchOptions: process.env.WASM_EDITOR_WEBKIT_EXECUTABLE ? { executablePath: process.env.WASM_EDITOR_WEBKIT_EXECUTABLE } : {} } },
  ],
});
