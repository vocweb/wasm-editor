import { describe, expect, it } from 'vitest';
import { success, failure } from '../../../browser/src/api/types';
import type { Result } from '../../../browser/src/api/types';
import { convertedValid, documentImport } from '../src/index';
import type { ConvertedDocument, ImportContext } from '../src/index';
import { pending, syntheticEditor } from './synthetic';

const input = { file: new Blob(['synthetic package']), name: 'synthetic.docx', format: 'docx' as const };
const converted: ConvertedDocument = { html: '<p>Converted synthetic document</p>', assets: [] };
describe('synthetic Office host boundary, not real converter evidence', () => {
  it('calls only after a mounted explicit import, preserves Blob identity and diagnostics, commits one operation', async () => {
    let calls = 0;
    const plugin = documentImport({ convert: async received => { calls++; expect(received.file).toBe(input.file); return success(converted, [{ code: 'STYLE_LOSS', message: 'Unsupported style' }]); } });
    expect(calls).toBe(0);
    expect((await plugin.importFile(input)).ok).toBe(false);
    const fixture = syntheticEditor(plugin); expect(calls).toBe(0);
    const result = await plugin.importFile(input);
    expect(result.ok && result.diagnostics[0]?.code).toBe('STYLE_LOSS');
    expect(fixture.operations).toEqual([{ steps: [], content: { text: converted.html, format: 'html' } }]);
    fixture.destroy();
  });
  it('immediately settles cancel and destroy, consumes late responses without mutation', async () => {
    const deferred = pending<Result<ConvertedDocument>>(); let context!: ImportContext;
    const plugin = documentImport({ convert: (_input, value) => { context = value; return deferred.promise; } });
    const fixture = syntheticEditor(plugin), result = plugin.importFile(input); plugin.cancel();
    expect(await result).toMatchObject({ ok: false, error: { code: 'IMPORT_CANCELLED' } }); expect(context.signal.aborted).toBe(true);
    deferred.resolve(success(converted)); await Promise.resolve(); expect(fixture.operations).toHaveLength(0);
    const never = pending<Result<ConvertedDocument>>();
    const second = documentImport({ convert: () => never.promise }), other = syntheticEditor(second), destroyed = second.importFile(input); other.destroy();
    expect(await destroyed).toMatchObject({ ok: false, error: { code: 'IMPORT_DESTROYED' } }); fixture.destroy();
  });
  it('rejects changed document generations and changed wire revisions', async () => {
    for (const generation of [true, false]) {
      const deferred = pending<Result<ConvertedDocument>>(); const plugin = documentImport({ convert: () => deferred.promise }), fixture = syntheticEditor(plugin);
      const result = plugin.importFile(input); if (generation) fixture.change(); else fixture.selectionChange(); deferred.resolve(success(converted));
      expect(await result).toMatchObject({ ok: false, error: { code: 'IMPORT_STALE' } }); expect(fixture.operations).toHaveLength(0); fixture.destroy();
    }
  });
  it('handles host rejection, denial, malformed output, invalid progress and already-aborted signals', async () => {
    const plugin = documentImport({ convert: async () => { throw new Error('private detail'); } }), fixture = syntheticEditor(plugin);
    expect(await plugin.importFile(input)).toMatchObject({ ok: false, error: { code: 'IMPORT_ADAPTER_FAILED' } }); fixture.destroy();
    const invalid = documentImport({ convert: async (_input, context) => { context.progress({ loaded: -1 }); return success(converted); } }), invalidFixture = syntheticEditor(invalid);
    expect(await invalid.importFile(input)).toMatchObject({ ok: false, error: { code: 'IMPORT_INVALID_PROGRESS' } }); invalidFixture.destroy();
    const denied = documentImport({ convert: async () => failure('HOST_UNSAFE_ARCHIVE') }), deniedFixture = syntheticEditor(denied);
    expect(await denied.importFile(input)).toMatchObject({ ok: false, error: { code: 'HOST_UNSAFE_ARCHIVE' } });
    expect(await denied.importFile(input, { signal: AbortSignal.abort() })).toMatchObject({ ok: false, error: { code: 'IMPORT_CANCELLED' } }); deniedFixture.destroy();
    expect(convertedValid({ html: 1, assets: [] })).toBe(false);
  });
  it('requires stable embedded asset identifiers and URLs rather than blobs or credential URLs', () => {
    const asset = { id: 'ảnh.1', name: 'Image', mimeType: 'image/png', size: 2, url: 'https://assets.example.test/a.png' };
    expect(convertedValid({ html: '', assets: [asset] })).toBe(true);
    for (const url of ['blob:abc', 'data:image/png;base64,AA', 'https://assets.example.test/a.png?token=secret', 'https://secret@assets.example.test/a.png']) expect(convertedValid({ html: '', assets: [{ ...asset, url }] })).toBe(false);
    expect(convertedValid({ html: '', assets: [asset, asset] })).toBe(false);
  });
});
