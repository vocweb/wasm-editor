import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import init, { CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, NodeRecord, Plugin, Schema, Selection, Step, View } from '../../../browser/src/api/types';
import { search, type SearchQuery } from '../src/index';

beforeAll(async () => { await init({ module_or_path: await readFile(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
const range = (from: number, to: number, path: readonly number[] = [0, 0]): Selection => ({ type: 'text', anchor: { path, offset: from }, head: { path, offset: to } });
function fixture(html: string, schema = '') {
  const handle = new CoreHandle(schema, html);
  const context = (): CommandContext => {
    const view: View = JSON.parse(handle.getView());
    const records = new Map<string, readonly NodeRecord[]>();
    let cursor = 0;
    function visit(path: readonly number[]): void {
      const start = cursor++; const record = view.document[start]!;
      for (let index = 0; index < record.children; index++) visit([...path, index]);
      records.set(path.join('/'), view.document.slice(start, cursor));
    }
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(handle.getSchema()), nodeAt: path => records.get(path.join('/'))![0]!, subtree: path => records.get(path.join('/'))!, childrenAt: path => Array.from({ length: records.get(path.join('/'))![0]!.children }, (_, index) => records.get([...path, index].join('/'))![0]!) };
  };
  function dispatch(steps: readonly Step[], selection: Selection | null = null): void {
    handle.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 1, steps, selection }));
  }
  function execute(plugin: Plugin, name: string, query?: SearchQuery) {
    const result = plugin.commands![name]!.execute(context(), query === undefined ? undefined : JSON.stringify(query));
    if (!result.ok) throw new Error(result.error.code);
    dispatch(result.value.steps, result.value.selection ?? null); return result;
  }
  return { handle, context, dispatch, execute, html: () => JSON.parse(handle.getHTML()).content as string, close: () => { handle.destroy(); handle.free(); } };
}

describe('search through real Rust transactions', () => {
  it('finds next and previous with wrapping and no document or Undo writes', () => {
    const f = fixture('<p>one two one</p>'); const plugin = search();
    try {
      const first = f.execute(plugin, 'findNext', { text: 'one' });
      expect(first.value.steps).toEqual([]); expect(f.context().selection).toEqual(range(0, 3));
      f.execute(plugin, 'findNext'); expect(f.context().selection).toEqual(range(8, 11));
      f.execute(plugin, 'findNext'); expect(f.context().selection).toEqual(range(0, 3));
      f.execute(plugin, 'findPrevious'); expect(f.context().selection).toEqual(range(8, 11));
      expect(f.html()).toBe('<p>one two one</p>'); expect(JSON.parse(f.handle.getView()).undo).toBe(0);
      expect(plugin.commands!.findNext!.readOnly).toBe(true); expect(plugin.commands!.findPrevious!.readOnly).toBe(true);
      expect(plugin.commands!.replaceAll!.readOnly).not.toBe(true);
    } finally { f.close(); }
  });

  it('finds a canonically equivalent Vietnamese match across Mark boundaries without normalizing stored bytes', () => {
    const f = fixture('<p>xx tie<strong>\u0302\u0301ng</strong> yy tiếng</p>'); const plugin = search();
    try {
      const before = f.context().childrenAt([0]).map(record => record.text);
      f.execute(plugin, 'findNext', { text: 'tiếng', matchCase: true });
      expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 3 }, head: { path: [0, 1], offset: 4 } });
      expect(f.context().childrenAt([0]).map(record => record.text)).toEqual(before);
      f.execute(plugin, 'findNext'); expect(f.context().selection).toEqual(range(4, 9, [0, 2]));
      expect(plugin.commands!.findNext!.execute(f.context(), JSON.stringify({ text: 'tieng' }))).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_FOUND' } });
    } finally { f.close(); }
  });

  it('does not concatenate paragraphs, nested blocks, or text separated by an inline atom', () => {
    const f = fixture('<p>first</p><blockquote><p>second</p></blockquote><p>ab<br>cd</p>'); const plugin = search();
    try {
      for (const text of ['firstsecond', 'first second', 'abcd']) expect(plugin.commands!.findNext!.execute(f.context(), JSON.stringify({ text }))).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_FOUND' } });
      f.execute(plugin, 'findNext', { text: 'second' }); expect(f.context().selection).toEqual(range(0, 6, [1, 0, 0]));
    } finally { f.close(); }
  });

  it('uses case and Unicode whole-word options rather than ASCII word boundaries', () => {
    const f = fixture('<p>Tiếng tiếngtiếng tiếng, TIẾNG</p>'); const plugin = search();
    try {
      f.execute(plugin, 'findNext', { text: 'tiếng', matchCase: true, wholeWord: true }); expect(f.context().selection).toEqual(range(17, 22));
      f.execute(plugin, 'findNext', { text: 'tiếng', wholeWord: true }); expect(f.context().selection).toEqual(range(24, 29));
      const state = plugin.commands!.findNext!.state!(f.context()); expect(JSON.parse(state.value!).total).toBe(3);
      f.execute(plugin, 'findNext'); expect(f.context().selection).toEqual(range(0, 5));
      f.execute(plugin, 'findNext', { text: 'tiếng', matchCase: true }); expect(f.context().selection).toEqual(range(6, 11));
    } finally { f.close(); }
  });

  it('maps locale case expansion and UTF-16 offsets without splitting a grapheme', () => {
    const f = fixture('<p lang="tr">😀 I ı İ i</p><p lang="en">İ</p>'); const plugin = search();
    try {
      f.execute(plugin, 'findNext', { text: 'ı', wholeWord: true }); expect(f.context().selection).toEqual(range(3, 4));
      f.execute(plugin, 'findNext'); expect(f.context().selection).toEqual(range(5, 6));
      f.execute(plugin, 'findNext', { text: 'i\u0307', matchCase: false }); expect(f.context().selection).toEqual(range(0, 1, [1, 0]));
      f.execute(plugin, 'replaceMatch', { text: 'i\u0307', replacement: 'đã' }); expect(f.context().nodeAt([1, 0]).text).toBe('đã');
    } finally { f.close(); }
  });

  it('replaces a cross-Mark range, preserves unselected marks and undoes in one action', () => {
    const f = fixture('<p><strong>ab</strong><em>cd</em>ef</p>'); const plugin = search();
    try {
      f.execute(plugin, 'findNext', { text: 'bcde', replacement: 'X' });
      const selected = f.context().selection;
      f.execute(plugin, 'replaceMatch');
      const children = f.context().childrenAt([0]);
      expect(children.map(record => record.text)).toEqual(['aX', '', 'f']);
      expect(children[0]!.marks).toContainEqual({ kind: 'strong', attributes: {} });
      expect(children[2]!.marks).toEqual([]);
      expect(JSON.parse(f.handle.getView()).undo).toBe(1);
      f.handle.undo(); expect(f.html()).toBe('<p><strong>ab</strong><em>cd</em>ef</p>'); expect(f.context().selection).toEqual(selected);
      f.handle.redo(); expect(f.context().childrenAt([0]).map(record => record.text)).toEqual(['aX', '', 'f']);
    } finally { f.close(); }
  });

  it('replaces every non-overlapping match from the end in a single Undo group', () => {
    const f = fixture('<p><strong>aaaa</strong> aa</p><p>aa</p>'); const plugin = search();
    try {
      f.execute(plugin, 'replaceAll', { text: 'aa', replacement: 'long' });
      expect(f.context().childrenAt([0]).map(record => record.text)).toEqual(['longlong', ' long']);
      expect(f.context().nodeAt([1, 0]).text).toBe('long'); expect(JSON.parse(f.handle.getView()).undo).toBe(1);
      f.handle.undo(); expect(f.html()).toBe('<p><strong>aaaa</strong> aa</p><p>aa</p>');
      f.execute(plugin, 'replaceAll', { text: 'aa', replacement: '' }); expect(f.context().childrenAt([0]).map(record => record.text)).toEqual(['', ' ']);
      f.handle.undo(); expect(f.html()).toBe('<p><strong>aaaa</strong> aa</p><p>aa</p>');
    } finally { f.close(); }
  });

  it('finds protected ranges but skips entire overlapping matches when replacing all', () => {
    const base = new CoreHandle('', '');
    let schema: Schema;
    try { schema = JSON.parse(base.getSchema()) as Schema; } finally { base.destroy(); base.free(); }
    const configured = { ...schema, nodes: { ...schema.nodes, text: { ...schema.nodes.text!, marks: [...schema.nodes.text!.marks, 'locked'] } }, marks: { ...schema.marks, locked: { attributes: { protected: { required: true, domain: { type: 'bool' } } }, html: { tag: 'span', attributes: { protected: 'protected' }, styles: {} } } } };
    const f = fixture('<p data-protected="true">target</p><p>tar<strong>get</strong> target</p><p>target</p>', JSON.stringify(configured)); const plugin = search();
    try {
      f.dispatch([{ type: 'setMarks', path: [1, 1], marks: [...f.context().nodeAt([1, 1]).marks, { kind: 'locked', attributes: { protected: true } }] }]);
      const before = f.html();
      f.execute(plugin, 'findNext', { text: 'target', replacement: 'done' }); expect(f.context().selection).toEqual(range(0, 6));
      expect(plugin.commands!.replaceMatch!.execute(f.context())).toMatchObject({ ok: false, error: { code: 'READ_ONLY' } });
      const replaced = f.execute(plugin, 'replaceAll'); expect(replaced.diagnostics).toContainEqual({ code: 'SEARCH_PROTECTED_SKIPPED', message: '2 protected matches were not replaced.' });
      expect(f.context().nodeAt([0, 0]).text).toBe('target'); expect(f.context().nodeAt([1, 0]).text).toBe('tar'); expect(f.context().nodeAt([1, 1]).text).toBe('get');
      expect(f.context().nodeAt([1, 2]).text).toBe(' done'); expect(f.context().nodeAt([2, 0]).text).toBe('done');
      f.handle.undo(); expect(f.html()).toBe(before);
    } finally { f.close(); }
  });

  it('recomputes results after document changes and keeps factory state isolated', () => {
    const f = fixture('<p>one one</p>'); const first = search(); const second = search();
    try {
      f.execute(first, 'findNext', { text: 'one' });
      expect(second.commands!.findNext!.execute(f.context())).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_FOUND' } });
      f.dispatch([{ type: 'replaceText', path: [0, 0], from: 4, to: 7, insert: 'two' }]);
      f.execute(first, 'findNext'); expect(f.context().selection).toEqual(range(0, 3));
      f.execute(first, 'replaceAll', { text: 'one', replacement: 'three' }); expect(f.html()).toBe('<p>three two</p>');
    } finally { f.close(); }
  });

  it('requires the selected match for replace-one and rejects malformed or empty queries without steps', () => {
    const f = fixture('<p>hello</p>'); const plugin = search();
    try {
      expect(plugin.commands!.replaceMatch!.execute(f.context(), JSON.stringify({ text: 'hello', replacement: 'x' }))).toMatchObject({ ok: false, error: { code: 'SEARCH_MATCH_NOT_SELECTED' } });
      for (const value of ['{', '{}', 'null', '{"text":5}', '{"text":"x","wholeWord":"yes"}']) expect(plugin.commands!.findNext!.execute(f.context(), value)).toMatchObject({ ok: false, error: { code: 'INVALID_SEARCH_QUERY' } });
      expect(plugin.commands!.replaceAll!.execute(f.context(), JSON.stringify({ text: '', replacement: 'x' }))).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_FOUND' } });
      expect(f.html()).toBe('<p>hello</p>'); expect(JSON.parse(f.handle.getView()).undo).toBe(0);
    } finally { f.close(); }
  });

  it('allows a readonly selection transaction and leaves content untouched when Rust rejects replacement', () => {
    const f = fixture('<p>one one</p>'); const plugin = search();
    try {
      f.handle.setReadOnly(true);
      f.execute(plugin, 'findNext', { text: 'one' }); expect(f.context().selection).toEqual(range(0, 3));
      f.execute(plugin, 'findNext'); expect(f.context().selection).toEqual(range(4, 7));
      expect(() => f.execute(plugin, 'replaceAll', { text: 'one', replacement: 'bad' })).toThrow();
      expect(f.html()).toBe('<p>one one</p>'); expect(JSON.parse(f.handle.getView()).undo).toBe(0);
    } finally { f.close(); }
  });

  it('leaves every match unchanged when a replacement transaction is invalid', () => {
    const f = fixture('<p>one one</p><p>one</p>'); const plugin = search();
    try {
      expect(() => f.execute(plugin, 'replaceAll', { text: 'one', replacement: '\u0000' })).toThrow();
      expect(f.html()).toBe('<p>one one</p><p>one</p>'); expect(JSON.parse(f.handle.getView()).undo).toBe(0);
    } finally { f.close(); }
  });
});
