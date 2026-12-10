import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import init, { CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, CommandOperation, NodeRecord, Plugin, Selection, View } from '../../../browser/src/api/types';
import { spoiler } from '../src/index';

beforeAll(async () => { await init({ module_or_path: await readFile(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });

function fixture(html: string, selection: Selection) {
  const handle = new CoreHandle('', html);
  handle.dispatch(JSON.stringify({ version: 1, revision: JSON.parse(handle.getView()).revision, kind: 'command', timestampMs: 0, steps: [], selection }));
  const context = (): CommandContext => {
    const view: View = JSON.parse(handle.getView());
    const records = new Map<string, readonly NodeRecord[]>();
    let cursor = 0;
    function visit(path: number[]): void {
      const start = cursor++; const record = view.document[start]!;
      for (let index = 0; index < record.children; index++) visit([...path, index]);
      records.set(path.join('/'), view.document.slice(start, cursor));
    }
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(handle.getSchema()), nodeAt: path => records.get(path.join('/'))![0]!, subtree: path => records.get(path.join('/'))!, childrenAt: path => Array.from({ length: records.get(path.join('/'))![0]!.children }, (_, index) => records.get([...path, index].join('/'))![0]!) };
  };
  function execute(plugin: Plugin, name: string, value?: string): CommandOperation {
    const result = plugin.commands![name]!.execute(context(), value);
    if (!result.ok) throw new Error(result.error.code);
    handle.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 1, steps: result.value.steps, selection: result.value.selection ?? null }));
    return result.value;
  }
  return { handle, context, execute, html: () => JSON.parse(handle.getHTML()).content as string, close: () => { handle.destroy(); handle.free(); } };
}

const range = (path: number[], from: number, to = from): Selection => ({ type: 'text', anchor: { path, offset: from }, head: { path, offset: to } });

describe('spoiler commands through Rust transactions', () => {
  it('wraps the current block and keeps the caret in the moved paragraph', () => {
    const f = fixture('<p>Hello</p>', range([0, 0], 2));
    try {
      f.execute(spoiler(), 'insertSpoiler', 'Category content');
      expect(f.html()).toBe('<details><summary>Category content</summary><p>Hello</p></details>');
      expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [0, 1, 0], offset: 2 }, head: { path: [0, 1, 0], offset: 2 } });
    } finally { f.close(); }
  });

  it('wraps multiple blocks and preserves a reverse selection', () => {
    const f = fixture('<p>one</p><h2>two</h2>', { type: 'text', anchor: { path: [1, 0], offset: 3 }, head: { path: [0, 0], offset: 0 } });
    try {
      f.execute(spoiler(), 'insertSpoiler', 'Title');
      expect(f.html()).toBe('<details><summary>Title</summary><p>one</p><h2>two</h2></details>');
      expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [0, 2, 0], offset: 3 }, head: { path: [0, 1, 0], offset: 0 } });
    } finally { f.close(); }
  });

  it('wraps a paragraph inside a list item without changing the list', () => {
    const f = fixture('<ul><li><p>one</p></li></ul>', range([0, 0, 0, 0], 0));
    try {
      f.execute(spoiler(), 'insertSpoiler', 'Title');
      expect(f.html()).toBe('<ul><li><details><summary>Title</summary><p>one</p></details></li></ul>');
      expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [0, 0, 0, 1, 0], offset: 0 }, head: { path: [0, 0, 0, 1, 0], offset: 0 } });
    } finally { f.close(); }
  });

  it('wraps a paragraph inside a table cell', () => {
    const f = fixture('<table><tbody><tr><td><p>one</p></td></tr></tbody></table>', range([0, 0, 0, 0, 0], 0));
    try {
      f.execute(spoiler(), 'insertSpoiler', 'Title');
      expect(f.html()).toContain('<td><details><summary>Title</summary><p>one</p></details></td>');
    } finally { f.close(); }
  });

  it('uses the common ancestor for a selection across containers', () => {
    const f = fixture('<p>outside</p><blockquote><p>inside</p></blockquote>', { type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [1, 0, 0], offset: 3 } });
    try {
      f.execute(spoiler(), 'insertSpoiler', 'Title');
      expect(f.html()).toBe('<details><summary>Title</summary><p>outside</p><blockquote><p>inside</p></blockquote></details>');
      expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [0, 1, 0], offset: 0 }, head: { path: [0, 2, 0, 0], offset: 3 } });
    } finally { f.close(); }
  });

  it('rejects the document title, cells selections and an empty title', () => {
    const title = fixture('<h1 data-node-type="document_title">Title</h1><p>Body</p>', range([0, 0], 1));
    try {
      expect(spoiler().commands!.insertSpoiler!.state!(title.context()).enabled).toBe(false);
      expect(spoiler().commands!.insertSpoiler!.execute(title.context(), 'Spoiler').ok).toBe(false);
    } finally { title.close(); }
    const table = fixture('<table><tbody><tr><td><p>A</p></td><td><p>B</p></td></tr></tbody></table>', range([0, 0, 0, 0, 0], 0));
    try {
      const cells = { ...table.context(), selection: { type: 'cells' as const, table: [0] as readonly number[], anchor: [0, 0] as const, head: [0, 1] as const } };
      expect(spoiler().commands!.insertSpoiler!.state!(cells).enabled).toBe(false);
      expect(spoiler().commands!.insertSpoiler!.execute(cells, 'Spoiler').ok).toBe(false);
      expect(spoiler().commands!.insertSpoiler!.execute(table.context(), '   ').ok).toBe(false);
      expect(table.html()).toContain('<table>');
    } finally { table.close(); }
  });

  it('reads, replaces and undoes the summary title without changing the body', () => {
    const f = fixture('<details><summary>Old</summary><p>Body</p></details>', range([0, 1, 0], 0));
    try {
      expect(spoiler().commands!.spoilerTitle!.state!(f.context())).toMatchObject({ enabled: true, value: 'Old' });
      f.execute(spoiler(), 'spoilerTitle', 'New');
      expect(f.html()).toBe('<details><summary>New</summary><p>Body</p></details>');
      f.handle.undo();
      expect(f.html()).toBe('<details><summary>Old</summary><p>Body</p></details>');
      expect(spoiler().commands!.spoilerTitle!.state!(f.context())).toMatchObject({ enabled: true, value: 'Old' });
    } finally { f.close(); }
  });

  it('is disabled outside a spoiler', () => {
    const f = fixture('<p>Body</p>', range([0, 0], 0));
    try {
      expect(spoiler().commands!.spoilerTitle!.state!(f.context()).enabled).toBe(false);
      expect(spoiler().commands!.spoilerTitle!.execute(f.context(), 'New').ok).toBe(false);
    } finally { f.close(); }
  });

  it('keeps nested formatting and tables inside the spoiler body', () => {
    const f = fixture('<p><strong>bold</strong> text</p><table><tbody><tr><td><p>cell</p></td></tr></tbody></table>', { type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [1, 0, 0, 0, 0], offset: 4 } });
    try {
      f.execute(spoiler(), 'insertSpoiler', 'Details');
      const html = f.html();
      expect(html).toContain('<summary>Details</summary>');
      expect(html).toContain('<strong>bold</strong>');
      expect(html).toContain('<table>');
      expect(html).toContain('<td><p>cell</p></td>');
    } finally { f.close(); }
  });
});
