import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../config/playwright.config';

const projects = base.projects?.filter(project => project.name === 'chromium');
if (!projects?.length) throw new Error('Missing Chromium project');
export default defineConfig({
  ...base,
  testDir: fileURLToPath(new URL('./', import.meta.url)),
  testMatch: 'performance-browser.spec.ts',
  outputDir: fileURLToPath(new URL('../../../tests/artifacts/performance-playwright', import.meta.url)),
  globalTimeout: 60_000,
  projects,
});
