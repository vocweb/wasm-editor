import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type * as Fixture from '../../../tests/fixtures/toolbar-layout/browser';
import type { View } from '../../../browser/src/api/types';
import { revealTool } from '../../../tests/helpers/toolbar';

const pluginURL = `/@fs${fileURLToPath(new URL('../../../tests/fixtures/toolbar-layout/browser.ts', import.meta.url))}`;
test.beforeEach(async ({ page }) => {
  await page.goto('/?html=%3Cp%3EBody%3C%2Fp%3E'); await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  // Node の静的 import は実 browser の module 境界を初期化できない。
  // Import tĩnh phía Node không thể khởi tạo ranh giới module trong browser thật.
  await page.evaluate(async url => {
    const { mountPanels } = await import(url) as typeof Fixture; window.acceptance.editor.destroy();
    const result = await mountPanels(document.querySelector<HTMLElement>('#editor')!, { showOutline: true }, '<h1 id="chapter">Chapter</h1><h2>Detail</h2><p>Body</p>');
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, pluginURL);
});
test('title outline TOC and footnote dialogs keep real HTML/snapshot semantics and one-step undo', async ({ page }) => {
  const surface = page.getByRole('textbox', { name: 'Document editor' });
  const title = page.getByRole('button', { name: 'Document title', exact: true, includeHidden: true });
  await revealTool(title); await title.click();
  let dialog = page.getByRole('dialog', { name: 'Document title', exact: true }); await dialog.getByRole('textbox', { name: 'Document title', exact: true }).fill('Tài liệu'); await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(surface.locator('h1').first()).toHaveText('Tài liệu'); await expect(page.getByRole('navigation', { name: 'Document outline' }).getByRole('button', { name: 'Detail', exact: true })).toBeVisible();
  const contents = page.getByRole('button', { name: 'Insert table of contents', exact: true, includeHidden: true });
  await revealTool(contents); await contents.click(); await expect(surface.locator('nav a[href$="#chapter"]')).toHaveText('Chapter'); await expect(surface.locator('nav ol ol a')).toHaveText('Detail');
  await page.evaluate(() => { const editor = window.acceptance.editor, current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code); editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 1, steps: [], selection: { type: 'text', anchor: { path: [4, 0], offset: 4 }, head: { path: [4, 0], offset: 4 } } }); });
  const footnote = page.getByRole('button', { name: 'Insert footnote', exact: true, includeHidden: true });
  await revealTool(footnote); await footnote.click(); dialog = page.getByRole('dialog', { name: 'Insert footnote', exact: true }); await dialog.getByRole('textbox', { name: 'Insert footnote', exact: true }).fill('Note content'); await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(surface.getByRole('link', { name: 'Footnote 1', exact: true })).toBeVisible(); await expect(surface.locator('section')).toContainText('Note content'); await expect(surface.locator('section a[data-footnote-backlink="true"]')).toHaveAttribute('href', /footnote-ref/u);
  await page.evaluate(() => { const editor = window.acceptance.editor, current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code); editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 2, steps: [], selection: { type: 'text', anchor: { path: [4, 1], offset: 0 }, head: { path: [4, 1], offset: 0 } } }); });
  const editFootnote = page.getByRole('button', { name: 'Edit footnote', exact: true, includeHidden: true });
  await revealTool(editFootnote); await editFootnote.click(); dialog = page.getByRole('dialog', { name: 'Edit footnote', exact: true }); await dialog.getByRole('textbox', { name: 'Edit footnote', exact: true }).fill('Revised <safe>'); await dialog.getByRole('button', { name: 'Apply', exact: true }).click(); await expect(surface.locator('section')).toContainText('Revised <safe>');
  const beforeDelete = await page.evaluate(() => window.acceptance.editor.getHTML());
  const removeFootnote = page.getByRole('button', { name: 'Remove footnote', exact: true, includeHidden: true });
  await revealTool(removeFootnote); await removeFootnote.click(); await expect(surface.locator('section')).toHaveCount(0); await page.evaluate(() => window.acceptance.editor.undo()); expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(beforeDelete);
  const roundtrip = await page.evaluate(() => {
    const editor = window.acceptance.editor, html = editor.getHTML(), snapshot = editor.getState(); if (!html.ok || !snapshot.ok) throw new Error('EXPORT_FAILED');
    const restored = editor.setState(snapshot.value); if (!restored.ok) throw new Error(restored.error.code); const fromSnapshot = editor.getHTML();
    const imported = editor.setHTML(html.value.content); if (!imported.ok) throw new Error(imported.error.code); return { html, fromSnapshot, fromHTML: editor.getHTML() };
  }); expect(roundtrip.fromSnapshot).toEqual(roundtrip.html); expect(roundtrip.fromHTML).toEqual(roundtrip.html);
  expect(roundtrip.html.ok && roundtrip.html.value.content).not.toContain('Document outline');
  await page.evaluate(() => window.acceptance.editor.setReadOnly(true)); await page.getByRole('navigation', { name: 'Document outline' }).getByRole('button', { name: 'Detail', exact: true }).click(); await expect(footnote).toBeDisabled();
});
test('browser clipboard carries full definition, remaps IDs and Backspace removes its paired definition', async ({ page }) => {
  const copied = await page.evaluate(() => {
    const editor = window.acceptance.editor; const loaded = editor.setHTML('<p>Body</p>'); if (!loaded.ok) throw new Error(loaded.error.code);
    const move = (path: number[], offset: number, end = offset) => { const current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code); const result = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path, offset }, head: { path, offset: end } } }); if (!result.ok) throw new Error(result.error.code); };
    move([0, 0], 2); const inserted = editor.executeCommand('insertFootnote', 'Copied definition'); if (!inserted.ok) throw new Error(inserted.error.code);
    move([0, 1], 0, 1); editor.surface.focus();
    const copy = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }); editor.surface.dispatchEvent(copy);
    move([0, 2], 0);
    const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    for (const type of copy.clipboardData!.types) paste.clipboardData!.setData(type, copy.clipboardData!.getData(type));
    editor.surface.dispatchEvent(paste);
    const state = editor.getState(); if (!state.ok) throw new Error(state.error.code); const snapshot: Pick<View, 'document'> = JSON.parse(state.value); return { records: snapshot.document, types: [...copy.clipboardData!.types] };
  });
  const refs = copied.records.filter(record => record.kind === 'footnote_ref'), definitions = copied.records.filter(record => record.kind === 'footnote_definition'); expect(refs).toHaveLength(2); expect(definitions).toHaveLength(2); expect(new Set(refs.map(ref => ref.attributes.id)).size).toBe(2); expect(refs.map(ref => ref.attributes.number)).toEqual([1, 2]);
  for (const ref of refs) expect(definitions.find(definition => definition.attributes.id === ref.attributes.reference)?.attributes.reference).toBe(ref.attributes.id);
  const surface = page.getByRole('textbox', { name: 'Document editor' }); await surface.press('Backspace'); await expect(surface.locator('section')).toHaveCount(1); await expect(surface.locator('span[data-footnote-number]')).toHaveCount(1); await page.evaluate(() => window.acceptance.editor.undo()); await expect(surface.locator('section')).toHaveCount(2);
});
