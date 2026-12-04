import { expect, test, type Page } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import { normalizeColorValue } from '../../browser/src/ui/color-palette';
import { revealTool } from '../helpers/toolbar';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

async function open(page: Page, html: string) {
  await page.goto(`/?html=${encodeURIComponent(html)}`);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
}
async function tool(page: Page, command: string, value?: string) {
  const button = page.getByRole('toolbar').locator(`button[data-command="${command}"]`);
  await revealTool(button);
  await button.click();
  if (value !== undefined) {
    const dialog = page.getByRole('dialog');
    if (await dialog.getByRole('listbox').count()) {
      const hex = value === 'transparent' ? '#00000000' : normalizeColorValue(value).toUpperCase();
      await dialog.getByRole('searchbox').fill(hex);
      await dialog.getByRole('option', { name: new RegExp(`\\(${hex}\\)$`) }).click();
    } else if (await dialog.getByRole('combobox').count()) await dialog.getByRole('combobox').selectOption(value);
    else await dialog.getByRole('textbox').fill(value);
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  }
}
async function html(page: Page): Promise<string> {
  return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; });
}
async function paste(page: Page, text: string, html = '') {
  await page.evaluate(({ text, html }) => {
    const event = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    // Firefox は別の event store を作るため、event 側へデータを設定する。
    // Firefox tạo kho dữ liệu sự kiện riêng, vì vậy gán dữ liệu vào chính sự kiện.
    event.clipboardData!.setData('text/plain', text); if (html) event.clipboardData!.setData('text/html', html);
    window.acceptance.editor.surface.dispatchEvent(event);
  }, { text, html });
}
async function region(page: Page, start: number, end: number) {
  const cells = page.getByRole('textbox').locator('td,th');
  await cells.nth(start).click();
  await cells.nth(end).click({ modifiers: ['Shift'] });
}
const four = '<table><tr><td><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td><td><p>D</p></td></tr></table>';

test('basic table insertion typing Tab row growth and Undo use committed content', async ({ page }) => {
  await open(page, '<p>Before</p>');
  await page.getByRole('textbox').click();
  await tool(page, 'insertTable', '2x2');
  const surface = page.getByRole('textbox');
  await expect(surface.locator('td')).toHaveCount(4);
  for (const value of ['A', 'B', 'C', 'D']) { await page.keyboard.type(value); await page.keyboard.press('Tab'); }
  await expect(surface.locator('tr')).toHaveCount(3);
  expect(await html(page)).toContain('<p>D</p>');
  await tool(page, 'undo');
  await expect(surface.locator('tr')).toHaveCount(2);
  await expect(surface.locator('td')).toHaveText(['A', 'B', 'C', 'D']);
});

test('basic cell selection merge split and Undo retain row-major text', async ({ page }) => {
  await open(page, four);
  await region(page, 0, 3);
  const surface = page.getByRole('textbox');
  await expect(surface.locator('[data-we-cell-selected]')).toHaveCount(4);
  await tool(page, 'mergeCells');
  await expect(surface.locator('td')).toHaveCount(1);
  await expect(surface.locator('td')).toHaveAttribute('rowspan', '2');
  await expect(surface.locator('td p')).toHaveText(['A', 'B', 'C', 'D']);
  await tool(page, 'splitCells');
  await expect(surface.locator('td')).toHaveCount(4);
  await expect(surface.locator('td').first().locator('p')).toHaveText(['A', 'B', 'C', 'D']);
  await tool(page, 'undo');
  await expect(surface.locator('td')).toHaveCount(1);
});

test('basic table header caption styles and layout conversion preserve caption with diagnostics', async ({ page }) => {
  await open(page, four);
  await page.getByRole('textbox').locator('td').first().click();
  await tool(page, 'headerRow');
  await expect(page.getByRole('textbox').locator('th')).toHaveCount(2);
  await expect(page.getByRole('textbox').locator('th').first()).toHaveAttribute('scope', 'col');
  await tool(page, 'tableCaption', 'Quarterly results');
  await tool(page, 'cellBackground', 'yellow');
  await expect(page.getByRole('textbox').locator('th').first()).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await tool(page, 'tableWidth', '320px');
  await expect(page.getByRole('textbox').locator('table')).toHaveCSS('width', '320px');
  await page.evaluate(() => window.acceptance.editor.on('diagnostics', diagnostics => { document.querySelector('#status')!.textContent = diagnostics.map(item => item.code).join(','); }));
  await tool(page, 'tableLayout', 'presentation');
  await expect(page.getByRole('textbox').locator('table')).toHaveAttribute('role', 'presentation');
  await expect(page.getByRole('textbox').locator('caption,th')).toHaveCount(0);
  await expect(page.locator('#status')).toContainText('TABLE_CAPTION_MOVED');
  expect(await html(page)).toContain('Quarterly results');
  await page.getByRole('button', { name: 'Update reading view' }).click();
  await expect(page.getByRole('article')).toContainText('Quarterly results');
  await tool(page, 'undo');
  await expect(page.getByRole('textbox').locator('caption')).toHaveText('Quarterly results');
  await expect(page.getByRole('textbox').locator('th')).toHaveCount(2);
});

test('basic table matrix clipboard expands cells rejects mismatches and copies rich content', async ({ page }) => {
  await open(page, '<table><tr><td><p></p></td></tr></table>');
  await page.getByRole('textbox').locator('td').click();
  await paste(page, 'A\tB\nC\tD');
  const surface = page.getByRole('textbox');
  await expect(surface.locator('td')).toHaveText(['A', 'B', 'C', 'D']);
  await tool(page, 'selectRow');
  const before = await html(page);
  await paste(page, 'X\tY\tZ');
  expect(await html(page)).toBe(before);
  expect(await page.evaluate(() => window.acceptance.errors)).toContain('TABLE_DIMENSION_MISMATCH');
  await tool(page, 'selectTable');
  const copied = await page.evaluate(() => {
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    window.acceptance.editor.surface.dispatchEvent(event);
    return { html: event.clipboardData!.getData('text/html'), text: event.clipboardData!.getData('text/plain') };
  });
  expect(copied.text).toBe('A\tB\nC\tD');
  expect(copied.html).toContain('<table');
  expect(copied.html).not.toContain('data-we-');
  await paste(page, copied.text, copied.html);
  await expect(surface.locator('td')).toHaveText(['A', 'B', 'C', 'D']);
});

test('basic ordinary text and rich paste inside a cell retain unselected content', async ({ page }) => {
  await open(page, '<table><tr><td><p>AB</p></td></tr></table>');
  await page.getByRole('textbox').locator('td').click();
  await page.evaluate(() => {
    const text = document.createTreeWalker(window.acceptance.editor.surface.querySelector('td')!, NodeFilter.SHOW_TEXT).nextNode()!;
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 1, text, 1);
  });
  await paste(page, 'X');
  await expect(page.getByRole('textbox').locator('td')).toHaveText('AXB');
  await paste(page, 'Y', '<p><strong>Y</strong></p>');
  await expect(page.getByRole('textbox').locator('td')).toHaveText('AXYB');
  await expect(page.getByRole('textbox').locator('strong')).toHaveText('Y');
  await tool(page, 'undo');
  await expect(page.getByRole('textbox').locator('td')).toHaveText('AXB');
});

test('basic failed clipboard write cannot cut selected table content', async ({ page }) => {
  await open(page, four);
  await page.getByRole('textbox').locator('td').first().click();
  await tool(page, 'selectTable');
  const before = await html(page);
  await page.evaluate(() => {
    const event = new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    event.clipboardData!.setData = () => { throw new Error('Clipboard denied'); };
    window.acceptance.editor.surface.dispatchEvent(event);
  });
  expect(await html(page)).toBe(before);
  expect(await page.evaluate(() => window.acceptance.errors)).toContain('CLIPBOARD_FAILED');
});

test('basic table inside a list keeps Enter and Tab local and accepts a nested table', async ({ page }) => {
  await open(page, '<ul><li><p>Outer</p><table><tr><td><p>Cell</p></td><td><p>Next</p></td></tr></table></li></ul>');
  const surface = page.getByRole('textbox');
  await surface.locator('td').first().click();
  await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('Second');
  await expect(surface.locator('li')).toHaveCount(1);
  await expect(surface.locator('td').first().locator('p')).toHaveText(['Cell', 'Second']);
  await page.keyboard.press('Tab');
  await page.keyboard.type('X');
  await expect(surface.locator('td').nth(1)).toContainText('X');
  await tool(page, 'insertTable', '1x1');
  await page.keyboard.type('Nested');
  await expect(surface.locator('td table')).toHaveCount(1);
  await expect(surface.locator('td table')).toHaveText('Nested');
  await expect(surface.locator('li')).toHaveCount(1);
});

test('basic deleting the last table row leaves an editable paragraph and Undo restores the table', async ({ page }) => {
  await open(page, '<table><tr><td><p>A</p></td></tr></table>');
  const surface = page.getByRole('textbox');
  await surface.locator('td').click();
  await tool(page, 'deleteRow');
  await expect(surface.locator('table')).toHaveCount(0);
  await page.keyboard.type('After');
  await expect(surface).toHaveText('After');
  await tool(page, 'undo'); await tool(page, 'undo');
  await expect(surface.locator('td')).toHaveText('A');
});

test('basic keyboard cell selection can contract past a merged cell', async ({ page }) => {
  await open(page, '<table><tr><td><p>A</p></td><td colspan="2"><p>B</p></td></tr></table>');
  await region(page, 0, 1);
  const surface = page.getByRole('textbox');
  await expect(surface.locator('[data-we-cell-selected]')).toHaveCount(2);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(surface.locator('[data-we-cell-selected]')).toHaveCount(1);
  await expect(surface.locator('[data-we-cell-selected]')).toHaveText('A');
});

test('basic header rows include cells spanning from a preceding row', async ({ page }) => {
  await open(page, '<table><tr><td rowspan="2"><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></table>');
  await page.getByRole('textbox').getByText('C', { exact: true }).click();
  await tool(page, 'headerRow');
  await expect(page.getByRole('textbox').locator('th')).toHaveText(['A', 'C']);
  await tool(page, 'undo');
  await expect(page.getByRole('textbox').locator('th')).toHaveCount(0);
});
