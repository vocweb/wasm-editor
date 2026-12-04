import { expect, test, type Page } from '@playwright/test';
import { installEditorDom } from '../helpers/editor-dom';
import { fileURLToPath } from 'node:url';
import type * as MediaPlugin from '../../plugins/media/src/index';
import type * as WasmModule from '../../wasm/pkg/wasm_editor.js';
import type { Schema } from '../../browser/src/api/types';
import { revealTool } from '../helpers/toolbar';

test.beforeEach(async ({ page }) => { await installEditorDom(page); });

async function open(page: Page, html = '<p>Before</p>') {
  await page.goto(`/?html=${encodeURIComponent(html)}`);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
}
async function tool(page: Page, name: string, value?: string) {
  const button = page.getByRole('toolbar').locator(`button[data-command="${name}"]`);
  await revealTool(button);
  await button.click();
  if (value !== undefined) {
    const dialog = page.getByRole('dialog');
    if (await dialog.getByRole('combobox').count()) await dialog.getByRole('combobox').selectOption(value);
    else await dialog.getByRole('textbox').fill(value);
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  }
}
async function html(page: Page) { return page.evaluate(() => { const result = window.acceptance.editor.getHTML(); if (!result.ok) throw new Error(result.error.code); return result.value.content; }); }

test('basic block image alt caption link resize and inline conversion preserve export and Undo', async ({ page }) => {
  await open(page);
  const surface = page.getByRole('textbox');
  await surface.click();
  await tool(page, 'insertImage', '/fixtures/pixel.png');
  const image = surface.locator('img');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveJSProperty('complete', true);
  await image.click();
  await tool(page, 'imageAlt', 'A small illustration');
  await tool(page, 'imageCaption', 'Illustration caption');
  await tool(page, 'imageLink', 'https://example.org/read');
  await tool(page, 'imageLinkTarget', '_blank');
  await tool(page, 'imageWidth', '80');
  await expect(image).toHaveAttribute('width', '80');
  await expect(image).toHaveAttribute('alt', 'A small illustration');
  await expect(surface.locator('figcaption')).toHaveText('Illustration caption');
  await expect(image.locator('..')).toHaveAttribute('rel', 'noopener noreferrer');
  const content = await html(page);
  expect(content).toContain('<figure'); expect(content).toContain('<figcaption>Illustration caption</figcaption>');
  await page.getByRole('button', { name: 'Update reading view' }).click();
  await expect(page.getByRole('article').locator('img')).toHaveAttribute('alt', 'A small illustration');
  await expect(page.getByRole('article').locator('figcaption')).toHaveText('Illustration caption');
  await tool(page, 'imageInline');
  await expect(surface.locator('figure')).toHaveCount(0);
  expect(await html(page)).toContain('Illustration caption');
  await tool(page, 'undo');
  expect(await html(page)).toBe(content);
  await image.click(); await tool(page, 'removeImage');
  await expect(surface.locator('img')).toHaveCount(0);
  await tool(page, 'undo'); expect(await html(page)).toBe(content);
});

test('basic inline image insertion keeps text and supports block conversion', async ({ page }) => {
  await open(page, '<p>AB</p>');
  await page.evaluate(() => {
    window.acceptance.editor.surface.focus();
    const text = document.createTreeWalker(window.acceptance.editor.surface, NodeFilter.SHOW_TEXT).nextNode()!;
    window.editorDom.selection(window.acceptance.editor.surface)!.setBaseAndExtent(text, 1, text, 1);
  });
  await tool(page, 'insertInlineImage', '/fixtures/pixel.png');
  await page.keyboard.type('X');
  expect(await html(page)).toContain('XB');
  const image = page.getByRole('textbox').locator('img'); await image.click();
  await tool(page, 'imageBlock');
  await expect(page.getByRole('textbox').locator('figure img')).toHaveCount(1);
  expect(await html(page)).toContain('XB');
});

test('basic image URL policy rejects a forbidden source before document mutation', async ({ page }) => {
  await open(page); const before = await html(page);
  await page.getByRole('textbox').click();
  await tool(page, 'insertImage', 'javascript:alert(1)');
  await expect(page.getByRole('dialog').getByRole('alert')).not.toBeEmpty();
  expect(await html(page)).toBe(before);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('textbox').locator('img')).toHaveCount(0);
});

test('basic audio loads only on explicit activation in editor and reading view', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/fixtures/tone.wav')) requests.push(request.url()); });
  await open(page); await page.getByRole('textbox').click();
  await tool(page, 'insertAudio', '/fixtures/tone.wav');
  const surface = page.getByRole('textbox');
  await expect(surface.getByRole('button', { name: 'Load media' })).toBeVisible();
  await expect(surface.locator('audio,video,iframe')).toHaveCount(0);
  await page.getByRole('button', { name: 'Update reading view' }).click();
  const viewer = page.getByRole('article');
  await expect(viewer.getByRole('button', { name: 'Load media' })).toBeVisible();
  expect(requests).toEqual([]);
  const exported = await html(page);
  expect(exported).toContain('data-media-src'); expect(exported).not.toContain('<audio');
  await surface.getByRole('button', { name: 'Load media' }).click();
  await expect(surface.locator('audio')).toHaveJSProperty('duration', 0.1);
  await expect(surface.getByRole('status')).toHaveText('Media ready.');
  expect(requests.length).toBeGreaterThan(0);
  await expect(viewer.locator('audio')).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Load media' }).click();
  await expect(viewer.locator('audio')).toHaveJSProperty('duration', 0.1);
  expect(await html(page)).toBe(exported);
  await page.evaluate(content => window.acceptance.editor.setHTML(content), exported);
  await expect(surface.locator('audio')).toHaveCount(0);
  await expect(surface.getByRole('button', { name: 'Load media' })).toBeVisible();
});

test('basic optional integrations are absent from the default editor', async ({ page, baseURL }) => {
  const external: string[] = [];
  page.on('request', request => { if (new URL(request.url()).origin !== new URL(baseURL!).origin) external.push(request.url()); });
  await open(page);
  await expect(page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true })).toHaveCount(0);
  await expect(page.getByRole('toolbar').locator('[data-command="insertEmbed"]')).toBeDisabled();
  expect(external).toEqual([]);
});

test('basic video uses a real local file only after loading and can play to completion', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/fixtures/clip.mp4')) requests.push(request.url()); });
  await open(page); await page.getByRole('textbox').click();
  await tool(page, 'insertVideo', '/fixtures/clip.mp4');
  const surface = page.getByRole('textbox');
  await expect(surface.locator('video')).toHaveCount(0); expect(requests).toEqual([]);
  await surface.getByRole('button', { name: 'Load media' }).click();
  const video = surface.locator('video');
  await expect(video).toHaveJSProperty('videoWidth', 64);
  await expect(video).toHaveJSProperty('duration', 0.2);
  await video.evaluate(element => { if (!(element instanceof HTMLMediaElement)) throw new Error('Expected a media element'); return element.play(); });
  await expect(video).toHaveJSProperty('ended', true);
  expect(requests.length).toBeGreaterThan(0);
});

test('basic configured embed stays inert until activation and uses a sandboxed real frame', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/fixtures/embed.html')) requests.push(request.url()); });
  await open(page);
  await page.evaluate(async ({ mediaURL, wasmURL }) => {
    const { media } = await import(mediaURL) as typeof MediaPlugin;
    const { CoreHandle, default: initialize } = await import(wasmURL) as typeof WasmModule;
    await initialize();
    const core = new CoreHandle('', '');
    let schema: Schema;
    try { schema = JSON.parse(core.getSchema()) as Schema; } finally { core.destroy(); core.free(); }
    const configured = { ...schema, policy: { ...schema.policy, base_url: location.origin + '/' } };
    const plugin = () => media({ providers: [{ id: 'local-audio', origin: location.origin, embedURL: source => source }] });
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>Embed below</p>', schema: JSON.stringify(configured), plugins: [plugin()], label: 'Document editor' });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  }, { mediaURL: `/@fs${fileURLToPath(new URL('../../plugins/media/src/index.ts', import.meta.url))}`, wasmURL: `/@fs${fileURLToPath(new URL('../../wasm/pkg/wasm_editor.js', import.meta.url))}` });
  await page.getByRole('textbox').click(); await tool(page, 'insertEmbed', '/fixtures/embed.html');
  const surface = page.getByRole('textbox');
  await expect(surface.locator('iframe')).toHaveCount(0); expect(requests).toEqual([]);
  await surface.getByRole('button', { name: 'Load media' }).click();
  await expect(surface.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-presentation');
  await expect(surface.locator('iframe')).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(page.frameLocator('[role="textbox"] iframe').locator('audio')).toHaveAttribute('controls', '');
  expect(requests.length).toBeGreaterThan(0);
});
