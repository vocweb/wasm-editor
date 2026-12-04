import { expect, test, type Page } from '@playwright/test';
import type { Asset, AssetAdapter, AssetContext } from '../src/contract';
import type { Result } from '../../../browser/src/api/types';
import type * as AssetPlugin from '../src/index';
import { fileURLToPath } from 'node:url';
import { revealTool } from '../../../tests/helpers/toolbar';

declare global {
  interface Window {
    assetBoundary: { context?: AssetContext; resolve?: (result: Result<Asset>) => void; aborts: number };
  }
}

// 合成ホストで UI 境界だけを検証し、実サービスの受入証拠と混同しない。
// Chỉ kiểm ranh giới UI bằng host tổng hợp, không nhầm với bằng chứng nghiệm thu dịch vụ thật.
async function openBoundary(page: Page, pendingUpload = false) {
  await page.goto('/?html=%3Cp%3EBefore%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true })).toHaveCount(0);
  await page.evaluate(async ({ pending, url }) => {
    // Node 側の静的 import ではページ内のモジュールを読み込めないため、この境界で読み込む。
    // Import tĩnh phía Node không nạp module vào trang nên cần tải tại ranh giới này.
    const { assetManager } = await import(url) as typeof AssetPlugin;
    const asset: Asset = { id: 'stable-photo', url: '/fixtures/pixel.png', name: 'Photo', mimeType: 'image/png', size: 100, width: 120, height: 80 };
    const ok = <T>(value: T): Result<T> => ({ ok: true, value, diagnostics: [] });
    window.assetBoundary = { aborts: 0 };
    const adapter: AssetAdapter = {
      list: async () => ok({ assets: [asset] }),
      search: async query => query.text === 'denied' ? { ok: false, error: { code: 'HOST_DENIED', message: 'Access denied by host' }, diagnostics: [{ code: 'HOST_PERMISSION', message: 'Contact host' }] } : ok({ assets: query.text === 'missing' ? [] : [asset] }),
      select: async () => ok(asset),
      upload: (input, context) => {
        if (!pending) return Promise.resolve(ok({ ...asset, name: input.name }));
        window.assetBoundary.context = context;
        context.signal.addEventListener('abort', () => { window.assetBoundary.aborts++; });
        context.progress({ loaded: 70, total: 100, phase: 'Uploading' });
        return new Promise(resolve => { window.assetBoundary.resolve = resolve; });
      },
      rename: async (id, name) => ok({ ...asset, id, name }),
      delete: async id => ok({ id }),
      transform: async (id, operations) => {
        const resize = operations.find(operation => operation.type === 'resize');
        return ok({ ...asset, id, name: 'Transformed photo', ...(resize?.type === 'resize' ? { width: resize.width, height: resize.height } : {}) });
      },
      variants: async () => ok([{ ...asset, id: 'small-photo', url: '/fixtures/pixel.png?width=320', name: '320w', width: 320, height: 200 }, { id: 'original-photo', url: '/fixtures/pixel.png', name: 'Original', mimeType: 'image/png', size: 100 }]),
    };
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>Before</p>', label: 'Document editor', plugins: [assetManager(adapter)] });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  }, { pending: pendingUpload, url: `/@fs${fileURLToPath(new URL('../src/index.ts', import.meta.url))}` });
  await page.getByRole('textbox', { name: 'Document editor' }).click();
  const assets = page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true });
  await revealTool(assets); await assets.click();
  await expect(page.getByRole('dialog', { name: 'Asset manager' })).toBeVisible();
}

test('opt-in asset UI browses searches transforms variants and inserts validated metadata', async ({ page }) => {
  await openBoundary(page);
  const dialog = page.getByRole('dialog', { name: 'Asset manager' });
  await dialog.getByRole('button', { name: 'Photo (image/png, 100 bytes)', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Asset name', exact: true }).fill('Renamed photo');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(dialog.getByText('Renamed photo | image/png | 100 bytes | ID: stable-photo', { exact: true })).toBeVisible();
  await dialog.getByText('Transform image', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Image transformation' }).selectOption('resize');
  const width = dialog.getByRole('spinbutton', { name: 'Width in pixels', exact: true });
  await width.focus(); await width.press('ControlOrMeta+A'); await width.press('Backspace'); await width.pressSequentially('60');
  const height = dialog.getByRole('spinbutton', { name: 'Height in pixels', exact: true });
  await height.focus(); await height.press('ControlOrMeta+A'); await height.press('Backspace'); await height.pressSequentially('40');
  await dialog.getByRole('button', { name: 'Apply transformation', exact: true }).click();
  await expect(dialog.getByRole('spinbutton', { name: 'Width in pixels', exact: true })).toHaveValue('60');
  await dialog.getByText('Responsive variants', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Create variants', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '320w (320 px)', exact: true })).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Alternative text', exact: true }).fill('A useful description');
  await dialog.getByRole('button', { name: 'Insert image', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const image = page.getByRole('textbox', { name: 'Document editor' }).locator('img');
  await expect(image).toHaveAttribute('alt', 'A useful description');
  await expect(image).toHaveAttribute('srcset', /pixel\.png\?width=320 320w/);
  const exported = await page.evaluate(() => window.acceptance.editor.getHTML());
  expect(exported.ok && exported.value.content).toContain('stable-photo');
});

test('asset search empty error and diagnostics reflect host results', async ({ page }) => {
  await openBoundary(page);
  const dialog = page.getByRole('dialog', { name: 'Asset manager' });
  await dialog.getByRole('searchbox', { name: 'Search assets' }).fill('missing');
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('No assets found.');
  await dialog.getByRole('searchbox', { name: 'Search assets' }).fill('denied');
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('HOST_DENIED');
  await expect(dialog.getByText('HOST_PERMISSION: Contact host', { exact: true })).toBeVisible();
});

test('asset delete requires explicit confirmation and does not delete on dismissal', async ({ page }) => {
  await openBoundary(page);
  const dialog = page.getByRole('dialog', { name: 'Asset manager' });
  await dialog.getByRole('button', { name: 'Photo (image/png, 100 bytes)', exact: true }).click();
  page.once('dialog', confirmation => confirmation.dismiss());
  await dialog.getByRole('button', { name: 'Delete asset', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Insert image', exact: true })).toBeEnabled();
  page.once('dialog', confirmation => confirmation.accept());
  await dialog.getByRole('button', { name: 'Delete asset', exact: true }).click();
  await expect(dialog.getByText('Asset deleted from host storage.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Insert image', exact: true })).toBeDisabled();
});

test('cancel suppresses a noncooperative upload and late progress without inserting', async ({ page }) => {
  await openBoundary(page, true);
  const dialog = page.getByRole('dialog', { name: 'Asset manager' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Upload file', exact: true }).click();
  await (await chooser).setFiles({ name: 'upload.png', mimeType: 'image/png', buffer: Buffer.from('fixture only') });
  await expect(dialog.getByRole('progressbar', { name: 'Asset task progress' })).toHaveAttribute('value', '70');
  await dialog.getByRole('button', { name: 'Cancel task', exact: true }).click();
  await page.evaluate(() => {
    window.assetBoundary.context!.progress({ loaded: 100, total: 100 });
    window.assetBoundary.resolve!({ ok: true, value: { id: 'late', name: 'Late', url: '/late.png', mimeType: 'image/png', size: 100 }, diagnostics: [] });
  });
  await expect(dialog.getByRole('status')).toContainText('Task cancelled.');
  await expect(dialog.getByRole('button', { name: 'Insert image', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.assetBoundary.aborts)).toBe(1);
  await expect(page.getByRole('textbox', { name: 'Document editor' }).locator('img')).toHaveCount(0);
});

test('document replacement blocks insertion even when revision aliases the captured value', async ({ page }) => {
  await openBoundary(page);
  const dialog = page.getByRole('dialog', { name: 'Asset manager' });
  await dialog.getByRole('button', { name: 'Photo (image/png, 100 bytes)', exact: true }).click();
  await page.evaluate(() => window.acceptance.editor.setHTML('<p>Replacement</p>'));
  await expect(dialog.getByRole('alert')).toContainText('The document changed.');
  await expect(dialog.getByRole('button', { name: 'Insert image', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('Replacement');
});

test('editor destruction aborts UI jobs and removes plugin controls', async ({ page }) => {
  await openBoundary(page, true);
  await page.getByLabel('Upload asset', { exact: true }).setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer: Buffer.from('fixture only') });
  await expect(page.getByRole('progressbar', { name: 'Asset task progress' })).toBeVisible();
  await page.evaluate(() => window.acceptance.editor.destroy());
  expect(await page.evaluate(() => window.assetBoundary.aborts)).toBe(1);
  await expect(page.getByRole('dialog', { name: 'Asset manager' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true })).toHaveCount(0);
});

test('closing the asset dialog preserves selection aborts work and respects read-only state', async ({ page }) => {
  await openBoundary(page, true);
  const captured = await page.evaluate(() => window.acceptance.editor.getSelection());
  await page.getByLabel('Upload asset', { exact: true }).setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer: Buffer.from('fixture only') });
  await page.getByRole('dialog', { name: 'Asset manager' }).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#editor .wasme-more-tools > summary')).toBeFocused();
  expect(await page.evaluate(() => window.assetBoundary.aborts)).toBe(1);
  const restored = await page.evaluate(() => window.acceptance.editor.getSelection());
  expect(restored.ok && restored.value.selection).toEqual(captured.ok && captured.value.selection);
  await page.evaluate(() => {
    window.assetBoundary.resolve!({ ok: true, value: { id: 'late', name: 'Late', url: '/late.png', mimeType: 'image/png', size: 100 }, diagnostics: [] });
    window.acceptance.editor.setReadOnly(true);
  });
  await expect(page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true })).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Asset manager' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Document editor' }).locator('img')).toHaveCount(0);
  await page.evaluate(() => window.acceptance.editor.setReadOnly(false));
  await expect(page.getByRole('button', { name: 'Assets', exact: true, includeHidden: true })).toBeEnabled();
});
