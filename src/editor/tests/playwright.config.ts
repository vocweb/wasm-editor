import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../tools/config/playwright.config';

export default defineConfig({ ...base, testDir: fileURLToPath(new URL('./', import.meta.url)), testMatch: 'package.spec.ts', outputDir: fileURLToPath(new URL('../../tests/artifacts/package-e2e', import.meta.url)) });
