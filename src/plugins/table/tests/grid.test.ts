import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initSync, CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import { tableGrid } from '../../../browser/src/api/table';
import type { CommandContext, CommandOperation, NodeRecord, Result, Schema, Selection, View } from '../../../browser/src/api/types';
import { backgroundColorValues, colorValues } from '../../../browser/src/ui/color-palette';
import { table, tableClipboard, parseTSV } from '../src/index';

beforeAll(() => { initSync({ module: readFileSync(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
const basic = '<table><tr><td><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td><td><p>D</p></td></tr></table>';
function harness(html = basic) {
  const core = new CoreHandle('', html); const plugin = table(); let time = 0;
  const context = (): CommandContext => {
    const view = JSON.parse(core.getView()) as View;
    const records = new Map<string, NodeRecord>(); const subtrees = new Map<string, readonly NodeRecord[]>(); let cursor = 0;
    function visit(path: number[]): void {
      const start = cursor; const record = view.document[cursor++]!; records.set(path.join('/'), record);
      for (let index = 0; index < record.children; index++) visit([...path, index]);
      subtrees.set(path.join('/'), view.document.slice(start, cursor));
    }
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(core.getSchema()) as Schema, nodeAt: path => records.get(path.join('/'))!, childrenAt: path => Array.from({ length: records.get(path.join('/'))!.children }, (_, index) => records.get([...path, index].join('/'))!), subtree: path => subtrees.get(path.join('/'))! };
  };
  const apply = (operation: Result<CommandOperation>): View => {
    if (!operation.ok) throw new Error(operation.error.code);
    return JSON.parse(core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: ++time, steps: operation.value.steps, selection: operation.value.selection ?? null }))) as View;
  };
  return { core, context, apply, select(selection: Selection) { return apply({ ok: true, value: { steps: [], selection }, diagnostics: [] }); },
    cells(top = 0, left = 0, bottom = top, right = left, path: readonly number[] = [0]) { return this.select({ type: 'cells', table: path, anchor: [top, left], head: [bottom, right] }); },
    run(name: string, value?: string) { return apply(plugin.commands![name]!.execute(context(), value)); },
    html: () => { const value: unknown = JSON.parse(core.getHTML()); if (value && typeof value === 'object' && 'content' in value && typeof value.content === 'string') return value.content; throw new Error('INVALID_HTML_RESULT'); },
    grid: () => tableGrid(context(), [0]), close() { core.destroy(); core.free(); } };
}

describe('table operations through real Wasm', () => {
  it.each([['tableBorderColor', 'border_color', 'table', colorValues], ['cellBorderColor', 'border_color', 'cell', colorValues], ['tableBackground', 'background', 'table', backgroundColorValues], ['cellBackground', 'background', 'cell', backgroundColorValues]] as const)('applies and HTML round-trips every palette value through %s', (command, attribute, target, options) => {
    const f = harness('<table><tr><th><p>A</p></th><td><p>B</p></td></tr></table>');
    const paths = target === 'table' ? [[0]] : [[0, 0, 0], [0, 0, 1]];
    try {
      expect(table().commands![command]!.input).toMatchObject({ type: 'color', options });
      for (const value of options) {
        f.cells(0, 0, 0, 1);
        f.run(command, value);
        for (const path of paths) expect(f.context().nodeAt(path).attributes[attribute]).toBe(value);
        f.core.setHTML(f.html());
        for (const path of paths) expect(f.context().nodeAt(path).attributes[attribute]).toBe(value);
      }
    } finally { f.close(); }
  });
  it.each([['tableBorderColor', 'border_color', 'table', ['black', 'white', 'red', 'green', 'blue']], ['cellBorderColor', 'border_color', 'cell', ['black', 'white', 'red', 'green', 'blue']], ['tableBackground', 'background', 'table', ['transparent', 'white', 'yellow']], ['cellBackground', 'background', 'cell', ['transparent', 'white', 'yellow']]] as const)('preserves direct API aliases and import/export for %s', (command, attribute, target, aliases) => {
    const f = harness();
    const path = target === 'table' ? [0] : [0, 0, 0];
    try {
      for (const alias of aliases) {
        f.cells(); f.run(command, alias.toUpperCase());
        expect(f.context().nodeAt(path).attributes[attribute]).toBe(alias);
        f.core.setHTML(f.html());
        expect(f.context().nodeAt(path).attributes[attribute]).toBe(alias);
      }
    } finally { f.close(); }
  });
  it.each([['tableBorderColor', 'border_color', 'table'], ['cellBorderColor', 'border_color', 'cell'], ['tableBackground', 'background', 'table'], ['cellBackground', 'background', 'cell']] as const)('rejects colors outside the finite palette through %s and Wasm', (command, attribute, target) => {
    const f = harness(); const path = target === 'table' ? [0] : [0, 0, 0];
    try {
      f.cells();
      for (const value of ['#123456', 'rebeccapurple', 'rgb(1, 2, 3)', 'var(--color)', ...(attribute === 'border_color' ? ['transparent'] : [])]) {
        expect(table().commands![command]!.execute(f.context(), value).ok).toBe(false);
        expect(() => f.apply({ ok: true, value: { steps: [{ type: 'setAttributes', path, attributes: { ...f.context().nodeAt(path).attributes, [attribute]: value } }] }, diagnostics: [] })).toThrow();
      }
    } finally { f.close(); }
  });
  it('inserts dimensions, adds rows and columns, and restores the complete table with Undo', () => {
    const h = harness('<p>Before</p>');
    try {
      h.select({ type: 'text', anchor: { path: [0, 0], offset: 6 }, head: { path: [0, 0], offset: 6 } });
      h.run('insertTable', '2x3'); expect(tableGrid(h.context(), [1]).width).toBe(3);
      expect(h.context().selection.type).toBe('text'); h.core.undo(); expect(h.html()).toBe('<p>Before</p>');
    } finally { h.close(); }
    const t = harness();
    try {
      t.cells(); t.run('addRowAfter'); expect(t.grid().height).toBe(3); t.core.undo(); expect(t.html()).toBe(basic);
      t.cells(); t.run('addColumnBefore'); expect(t.grid().width).toBe(3); t.core.undo(); expect(t.html()).toBe(basic);
      t.cells(); t.run('deleteRow'); expect(t.grid().height).toBe(1); expect(t.html()).toContain('C'); t.core.undo(); expect(t.html()).toBe(basic);
      t.cells(); t.run('deleteColumn'); expect(t.grid().width).toBe(1); expect(t.html()).toContain('B'); t.core.undo(); expect(t.html()).toBe(basic);
    } finally { t.close(); }
  });
  it('merges in row-major order and splits keeping all content in the first cell', () => {
    const h = harness();
    try {
      h.cells(0, 0, 1, 1); h.run('mergeCells'); expect(h.grid().cells).toHaveLength(1); expect(h.grid().cells[0]!.rowspan).toBe(2);
      expect(h.html()).toContain('<p>A</p><p>B</p><p>C</p><p>D</p>');
      h.run('splitCells'); expect(h.grid().cells).toHaveLength(4); expect(h.context().subtree([0, 0, 0]).filter(record => record.text !== null).map(record => record.text)).toEqual(['A', 'B', 'C', 'D']);
      h.core.undo(); expect(h.grid().cells).toHaveLength(1); h.core.undo(); expect(h.html()).toBe(basic); expect(h.context().selection.type).toBe('cells');
    } finally { h.close(); }
  });
  it('closes column selection across spans and preserves covered-row content on deletion', () => {
    const h = harness('<table><tr><td rowspan="2"><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></table>');
    try {
      h.cells(0, 1); h.run('selectRow'); expect(h.context().selection).toEqual({ type: 'cells', table: [0], anchor: [0, 0], head: [1, 1] });
      h.cells(0, 1); h.run('addColumnBefore'); expect(h.grid().width).toBe(3); expect(h.grid().cells[0]!.rowspan).toBe(2);
      h.core.undo(); h.cells(0, 1); h.run('deleteRow'); expect(h.html()).toContain('A'); expect(h.html()).toContain('C'); expect(h.grid().height).toBe(1);
    } finally { h.close(); }
  });
  it('deletes the last row or column into a paragraph with a valid caret and Undo', () => {
    for (const command of ['deleteRow', 'deleteColumn']) {
      const h = harness('<table><tr><td><p>Keep</p></td></tr></table>');
      try { h.cells(); h.run(command); expect(h.html()).toBe('<p></p>'); expect(h.context().selection).toEqual({ type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 0], offset: 0 } }); h.core.undo(); expect(h.html()).toContain('Keep'); } finally { h.close(); }
    }
  });
  it('copies actual multiline contents as TSV and Rust-serializable table fragments', () => {
    const h = harness('<table><tr><td><p>A\tB</p><p>C</p></td><td><p>D</p></td></tr></table>');
    try {
      h.cells(0, 0, 0, 1); const copied = tableClipboard.copy(h.context()); if (!copied.ok) throw new Error(copied.error.code);
      expect(copied.value.text).toBe('"A\tB\nC"\tD'); expect(parseTSV(copied.value.text)).toEqual({ ok: true, value: [['A\tB\nC', 'D']], diagnostics: [] });
      h.apply(tableClipboard.clear(h.context())); expect(h.html()).not.toContain('C'); h.core.undo(); expect(h.html()).toContain('C');
      h.cells(); h.apply(tableClipboard.paste(h.context(), copied.value.document, '')); expect(h.html()).toContain('C'); expect(h.grid().width).toBe(2);
    } finally { h.close(); }
  });
  it('expands single-cell paste and rejects mismatched rectangular paste without mutation', () => {
    const h = harness();
    try {
      h.cells(1, 1); h.apply(tableClipboard.paste(h.context(), null, 'X\tY\nZ\tW')); expect(h.grid().width).toBe(3); expect(h.grid().height).toBe(3); expect(h.html()).toContain('W');
      h.core.undo(); expect(h.html()).toBe(basic); h.cells(0, 0, 1, 1);
      const before = h.html(); const rejected = tableClipboard.paste(h.context(), null, 'X\tY'); expect(rejected.ok).toBe(false); expect(h.html()).toBe(before);
      expect(parseTSV('"unfinished').ok).toBe(false); expect(parseTSV('A\tB\nC').ok).toBe(false);
      expect(tableClipboard.paste(h.context(), null, Array(102).fill('x').join('\t')).ok).toBe(false);
    } finally { h.close(); }
  });
  it('preserves captions when converting layout semantics and restores metadata on Undo', () => {
    const h = harness();
    try {
      h.cells(); h.run('headerRow'); h.run('tableCaption', 'Summary'); expect(h.html()).toContain('<caption>Summary</caption>'); expect(h.html()).toContain('scope="col"');
      const operation = table().commands!.tableLayout!.execute(h.context(), 'presentation'); expect(operation.diagnostics.map(item => item.code)).toContain('TABLE_CAPTION_MOVED'); h.apply(operation);
      expect(h.html()).toContain('role="presentation"'); expect(h.html()).toContain('<p>Summary</p>'); expect(h.html()).not.toContain('<th');
      h.core.undo(); expect(h.html()).toContain('<caption>Summary</caption>'); expect(h.html()).toContain('<th');
      h.run('columnWidth', '120px'); expect(h.html()).toMatch(/width:\s*120px/); expect(table().commands!.cellWidth!.execute(h.context(), '9999px').ok).toBe(false);
    } finally { h.close(); }
  });
  it('traverses cells, adds a row on final Tab, and keeps nested tables inside lists', () => {
    const h = harness('<ul><li><p>Item</p><table><tr><td><p>Outer</p><table><tr><td><p>Inner</p></td></tr></table></td></tr></table></li></ul>');
    try {
      h.select({ type: 'text', anchor: { path: [0, 0, 1, 0, 0, 1, 0, 0, 0, 0], offset: 0 }, head: { path: [0, 0, 1, 0, 0, 1, 0, 0, 0, 0], offset: 0 } });
      h.run('nextCell'); expect(tableGrid(h.context(), [0, 0, 1, 0, 0, 1]).height).toBe(2); expect(h.html()).toContain('Outer'); expect(h.html()).toContain('Inner');
      h.core.undo(); expect(tableGrid(h.context(), [0, 0, 1, 0, 0, 1]).height).toBe(1);
      expect(table().commands!.cellEnter!.state!(h.context()).enabled).toBe(false);
    } finally { h.close(); }
  });
  it('replaces a selected rectangle with text and keeps normal paragraph input outside its state', () => {
    const h = harness();
    try {
      h.cells(0, 0, 1, 1); h.run('tableReplace', 'New'); expect(h.grid().cells).toHaveLength(4);
      expect(h.context().subtree([0, 0, 0]).filter(record => record.text !== null).map(record => record.text)).toEqual(['New']);
      expect(h.context().subtree([0, 1, 1]).filter(record => record.text !== null).map(record => record.text)).toEqual(['']);
      expect(h.context().selection.type).toBe('text'); expect(table().commands!.tableReplace!.state!(h.context()).enabled).toBe(false);
      h.core.undo(); expect(h.html()).toBe(basic);
      h.cells(); h.run('nextCell'); expect(h.context().selection).toEqual({ type: 'text', anchor: { path: [0, 0, 1, 0, 0], offset: 0 }, head: { path: [0, 0, 1, 0, 0], offset: 0 } });
      h.run('previousCell'); expect(h.context().selection).toEqual({ type: 'text', anchor: { path: [0, 0, 0, 0, 0], offset: 0 }, head: { path: [0, 0, 0, 0, 0], offset: 0 } });
    } finally { h.close(); }
  });
});
