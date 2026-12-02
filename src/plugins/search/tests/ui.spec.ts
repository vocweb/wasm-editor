import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type * as SearchPlugin from '../src/index';
import { revealTool } from '../../../tests/helpers/toolbar';

async function openSearch(page: Page, html: string, readOnly = false) {
  await page.goto('/?html=%3Cp%3EReady%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  await page.evaluate(async ({ url, content, readonly }) => {
    // ページの実モジュールを使い、Node 側の別 Wasm 状態を UI 証拠に混ぜない。
    // Dùng module thật trong trang để không trộn trạng thái Wasm riêng phía Node vào bằng chứng UI.
    const { search } = await import(url) as typeof SearchPlugin;
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: content, label: 'Document editor', plugins: [search()], readOnly: readonly });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  }, { url: `/@fs${fileURLToPath(new URL('../src/index.ts', import.meta.url))}`, content: html, readonly: readOnly });
  const search = page.getByRole('button', { name: 'Search', exact: true, includeHidden: true });
  await revealTool(search); await search.click();
  await expect(page.getByRole('dialog', { name: 'Search and replace' })).toBeVisible();
}

test('dialog finds canonical text across marks, navigates both ways and atomically replaces all', async ({ page }) => {
  await openSearch(page, '<p><strong>tie</strong>\u0302\u0301ng tiếng</p><p>tiếng</p>');
  const dialog = page.getByRole('dialog', { name: 'Search and replace' });
  await expect(dialog.getByRole('searchbox', { name: 'Find text' })).toBeFocused();
  await dialog.getByRole('searchbox', { name: 'Find text' }).fill('tiếng');
  await expect(dialog.getByRole('status')).toHaveText('3 matches. 0 protected.');
  await dialog.getByRole('button', { name: 'Next match', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Match 1 of 3. 0 protected.');
  expect(await page.evaluate(() => window.acceptance.editor.getSelection())).toMatchObject({ ok: true, value: { selection: { type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 1], offset: 4 } } } });
  await dialog.getByRole('button', { name: 'Previous match', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Match 3 of 3. 0 protected.');
  await dialog.getByRole('textbox', { name: 'Replacement text' }).fill('đã');
  await dialog.getByRole('button', { name: 'Replace all', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('No matches found.');
  await dialog.getByRole('button', { name: 'Close search', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('đã đãđã');
  const undo = page.getByRole('button', { name: 'Undo', exact: true, includeHidden: true });
  await revealTool(undo); await undo.click();
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toMatchObject({ ok: true, value: { content: '<p><strong>tie</strong>\u0302\u0301ng tiếng</p><p>tiếng</p>' } });
});

test('dialog options and replace-one preserve unselected formatting and expose empty results', async ({ page }) => {
  await openSearch(page, '<p><strong>Cat</strong> scatter cat</p>');
  const dialog = page.getByRole('dialog', { name: 'Search and replace' });
  await dialog.getByRole('searchbox', { name: 'Find text' }).fill('cat');
  await dialog.getByRole('checkbox', { name: 'Whole word' }).check();
  await expect(dialog.getByRole('status')).toHaveText('2 matches. 0 protected.');
  await dialog.getByRole('checkbox', { name: 'Match case' }).check();
  await expect(dialog.getByRole('status')).toHaveText('1 matches. 0 protected.');
  await dialog.getByRole('button', { name: 'Next match', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Replacement text' }).fill('dog');
  await dialog.getByRole('button', { name: 'Replace match', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('No matches found.');
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toMatchObject({ ok: true, value: { content: '<p><strong>Cat</strong> scatter dog</p>' } });
  await dialog.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeFocused();
});

test('readonly permits find and navigation but prevents every replacement path', async ({ page }) => {
  await openSearch(page, '<p>hello hello</p>', true);
  const dialog = page.getByRole('dialog', { name: 'Search and replace' });
  await dialog.getByRole('searchbox', { name: 'Find text' }).fill('hello');
  await dialog.getByRole('button', { name: 'Next match', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Match 1 of 2. 0 protected.');
  await dialog.getByRole('button', { name: 'Next match', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Match 2 of 2. 0 protected.');
  await expect(dialog.getByRole('button', { name: 'Replace match', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Replace all', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('textbox', { name: 'Replacement text' })).toBeDisabled();
  expect(await page.evaluate(() => window.acceptance.editor.executeCommand('replaceAll', JSON.stringify({ text: 'hello', replacement: 'bad' })))).toMatchObject({ ok: false, error: { code: 'READ_ONLY' } });
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toMatchObject({ ok: true, value: { content: '<p>hello hello</p>' } });
});

test('protected matches remain findable and replacement skips them with diagnostics', async ({ page }) => {
  await openSearch(page, '<p data-protected="true">same</p><p>same</p>');
  const dialog = page.getByRole('dialog', { name: 'Search and replace' });
  await dialog.getByRole('searchbox', { name: 'Find text' }).fill('same');
  await dialog.getByRole('button', { name: 'Next match', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Match 1 of 2. 1 protected.');
  await expect(dialog.getByRole('button', { name: 'Replace match', exact: true })).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Replacement text' }).fill('new');
  await dialog.getByRole('button', { name: 'Replace all', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('1 protected matches were not replaced.');
  const content = await page.evaluate(() => window.acceptance.editor.getHTML());
  expect(content.ok && content.value.content).toContain('>same</p><p>new</p>');
  await page.evaluate(() => window.acceptance.editor.destroy());
  await expect(dialog).toHaveCount(0);
});
