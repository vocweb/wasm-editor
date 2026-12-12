import { expect, test, type Page } from '@playwright/test';
import { revealTool } from '../helpers/toolbar';
import workspace from '../../../package.json' with { type: 'json' };

const { version } = workspace;

const surface = (page: Page) => page.getByRole('textbox', { name: 'Document editor', exact: true });
async function open(page: Page, html = '<p></p>') { await page.goto(`/?html=${encodeURIComponent(html)}`); await expect(surface(page)).toBeVisible(); }
async function html(page: Page) { return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; }); }
async function tool(page: Page, name: string, value?: string) {
  const button = page.getByRole('toolbar').locator(`button[data-command="${name}"]`); await revealTool(button); await button.click();
  if (value !== undefined) { const dialog = page.getByRole('dialog'); if (await dialog.getByRole('combobox').count()) await dialog.getByRole('combobox').selectOption(value); else await dialog.getByRole('textbox').fill(value); await dialog.getByRole('button', { name: 'Apply', exact: true }).click(); }
}

test('statistics stay in an edge-to-edge bottom status bar at every viewport and in full viewport', async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 375, height: 812 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(viewport); await open(page, '<p>Xin chào!</p>');
    const statistics = page.getByLabel('Document statistics'), statusbar = page.locator('#editor .wasme-editor > .wasme-statusbar');
    await expect(statistics).toHaveText('2 words · 9 characters');
    await expect(statistics).toHaveCSS('font-size', '10px');
    await expect(statistics).toHaveCSS('color', 'rgb(112, 112, 112)');
    await expect(statusbar).toHaveCSS('background-color', 'rgb(240, 240, 240)');
    const branding = statusbar.locator('.wasme-branding'), project = branding.getByRole('link', { name: 'WASM editor', exact: true });
    await expect(branding).toHaveText(`v${version} · Built by WASM editor`);
    await expect(branding).toHaveCSS('font-size', '10px');
    await expect(project).toHaveAttribute('href', 'https://github.com/vocweb/wasm-editor');
    await expect(project).toHaveAttribute('target', '_blank');
    await expect(project).toHaveAttribute('rel', 'noopener noreferrer');
    await project.focus(); await expect(project).toBeFocused();
    const verifyEdges = async () => {
      const edges = await statusbar.evaluate(element => {
        const box = element.getBoundingClientRect(), parent = element.parentElement!, root = parent.getBoundingClientRect(), style = getComputedStyle(parent), own = getComputedStyle(element);
        return { left: box.left - root.left - parseFloat(style.borderLeftWidth), right: root.right - box.right - parseFloat(style.borderRightWidth), bottom: root.bottom - box.bottom - parseFloat(style.borderBottomWidth), margins: [own.marginTop, own.marginRight, own.marginBottom, own.marginLeft], last: parent.lastElementChild === element };
      });
      expect(edges.left).toBeCloseTo(0, 0); expect(edges.right).toBeCloseTo(0, 0); expect(edges.bottom).toBeCloseTo(0, 0);
      expect(edges.margins).toEqual(['0px', '0px', '0px', '0px']); expect(edges.last).toBe(true);
      const placement = await branding.evaluate(element => {
        const box = element.getBoundingClientRect(), footer = element.parentElement!, bounds = footer.getBoundingClientRect();
        return { right: bounds.right - box.right, inside: box.left >= bounds.left - 0.5 && box.right <= bounds.right + 0.5, overflow: footer.scrollWidth > footer.clientWidth };
      });
      expect(placement.right).toBeCloseTo(0, 0); expect(placement.inside).toBe(true); expect(placement.overflow).toBe(false);
    };
    await verifyEdges();
    const expand = page.getByRole('button', { name: 'Expand editor', exact: true, includeHidden: true });
    await revealTool(expand); await expand.click();
    await expect(page.locator('#editor .wasme-editor')).toHaveClass(/wasme-full-viewport/);
    await verifyEdges();
    await surface(page).locator('p').click(); await page.keyboard.press('End'); await page.keyboard.type(' More');
    await expect(statistics).toHaveText('3 words · 14 characters');
    expect(await html(page)).toBe('<p>Xin chào! More</p>');
  }
});

test('footer branding remains available without writing statistics', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>Plain editor</p>', plugins: [{ id: 'writing' }] });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  });
  const footer = page.locator('#editor .wasme-statusbar');
  await expect(footer.getByRole('link', { name: 'WASM editor', exact: true })).toBeVisible();
  await expect(footer).toHaveText(`v${version} · Built by WASM editor`);
  await expect(page.getByLabel('Document statistics')).toHaveCount(0);
  expect(await html(page)).toBe('<p>Plain editor</p>');
});

test('basic writing autoformat creates headings and Undo restores the literal marker', async ({ page }) => {
  await open(page); await surface(page).click(); await page.keyboard.type('## ');
  await expect(surface(page).locator('h2')).toHaveCount(1);
  await tool(page, 'undo'); expect(await html(page)).toBe('<p>## </p>');
  await tool(page, 'toggleAutoformat');
  await page.evaluate(() => window.acceptance.editor.setHTML('<p></p>'));
  await surface(page).click(); await page.keyboard.type('- ');
  expect(await html(page)).toBe('<p>- </p>');
});

test('basic automatic link and replacement are separate reversible actions', async ({ page }) => {
  await open(page); await surface(page).click(); await page.keyboard.type('https://example.org ');
  await expect(surface(page).locator('a')).toHaveAttribute('href', 'https://example.org/');
  await tool(page, 'undo'); await expect(surface(page).locator('a')).toHaveCount(0); expect(await html(page)).toContain('https://example.org ');
  await page.evaluate(() => window.acceptance.editor.setHTML('<p></p>'));
  await surface(page).click(); await page.keyboard.type('(c) ');
  await expect(surface(page)).toHaveText('© ');
  await tool(page, 'undo'); expect(await html(page)).toBe('<p>(c) </p>');
});

test('basic writing rules do not rewrite code and character insertion preserves Unicode', async ({ page }) => {
  await open(page, '<pre><code></code></pre>'); await surface(page).locator('pre').click(); await page.keyboard.type('(c) ');
  expect(await html(page)).toContain('(c) ');
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>Xin chào!</p>'));
  await expect(page.getByLabel('Document statistics')).toHaveText('2 words · 9 characters');
  await surface(page).click();
  const characters = page.getByRole('button', { name: 'Special characters', exact: true, includeHidden: true });
  await revealTool(characters); await characters.click();
  const dialog = page.getByRole('dialog', { name: 'Special characters and emoji' });
  await dialog.getByRole('combobox', { name: 'Character', exact: true }).selectOption('🎉');
  await dialog.getByRole('button', { name: 'Insert character', exact: true }).click();
  expect(await html(page)).toContain('🎉');
  await tool(page, 'undo'); expect(await html(page)).toBe('<p>Xin chào!</p>');
});

test('basic source apply uses filtering and one Undo without resetting history', async ({ page }) => {
  await open(page, '<p>Original</p>'); const before = await html(page);
  const source = page.getByRole('button', { name: 'HTML source', exact: true, includeHidden: true });
  await revealTool(source); await source.click();
  const dialog = page.getByRole('dialog', { name: 'HTML source', exact: true });
  await dialog.getByRole('textbox', { name: 'Filtered HTML fragment' }).fill('<h2>Edited</h2><script>globalThis.sourceExecuted=true</script>');
  await dialog.getByRole('button', { name: 'Apply source', exact: true }).click();
  await expect(surface(page).locator('h2')).toHaveText('Edited');
  await expect(page.getByLabel('Writing tool result')).toContainText('HTML_ACTIVE_REMOVED');
  expect(await page.evaluate(() => Object.hasOwn(globalThis, 'sourceExecuted'))).toBe(false);
  await tool(page, 'undo'); expect(await html(page)).toBe(before);
});

test('basic stale source cannot overwrite document replacement and readonly source cannot apply', async ({ page }) => {
  await open(page, '<p>Original</p>');
  const source = page.getByRole('button', { name: 'HTML source', exact: true, includeHidden: true });
  await revealTool(source); await source.click();
  const dialog = page.getByRole('dialog', { name: 'HTML source', exact: true });
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>Fresh</p>'));
  await dialog.getByRole('button', { name: 'Apply source', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('document changed');
  expect(await html(page)).toBe('<p>Fresh</p>'); await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(() => window.acceptance.editor.setReadOnly(true));
  await revealTool(source); await source.click();
  await expect(dialog.getByRole('button', { name: 'Apply source', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('textbox')).toHaveAttribute('readonly', '');
});

test('basic slash command removes trigger and content language direction survives reading view', async ({ page }) => {
  await open(page); await surface(page).click(); await page.keyboard.type('/');
  const dialog = page.getByRole('dialog', { name: 'Commands', exact: true });
  await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: 'Heading 2', exact: true }).click();
  await expect(surface(page).locator('h2')).toHaveCount(1); await expect(surface(page).locator('h2')).toHaveText('');
  await page.keyboard.type('Xin chào');
  await tool(page, 'contentLanguage', 'vi'); await tool(page, 'contentDirection', 'rtl');
  await expect(surface(page).locator('[data-we-node="doc"]')).toHaveAttribute('lang', 'vi');
  await expect(surface(page).locator('[data-we-node="doc"]')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('button', { name: 'Update reading view' }).click();
  await expect(page.getByRole('article', { name: 'Reading view' }).locator('[data-we-node="doc"]')).toHaveAttribute('lang', 'vi');
  expect(await html(page)).toContain('dir="rtl"');
});
