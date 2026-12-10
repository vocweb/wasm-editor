import { expect, test, type Page } from '@playwright/test';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { toolbarLayoutProfile } from '../../tools/build/toolbar-layout-profile.mjs';
import type * as Fixture from '../fixtures/toolbar-layout/browser';
import type * as MediaPlugin from '../../plugins/media/src/index';
import type * as WasmModule from '../../wasm/pkg/wasm_editor.js';
import type { Schema } from '../../browser/src/api/types';
import { revealTool } from '../helpers/toolbar';

const fixture = `/@fs${fileURLToPath(new URL('../fixtures/toolbar-layout/browser.ts', import.meta.url))}`;
const root = (page: Page) => page.locator('#editor .wasme-editor');
const rows = (page: Page) => root(page).locator('.wasme-toolbar-row');
const summary = (page: Page) => root(page).locator('.wasme-more-tools > summary');
const expected = [
  ['undo', 'redo', 'paragraph', 'heading1', 'heading2', 'heading3', 'font', 'fontSize', 'bold', 'italic', 'underline', 'strike', 'clearFormat'],
  ['textColor', 'backgroundColor', 'highlight', 'superscript', 'subscript', 'inlineCode', 'alignment', 'lineHeight', 'bulletList', 'orderedList', 'taskList', 'listTools', 'outdent', 'indent'],
  ['link', 'insertImage', 'insertTable', 'tableTools', 'insertEmbed', 'quote', 'insertSpoiler', 'codeBlock', 'horizontalRule', 'Special characters', 'Search', 'HTML source', 'fullViewport'],
];
async function open(page: Page, html = '<p>Alpha bravo</p>') {
  await page.goto(`/?html=${encodeURIComponent(html)}`);
  await expect(rows(page)).toHaveCount(3);
}
async function resize(page: Page, width: number) {
  await root(page).evaluate(async (element, value) => {
    element.style.width = `${value}px`; element.style.maxWidth = 'none';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, width);
}
async function fixtureMount(page: Page, count: 1 | 2 | 3, minimal = false) {
  await page.evaluate(async ({ url, count, minimal }) => {
    const module = await import(url) as typeof Fixture;
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await module.mount(element, count, minimal); if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  }, { url: fixture, count, minimal });
  await expect(rows(page)).toHaveCount(minimal ? 1 : count);
}
async function order(page: Page) { return rows(page).evaluateAll(elements => elements.map(element => Array.from(element.querySelectorAll<HTMLElement>(':scope > button, :scope > .wasme-menu-group:not([hidden])')).map(control => control.dataset.toolbarGroup ?? control.dataset.command ?? control.getAttribute('aria-label')))); }
async function reveal(page: Page, label: string) {
  const control = root(page).getByRole('button', { name: label, exact: true, includeHidden: true });
  await revealTool(control);
  await expect(control).toBeVisible(); return control;
}
async function select(page: Page, path: number[], from: number, to: number) {
  await page.evaluate(({ path, from, to }) => {
    const editor = window.acceptance.editor, current = editor.getSelection(); if (!current.ok) throw new Error(current.error.code);
    editor.surface.focus();
    const result = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: 0, steps: [], selection: { type: 'text', anchor: { path, offset: from }, head: { path, offset: to } } });
    if (!result.ok) throw new Error(result.error.code);
  }, { path, from, to });
}

async function groupMount(page: Page, count: 1 | 2 | 3 = 1, minimal = false) {
  await page.evaluate(async ({ url, count, minimal }) => {
    const module = await import(url) as typeof Fixture;
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await module.mountGroups(element, count, minimal);
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  }, { url: fixture, count, minimal });
  await expect(rows(page)).toHaveCount(count);
}

for (const count of [1, 2, 3] as const) test(`toolbar menu group on row ${count} preserves selection, identity and atomic overflow`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await open(page); await groupMount(page, count); await resize(page, 1000);
  const group = root(page).locator('[data-toolbar-group="formatTools"]'), trigger = group.locator(':scope > summary');
  await expect(rows(page).nth(count - 1).locator(':scope > [data-toolbar-group="formatTools"]')).toBeVisible();
  await expect(root(page).locator('[data-toolbar-group="missingTools"]')).toBeHidden();
  const bold = group.locator('button[data-command="bold"]'), original = await bold.elementHandle();
  const calls = await page.evaluateHandle(() => {
    const state = { changes: 0 }; window.acceptance.editor.on('documentChange', () => state.changes++); return state;
  });
  await select(page, [0, 0], 6, 11); await trigger.click();
  await expect(group.locator('.wasme-group-tools')).toBeVisible();
  await bold.click(); await expect(root(page).locator('.wasme-surface strong')).toHaveText('bravo');
  await expect(group).not.toHaveAttribute('open', '');
  await trigger.click(); await bold.focus(); await resize(page, 70);
  await expect(group).not.toHaveAttribute('open', ''); await expect(summary(page)).toBeFocused();
  await expect(root(page).locator('.wasme-secondary-tools > [data-toolbar-group="formatTools"]')).toHaveCount(1);
  await revealTool(bold); await expect(group).toHaveAttribute('open', '');
  await expect(root(page).locator('.wasme-more-tools')).toHaveAttribute('open', '');
  await bold.click(); await expect(root(page).locator('.wasme-surface strong')).toHaveCount(0);
  await expect(root(page).locator('.wasme-surface')).toHaveText('Alpha bravo');
  for (let i = 0; i < 2; i++) { await resize(page, 1000); await resize(page, 70); }
  await resize(page, 1000);
  await expect(rows(page).nth(count - 1).locator(':scope > [data-toolbar-group="formatTools"]')).toBeVisible();
  expect(await original!.evaluate(node => node.isConnected)).toBe(true);
  await expect(group.locator('button[data-command="bold"]')).toHaveCount(1);
  await trigger.click(); await bold.click();
  await expect(root(page).locator('.wasme-surface strong')).toHaveText('bravo');
  expect(await calls.evaluate(value => value.changes)).toBe(3);
});

test('toolbar menu group keyboard respects closed ancestors, RTL and layered Escape', async ({ page }) => {
  await open(page); await groupMount(page); await resize(page, 1000);
  const group = root(page).locator('[data-toolbar-group="formatTools"]'), trigger = group.locator(':scope > summary');
  const bold = group.locator('button[data-command="bold"]');
  await trigger.focus(); await trigger.press('Enter'); await expect(group).toHaveAttribute('open', '');
  await trigger.press('Tab'); await expect(bold).toBeFocused();
  await bold.press('Escape'); await expect(group).not.toHaveAttribute('open', ''); await expect(trigger).toBeFocused();
  await trigger.press('Enter'); await trigger.press('End'); await expect(summary(page)).toBeFocused();
  await summary(page).press('Escape'); await expect(group).not.toHaveAttribute('open', ''); await expect(trigger).toBeFocused();
  await trigger.press('Space'); await expect(group).toHaveAttribute('open', '');
  await trigger.press('Escape'); await expect(group).not.toHaveAttribute('open', '');
  await trigger.press('ArrowRight'); await expect(summary(page)).toBeFocused();
  await summary(page).press('ArrowLeft'); await expect(trigger).toBeFocused();
  await summary(page).focus(); await summary(page).press('Home'); await expect(trigger).toBeFocused();
  await page.keyboard.press('End'); await expect(summary(page)).toBeFocused();
  await root(page).evaluate(element => element.setAttribute('dir', 'rtl'));
  await trigger.focus(); await trigger.press('ArrowLeft'); await expect(summary(page)).toBeFocused();
  await resize(page, 70); await summary(page).focus(); await summary(page).press('End'); await expect(summary(page)).toBeFocused();
  await summary(page).press('Enter'); await trigger.focus(); await trigger.press('Space');
  await expect(root(page).locator('.wasme-more-tools')).toHaveAttribute('open', ''); await expect(group).toHaveAttribute('open', '');
  await trigger.press('Tab'); await expect(bold).toBeFocused();
  await bold.press('Escape'); await expect(group).not.toHaveAttribute('open', ''); await expect(trigger).toBeFocused();
  await expect(root(page).locator('.wasme-more-tools')).toHaveAttribute('open', '');
  await trigger.press('Escape'); await expect(root(page).locator('.wasme-more-tools')).not.toHaveAttribute('open', ''); await expect(summary(page)).toBeFocused();
});

test('toolbar menu group dialogs return to group or More and retain input focus on resize', async ({ page }) => {
  await open(page); await groupMount(page); await resize(page, 1000);
  const group = root(page).locator('[data-toolbar-group="formatTools"]'), trigger = group.locator(':scope > summary');
  const search = group.getByRole('button', { name: 'Search', exact: true, includeHidden: true });
  await revealTool(search); await search.click();
  const input = page.getByRole('searchbox', { name: 'Find text', exact: true });
  await input.fill('bravo'); await expect(page.getByRole('dialog').getByRole('status')).toContainText('1 matches');
  await page.getByRole('dialog').getByRole('button', { name: 'Close search', exact: true }).click(); await expect(trigger).toBeFocused();
  await revealTool(search); await search.click(); await resize(page, 70); await expect(input).toBeFocused();
  await page.keyboard.press('Escape'); await expect(summary(page)).toBeFocused();
  const layout = group.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(layout); await layout.click(); await expect(page.getByRole('dialog')).toBeVisible();
  await resize(page, 1000); await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
});

for (const width of [1000, 70]) test(`toolbar menu group outside click at width ${width} closes group and More without stealing focus`, async ({ page }) => {
  await open(page); await groupMount(page); await resize(page, width);
  const group = root(page).locator('[data-toolbar-group="formatTools"]');
  await revealTool(group.locator('button[data-command="bold"]'));
  const moreWasOpen = await root(page).locator('.wasme-more-tools').evaluate(element => (element as HTMLDetailsElement).open);
  expect(moreWasOpen).toBe(width === 70);
  if (width === 70) await expect(root(page).locator('.wasme-secondary-tools > [data-toolbar-group="formatTools"]')).toHaveCount(1);
  await root(page).locator('.wasme-surface').click({ position: { x: 1, y: 8 } });
  await expect(group).not.toHaveAttribute('open', ''); await expect(root(page).locator('.wasme-surface')).toBeFocused();
  await expect(root(page).locator('.wasme-more-tools')).not.toHaveAttribute('open', '');
  await page.keyboard.type('Z'); await expect(root(page).locator('.wasme-surface')).toContainText('Z');
  await revealTool(group.locator('button[data-command="bold"]'));
  await page.evaluate(async () => {
    const element = document.createElement('div'); element.id = 'group-editor-b'; document.body.append(element);
    const result = await window.acceptance.createEditor({ element, html: '<p>Second editor</p>', label: 'Second editor' });
    if (!result.ok) throw new Error(result.error.code);
  });
  const second = page.locator('#group-editor-b');
  await second.locator('.wasme-surface').click();
  await expect(group).not.toHaveAttribute('open', ''); await expect(second.locator('.wasme-surface')).toBeFocused();
  await expect(root(page).locator('.wasme-more-tools')).not.toHaveAttribute('open', '');
  await expect(second.locator('[data-toolbar-group="listTools"]')).not.toHaveAttribute('open', '');
  await page.keyboard.type('Q'); await expect(second.locator('.wasme-surface')).toContainText('Q');
});

test('More tools dismisses outside but keeps inside clicks and its native trigger toggle', async ({ page }, info) => {
  await open(page);
  const more = root(page).locator('.wasme-more-tools'), menu = more.locator('.wasme-secondary-tools');
  await summary(page).click(); await expect(more).toHaveAttribute('open', '');
  const inside = await menu.evaluate(element => {
    const box = element.getBoundingClientRect(), shadow = element.getRootNode() as ShadowRoot;
    const x = box.left + 6, y = box.top + 12;
    return { x, y, hitsMenu: shadow.elementFromPoint(x, y) === element };
  });
  expect(inside.hitsMenu).toBe(true);
  await page.mouse.click(inside.x, inside.y);
  await expect(more).toHaveAttribute('open', '');
  await summary(page).click(); await expect(more).not.toHaveAttribute('open', '');
  await summary(page).click();
  await page.locator('h1').first().click();
  await expect(more).not.toHaveAttribute('open', '');
  await summary(page).click();
  await page.getByRole('button', { name: 'Update reading view', exact: true }).click();
  await expect(more).not.toHaveAttribute('open', '');
  await expect(summary(page)).not.toBeFocused();
  await page.screenshot({ path: info.outputPath('more-outside-dismissed.png') });
});

test('toolbar menu group optional and disabled controls retain native availability', async ({ page }) => {
  await open(page); await groupMount(page, 3, true); await resize(page, 1000);
  const group = root(page).locator('[data-toolbar-group="formatTools"]');
  await group.locator(':scope > summary').click();
  await expect(group.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  await expect(group.locator('button[data-command="bold"]')).toHaveCount(0);
  await open(page); await resize(page, 1000);
  const table = root(page).locator('[data-toolbar-group="tableTools"]');
  await table.locator(':scope > summary').click(); await expect(table.locator('button[data-command="addRowAfter"]')).toBeDisabled();
  await page.evaluate(() => window.acceptance.editor.setReadOnly(true));
  await expect(table.locator(':scope > summary')).toBeVisible();
  await expect(table.locator('button[data-command="cellBackground"]')).toBeDisabled();
});

test('toolbar menu group default List and Table change the document and expose the last control', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await open(page, '<ul><li><p>First</p></li><li><p>Second</p></li></ul>'); await resize(page, 1000);
  await select(page, [0, 1, 0, 0], 0, 0);
  const indent = root(page).locator('button[data-command="listIndent"]');
  await revealTool(indent); await indent.click(); await expect(root(page).locator('.wasme-surface ul ul')).toHaveCount(1);
  await open(page, '<table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>'); await resize(page, 1000);
  await select(page, [0, 0, 0, 0, 0], 0, 0);
  const after = root(page).locator('button[data-command="addRowAfter"]');
  await revealTool(after); await after.click(); await expect(root(page).locator('.wasme-surface tr')).toHaveCount(2);
  const group = root(page).locator('[data-toolbar-group="tableTools"]');
  await group.locator(':scope > summary').click();
  await page.screenshot({ path: testInfo.outputPath('groups-wide.png') });
  await page.setViewportSize({ width: 375, height: 400 }); await resize(page, 150);
  await root(page).evaluate(element => element.setAttribute('dir', 'rtl'));
  const last = group.locator('button[data-command="cellBackground"]'); await revealTool(last); await last.scrollIntoViewIfNeeded();
  await expect(root(page).locator('.wasme-secondary-tools > [data-toolbar-group="tableTools"]')).toHaveAttribute('open', '');
  await expect(root(page).locator('.wasme-more-tools')).toHaveAttribute('open', '');
  const menu = group.locator('.wasme-group-tools');
  await expect.poll(() => menu.evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })).toBe(true);
  await last.focus(); await expect(last).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('groups-narrow-rtl.png') });
  await last.click(); await expect(page.getByRole('dialog', { name: 'Cell background', exact: true })).toBeVisible();
  await page.keyboard.press('Escape'); await (await reveal(page, 'Expand editor')).click();
  await expect(root(page)).toHaveClass(/wasme-full-viewport/);
  await revealTool(last); await last.scrollIntoViewIfNeeded();
  await expect.poll(() => menu.evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })).toBe(true);
  await last.click(); await expect(page.getByRole('dialog', { name: 'Cell background', exact: true })).toBeVisible();
});

for (const width of [1440, 375]) test(`toolbar menu group 44px targets receive all four corner clicks at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 900 }); await open(page);
  if (width === 1440) await resize(page, 1000);
  const iconWidth = await root(page).locator('button[data-command="insertTable"] svg').evaluate(element => getComputedStyle(element).width);
  for (const id of ['listTools', 'tableTools']) {
    const group = root(page).locator(`[data-toolbar-group="${id}"]`), trigger = group.locator(':scope > summary');
    await revealTool(trigger); await trigger.click();
    await expect(group).not.toHaveAttribute('open', '');
    await expect(trigger.locator('svg')).toHaveCSS('width', iconWidth);
    for (const [index, corner] of ['top-left', 'top-right', 'bottom-left', 'bottom-right'].entries()) {
      const point = await trigger.evaluate((element, corner) => {
        const box = element.getBoundingClientRect();
        const x = corner.endsWith('left') ? box.left + 1 : box.right - 1;
        const y = corner.startsWith('top') ? box.top + 1 : box.bottom - 1;
        const hit = (element.getRootNode() as ShadowRoot).elementFromPoint(x, y);
        return { x, y, width: box.width, height: box.height, reachable: hit === element || element.contains(hit) };
      }, corner);
      expect(point.width).toBeGreaterThanOrEqual(44); expect(point.height).toBeGreaterThanOrEqual(44);
      expect(point.reachable, `${id} ${corner} must hit its summary inside the ShadowRoot`).toBe(true);
      await page.mouse.click(point.x, point.y);
      if (index % 2 === 0) await expect(group).toHaveAttribute('open', '');
      else await expect(group).not.toHaveAttribute('open', '');
    }
  }
  await page.screenshot({ path: testInfo.outputPath(`group-targets-${width}.png`) });
});

test('toolbar menu group destroy removes outside listeners and permits remount', async ({ page }) => {
  await open(page); await groupMount(page); await resize(page, 1000);
  const group = root(page).locator('[data-toolbar-group="formatTools"]'), node = await group.elementHandle();
  await group.locator(':scope > summary').click();
  await page.evaluate(() => window.acceptance.editor.destroy());
  await node!.evaluate(element => (element as HTMLDetailsElement).open = true);
  await page.locator('h1').first().click();
  expect(await node!.evaluate(element => (element as HTMLDetailsElement).open)).toBe(true);
  await page.evaluate(async () => {
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>Remounted</p>' });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  });
  await expect(rows(page)).toHaveCount(3);
  const table = root(page).locator('[data-toolbar-group="tableTools"]');
  await table.locator(':scope > summary').click(); await root(page).locator('.wasme-surface').click();
  await expect(table).not.toHaveAttribute('open', '');
});

test('toolbar menu group in a closed application root receives child clicks and outside dismissal', async ({ page }) => {
  await open(page);
  const group = await page.evaluateHandle(async url => {
    const module = await import(url) as typeof Fixture;
    window.acceptance.editor.destroy();
    const host = document.createElement('div'); document.body.prepend(host);
    const shadow = host.attachShadow({ mode: 'closed' }), mount = document.createElement('div'); shadow.append(mount);
    const result = await module.mountGroups(mount, 1); if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
    return result.value.toolbar.querySelector<HTMLDetailsElement>('[data-toolbar-group="formatTools"]')!;
  }, fixture);
  const click = async (selector: string) => {
    const control = await group.asElement()!.$(selector);
    await control!.click(); await control!.dispose();
  };
  await select(page, [0, 0], 6, 11); await click(':scope > summary');
  expect(await group.evaluate(element => element.open)).toBe(true);
  await click('button[data-command="bold"]');
  const html = await page.evaluate(() => window.acceptance.editor.getHTML());
  expect(html.ok && html.value.content).toContain('<strong>bravo</strong>');
  await click(':scope > summary'); await click(':scope > summary');
  expect(await group.evaluate(element => element.open)).toBe(false);
  await click(':scope > summary'); await page.locator('h1').first().click();
  expect(await group.evaluate(element => element.open)).toBe(false);
  const more = await page.evaluateHandle(() => window.acceptance.editor.toolbar.querySelector<HTMLDetailsElement>('.wasme-more-tools')!);
  const moreTrigger = await more.asElement()!.$(':scope > summary');
  await moreTrigger!.click(); expect(await more.evaluate(element => element.open)).toBe(true);
  await page.locator('h1').first().click();
  expect(await more.evaluate(element => element.open)).toBe(false);
  await moreTrigger!.dispose(); await more.dispose();
});

for (const axis of ['vertical', 'horizontal']) test(`toolbar menu group closes when ${axis} host scrolling clips its trigger`, async ({ page }) => {
  await open(page); await groupMount(page); await resize(page, 1000);
  await page.evaluate(() => {
    const mount = window.acceptance.editor.element, scroller = document.createElement('div');
    scroller.id = 'group-scroll'; scroller.style.cssText = 'height:180px;width:220px;overflow:auto';
    mount.before(scroller); scroller.append(mount);
    const spacer = document.createElement('div'); spacer.style.height = '1000px'; scroller.append(spacer);
  });
  const group = root(page).locator('[data-toolbar-group="formatTools"]');
  await group.locator(':scope > summary').click(); await expect(group).toHaveAttribute('open', '');
  await page.locator('#group-scroll').evaluate((element, axis) => { if (axis === 'vertical') element.scrollTop = 150; else element.scrollLeft = 200; }, axis);
  await expect(group).not.toHaveAttribute('open', '');
});

test('toolbar menu group retains open state and scroll when unrelated labels change', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 320 }); await open(page); await resize(page, 1000);
  const group = root(page).locator('[data-toolbar-group="tableTools"]');
  await group.locator(':scope > summary').click();
  const menu = group.locator('.wasme-group-tools');
  await menu.evaluate(element => element.scrollTop = 120);
  const top = await menu.evaluate(element => element.scrollTop);
  expect(top).toBeGreaterThan(0);
  await root(page).evaluate(async element => {
    element.querySelector('[data-command="undo"]')!.setAttribute('aria-label', 'Undo document change');
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(group).toHaveAttribute('open', '');
  expect(await menu.evaluate(element => element.scrollTop)).toBe(top);
});

test('selected default profile keeps three grouped rows, working overflow tools and original nodes through container resize', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await open(page); await resize(page, 1000);
  await expect.poll(() => order(page)).toEqual(expected);
  await expect(root(page).locator(':scope > .wasme-outline')).toBeHidden();
  await expect(root(page).locator(':scope > .wasme-minimap')).toBeHidden();
  expect(await rows(page).evaluateAll(elements => elements.map(row => row.querySelectorAll(':scope > .wasme-toolbar-group-start').length))).toEqual([4, 4, 3]);
  const controls = await root(page).locator('.wasme-toolbar button').elementHandles();
  await page.screenshot({ path: 'src/tests/artifacts/toolbar-wide.png' });
  await resize(page, 190);
  await expect.poll(async () => (await order(page)).flat().length).toBeLessThan(expected.flat().length);
  await expect(root(page).locator('.wasme-more-tools')).toHaveCount(1);
  expect(await root(page).evaluate(element => Array.from(element.querySelectorAll('.wasme-toolbar-row')).every(row => row.scrollWidth <= row.clientWidth + 1))).toBe(true);
  const kept = (await order(page)).flat();
  const removed = expected.flat().filter(id => !kept.includes(id));
  expect(removed).toEqual(expect.arrayContaining(['inlineCode', 'taskList', 'horizontalRule']));
  const firstOverflow = await root(page).locator('.wasme-secondary-tools > button, .wasme-secondary-tools > .wasme-menu-group').evaluateAll((elements, count) => elements.slice(0, count).map(element => (element as HTMLElement).dataset.toolbarGroup ?? (element as HTMLElement).dataset.command ?? element.getAttribute('aria-label')), removed.length);
  expect(firstOverflow).toEqual(removed);
  await select(page, [0, 0], 5, 5); await summary(page).click();
  await root(page).locator('.wasme-secondary-tools > button[data-command="horizontalRule"]').click();
  await expect(root(page).locator('.wasme-more-tools')).not.toHaveAttribute('open', '');
  await expect(root(page).locator('.wasme-surface hr')).toHaveCount(1);
  await resize(page, 1000); await expect.poll(() => order(page)).toEqual(expected);
  for (const control of controls) expect(await control.evaluate(node => node.isConnected)).toBe(true);
  expect(await root(page).locator('.wasme-toolbar button').count()).toBe(controls.length);
});

test('narrow viewport keeps three unwrapped default rows with the rest in More', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await open(page);
  await expect.poll(() => rows(page).evaluateAll(elements => elements.every(row => row.scrollWidth <= row.clientWidth + 1))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(rows(page).last().locator(':scope > .wasme-more-tools')).toHaveCount(1);
  expect((await order(page)).flat().length).toBeLessThan(expected.flat().length);
  await page.screenshot({ path: 'src/tests/artifacts/toolbar-narrow.png' });
  await (await reveal(page, 'Task list')).click();
  await expect(root(page).locator('.wasme-surface').getByRole('checkbox', { name: 'Completed task' })).toHaveCount(1);
});

test('approved default buttons format, list and insert content from their rows', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '<p>Alpha bravo</p><p>Ship it</p><p>Rule</p>'); await resize(page, 1000);
  await expect.poll(() => order(page)).toEqual(expected);
  const button = (row: number, id: string) => rows(page).nth(row).locator(`:scope > button[data-command="${id}"]`);
  const surface = root(page).locator('.wasme-surface');
  await select(page, [0, 0], 6, 11); await button(1, 'inlineCode').click();
  await expect(surface.locator('code')).toHaveText('bravo');
  await button(0, 'heading3').click(); await expect(surface.locator('h3')).toHaveText('Alpha bravo');
  await select(page, [1, 0], 0, 0); await button(1, 'taskList').click();
  await expect(surface.getByRole('checkbox', { name: 'Completed task' })).toHaveCount(1);
  await select(page, [2, 0], 4, 4); await button(2, 'horizontalRule').click();
  await expect(surface.locator('hr')).toHaveCount(1);
});

test('default insertEmbed stays disabled without a provider and embeds once the host configures one', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/fixtures/embed.html')) requests.push(request.url()); });
  await page.setViewportSize({ width: 1440, height: 900 }); await open(page); await resize(page, 1000);
  const embed = rows(page).nth(2).locator(':scope > button[data-command="insertEmbed"]');
  await expect(embed).toBeVisible(); await expect(embed).toBeDisabled();
  await page.evaluate(async ({ mediaURL, wasmURL }) => {
    const { media } = await import(mediaURL) as typeof MediaPlugin;
    const { CoreHandle, default: initialize } = await import(wasmURL) as typeof WasmModule;
    await initialize();
    const core = new CoreHandle('', '');
    let schema: Schema;
    try { schema = JSON.parse(core.getSchema()) as Schema; } finally { core.destroy(); core.free(); }
    const configured = { ...schema, policy: { ...schema.policy, base_url: location.origin + '/' } };
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element, html: '<p>Embed below</p>', schema: JSON.stringify(configured), plugins: [media({ providers: [{ id: 'local-audio', origin: location.origin, embedURL: source => source }] })], label: 'Document editor' });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, { mediaURL: `/@fs${fileURLToPath(new URL('../../plugins/media/src/index.ts', import.meta.url))}`, wasmURL: `/@fs${fileURLToPath(new URL('../../wasm/pkg/wasm_editor.js', import.meta.url))}` });
  await expect.poll(() => order(page)).toEqual(expected);
  await expect(embed).toBeEnabled();
  const surface = root(page).locator('.wasme-surface');
  await surface.click(); await embed.click();
  const dialog = page.getByRole('dialog', { name: 'Insert embed', exact: true });
  await dialog.getByRole('textbox').fill('/fixtures/embed.html');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(surface.locator('iframe')).toHaveCount(0); expect(requests).toEqual([]);
  await surface.getByRole('button', { name: 'Load media' }).click();
  await expect(surface.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-presentation');
  await expect(page.frameLocator('#editor .wasme-surface iframe').locator('audio')).toHaveAttribute('controls', '');
  expect(requests.length).toBeGreaterThan(0);
});

for (const count of [1, 3] as const) test(`${count} configured rows never wrap and preserve groups at narrow widths`, async ({ page }) => {
  await open(page); await fixtureMount(page, count); await resize(page, 230);
  await expect(rows(page)).toHaveCount(count);
  await expect.poll(() => rows(page).evaluateAll(elements => elements.every(row => row.scrollWidth <= row.clientWidth + 1))).toBe(true);
  await expect(rows(page).last().locator(':scope > .wasme-more-tools')).toHaveCount(1);
  expect(await rows(page).evaluateAll(elements => elements.every(row => !row.querySelector(':scope > button:first-child.wasme-toolbar-group-start')))).toBe(true);
});

test('intrinsic control resize and hidden-to-visible invalidation do not need container resize', async ({ page }) => {
  await open(page); await fixtureMount(page, 2); await resize(page, 620);
  await expect.poll(async () => (await order(page))[0]!.length).toBe(10);
  const before = await order(page);
  const width = await root(page).evaluate(element => element.getBoundingClientRect().width);
  await root(page).evaluate(element => { const style = document.createElement('style'); style.textContent = '.wasme-editor .wasme-toolbar button { min-width: 100px; }'; element.getRootNode().appendChild(style); });
  await expect.poll(async () => (await order(page))[0]!.length).toBe(5);
  expect(await root(page).evaluate(element => element.getBoundingClientRect().width)).toBe(width);
  await root(page).evaluate(element => { element.style.display = 'none'; element.style.width = '900px'; });
  await root(page).evaluate(element => { element.style.display = ''; });
  await expect.poll(async () => (await order(page))[0]!.length).toBe(8);
  expect((await order(page))[0]).toEqual(before[0]!.slice(0, 8));
});

test('plugin openers keep handlers and dialog focus policy when overflowed', async ({ page }) => {
  await open(page); await resize(page, 180);
  await (await reveal(page, 'Search')).click();
  const search = page.getByRole('dialog', { name: 'Search and replace', exact: true }); await expect(search).toBeVisible();
  await search.getByRole('searchbox', { name: 'Find text', exact: true }).fill('bravo');
  await expect(search.getByRole('status')).toContainText('1 matches');
  await resize(page, 200); await search.getByRole('button', { name: 'Close search', exact: true }).click();
  await expect(summary(page)).toBeFocused();
  await (await reveal(page, 'HTML source')).click();
  const source = page.getByRole('dialog', { name: 'HTML source', exact: true });
  await source.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(root(page).locator('.wasme-surface')).toBeFocused();
  await (await reveal(page, 'HTML source')).click(); await page.keyboard.press('Escape'); await expect(root(page).locator('.wasme-surface')).toBeFocused();
});

test('state outside the old cutoff updates while More is closed', async ({ page }) => {
  await open(page); await resize(page, 1000);
  const strike = root(page).getByRole('button', { name: 'Strikethrough', exact: true });
  await strike.click(); await expect(strike).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.acceptance.editor.setReadOnly(true));
  await expect(strike).toBeDisabled();
  await expect(root(page).getByRole('button', { name: 'Insert image', exact: true })).toBeDisabled();
});

test('host append adapter preserves identity handlers order and removal without guessing IDs', async ({ page }) => {
  await open(page);
  await page.evaluate(async url => {
    const module = await import(url) as typeof Fixture;
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element, plugins: [module.hostPlugin()], html: '<p>Host</p>' });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, fixture);
  await summary(page).click(); const control = root(page).getByRole('button', { name: 'Host search', exact: true });
  await control.click(); await expect(control).toHaveAttribute('data-calls', '1');
  expect(await root(page).locator('.wasme-secondary-tools > button').evaluateAll(nodes => nodes.slice(-2).map(node => node.textContent))).toEqual(['Host search', 'Host auxiliary']);
  const node = await control.elementHandle();
  await resize(page, 200); await resize(page, 900); expect(await node!.evaluate(element => element.isConnected)).toBe(true);
  await control.click(); await expect(control).toHaveAttribute('data-calls', '2');
  await control.evaluate(element => element.remove()); await expect(control).toHaveCount(0);
  await resize(page, 220); await expect(control).toHaveCount(0);
  await page.evaluate(async url => {
    const module = await import(url) as typeof Fixture;
    module.hostPlugin().setup!(window.acceptance.editor);
  }, fixture);
  await expect(root(page).locator('.wasme-secondary-tools').getByRole('button', { name: 'Host search', includeHidden: true })).toHaveCount(1);
});

test('More disappearing restores focused controls and does not steal dialog focus', async ({ page }) => {
  await open(page); await fixtureMount(page, 1, true); await resize(page, 70);
  await expect(summary(page)).toBeVisible(); await summary(page).focus();
  await resize(page, 600); await expect(summary(page)).toBeHidden();
  await expect(root(page).getByRole('button', { name: 'Expand editor', exact: true })).toBeFocused();
  await resize(page, 70); await expect(summary(page)).toBeVisible(); await summary(page).click();
  await root(page).getByRole('button', { name: 'Expand editor', exact: true }).focus();
  await resize(page, 600); await expect(summary(page)).toBeHidden(); await expect(root(page).getByRole('button', { name: 'Expand editor', exact: true })).toBeFocused();
  await resize(page, 70); await (await reveal(page, 'Search')).click();
  const input = page.getByRole('searchbox', { name: 'Find text', exact: true });
  await resize(page, 600); await expect(summary(page)).toBeHidden(); await expect(input).toBeFocused();
  await page.keyboard.press('Escape'); await expect(root(page).getByRole('button', { name: 'Search', exact: true })).toBeFocused();
});

for (const toolbar of [undefined, [], ['sourceEdit'], false] as const) test(`browser fallback preserves explicit toolbar ${JSON.stringify(toolbar)}`, async ({ page }) => {
  await open(page);
  await page.evaluate(async ({ url, toolbar }) => {
    const module = await import(url) as typeof Fixture;
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await module.fallback(element, toolbar); if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, { url: fixture, toolbar });
  await expect(rows(page)).toHaveCount(0);
  if (toolbar === false) { await expect(root(page).getByRole('toolbar', { includeHidden: true })).toBeHidden(); return; }
  await expect(root(page).getByRole('button', { name: 'HTML source', exact: true }).last()).toBeVisible();
  if (toolbar?.length) {
    const command = root(page).locator('button[data-command="sourceEdit"]'); await expect(command).toHaveAccessibleName('Apply HTML source');
    const opener = root(page).getByRole('button', { name: 'HTML source', exact: true }); await expect(opener).toHaveCount(1);
    await opener.click(); await expect(page.getByRole('dialog', { name: 'HTML source', exact: true })).toBeVisible();
  } else expect(await root(page).locator('button[data-command]').count()).toBe(toolbar ? 0 : 3);
});

for (const toolbar of [[], ['sourceEdit'], false] as const) test(`SDK preserves explicit toolbar ${JSON.stringify(toolbar)}`, async ({ page }) => {
  await open(page);
  await page.evaluate(async toolbar => {
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element, toolbar, html: '<p>Explicit</p>' });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, toolbar);
  await expect(rows(page)).toHaveCount(0);
  await expect(root(page).locator(':scope > .wasme-outline')).toBeHidden();
  await expect(root(page).locator(':scope > .wasme-minimap')).toBeHidden();
  const toolbarElement = root(page).getByRole('toolbar', { includeHidden: true });
  if (toolbar === false) await expect(toolbarElement).toBeHidden();
  else {
    await expect(toolbarElement.locator('button[data-command]')).toHaveCount(toolbar.length);
    await toolbarElement.getByRole('button', { name: 'HTML source', exact: true }).last().click();
    await expect(page.getByRole('dialog', { name: 'HTML source', exact: true })).toBeVisible();
  }
});

for (const showOutline of [false, true]) for (const showDocumentMinimap of [false, true]) {
  test(`panel visibility is independent: outline=${showOutline}, minimap=${showDocumentMinimap}`, async ({ page }) => {
    await open(page);
    await page.evaluate(async ({ url, showOutline, showDocumentMinimap }) => {
      const module = await import(url) as typeof Fixture;
      const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
      const result = await module.mountPanels(element, { showOutline, showDocumentMinimap }, '<h1>Chapter</h1><p>Body</p>');
      if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
    }, { url: fixture, showOutline, showDocumentMinimap });
    await expect(root(page).locator(':scope > .wasme-outline')).toBeVisible({ visible: showOutline });
    await expect(root(page).locator(':scope > .wasme-minimap')).toBeVisible({ visible: showDocumentMinimap });
    if (showOutline) {
      await root(page).getByRole('navigation', { name: 'Document outline' }).getByRole('button', { name: 'Chapter', exact: true }).click();
      await expect(root(page).getByRole('textbox', { name: 'Document editor', exact: true })).toBeFocused();
    }
    if (showDocumentMinimap) {
      await root(page).getByText('Document minimap', { exact: true }).click();
      await expect(root(page).getByRole('navigation', { name: 'Document minimap' }).getByRole('button', { name: '1. Chapter', exact: true })).toBeVisible();
    }
  });
}

test('two editors isolate placement and an open dialog retains focus through resize', async ({ page }) => {
  await open(page); await resize(page, 900); const before = await order(page);
  await page.evaluate(async () => {
    const element = document.createElement('div'); element.id = 'independent-toolbar'; document.body.append(element);
    const result = await window.acceptance.createEditor({ element, html: '<p>Second</p>' }); if (!result.ok) throw new Error(result.error.code);
  });
  const secondary = page.locator('#independent-toolbar');
  await secondary.evaluate(element => element.style.width = '180px');
  await expect.poll(() => secondary.locator('.wasme-toolbar-row').first().locator(':scope > button').count()).toBeLessThan(expected[0]!.length);
  expect(await order(page)).toEqual(before);
  await (await reveal(page, 'Search')).click();
  const input = page.getByRole('searchbox', { name: 'Find text', exact: true }); await expect(input).toBeFocused();
  await resize(page, 180); await expect(input).toBeFocused();
  await resize(page, 900); await expect(input).toBeFocused();
  await page.keyboard.press('Escape'); await expect(root(page).getByRole('button', { name: 'Search', exact: true })).toBeFocused();
});

test('defaultToolbar.filter retains the explicit command-array contract', async ({ page }) => {
  await open(page);
  await page.evaluate(async url => {
    const module = await import(url) as typeof Fixture;
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element, toolbar: module.filteredToolbar });
    if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value;
  }, fixture);
  await expect(rows(page)).toHaveCount(0);
  expect(await root(page).locator('button[data-command]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.command))).toEqual(['undo', 'fullViewport']);
});

test('real browser wrappers keep complete import proofing and mentions panels in More', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 320 }); await open(page);
  await page.evaluate(async url => {
    const module = await import(url) as typeof Fixture;
    const elements = Array.from({ length: 3 }, () => { const element = document.createElement('div'); document.body.append(element); return element; });
    const results = await module.wrappers(elements);
    for (const [index, result] of results.entries()) { if (!result.ok) throw new Error(result.error.code); elements[index]!.id = `wrapper-${index}`; }
  }, fixture);
  await page.locator('#wrapper-0 .wasme-more-tools > summary').click();
  const importer = page.locator('#wrapper-0');
  await importer.getByLabel('DOCX or DOTX file').setInputFiles({ name: 'test.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('synthetic adapter input') });
  await importer.getByRole('button', { name: 'Import Office file', exact: true }).click(); await expect(importer.locator('.wasme-surface')).toContainText('Imported');
  await expect(importer.locator('.wasme-more-tools')).toHaveAttribute('open', '');
  await page.locator('#wrapper-1 .wasme-more-tools > summary').click();
  const checker = page.locator('#wrapper-1'); await checker.getByRole('button', { name: 'Check spelling and grammar', exact: true }).click();
  await expect(checker.getByLabel('Proofing suggestions')).toContainText('wrong'); await checker.getByRole('button', { name: 'wrong', exact: true }).click(); await expect(checker.locator('.wasme-surface')).toHaveText('wrong');
  await expect(checker.locator('.wasme-more-tools')).toHaveAttribute('open', '');
  await page.locator('#wrapper-2 .wasme-more-tools > summary').click();
  const picker = page.locator('#wrapper-2'); await picker.getByRole('searchbox', { name: 'Find mention', exact: true }).fill('Ali'); await picker.getByRole('searchbox', { name: 'Find mention', exact: true }).press('Enter');
  await picker.getByRole('button', { name: 'Alice', exact: true }).click(); await expect(picker.locator('.wasme-surface')).toContainText('@Alice');
  await expect(picker.locator('.wasme-more-tools')).toHaveAttribute('open', '');
  const menu = picker.locator('.wasme-secondary-tools');
  expect(await menu.evaluate(element => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; })).toBe(true);
  await picker.locator('.wasme-more-tools > summary').focus(); await picker.locator('.wasme-more-tools > summary').press('End'); await page.keyboard.press('Enter');
  await expect(picker.getByRole('status')).toHaveText('Cancelled'); await expect(menu).toBeVisible();
});

test('transactional setup rolls back after observer allocation and permits a clean remount', async ({ page }) => {
  await open(page);
  const result = await page.evaluateHandle(async () => {
    const element = window.acceptance.editor.element; window.acceptance.editor.destroy();
    const original = document.createElement('p'); original.textContent = 'Original host'; element.replaceChildren(original);
    const Native = window.ResizeObserver; let callbacks = 0, observations = 0;
    class BrokenObserver extends Native {
      constructor(callback: ResizeObserverCallback) { super((entries, observer) => { callbacks++; callback(entries, observer); }); }
      override observe(target: Element, options?: ResizeObserverOptions): void {
        if (++observations === 2) throw new Error('INJECTED_OBSERVE_FAILURE');
        super.observe(target, options);
      }
    }
    window.ResizeObserver = BrokenObserver;
    try {
      const failed = await window.acceptance.createEditor({ element });
      return { ok: failed.ok, text: element.textContent, same: element.firstChild === original, get callbacks() { return callbacks; } };
    } finally { window.ResizeObserver = Native; }
  });
  expect(await result.jsonValue()).toEqual({ ok: false, text: 'Original host', same: true, callbacks: 0 });
  await page.evaluate(async () => { const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')! }); if (!result.ok) throw new Error(result.error.code); window.acceptance.editor = result.value; });
  await expect(rows(page)).toHaveCount(3); await resize(page, 230);
  await expect.poll(async () => (await order(page)).flat().length).toBeLessThan(expected.flat().length);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await result.evaluate(value => value.callbacks)).toBe(0);
  await result.dispose();
});

test('RTL low viewport and full viewport keep the last menu control reachable', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 320 }); await open(page); await fixtureMount(page, 3);
  await root(page).evaluate(element => element.setAttribute('dir', 'rtl'));
  await (await reveal(page, 'Expand editor')).click(); await summary(page).click();
  const menu = root(page).locator('.wasme-secondary-tools'); await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; })).toBe(true);
  const last = menu.locator(':scope > button').last(); await last.scrollIntoViewIfNeeded(); await last.focus(); await expect(last).toBeFocused();
  await last.press('Home'); await expect(menu.locator(':focus')).toHaveCount(0);
  await summary(page).focus(); await summary(page).press('End'); await expect(last).toBeFocused();
  await last.press('Enter'); await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0);
  if (!await last.isVisible()) await summary(page).click();
  await last.scrollIntoViewIfNeeded(); await last.click(); await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: 'src/tests/artifacts/toolbar-low-rtl.png' });
});

test('scrolling the menu anchor out of the viewport closes More without detached placement', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await open(page); await summary(page).click();
  await expect(root(page).locator('.wasme-secondary-tools')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => summary(page).evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
  await expect(root(page).locator('.wasme-more-tools')).not.toHaveAttribute('open', '');
});

test('a fresh server built from the selected profile renders only that layout', async ({ page }) => {
  test.slow();
  const repository = fileURLToPath(new URL('../../../', import.meta.url));
  const sandbox = await realpath(await mkdtemp(join(tmpdir(), 'wasm-editor-profile-')));
  const layouts = join(sandbox, 'src/editor/config/layout');
  const choose = (layoutProfile: string) => writeFile(join(sandbox, 'src/editor/config/editor.json'), JSON.stringify({ layoutProfile }));
  // 共有 server と設定を変えず、選択した profile だけを読む新しい server を test 内で所有する。
  // Không đổi server và cấu hình dùng chung; test tự sở hữu server mới chỉ đọc profile được chọn.
  const visit = async (html: string) => {
    const server = await createServer({
      configFile: false, logLevel: 'error', cacheDir: join(sandbox, 'vite-cache'),
      root: fileURLToPath(new URL('../../examples/acceptance', import.meta.url)),
      plugins: [await toolbarLayoutProfile(sandbox)],
      server: { host: '127.0.0.1', port: 0, strictPort: true, fs: { allow: [repository, sandbox] } },
    });
    try {
      await server.listen();
      const { port } = server.httpServer!.address() as AddressInfo;
      await page.goto(`http://127.0.0.1:${port}/?html=${encodeURIComponent(html)}`);
      await expect(root(page).getByRole('textbox', { name: 'Document editor', exact: true })).toBeVisible();
      return server;
    } catch (error) { await server.close(); throw error; }
  };
  try {
    await mkdir(layouts, { recursive: true });
    await cp(join(repository, 'src/editor/config/layout/default.json'), join(layouts, 'default.json'));
    await writeFile(join(layouts, 'alternative.json'), JSON.stringify({ showOutline: true, showDocumentMinimap: false, rows: [[['fullViewport'], ['search', 'sourceEdit']], [['bold', 'italic'], ['undo', 'redo']]] }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await choose('alternative.json');
    let server = await visit('<h1>Chapter</h1><p>Body</p>');
    try {
      await expect(rows(page)).toHaveCount(2);
      await expect.poll(() => order(page)).toEqual([['fullViewport', 'Search', 'HTML source'], ['bold', 'italic', 'undo', 'redo']]);
      await expect(root(page).getByRole('navigation', { name: 'Document outline' }).getByRole('button', { name: 'Chapter', exact: true })).toBeVisible();
      await expect(root(page).locator(':scope > .wasme-minimap')).toBeHidden();
    } finally { await server.close(); }
    await choose('default.json');
    server = await visit('<p>Alpha bravo</p>');
    try {
      await expect(rows(page)).toHaveCount(3);
      await expect.poll(() => order(page)).toEqual(expected);
      await expect(root(page).locator(':scope > .wasme-outline')).toBeHidden();
    } finally { await server.close(); }
  } finally { await rm(sandbox, { recursive: true, force: true }); }
});
