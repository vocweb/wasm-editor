import { expect, test, type Locator } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import { fileURLToPath } from 'node:url';
import type * as LanguagePlugin from '../../plugins/localization/src/index';
import { localize } from '../../plugins/localize/src/index';
import { revealTool } from '../helpers/toolbar';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

const surface = (page: import('@playwright/test').Page) => page.getByRole('textbox', { name: 'Document editor', exact: true });

test('editing content uses the available width with compact outer spacing at every viewport', async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/?html=%3Ch1%3EChapter%3C%2Fh1%3E%3Cp%3EBody%3C%2Fp%3E');
    await expect(surface(page)).toBeVisible();
    const bounds = await surface(page).evaluate(element => {
      const content = element.firstElementChild!, style = getComputedStyle(element);
      return { padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft], width: content.getBoundingClientRect().width, available: element.clientWidth, top: content.firstElementChild!.getBoundingClientRect().top - element.getBoundingClientRect().top, firstMargin: getComputedStyle(content.firstElementChild!).marginTop, lastMargin: getComputedStyle(content.lastElementChild!).marginBottom, overflow: element.scrollWidth > element.clientWidth };
    });
    expect(bounds.padding).toEqual(['8px', '8px', '8px', '8px']);
    expect(bounds.width).toBeCloseTo(bounds.available - 16, 0);
    expect(bounds.top).toBeCloseTo(8, 0);
    expect(bounds.firstMargin).toBe('0px'); expect(bounds.lastMargin).toBe('0px');
    expect(bounds.overflow).toBe(false);
    await expect(page.locator('#editor .wasme-editor > .wasme-outline')).toBeHidden();
    await expect(page.locator('#editor .wasme-editor > .wasme-minimap')).toBeHidden();
  }
});

test('basic full viewport preserves selection keyboard focus and host layout on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?html=%3Cp%3EAlpha%20bravo%3C%2Fp%3E'); await expect(surface(page)).toBeVisible();
  const before = await page.evaluate(() => {
    const editor = window.acceptance.editor, current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code);
    editor.surface.focus(); const result = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path: [0, 0], offset: 2 }, head: { path: [0, 0], offset: 7 } } });
    if (!result.ok) throw new Error(result.error.code);
    return { selection: editor.getSelection(), html: editor.getHTML(), className: editor.element.className };
  });
  const expand = page.getByRole('button', { name: 'Expand editor', exact: true, includeHidden: true });
  await revealTool(expand); await expand.click(); await expect(expand).toHaveAttribute('aria-pressed', 'true'); await expect(surface(page)).toBeFocused();
  await expect(page.locator('#editor .wasme-editor')).toHaveClass(/wasme-full-viewport/);
  const contrasts = await expand.evaluate(element => {
    const luminance = (color: string) => color.match(/\d+(?:\.\d+)?/g)!.slice(0, 3).map(value => { const channel = Number(value) / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
    return [element, element.closest('.wasme-editor')!.querySelector('.wasme-surface')!].map(target => {
      let background = target;
      while (getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') background = background.parentElement!;
      const a = luminance(getComputedStyle(target).color), b = luminance(getComputedStyle(background).backgroundColor);
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    });
  });
  expect(Math.min(...contrasts)).toBeGreaterThanOrEqual(4.5);
  expect(await page.getByRole('toolbar', { name: 'Editor tools' }).evaluate(toolbar => Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button')).filter(button => button.getClientRects().length && !button.disabled).every(button => button.getBoundingClientRect().height >= 44 && (button.getAttribute('aria-label') || button.textContent || '').trim().length > 0))).toBe(true);
  await revealTool(expand); await expand.click(); await expect(expand).toHaveAttribute('aria-pressed', 'false'); await expect(surface(page)).toBeFocused();
  const after = await page.evaluate(() => ({ selection: window.acceptance.editor.getSelection(), html: window.acceptance.editor.getHTML(), className: window.acceptance.editor.element.className, overflow: document.documentElement.scrollWidth > innerWidth }));
  expect(after.selection.ok && after.selection.value.selection).toEqual(before.selection.ok && before.selection.value.selection);
  expect(after.html).toEqual(before.html); expect(after.className).toBe(before.className); expect(after.overflow).toBe(false);
  await surface(page).press('Tab'); await expect(surface(page)).not.toBeFocused(); await page.keyboard.press('Shift+Tab'); await expect(surface(page)).toBeFocused();
  await expect(surface(page)).toHaveCSS('outline-style', 'none');
  await expect(page.locator('#editor .wasme-editor')).toHaveCSS('border-color', await surface(page).evaluate(element => getComputedStyle(element).caretColor));
});

test('one editor focus frame encloses the toolbar and excludes dialogs and other instances', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EFocus%20frame%3C%2Fp%3E'); await expect(surface(page)).toBeVisible();
  await page.evaluate(async () => {
    const element = document.createElement('div'); element.id = 'focus-isolation-editor';
    const host = document.createElement('button'); host.id = 'host-focus-target'; host.textContent = 'Host focus target';
    document.body.append(element, host);
    const result = await window.acceptance.createEditor({ element, html: '<p>Second instance</p>', label: 'Second document editor' });
    if (!result.ok) throw new Error(result.error.code);
  });
  const root = page.locator('#editor .wasme-editor'), secondary = page.locator('#focus-isolation-editor .wasme-editor');
  const host = page.getByRole('button', { name: 'Host focus target', exact: true });
  const frame = (element: Locator) => element.evaluate(target => {
    const style = getComputedStyle(target);
    return { borders: [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor], shadow: style.boxShadow };
  });
  await host.focus();
  const inactive = await frame(root), secondaryInactive = await frame(secondary);
  await surface(page).focus();
  await expect(surface(page)).toHaveCSS('outline-style', 'none');
  const active = await frame(root), accent = await surface(page).evaluate(element => getComputedStyle(element).caretColor);
  expect(active.borders).toEqual([accent, accent, accent, accent]);
  expect(active.shadow).toContain(accent);
  expect(active.shadow).toMatch(/0px 0px 0px [1-9]\d*(?:\.\d+)?px/);
  expect(active).not.toEqual(inactive);
  expect(await root.evaluate(element => {
    const frame = element.getBoundingClientRect(), toolbar = element.querySelector(':scope > .wasme-toolbar')!.getBoundingClientRect();
    return toolbar.left >= frame.left && toolbar.top >= frame.top && toolbar.right <= frame.right && toolbar.bottom <= frame.bottom;
  })).toBe(true);
  await expect.poll(() => frame(secondary)).toEqual(secondaryInactive);
  await surface(page).press('Shift+Tab');
  const toolbarFocus = root.getByRole('toolbar', { name: 'Editor tools', exact: true }).locator(':focus');
  await expect(toolbarFocus).toHaveCount(1);
  await expect(toolbarFocus).toHaveCSS('outline-style', 'solid');
  await expect(toolbarFocus).toHaveCSS('outline-color', accent);
  expect(await toolbarFocus.evaluate(element => parseFloat(getComputedStyle(element).outlineWidth))).toBeGreaterThan(0);
  await expect.poll(() => frame(root)).toEqual(active);
  await host.focus(); await expect.poll(() => frame(root)).toEqual(inactive);
  await page.getByRole('textbox', { name: 'Second document editor', exact: true }).focus();
  await expect.poll(() => frame(root)).toEqual(inactive);
  expect(await frame(secondary)).not.toEqual(secondaryInactive);
  const link = root.getByRole('button', { name: 'Link URL', exact: true, includeHidden: true });
  await revealTool(link); await link.click();
  const dialog = page.getByRole('dialog', { name: 'Link URL', exact: true });
  await expect(dialog).toBeVisible(); await dialog.getByRole('textbox').first().focus();
  await expect.poll(() => frame(root)).toEqual(inactive);
  await expect.poll(() => frame(secondary)).toEqual(secondaryInactive);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
});

test('basic empty placeholder stays view-only in readonly and UI direction remains independent of content', async ({ page }) => {
  await page.goto('/?html=%3Cp%3E%3C%2Fp%3E'); await expect(surface(page)).toBeVisible();
  await expect(surface(page)).toHaveAttribute('data-empty', 'true');
  expect(await surface(page).evaluate(element => getComputedStyle(element, '::before').content)).toContain('Begin your document');
  const readonly = await page.evaluate(() => { const editor = window.acceptance.editor; editor.setReadOnly(true); return { html: editor.getHTML(), state: editor.getState() }; });
  await expect(surface(page)).toHaveAttribute('contenteditable', 'false'); await expect(surface(page)).toHaveAttribute('data-empty', 'true');
  expect(readonly.html.ok && readonly.html.value.content).toBe('<p></p>'); expect(readonly.state.ok && readonly.state.value).not.toContain('Begin your document');
  await page.evaluate(async url => {
    const { languageTools } = await import(url) as typeof LanguagePlugin;
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>Content</p>', label: 'Document editor', plugins: [languageTools({ uiDirection: 'rtl' })] });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
    const directed = result.value.executeCommand('contentDirection', 'ltr'); if (!directed.ok) throw new Error(directed.error.code);
  }, `/@fs${fileURLToPath(new URL('../../plugins/localization/src/index.ts', import.meta.url))}`);
  await expect(page.getByRole('toolbar', { name: 'Editor tools' })).toHaveAttribute('dir', 'rtl');
  await expect(surface(page).locator('[data-we-node="doc"]')).toHaveAttribute('dir', 'ltr');
  expect(await surface(page).evaluate(element => getComputedStyle(element).direction)).toBe('ltr');
});

test('default toolbar icons retain accessible names and share hover and keyboard tooltips', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EHello%20world%3C%2Fp%3E'); await expect(surface(page)).toBeVisible();
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools', exact: true });
  for (const label of ['Undo', 'Redo', 'Bold', 'Expand editor', 'HTML source', 'Special characters', 'Commands', 'Search', 'Templates and fields', 'Document title', 'Page layout and print']) {
    const control = toolbar.getByRole('button', { name: label, exact: true, includeHidden: true });
    await expect(control).toHaveAttribute('aria-label', label);
    await expect(control).toHaveAttribute('data-tooltip', label);
    const icon = control.locator('svg[data-icon]');
    await expect(icon).toHaveCount(1);
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
    await expect(icon).toHaveAttribute('viewBox', /^0 0 \d+ \d+$/);
    await expect(icon.locator('path').first()).toHaveAttribute('d', /^M.{20,}/);
  }
  const tooltip = toolbar.getByRole('tooltip', { includeHidden: true });
  await expect(tooltip).toHaveCount(1);
  const bold = toolbar.getByRole('button', { name: 'Bold', exact: true, includeHidden: true });
  await revealTool(bold); await bold.hover();
  await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText('Bold');
  await page.mouse.move(0, 0); await expect(tooltip).toBeHidden();
  const search = toolbar.getByRole('button', { name: 'Search', exact: true, includeHidden: true });
  await revealTool(search); await search.hover();
  await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText('Search');
  await page.mouse.move(0, 0); await expect(tooltip).toBeHidden();
  await revealTool(bold); await bold.focus(); await bold.press('ArrowRight');
  await expect(toolbar.getByRole('button', { name: 'Italic', exact: true })).toBeFocused();
  await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText('Italic');
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden(); await expect(surface(page)).toBeFocused();
});

test('localized icon tooltips stay inside a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?case=empty'); await expect(surface(page)).toBeVisible();
  const label = 'In đậm phần văn bản đang chọn trong tài liệu';
  await page.evaluate(async plugin => {
    const element = window.acceptance.editor.element;
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element, html: '<p>Content</p>', label: 'Document editor', plugins: [plugin] });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, localize({ bold: label }));
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools', exact: true });
  const control = toolbar.getByRole('button', { name: label, exact: true, includeHidden: true });
  await expect(control).toHaveAttribute('aria-label', label);
  await revealTool(control); await control.hover();
  const tooltip = toolbar.getByRole('tooltip');
  await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText(label);
  expect(await tooltip.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
  })).toBe(true);
  await page.mouse.move(0, 0); await expect(tooltip).toBeHidden();
  await control.focus();
  await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText(label);
  await page.keyboard.press('Escape'); await expect(tooltip).toBeHidden();
});

test('More tools exposes icon-only tools with accessible names and tooltips and applies a command to the retained selection', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EHello%20world%3C%2Fp%3E'); await expect(surface(page)).toBeVisible();
  const selection = await page.evaluate(() => {
    const editor = window.acceptance.editor, current = editor.getSelection();
    if (!current.ok) throw new Error(current.error.code);
    editor.surface.focus();
    const result = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path: [0, 0], offset: 6 }, head: { path: [0, 0], offset: 11 } } });
    if (!result.ok) throw new Error(result.error.code);
    return editor.getSelection();
  });
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools', exact: true });
  const more = toolbar.locator('.wasme-more-tools > summary');
  await expect(more).toHaveAccessibleName('More tools'); await more.click();
  const heading = toolbar.getByRole('button', { name: 'Heading 4', exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveAccessibleName('Heading 4');
  await expect(heading).toHaveAttribute('aria-label', 'Heading 4'); await expect(heading).toHaveAttribute('data-tooltip', 'Heading 4');
  await expect(heading.locator('svg[data-icon] path').first()).toHaveAttribute('d', /^M.{20,}/);
  expect(await heading.evaluate(element => (element as HTMLElement).innerText.trim())).toBe('');
  const tooltip = toolbar.getByRole('tooltip', { includeHidden: true });
  await heading.hover(); await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText('Heading 4');
  await expect(heading).toHaveAttribute('aria-describedby', (await tooltip.getAttribute('id'))!);
  await heading.click();
  await expect(heading).toBeHidden(); await expect(surface(page)).toBeFocused();
  await expect(surface(page).locator('h4')).toHaveText('Hello world');
  await expect(surface(page)).toHaveText('Hello world');
  expect(await page.evaluate(() => window.editorDom.selection(window.acceptance.editor.surface)?.toString())).toBe('world');
  const undo = toolbar.getByRole('button', { name: 'Undo', exact: true, includeHidden: true });
  await revealTool(undo); await undo.click();
  await expect(surface(page).locator('h4')).toHaveCount(0);
  const restored = await page.evaluate(() => window.acceptance.editor.getSelection());
  expect(restored.ok && restored.value.selection).toEqual(selection.ok && selection.value.selection);
});

test('favicon is served and Outline navigation has a touch-sized target', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?html=%3Ch1%3EChapter%3C%2Fh1%3E%3Cp%3EBody%3C%2Fp%3E');
  const iconURL = await page.locator('link[rel="icon"]').getAttribute('href');
  const icon = await page.request.get(iconURL!);
  expect(icon.status()).toBe(200); expect(icon.headers()['content-type']).toContain('image/svg+xml');
  await page.evaluate(async url => {
    const module = await import(url) as typeof import('../fixtures/toolbar-layout/browser');
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await module.mountPanels(element, { showOutline: true }, '<h1>Chapter</h1><p>Body</p>');
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, `/@fs${fileURLToPath(new URL('../fixtures/toolbar-layout/browser.ts', import.meta.url))}`);
  const chapter = page.getByRole('navigation', { name: 'Document outline', exact: true }).getByRole('button', { name: 'Chapter', exact: true });
  await expect(chapter).toBeVisible();
  const bounds = await chapter.boundingBox();
  expect(bounds!.width).toBeGreaterThanOrEqual(44); expect(bounds!.height).toBeGreaterThanOrEqual(44);
  await chapter.click(); await expect(surface(page)).toBeFocused();
  // WebKit はプログラム的な caret を host 要素の selection として表すため、DOM anchor ではなく入力結果で検証する。
  // WebKit biểu diễn caret lập trình bằng selection trên host, nên kiểm chứng bằng kết quả gõ thay vì DOM anchor.
  await page.keyboard.type('X');
  await expect(surface(page).locator('h1')).toHaveText('XChapter');
});

test('popup actions have labelled icons, keyboard tooltips and working Apply and Cancel', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?html=%3Cp%3EHello%20world%3C%2Fp%3E'); await expect(surface(page)).toBeVisible();
  const link = page.getByRole('button', { name: 'Link URL', exact: true, includeHidden: true });
  await revealTool(link); await link.click();
  let dialog = page.getByRole('dialog', { name: 'Link URL', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply', exact: true });
  for (const action of [cancel, apply]) {
    await expect(action.locator('svg[data-icon] path').first()).toHaveAttribute('d', /^M.{20,}/);
    await expect(action.locator('.wasme-tool-label')).toHaveText((await action.getAttribute('aria-label'))!);
  }
  await cancel.focus(); await expect(dialog.getByRole('tooltip')).toHaveText('Cancel');
  await page.keyboard.press('Escape'); await expect(dialog).toBeHidden(); await expect(surface(page)).toBeFocused();
  const source = page.getByRole('button', { name: 'HTML source', exact: true, includeHidden: true });
  await revealTool(source); await source.click();
  dialog = page.getByRole('dialog', { name: 'HTML source', exact: true });
  await dialog.getByRole('textbox', { name: 'Filtered HTML fragment', exact: true }).fill('<p>Revised</p>');
  await dialog.getByRole('button', { name: 'Apply source', exact: true }).click();
  await expect(surface(page)).toHaveText('Revised');
  const commands = page.getByRole('button', { name: 'Commands', exact: true, includeHidden: true });
  await revealTool(commands); await commands.click();
  dialog = page.getByRole('dialog', { name: 'Commands', exact: true });
  await dialog.getByRole('searchbox', { name: 'Find a command', exact: true }).fill('no such command');
  await expect(dialog.getByRole('group', { name: 'Commands', exact: true }).getByRole('button')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(dialog).toBeHidden();
});
