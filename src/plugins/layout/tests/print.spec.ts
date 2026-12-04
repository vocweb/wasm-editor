import { expect, test } from '@playwright/test';
import { revealTool } from '../../../tests/helpers/toolbar';

test('print control invokes real frame printing without changing document content', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EPrintable%20document%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor', exact: true })).toBeVisible();
  const before = await page.evaluate(() => window.acceptance.editor.getHTML());
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const print = page.getByRole('dialog', { name: 'Page layout and print' }).getByRole('button', { name: 'Print document', exact: true });
  await expect(print).toBeEnabled();
  await page.evaluate(() => {
    const frame = window.acceptance.editor.ui.querySelector<HTMLIFrameElement>('iframe[title="Print preview"]')!;
    frame.contentWindow!.addEventListener('beforeprint', () => console.debug('wasm-editor:beforeprint'), { once: true });
  });
  const printing = page.waitForEvent('console', { predicate: message => message.type() === 'debug' && message.text() === 'wasm-editor:beforeprint' });
  await print.click(); expect((await printing).text()).toBe('wasm-editor:beforeprint');
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(before);
});

test('print preview uses resolved CSS overrides and applies pagination inside its viewer root', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EReady%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor', exact: true })).toBeVisible();
  const defaults = await page.evaluate(() => Object.values(window.acceptance.editor.stylesheets).map(url => new URL(url, location.href).href));
  const blocked: string[] = [];
  await page.route(url => defaults.includes(url.href), route => { blocked.push(route.request().url()); return route.abort(); });
  await page.evaluate(async () => {
    const editor = window.acceptance.editor, element = editor.element;
    const override = (value: string) => { const url = new URL(value, location.href); url.searchParams.set('wasme-preview-override', 'print'); return url.href; };
    const stylesheets = { ui: override(editor.stylesheets.ui), content: override(editor.stylesheets.content) };
    editor.destroy();
    const result = await window.acceptance.createEditor({ element, stylesheets, html: '<p>First printed section</p><hr data-node-type="page_break" style="break-after:page"><p>Second printed section</p>', label: 'Document editor' });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  });
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
  const preview = page.frameLocator('iframe[title="Print preview"]').getByRole('article', { name: 'Print document', includeHidden: true });
  await expect(preview).toContainText('First printed section');
  await expect(preview).toContainText('Second printed section');
  const screen = await preview.locator('.wasme-content').evaluate(content => {
    const win = content.ownerDocument.defaultView!, style = win.getComputedStyle(content);
    return { width: content.getBoundingClientRect().width, height: content.getBoundingClientRect().height, columnWidth: style.columnWidth, family: style.fontFamily };
  });
  expect(screen.width).toBeCloseTo(170 * 96 / 25.4, 0);
  expect(screen.height).toBeCloseTo(257 * 96 / 25.4, 0);
  expect(parseFloat(screen.columnWidth)).toBeCloseTo(screen.width, 0);
  expect(screen.family).not.toBe('');
  await page.emulateMedia({ media: 'print' });
  const printed = await preview.locator('.wasme-content').evaluate(content => {
    const document = content.ownerDocument, win = document.defaultView!, style = win.getComputedStyle(content);
    const pageBreak = content.querySelector<HTMLElement>('[data-we-node="page_break"]')!;
    return {
      media: win.matchMedia('print').matches,
      columnWidth: style.columnWidth, breakAfter: win.getComputedStyle(pageBreak).breakAfter,
      overflow: win.getComputedStyle(content.parentElement!).overflow,
      height: style.height, columnCount: style.columnCount,
      paper: document.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules, rule => rule.cssText)).join('\n'),
    };
  });
  expect(printed.media).toBe(true);
  // ページ全体の印刷エミュレーションは親ダイアログを隠すため、印刷時の規則を検証する。
  // Mô phỏng in toàn trang ẩn dialog cha, nên kiểm quy tắc in thay vì hình học của cây bị ẩn.
  expect(printed.height).toBe('auto');
  expect(printed.columnCount).toBe('auto');
  expect(printed.columnWidth).toBe('auto');
  expect(printed.breakAfter).toBe('page');
  expect(printed.overflow).toBe('visible');
  expect(printed.paper).toMatch(/size:\s*a4(?: portrait)?\s*;/iu);
  expect(printed.paper).toMatch(/margin:\s*20mm/iu);
  expect(blocked).toEqual([]);
});

test('preview CSS failure keeps Print disabled and leaves the source document unchanged', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EKeep%20the%20source%3C%2Fp%3E');
  const surface = page.getByRole('textbox', { name: 'Document editor', exact: true });
  await expect(surface).toBeVisible();
  const before = await page.evaluate(() => window.acceptance.editor.getHTML());
  const contentURL = await page.evaluate(() => new URL(window.acceptance.editor.stylesheets.content, location.href).href);
  await page.route(url => url.href === contentURL, route => route.fulfill({ status: 404, body: '' }));
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  await expect(dialog.getByRole('alert')).toContainText('CSS_LOAD_FAILED');
  await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(before);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await surface.click(); await surface.press('End'); await surface.pressSequentially('!');
  await expect(surface).toContainText('Keep the source!');
});

test('Print requires valid final-frame CSS even when a frame-only request fails', async ({ page }) => {
  await page.goto('/?html=%3Cp%3EKeep%20the%20source%3C%2Fp%3E');
  const surface = page.getByRole('textbox', { name: 'Document editor', exact: true });
  await expect(surface).toBeVisible();
  const before = await page.evaluate(() => window.acceptance.editor.getHTML());
  let rejected = 0;
  await page.route('**/*.css*', async route => {
    if (route.request().frame() !== page.mainFrame()) { rejected++; await route.fulfill({ status: 404, body: '' }); }
    else await route.continue();
  });
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print' });
  const print = dialog.getByRole('button', { name: 'Print document', exact: true });
  await expect.poll(async () => await print.isEnabled() || await dialog.getByRole('alert').isVisible()).toBe(true);
  if (rejected) {
    await expect(dialog.getByRole('alert')).toHaveText('CSS_LOAD_FAILED');
    await expect(print).toBeDisabled();
  } else {
    await expect(print).toBeEnabled();
    expect(await dialog.frameLocator('iframe').getByRole('article').evaluate(article => {
      const links = Array.from((article.getRootNode() as ShadowRoot).querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
      return links.length === 2 && links.every(link => link.sheet !== null);
    })).toBe(true);
  }
  expect(await page.evaluate(() => window.acceptance.editor.getHTML())).toEqual(before);
});
