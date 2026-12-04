import { expect, test, type Page } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import { revealTool } from '../helpers/toolbar';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

async function open(page: Page, html: string) {
  await page.goto(`/?html=${encodeURIComponent(html)}`);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
}
async function select(page: Page, from: number, to: number) {
  await page.getByRole('textbox', { name: 'Document editor' }).focus();
  await page.evaluate(({ from, to }) => {
    const surface = window.acceptance.editor.surface;
    const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
    const point = (offset: number): [Node, number] => {
      walker.currentNode = surface;
      let text: Node | null;
      while ((text = walker.nextNode())) {
        const length = text.textContent?.length ?? 0;
        if (offset <= length) return [text, offset];
        offset -= length;
      }
      throw new Error('Selection outside document');
    };
    const [anchor, anchorOffset] = point(from);
    const [head, headOffset] = point(to);
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(anchor, anchorOffset, head, headOffset);
  }, { from, to });
}
async function html(page: Page): Promise<string> {
  return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; });
}
async function tool(page: Page, command: string) {
  const button = page.getByRole('toolbar').locator(`button[data-command="${command}"]`);
  await revealTool(button);
  await button.click();
}

test('basic formatting applies only selected text and undo restores content and selection', async ({ page }) => {
  await open(page, '<p>Hello world</p>');
  await select(page, 0, 5);
  await tool(page, 'bold');
  expect(await html(page)).toBe('<p><strong>Hello</strong> world</p>');
  await expect(page.locator('button[data-command="bold"]')).toHaveAttribute('aria-pressed', 'true');
  await tool(page, 'undo');
  expect(await html(page)).toBe('<p>Hello world</p>');
  expect(await page.evaluate(() => window.editorDom.selection(window.acceptance.editor.surface)?.toString())).toBe('Hello');
  await tool(page, 'redo');
  expect(await html(page)).toBe('<p><strong>Hello</strong> world</p>');
});

test('basic stored formatting follows typing and can be explicitly turned off', async ({ page }) => {
  await open(page, '<p>End</p>');
  await select(page, 0, 0);
  await tool(page, 'bold');
  await page.keyboard.type('Bold ');
  await tool(page, 'bold');
  await page.keyboard.type('plain ');
  const surface = page.getByRole('textbox', { name: 'Document editor' });
  await expect(surface).toHaveText('Bold plain End');
  await expect(surface.locator('strong')).toHaveText('Bold ');
  expect(await html(page)).toContain('plain End');
});

test('basic paragraph tools retain text through heading alignment and clear formatting', async ({ page }) => {
  await open(page, '<p>Hello <strong>world</strong></p>');
  await select(page, 0, 11);
  await tool(page, 'heading2');
  await tool(page, 'alignment');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').selectOption('center');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('textbox').locator('h2')).toHaveCSS('text-align', 'center');
  await tool(page, 'clearFormat');
  await expect(page.getByRole('textbox').locator('strong')).toHaveCount(0);
  expect(await html(page)).toContain('Hello world');
  await tool(page, 'undo');
  expect(await html(page)).toContain('<strong>world</strong>');
});

test('basic lists create multiple items split on Enter nest and undo', async ({ page }) => {
  await open(page, '<p>One</p><p>Two</p>');
  await select(page, 0, 6);
  await tool(page, 'bulletList');
  const surface = page.getByRole('textbox');
  await expect(surface.locator('ul > li')).toHaveCount(2);
  await select(page, 6, 6);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Three');
  await expect(surface.locator('ul > li')).toHaveCount(3);
  await page.keyboard.press('Tab');
  await expect(surface.locator('ul ul li')).toHaveText('Three');
  await page.keyboard.press('Shift+Tab');
  await expect(surface.locator(':scope > div > ul > li')).toHaveCount(3);
  await tool(page, 'undo');
  await expect(surface.locator('ul ul li')).toHaveText('Three');
});

test('basic task checkbox changes model and undo restores checked state', async ({ page }) => {
  await open(page, '<p>Ship the document</p>');
  await tool(page, 'taskList');
  const checkbox = page.getByRole('textbox').getByRole('checkbox', { name: 'Completed task' });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  expect(await html(page)).toContain('data-checked="true"');
  await tool(page, 'undo');
  await expect(checkbox).not.toBeChecked();
  expect(await html(page)).toContain('data-checked="false"');
});

test('basic link dialog preserves selection filters unsafe URL and supports safe target', async ({ page }) => {
  await open(page, '<p>Read more</p>');
  await select(page, 0, 4);
  await tool(page, 'link');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('javascript:alert(1)');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(await html(page)).toBe('<p>Read more</p>');
  await dialog.getByRole('textbox').fill('/guide');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('textbox').locator('a')).toHaveText('Read');
  await tool(page, 'linkTarget');
  await page.getByRole('dialog').getByRole('combobox').selectOption('_blank');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('textbox').locator('a')).toHaveAttribute('rel', 'noopener noreferrer');
  await tool(page, 'unlink');
  expect(await html(page)).toBe('<p>Read more</p>');
});

test('basic code tools preserve whitespace while highlighting and editing', async ({ page }) => {
  await open(page, '<p>const answer = 42;</p>');
  await select(page, 0, 18);
  await tool(page, 'codeBlock');
  await tool(page, 'codeLanguage');
  await page.getByRole('dialog').getByRole('combobox').selectOption('javascript');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click();
  const code = page.getByRole('textbox').locator('pre');
  await expect(code.locator('.wasme-code-keyword')).toContainText('const');
  await expect(code).toHaveText('const answer = 42;');
  await select(page, 18, 18);
  await page.keyboard.press('Enter');
  await page.keyboard.type('answer++;');
  await expect(code).toHaveText('const answer = 42;\nanswer++;');
  expect(await html(page)).toContain('const answer = 42;\nanswer++;');
  await tool(page, 'codeExit');
  await page.keyboard.type('After');
  await expect(page.getByRole('textbox').locator('p')).toHaveText('After');
});

test('basic copied anchors receive unique IDs without changing existing link targets', async ({ page }) => {
  await open(page, '<p id="section">Original</p><p><a href="#section">Existing</a></p><p>End</p>');
  await select(page, 19, 19);
  const result = await page.evaluate(() => window.acceptance.editor.importContent('<p id="section">Copy</p><p><a href="#section">Copied link</a></p>', 'html'));
  expect(result.ok).toBe(true);
  const exported = await html(page);
  expect(exported).toContain('id="section"');
  expect(exported).toContain('id="section-copy-1"');
  await expect(page.getByRole('textbox').getByRole('link', { name: 'Existing', exact: true })).toHaveAttribute('href', /#section$/);
  await expect(page.getByRole('textbox').getByRole('link', { name: 'Copied link', exact: true })).toHaveAttribute('href', /#section-copy-1$/);
  await page.getByRole('button', { name: 'Update reading view' }).click();
  await expect(page.getByRole('article').locator('[id="section-copy-1"]')).toHaveText('Copy');
  await tool(page, 'undo');
  expect(await html(page)).not.toContain('section-copy-1');
});

test('basic list replacement and boundary deletion retain unselected text', async ({ page }) => {
  await open(page, '<ul><li><p>One</p></li><li><p>Two</p></li></ul>');
  await select(page, 2, 4);
  await page.keyboard.type('X');
  expect(await html(page)).toBe('<ul><li><p>OnXwo</p></li></ul>');
  await tool(page, 'undo');
  expect(await html(page)).toBe('<ul><li><p>One</p></li><li><p>Two</p></li></ul>');
  await select(page, 3, 3);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Backspace');
  expect(await html(page)).toBe('<ul><li><p>OneTwo</p></li></ul>');
  await tool(page, 'undo');
  await select(page, 0, 0);
  await page.keyboard.press('Backspace');
  expect(await html(page)).toContain('<p>One</p><ul>');
});

test('basic block formatting includes empty paragraphs and multilevel lists show one marker', async ({ page }) => {
  await open(page, '<p>A</p><p></p><p>B</p>');
  await select(page, 0, 2);
  await tool(page, 'heading2');
  await expect(page.getByRole('textbox').locator('h2')).toHaveCount(3);
  await tool(page, 'undo');
  await tool(page, 'multilevelList');
  await expect(page.getByRole('textbox').locator('ol')).toHaveCSS('list-style-type', 'none');
});

test('basic code indentation inside a list does not restructure list items', async ({ page }) => {
  await open(page, '<ul><li><p>One</p></li><li><pre data-language=\"javascript\">const x = 1;</pre></li></ul>');
  await select(page, 3, 3);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox').locator('ul ul')).toHaveCount(0);
  await expect(page.getByRole('textbox').locator('pre')).toContainText('  const x = 1;');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('textbox').locator('pre')).toHaveText('const x = 1;');
});
