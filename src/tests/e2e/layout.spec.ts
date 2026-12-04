import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { revealTool } from '../helpers/toolbar';

const surface = (page: Page) => page.getByRole('textbox', { name: 'Document editor', exact: true });
async function open(page: Page, html: string) { await page.goto(`/?html=${encodeURIComponent(html)}`); await expect(surface(page)).toBeVisible(); }
async function html(page: Page) { return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; }); }

test('explicit page break persists and Undo restores text while preview remains view-only', async ({ page }) => {
  await open(page, '<p>Before after</p>');
  const before = await html(page);
  const result = await page.evaluate(() => {
    const editor = window.acceptance.editor, selection = editor.getSelection(); if (!selection.ok) throw new Error(selection.error.code);
    const point = { path: [0, 0], offset: 7 };
    const moved = editor.dispatch({ version: 1, revision: selection.value.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: { type: 'text', anchor: point, head: point } });
    if (!moved.ok) throw new Error(moved.error.code);
    return editor.executeCommand('insertPageBreak');
  });
  expect(result.ok).toBe(true); expect(await html(page)).toContain('break-after:page');
  const withBreak = await html(page);
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  await expect(dialog.getByRole('status')).toHaveText('Page 1 of 2');
  await expect(page.frameLocator('iframe[title="Print preview"]').getByRole('article')).toContainText('Before');
  await dialog.getByRole('button', { name: 'Next page', exact: true }).click(); await expect(dialog.getByRole('status')).toHaveText('Page 2 of 2');
  await dialog.getByRole('combobox', { name: 'Paper size' }).selectOption('Letter');
  await dialog.getByRole('combobox', { name: 'Orientation' }).selectOption('landscape');
  expect(await html(page)).toBe(withBreak);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#editor .wasme-more-tools > summary')).toBeFocused();
  const undo = await page.evaluate(() => window.acceptance.editor.undo()); expect(undo.ok).toBe(true); expect(await html(page)).toBe(before);
});

test('automatic pagination and minimap preserve content and reject invalid margins', async ({ page }) => {
  await open(page, '<p>Loading</p>');
  await page.evaluate(async url => {
    const module = await import(url) as typeof import('../fixtures/toolbar-layout/browser');
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await module.mountPanels(element, { showDocumentMinimap: true }, Array.from({ length: 40 }, (_, index) => `<p>Paragraph ${index + 1}: ${'Long document content. '.repeat(8)}</p>`).join(''));
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, `/@fs${fileURLToPath(new URL('../fixtures/toolbar-layout/browser.ts', import.meta.url))}`);
  const before = await html(page);
  await page.getByText('Document minimap', { exact: true }).click();
  const map = page.getByRole('navigation', { name: 'Document minimap' });
  await expect(map.getByRole('button')).toHaveCount(40); await map.getByRole('button').last().click();
  expect(await surface(page).evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  await expect(dialog.getByRole('status')).toHaveText(/Page 1 of [2-9][0-9]*/);
  const margin = dialog.getByRole('spinbutton', { name: 'Margin (mm)' });
  await margin.click(); await margin.press('ControlOrMeta+A'); await margin.pressSequentially('99'); await margin.press('Tab');
  await expect(dialog.getByRole('alert')).toContainText('0 to 50 mm'); await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeDisabled();
  await margin.click(); await margin.press('ControlOrMeta+A'); await margin.pressSequentially('15'); await margin.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
  expect(await html(page)).toBe(before);
});

test('preview reports stale content and readonly documents remain printable', async ({ page }) => {
  await open(page, '<p>Original</p>');
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>Changed</p>'));
  await expect(dialog.getByRole('status')).toContainText('Refresh preview');
  await dialog.getByRole('combobox', { name: 'Paper size' }).selectOption('Letter');
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeDisabled();
  await page.evaluate(() => window.acceptance.editor.setReadOnly(true));
  await dialog.getByRole('button', { name: 'Refresh preview', exact: true }).click();
  await expect(page.frameLocator('iframe[title="Print preview"]').getByRole('article')).toHaveText('Changed');
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
});

test('print stays disabled until content stylesheet loads and reports a CSS failure', async ({ page }) => {
  await open(page, '<p>Print readiness</p>');
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/wasme-style.css', async route => { await gate; await route.continue(); });
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeDisabled();
  release(); await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.unroute('**/wasme-style.css');
  await page.route('**/wasme-style.css', route => route.fulfill({ status: 404, body: 'missing stylesheet' }));
  await revealTool(layout); await layout.click();
  await expect(dialog.getByRole('alert')).toHaveText('CSS_LOAD_FAILED');
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeDisabled();
});
