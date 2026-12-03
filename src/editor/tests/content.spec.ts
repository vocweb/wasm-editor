import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { ContentMount, ContentMountOptions } from '../../browser/src/content/mount';
import type { ContentMediaOptions } from '../../browser/src/content/media';

declare global {
  interface Window { contentFixture: { mounts: ContentMount[]; results: Array<{ ok: boolean }>; mountContent(options: ContentMountOptions): ContentMount; enhanceContentMedia(root: ParentNode, options: ContentMediaOptions): () => void; destroy(): void } }
}

const root = '.wasme-host .wasme-content';

test('toolbar edit publishes through server persistence into a no-JS DSD article', async ({ page, browser, baseURL }) => {
  await page.goto('compose');
  await expect(page.locator('#status')).toHaveText('Ready');
  const surface = page.getByRole('textbox', { name: 'Publish document', exact: true });
  await surface.click(); await surface.press('ControlOrMeta+A'); await surface.pressSequentially('Nội dung từ toolbar');
  await surface.press('ControlOrMeta+A');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(surface.locator('strong')).toHaveText('Nội dung từ toolbar');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('#status')).toHaveText('Saved');
  const href = await page.locator('#read').getAttribute('href');
  const context = await browser.newContext({ javaScriptEnabled: false }), reader = await context.newPage();
  await reader.goto(new URL(href!, `${baseURL}compose`).href);
  await expect(reader.locator(root).first().locator('strong')).toHaveText('Nội dung từ toolbar');
  await expect(reader.locator(root).first().locator('strong')).toHaveCSS('font-weight', '700');
  await expect(reader.locator('[contenteditable], [role="toolbar"]')).toHaveCount(0);
  await context.close();
});
test('packed DSD renders canonical content without JavaScript or Wasm under hostile host CSS', async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 375, height: 812 } });
  const page = await context.newPage(), requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  const response = await page.goto(`${baseURL}static`);
  await expect(page.locator('html')).toHaveCSS('font-size', '10px');
  await expect(page.locator('body > p#note')).toHaveCSS('color', 'rgb(255, 0, 255)');
  expect(await response!.text()).toContain('shadowrootmode="open"');
  await expect(page.locator(root)).toHaveCount(2);
  await expect(page.locator(root).first()).toBeVisible();
  const red = page.locator(root).first().locator('[data-mark-type="color"]');
  await expect(red).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(red).toHaveCSS('font-size', '16px');
  await expect(page.locator(root).first()).toHaveCSS('line-height', '26.4px');
  await expect(page.locator(root).first()).toHaveCSS('text-transform', 'none');
  await expect(page.locator(root).first()).toHaveCSS('letter-spacing', 'normal');
  await expect(page.locator(root).first()).toHaveCSS('direction', 'ltr');
  await expect(page.locator(root).first().locator('a').last()).toHaveAttribute('href', 'http://127.0.0.1:4177/cms/nested/clip.mp4');
  await expect(page.locator('iframe,video,audio,[contenteditable],[role="toolbar"]')).toHaveCount(0);
  expect(requests.filter(url => /\.wasm|\.js(?:\?|$)|clip\.mp4/.test(url))).toEqual([]);
  await page.screenshot({ path: info.outputPath('static-mobile.png'), fullPage: true });
  await context.close();
});

test('template substitution preserves literal article text inside both shadow roots', async ({ browser, request, baseURL }) => {
  const text = "$' {{STYLESHEET}} {{CONTENT}} $$ $& $`";
  const html = `<div class="wasme-content" data-node-type="doc"><p data-node-type="paragraph">${text.replaceAll('&', '&amp;')}</p></div>`;
  const saved = await request.post('api/content', { data: { html } });
  expect(saved.status()).toBe(201);
  const { id } = await saved.json();
  for (const mode of ['static', 'dynamic']) {
    const context = await browser.newContext({ javaScriptEnabled: mode === 'dynamic' });
    try {
      const page = await context.newPage();
      await page.goto(`${baseURL}${mode}?id=${id}`);
      if (mode === 'dynamic') await expect(page.locator('#status')).toHaveText('Ready');
      await expect(page.locator(root)).toHaveCount(2);
      await expect(page.locator(root).locator(':scope > p')).toHaveText([text, text]);
      await expect(page.locator(root).first()).toHaveCSS('font-size', '16px');
      await expect(page.locator('.wasme-host link[rel="stylesheet"]')).toHaveCount(2);
      await expect(page.locator('.wasme-host link[rel="stylesheet"]').first()).toHaveAttribute('href', '/cms/nested/sdk/wasme-style.css');
    } finally { await context.close(); }
  }
});

test('dynamic mount owns only its host, resolves readiness and isolates link targets and media consent', async ({ page }) => {
  const media: string[] = [], forbidden: string[] = [];
  page.on('request', request => { if (request.url().endsWith('clip.mp4')) media.push(request.url()); if (/\.wasm|wasm_editor|editor\.js|view\.js/.test(request.url())) forbidden.push(request.url()); });
  await page.route('**/clip.mp4', route => route.fulfill({ contentType: 'video/mp4', path: fileURLToPath(new URL('../../examples/acceptance/public/fixtures/clip.mp4', import.meta.url)) }));
  await page.goto('dynamic'); await expect(page.locator('#status')).toHaveText('Ready');
  expect(media).toEqual([]); expect(forbidden).toEqual([]);
  const first = page.locator('.wasme-host').first(), second = page.locator('.wasme-host').last();
  await expect(first.locator('[data-mark-type="color"]')).toHaveCSS('color', 'rgb(255, 0, 0)');
  const hash = await page.evaluate(() => location.hash);
  await second.getByRole('link', { name: 'Ghi chú', exact: true }).click();
  expect(await page.evaluate(() => {
    const hosts = document.querySelectorAll('.wasme-host');
    return { hash: location.hash, firstActive: hosts[0]!.shadowRoot!.activeElement?.id ?? null, secondActive: hosts[1]!.shadowRoot!.activeElement?.id ?? null, lightActive: document.activeElement?.id };
  })).toEqual({ hash, firstActive: null, secondActive: 'note', lightActive: '' });
  const loading = page.waitForRequest('**/clip.mp4');
  await first.getByRole('button', { name: 'Load media', exact: true }).click();
  await loading;
  await expect(first.locator('video')).toHaveCount(1); await expect(second.locator('video')).toHaveCount(0);
  expect(media.length).toBeGreaterThan(0);
  expect(new Set(media)).toEqual(new Set([new URL('clip.mp4', page.url()).href]));
  const cleanup = await page.evaluate(() => {
    const root = window.contentFixture.mounts[0]!.host.shadowRoot!, oldPlayer = root.querySelector('video')!;
    const cleanup = window.contentFixture.enhanceContentMedia(root, { baseURL: location.href, allowedOrigins: [] });
    const removedOldPlayer = !oldPlayer.isConnected && !oldPlayer.hasAttribute('src');
    root.querySelector<HTMLButtonElement>('button')!.click();
    const newPlayer = root.querySelector('video')!;
    cleanup(); cleanup();
    const button = root.querySelector<HTMLButtonElement>('button')!;
    return { removedOldPlayer, removedNewPlayer: !newPlayer.isConnected && !newPlayer.hasAttribute('src'), playerCount: root.querySelectorAll('video').length, disabled: button.disabled, hidden: button.hidden };
  });
  expect(cleanup).toEqual({ removedOldPlayer: true, removedNewPlayer: true, playerCount: 0, disabled: true, hidden: false });
  await page.evaluate(() => { window.contentFixture.mounts[0]!.destroy(); window.contentFixture.mounts[0]!.destroy(); });
  await expect(page.locator('.wasme-host')).toHaveCount(1); await expect(second.locator('video')).toHaveCount(0);
  await page.evaluate(() => { window.contentFixture.destroy(); window.contentFixture.destroy(); });
  await expect(page.locator('.wasme-host')).toHaveCount(0);
});

test('CSS error and destroy while loading settle ready as Result values', async ({ page }) => {
  await page.goto('dynamic?missing-css'); await expect(page.locator('#status')).toHaveText('CSS_LOAD_FAILED');
  await page.goto('dynamic'); await expect(page.locator('#status')).toHaveText('Ready');
  await page.route('**/waiting.css', route => route.abort());
  const result = await page.evaluate(async () => {
    const fragment = document.createDocumentFragment(), paragraph = document.createElement('p'); paragraph.textContent = 'Owned'; fragment.append(paragraph);
    const existing = window.contentFixture.mounts.length;
    const mounted = window.contentFixture.mountContent({ element: document.body, content: fragment, stylesheetUrl: './waiting.css' });
    mounted.destroy(); mounted.destroy(); return { result: await mounted.ready, connected: mounted.host.isConnected, remaining: window.contentFixture.mounts.length, existing };
  });
  expect(result.result.ok).toBe(false); if (!result.result.ok) expect(result.result.error.code).toBe('DESTROYED');
  expect(result.connected).toBe(false); expect(result.remaining).toBe(result.existing);
});

test('CSS readiness waits for the stylesheet load event', async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/sdk/wasme-style.css', async route => { await gate; await route.continue(); });
  await page.goto('dynamic', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(root)).toHaveCount(2); await expect(page.locator('#status')).toHaveText('Loading');
  release(); await expect(page.locator('#status')).toHaveText('Ready');
});

test('server rejects publisher bypass and tampered persistence rather than serving raw HTML', async ({ request }) => {
  const invalid = [
    '<script>alert(1)</script>', '<img src="/pixel" onerror="alert(1)">', '<slot></slot>', '<style>p{color:red}</style>', '<link rel="stylesheet" href="/evil.css">',
    '<p data-node-type="paragraph" style="position:fixed">bad</p>', '<p data-node-type="paragraph"><a data-mark-type="link" href="javascript:alert(1)">bad</a></p>',
    '<figure data-node-type="media" data-media-src="https://evil.example/movie" data-media-type="video"></figure>',
  ];
  for (const content of invalid) {
    const html = `<div class="wasme-content" data-node-type="doc">${content}</div>`;
    const rejected = await request.post('api/content', { data: { html, policy: { media_origins: ['https://evil.example'] } } });
    expect(rejected.status(), html).toBe(400);
    const tampered = await request.post('api/raw', { data: { html } }), { id } = await tampered.json();
    expect((await request.get(`static?id=${id}`)).status(), html).toBe(400);
    expect((await request.get(`api/content?id=${id}`)).status(), html).toBe(400);
  }
  const breakout = await request.post('api/content', { data: { html: '</template><div class="wasme-content" data-node-type="doc"><p data-node-type="paragraph">&lt;/template&gt;</p></div>' } });
  if (breakout.ok()) { const body = await breakout.json(); expect(body.html).not.toContain('</template>'); }
  else expect(breakout.status()).toBe(400);
});

test('negative CSP controls expose lost semantic color and stylesheet rather than claiming parity', async ({ page }) => {
  await page.goto('static?block-style');
  await expect(page.locator(root).first()).toHaveCSS('font-size', '16px');
  await expect(page.locator(root).first().locator('[data-mark-type="color"]')).not.toHaveCSS('color', 'rgb(255, 0, 0)');
  await page.goto('dynamic?block-css'); await expect(page.locator('#status')).toHaveText('CSS_LOAD_FAILED');
});

test('package content graph reaches no editor Renderer or Wasm modules', async () => {
  const path = fileURLToPath(new URL('../../tests/artifacts/package-build.json', import.meta.url));
  const build = JSON.parse(await readFile(path, 'utf8'));
  const visited = new Set<string>();
  const visit = (name: string) => { if (visited.has(name)) return; visited.add(name); const chunk = build.chunks.find((chunk: { file: string }) => chunk.file === name); expect(chunk, name).toBeTruthy(); for (const dependency of chunk.imports) visit(dependency); };
  visit('content.js');
  const modules: string[] = build.chunks.filter((chunk: { file: string }) => visited.has(chunk.file)).flatMap((chunk: { modules: string[] }) => chunk.modules);
  expect(modules).toContain('src/browser/src/content/mount.ts');
  expect(modules.filter(path => /(?:^|\/)wasm\/|browser\/src\/(?:editor|content-view)\.ts|browser\/src\/view\//.test(path))).toEqual([]);
  expect([...visited].sort()).toEqual(build.contentGraph.chunks);
});
