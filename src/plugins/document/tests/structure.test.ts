import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { CoreHandle, initSync } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, CommandOperation, NodeRecord, Schema, Selection, View } from '../../../browser/src/api/types';
import { pasteClipboard, selectClipboard } from '../../../browser/src/input/clipboard-fragment';
import { documentTools } from '../src/index';
import { at, headings, readTree, walk } from '../src/model';

beforeAll(() => { initSync({ module: readFileSync(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
function harness(html: string) {
  const core = new CoreHandle('', html), plugin = documentTools(); let timestamp = 0;
  const context = (): CommandContext => {
    const view: View = JSON.parse(core.getView()), records = new Map<string, { record: NodeRecord; from: number; to: number }>(); let index = 0;
    const visit = (path: number[]) => { const from = index, record = view.document[index++]!; for (let child = 0; child < record.children; child++) visit([...path, child]); records.set(path.join('/'), { record, from, to: index }); }; visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(core.getSchema()) as Schema, nodeAt: path => records.get(path.join('/'))!.record, childrenAt: path => Array.from({ length: records.get(path.join('/'))!.record.children }, (_, child) => records.get([...path, child].join('/'))!.record), subtree: path => { const entry = records.get(path.join('/'))!; return view.document.slice(entry.from, entry.to); } };
  };
  const apply = (operation: CommandOperation) => core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: ++timestamp, steps: operation.steps, selection: operation.selection ?? null }));
  const select = (selection: Selection) => apply({ steps: [], selection });
  return { core, context, apply, plugin, select, caret(path: number[], offset: number) { select({ type: 'text', anchor: { path, offset }, head: { path, offset } }); },
    run(name: string, value?: string) { const result = plugin.commands![name]!.execute(context(), value); if (!result.ok) throw new Error(result.error.code); apply(result.value); },
    html(): string { return JSON.parse(core.getHTML()).content; }, close() { core.destroy(); core.free(); } };
}
function references(context: CommandContext) { const result: Array<{ record: NodeRecord; path: readonly number[] }> = []; walk(readTree(context.subtree([])), (node, path) => { if (node.record.kind === 'footnote_ref') result.push({ record: node.record, path }); }); return result; }

it('title is designated once, preserved in HTML/snapshot and changed with one undo', () => {
  const h = harness('<h1>Ordinary heading</h1><p>Body</p>');
  try {
    h.run('documentTitle', 'Tài liệu <safe>'); const first = h.html(); expect(first).toContain('data-node-type="document_title"'); expect(first).toContain('Tài liệu &lt;safe&gt;');
    expect(h.context().childrenAt([]).filter(record => record.kind === 'document_title')).toHaveLength(1); expect(h.context().childrenAt([])[1]?.kind).toBe('heading1');
    h.run('documentTitle', 'Revised'); h.core.undo(); expect(h.html()).toBe(first); h.core.redo(); expect(h.html()).toContain('Revised');
    const snapshot = h.core.getSnapshot(), output = h.html(); h.core.setSnapshot(snapshot); expect(h.html()).toBe(output); h.core.setHTML(output); expect(h.html()).toBe(output);
  } finally { h.close(); }
});
it('TOC builds nested standard lists, reserves dangling targets and updates only explicitly', () => {
  const h = harness('<h1 id="existing">Chapter</h1><h2>First</h2><h2>Second</h2><p><a href="#heading-1">Future anchor</a></p>');
  try {
    h.run('insertTOC'); let tree = readTree(h.context().subtree([])); const toc = tree.children[0]!;
    expect(toc.record.kind).toBe('table_of_contents'); expect(toc.children[0]!.record.kind).toBe('ordered_list'); expect(toc.children[0]!.children[0]!.children[1]!.children).toHaveLength(2);
    expect(headings(tree, false).map(entry => entry.id)).toEqual(['existing', 'heading-2', 'heading-3']);
    const beforeTOC = JSON.stringify(toc); h.apply({ steps: [{ type: 'replaceText', path: [2, 0], from: 0, to: 5, insert: 'Changed' }] });
    tree = readTree(h.context().subtree([])); expect(JSON.stringify(tree.children[0])).toBe(beforeTOC);
    h.run('updateTOC'); expect(h.html()).toContain('>Changed</a>'); expect(h.html()).toContain('id="existing"');
    const beforeNavigation = h.html(); h.run('navigateHeading', '2'); expect(h.html()).toBe(beforeNavigation); expect(h.context().selection).toEqual({ type: 'text', anchor: { path: [2, 0], offset: 0 }, head: { path: [2, 0], offset: 0 } });
  } finally { h.close(); }
});
it('footnote insert edit copy paste delete and undo preserve reciprocal IDs and numbering', () => {
  const h = harness('<p>Body</p>');
  try {
    h.caret([0, 0], 2); h.run('insertFootnote', 'First note'); let refs = references(h.context()); expect(refs).toHaveLength(1);
    const original = refs[0]!; h.select({ type: 'text', anchor: { path: original.path, offset: 0 }, head: { path: original.path, offset: 1 } });
    const copied = selectClipboard(h.context()); if (!copied.ok) throw new Error(copied.error.code);
    expect(copied.value.document.filter(record => record.kind === 'footnote_definition')).toHaveLength(1);
    h.caret([0, 2], 0); const pasted = pasteClipboard(h.context(), copied.value.document); if (!pasted.ok) throw new Error(pasted.error.code); h.apply(pasted.value);
    refs = references(h.context()); expect(refs).toHaveLength(2); expect(new Set(refs.map(ref => ref.record.attributes.id)).size).toBe(2); expect(refs.map(ref => ref.record.attributes.number)).toEqual([1, 2]);
    h.caret([...refs[1]!.path], 0); h.run('editFootnote', '<b>Plain & safe</b>'); expect(h.html()).toContain('&lt;b&gt;Plain &amp; safe&lt;/b&gt;');
    const before = h.html(); h.run('removeFootnote'); expect(references(h.context())).toHaveLength(1); expect(h.context().childrenAt([]).filter(record => record.kind === 'footnote_definition')).toHaveLength(1);
    h.core.undo(); expect(h.html()).toBe(before); h.core.redo(); expect(references(h.context()).map(ref => ref.record.attributes.number)).toEqual([1]);
    const output = h.html(); h.core.setHTML(output); expect(h.html()).toBe(output);
  } finally { h.close(); }
});
it('beforeinput deletion commands remove selected or adjacent refs and their definitions atomically', () => {
  for (const backward of [true, false]) {
    const h = harness('<p>Text</p>');
    try {
      h.caret([0, 0], 2); h.run('insertFootnote', 'Note');
      h.caret(backward ? [0, 2] : [0, 0], backward ? 0 : 2);
      const name = backward ? 'deleteFootnoteBackward' : 'deleteFootnoteForward', command = h.plugin.commands![name]!;
      expect(command.state!(h.context()).enabled).toBe(true); h.run(name); expect(references(h.context())).toHaveLength(0); expect(h.html()).not.toContain('<section'); h.core.undo(); expect(references(h.context())).toHaveLength(1);
    } finally { h.close(); }
  }
});
it('copying title becomes an ordinary heading and protected footnotes cannot be silently removed', () => {
  const h = harness('<h1 data-node-type="document_title">Title</h1><p>Body</p>');
  try {
    h.select({ type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 0], offset: 5 } });
    const copy = selectClipboard(h.context()); if (!copy.ok) throw new Error(copy.error.code); expect(copy.value.document[1]?.kind).toBe('heading1');
    h.caret([1, 0], 1); h.run('insertFootnote', 'Protected'); const ref = references(h.context())[0]!;
    h.apply({ steps: [{ type: 'setAttributes', path: ref.path, attributes: { ...ref.record.attributes, protected: true } }] });
    h.caret([...ref.path], 0); const before = h.html(); expect(() => h.run('removeFootnote')).toThrow(); expect(h.html()).toBe(before);
    expect(at(readTree(h.context().subtree([])), ref.path).record.attributes.protected).toBe(true);
  } finally { h.close(); }
});
it('empty TOC updates remain editable and code contexts reject footnotes rather than dropping them', () => {
  const h = harness('<h1>Heading</h1><p>Body</p>'), code = harness('<pre><code>const x = 1;</code></pre>');
  try {
    h.run('insertTOC'); h.apply({ steps: [{ type: 'replaceChildren', path: [], from: 1, to: 2, insert: [] }] }); h.run('updateTOC');
    expect(h.html()).toBe('<nav><p></p></nav><p>Body</p>'); const output = h.html(); h.core.setHTML(output); expect(h.html()).toBe(output);
    const command = code.plugin.commands!.insertFootnote!; expect(command.state!(code.context()).enabled).toBe(false); expect(command.execute(code.context(), 'Note').ok).toBe(false); expect(code.html()).not.toContain('footnote');
  } finally { h.close(); code.close(); }
});
