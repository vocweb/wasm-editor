import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../../tools/config/playwright.config';

const projects = base.projects?.filter(project => project.name === 'chromium');
if (!projects?.length) throw new Error('Missing Chromium project');
export default defineConfig({ ...base, testDir: fileURLToPath(new URL('./', import.meta.url)), testMatch: 'print.spec.ts', projects, outputDir: fileURLToPath(new URL('../../../tests/artifacts/print-e2e', import.meta.url)) });
