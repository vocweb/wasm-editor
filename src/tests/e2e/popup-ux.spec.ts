import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type * as Assets from '../../plugins/asset-manager/src/index';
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
    await expect(button.locator('.we-tool-label')).toHaveText(label!);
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
        accent: getComputedStyle(element.closest('.we-editor')!.querySelector('.we-surface')!).caretColor,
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
  await expect(page.locator('.we-dialog .we-tooltip')).toHaveCount(0);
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

test('styled selects preserve keyboard selection, mirrored RTL padding and forced-colors fallback', async ({ page }) => {
  await page.goto('/');
  const layout = page.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click();
  const dialog = page.getByRole('dialog', { name: 'Page layout and print', exact: true });
  const paper = dialog.getByRole('combobox', { name: 'Paper size', exact: true });
  await paper.focus(); await expect(paper).toHaveValue('A4');
  await paper.press('l'); await paper.press('Tab'); await expect(paper).toHaveValue('Letter');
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
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(paper).toHaveCSS('appearance', 'auto');
  await expect(paper).toHaveCSS('background-image', 'none');
  await paper.focus();
  expect(await paper.evaluate(element => {
    const style = getComputedStyle(element);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
  })).toBe(true);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Document editor', exact: true }).focus();
  expect(await page.locator('#editor').evaluate(element => {
    const style = getComputedStyle(element);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && style.outlineOffset === '0px';
  })).toBe(true);
});
