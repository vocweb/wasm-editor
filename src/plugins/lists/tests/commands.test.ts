import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initSync, CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, NodeRecord, Position, Schema, Selection, View } from '../../../browser/src/api/types';
import { lists } from '../src/index';

beforeAll(() => { initSync({ module: readFileSync(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
function harness(html: string, anchor: Position, head = anchor) {
  const core = new CoreHandle('', html);
  let selection: Selection = { type: 'text', anchor, head };
  const initial = JSON.parse(core.getView()) as View;
  core.dispatch(JSON.stringify({ version: 1, revision: initial.revision, kind: 'command', timestampMs: 0, steps: [], selection }));
  const context = (): CommandContext => {
    const view = JSON.parse(core.getView()) as View;
    const records = new Map<string, NodeRecord>();
    const subtrees = new Map<string, readonly NodeRecord[]>();
    let index = 0;
    const visit = (path: number[]): void => {
      const start = index; const record = view.document[index++]!;
      records.set(path.join('/'), record);
      for (let child = 0; child < record.children; child++) visit([...path, child]);
      subtrees.set(path.join('/'), view.document.slice(start, index));
    };
    visit([]);
    return { revision: view.revision, selection, schema: JSON.parse(core.getSchema()) as Schema,
      nodeAt: path => records.get(path.join('/'))!, subtree: path => subtrees.get(path.join('/'))!,
      childrenAt: path => Array.from({ length: records.get(path.join('/'))!.children }, (_, child) => records.get([...path, child].join('/'))!) };
  };
  const plugin = lists();
  return { core, context, run(name: string, value?: string) {
    const command = plugin.commands![name]!;
    const result = command.execute(context(), value);
    if (!result.ok) throw new Error(result.error.code);
    const change = JSON.parse(core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 1, steps: result.value.steps, selection: result.value.selection ?? null }))) as View;
    selection = change.selection;
    return change;
  }, html: () => { const value: unknown = JSON.parse(core.getHTML()); if (value && typeof value === 'object' && 'content' in value && typeof value.content === 'string') return value.content; throw new Error('INVALID_HTML_RESULT'); },
  close: () => { core.destroy(); core.free(); } };
}

describe('list commands through actual Wasm', () => {
  it('wraps several blocks and preserves reverse selection and Undo', () => {
    const h = harness('<p id="first">One</p><h2>Two</h2>', { path: [1, 0], offset: 2 }, { path: [0, 0], offset: 1 });
    try {
      const change = h.run('bulletList');
      expect(h.html()).toBe('<ul><li><p id="first">One</p></li><li><h2>Two</h2></li></ul>');
      expect(change.selection).toEqual({ type: 'text', anchor: { path: [0, 1, 0, 0], offset: 2 }, head: { path: [0, 0, 0, 0], offset: 1 } });
      h.core.undo(); expect(h.html()).toBe('<p id="first">One</p><h2>Two</h2>');
    } finally { h.close(); }
  });
  it('indents and outdents items retaining multiple blocks and IDs', () => {
    const h = harness('<ul><li><p>A</p></li><li id="item"><p>B</p><p>C</p></li><li><p>D</p></li></ul>', { path: [0, 1, 0, 0], offset: 1 }, { path: [0, 2, 0, 0], offset: 1 });
    try {
      h.run('listIndent'); expect(h.html()).toBe('<ul><li><p>A</p><ul><li id="item"><p>B</p><p>C</p></li><li><p>D</p></li></ul></li></ul>');
      h.run('listOutdent'); expect(h.html()).toBe('<ul><li><p>A</p></li><li id="item"><p>B</p><p>C</p></li><li><p>D</p></li></ul>');
    } finally { h.close(); }
  });
  it('splits an item at the caret without duplicating IDs or losing later blocks', () => {
    const h = harness('<ol><li id="item"><p id="para">Hello</p><p>Later</p></li></ol>', { path: [0, 0, 0, 0], offset: 2 });
    try {
      const change = h.run('listEnter');
      expect(h.html()).toBe('<ol><li id="item"><p id="para">He</p></li><li><p>llo</p><p>Later</p></li></ol>');
      expect(change.selection).toEqual({ type: 'text', anchor: { path: [0, 1, 0, 0], offset: 0 }, head: { path: [0, 1, 0, 0], offset: 0 } });
    } finally { h.close(); }
  });
  it('exits an empty nested item by exactly one level', () => {
    const h = harness('<ul><li><p>A</p><ul><li><p></p></li></ul></li></ul>', { path: [0, 0, 1, 0, 0, 0], offset: 0 });
    try { h.run('listEnter'); expect(h.html()).toBe('<ul><li><p>A</p></li><li><p></p></li></ul>'); } finally { h.close(); }
  });
  it('changes type, numbering, and toggles task checked state', () => {
    const h = harness('<ul><li><p>A</p></li><li><p>B</p></li></ul>', { path: [0, 0, 0, 0], offset: 0 });
    try {
      h.run('orderedList'); h.run('listStart', '4'); h.run('listReversed');
      expect(h.context().nodeAt([0])).toMatchObject({ kind: 'ordered_list', attributes: { start: 4, reversed: true }, children: 2 });
      h.run('taskList'); h.run('toggleTask'); expect(h.html()).toContain('data-checked="true"');
      expect(lists().commands!.listStart!.execute(h.context(), 'bad').ok).toBe(false);
    } finally { h.close(); }
  });
  it('continues numbering from the preceding ordered list', () => {
    const h = harness('<ol start="3"><li><p>A</p></li><li><p>B</p></li></ol><p>Gap</p><ol><li><p>C</p></li></ol>', { path: [2, 0, 0, 0], offset: 0 });
    try { h.run('listContinue'); expect(h.html()).toContain('<ol start="5">'); h.run('listRestart'); expect(h.html()).toContain('<ol start="1">'); } finally { h.close(); }
  });
  it('disables list shortcuts outside a list and at the first item indent', () => {
    const plain = harness('<p>A</p>', { path: [0, 0], offset: 0 });
    const list = harness('<ul><li><p>A</p></li></ul>', { path: [0, 0, 0, 0], offset: 0 });
    try {
      for (const name of ['listEnter', 'listIndent', 'listOutdent']) expect(lists().commands![name]!.state!(plain.context()).enabled).toBe(false);
      expect(lists().commands!.listIndent!.state!(list.context()).enabled).toBe(false);
    } finally { plain.close(); list.close(); }
  });
  it('wraps a single paragraph selected across marked leaves', () => {
    const h = harness('<p>A<strong>B</strong>C</p>', { path: [0, 0], offset: 0 }, { path: [0, 2], offset: 1 });
    try { h.run('bulletList'); expect(h.html()).toBe('<ul><li><p>A<strong>B</strong>C</p></li></ul>'); } finally { h.close(); }
  });
  it('replaces a multi-item selection with two retained item fragments', () => {
    const h = harness('<ul><li><p>First</p></li><li><p>Middle</p></li><li id="last"><p id="last-p">Final</p><p>After</p></li></ul>', { path: [0, 2, 0, 0], offset: 2 }, { path: [0, 0, 0, 0], offset: 2 });
    try {
      h.run('listEnter');
      expect(h.html()).toBe('<ul><li><p>Fi</p></li><li id="last"><p id="last-p">nal</p><p>After</p></li></ul>');
      h.core.undo(); expect(h.html()).toContain('Middle');
    } finally { h.close(); }
  });
  it('keeps blocks following a nested list after the outdented items', () => {
    const h = harness('<ul><li><p>A</p><ul><li><p>B</p></li><li><p>C</p></li></ul><p>D</p></li></ul>', { path: [0, 0, 1, 0, 0, 0], offset: 0 });
    try {
      h.run('listOutdent');
      expect(h.html()).toBe('<ul><li><p>A</p></li><li><p>B</p><ul><li><p>C</p></li></ul><p>D</p></li></ul>');
    } finally { h.close(); }
  });
  it('lets the code plugin handle Enter inside list code blocks', () => {
    const h = harness('<ul><li><pre>code</pre></li></ul>', { path: [0, 0, 0, 0], offset: 2 });
    try { expect(lists().commands!.listEnter!.state!(h.context()).enabled).toBe(false); } finally { h.close(); }
  });
  it('sets marker styles and hierarchical decimal attributes through core validation', () => {
    const h = harness('<ul><li><p>A</p><ul><li><p>B</p></li></ul></li></ul>', { path: [0, 0, 0, 0], offset: 0 });
    try {
      h.run('listStyle', 'square');
      const styled = JSON.parse(h.core.getView()) as View;
      expect(styled.document.find(record => record.kind === 'bullet_list')?.attributes.style).toBe('square');
      expect(lists().commands!.listStyle!.execute(h.context(), 'lower-roman').ok).toBe(false);
      h.run('multilevelList');
      const view = JSON.parse(h.core.getView()) as View;
      const ordered = view.document.filter(record => record.kind === 'ordered_list');
      expect(ordered).toHaveLength(2);
      expect(ordered.every(record => record.attributes.multilevel === true && record.attributes.style === 'decimal')).toBe(true);
    } finally { h.close(); }
  });
});
