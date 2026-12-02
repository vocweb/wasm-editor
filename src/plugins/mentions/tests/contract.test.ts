import { describe, expect, it } from 'vitest';
import { success } from '../../../browser/src/api/types';
import type { Result } from '../../../browser/src/api/types';
import { mentions, mentionsValid } from '../src/index';
import type { Mention, MentionContext } from '../src/index';
import { pending, syntheticEditor } from '../../import/tests/synthetic';

const values: readonly Mention[] = [{ id: 'object.1', label: 'A <B> & "C"' }];
describe('synthetic object source boundary, not real host identity evidence', () => {
  it('does not query on setup and inserts selected stable identity as escaped finite mention HTML', async () => {
    let calls = 0;
    const plugin = mentions({ query: async query => { calls++; expect(query).toEqual({ text: 'A', limit: 50 }); return success(values); } }), fixture = syntheticEditor(plugin);
    expect(calls).toBe(0); expect((await plugin.query('A')).ok).toBe(true); expect((await plugin.select('unknown')).ok).toBe(false);
    expect((await plugin.select('object.1')).ok).toBe(true);
    expect(fixture.operations).toEqual([{ steps: [], content: { format: 'html', text: '<span data-node-type="mention" data-mention-id="object.1" data-mention-label="A &lt;B&gt; &amp; &quot;C&quot;">@A &lt;B&gt; &amp; &quot;C&quot;</span>' } }]); fixture.destroy();
  });
  it('validates bounded IDs, label bytes, duplicate identities and result limits', () => {
    expect(mentionsValid(values)).toBe(true); expect(mentionsValid([{ id: 'đối.tượng', label: 'Tên' }])).toBe(true);
    expect(mentionsValid([...values, ...values])).toBe(false);
    expect(mentionsValid([{ id: 'bad id', label: 'Name' }])).toBe(false);
    expect(mentionsValid([{ id: 'a', label: '😀'.repeat(1025) }])).toBe(false);
    expect(mentionsValid(Array.from({ length: 51 }, (_, index) => ({ id: String(index), label: 'Name' })))).toBe(false);
  });
  it('settles cancel and destroy before a noncooperative source returns', async () => {
    const deferred = pending<Result<readonly Mention[]>>(); let context!: MentionContext;
    const plugin = mentions({ query: (_query, value) => { context = value; return deferred.promise; } }), fixture = syntheticEditor(plugin);
    const result = plugin.query('A'); plugin.cancel();
    expect(await result).toMatchObject({ ok: false, error: { code: 'MENTION_CANCELLED' } }); expect(context.signal.aborted).toBe(true);
    deferred.resolve(success(values)); await Promise.resolve(); expect((await plugin.select('object.1')).ok).toBe(false); fixture.destroy();
    const other = mentions({ query: () => pending<Result<readonly Mention[]>>().promise }), otherFixture = syntheticEditor(other), destroyed = other.query('A'); otherFixture.destroy();
    expect(await destroyed).toMatchObject({ ok: false, error: { code: 'MENTION_DESTROYED' } });
  });
  it('rejects stale document and wire revisions and consumes source exceptions', async () => {
    const plugin = mentions({ query: async () => success(values) }), fixture = syntheticEditor(plugin);
    await plugin.query('A'); fixture.selectionChange(); expect(await plugin.select('object.1')).toMatchObject({ ok: false, error: { code: 'MENTION_STALE' } });
    await plugin.query('A'); fixture.change(); expect((await plugin.select('object.1')).ok).toBe(false); expect(fixture.operations).toHaveLength(0); fixture.destroy();
    const rejected = mentions({ query: async () => { throw new Error('private detail'); } }), rejectedFixture = syntheticEditor(rejected);
    expect(await rejected.query('A')).toMatchObject({ ok: false, error: { code: 'MENTION_SOURCE_FAILED' } }); rejectedFixture.destroy();
  });
});
