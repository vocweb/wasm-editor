import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { Result } from '../../../browser/src/api/types';
import type * as ImportModule from '../src/index';
import type * as ProofingModule from '../../proofing/src/index';
import type * as MentionsModule from '../../mentions/src/index';
import { revealTool } from '../../../tests/helpers/toolbar';

declare global {
  interface Window {
    hostServicesBoundary: {
      importer: ImportModule.DocumentImport; checker: ProofingModule.Proofing; picker: MentionsModule.Mentions;
      calls: { documents: number; language: number; mentions: number };
      pending: boolean; signal?: AbortSignal; resolve?: (value: Result<ImportModule.ConvertedDocument>) => void;
    };
  }
}
async function openSyntheticBoundary(page: Page) {
  await page.goto('/?html=%3Cp%3Ewrng%3C%2Fp%3E');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import Office file', exact: true, includeHidden: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check spelling and grammar', exact: true, includeHidden: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find object', exact: true, includeHidden: true })).toHaveCount(0);
  await page.evaluate(async urls => {
    // Node の import はページで実行されないため、ブラウザ境界でモジュールを読み込む。
    // Import của Node không chạy trong trang nên cần nạp module tại ranh giới browser.
    const { documentImport } = await import(urls.documents) as typeof ImportModule;
    const { proofing } = await import(urls.language) as typeof ProofingModule;
    const { mentions } = await import(urls.mentions) as typeof MentionsModule;
    const ok = <T>(value: T): Result<T> => ({ ok: true, value, diagnostics: [] });
    const calls = { documents: 0, language: 0, mentions: 0 };
    const importer = documentImport({ convert: async (input, context) => {
      calls.documents++;
      if (!(input.file instanceof Blob) || await input.file.text() !== 'synthetic office bytes') throw new Error('Synthetic input was not forwarded');
      if (window.hostServicesBoundary.pending) {
        window.hostServicesBoundary.signal = context.signal;
        return new Promise(resolve => { window.hostServicesBoundary.resolve = resolve; });
      }
      return ok({ html: '<p>Office</p>', assets: [] });
    } });
    const checker = proofing({ check: async input => {
      calls.language++;
      const index = input.ranges.findIndex(range => input.text.slice(range.start, range.end).includes('wrng'));
      return ok({ revision: input.revision, annotations: index < 0 ? [] : [{ id: 'synthetic-spelling', range: index, from: 0, to: 4, text: 'wrng', message: 'Synthetic spelling suggestion', kind: 'spelling', suggestions: ['wrong'] }] });
    } });
    const picker = mentions({ query: async () => { calls.mentions++; return ok([{ id: 'object.1', label: 'Object <one>' }]); } });
    window.hostServicesBoundary = { importer, checker, picker, calls, pending: false };
    window.acceptance.editor.destroy();
    const result = await window.acceptance.createEditor({ element: document.querySelector<HTMLElement>('#editor')!, html: '<p>wrng</p>', label: 'Document editor', plugins: [importer, checker, picker] });
    if (!result.ok) throw new Error(result.error.code);
    window.acceptance.editor = result.value;
  }, {
    documents: `/@fs${fileURLToPath(new URL('../src/index.ts', import.meta.url))}`,
    language: `/@fs${fileURLToPath(new URL('../../proofing/src/index.ts', import.meta.url))}`,
    mentions: `/@fs${fileURLToPath(new URL('../../mentions/src/index.ts', import.meta.url))}`,
  });
}

test('synthetic host UI is opt-in and performs explicit import, proofing apply and stable mention insertion with Undo', async ({ page }) => {
  await openSyntheticBoundary(page);
  expect(await page.evaluate(() => window.hostServicesBoundary.calls)).toEqual({ documents: 0, language: 0, mentions: 0 });
  await revealTool(page.getByLabel('DOCX or DOTX file', { exact: true }));
  await page.getByLabel('DOCX or DOTX file', { exact: true }).setInputFiles({ name: 'synthetic.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('synthetic office bytes') });
  await page.getByRole('button', { name: 'Import Office file', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toContainText('Office');
  expect(await page.evaluate(() => window.acceptance.editor.undo().ok)).toBe(true);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('wrng');
  const proofing = page.getByRole('button', { name: 'Check spelling and grammar', exact: true, includeHidden: true });
  await revealTool(proofing);
  await page.getByRole('button', { name: 'Check spelling and grammar', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Proofing suggestions' })).toContainText('Synthetic spelling suggestion');
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('wrng');
  await page.getByRole('button', { name: 'wrong', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('wrong');
  expect(await page.evaluate(() => window.acceptance.editor.undo().ok)).toBe(true);
  const mentions = page.getByRole('searchbox', { name: 'Find mention', includeHidden: true });
  await revealTool(mentions);
  await page.getByRole('searchbox', { name: 'Find mention' }).fill('Object');
  await page.getByRole('button', { name: 'Find object', exact: true }).click();
  await page.getByRole('button', { name: 'Object <one>', exact: true }).click();
  await expect(page.locator('[data-we-node="mention"]')).toHaveText('@Object <one>');
  const html = await page.evaluate(() => window.acceptance.editor.getHTML());
  expect(html.ok && html.value.content).toContain('data-mention-id="object.1"');
  expect(html.ok && html.value.content).toContain('Object &lt;one&gt;');
  expect(await page.evaluate(() => window.acceptance.editor.undo().ok)).toBe(true);
  await expect(page.locator('[data-we-node="mention"]')).toHaveCount(0);
});

test('synthetic noncooperative converter cannot mutate after cancellation, document reset or destroy', async ({ page }) => {
  await openSyntheticBoundary(page);
  const result = await page.evaluate(async () => {
    const boundary = window.hostServicesBoundary; boundary.pending = true;
    const promise = boundary.importer.importFile({ file: new Blob(['synthetic office bytes']), name: 'synthetic.dotx', format: 'dotx' });
    while (!boundary.resolve) await new Promise<void>(resolve => setTimeout(resolve, 0));
    boundary.importer.cancel();
    const cancelled = await promise;
    boundary.resolve({ ok: true, value: { html: '<p>Late content</p>', assets: [] }, diagnostics: [] });
    await Promise.resolve();
    return { cancelled, aborted: boundary.signal?.aborted, html: window.acceptance.editor.getHTML() };
  });
  expect(result.cancelled).toMatchObject({ ok: false, error: { code: 'IMPORT_CANCELLED' } }); expect(result.aborted).toBe(true);
  expect(result.html.ok && result.html.value.content).not.toContain('Late content');
  const stale = await page.evaluate(async () => {
    const boundary = window.hostServicesBoundary; delete boundary.resolve;
    const promise = boundary.importer.importFile({ file: new Blob(['synthetic office bytes']), name: 'synthetic.docx', format: 'docx' });
    while (!boundary.resolve) await new Promise<void>(resolve => setTimeout(resolve, 0));
    window.acceptance.editor.setHTML('<p>New document</p>'); return promise;
  });
  expect(stale).toMatchObject({ ok: false, error: { code: 'IMPORT_STALE' } });
  const destroyed = await page.evaluate(async () => {
    const boundary = window.hostServicesBoundary; delete boundary.resolve;
    const promise = boundary.importer.importFile({ file: new Blob(['synthetic office bytes']), name: 'synthetic.docx', format: 'docx' });
    while (!boundary.resolve) await new Promise<void>(resolve => setTimeout(resolve, 0));
    window.acceptance.editor.destroy(); return promise;
  });
  expect(destroyed).toMatchObject({ ok: false, error: { code: 'IMPORT_DESTROYED' } });
});

test('synthetic converted HTML is rejected for unmapped assets and sanitized by core before one import commit', async ({ page }) => {
  await openSyntheticBoundary(page);
  const invalid = await page.evaluate(async () => {
    const boundary = window.hostServicesBoundary; boundary.pending = true; Reflect.deleteProperty(boundary, 'resolve');
    const promise = boundary.importer.importFile({ file: new Blob(['synthetic office bytes']), name: 'synthetic.docx', format: 'docx' });
    while (!boundary.resolve) await new Promise<void>(resolve => setTimeout(resolve, 0));
    boundary.resolve({ ok: true, value: { html: '<p><img src="https://assets.example.test/missing.png" data-asset-id="missing"></p>', assets: [] }, diagnostics: [] });
    return promise;
  });
  expect(invalid).toMatchObject({ ok: false, error: { code: 'IMPORT_ASSET_POLICY' } });
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('wrng');
  const sanitized = await page.evaluate(async () => {
    const boundary = window.hostServicesBoundary; Reflect.deleteProperty(boundary, 'resolve');
    const promise = boundary.importer.importFile({ file: new Blob(['synthetic office bytes']), name: 'synthetic.docx', format: 'docx' });
    while (!boundary.resolve) await new Promise<void>(resolve => setTimeout(resolve, 0));
    boundary.resolve({ ok: true, value: { html: '<p>Safe<script>window.syntheticActiveContent = true</script></p>', assets: [] }, diagnostics: [] });
    return { imported: await promise, html: window.acceptance.editor.getHTML() };
  });
  expect(sanitized.imported.ok).toBe(true);
  expect(sanitized.html.ok && sanitized.html.value.content).toContain('Safe');
  expect(sanitized.html.ok && sanitized.html.value.content).not.toContain('<script');
  expect(await page.evaluate(() => window.acceptance.editor.undo().ok)).toBe(true);
  await expect(page.getByRole('textbox', { name: 'Document editor' })).toHaveText('wrng');
});
