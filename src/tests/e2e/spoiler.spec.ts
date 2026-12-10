import { expect, test, type Page } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import { revealTool } from '../helpers/toolbar';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

const surface = (page: Page) => page.getByRole('textbox', { name: 'Document editor', exact: true });

async function open(page: Page, html = '<p></p>') { await page.goto(`/?html=${encodeURIComponent(html)}`); await expect(surface(page)).toBeVisible(); }
async function html(page: Page) { return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; }); }
async function select(page: Page, path: number[], from: number, to = from): Promise<void> {
  await page.evaluate(({ path, from, to }) => {
    const editor = window.acceptance.editor, current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code);
    editor.surface.focus();
    const result = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path, offset: from }, head: { path, offset: to } } });
    if (!result.ok) throw new Error(result.error.code);
  }, { path, from, to });
}
async function tool(page: Page, name: string) {
  const button = page.getByRole('toolbar').locator(`button[data-command="${name}"]`);
  await revealTool(button); await button.click(); return button;
}
async function insertSpoiler(page: Page, title = 'Category content'): Promise<void> {
  await tool(page, 'insertSpoiler');
  const dialog = page.getByRole('dialog', { name: 'Insert spoiler', exact: true });
  await dialog.getByRole('textbox', { name: 'Spoiler title', exact: true }).fill(title);
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
}

test('basic spoiler toggles in place, keeps formatting, and renames from More tools', async ({ page }) => {
  await open(page, '<p>Alpha bravo</p><p>After</p>');
  await select(page, [0, 0], 5);
  await insertSpoiler(page);
  const spoiler = surface(page).locator('details');
  const summary = spoiler.locator(':scope > summary');
  await expect(spoiler).toHaveAttribute('open', '');
  await expect(summary).toHaveText('Category content');
  await expect(summary).toHaveAccessibleName('Category content');
  await page.keyboard.type(' more');
  await expect(spoiler.locator('p')).toContainText('Alpha more bravo');
  await select(page, [0, 1, 0], 0, 5);
  await tool(page, 'bold');
  await expect(spoiler.locator('strong')).toHaveText('Alpha');
  const following = surface(page).locator('details + p');
  const openY = (await following.boundingBox())!.y;
  await summary.click();
  await expect(spoiler).not.toHaveAttribute('open', '');
  await expect(spoiler.locator('p')).toBeHidden();
  const closedY = (await following.boundingBox())!.y;
  expect(closedY).toBeLessThan(openY);
  await summary.focus(); await summary.press('Enter');
  await expect(spoiler).toHaveAttribute('open', '');
  await expect(spoiler.locator('p')).toBeVisible();
  const reopenedY = (await following.boundingBox())!.y;
  expect(reopenedY).toBeGreaterThan(closedY);
  await select(page, [0, 1, 0], 0);
  const titleButton = page.getByRole('toolbar').locator('button[data-command="spoilerTitle"]');
  await revealTool(titleButton); await titleButton.click();
  const titleDialog = page.getByRole('dialog', { name: 'Spoiler title', exact: true });
  const titleInput = titleDialog.getByRole('textbox', { name: 'Spoiler title', exact: true });
  await expect(titleInput).toHaveValue('Category content');
  await titleInput.fill('Renamed');
  await titleDialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(summary).toHaveText('Renamed');
  await page.evaluate(() => { const result = window.acceptance.editor.undo(); if (!result.ok) throw new Error(result.error.code); });
  await expect(summary).toHaveText('Category content');
  const exported = await html(page);
  expect(exported).toContain('<details><summary>Category content</summary>');
  expect(exported).not.toContain(' open');
});

test('empty title keeps the dialog open and does not mutate the document', async ({ page }) => {
  await open(page, '<p>Alpha</p>');
  await select(page, [0, 0], 0);
  await tool(page, 'insertSpoiler');
  const dialog = page.getByRole('dialog', { name: 'Insert spoiler', exact: true });
  await dialog.getByRole('textbox', { name: 'Spoiler title', exact: true }).fill('   ');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveText('spoiler title required');
  expect(await html(page)).toBe('<p>Alpha</p>');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('published spoiler starts closed and opens by pointer and keyboard', async ({ page }) => {
  await open(page, '<details><summary>Category content</summary><p>Hidden body</p></details><p>After</p>');
  const spoiler = surface(page).locator('details');
  await expect(spoiler).toHaveAttribute('open', '');
  await page.getByRole('button', { name: 'Update reading view', exact: true }).click();
  const viewer = page.locator('#viewer');
  const published = viewer.locator('details');
  const summary = published.locator(':scope > summary');
  await expect(published).toBeVisible();
  await expect(published).not.toHaveAttribute('open', '');
  await expect(summary).toHaveText('Category content');
  await expect(published.locator('p')).toBeHidden();
  await summary.click();
  await expect(published).toHaveAttribute('open', '');
  await expect(published.locator('p')).toBeVisible();
  await summary.focus(); await summary.press('Enter');
  await expect(published).not.toHaveAttribute('open', '');
});

test('canonical published HTML keeps the spoiler closed and renderable', async ({ page }) => {
  await open(page, '<details><summary>Category content</summary><p>Hidden body</p></details><p>After</p>');
  const published = await page.evaluate(async () => {
    const result = await window.acceptance.editor.getPublishedHTML();
    if (!result.ok) throw new Error(result.error.code);
    return result.value.content;
  });
  expect(published).toContain('<details');
  expect(published).toContain('<summary');
  expect(published).toContain('Category content');
  expect(published).not.toContain(' open');
  await page.evaluate(async html => {
    const element = document.createElement('div'); element.id = 'published-spoiler'; document.body.append(element);
    const result = await window.acceptance.createContentView({ element, html, label: 'Published spoiler' });
    if (!result.ok) throw new Error(result.error.code);
  }, published);
  const publishedView = page.locator('#published-spoiler'), details = publishedView.locator('details');
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator(':scope > summary').click();
  await expect(details).toHaveAttribute('open', '');
  await expect(details.locator('p')).toHaveText('Hidden body');
});

test('accent summary follows dark RTL and narrow layouts without overflow', async ({ page }) => {
  const long = 'A long spoiler title that must wrap on a narrow screen without horizontal overflow';
  const source = `<details><summary>${long}</summary><p>Body text with <strong>bold</strong>.</p></details><p>After</p>`;
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 375, height: 812 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(viewport);
    await open(page, source);
    const spoiler = surface(page).locator('details');
    const summary = spoiler.locator(':scope > summary');
    await expect(summary).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await summary.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; })).toBe(true);
    if (viewport.width === 320) {
      await page.evaluate(() => { const content = window.acceptance.editor.surface.firstElementChild!; content.setAttribute('data-wasme-theme', 'dark'); content.setAttribute('dir', 'rtl'); });
      await expect(summary).toHaveCSS('border-right-width', '4px');
      await expect(summary).toHaveCSS('border-left-width', '0px');
      const contrast = await summary.evaluate(element => {
        const parse = (value: string) => value.match(/\d+(?:\.\d+)?/g)!.slice(0, 3).map(Number);
        const luminance = (channels: number[]) => channels.map(value => { const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
        const style = getComputedStyle(element), a = luminance(parse(style.color)), b = luminance(parse(style.backgroundColor));
        return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({ path: 'src/tests/artifacts/spoiler-320-dark-rtl.png' });
    } else {
      await expect(summary).toHaveCSS('border-left-width', '4px');
      await page.screenshot({ path: `src/tests/artifacts/spoiler-${viewport.width}.png` });
    }
  }
});
