import { describe, expect, it } from 'vitest';
import type { CommandContext, Mark, NodeRecord } from '../../../browser/src/api/types';
import { links } from '../src/index';

const text = (value: string, marks: readonly Mark[] = []): NodeRecord => ({ kind: 'text', attributes: {}, marks, text: value, children: 0 });
const paragraph: NodeRecord = { kind: 'paragraph', attributes: {}, marks: [], text: null, children: 1 };
function context(marks: readonly Mark[] = [], collapsed = false): CommandContext {
  const root: NodeRecord = { ...paragraph, kind: 'doc', children: 2 };
  const other: NodeRecord = { ...paragraph, attributes: { id: 'taken' } };
  return { revision: 0, schema: { version: 1, root: 'doc', nodes: {}, marks: {}, policy: { base_url: null, image_origins: [], media_origins: [] } },
    selection: { type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 0], offset: collapsed ? 0 : 4 } },
    nodeAt: path => path.length === 0 ? root : path.length === 1 ? path[0] === 0 ? paragraph : other : path[0] === 0 ? text('word', marks) : text('other'),
    childrenAt: path => path.length === 0 ? [paragraph, other] : [path[0] === 0 ? text('word', marks) : text('other')],
    subtree: () => [root, paragraph, text('word', marks), other, text('other')] };
}

describe('link commands', () => {
  it('applies only a link mark and leaves URL policy to the transaction boundary', () => {
    const result = links().commands!.link!.execute(context(), 'https://example.test');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.steps).toContainEqual(expect.objectContaining({ insert: [text('word', [{ kind: 'link', attributes: { href: 'https://example.test' } }])] }));
  });
  it('updates title and target without losing the URL or unrelated marks', () => {
    const marks: readonly Mark[] = [{ kind: 'strong', attributes: {} }, { kind: 'link', attributes: { href: '#destination', title: 'Before' } }];
    const result = links().commands!.linkTarget!.execute(context(marks, true), '_blank');
    expect(result.ok && result.value.storedMarks).toEqual([{ kind: 'strong', attributes: {} }, { kind: 'link', attributes: { href: '#destination', title: 'Before', target: '_blank' } }]);
    expect(links().commands!.linkTarget!.execute(context(marks), 'popup').ok).toBe(false);
    expect(links().commands!.linkTitle!.execute(context(), 'title').ok).toBe(false);
  });
  it('removes a collapsed stored link while retaining other marks', () => {
    const result = links().commands!.unlink!.execute(context([{ kind: 'code', attributes: {} }, { kind: 'link', attributes: { href: '#a' } }], true));
    expect(result.ok && result.value.storedMarks).toEqual([{ kind: 'code', attributes: {} }]);
  });
  it('clears a title without removing the URL', () => {
    const result = links().commands!.linkTitle!.execute(context([{ kind: 'link', attributes: { href: '#a', title: 'Before' } }], true), '');
    expect(result.ok && result.value.storedMarks).toEqual([{ kind: 'link', attributes: { href: '#a' } }]);
  });
  it('rejects duplicate anchors and generates an available identifier', () => {
    expect(links().commands!.anchor!.execute(context(), 'taken').ok).toBe(false);
    const result = links().commands!.anchor!.execute(context(), '');
    expect(result.ok && result.value.steps).toEqual([{ type: 'setAttributes', path: [0], attributes: { id: 'anchor-1' } }]);
  });
});
