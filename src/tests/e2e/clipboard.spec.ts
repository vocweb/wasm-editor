import { readFile } from 'node:fs/promises';
import { installEditorDom } from '../helpers/editor-dom';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type * as ClipboardPlugin from '../../plugins/clipboard/src/index';
import type * as BrowserEditor from '../../browser/src/editor';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

async function open(page: Page, html: string, options: { markdownPaste?: boolean; readOnly?: boolean; plugin?: boolean } = {}) {
  await page.goto(`/?html=${encodeURIComponent(html)}`);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  await page.evaluate(async ({ url, browserUrl, content, options }) => {
    // ブラウザー専用 module を実ページで読み、Node runner に DOM/Wasm を読み込ませない。
    // Nạp module chỉ dành cho browser trong trang thật để Node runner không tải DOM/Wasm.
    const { clipboard } = await import(url) as typeof ClipboardPlugin;
    const { createEditor } = await import(browserUrl) as typeof BrowserEditor;
    window.acceptance.editor.destroy();
    const result = await createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: content, label: 'Document editor', plugins: options.plugin === false ? [] : [clipboard({ markdownPaste: options.markdownPaste ?? true })], readOnly: options.readOnly ?? false });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
    result.value.on('error', error => window.acceptance.errors.push(error.code));
  }, { url: `/@fs${fileURLToPath(new URL('../../plugins/clipboard/src/index.ts', import.meta.url))}`, browserUrl: `/@fs${fileURLToPath(new URL('../../browser/src/editor.ts', import.meta.url))}`, content: html, options });
}
async function select(page: Page, from: number, to: number, selector = 'p', endSelector = selector) {
  await page.evaluate(({ from, to, selector, endSelector }) => {
    const editor = window.acceptance.editor;
    const first = document.createTreeWalker(editor.surface.querySelector(selector)!, NodeFilter.SHOW_TEXT).nextNode()!;
    const last = document.createTreeWalker(editor.surface.querySelector(endSelector)!, NodeFilter.SHOW_TEXT).nextNode()!;
    editor.surface.focus(); window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(first, from, last, to);
  }, { from, to, selector, endSelector });
}
async function paste(page: Page, text: string, html = '', plain = false) {
  await page.evaluate(({ text, html, plain }) => {
    const surface = window.acceptance.editor.surface;
    if (plain) surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, shiftKey: true, bubbles: true }));
    const event = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    // Firefox は event の store を複製するため、実際の clipboardData へ設定する。
    // Firefox sao chép kho sự kiện, vì vậy gán dữ liệu vào clipboardData thực tế.
    event.clipboardData!.setData('text/plain', text); if (html) event.clipboardData!.setData('text/html', html);
    surface.dispatchEvent(event);
  }, { text, html, plain });
}
async function html(page: Page) { return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; }); }
async function drag(page: Page, offset: number, options: { copy?: boolean; stale?: boolean; invalid?: boolean; external?: string } = {}) {
  await page.evaluate(({ offset, options }) => {
    const surface = window.acceptance.editor.surface;
    const start = new DragEvent('dragstart', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true });
    if (!options.external) surface.dispatchEvent(start);
    if (options.stale) window.acceptance.editor.executeCommand('pastePlainText', 'changed');
    const target = document.createTreeWalker(surface.querySelector('p')!, NodeFilter.SHOW_TEXT).nextNode()!;
    const range = document.createRange(); range.setStart(target, Math.min(offset, target.textContent!.length)); range.collapse(true);
    const rect = range.getBoundingClientRect();
    const event = new DragEvent('drop', { dataTransfer: new DataTransfer(), clientX: options.invalid ? -100 : rect.x + 0.1, clientY: options.invalid ? -100 : rect.y + rect.height / 2, ctrlKey: options.copy ?? false, bubbles: true, cancelable: true });
    if (options.external) { event.dataTransfer!.setData('text/html', options.external); event.dataTransfer!.setData('text/plain', 'external'); }
    else for (const type of start.dataTransfer!.types) event.dataTransfer!.setData(type, start.dataTransfer!.getData(type));
    surface.dispatchEvent(event); surface.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
  }, { offset, options });
}

test('basic rich Copy uses only selected model marks and never serializes editor UI', async ({ page }) => {
  await open(page, '<p>before<strong>bold</strong><br><em>after</em>end</p>');
  await page.evaluate(() => {
    const surface = window.acceptance.editor.surface, first = surface.querySelector('strong')!.firstChild!, last = surface.querySelector('em')!.firstChild!;
    surface.focus(); window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(first, 1, last, 2);
  });
  const copied = await page.evaluate(() => {
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    window.acceptance.editor.surface.dispatchEvent(event);
    return { html: event.clipboardData!.getData('text/html'), text: event.clipboardData!.getData('text/plain') };
  });
  expect(copied.text).toBe('old\naf'); expect(copied.html).toContain('<strong>old</strong>'); expect(copied.html).toContain('<em>af</em>');
  expect(copied.html).not.toMatch(/before|after|data-we-|contenteditable|wasme-node/);
  expect(await html(page)).toContain('before');
});

test('basic failed write preserves Cut source, successful Cut and Undo are one operation', async ({ page }) => {
  await open(page, '<p>abcdef</p>'); await select(page, 1, 3);
  await page.evaluate(() => {
    const event = new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    const write = event.clipboardData!.setData.bind(event.clipboardData); let writes = 0;
    event.clipboardData!.setData = (type, value) => { if (++writes === 2) throw new Error('Clipboard denied'); write(type, value); };
    window.acceptance.editor.surface.dispatchEvent(event);
  });
  expect(await html(page)).toBe('<p>abcdef</p>');
  expect(await page.evaluate(() => window.acceptance.errors)).toContain('CLIPBOARD_FAILED');
  await page.evaluate(() => { window.acceptance.editor.surface.dispatchEvent(new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })); });
  expect(await html(page)).toBe('<p>adef</p>');
  await page.evaluate(() => window.acceptance.editor.undo()); expect(await html(page)).toBe('<p>abcdef</p>');
});

test('basic browser binder still handles plain and HTML paste with no clipboard plugin', async ({ page }) => {
  await open(page, '<p>AB</p>', { plugin: false }); await select(page, 1, 1);
  await paste(page, 'x'); await expect(page.getByRole('textbox').locator('p')).toHaveText('AxB');
  await paste(page, 'y', '<p><strong>y</strong></p>'); await expect(page.getByRole('textbox').locator('strong')).toHaveText('y');
  await page.evaluate(() => window.acceptance.editor.undo()); await expect(page.getByRole('textbox').locator('p')).toHaveText('AxB');
});

test('basic Markdown toggle, structured HTML priority and ModShiftV stay independent', async ({ page }) => {
  await open(page, '<p></p>'); await select(page, 0, 0);
  await paste(page, '# Heading'); await expect(page.getByRole('textbox').locator('h1')).toHaveText('Heading');
  await page.evaluate(() => window.acceptance.editor.undo());
  await page.evaluate(() => window.acceptance.editor.executeCommand('toggleMarkdownPaste'));
  await paste(page, '# Literal'); await expect(page.getByRole('textbox')).toContainText('# Literal'); await expect(page.getByRole('textbox').locator('h1')).toHaveCount(0);
  await page.evaluate(() => window.acceptance.editor.undo());
  await page.evaluate(() => window.acceptance.editor.executeCommand('toggleMarkdownPaste'));
  await paste(page, '**literal**', '<p><strong>literal</strong></p>', true);
  await expect(page.getByRole('textbox')).toHaveText('**literal**'); await expect(page.getByRole('textbox').locator('strong')).toHaveCount(0);
  await page.evaluate(() => window.acceptance.editor.undo());
  await paste(page, '# Not a heading', '<p><strong># Not a heading</strong></p>');
  await expect(page.getByRole('textbox').locator('strong')).toHaveText('# Not a heading'); await expect(page.getByRole('textbox').locator('h1')).toHaveCount(0);
});

test('basic explicit plain paste inserts literal text with no clipboard permission or HTML parser', async ({ page }) => {
  await open(page, '<p>AB</p>'); await select(page, 1, 1);
  const result = await page.evaluate(() => window.acceptance.editor.executeCommand('pastePlainText', '<b>literal</b> **text**'));
  expect(result.ok).toBe(true); await expect(page.getByRole('textbox')).toHaveText('A<b>literal</b> **text**B');
  await expect(page.getByRole('textbox').locator('b,strong')).toHaveCount(0);
});

test('basic office and spreadsheet fixtures retain supported style without active content', async ({ page }) => {
  await open(page, '<p></p>'); await select(page, 0, 0);
  const office = await readFile(new URL('../../plugins/clipboard/tests/fixtures/office.html', import.meta.url), 'utf8');
  await paste(page, 'Styled office text bold\nSecond paragraph', office);
  const exported = await html(page);
  expect(exported).toContain('text-align:center'); expect(exported).toContain('font-family:serif'); expect(exported).toContain('font-size:18px'); expect(exported).toContain('color:red');
  expect(exported).toContain('<strong> bold</strong>'); expect(exported).not.toContain('<script');
  await page.evaluate(() => window.acceptance.editor.setHTML('<p></p>')); await select(page, 0, 0);
  const spreadsheet = await readFile(new URL('../../plugins/clipboard/tests/fixtures/spreadsheet.html', import.meta.url), 'utf8');
  await paste(page, 'Quarter\tValue\nQ1\t42', spreadsheet);
  await expect(page.getByRole('textbox').locator('td')).toHaveText(['Quarter', 'Value', 'Q1', '42']);
  expect(await html(page)).toContain('background-color:yellow');
});

test('basic empty filtered HTML falls back to its available plain text', async ({ page }) => {
  await open(page, '<p>AB</p>'); await select(page, 1, 1);
  await paste(page, 'visible', '<p><script>bad()</script></p>');
  await expect(page.getByRole('textbox')).toHaveText('AvisibleB');
});

test('basic code paste keeps Markdown literal and ignores rich HTML formatting', async ({ page }) => {
  await open(page, '<pre><code>AB</code></pre>'); await select(page, 1, 1, 'pre');
  await paste(page, '**X**', '<p><strong>X</strong></p>');
  await expect(page.getByRole('textbox').locator('pre')).toHaveText('A**X**B');
  await expect(page.getByRole('textbox').locator('strong')).toHaveCount(0);
});

test('basic internal drag maps a forward move and Undo restores the entire source', async ({ page }) => {
  await open(page, '<p>abcdef</p>'); await select(page, 1, 3); await drag(page, 5);
  await expect(page.getByRole('textbox')).toHaveText('adebcf');
  await page.evaluate(() => window.acceptance.editor.undo()); expect(await html(page)).toBe('<p>abcdef</p>');
  await select(page, 1, 3); await drag(page, 6, { copy: true }); await expect(page.getByRole('textbox')).toHaveText('abcdefbc');
});

test('basic stale or invalid drag cannot delete its source and external drop is sanitized', async ({ page }) => {
  await open(page, '<p>abcdef</p>'); await select(page, 1, 3); await drag(page, 5, { invalid: true });
  expect(await html(page)).toBe('<p>abcdef</p>');
  await select(page, 1, 3); await drag(page, 5, { stale: true }); await expect(page.getByRole('textbox')).toHaveText('achangeddef');
  expect(await page.evaluate(() => window.acceptance.errors)).toContain('STALE_DRAG');
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>AB</p>')); await select(page, 1, 1);
  await drag(page, 1, { external: '<p><strong>X</strong><script>bad()</script></p>' });
  await expect(page.getByRole('textbox')).toHaveText('AXB'); expect(await html(page)).toContain('<strong>X</strong>'); expect(await html(page)).not.toContain('<script');
});

test('basic read-only allows model Copy but neither Cut nor paste mutates content', async ({ page }) => {
  await open(page, '<p>read only</p>', { readOnly: true }); await select(page, 0, 4);
  const copied = await page.evaluate(() => {
    const event = new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }); window.acceptance.editor.surface.dispatchEvent(event); return event.clipboardData!.getData('text/plain');
  });
  expect(copied).toBe('read'); await paste(page, 'overwrite'); expect(await html(page)).toBe('<p>read only</p>');
});
