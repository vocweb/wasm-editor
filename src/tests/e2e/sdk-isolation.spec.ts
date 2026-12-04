import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { Plugin, Result } from '../../browser/src/api/types';
import type { Editor } from '../../browser/src/editor';
import { fontFailures, installEditorDom, type UiMeasurement } from '../helpers/editor-dom';
import { revealTool } from '../helpers/toolbar';
import type * as BrowserAPI from '../../browser/src/index';
import type * as ToolbarFixture from '../fixtures/toolbar-layout/browser';

const fixture = `/@fs${fileURLToPath(new URL('../fixtures/sdk-isolation/index.html', import.meta.url))}`;
const loader = `/@fs${fileURLToPath(new URL('../fixtures/input/loader.html', import.meta.url))}`;
const browserModule = `/@fs${fileURLToPath(new URL('../../browser/src/index.ts', import.meta.url))}`;
const endOfDocument = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
const region = (page: Page, index: number) => page.locator(`[data-instance="${index}"]`);
const surface = (page: Page, index: number) => region(page, index).getByRole('textbox', { name: `Document ${index}`, exact: true });

async function open(page: Page) {
  await page.goto(fixture);
  await page.evaluate(() => window.sdkIsolation.ready.then(() => undefined));
  for (let index = 0; index < 5; index++) await expect(surface(page, index)).toBeVisible();
}

async function snapshot(page: Page) {
  return page.evaluate(() => window.sdkIsolation.editors.map(editor => {
    const html = editor.getHTML(), state = editor.getSelection();
    if (!html.ok || !state.ok) throw new Error('Snapshot unavailable');
    return { html: html.value.content, revision: state.value.revision };
  }));
}

async function measure(page: Page): Promise<Record<string, UiMeasurement>> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const ui = window.sdkIsolation.editors[0]!.ui;
    const result: Record<string, UiMeasurement> = {};
    for (const [index, element] of Array.from(ui.querySelectorAll<HTMLElement>('.wasme-toolbar, .wasme-toolbar-row, .wasme-toolbar button, .wasme-more-tools > summary, .wasme-secondary-tools, dialog, dialog input, dialog select, dialog textarea, dialog button, dialog iframe, .wasme-color-picker, .wasme-outline, .wasme-outline button, .wasme-minimap, .wasme-minimap summary, .wasme-minimap button')).entries()) {
      if (!element.getClientRects().length) continue;
      const style = getComputedStyle(element), box = element.getBoundingClientRect();
      result[`${element.tagName}:${index}`] = { font: style.fontSize, padding: style.padding, gap: style.gap, width: box.width, height: box.height };
    }
    return result;
  });
}

async function stableRootFonts(page: Page) {
  await page.evaluate(() => document.documentElement.style.fontSize = '16px');
  const baseline = await measure(page);
  expect(Object.keys(baseline).length).toBeGreaterThan(3);
  for (const rootSize of [10, 20]) {
    await page.evaluate(value => document.documentElement.style.fontSize = `${value}px`, rootSize);
    await expect(page.locator('html')).toHaveCSS('font-size', `${rootSize}px`);
    const current = await measure(page);
    expect(fontFailures(baseline, current)).toEqual([]);
    expect(Object.keys(current)).toEqual(Object.keys(baseline));
    for (const key of Object.keys(baseline)) {
      expect(current[key]!.padding, `${key}:padding`).toBe(baseline[key]!.padding);
      expect(current[key]!.gap, `${key}:gap`).toBe(baseline[key]!.gap);
      for (const dimension of ['width', 'height'] as const) expect(Math.abs(current[key]![dimension] - baseline[key]![dimension]), `${key}:${dimension}`).toBeLessThanOrEqual(1);
    }
  }
  await page.evaluate(() => document.documentElement.style.fontSize = '16px');
}

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

test('five labelled editors keep native input, formatting, history, configuration and scoped exports independent', async ({ page }, info) => {
  const wasmRequests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('.wasm')) wasmRequests.push(request.url()); });
  await open(page);
  const configuration = await page.evaluate(() => window.sdkIsolation.editors.map(editor => ({ mount: editor.element === editor.surface, root: editor.ui.getRootNode() instanceof ShadowRoot, direction: editor.toolbar.getAttribute('dir'), theme: editor.ui.getAttribute('data-wasme-theme'), html: editor.getHTML() })));
  expect(configuration.map(item => item.mount)).toEqual([false, false, false, false, false]);
  expect(configuration.map(item => item.root)).toEqual([true, true, true, true, true]);
  expect(configuration.map(item => item.direction)).toEqual(['ltr', 'rtl', 'ltr', 'rtl', 'ltr']);
  expect(configuration.map(item => item.theme)).toEqual(['default', 'dark', 'default', 'dark', 'default']);
  expect(wasmRequests).toHaveLength(1);
  await expect(surface(page, 4)).toHaveAttribute('contenteditable', 'false');
  const denied = await page.evaluate(() => window.sdkIsolation.editors[4]!.setHTML('<p>Forbidden</p>'));
  expect(denied.ok).toBe(false);
  await page.evaluate(() => window.sdkIsolation.editors[4]!.setReadOnly(false));
  const initial = await snapshot(page);
  for (let index = 0; index < 5; index++) {
    const before = await snapshot(page);
    await surface(page, index).focus(); await surface(page, index).press(endOfDocument);
    await page.keyboard.insertText(` native-${index}`);
    const changed = await snapshot(page);
    expect(changed[index]!.html).toContain(` native-${index}`);
    expect(changed[index]!.revision).toBeGreaterThan(before[index]!.revision);
    for (let other = 0; other < 5; other++) if (other !== index) expect(changed[other]).toEqual(before[other]);
    const undo = region(page, index).getByRole('button', { name: 'Undo', exact: true, includeHidden: true });
    await revealTool(undo); await undo.click();
    expect((await snapshot(page))[index]!.html).toBe(before[index]!.html);
    const redo = region(page, index).getByRole('button', { name: 'Redo', exact: true, includeHidden: true });
    await revealTool(redo); await redo.click();
    expect((await snapshot(page))[index]!.html).toBe(changed[index]!.html);
    await page.evaluate(index => {
      const editor = window.sdkIsolation.editors[index]!, text = editor.surface.querySelector('p')!.firstChild!.firstChild ?? editor.surface.querySelector('p')!.firstChild!;
      const leaf = document.createTreeWalker(editor.surface.querySelector('p')!, NodeFilter.SHOW_TEXT).nextNode() ?? text;
      editor.surface.focus(); window.editorDom.selection(editor.surface).setBaseAndExtent(leaf, 0, leaf, 8);
    }, index);
    const bold = region(page, index).getByRole('button', { name: 'Bold', exact: true, includeHidden: true });
    await revealTool(bold); await bold.click();
    await expect(surface(page, index).locator('p').first().locator('strong')).toHaveText('Instance');
    for (let other = 0; other < 5; other++) if (other !== index) expect((await snapshot(page))[other]).toEqual(changed[other]);
    await region(page, index).locator('[data-export]').click();
    await expect(region(page, index).locator('[data-output]')).toHaveValue((await snapshot(page))[index]!.html);
  }
  await expect(page.locator('textarea#output')).toHaveValue('Host-owned output must remain untouched');
  await expect(page.locator('#editor')).toHaveText('Host editor identity');
  const final = await snapshot(page);
  expect(final.every((item, index) => item.html !== initial[index]!.html)).toBe(true);
  await info.attach('five-instance-observations', { body: JSON.stringify(await page.evaluate(() => ({ logs: window.sdkIsolation.logs, readyTimes: window.sdkIsolation.readyTimes })), null, 2), contentType: 'application/json' });
});

test('host updates, dialog cleanup and destroy do not steal another root native caret', async ({ page }) => {
  await open(page);
  await surface(page, 1).focus();
  const before = await page.evaluate(() => {
    const editor = window.sdkIsolation.editors[1]!, text = document.createTreeWalker(editor.surface, NodeFilter.SHOW_TEXT).nextNode()!;
    window.editorDom.selection(editor.surface).setBaseAndExtent(text, 2, text, 5);
    return { html: editor.getHTML(), text: window.editorDom.selection(editor.surface).toString(), anchor: window.editorDom.selection(editor.surface).anchorOffset, head: window.editorDom.selection(editor.surface).focusOffset };
  });
  await expect.poll(() => page.evaluate(() => { const state = window.sdkIsolation.editors[1]!.getSelection(); return state.ok ? state.value.selection : null; })).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 2 }, head: { path: [0, 0], offset: 5 } });
  const opener = region(page, 0).getByRole('button', { name: 'Search', exact: true, includeHidden: true });
  await revealTool(opener); await opener.click();
  await expect(region(page, 0).getByRole('dialog')).toBeVisible();
  await page.evaluate(() => { const editor = window.sdkIsolation.editors[0]!; editor.setHTML('<p>Asynchronous host update</p>'); editor.destroy(); });
  await expect(surface(page, 1)).toBeFocused();
  const after = await page.evaluate(() => { const editor = window.sdkIsolation.editors[1]!, selection = window.editorDom.selection(editor.surface); return { html: editor.getHTML(), text: selection.toString(), anchor: selection.anchorOffset, head: selection.focusOffset }; });
  expect(after).toEqual(before);
  await page.keyboard.insertText('B');
  await expect(surface(page, 1)).toContainText('InBnce 1');
  await page.evaluate(() => window.sdkIsolation.mount(0));
  await expect(surface(page, 0)).toBeVisible(); await expect(surface(page, 1)).toBeFocused();
});

for (const width of [1440, 375]) test(`two-way CSS and every popup stay independent of host root font at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 }); await open(page);
  const host = page.locator('#host-button');
  const hostBefore = await host.evaluate(element => ({ color: getComputedStyle(element).color, font: getComputedStyle(element).font, padding: getComputedStyle(element).padding }));
  await stableRootFonts(page);
  expect(await host.evaluate(element => ({ color: getComputedStyle(element).color, font: getComputedStyle(element).font, padding: getComputedStyle(element).padding }))).toEqual(hostBefore);
  const uiBefore = await region(page, 0).locator('.wasme-editor').evaluate(element => { const style = getComputedStyle(element); return { font: style.fontSize, fill: style.getPropertyValue('-webkit-text-fill-color'), shadow: style.textShadow, direction: style.direction, writing: style.writingMode, color: style.color }; });
  await page.evaluate(() => document.documentElement.dataset.hostile = '');
  await expect(host).toHaveCSS('color', 'rgb(255, 0, 255)');
  await expect(host).toHaveCSS('background-color', 'rgb(0, 255, 255)');
  expect(await region(page, 0).locator('.wasme-editor').evaluate(element => { const style = getComputedStyle(element); return { font: style.fontSize, fill: style.getPropertyValue('-webkit-text-fill-color'), shadow: style.textShadow, direction: style.direction, writing: style.writingMode, color: style.color }; })).toEqual(uiBefore);
  const owned = await page.evaluate(() => { const root = window.sdkIsolation.editors[0]!.ui.getRootNode() as ShadowRoot, style = getComputedStyle(root.host); return { padding: style.padding, border: style.borderWidth, boxSizing: style.boxSizing }; });
  expect(owned).toEqual({ padding: '0px', border: '0px', boxSizing: 'border-box' });
  await stableRootFonts(page);
  const more = region(page, 0).locator('.wasme-more-tools > summary');
  await more.click(); await stableRootFonts(page); await more.click();
  for (const [opener, title] of [['Link URL', 'Link URL'], ['Text color', 'Text color'], ['Search', 'Search and replace'], ['Templates and fields', 'Templates and merge fields'], ['Assets', 'Asset manager'], ['Page layout and print', 'Page layout and print']] as const) {
    const button = region(page, 0).getByRole('button', { name: opener, exact: true, includeHidden: true });
    await revealTool(button); await button.click();
    const dialog = region(page, 0).getByRole('dialog', { name: title, exact: true });
    await expect(dialog).toBeVisible();
    if (opener === 'Page layout and print') await expect(dialog.getByRole('button', { name: 'Print document', exact: true })).toBeEnabled();
    await stableRootFonts(page);
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && element.scrollWidth <= element.clientWidth; })).toBe(true);
    await page.screenshot({ path: info.outputPath(`${width}-${opener.replaceAll(' ', '-')}.png`) });
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  }
  await expect(page.locator('textarea#output')).toHaveValue('Host-owned output must remain untouched');
});

test('the production font detector fails on measured rem canary and passes em control', async ({ page }, info) => {
  await open(page);
  await expect(page.locator('#medium-probe')).toHaveCSS('font-size', '16px');
  const observations: { unit: string; before: string; dynamicAfter: string; after: string; failures: string[] }[] = [];
  for (const unit of ['rem', 'em']) {
    const applyCanary = (size: number) => page.evaluate(({ unit, size }) => {
      document.documentElement.style.fontSize = `${size}px`;
      const root = window.sdkIsolation.editors[0]!.ui.getRootNode() as ShadowRoot;
      root.querySelector('[data-canary]')?.remove();
      const style = document.createElement('style'); style.dataset.canary = ''; style.textContent = `.wasme-toolbar { font-size: .875${unit} !important; } /* fixture root ${size}px */`;
      root.appendChild(style);
    }, { unit, size });
    const read = async () => ({ toolbar: await region(page, 0).locator('.wasme-toolbar').evaluate(element => ({ font: getComputedStyle(element).fontSize, padding: getComputedStyle(element).padding, gap: getComputedStyle(element).gap, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height })) });
    await applyCanary(16); const before = await read();
    await page.evaluate(() => document.documentElement.style.fontSize = '10px');
    const dynamicAfter = (await read()).toolbar.font;
    // WebKit の rem cache に不良 stylesheet を隠させず、各 host 設定で新規 load も測る。
    // Đo stylesheet nạp mới ở từng cấu hình host để cache rem của WebKit không che CSS lỗi.
    await applyCanary(10); const after = await read();
    await expect(page.locator('html')).toHaveCSS('font-size', '10px');
    const failures = fontFailures(before, after);
    if (unit === 'rem') {
      expect(before.toolbar.font).toBe('14px'); expect(after.toolbar.font).toBe('8.75px');
      expect(failures).toHaveLength(1);
      expect(() => expect(fontFailures(before, after)).toEqual([])).toThrow();
    } else {
      expect(before.toolbar.font).toBe('14px'); expect(after.toolbar.font).toBe('14px');
      expect(fontFailures(before, after)).toEqual([]);
    }
    observations.push({ unit, before: before.toolbar.font, dynamicAfter, after: after.toolbar.font, failures });
  }
  await page.evaluate(() => (window.sdkIsolation.editors[0]!.ui.getRootNode() as ShadowRoot).querySelector('[data-canary]')!.remove());
  await stableRootFonts(page);
  await info.attach('font-detector-liveness', { body: JSON.stringify({ expectedFailures: 1, actualFailures: observations.reduce((count, row) => count + row.failures.length, 0), observations }, null, 2), contentType: 'application/json' });
});

for (const kind of ['editor', 'viewer'] as const) test(`${kind} rejects detached mounts before resource requests and preserves aborted guard precedence`, async ({ page }) => {
  await open(page);
  const requests: string[] = []; page.on('request', request => { if (request.url().includes('detached-never')) requests.push(request.url()); });
  const result = await page.evaluate(async kind => {
    const api = window.sdkIsolation, element = document.createElement('div'), original = document.createElement('span');
    original.textContent = 'Detached identity'; element.className = 'application-mount'; element.append(original);
    const factory = kind === 'editor' ? api.createEditor : api.createContentView;
    const options = { element, stylesheets: { ui: '/detached-never-ui.css', content: '/detached-never-content.css' } };
    const aborted = new AbortController(); aborted.abort(); const first = await factory({ ...options, signal: aborted.signal });
    const detached = await factory(options); const preserved = element.firstChild === original && element.childNodes.length === 1 && element.className === 'application-mount';
    document.body.append(element);
    const connected = await factory({ element, html: '<p>Connected</p>' });
    if (!connected.ok) throw new Error(connected.error.code); const visible = connected.value.surface.getBoundingClientRect().height > 0;
    connected.value.destroy(); const restored = element.firstChild === original;
    const remounted = await factory({ element, html: '<p>Remounted</p>' }); if (remounted.ok) remounted.value.destroy(); element.remove();
    return { first, detached, preserved, connected: connected.ok, visible, restored, remounted: remounted.ok };
  }, kind);
  expect(result.first.ok).toBe(false); if (!result.first.ok) expect(result.first.error.code).toBe('ABORTED');
  expect(result.detached.ok).toBe(false); if (!result.detached.ok) expect(result.detached.error.code).toBe('MOUNT_NOT_CONNECTED');
  expect(result).toMatchObject({ preserved: true, connected: true, visible: true, restored: true, remounted: true });
  expect(requests).toEqual([]);
  await surface(page, 2).focus(); await page.keyboard.insertText('Sibling'); await expect(surface(page, 2)).toContainText('Sibling');
});

for (const kind of ['editor', 'viewer'] as const) test(`${kind} owns only its child inside an app open root without slots or cloned nodes`, async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async kind => {
    const element = document.createElement('section'); element.className = 'application-host'; const root = element.attachShadow({ mode: 'open' });
    const app = document.createElement('button'); app.textContent = 'App identity'; const style = document.createElement('style');
    style.textContent = ':host > * { padding:64px!important;border:19px solid red!important;box-sizing:content-box!important; }';
    root.append(style, app); document.body.append(element);
    const factory = kind === 'editor' ? window.sdkIsolation.createEditor : window.sdkIsolation.createContentView;
    const created = await factory({ element, html: '<p>Open root content</p>', label: 'Open root document' }); if (!created.ok) throw new Error(created.error.code);
    const ownedRoot = created.value.ui.getRootNode() as ShadowRoot;
    const visible = created.value.surface.getBoundingClientRect().height > 0 && created.value.surface.getBoundingClientRect().width > 0;
    const ownership = element.shadowRoot === root && ownedRoot !== root && ownedRoot.host.parentNode === root && root.querySelector('slot') === null;
    app.textContent = 'App changed while mounted'; const added = document.createElement('span'); added.textContent = 'Added by app'; root.append(added);
    created.value.destroy();
    const preserved = element.shadowRoot === root && root.contains(app) && root.contains(added) && app.textContent === 'App changed while mounted' && element.className === 'application-host';
    const again = await factory({ element, html: '<p>Fresh open root</p>', label: 'Open root document' }); if (!again.ok) throw new Error(again.error.code);
    return { visible, ownership, preserved, freshVisible: again.value.surface.getBoundingClientRect().height > 0 };
  }, kind);
  expect(result).toEqual({ visible: true, ownership: true, preserved: true, freshVisible: true });
  const reading = page.getByRole(kind === 'editor' ? 'textbox' : 'article', { name: 'Open root document', exact: true });
  await expect(reading).toBeVisible(); await expect(reading).toHaveText('Fresh open root');
  if (kind === 'editor') { await reading.focus(); await reading.press(endOfDocument); await page.keyboard.insertText(' native'); await expect(reading).toHaveText('Fresh open root native'); }
});

for (const throws of [false, true]) test(`a stale A finalizer cannot release pending B lease after setup destroy${throws ? ' and throw' : ''}`, async ({ page }) => {
  await open(page);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let requested!: () => void; const requestSeen = new Promise<void>(resolve => { requested = resolve; });
  await page.route('**/lease-b.css', async route => { requested(); await gate; await route.fulfill({ contentType: 'text/css', body: ':host { display:block; }' }); });
  const pending = page.evaluate(async throws => {
    const api = window.sdkIsolation, element = document.createElement('div'), original = document.createElement('span'); original.textContent = 'Lease original'; element.id = 'lease-host'; element.append(original); document.body.append(element);
    (window as Window & { leaseOriginal?: Node }).leaseOriginal = original;
    let b!: Promise<Result<Editor>>;
    const a = await api.createBrowserEditor({ element, html: '<p>A</p>', plugins: [{ id: 'reentrant', setup(editor) { editor.destroy(); b = api.createEditor({ element, html: '<p>B</p>', label: 'Lease B', stylesheets: { ui: '/lease-b.css' } }); if (throws) throw new Error('A_SETUP_THROW'); } }] });
    const during = { a: a.ok ? 'READY' : a.error.code };
    const createdB = await b; if (!createdB.ok) throw new Error(createdB.error.code);
    const html = createdB.value.getHTML();
    (window as Window & { leaseB?: Editor; leaseOriginal?: Node }).leaseB = createdB.value;
    return { during, html };
  }, throws);
  await requestSeen;
  const c = await page.evaluate(async () => {
    const element = document.querySelector<HTMLElement>('#lease-host')!, owned = element.firstChild;
    const result = await window.sdkIsolation.createEditor({ element, html: '<p>C must not mount</p>' });
    return { code: result.ok ? 'READY' : result.error.code, same: element.firstChild === owned, originalRestoredTooSoon: element.firstChild === (window as Window & { leaseOriginal?: Node }).leaseOriginal };
  });
  expect(c).toEqual({ code: 'ALREADY_MOUNTED', same: true, originalRestoredTooSoon: false });
  await surface(page, 1).focus(); await page.keyboard.insertText('Lease sibling'); await expect(surface(page, 1)).toContainText('Lease sibling');
  release(); const result = await pending;
  expect(result.during.a).toBe(throws ? 'A_SETUP_THROW' : 'DESTROYED');
  expect(result.html.ok && result.html.value.content).toBe('<p>B</p>');
  const b = page.getByRole('textbox', { name: 'Lease B', exact: true }); await b.focus(); await b.press(endOfDocument); await page.keyboard.insertText(' native'); await expect(b).toHaveText('B native');
  const restored = await page.evaluate(async () => {
    const state = window as Window & { leaseB?: Editor; leaseOriginal?: Node };
    const element = state.leaseB!.element; state.leaseB!.destroy();
    const restored = element.firstChild === state.leaseOriginal;
    const fresh = await window.sdkIsolation.createEditor({ element, html: '<p>Fresh lease</p>', label: 'Fresh lease' }); if (!fresh.ok) throw new Error(fresh.error.code);
    return restored;
  });
  expect(restored).toBe(true);
  const fresh = page.getByRole('textbox', { name: 'Fresh lease', exact: true }); await fresh.focus(); await page.keyboard.insertText('Writable'); await expect(fresh).toContainText('Writable');
});

for (const kind of ['editor', 'viewer'] as const) for (const mode of ['abort', '404'] as const) test(`${kind} ${mode} during CSS readiness restores original identity and permits remount`, async ({ page }) => {
  await open(page);
  let started!: () => void; const requested = new Promise<void>(resolve => { started = resolve; });
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/readiness-test.css', async route => { started(); await gate; await route.fulfill({ status: mode === '404' ? 404 : 200, contentType: 'text/css', body: ':host { display:block; }' }).catch(() => undefined); });
  const pending = page.evaluate(async ({ kind }) => {
    const api = window.sdkIsolation, element = document.createElement('div'), original = document.createElement('button'); original.textContent = 'Original readiness'; element.id = 'readiness-host'; element.append(original); document.body.append(element);
    const abort = new AbortController(); (window as Window & { cssAbort?: AbortController }).cssAbort = abort;
    const factory = kind === 'editor' ? api.createEditor : api.createContentView;
    const failed = await factory({ element, html: '<p>Must not be ready</p>', stylesheets: { ui: '/readiness-test.css' }, signal: abort.signal });
    const restored = element.firstChild === original && element.childNodes.length === 1;
    const remount = await factory({ element, html: '<p>CSS recovered</p>', label: 'CSS recovered' }); if (!remount.ok) throw new Error(remount.error.code);
    return { code: failed.ok ? 'READY' : failed.error.code, restored };
  }, { kind });
  await requested;
  await expect(page.getByRole(kind === 'editor' ? 'textbox' : 'article', { name: 'CSS recovered' })).toHaveCount(0);
  if (mode === 'abort') await page.evaluate(() => (window as Window & { cssAbort?: AbortController }).cssAbort!.abort());
  else release();
  const result = await pending; release();
  expect(result).toEqual({ code: mode === 'abort' ? 'ABORTED' : 'CSS_LOAD_FAILED', restored: true });
  await expect(page.getByRole(kind === 'editor' ? 'textbox' : 'article', { name: 'CSS recovered' })).toHaveText('CSS recovered');
  await surface(page, 3).focus(); await page.keyboard.insertText('Unaffected'); await expect(surface(page, 3)).toContainText('Unaffected');
});

test('plugin stylesheet readiness precedes setup and CSS failure never calls setup', async ({ page }) => {
  await open(page);
  await page.route('**/plugin-failure.css', route => route.fulfill({ status: 404, body: 'missing' }));
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'); document.body.append(element); let setup = false;
    const failed = await window.sdkIsolation.createBrowserEditor({ element, plugins: [{ id: 'css-capability', stylesheets: ['/plugin-failure.css'], setup() { setup = true; } }] });
    const remount = await window.sdkIsolation.createEditor({ element, label: 'Plugin CSS recovered' }); if (!remount.ok) throw new Error(remount.error.code);
    return { setup, code: failed.ok ? 'READY' : failed.error.code };
  });
  expect(result).toEqual({ setup: false, code: 'CSS_LOAD_FAILED' });
  await expect(page.getByRole('textbox', { name: 'Plugin CSS recovered' })).toBeVisible();
});

for (const mode of ['abort', 'destroy', 'destroy-throw', 'setup-throw', 'cleanup-throw', 'nodeview-throw'] as const) test(`transactional ${mode} cleanup preserves mount identity and leaves siblings usable`, async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async mode => {
    const api = window.sdkIsolation, element = document.createElement('div'), original = document.createElement('button'); original.textContent = 'Original transaction'; element.append(original); document.body.append(element);
    const controller = new AbortController(); let nextSetup = 0, cleanup = 0, nodeCleanup = 0, nodes = 0;
    const plugins: Plugin[] = mode === 'nodeview-throw' ? [{ id: 'mentions', nodeViews: { mention(node) { if (++nodes === 2) throw new Error('SECOND_NODEVIEW_FAILED'); node.textContent = 'Rendered'; return () => { nodeCleanup++; }; } } }] : [
      { id: 'first', setup(editor) {
        if (mode === 'abort') controller.abort();
        if (mode === 'destroy' || mode === 'destroy-throw') editor.destroy();
        if (mode === 'destroy-throw' || mode === 'setup-throw') throw new Error('SETUP_FAILED');
        return () => { cleanup++; if (mode === 'cleanup-throw') throw new Error('CLEANUP_FAILED'); };
      } },
      { id: 'second', setup() { nextSetup++; return () => { cleanup++; }; } },
    ];
    const failed = await api.createBrowserEditor({ element, signal: controller.signal, plugins, html: mode === 'nodeview-throw' ? '<p><span data-mention-id="one" data-mention-label="One">@One</span><span data-mention-id="two" data-mention-label="Two">@Two</span></p>' : '<p>Transaction</p>' });
    if (failed.ok) { try { failed.value.destroy(); } catch {} try { failed.value.destroy(); } catch {} }
    const restored = element.firstChild === original && element.childNodes.length === 1;
    const fresh = await api.createEditor({ element, html: '<p>Fresh transaction</p>', label: 'Fresh transaction' }); if (!fresh.ok) throw new Error(fresh.error.code);
    return { code: failed.ok ? 'READY' : failed.error.code, restored, cleanup, nextSetup, nodeCleanup };
  }, mode);
  expect(result.restored).toBe(true);
  if (mode === 'cleanup-throw') { expect(result.code).toBe('READY'); expect(result.cleanup).toBe(2); expect(result.nextSetup).toBe(1); }
  else {
    expect(result.code).not.toBe('READY'); expect(result.nextSetup).toBe(0);
    if (mode === 'abort') expect(result.code).toBe('ABORTED');
    if (mode === 'destroy') expect(result.code).toBe('DESTROYED');
    if (mode === 'setup-throw' || mode === 'destroy-throw') expect(result.code).toBe('SETUP_FAILED');
    if (mode === 'nodeview-throw') expect(result.code).toBe('SECOND_NODEVIEW_FAILED');
    if (mode === 'nodeview-throw') expect(result.nodeCleanup).toBe(1);
    if (mode === 'destroy' || mode === 'abort') expect(result.cleanup).toBe(1);
  }
  const fresh = page.getByRole('textbox', { name: 'Fresh transaction', exact: true }); await fresh.focus(); await page.keyboard.insertText('Works'); await expect(fresh).toContainText('Works');
  await surface(page, 2).focus(); await page.keyboard.insertText('Sibling works'); await expect(surface(page, 2)).toContainText('Sibling works');
});

test('abort settles one pending WASM waiter without cancelling the shared initialization', async ({ page }) => {
  await page.goto(loader);
  let requested!: () => void; const requestSeen = new Promise<void>(resolve => { requested = resolve; });
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/*.wasm', async route => { requested(); await gate; await route.continue(); });
  const pending = page.evaluate(async url => {
    // 初期化を未実行のページで読むため、Node runner ではなく browser 内で module 境界を開く。
    // Mở ranh giới module trong browser trên trang chưa khởi tạo, thay vì nạp từ Node runner.
    const api = await import(url) as typeof BrowserAPI;
    const a = document.querySelector<HTMLElement>('#host')!, b = document.createElement('div'); document.body.append(b);
    const original = a.firstChild; const controller = new AbortController(); (window as Window & { wasmAbort?: AbortController }).wasmAbort = controller;
    const first = api.createEditor({ element: a, signal: controller.signal });
    const second = api.createEditor({ element: b, html: '<p>Shared init survivor</p>', label: 'Shared init survivor' });
    const failed = await first;
    const status = { code: failed.ok ? 'READY' : failed.error.code, same: a.firstChild === original };
    (window as Window & { wasmStatus?: typeof status }).wasmStatus = status;
    const retry = api.createEditor({ element: a, html: '<p>Retry waiter</p>', label: 'Retry waiter' });
    const results = await Promise.all([second, retry]); return { status, success: results.map(result => result.ok) };
  }, browserModule);
  await requestSeen; await page.evaluate(() => (window as Window & { wasmAbort?: AbortController }).wasmAbort!.abort());
  await expect.poll(() => page.evaluate(() => (window as Window & { wasmStatus?: { code: string } }).wasmStatus?.code)).toBe('ABORTED');
  release(); const result = await pending;
  expect(result).toEqual({ status: { code: 'ABORTED', same: true }, success: [true, true] });
  await expect(page.getByRole('textbox', { name: 'Shared init survivor' })).toHaveText('Shared init survivor');
  const retry = page.getByRole('textbox', { name: 'Retry waiter' }); await retry.focus(); await page.keyboard.insertText('Native'); await expect(retry).toContainText('Native');
});

test('detached factory guards do not start WASM or stylesheet loading on a fresh page', async ({ page }) => {
  await page.goto(loader);
  const resources: string[] = [];
  page.on('request', request => { if (request.resourceType() === 'stylesheet' || new URL(request.url()).pathname.endsWith('.wasm')) resources.push(request.url()); });
  const result = await page.evaluate(async url => {
    // 未初期化の browser module で guard を呼び、温まった runtime による偽陽性を防ぐ。
    // Gọi guard từ module browser chưa khởi tạo để tránh kết quả giả do runtime đã sẵn sàng.
    const api = await import(url) as typeof BrowserAPI;
    const element = document.createElement('div'), original = document.createElement('button'); element.append(original);
    const editor = await api.createEditor({ element }), viewer = await api.createContentView({ element });
    return { editor: editor.ok ? 'READY' : editor.error.code, viewer: viewer.ok ? 'READY' : viewer.error.code, same: element.firstChild === original && element.childNodes.length === 1 };
  }, browserModule);
  expect(result).toEqual({ editor: 'MOUNT_NOT_CONNECTED', viewer: 'MOUNT_NOT_CONNECTED', same: true });
  expect(resources).toEqual([]);
});

test('CSP stylesheet denial fails readiness rather than returning an unstyled editor', async ({ page }) => {
  await page.route(`**${new URL(loader, 'http://fixture.invalid').pathname}`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'none'; connect-src 'self'" } });
  });
  await page.goto(loader);
  const result = await page.evaluate(async url => {
    // CSP を持つ未初期化ページで module を読み、既に読込済みの CSS を再利用しない。
    // Nạp module trên trang CSP chưa khởi tạo để không tái sử dụng CSS đã tải trước đó.
    const api = await import(url) as typeof BrowserAPI, element = document.querySelector<HTMLElement>('#host')!, original = element.firstChild;
    const editor = await api.createEditor({ element });
    const viewer = await api.createContentView({ element });
    return { editor: editor.ok ? 'READY' : editor.error.code, viewer: viewer.ok ? 'READY' : viewer.error.code, same: element.firstChild === original && element.textContent === 'Host content' };
  }, browserModule);
  expect(result).toEqual({ editor: 'CSS_LOAD_FAILED', viewer: 'CSS_LOAD_FAILED', same: true });
});

for (const mode of ['open', 'closed'] as const) test(`a caller container reference inside its ${mode} root remains supported`, async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async mode => {
    const host = document.createElement('section'), root = host.attachShadow({ mode }), element = document.createElement('div'), app = document.createElement('button');
    app.textContent = 'Private application node'; root.append(app, element); document.body.append(host);
    const created = await window.sdkIsolation.createEditor({ element, html: '<p>Internal container</p>' }); if (!created.ok) throw new Error(created.error.code);
    const visible = created.value.surface.getBoundingClientRect().height > 0;
    const separate = created.value.ui.getRootNode() !== root && created.value.element === element;
    const write = created.value.setHTML('<p>Internal updated</p>'), html = created.value.getHTML(); created.value.destroy();
    return { visible, separate, write: write.ok, html: html.ok ? html.value.content : '', appIdentity: root.firstChild === app && root.contains(element), untouchedContainer: element.childNodes.length === 0 };
  }, mode);
  expect(result).toEqual({ visible: true, separate: true, write: true, html: '<p>Internal updated</p>', appIdentity: true, untouchedContainer: true });
});

test('late highlighting after destroy cannot modify a remount or another focused editor', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const api = window.sdkIsolation; api.editors[0]!.destroy();
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const created = await api.mount(0, { html: '<pre data-language="javascript"><code>old document</code></pre>', plugins: [{ id: 'code', highlightCode: async text => { await gate; return { ok: true, value: [{ text, kind: 'keyword' }], diagnostics: [] }; } }] });
    const state = window as Window & { releaseHighlight?: () => void; pendingHighlight?: Promise<unknown> };
    state.releaseHighlight = release; state.pendingHighlight = created.getPublishedHTML();
    created.destroy(); await api.mount(0, { html: '<p>New generation</p>' });
  });
  await surface(page, 1).focus(); await surface(page, 1).press(endOfDocument); await page.keyboard.insertText(' live B');
  const before = await snapshot(page);
  const publication = await page.evaluate(async () => {
    const state = window as Window & { releaseHighlight?: () => void; pendingHighlight?: Promise<Result<unknown>> };
    state.releaseHighlight!(); return await state.pendingHighlight!;
  });
  expect(publication.ok).toBe(false); if (!publication.ok) expect(publication.error.code).toBe('DESTROYED');
  await expect(surface(page, 1)).toBeFocused();
  expect(await snapshot(page)).toEqual(before);
  await expect(surface(page, 0)).toHaveText('New generation');
  await page.keyboard.insertText(' still B'); await expect(surface(page, 1)).toContainText(' live B still B');
});

test('shadow selection maps reverse Unicode and atom boundaries without changing semantic IDs', async ({ page }) => {
  await open(page);
  const original = '<p id="shared"><strong>A😀</strong><br><em>tail</em></p>';
  await page.evaluate(html => window.sdkIsolation.editors[0]!.setHTML(html), original);
  await page.evaluate(() => {
    const editor = window.sdkIsolation.editors[0]!, first = document.createTreeWalker(editor.surface.querySelector('strong')!, NodeFilter.SHOW_TEXT).nextNode()!, last = document.createTreeWalker(editor.surface.querySelector('em')!, NodeFilter.SHOW_TEXT).nextNode()!;
    editor.surface.focus(); window.editorDom.selection(editor.surface).setBaseAndExtent(last, 2, first, 1);
  });
  await expect.poll(() => page.evaluate(() => { const state = window.sdkIsolation.editors[0]!.getSelection(); return state.ok ? state.value.selection : null; })).toEqual({ type: 'text', anchor: { path: [0, 2], offset: 2 }, head: { path: [0, 0], offset: 1 } });
  const before = await snapshot(page);
  await page.keyboard.insertText('X');
  const changed = await snapshot(page);
  expect(changed[0]!.html).toContain('id="shared"'); await expect(surface(page, 0)).toHaveText('AXil');
  for (let index = 1; index < 5; index++) expect(changed[index]).toEqual(before[index]);
  await page.evaluate(() => window.sdkIsolation.editors[0]!.undo());
  expect((await snapshot(page))[0]!.html).toBe(original);
  for (let index = 0; index < 5; index++) await expect(surface(page, index).locator('#shared')).toHaveCount(1);
  const idrefs = await page.evaluate(() => window.sdkIsolation.editors.every(editor => {
    const root = editor.ui.getRootNode() as ShadowRoot;
    return Array.from(root.querySelectorAll('[aria-controls], [aria-describedby], [aria-activedescendant]')).every(element => ['aria-controls', 'aria-describedby', 'aria-activedescendant'].every(attribute => (element.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean).every(id => root.getElementById(id) !== null)));
  }));
  expect(idrefs).toBe(true);
});

test('declared plugin CSS is loaded inside its root before setup becomes observable', async ({ page }) => {
  await open(page);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let requested!: () => void; const requestSeen = new Promise<void>(resolve => { requested = resolve; });
  await page.route('**/plugin-ready.css', async route => { requested(); await gate; await route.fulfill({ contentType: 'text/css', body: '.wasme-toolbar { color: rgb(19, 83, 147); }' }); });
  const pending = page.evaluate(async () => {
    const element = document.createElement('div'); element.id = 'plugin-ready-host'; document.body.append(element);
    const state = window as Window & { pluginSetup?: string }; state.pluginSetup = 'pending';
    const result = await window.sdkIsolation.createBrowserEditor({ element, label: 'Plugin styled editor', plugins: [{ id: 'loaded-style', stylesheets: ['/plugin-ready.css'], setup(editor) { state.pluginSetup = getComputedStyle(editor.toolbar).color; } }] });
    return result.ok;
  });
  await requestSeen;
  expect(await page.evaluate(() => (window as Window & { pluginSetup?: string }).pluginSetup)).toBe('pending');
  await expect(page.locator('#plugin-ready-host link[rel="stylesheet"]')).toHaveCount(3);
  release(); expect(await pending).toBe(true);
  expect(await page.evaluate(() => (window as Window & { pluginSetup?: string }).pluginSetup)).toBe('rgb(19, 83, 147)');
  await expect(page.getByRole('textbox', { name: 'Plugin styled editor' })).toBeVisible();
  expect(await page.locator('head link[href$="plugin-ready.css"]').count()).toBe(0);
});

test('outline and minimap geometry also use the root-font invariance detector', async ({ page }) => {
  await open(page);
  await page.evaluate(async url => {
    // UI panel の実装を browser 内で読み、runner へ DOM/Wasm を持ち込まない。
    // Nạp panel UI trong browser để không đưa DOM/Wasm vào runner.
    const module = await import(url) as typeof ToolbarFixture;
    const previous = window.sdkIsolation.editors[0]!, element = previous.element; previous.destroy();
    const result = await module.mountPanels(element, { showOutline: true, showDocumentMinimap: true }, '<h1>Chapter</h1><p>Body</p>');
    if (!result.ok) throw new Error(result.error.code); window.sdkIsolation.editors[0] = result.value;
  }, `/@fs${fileURLToPath(new URL('../fixtures/toolbar-layout/browser.ts', import.meta.url))}`);
  await expect(region(page, 0).getByRole('navigation', { name: 'Document outline' })).toBeVisible();
  await region(page, 0).getByText('Document minimap', { exact: true }).click();
  await expect(region(page, 0).getByRole('navigation', { name: 'Document minimap' })).toBeVisible();
  await stableRootFonts(page);
});

test('viewer synchronous highlighter failure cleans rendered atoms and restores the mount before remount', async ({ page }) => {
  await open(page);
  await surface(page, 1).focus();
  const before = await snapshot(page);
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'), original = document.createElement('button'); original.textContent = 'Viewer original identity'; element.append(original); document.body.append(element);
    let nodeCleanup = 0;
    const failed = await window.sdkIsolation.createContentView({
      element,
      html: '<p><span data-mention-id="one" data-mention-label="One">@One</span></p><pre data-language="javascript"><code>const x = 1;</code></pre>',
      plugins: [
        { id: 'mentions', nodeViews: { mention(node) { node.textContent = 'Rendered atom'; return () => { nodeCleanup++; }; } } },
        { id: 'code', highlightCode() { throw new Error('HIGHLIGHT_FAILED'); } },
      ],
    });
    const restored = element.firstChild === original && element.childNodes.length === 1;
    const fresh = await window.sdkIsolation.createContentView({ element, html: '<p>Viewer recovered</p>', label: 'Viewer recovered' });
    if (!fresh.ok) throw new Error(fresh.error.code);
    return { code: failed.ok ? 'READY' : failed.error.code, restored, nodeCleanup, visible: fresh.value.surface.getBoundingClientRect().height > 0 };
  });
  expect(result).toEqual({ code: 'HIGHLIGHT_FAILED', restored: true, nodeCleanup: 1, visible: true });
  await expect(page.getByRole('article', { name: 'Viewer recovered', exact: true })).toHaveText('Viewer recovered');
  expect(await snapshot(page)).toEqual(before);
  await expect(surface(page, 1)).toBeFocused();
  await page.keyboard.insertText('Viewer sibling'); await expect(surface(page, 1)).toContainText('Viewer sibling');
});

test('focused tooltip survives hovering a different control and color IDREF survives semantic ID insertion', async ({ page }) => {
  await open(page);
  const bold = region(page, 0).getByRole('button', { name: 'Bold', exact: true });
  await page.keyboard.press('Tab');
  const italic = region(page, 0).getByRole('button', { name: 'Italic', exact: true });
  await bold.focus(); await italic.hover();
  await expect(region(page, 0).getByRole('tooltip')).toHaveText('Bold');
  await page.locator('#host-button').hover();
  await expect(region(page, 0).getByRole('tooltip')).toHaveText('Bold');
  const color = region(page, 0).getByRole('button', { name: 'Text color', exact: true, includeHidden: true });
  await revealTool(color); await color.click();
  const result = await page.evaluate(() => {
    const editor = window.sdkIsolation.editors[0]!, root = editor.ui.getRootNode() as ShadowRoot;
    const list = editor.ui.querySelector<HTMLElement>('[role="listbox"]')!;
    const statusId = list.getAttribute('aria-describedby')!.split(' ')[0]!;
    const changed = editor.setHTML(`<p id="${statusId}">Semantic identity remains unchanged</p>`);
    if (!changed.ok) throw new Error(changed.error.code);
    const semantic = editor.surface.querySelector<HTMLElement>('[id]')!;
    const refs = ['aria-describedby', 'aria-activedescendant'].flatMap(attribute => (list.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean));
    return {
      semantic: semantic.id === statusId && root.getElementById(statusId) === semantic,
      refsOwned: refs.every(id => { const target = root.getElementById(id); return !!target && !!target.closest('[role="dialog"], dialog'); }),
      unique: Array.from(root.querySelectorAll('[id]')).every(element => root.querySelectorAll(`[id="${element.id}"]`).length === 1),
      controls: editor.ui.querySelector('input[type="search"]')?.getAttribute('aria-controls') === list.id,
    };
  });
  expect(result).toEqual({ semantic: true, refsOwned: true, unique: true, controls: true });
});

test('fixed overflow menu follows scrolling inside the application shadow root', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const host = document.createElement('section'); host.dataset.nestedScroll = ''; host.style.marginTop = '100px';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style'); style.textContent = '.app-scroll{height:260px;overflow:auto}.space{height:80px}.tail{height:1000px}';
    const scroll = document.createElement('div'); scroll.className = 'app-scroll';
    const space = document.createElement('div'); space.className = 'space';
    const tail = document.createElement('div'); tail.className = 'tail';
    const mount = document.createElement('div'); scroll.append(space, mount, tail); root.append(style, scroll); document.body.prepend(host);
    const created = await window.sdkIsolation.createEditor({ element: mount, html: '<p>Nested scroll</p>', label: 'Nested scroll' });
    if (!created.ok) throw new Error(created.error.code);
  });
  const host = page.locator('[data-nested-scroll]');
  await host.locator('.wasme-more-tools > summary').click();
  const geometry = () => host.locator('.wasme-secondary-tools').evaluate(menu => {
    const summary = menu.parentElement!.querySelector('summary')!;
    return { top: menu.getBoundingClientRect().top, gap: menu.getBoundingClientRect().top - summary.getBoundingClientRect().bottom };
  });
  const before = await geometry();
  await host.locator('.app-scroll').evaluate(element => { element.scrollTop += 16; });
  await expect.poll(async () => (await geometry()).top).toBeCloseTo(before.top - 16, 0);
  expect((await geometry()).gap).toBeCloseTo(before.gap, 0);
});

test('UI token overrides stay local to one editor without defeating relative default sizing', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(() => {
    const [a, b] = window.sdkIsolation.editors;
    const before = getComputedStyle(b!.toolbar).gap;
    a!.ui.style.setProperty('--wasme-space-1', '12px');
    return { a: getComputedStyle(a!.toolbar).gap, padding: getComputedStyle(a!.toolbar).paddingLeft, b: getComputedStyle(b!.toolbar).gap, before };
  });
  expect(result.a).toBe('12px'); expect(result.padding).toBe('12px'); expect(result.b).toBe(result.before);
});

for (const kind of ['editor', 'viewer'] as const) for (const field of ['ui', 'content', 'plugin'] as const) test(`${kind} malformed ${field} stylesheet URL has stable CSS failure and restores ownership`, async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async ({ kind, field }) => {
    const element = document.createElement('div'), original = document.createElement('span'); original.textContent = 'Original URL identity'; element.append(original); document.body.append(element);
    const factory = kind === 'editor' ? window.sdkIsolation.createEditor : window.sdkIsolation.createContentView;
    const bad = await factory({ element, html: '<p>Invalid CSS</p>', ...(field === 'plugin' ? { plugins: [{ id: 'bad-url', stylesheets: ['http://['] }] } : { stylesheets: { [field]: 'http://[' } }) });
    const restored = element.firstChild === original && element.childNodes.length === 1;
    const good = await factory({ element, html: '<p>URL recovered</p>' }); if (good.ok) good.value.destroy();
    return { code: bad.ok ? 'READY' : bad.error.code, restored, remount: good.ok };
  }, { kind, field });
  expect(result).toEqual({ code: 'CSS_LOAD_FAILED', restored: true, remount: true });
});
