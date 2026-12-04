import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/?case=empty');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
});

test('published snapshot preserves formats, roots, tasks, code and inert media', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const editor = window.acceptance.editor;
    const html = '<div data-node-type="doc" lang="vi" dir="rtl"><h2>Tiêu đề</h2><p><strong>Đậm</strong><span style="color:#ff0000;font-size:24px"> màu</span></p><ul><li data-checked="true"><p>Xong</p></li><li data-checked="false"><p>Chưa</p></li></ul><pre data-language="javascript"><code>const x = "&lt;script&gt;";\n</code></pre><p></p><figure data-node-type="media" data-media-src="https://media.example/a.mp4" data-media-type="video"><a href="https://media.example/a.mp4">Video</a></figure></div>';
    const schemaResult = editor.getSchema(); if (!schemaResult.ok) throw new Error(schemaResult.error.code);
    const element = document.createElement('div'); document.body.append(element);
    const schema = { ...schemaResult.value, policy: { ...schemaResult.value.policy, media_origins: ['https://media.example'] } };
    const created = await window.acceptance.createEditor({ element, schema: JSON.stringify(schema), html, plugins: [{ id: 'language-tools' }] });
    if (!created.ok) throw new Error(created.error.code);
    const before = created.value.getHTML(), published = await created.value.getPublishedHTML();
    const selection = created.value.getSelection();
    let restored;
    if (published.ok) { created.value.setHTML(published.value.content); restored = created.value.getHTML(); }
    created.value.destroy(); element.remove(); return { before, published, restored, selection };
  });
  expect(result.published.ok, JSON.stringify(result.published)).toBe(true);
  if (!result.published.ok) return;
  expect(result.published.value.revision).toBe(result.selection.ok && result.selection.value.revision);
  expect(result.published.value.content).toContain('class="wasme-content"');
  expect(result.published.value.content).toContain('wasme-code-keyword');
  expect(result.published.value.content).toContain('wasme-media');
  expect(result.published.value.diagnostics.map(diagnostic => diagnostic.code)).toContain('PUBLISH_PRESENTATION_REMOVED');
  expect(result.published.value.content).not.toMatch(/contenteditable|data-we-|<iframe|<video|<audio|<script/);
  expect(result.restored).toEqual(result.before);
});

test('deferred highlighting captures revision and ignores later edits or selection', async ({ page }) => {
  const result = await page.evaluate(async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, html: '<pre><code>old</code></pre>', plugins: [{ id: 'code', highlightCode: async text => { await gate; return { ok: true, value: [{ text, kind: 'keyword' }], diagnostics: [] }; } }] });
    if (!created.ok) throw new Error(created.error.code);
    const selection = created.value.getSelection(), pending = created.value.getPublishedHTML();
    created.value.setHTML('<p>new</p>'); release();
    const published = await pending, live = created.value.getHTML();
    created.value.destroy(); element.remove(); return { selection, published, live };
  });
  expect(result.published.ok, JSON.stringify(result.published)).toBe(true);
  if (result.published.ok) {
    expect(result.published.value.content).toContain('old'); expect(result.published.value.content).not.toContain('new');
    expect(result.published.value.revision).toBe(result.selection.ok && result.selection.value.revision);
  }
  expect(result.live.ok && result.live.value.content).toBe('<p>new</p>');
});

for (const mode of ['reject', 'wrong-text', 'destroy'] as const) test(`publication handles ${mode} during highlight without touching freed core`, async ({ page }) => {
  const result = await page.evaluate(async mode => {
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, html: '<pre><code>safe</code></pre>', plugins: [{ id: 'code', highlightCode: async text => { await gate; if (mode === 'reject') throw new Error('bad'); return { ok: true, value: [{ text: mode === 'wrong-text' ? 'wrong' : text, kind: 'plain' }], diagnostics: [] }; } }] });
    if (!created.ok) throw new Error(created.error.code);
    const pending = created.value.getPublishedHTML(); if (mode === 'destroy') created.value.destroy(); release();
    const output = await pending; created.value.destroy(); element.remove(); return output;
  }, mode);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe(mode === 'destroy' ? 'DESTROYED' : 'PUBLISH_HIGHLIGHT_FAILED');
});

test('missing static capability on a replacement plugin fails explicitly', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, html: '<p><span data-mention-id="a" data-mention-label="An">@An</span></p>', plugins: [{ id: 'mentions', nodeViews: { mention(element) { element.textContent = '@custom'; } } }] });
    if (!created.ok) throw new Error(created.error.code);
    const output = await created.value.getPublishedHTML(); created.value.destroy(); element.remove(); return output;
  });
  expect(result.ok).toBe(false); if (!result.ok) expect(result.error.code).toBe('PUBLISH_UNSUPPORTED_NODE_VIEW');
});

test('IME publication is BUSY and a destroyed editor is DESTROYED', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const editor = window.acceptance.editor;
    editor.surface.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const busy = await editor.getPublishedHTML(); editor.destroy(); return { busy, dead: await editor.getPublishedHTML() };
  });
  expect(result.busy.ok).toBe(false); if (!result.busy.ok) expect(result.busy.error.code).toBe('BUSY');
  expect(result.dead.ok).toBe(false); if (!result.dead.ok) expect(result.dead.error.code).toBe('DESTROYED');
});

test('relative URLs require explicit base while local footnote fragments remain local', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, html: '<p><a href="/article">Relative</a></p>' });
    if (!created.ok) throw new Error(created.error.code);
    const relative = await created.value.getPublishedHTML();
    created.value.setHTML('<p><a href="#note">Local</a></p>');
    const fragment = await created.value.getPublishedHTML(); created.value.destroy(); element.remove(); return { relative, fragment };
  });
  expect(result.relative.ok).toBe(false); if (!result.relative.ok) expect(result.relative.error.code).toBe('PUBLISH_BASE_URL_REQUIRED');
  expect(result.fragment.ok, JSON.stringify(result.fragment)).toBe(true);
  if (result.fragment.ok) expect(result.fragment.value.content).toContain('href="#note"');
});

test('image URL snapshot and footnotes roundtrip without a publication network request', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/publication-pixel.svg', async route => { requests.push(route.request().url()); await route.fulfill({ contentType: 'image/svg+xml', headers: { 'Cache-Control': 'no-store' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>' }); });
  const result = await page.evaluate(async () => {
    const current = window.acceptance.editor.getSchema(); if (!current.ok) throw new Error(current.error.code);
    const schema = { ...current.value, policy: { ...current.value.policy, base_url: location.origin + '/' } };
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, schema: JSON.stringify(schema), plugins: [{ id: 'language-tools' }], html: '<p><img src="/publication-pixel.svg" width="20" height="20" alt="Pixel"><span data-node-type="footnote_ref" id="ref-1" data-reference="note-1" data-footnote-number="1"><sup><a href="#note-1">1</a></sup></span></p><section data-node-type="footnote_definition" id="note-1" data-reference="ref-1" data-footnote-number="1"><p>Ghi chú</p></section>' });
    if (!created.ok) throw new Error(created.error.code);
    await created.value.surface.querySelector('img')!.decode();
    const output = await created.value.getPublishedHTML();
    created.value.destroy(); element.remove(); return output;
  });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (result.ok) {
    expect(result.value.content).toContain('href="#note-1"');
    expect(result.value.content).toContain('href="#ref-1"');
    expect(result.value.content).toContain(`src="${new URL(page.url()).origin}/publication-pixel.svg"`);
    expect(result.value.content).toContain('class="wasme-image"');
  }
  expect(requests).toHaveLength(1);
});

test('turning reverse numbering off preserves the false presence semantics when publishing', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const editor = window.acceptance.editor;
    editor.setHTML('<ol><li><p>Item</p></li></ol>');
    const enabled = editor.executeCommand('listReversed'), disabled = editor.executeCommand('listReversed');
    return { enabled, disabled, output: await editor.getPublishedHTML() };
  });
  expect(result.enabled.ok).toBe(true); expect(result.disabled.ok).toBe(true);
  expect(result.output.ok, JSON.stringify(result.output)).toBe(true);
  if (result.output.ok) expect(result.output.value.content).not.toContain('reversed');
});

test('browser-only editor without NodeViews still publishes an inert media card', async ({ page }) => {
  const result = await page.evaluate(async url => {
    const { createEditor } = await import(url) as typeof import('../../browser/src/editor');
    const original = window.acceptance.editor.getSchema(); if (!original.ok) throw new Error(original.error.code);
    const schema = { ...original.value, policy: { ...original.value.policy, base_url: location.origin + '/' } };
    const element = document.createElement('div'); document.body.append(element);
    const created = await createEditor({ element, schema: JSON.stringify(schema), html: '<figure data-node-type="media" data-media-src="/clip.mp4" data-media-type="video"></figure>' });
    if (!created.ok) throw new Error(created.error.code);
    const output = await created.value.getPublishedHTML(); created.value.destroy(); element.remove(); return output;
  }, '/@fs' + new URL('../../browser/src/editor.ts', import.meta.url).pathname);
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (result.ok) { expect(result.value.content).toContain('wasme-media'); expect(result.value.content).toContain('Load media'); expect(result.value.content).not.toContain('<video'); }
});

test('publication rejects reentrant rendering and a failed runtime renderer', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const editor = window.acceptance.editor;
    let rendering: ReturnType<typeof editor.getPublishedHTML> | undefined;
    const unsubscribe = editor.on('documentChange', () => { rendering = editor.getPublishedHTML(); });
    editor.setHTML('<p>Changed</p>'); unsubscribe();
    const busy = await rendering;
    let fail = false;
    const element = document.createElement('div'); document.body.append(element);
    const created = await window.acceptance.createEditor({ element, html: '<p><span data-mention-id="user-1" data-mention-label="An">@An</span></p>', plugins: [{ id: 'mentions', nodeViews: { mention(element) { if (fail) throw new Error('RENDER_FAILED'); element.textContent = '@An'; } } }] });
    if (!created.ok) throw new Error(created.error.code);
    fail = true;
    const mutation = created.value.setHTML('<p><span data-mention-id="user-1" data-mention-label="An">@An</span></p>');
    const failed = await created.value.getPublishedHTML();
    created.value.destroy(); element.remove(); return { busy, mutation, failed };
  });
  expect(result.busy?.ok).toBe(false); if (result.busy && !result.busy.ok) expect(result.busy.error.code).toBe('BUSY');
  expect(result.mutation.ok).toBe(false);
  expect(result.failed.ok).toBe(false); if (!result.failed.ok) expect(result.failed.error.code).toBe('FAILED');
});
