import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type * as TemplatePlugin from '../src/index';
import { revealTool } from '../../../tests/helpers/toolbar';

const pluginURL = `/@fs${fileURLToPath(new URL('../src/index.ts', import.meta.url))}`;

test('template insertion, missing value preview, resolved export and one-step fill undo use real editor', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EBefore%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  // Node 側の静的 import は browser 内の module を初期化できない。
  // Import tĩnh phía Node không thể khởi tạo module bên trong browser.
  await page.evaluate(async url => {
    const { templates } = await import(url) as typeof TemplatePlugin;
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>Before</p>', label: 'Document editor', plugins: [templates({ templates: [{ id: 'letter', title: 'Letter', html: '<p>Hello <span data-node-type="merge_field" data-merge-key="name" data-fillable="true"></span><script>unsafe()</script></p>' }] })] });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, pluginURL);
  await page.getByRole('textbox', { name: 'Document editor' }).click();
  const templates = page.getByRole('button', { name: 'Templates and fields', exact: true, includeHidden: true });
  await revealTool(templates); await templates.click();
  const dialog = page.getByRole('dialog', { name: 'Templates and merge fields' });
  await dialog.getByRole('combobox', { name: 'Template', exact: true }).selectOption('letter');
  await dialog.getByRole('button', { name: 'Insert template', exact: true }).click();
  const surface = page.getByRole('textbox', { name: 'Document editor' });
  await expect(surface).toContainText('Hello'); await expect(surface).toContainText('{{name}}');
  await expect(dialog.getByRole('status')).toContainText('HTML_ACTIVE_REMOVED');
  await dialog.getByRole('button', { name: 'Preview values', exact: true }).click();
  await expect(dialog.getByRole('article', { name: 'Sample data preview' })).toContainText('{{name}}');
  await expect(dialog.getByRole('status')).toContainText('MERGE_VALUE_MISSING');
  await dialog.getByRole('button', { name: 'Export resolved HTML', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('MERGE_VALUES_MISSING');
  await dialog.getByRole('textbox', { name: 'Merge values JSON', exact: true }).fill('{"name":"<b>An & Bình</b>"}');
  const before = await page.evaluate(() => window.acceptance.editor.getHTML());
  await dialog.getByRole('button', { name: 'Preview values', exact: true }).click();
  const preview = dialog.getByRole('article', { name: 'Sample data preview' });
  await expect(preview).toContainText('<b>An & Bình</b>'); await expect(preview.locator('b')).toHaveCount(0);
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(before);
  await dialog.getByRole('button', { name: 'Export resolved HTML', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Resolved HTML preview', exact: true })).toHaveValue(/&lt;b&gt;An &amp; Bình&lt;\/b&gt;/u);
  await dialog.getByRole('button', { name: 'Apply field values', exact: true }).click();
  await expect(surface).toContainText('<b>An & Bình</b>');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#editor .we-more-tools > summary')).toBeFocused();
  await page.evaluate(() => window.acceptance.editor.undo());
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(before);
  await expect(dialog).toHaveCount(0);
});

test('protected area permits only designated fill and read-only disables field writes', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EBefore%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  // この動的 import は実 browser の module 境界を検証する。
  // Import động này kiểm chứng ranh giới module trong browser thật.
  await page.evaluate(async url => {
    const { templates } = await import(url) as typeof TemplatePlugin;
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p data-protected="true">Fixed <span data-node-type="merge_field" data-merge-key="name" data-fillable="true"></span> tail</p>', label: 'Document editor', plugins: [templates()] });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, pluginURL);
  const templates = page.getByRole('button', { name: 'Templates and fields', exact: true, includeHidden: true });
  await revealTool(templates); await templates.click();
  const dialog = page.getByRole('dialog', { name: 'Templates and merge fields' });
  await dialog.getByRole('textbox', { name: 'Merge values JSON', exact: true }).fill('{"name":"An"}');
  await dialog.getByRole('button', { name: 'Apply field values', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('Fixed An tail');
  await page.evaluate(() => window.acceptance.editor.setReadOnly(true));
  await expect(dialog.getByRole('button', { name: 'Apply field values', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(templates).toBeHidden();
  await expect(page.getByRole('toolbar').locator('.we-more-tools > summary')).toBeFocused();
});
