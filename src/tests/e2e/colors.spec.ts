import { expect, test, type Locator, type Page } from '@playwright/test';
import { revealTool } from '../helpers/toolbar';
import { installEditorDom } from '../helpers/editor-dom';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

const editor = (page: Page) => page.getByRole('textbox', { name: 'Document editor', exact: true });
async function open(page: Page, content = '<p>Hello world</p>') {
  await page.goto(`/?html=${encodeURIComponent(content)}`);
  await expect(editor(page)).toBeVisible();
}
async function selectHello(page: Page) {
  await editor(page).focus();
  await editor(page).locator('p').first().evaluate(paragraph => {
    const text = paragraph.ownerDocument.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT).nextNode()!;
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 0, text, 5);
  });
}
async function html(page: Page) {
  return page.evaluate(() => {
    const result = window.acceptance.editor.getHTML();
    if (!result.ok) throw new Error(result.error.code);
    return result.value.content;
  });
}
async function colorDialog(page: Page, command: string) {
  const button = page.getByRole('toolbar').locator(`button[data-command="${command}"]`);
  await revealTool(button);
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('listbox')).toBeVisible();
  return dialog;
}
async function choose(dialog: Locator, hex: string) {
  await dialog.getByRole('searchbox').fill(hex);
  const option = dialog.getByRole('option', { name: new RegExp(`\\(${hex}\\)$`, 'i') });
  await option.click();
  await expect(option).toHaveAttribute('aria-selected', 'true');
}

const commands = [
  ['textColor', false], ['backgroundColor', true], ['highlight', true],
  ['tableBorderColor', false], ['cellBorderColor', false], ['tableBackground', true], ['cellBackground', true],
] as const;

test('all 256 named color rows show their real swatch and hex, apply only to selection and undo', async ({ page }) => {
  await open(page); await selectHello(page);
  const before = await html(page);
  const dialog = await colorDialog(page, 'textColor');
  await expect(dialog.getByRole('option')).toHaveCount(256);
  const rows = await dialog.getByRole('option').evaluateAll(options => options.map(option => ({
    name: option.querySelector('.wasme-color-text > span')!.textContent!,
    label: option.getAttribute('aria-label')!,
    hex: option.querySelector('.wasme-color-hex')!.textContent!.trim(),
    swatch: getComputedStyle(option.querySelector('.wasme-color-swatch')!).backgroundColor,
  })));
  expect(new Set(rows.map(row => row.hex)).size).toBe(256);
  for (const row of rows) {
    expect(row.name).toMatch(/^[A-Za-z]/); expect(row.hex).toMatch(/^\(#[0-9A-F]{6}\)$/);
    expect(row.label).toBe(`${row.name} ${row.hex}`);
    const channels = [1, 3, 5].map(offset => parseInt(row.hex.slice(1 + offset, 3 + offset), 16));
    expect(row.swatch).toBe(`rgb(${channels.join(', ')})`);
  }
  await choose(dialog, '#3366CC'); expect(await html(page)).toBe(before);
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(editor(page).getByText('Hello', { exact: true })).toHaveCSS('color', 'rgb(51, 102, 204)');
  await expect(editor(page)).toHaveText('Hello world');
  const undo = page.getByRole('button', { name: 'Undo', exact: true, includeHidden: true });
  await revealTool(undo); await undo.click(); expect(await html(page)).toBe(before);
});

test('color search and keyboard selection stay pending and Cancel preserves document', async ({ page }) => {
  await open(page); await selectHello(page);
  const before = await html(page), dialog = await colorDialog(page, 'textColor');
  const list = dialog.getByRole('listbox'), options = dialog.getByRole('option');
  await list.press('End'); await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  await list.press('ArrowUp'); await expect(options.nth(254)).toHaveAttribute('aria-selected', 'true');
  await list.press('Home'); await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await expect(list).toHaveAttribute('aria-activedescendant', (await options.first().getAttribute('id'))!);
  await list.press('Enter'); await list.press('Space'); await expect(dialog).toBeVisible();
  expect(await html(page)).toBe(before);
  await dialog.getByRole('searchbox').fill('no such color'); await expect(options).toHaveCount(0);
  await expect(dialog.getByRole('status')).toHaveText('No colors match your search.');
  await dialog.getByRole('searchbox').fill('#3366cc'); await expect(options).toHaveCount(1);
  await dialog.getByRole('searchbox').press('ArrowDown'); await expect(list).toBeFocused();
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(await html(page)).toBe(before);
});

test('background and highlight offer 256 colors plus transparent and preserve undo', async ({ page }) => {
  await open(page);
  for (const command of ['backgroundColor', 'highlight']) {
    await selectHello(page);
    const before = await html(page);
    let dialog = await colorDialog(page, command);
    await expect(dialog.getByRole('option')).toHaveCount(257);
    await choose(dialog, '#FF6600'); await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(editor(page).getByText('Hello', { exact: true })).toHaveCSS('background-color', 'rgb(255, 102, 0)');
    dialog = await colorDialog(page, command);
    await expect(dialog.getByRole('option', { name: /\(#FF6600\)$/ })).toHaveAttribute('aria-selected', 'true');
    await choose(dialog, '#00000000'); await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(editor(page).getByText('Hello', { exact: true })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const undo = page.getByRole('button', { name: 'Undo', exact: true, includeHidden: true });
    await revealTool(undo); await undo.click();
    await expect(editor(page).getByText('Hello', { exact: true })).toHaveCSS('background-color', 'rgb(255, 102, 0)');
    await revealTool(undo); await undo.click(); expect(await html(page)).toBe(before);
  }
});

test('table and cell color controls apply new palette colors through real transactions', async ({ page }) => {
  await open(page, '<table><tr><td><p>Cell</p></td></tr></table>');
  for (const [command, transparent] of commands.slice(3)) {
    await editor(page).locator('td').click();
    const before = await html(page), dialog = await colorDialog(page, command);
    await expect(dialog.getByRole('option')).toHaveCount(transparent ? 257 : 256);
    await choose(dialog, '#663399'); await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    const target = editor(page).locator(command.startsWith('table') ? 'table' : 'td');
    await expect(target).toHaveCSS(command.endsWith('Background') ? 'background-color' : 'border-top-color', 'rgb(102, 51, 153)');
    const undo = page.getByRole('button', { name: 'Undo', exact: true, includeHidden: true });
    await revealTool(undo); await undo.click(); expect(await html(page)).toBe(before);
  }
});

for (const [width, height] of [[320, 812], [375, 812], [768, 1024], [1440, 900]] as const) {
  test(`all color controls keep readable rows and bounded scrolling at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, '<p>Hello world</p><table><tr><td><p>Cell</p></td></tr></table>');
    for (const [command, transparent] of commands) {
      if (command.startsWith('table') || command.startsWith('cell')) await editor(page).locator('td').click();
      else await selectHello(page);
      const dialog = await colorDialog(page, command), list = dialog.getByRole('listbox');
      await expect(dialog.getByRole('option')).toHaveCount(transparent ? 257 : 256);
      expect(await dialog.evaluate(element => {
        const box = element.getBoundingClientRect();
        return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && element.scrollWidth <= element.clientWidth;
      })).toBe(true);
      expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      expect((await dialog.getByRole('option').first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: info.outputPath(`${command}.png`) });
      await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
    }
  });
}

test('forced-colors preserves the swatch and visible listbox focus', async ({ page, browserName }) => {
  // forced-colors のエミュレーションは Chromium でのみ信頼でき、Firefox BiDi は protocol error、WebKit は未実装になる。
  // Mô phỏng forced-colors chỉ đáng tin trên Chromium; Firefox BiDi báo protocol error, WebKit không hỗ trợ.
  test.skip(browserName !== 'chromium', `forced-colors emulation is unreliable on ${browserName}`);
  await open(page); await selectHello(page); await page.emulateMedia({ forcedColors: 'active' });
  const dialog = await colorDialog(page, 'textColor');
  await dialog.getByRole('searchbox').fill('#3366CC');
  const swatch = dialog.getByRole('option').locator('.wasme-color-swatch');
  await expect(swatch).toHaveCSS('forced-color-adjust', 'none'); await expect(swatch).toHaveCSS('background-color', 'rgb(51, 102, 204)');
  await dialog.getByRole('searchbox').press('ArrowDown');
  await expect(dialog.getByRole('listbox')).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
});
