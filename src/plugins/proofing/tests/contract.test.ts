import { describe, expect, it } from 'vitest';
import { success } from '../../../browser/src/api/types';
import type { Result } from '../../../browser/src/api/types';
import { proofing, proofingInput, reportValid } from '../src/index';
import type { ProofingContext, ProofingInput, ProofingReport } from '../src/index';
import { pending, syntheticEditor } from '../../import/tests/synthetic';

const report: ProofingReport = { revision: 0, annotations: [{ id: 'spelling-1', range: 0, from: 0, to: 4, text: 'wrng', message: 'Spelling', kind: 'spelling', suggestions: ['wrong'] }] };
describe('synthetic non-AI proofing boundary, not real language service evidence', () => {
  it('sends configured plaintext/ranges/lang only on explicit check and applies one approved transaction', async () => {
    let input: ProofingInput | undefined;
    const plugin = proofing({ check: async value => { input = value; return success(report); } }), fixture = syntheticEditor(plugin);
    expect(input).toBeUndefined(); expect((await plugin.check('en')).ok).toBe(true);
    expect(input).toEqual({ revision: 0, text: 'wrng 😀', language: 'en', ranges: [{ path: [0, 0], start: 0, end: 7, language: 'vi' }] });
    expect(fixture.transactions).toHaveLength(0); expect(plugin.apply('spelling-1', 'unapproved').ok).toBe(false);
    expect(plugin.apply('spelling-1', 'wrong').ok).toBe(true);
    expect(fixture.transactions).toEqual([{ version: 1, revision: 0, kind: 'command', timestampMs: expect.any(Number), selection: null, steps: [{ type: 'replaceText', path: [0, 0], from: 0, to: 4, insert: 'wrong' }] }]); fixture.destroy();
  });
  it('validates current revision, original text and UTF-16 boundaries', () => {
    const input: ProofingInput = { revision: 0, text: 'wrng 😀', language: 'en', ranges: [{ path: [0, 0], start: 0, end: 7, language: 'en' }] };
    expect(reportValid(report, input)).toBe(true);
    expect(reportValid({ ...report, revision: 1 }, input)).toBe(false);
    expect(reportValid({ ...report, annotations: [{ ...report.annotations[0], from: 5, to: 6, text: '\ud83d' }] }, input)).toBe(false);
    expect(reportValid({ ...report, annotations: [{ ...report.annotations[0], text: 'other' }] }, input)).toBe(false);
    expect(reportValid({ ...report, annotations: [report.annotations[0], report.annotations[0]] }, input)).toBe(false);
  });
  it('cancels noncooperative checks on document change and destruction', async () => {
    const deferred = pending<Result<ProofingReport>>(); let context!: ProofingContext;
    const plugin = proofing({ check: (_input, value) => { context = value; return deferred.promise; } }), fixture = syntheticEditor(plugin);
    const result = plugin.check('en'); fixture.change();
    expect(await result).toMatchObject({ ok: false, error: { code: 'PROOFING_STALE' } }); expect(context.signal.aborted).toBe(true);
    deferred.resolve(success(report)); await Promise.resolve(); expect(plugin.apply('spelling-1', 'wrong').ok).toBe(false); fixture.destroy();
    const second = proofing({ check: () => pending<Result<ProofingReport>>().promise }), other = syntheticEditor(second), destroyed = second.check('en'); other.destroy();
    expect(await destroyed).toMatchObject({ ok: false, error: { code: 'PROOFING_DESTROYED' } });
  });
  it('invalidates suggestions when only the wire revision changes and rejects exceptions safely', async () => {
    const plugin = proofing({ check: async () => success(report) }), fixture = syntheticEditor(plugin);
    await plugin.check('en'); fixture.selectionChange(); expect(plugin.apply('spelling-1', 'wrong')).toMatchObject({ ok: false, error: { code: 'PROOFING_STALE' } });
    expect(proofingInput(fixture.records, 2, 'en').revision).toBe(2); fixture.destroy();
    const rejected = proofing({ check: async () => { throw new Error('private detail'); } }), rejectedFixture = syntheticEditor(rejected);
    expect(await rejected.check('en')).toMatchObject({ ok: false, error: { code: 'PROOFING_ADAPTER_FAILED' } }); rejectedFixture.destroy();
  });
});

it('keeps the captured proofing range separate from a host-mutated request', async () => {
  const plugin = proofing({ check: async input => {
    const range = input.ranges[0]!;
    Object.assign(range, { path: [9, 9] });
    return success(report);
  } }), fixture = syntheticEditor(plugin);
  expect((await plugin.check('en')).ok).toBe(true);
  expect(plugin.apply('spelling-1', 'wrong').ok).toBe(true);
  expect(fixture.transactions[0]?.steps[0]).toMatchObject({ path: [0, 0] });
  fixture.destroy();
});
