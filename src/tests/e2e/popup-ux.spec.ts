import { devices, expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type * as Assets from '../../plugins/asset-manager/src/index';
import type * as LanguagePlugin from '../../plugins/localization/src/index';
import { revealTool } from '../helpers/toolbar';

const popups = [
  ['link', 'Link URL', 'Link URL'],
  ['source', 'HTML source', 'HTML source'],
  ['characters', 'Special characters', 'Special characters and emoji'],
  ['commands', 'Commands', 'Commands'],
  ['search', 'Search', 'Search and replace'],
  ['templates', 'Templates and fields', 'Templates and merge fields'],
  ['title', 'Document title', 'Document title'],
  ['footnote', 'Insert footnote', 'Insert footnote'],
  ['layout', 'Page layout and print', 'Page layout and print'],
] as const;

async function checkPopup(page: Page, dialog: Locator, name: string, info: TestInfo): Promise<void> {
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading').first()).toBeVisible();
  expect(await dialog.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && element.scrollWidth <= element.clientWidth;
  })).toBe(true);
  const buttons = dialog.getByRole('button');
  for (const button of await buttons.all()) {
    await expect(button.locator('svg[data-icon] path').first()).toHaveAttribute('d', /^M.{20,}/);
    const icon = await button.locator('svg[data-icon]').first().boundingBox();
    expect(icon!.width).toBe(16); expect(icon!.height).toBe(16);
    const label = await button.getAttribute('aria-label');
    await expect(button).toHaveAccessibleName(label!);
    await expect(button.locator('.wasme-tool-label')).toHaveText(label!);
    const box = await button.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44); expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const fields = dialog.locator('input:not([type]), input:is([type="text"], [type="search"], [type="url"], [type="email"], [type="tel"], [type="password"], [type="number"]), textarea, select');
  for (const field of await fields.all()) {
    if (!await field.isVisible() || !await field.isEnabled()) continue;
    await field.scrollIntoViewIfNeeded();
    await field.evaluate(element => (element as HTMLElement).blur());
    const measure = () => field.evaluate(element => {
      const style = getComputedStyle(element), box = element.getBoundingClientRect();
      const dialog = element.closest('dialog')!, outer = dialog.getBoundingClientRect();
      return {
        box: { x: box.left - outer.left + dialog.scrollLeft, y: box.top - outer.top + dialog.scrollTop, width: box.width, height: box.height },
        margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft],
        outlineOffset: parseFloat(style.outlineOffset),
        borders: [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor],
        shadow: style.boxShadow,
        accent: getComputedStyle(element.closest('.wasme-editor')!.querySelector('.wasme-surface')!).caretColor,
        select: element.tagName === 'SELECT',
        appearance: style.appearance,
        paddingEnd: parseFloat(style.paddingInlineEnd),
        background: style.backgroundImage,
        forcedColors: matchMedia('(forced-colors: active)').matches,
        direction: style.direction,
      };
    });
    const before = await measure();
    await field.focus(); await expect(field).toBeFocused();
    const after = await measure();
    for (const state of [before, after]) {
      expect(state.margins).toEqual(['0px', '0px', '0px', '0px']);
      expect(state.outlineOffset).toBeLessThanOrEqual(0);
    }
    for (const edge of ['x', 'y', 'width', 'height'] as const) expect(after.box[edge]).toBeCloseTo(before.box[edge], 2);
    expect(after.borders.every(color => color === after.accent) || after.shadow.includes(after.accent)).toBe(true);
    if (after.select && !after.forcedColors && after.direction !== 'rtl') {
      expect(after.paddingEnd).toBeGreaterThanOrEqual(32);
      expect(after.appearance).toBe('none');
      expect(after.background).toContain('data:image/svg+xml');
    }
  }
  const target = dialog.locator('button:not(:disabled)').first();
  await expect(target).toBeVisible();
  await target.focus();
  await expect(dialog.getByRole('tooltip')).toHaveText((await target.getAttribute('aria-label'))!);
  expect(await dialog.getByRole('tooltip').evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  })).toBe(true);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await expect(page.locator('.wasme-dialog .wasme-tooltip')).toHaveCount(0);
}

for (const [width, height] of [[320, 812], [375, 812], [768, 1024], [1440, 900]] as const) {
  test(`editor popups reflow with labelled icons and keyboard tooltips at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByRole('textbox', { name: 'Document editor', exact: true })).toBeVisible();
    for (const [name, opener, title] of popups) {
      const control = page.getByRole('toolbar').getByRole('button', { name: opener, exact: true, includeHidden: true });
      await revealTool(control); await control.click();
      await checkPopup(page, page.getByRole('dialog', { name: title, exact: true }), name, info);
    }
    await page.evaluate(async url => {
      const { assetManager } = await import(url) as typeof Assets;
      const element = window.acceptance.editor.element;
      window.acceptance.editor.destroy();
      const result = await window.acceptance.createEditor({ element, html: '<p>Content</p>', label: 'Document editor', plugins: [assetManager({})] });
      if (!result.ok) throw new Error(result.error.code);
      window.acceptance.editor = result.value;
    }, `/@fs${fileURLToPath(new URL('../../plugins/asset-manager/src/index.ts', import.meta.url))}`);
    const assets = page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true });
    await revealTool(assets); await assets.click();
    await checkPopup(page, page.getByRole('dialog', { name: 'Asset manager', exact: true }), 'assets-unconfigured', info);
  });
}

test('styled selects preserve keyboard selection, mirrored RTL padding and forced-colors fallback', async ({ page, browserName }) => {
  await page.goto('/');
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print', exact: true });
  const paper = dialog.getByRole('combobox', { name: 'Paper size', exact: true });
  await paper.focus(); await expect(paper).toHaveValue('A4');
  await paper.press('l'); await paper.press('Tab'); await expect(paper).toHaveValue('Letter');
  // WebKit は type-ahead の文字バッファーを約 1 秒保持するため、"l" の直後の "a" は "la" として不一致になる。
  // WebKit giữ buffer gõ tắt khoảng 1 giây, nên "a" ngay sau "l" thành "la" và không khớp lựa chọn nào.
  if (browserName === 'webkit') await page.waitForTimeout(1300);
  await paper.focus(); await paper.press('a'); await paper.press('Tab'); await expect(paper).toHaveValue('A4');
  await dialog.evaluate(element => element.setAttribute('dir', 'rtl'));
  await expect(paper).toHaveCSS('direction', 'rtl');
  await expect(paper).toHaveCSS('appearance', 'none');
  await expect(paper).toHaveCSS('background-position-x', '12px');
  expect(await paper.evaluate(element => {
    const style = getComputedStyle(element);
    return style.backgroundImage.includes('data:image/svg+xml') && parseFloat(style.paddingInlineEnd) >= 32
      && style.paddingLeft === style.paddingInlineEnd && parseFloat(style.paddingLeft) > parseFloat(style.paddingRight);
  })).toBe(true);
  await dialog.evaluate(element => element.removeAttribute('dir'));
  // forced-colors のエミュレーションは Chromium でのみ信頼でき、Firefox BiDi は protocol error、WebKit は未実装になる。
  // Mô phỏng forced-colors chỉ đáng tin trên Chromium; Firefox BiDi báo protocol error, WebKit không hỗ trợ.
  if (browserName === 'chromium') {
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(paper).toHaveCSS('appearance', 'auto');
    await expect(paper).toHaveCSS('background-image', 'none');
    await paper.focus();
    expect(await paper.evaluate(element => {
      const style = getComputedStyle(element);
      return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    })).toBe(true);
  }
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  if (browserName === 'chromium') {
    await page.getByRole('textbox', { name: 'Document editor', exact: true }).focus();
    expect(await page.locator('#editor .wasme-editor').evaluate(element => {
      const style = getComputedStyle(element);
      return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && style.outlineOffset === '0px';
    })).toBe(true);
  }
});

const iconPopupHTML = '<p>Hello world</p><ul><li><p>First</p></li><li><p>Second</p></li></ul><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>';
const editorTools = (page: Page) => page.getByRole('toolbar', { name: 'Editor tools', exact: true });
const documentSurface = (page: Page) => page.getByRole('textbox', { name: 'Document editor', exact: true });

async function selectText(page: Page, path: number[], from: number, to: number): Promise<void> {
  await page.evaluate(({ path, from, to }) => {
    const editor = window.acceptance.editor, current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code);
    editor.surface.focus();
    const result = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path, offset: from }, head: { path, offset: to } } });
    if (!result.ok) throw new Error(result.error.code);
  }, { path, from, to });
}

async function expectIconOnly(control: Locator, label: string): Promise<void> {
  await expect(control).toHaveAccessibleName(label);
  await expect(control).toHaveAttribute('data-tooltip', label);
  await expect(control.locator('svg[data-icon]')).toHaveCount(1);
  expect(await control.evaluate(element => (element as HTMLElement).innerText.trim())).toBe('');
}

async function expectTooltip(tooltip: Locator, label: string): Promise<void> {
  await expect(tooltip).toBeVisible(); await expect(tooltip).toHaveText(label);
  expect(await tooltip.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && element.getAnimations().length === 0;
  })).toBe(true);
}

async function expectIconGrid(menu: Locator, max: number): Promise<void> {
  await expect(menu).toBeVisible();
  const grid = await menu.evaluate(element => {
    const items = Array.from(element.querySelectorAll<HTMLElement>(':scope > button:not(.wasme-toolbar-panel), :scope > .wasme-menu-group:not([hidden]) > summary')).filter(item => item.getClientRects().length > 0);
    const boxes = items.map(item => item.getBoundingClientRect()), style = getComputedStyle(element), outer = element.getBoundingClientRect();
    const first = boxes.filter(box => Math.abs(box.top - boxes[0]!.top) < 1);
    const luminance = (color: string) => color.match(/\d+(?:\.\d+)?/g)!.slice(0, 3).map(value => { const channel = Number(value) / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
    let background: Element = element;
    while (getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') background = background.parentElement!;
    const surface = luminance(getComputedStyle(background).backgroundColor);
    const contrasts = items.filter(item => !(item as HTMLButtonElement).disabled).map(item => { const icon = luminance(getComputedStyle(item).color); return (Math.max(icon, surface) + .05) / (Math.min(icon, surface) + .05); });
    return {
      count: items.length,
      unnamed: items.filter(item => !item.getAttribute('aria-label')?.trim() || item.dataset.tooltip !== item.getAttribute('aria-label') || !item.querySelector('svg[data-icon]')).map(item => item.outerHTML.slice(0, 120)),
      visibleText: items.filter(item => item.innerText.trim() !== '').map(item => item.getAttribute('aria-label')),
      minWidth: Math.min(...boxes.map(box => box.width)),
      minHeight: Math.min(...boxes.map(box => box.height)),
      tiles: boxes.every(box => box.width <= box.height * 1.5),
      columns: first.length,
      firstRowLefts: first.map(box => box.left),
      direction: style.direction,
      slack: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - (Math.max(...boxes.map(box => box.right)) - Math.min(...boxes.map(box => box.left))),
      inside: outer.left >= 0 && outer.top >= 0 && outer.right <= innerWidth && outer.bottom <= innerHeight,
      overflowX: element.scrollWidth > element.clientWidth,
      width: outer.width,
      toolbarWidth: element.closest('[role="toolbar"]')!.getBoundingClientRect().width,
      viewport: innerWidth,
      animations: element.getAnimations({ subtree: true }).length,
      contrast: Math.min(...contrasts),
    };
  });
  expect(grid.count).toBeGreaterThan(0);
  expect(grid.unnamed).toEqual([]);
  expect(grid.visibleText).toEqual([]);
  expect(grid.minWidth).toBeGreaterThanOrEqual(44); expect(grid.minHeight).toBeGreaterThanOrEqual(44);
  expect(grid.tiles).toBe(true);
  expect(grid.columns).toBeLessThanOrEqual(max);
  expect(grid.columns).toBeGreaterThanOrEqual(Math.min(grid.count, grid.viewport >= 768 ? 3 : 2));
  expect(grid.slack, 'popup width must follow its grid, leaving no room for another column').toBeLessThan(grid.minWidth);
  if (grid.viewport >= 768) expect(grid.width).toBeLessThan(grid.toolbarWidth);
  expect(grid.inside).toBe(true); expect(grid.overflowX).toBe(false);
  expect(grid.animations).toBe(0);
  expect(grid.contrast).toBeGreaterThanOrEqual(3);
  expect(grid.firstRowLefts).toEqual([...grid.firstRowLefts].sort((a, b) => grid.direction === 'rtl' ? b - a : a - b));
}

async function cornerHit(control: Locator, corner: number, mouseTrial = true): Promise<{ x: number; y: number }> {
  await control.scrollIntoViewIfNeeded();
  if (mouseTrial) await control.click({ trial: true });
  await expect.poll(() => control.evaluate(element => new Promise<boolean>(resolve => {
    const before = element.getBoundingClientRect();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const after = element.getBoundingClientRect();
      resolve(before.left === after.left && before.top === after.top && before.width === after.width && before.height === after.height);
    }));
  }))).toBe(true);
  const point = await control.evaluate((element, corner) => {
    const box = element.getBoundingClientRect(), root = element.getRootNode();
    const x = corner % 2 ? box.right - 1 : box.left + 1, y = corner < 2 ? box.top + 1 : box.bottom - 1;
    const hit = root instanceof ShadowRoot ? root.elementFromPoint(x, y) : null;
    return { x, y, width: box.width, height: box.height, shadow: root instanceof ShadowRoot, reachable: !!hit && (hit === element || element.contains(hit)) };
  }, corner);
  expect(point.shadow).toBe(true);
  expect(point.width).toBeGreaterThanOrEqual(44); expect(point.height).toBeGreaterThanOrEqual(44);
  expect(point.reachable, `corner ${corner} of ${await control.getAttribute('aria-label')} must hit the control inside the ShadowRoot`).toBe(true);
  return point;
}

for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]] as const) {
  test(`toolbar icon popup grids are compact, icon-only and corner hit-testable at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/?html=${encodeURIComponent(iconPopupHTML)}`);
    const surface = documentSurface(page); await expect(surface).toBeVisible();
    const toolbar = editorTools(page), tooltip = toolbar.getByRole('tooltip', { includeHidden: true });
    const moreSummary = toolbar.locator('.wasme-more-tools > summary'), more = toolbar.getByRole('group', { name: 'More tools', exact: true, includeHidden: true });
    const heading = more.getByRole('button', { name: 'Heading 4', exact: true, includeHidden: true });
    await expectIconOnly(moreSummary, 'More tools');
    await selectText(page, [0, 0], 6, 11);
    await moreSummary.click();
    await expectIconGrid(more, 6);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath(`more-${width}.png`) });
    for (const corner of [0, 1, 2, 3]) {
      await revealTool(heading);
      const point = await cornerHit(heading, corner);
      await page.mouse.click(point.x, point.y);
      await expect(more).toBeHidden(); await expect(surface.locator('h4')).toHaveText('Hello world');
      if (corner === 3) {
        await revealTool(heading); await page.mouse.move(0, 0);
        await expect(heading).toHaveAttribute('aria-pressed', 'true');
        const idle = more.locator('button[aria-pressed="false"]:not(:disabled)').first();
        expect(await heading.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(await idle.evaluate(element => getComputedStyle(element).backgroundColor));
        await moreSummary.click(); await expect(more).toBeHidden();
      }
      await page.evaluate(() => { const result = window.acceptance.editor.undo(); if (!result.ok) throw new Error(result.error.code); });
      await expect(surface.locator('h4')).toHaveCount(0);
    }

    const listGroup = toolbar.locator('[data-toolbar-group="listTools"]'), list = toolbar.getByRole('group', { name: 'List group', exact: true, includeHidden: true });
    const indent = list.locator('button[data-command="listIndent"]'), outdent = list.locator('button[data-command="listOutdent"]');
    await selectText(page, [1, 1, 0, 0], 0, 0);
    await revealTool(indent);
    await expectIconOnly(listGroup.locator(':scope > summary'), 'List group');
    await expectIconGrid(list, 4);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath(`list-${width}.png`) });
    for (const corner of [0, 1, 2, 3]) {
      if (corner % 2 === 0) await selectText(page, [1, 1, 0, 0], 0, 0);
      const control = corner % 2 ? outdent : indent;
      await revealTool(control);
      const point = await cornerHit(control, corner);
      await page.mouse.click(point.x, point.y);
      await expect(list).toBeHidden();
      await expect(surface.locator('ul ul')).toHaveCount(corner % 2 ? 0 : 1);
    }

    const tableGroup = toolbar.locator('[data-toolbar-group="tableTools"]'), table = toolbar.getByRole('group', { name: 'Table group', exact: true, includeHidden: true });
    const addRow = table.locator('button[data-command="addRowAfter"]');
    await selectText(page, [2, 0, 0, 0, 0], 0, 0);
    await revealTool(addRow);
    await expectIconOnly(tableGroup.locator(':scope > summary'), 'Table group');
    await expectIconGrid(table, 4);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath(`table-${width}.png`) });
    for (const corner of [0, 1, 2, 3]) {
      await revealTool(addRow);
      const point = await cornerHit(addRow, corner);
      await page.mouse.click(point.x, point.y);
      await expect(table).toBeHidden();
      await expect(surface.locator('tr')).toHaveCount(corner + 2);
    }

    await selectText(page, [0, 0], 0, 5);
    await revealTool(addRow); await expect(addRow).toBeDisabled();
    expect(await addRow.evaluate(element => Number(getComputedStyle(element).opacity))).toBeLessThan(1);
    await expectIconOnly(addRow, (await addRow.getAttribute('aria-label'))!);
    await addRow.hover();
    await expectTooltip(tooltip, (await addRow.getAttribute('aria-label'))!);
    await page.mouse.move(0, 0); await expect(tooltip).toBeHidden();
    await tableGroup.locator(':scope > summary').click(); await expect(table).toBeHidden();
    await revealTool(heading); await heading.hover(); await expectTooltip(tooltip, 'Heading 4');
    await page.mouse.move(0, 0);
    await heading.focus(); await expectTooltip(tooltip, 'Heading 4');
    await expect(heading).toHaveAttribute('aria-describedby', (await tooltip.getAttribute('id'))!);
    await page.keyboard.press('Escape');
    const tableSummary = tableGroup.locator(':scope > summary');
    await revealTool(tableSummary); await moreSummary.focus(); await tableSummary.focus(); await expectTooltip(tooltip, 'Table group');
  });
}

test('toolbar icon popup grids keep icon-only tooltips and working targets in dark theme and RTL', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/'); await expect(documentSurface(page)).toBeVisible();
  // ページ側で Vite の /@fs URL から読み込むため、テストファイルの静的 import では同じブラウザー module を共有できない。
  // Module được nạp trong trang qua URL /@fs của Vite, nên import tĩnh trong file test không dùng chung được module trình duyệt đó.
  await page.evaluate(async ({ url, html }) => {
    const { languageTools } = await import(url) as typeof LanguagePlugin;
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element, html, label: 'Document editor', theme: 'dark', plugins: [languageTools({ uiDirection: 'rtl' })] });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, { url: `/@fs${fileURLToPath(new URL('../../plugins/localization/src/index.ts', import.meta.url))}`, html: iconPopupHTML });
  const surface = documentSurface(page), toolbar = editorTools(page), tooltip = toolbar.getByRole('tooltip', { includeHidden: true });
  await expect(toolbar).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#editor .wasme-editor')).toHaveAttribute('data-wasme-theme', 'dark');
  const moreSummary = toolbar.locator('.wasme-more-tools > summary'), more = toolbar.getByRole('group', { name: 'More tools', exact: true, includeHidden: true });
  await selectText(page, [0, 0], 6, 11);
  await moreSummary.click();
  await expectIconGrid(more, 6);
  expect(await more.evaluate(element => {
    const [red, green, blue] = getComputedStyle(element).backgroundColor.match(/\d+(?:\.\d+)?/g)!.map(Number);
    return (red! + green! + blue!) / 3;
  })).toBeLessThan(96);
  const heading = more.getByRole('button', { name: 'Heading 4', exact: true, includeHidden: true });
  await heading.hover(); await expectTooltip(tooltip, 'Heading 4');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath('more-dark-rtl.png') });
  const point = await cornerHit(heading, 1);
  await page.mouse.click(point.x, point.y);
  await expect(surface.locator('h4')).toHaveText('Hello world');
  const table = toolbar.getByRole('group', { name: 'Table group', exact: true, includeHidden: true }), addRow = table.locator('button[data-command="addRowAfter"]');
  await selectText(page, [2, 0, 0, 0, 0], 0, 0);
  await revealTool(addRow);
  await expectIconGrid(table, 4);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath('table-dark-rtl.png') });
  const corner = await cornerHit(addRow, 2);
  await page.mouse.click(corner.x, corner.y);
  await expect(surface.locator('tr')).toHaveCount(2);
  await selectText(page, [0, 0], 0, 5);
  await revealTool(addRow); await expect(addRow).toBeDisabled();
  await addRow.hover(); await expectTooltip(tooltip, (await addRow.getAttribute('aria-label'))!);
});

test.describe('iPhone X touch popup controls', () => {
  const touchTest = test.extend({
    context: async ({ browser, baseURL }, use) => {
      const context = await browser.newContext({ ...devices['iPhone X'], ...(baseURL ? { baseURL } : {}) });
      try { await use(context); } finally { await context.close(); }
    },
  });
  test.skip(({ browserName }) => browserName !== 'webkit', 'iPhone X requires WebKit mobile emulation');

  touchTest('toolbar icon popup iPhone X opens More and Table with touch and executes corner targets', async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/?html=${encodeURIComponent(iconPopupHTML)}`);
    const surface = documentSurface(page); await expect(surface).toBeVisible();
    const device = await page.evaluate(() => ({
      userAgent: navigator.userAgent, width: innerWidth, height: innerHeight,
      deviceScaleFactor: devicePixelRatio, maxTouchPoints: navigator.maxTouchPoints,
    }));
    expect(device.userAgent).toBe(devices['iPhone X']!.userAgent);
    expect({ width: device.width, height: device.height }).toEqual(devices['iPhone X']!.viewport);
    expect(device.deviceScaleFactor).toBe(3);
    let touchStarts = 0;
    page.on('console', message => { if (message.text() === 'popup-touchstart') touchStarts += 1; });
    await page.evaluate(() => document.addEventListener('touchstart', () => console.log('popup-touchstart'), { passive: true }));
    console.log('iPhone X touch context:', JSON.stringify(device));
    await info.attach('iphone-x-context', { body: JSON.stringify(device, null, 2), contentType: 'application/json' });

    const toolbar = editorTools(page), moreSummary = toolbar.locator('.wasme-more-tools > summary');
    const more = toolbar.getByRole('group', { name: 'More tools', exact: true, includeHidden: true });
    const heading = more.getByRole('button', { name: 'Heading 4', exact: true, includeHidden: true });
    await selectText(page, [0, 0], 6, 11);
    await moreSummary.tap();
    await expectIconGrid(more, 6);
    await page.screenshot({ path: info.outputPath('iphone-x-more-touch.png') });
    const headingPoint = await cornerHit(heading, 1, false);
    await page.touchscreen.tap(headingPoint.x, headingPoint.y);
    await expect(more).toBeHidden();
    await expect(surface.locator('h4')).toHaveText('Hello world');

    const tableSummary = toolbar.locator('[data-toolbar-group="tableTools"] > summary');
    const table = toolbar.getByRole('group', { name: 'Table group', exact: true, includeHidden: true });
    const addRow = table.locator('button[data-command="addRowAfter"]');
    await selectText(page, [2, 0, 0, 0, 0], 0, 0);
    for (const corner of [0, 1, 2, 3]) {
      await tableSummary.tap();
      await expectIconGrid(table, 4);
      const point = await cornerHit(addRow, corner, false);
      if (corner === 0) await page.screenshot({ path: info.outputPath('iphone-x-table-touch.png') });
      await page.touchscreen.tap(point.x, point.y);
      await expect(table).toBeHidden();
      await expect(surface.locator('tr')).toHaveCount(corner + 2);
    }
    expect(touchStarts).toBe(10);
    console.log('iPhone X observed touchstart events:', touchStarts);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('iphone-x-after-touch.png') });
  });
});
