import { expect, test } from '@playwright/test';
import type { CommandContext } from '../../browser/src/api/types';
import { fileURLToPath } from 'node:url';
import type * as BrowserAPI from '../../browser/src/index';
import { localize } from '../../plugins/localize/src/index';

test('editor and reading view share inert HTML, URL and CSS policy without network side effects', async ({ page }) => {
  const blocked: string[] = [];
  page.on('request', request => { if (new URL(request.url()).hostname === 'blocked.example') blocked.push(request.url()); });
  const payload = '<p onclick="globalThis.pwned=1" style="color:red;position:fixed;background-image:url(https://blocked.example/css)">safe<strong> text</strong></p><script>globalThis.pwned=2</script><svg onload="globalThis.pwned=3"><script>bad</script></svg><img src="https://blocked.example/pixel" onerror="globalThis.pwned=4"><p><a href="javascript:alert(1)">link</a></p>';
  await page.goto(`/?html=${encodeURIComponent(payload)}`);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Reading view' })).toBeVisible();
  for (const region of [page.getByRole('textbox', { name: 'Document editor' }), page.getByRole('article', { name: 'Reading view' })]) {
    await expect(region.locator('script,svg,iframe,object,[onclick],[onerror],[onload]')).toHaveCount(0);
    await expect(region.locator('[src*="blocked.example"],[href^="javascript:"]')).toHaveCount(0);
    await expect(region).toContainText('safe text');
    await expect(region.getByText('safe', { exact: true })).toHaveCSS('color', 'rgb(255, 0, 0)');
    await expect(region.locator('p').first()).not.toHaveCSS('position', 'fixed');
  }
  expect(await page.evaluate(() => Object.hasOwn(globalThis, 'pwned'))).toBe(false);
  expect(blocked).toEqual([]);
  await expect(page.getByRole('article')).toHaveAttribute('contenteditable', 'false');
  await expect(page.locator('#viewer [role=toolbar]')).toHaveCount(0);
});

test('independent instances, abort and repeated destroy restore host DOM and allow a fresh mount', async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'); element.textContent = 'Host content'; document.body.append(element);
    const controller = new AbortController();
    const next = await window.acceptance.createEditor({ element, html: '<p>Other</p>', signal: controller.signal });
    if (!next.ok) throw new Error(next.error.code);
    const duplicate = await window.acceptance.createEditor({ element });
    const before = window.acceptance.editor.getHTML();
    next.value.setHTML('<p>Changed only here</p>');
    const main = window.acceptance.editor.getHTML();
    controller.abort(); next.value.destroy();
    const restored = element.textContent;
    const fresh = await window.acceptance.createEditor({ element, html: '<p>Fresh</p>' });
    const content = fresh.ok ? fresh.value.getHTML() : fresh;
    if (fresh.ok) fresh.value.destroy();
    element.remove();
    return { duplicate, before, main, restored, content, disposed: next.value.getHTML() };
  });
  expect(result.duplicate.ok).toBe(false);
  if (!result.duplicate.ok) expect(result.duplicate.error.code).toBe('ALREADY_MOUNTED');
  expect(result.main).toEqual(result.before);
  expect(result.restored).toBe('Host content');
  expect(result.content.ok && result.content.value.content).toBe('<p>Fresh</p>');
  expect(result.disposed.ok).toBe(false);
});

test('invalid initialization leaves host content intact and failed schema registration cannot inject tags', async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox')).toBeVisible();
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'); element.textContent = 'Original'; document.body.append(element);
    const aborted = new AbortController(); aborted.abort();
    const first = await window.acceptance.createEditor({ element, signal: aborted.signal });
    const second = await window.acceptance.createEditor({ element, html: '<p>Hi</p>', snapshot: '{}' });
    const third = await window.acceptance.createEditor({ element, schema: '{"version":1,"root":"doc","nodes":{},"marks":{},"policy":{"base_url":null}}' });
    const fourth = await window.acceptance.createEditor({ element, toolbar: ['missing'] });
    const text = element.textContent;
    const fifth = await window.acceptance.createEditor({ element, html: '<p>Works</p>' });
    if (fifth.ok) fifth.value.destroy();
    element.remove();
    return { first, second, third, fourth, text, mounted: fifth.ok };
  });
  expect([result.first.ok, result.second.ok, result.third.ok, result.fourth.ok]).toEqual([false, false, false, false]);
  expect(result.text).toBe('Original');
  expect(result.mounted).toBe(true);
});

test('registered plugin declarations render through Rust schema and commands use the current selection', async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox')).toBeVisible();
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'); document.body.append(element);
    const plugin = {
      id: 'callout',
      nodes: { callout: { role: 'block', atom: false, text_only: false, children: ['text'], min_children: 1, max_children: 100, attributes: {}, marks: [], html: { tag: 'p', attributes: {}, styles: {} } } },
      commands: {
        stamp: {
          label: 'Insert stamp',
          execute(context: CommandContext) {
            if (context.selection.type !== 'text') return { ok: false as const, error: { code: 'INVALID_SELECTION', message: 'text required' }, diagnostics: [] };
            const { path, offset } = context.selection.head;
            return { ok: true as const, value: { steps: [{ type: 'replaceText' as const, path, from: offset, to: offset, insert: '✓' }] }, diagnostics: [] };
          },
        },
      },
    };
    const created = await window.acceptance.createEditor({ element, html: '<p data-node-type=\"callout\">Note</p>', plugins: [plugin], toolbar: ['stamp'] });
    if (!created.ok) throw new Error(created.error.code);
    const kind = created.value.surface.querySelector('[data-we-node=callout]')?.tagName;
    const command = created.value.executeCommand('stamp');
    const content = created.value.getHTML();
    const exported = content.ok ? content.value.content : '';
    created.value.destroy();
    const viewer = await window.acceptance.createContentView({ element, html: exported, plugins: [plugin] });
    const readKind = viewer.ok ? viewer.value.surface.querySelector('[data-we-node=callout]')?.tagName : undefined;
    if (viewer.ok) viewer.value.destroy();
    const rejected = await window.acceptance.createEditor({ element, plugins: [plugin, plugin] });
    element.remove();
    return { kind, readKind, command, content, rejected, viewer: viewer.ok };
  });
  expect(result.kind).toBe('P');
  expect(result.readKind).toBe('P');
  expect(result.command.ok).toBe(true);
  expect(result.content.ok && result.content.value.content).toBe('<p data-node-type=\"callout\">✓Note</p>');
  expect(result.viewer).toBe(true);
  expect(result.rejected.ok).toBe(false);
});

test('relative resource URLs use the validated policy base, not an unrelated host base element', async ({ page }) => {
  const blocked: string[] = [];
  await page.route('https://allowed.example/**', route => route.abort());
  await page.route('https://blocked.example/**', route => route.abort());
  page.on('request', request => { if (new URL(request.url()).hostname === 'blocked.example') blocked.push(request.url()); });
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox')).toBeVisible();
  const result = await page.evaluate(async () => {
    const rule = (tag: string) => ({ tag, attributes: {}, styles: {} });
    const node = (role: string, tag: string, children: string[], min: number) => ({ role, atom: false, text_only: false, children, min_children: min, max_children: 100, attributes: {}, marks: [], html: rule(tag) });
    const schema = { version: 1, root: 'doc', nodes: {
      doc: node('document', 'document', ['block'], 1),
      paragraph: node('block', 'p', ['text', 'inline'], 1),
      text: { ...node('text', 'text', [], 0), max_children: 0 },
      image: { ...node('inline', 'img', [], 0), atom: true, max_children: 0, attributes: { src: { required: true, domain: { type: 'url', kind: 'image' } } }, html: { ...rule('img'), attributes: { src: 'src' } } },
    }, marks: {}, policy: { base_url: 'https://allowed.example/docs/', image_origins: [], media_origins: [] } };
    const base = document.createElement('base'); base.href = 'https://blocked.example/'; document.head.prepend(base);
    const editorElement = document.createElement('div'); const viewerElement = document.createElement('div'); document.body.append(editorElement, viewerElement);
    const options = { html: '<p><img src=\"pixel.png\"></p>', schema: JSON.stringify(schema) };
    const editor = await window.acceptance.createEditor({ ...options, element: editorElement });
    const viewer = await window.acceptance.createContentView({ ...options, element: viewerElement });
    const sources = [editor.ok ? editor.value.surface.querySelector('img')?.src : undefined, viewer.ok ? viewer.value.surface.querySelector('img')?.src : undefined];
    if (editor.ok) editor.value.destroy(); if (viewer.ok) viewer.value.destroy();
    editorElement.remove(); viewerElement.remove(); base.remove();
    return { editor: editor.ok, viewer: viewer.ok, sources };
  });
  expect(result.editor).toBe(true);
  expect(result.viewer).toBe(true);
  expect(result.sources).toEqual(['https://allowed.example/docs/pixel.png', 'https://allowed.example/docs/pixel.png']);
  expect(blocked).toEqual([]);
});

test('an explicit retry can initialize after an earlier Wasm load failure', async ({ page }) => {
  const fixture = fileURLToPath(new URL('../fixtures/input/loader.html', import.meta.url));
  const moduleURL = `/@fs/${fileURLToPath(new URL('../../browser/src/index.ts', import.meta.url))}`;
  await page.goto(`/@fs/${fixture}`);
  const result = await page.evaluate(async moduleURL => {
    // 最初の失敗を観測するため、未初期化の別ページで module 境界を読み込む。
    // Nạp ranh giới module trên trang riêng chưa khởi tạo để quan sát đúng lần tải thất bại đầu tiên.
    const api: typeof BrowserAPI = await import(moduleURL);
    const element = document.querySelector<HTMLElement>('#host')!;
    const first = await api.createEditor({ element, wasm: new ArrayBuffer(0) });
    const second = await api.createEditor({ element, html: '<p>Recovered</p>' });
    const content = second.ok ? second.value.getHTML() : second;
    if (second.ok) second.value.destroy();
    return { first: first.ok, code: first.ok ? '' : first.error.code, second: second.ok, content, restored: element.textContent };
  }, moduleURL);
  expect(result.first).toBe(false);
  expect(result.code).toBe('WASM_LOAD_FAILED');
  expect(result.second).toBe(true);
  expect(result.content.ok && result.content.value.content).toBe('<p>Recovered</p>');
  expect(result.restored).toBe('Host content');
});

test('the localization plugin changes UI labels without changing document data', async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox')).toBeVisible();
  const plugin = localize({ undo: 'Hoàn tác', redo: 'Làm lại', document: 'Bài viết', placeholder: 'Nhập nội dung', toolbar: 'Công cụ' });
  const result = await page.evaluate(async plugin => {
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, html: '<p>Content</p>', plugins: [plugin], locale: { redo: 'Khôi phục' }, theme: 'dark' });
    if (!created.ok) throw new Error(created.error.code);
    created.value.ui.style.setProperty('--wasme-ink', 'rgb(120, 40, 80)');
    const labels = Array.from(created.value.toolbar.querySelectorAll('button')).slice(0, 2).map(button => button.getAttribute('aria-label'));
    const label = created.value.surface.getAttribute('aria-label');
    const toolbar = created.value.toolbar.getAttribute('aria-label');
    const color = getComputedStyle(created.value.surface.querySelector('.wasme-content')!).color;
    const uiColor = getComputedStyle(created.value.ui).color;
    const content = created.value.getHTML();
    created.value.destroy(); element.remove();
    return { labels, label, toolbar, content, color, uiColor };
  }, plugin);
  expect(result.labels).toEqual(['Hoàn tác', 'Khôi phục']);
  expect(result.label).toBe('Bài viết');
  expect(result.toolbar).toBe('Công cụ');
  expect(result.color).toBe('rgb(230, 234, 240)');
  expect(result.uiColor).toBe('rgb(120, 40, 80)');
  expect(result.content.ok && result.content.value.content).toBe('<p>Content</p>');
});
