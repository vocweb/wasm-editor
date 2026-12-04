import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Editor, EditorOptions, Result, createEditor } from '../src/index';
import type { createContentView } from '../src/view';
import { revealTool } from '../../tests/helpers/toolbar';
import { packageURLs } from './package-ports';

declare global {
  interface Window {
    packedIsolation: {
      editors: Editor[]; mounts: HTMLElement[]; wrappers: HTMLElement[]; originalNodes: HTMLElement[];
      results: Result<Editor>[]; setupStyles: Array<{ index: number; ui: string; root: boolean; plugin: string }>; events: unknown[]; readyMs: number;
      createEditor: typeof createEditor;
      createContentView: typeof createContentView;
      mount(index: number, options?: Partial<EditorOptions>): Promise<Result<Editor>>;
      destroy(index: number): void;
      pendingAbort?: AbortController;
      pendingMount?: Promise<Result<Editor>>;
    };
  }
}
interface Geometry {
  font: string; padding: string; gap: string; width: number; height: number; buttonWidth: number; buttonHeight: number;
}
const url = `${packageURLs.html}sdk-isolation.html`;
const surface = (page: Page, index: number) => page.getByRole('textbox', { name: `SDK document ${index + 1}`, exact: true });
async function ready(page: Page, query = '') { await page.goto(`${url}${query}`); await expect(page.locator('[data-status]')).toHaveText('Ready'); }
async function snapshots(page: Page) {
  return page.evaluate(() => window.packedIsolation.editors.map(editor => ({ html: editor.getHTML(), selection: editor.getSelection(), undo: editor.getCommandState('undo'), redo: editor.getCommandState('redo') })));
}
async function measure(page: Page) {
  return page.evaluate(() => window.packedIsolation.editors.map(editor => {
    const toolbar = editor.toolbar!, button = toolbar.querySelector<HTMLButtonElement>('button')!;
    const box = toolbar.getBoundingClientRect(), control = button.getBoundingClientRect(), style = getComputedStyle(button);
    return { font: style.fontSize, padding: style.padding, gap: getComputedStyle(toolbar).gap, width: box.width, height: box.height, buttonWidth: control.width, buttonHeight: control.height };
  }));
}
function sameGeometry(before: Geometry[], after: Geometry[]) {
  expect(after).toHaveLength(before.length);
  for (let index = 0; index < before.length; index++) {
    expect(after[index]!.font).toBe(before[index]!.font);
    expect(after[index]!.padding).toBe(before[index]!.padding);
    expect(after[index]!.gap).toBe(before[index]!.gap);
    for (const key of ['width', 'height', 'buttonWidth', 'buttonHeight'] as const) expect(Math.abs(after[index]![key] - before[index]![key]), `${index}:${key}`).toBeLessThanOrEqual(1);
  }
}

test('packed five-instance editing formatting history and exports never target host IDs or siblings', async ({ page }) => {
  await ready(page);
  await expect(surface(page, 4)).toHaveAttribute('aria-readonly', 'true');
  expect(await page.evaluate(() => window.packedIsolation.editors[4]!.setHTML('<p>Forbidden</p>').ok)).toBe(false);
  await page.evaluate(() => window.packedIsolation.editors[4]!.setReadOnly(false));
  for (let index = 0; index < 5; index++) {
    const current = surface(page, index);
    await current.click(); await current.press('ControlOrMeta+A');
    const before = await snapshots(page);
    await current.pressSequentially(`Only instance ${index + 1}`);
    await expect(current).toHaveText(`Only instance ${index + 1}`);
    await current.press('ControlOrMeta+A');
    const wrapper = page.locator(`[data-instance="${index}"]`);
    await wrapper.getByRole('button', { name: 'Bold', exact: true }).click();
    await expect(current.locator('strong')).toHaveText(`Only instance ${index + 1}`);
    const bold = await page.evaluate(index => window.packedIsolation.editors[index]!.getHTML(), index);
    expect(await page.evaluate(index => window.packedIsolation.editors[index]!.undo().ok, index)).toBe(true);
    await expect(current.locator('strong')).toHaveCount(0);
    expect(await page.evaluate(index => window.packedIsolation.editors[index]!.redo().ok, index)).toBe(true);
    expect(await page.evaluate(index => window.packedIsolation.editors[index]!.getHTML(), index)).toEqual(bold);
    await wrapper.getByRole('button', { name: `Export ${index + 1}`, exact: true }).click();
    await expect(wrapper.locator('[data-output]')).toHaveValue(new RegExp(`<strong>Only instance ${index + 1}</strong>`));
    const after = await snapshots(page);
    for (let other = 0; other < 5; other++) if (other !== index) expect(after[other]).toEqual(before[other]);
  }
  await expect(page.locator('#output')).toHaveValue('Host value must survive');
  await expect(page.locator('#editor')).toHaveText('Host editor ID must survive');
  await expect(page.locator('header #shared-note')).toHaveText('Host semantic target');
});

test('packed namespace assets root ownership and semantic IDs survive nested-base loading', async ({ page }) => {
  const assets: string[] = [];
  page.on('response', response => { if (/\.css(?:\?|$)/.test(response.url()) && response.ok()) assets.push(new URL(response.url()).pathname); });
  await ready(page);
  expect(await page.evaluate(() => window.packedIsolation.editors.map((editor, index) => {
    const root = editor.ui.getRootNode() as ShadowRoot;
    const classes = [...root.querySelectorAll<HTMLElement>('[class]')].flatMap(element => [...element.classList]);
    const ids = [...root.querySelectorAll<HTMLElement>('[id]')].filter(element => !editor.surface.contains(element)).map(element => element.id);
    return { mount: editor.element === window.packedIsolation.mounts[index], owned: root instanceof ShadowRoot && root.host !== editor.element, classes: classes.filter(name => !name.startsWith('wasme-')), ids: ids.filter(id => !id.startsWith('wasme-')), semantic: editor.surface.querySelector('[id="shared-note"]')?.textContent, ui: editor.stylesheets.ui, content: editor.stylesheets.content };
  }))).toEqual(Array.from({ length: 5 }, (_, index) => ({ mount: true, owned: true, classes: [], ids: [], semantic: `Seed ${index + 1}`, ui: new URL('nested/sdk/package/dist/wasme-editor.css', packageURLs.html).href, content: new URL('nested/sdk/package/dist/wasme-style.css', packageURLs.html).href })));
  expect(assets).toContain('/nested/sdk/package/dist/wasme-editor.css');
  expect(assets).toContain('/nested/sdk/package/dist/wasme-style.css');
  expect(assets).toContain('/nested/sdk/package/dist/wasme-layout.css');
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(link => link.href).filter(href => /wasme-/.test(href)))).toEqual([]);
  expect(await page.evaluate(() => window.packedIsolation.setupStyles)).toEqual(Array.from({ length: 5 }, (_, index) => ({ index, ui: '16px', root: true, plugin: 'rgb(12, 34, 56)' })));
  await expect(page.locator('[data-instance="1"] .wasme-editor')).toHaveAttribute('data-wasme-theme', 'dark');
});

test('packed UI ignores hostile host inheritance and html rem changes without leaking onto host controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 }); await ready(page);
  const baseline = await measure(page);
  const hostColor = await page.locator('#host-button').evaluate(element => getComputedStyle(element).color);
  for (const size of [10, 20, 16]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = `${size}px`; document.body.dataset.hostile = ''; }, size);
    await expect(page.locator('html')).toHaveCSS('font-size', `${size}px`);
    sameGeometry(baseline, await measure(page));
  }
  await expect(page.locator('#host-button')).toHaveCSS('color', hostColor);
  await expect(page.locator('#host-button')).toHaveCSS('font-size', '7px');
  await expect(page.locator('#output')).toHaveValue('Host value must survive');
  expect(await page.evaluate(() => window.packedIsolation.editors.map(editor => {
    const style = getComputedStyle(editor.ui), host = (editor.ui.getRootNode() as ShadowRoot).host;
    return { mode: style.writingMode, direction: style.direction, transform: style.textTransform, padding: getComputedStyle(host).padding, border: getComputedStyle(host).borderTopWidth, sizing: getComputedStyle(host).boxSizing };
  }))).toEqual(Array.from({ length: 5 }, () => ({ mode: 'horizontal-tb', direction: 'ltr', transform: 'none', padding: '0px', border: '0px', sizing: 'border-box' })));
});

test('packed override URLs reach Templates and Print under CSP denying default UI/content CSS', async ({ page }) => {
  const defaults: string[] = [], violations: string[] = [];
  page.on('request', request => { if (/\/nested\/sdk\/package\/dist\/(?:wasme-editor|wasme-style)\.css$/.test(request.url())) defaults.push(request.url()); });
  await page.route('**/sdk-isolation.html?override', async route => {
    const response = await route.fetch(), origin = new URL(route.request().url()).origin;
    const policy = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src ${origin}/sdk-isolation.css ${origin}/nested/sdk/overrides/ ${origin}/nested/sdk/package/dist/wasme-layout.css; connect-src 'self'; img-src 'self' data:; frame-src 'self'; object-src 'none'; base-uri 'none'`;
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
  });
  page.on('console', message => { if (/violates.*Content Security Policy/i.test(message.text())) violations.push(message.text()); });
  await ready(page, '?override');
  const wrapper = page.locator('[data-instance="0"]');
  const templates = wrapper.getByRole('button', { name: 'Templates and fields', exact: true, includeHidden: true });
  await revealTool(templates); await templates.click();
  const dialog = wrapper.getByRole('dialog', { name: 'Templates and merge fields' });
  const before = await snapshots(page);
  await dialog.getByRole('button', { name: 'Preview values', exact: true }).click();
  const sample = dialog.getByRole('article', { name: 'Sample data preview' });
  await expect(sample).toHaveText('Seed 1'); await expect(sample.locator('.wasme-content')).toHaveCSS('font-size', '16px');
  expect(await snapshots(page)).toEqual(before);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const print = wrapper.getByRole('button', { name: 'Page layout and print', exact: true, includeHidden: true });
  await revealTool(print); await print.click();
  const printDialog = wrapper.getByRole('dialog', { name: 'Page layout and print' });
  await expect(printDialog.getByRole('status')).toHaveText('Page 1 of 1');
  const preview = printDialog.frameLocator('iframe[title="Print preview"]').getByRole('article');
  await expect(preview).toHaveText('Seed 1'); await expect(preview.locator('.wasme-content')).toHaveCSS('font-size', '16px');
  await expect(printDialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
  expect(defaults).toEqual([]); expect(violations).toEqual([]);
});

test('packed CSS failure rolls back only its mount while four siblings remain usable', async ({ page }) => {
  await page.goto(`${url}?missing-css`); await expect(page.locator('[data-status]')).toHaveText('CSS_LOAD_FAILED');
  await expect(surface(page, 0)).toHaveCount(0);
  expect(await page.evaluate(() => window.packedIsolation.mounts[0]!.firstChild === window.packedIsolation.originalNodes[0])).toBe(true);
  await surface(page, 1).click(); await surface(page, 1).press('ControlOrMeta+A'); await surface(page, 1).pressSequentially('Sibling survives');
  await expect(surface(page, 1)).toHaveText('Sibling survives');
  expect(await page.evaluate(async () => (await window.packedIsolation.mount(0, { stylesheets: window.packedIsolation.editors[1]!.stylesheets })).ok)).toBe(true);
  await expect(surface(page, 0)).toHaveText('Seed 1');
});

test('packed abort during CSS waiting settles and permits remount without affecting focused sibling', async ({ page }) => {
  await ready(page);
  await surface(page, 1).click(); await surface(page, 1).press('End');
  await expect.poll(() => page.evaluate(() => {
    const result = window.packedIsolation.editors[1]!.getSelection();
    return result.ok ? result.value.selection : null;
  })).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 6 }, head: { path: [0, 0], offset: 6 } });
  const before = await snapshots(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/never.css', async route => { await gate; await route.abort(); });
  const requested = page.waitForRequest('**/never.css');
  await page.evaluate(() => {
    const fixture = window.packedIsolation; fixture.destroy(0);
    fixture.pendingAbort = new AbortController();
    fixture.pendingMount = fixture.createEditor({ element: fixture.mounts[0]!, signal: fixture.pendingAbort.signal, stylesheets: { ui: './never.css' } });
  });
  try {
    await requested;
    const result = await page.evaluate(async () => {
      const fixture = window.packedIsolation; fixture.pendingAbort!.abort();
      const aborted = await fixture.pendingMount!;
      const restored = fixture.mounts[0]!.firstChild === fixture.originalNodes[0];
      const next = await fixture.mount(0);
      return { code: aborted.ok ? null : aborted.error.code, restored, next: next.ok };
    });
    expect(result).toEqual({ code: 'ABORTED', restored: true, next: true });
  } finally { release(); }
  await expect(surface(page, 1)).toBeFocused();
  const after = await snapshots(page); for (let index = 1; index < 5; index++) expect(after[index]).toEqual(before[index]);
});

test('packed detached mounts fail before mutation and connected editor/viewer roots preserve app nodes', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async () => {
    const { createEditor, createContentView } = window.packedIsolation;
    const results = [];
    for (const factory of [createEditor, createContentView]) {
      const mount = document.createElement('div'), original = document.createElement('span'); original.textContent = 'App node'; mount.append(original); mount.className = 'app-owned';
      const detached = await factory({ element: mount, html: '<p>Connected content</p>' });
      const untouched = mount.firstChild === original && mount.className === 'app-owned';
      document.body.append(mount);
      const root = mount.attachShadow({ mode: 'open' }); root.append(original);
      const connected = await factory({ element: mount, html: '<p>Connected content</p>' });
      if (!connected.ok) throw new Error(connected.error.code);
      const visible = connected.value.surface.getBoundingClientRect().height > 0;
      original.textContent = 'App changed'; connected.value.destroy(); connected.value.destroy();
      const retained = mount.shadowRoot === root && root.firstChild === original && original.textContent === 'App changed';
      const remount = await factory({ element: mount, html: '<p>Remount content</p>' });
      if (remount.ok) remount.value.destroy(); mount.remove();
      results.push({ code: detached.ok ? null : detached.error.code, untouched, visible, retained, remount: remount.ok });
    }
    return results;
  });
  expect(result).toEqual(Array.from({ length: 2 }, () => ({ code: 'MOUNT_NOT_CONNECTED', untouched: true, visible: true, retained: true, remount: true })));
  await expect(surface(page, 3)).toHaveText('Seed 4');
});

test('packed open-root app mutations and sibling focus survive repeated destroy remount', async ({ page }) => {
  await ready(page); await surface(page, 1).click();
  expect(await page.evaluate(async () => {
    const fixture = window.packedIsolation, mount = fixture.mounts[2]!, root = mount.shadowRoot!, original = fixture.originalNodes[2]!;
    original.textContent = 'Changed by app'; fixture.destroy(2); fixture.destroy(2);
    const retained = mount.shadowRoot === root && root.firstChild === original && original.textContent === 'Changed by app';
    const result = await fixture.mount(2);
    return retained && result.ok && root.contains(original);
  })).toBe(true);
  await expect(surface(page, 1)).toBeFocused();
  await expect(surface(page, 2)).toBeVisible();
});
