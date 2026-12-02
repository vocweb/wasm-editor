import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../../tools/config/playwright.config';

export default defineConfig({ ...base, testDir: fileURLToPath(new URL('.', import.meta.url)), testMatch: 'document.spec.ts' });
