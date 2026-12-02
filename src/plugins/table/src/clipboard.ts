import { cellRange, tableGrid } from '../../../browser/src/api/table';
import { failure, success } from '../../../browser/src/api/types';
import type { CommandContext, CommandOperation, NodeRecord, Result } from '../../../browser/src/api/types';
import { build, commit, insertStripe, model, quota, within } from './commands';
import { cellsSelection, decode, flatten, node, paragraph, selectedCells, selectedTable, treeContext } from './selection';
import type { Tree } from './selection';

function plain(tree: Tree): string {
  if (tree.record.text !== null) return tree.record.text;
  if (tree.record.kind === 'hard_break') return '\n';
  const separator = tree.record.kind === 'row' ? '\t' : ['paragraph', 'table_caption', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6'].includes(tree.record.kind) ? '' : '\n';
  return tree.children.map(plain).join(separator);
}
function portable(tree: Tree): Tree {
  const { id: _id, ...attributes } = tree.record.attributes;
  return { record: { ...tree.record, attributes }, children: tree.children.map(portable) };
}
function serializeTSV(rows: readonly (readonly string[])[]): string { return rows.map(row => row.map(text => /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text).join('\t')).join('\n'); }
export function parseTSV(text: string): Result<readonly (readonly string[])[]> {
  if (text.length > 10 * 1024 * 1024) return failure('QUOTA_EXCEEDED');
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false; let closed = false;
  const push = (): boolean => { row.push(cell); cell = ''; closed = false; return row.length <= 100; };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') { if (text[index + 1] === '"') { cell += '"'; index++; } else { quoted = false; closed = true; } } else cell += char;
      continue;
    }
    if (char === '"' && !cell && !closed) { quoted = true; continue; }
    if (char === '\t' || char === '\n' || char === '\r') {
      if (!push()) return failure('QUOTA_EXCEEDED');
      if (char !== '\t') { rows.push(row); row = []; if (rows.length > 1000) return failure('QUOTA_EXCEEDED'); if (char === '\r' && text[index + 1] === '\n') index++; }
    } else { if (closed || char === '"') return failure('INVALID_TSV'); cell += char; }
  }
  if (quoted) return failure('INVALID_TSV');
  if (cell || row.length || !rows.length || closed) { if (!push()) return failure('QUOTA_EXCEEDED'); rows.push(row); }
  const width = rows[0]?.length ?? 0;
  if (!quota(rows.length, width)) return failure('QUOTA_EXCEEDED');
  if (rows.some(row => row.length !== width)) return failure('TABLE_DIMENSION_MISMATCH');
  return success(rows);
}
export function replaceCells(context: CommandContext, text = ''): Result<CommandOperation> {
  try {
    const value = model(context); if (!value || context.selection.type !== 'cells') return failure('INVALID_SELECTION');
    for (const cell of value.cells) if (within(cell, value.range)) cell.tree.children = [paragraph(cell.row === value.range.top && cell.column === value.range.left ? text : '')];
    return commit(context, value);
  } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_TABLE'); }
}
export const tableClipboard = {
  accepts(context: CommandContext): boolean {
    const selection = context.selection;
    return (selection.type === 'cells' || (selection.anchor.offset === selection.head.offset && selection.anchor.path.length === selection.head.path.length && selection.anchor.path.every((part, index) => part === selection.head.path[index]))) && selectedTable(context) !== null;
  },
  copy(context: CommandContext): Result<{ document: readonly NodeRecord[]; text: string }> {
    try {
      const value = model(context); if (!value || context.selection.type !== 'cells') return failure('INVALID_SELECTION');
      const range = value.range;
      const texts = Array.from({ length: range.bottom - range.top }, () => Array<string>(range.right - range.left).fill(''));
      const selected = value.cells.filter(cell => within(cell, range));
      for (const cell of selected) texts[cell.row - range.top]![cell.column - range.left] = plain(cell.tree);
      value.cells = selected.map(cell => ({ ...cell, row: cell.row - range.top, column: cell.column - range.left, tree: portable(cell.tree) }));
      value.rows = value.rows.slice(range.top, range.bottom).map(portable); value.height = value.rows.length; value.width = range.right - range.left;
      const { id: _id, ...attributes } = value.tree.record.attributes;
      value.tree = node('table', [], attributes);
      return success({ document: flatten(node(context.schema.root, [build(value)])), text: serializeTSV(texts) });
    } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_TABLE'); }
  },
  paste(context: CommandContext, document: readonly NodeRecord[] | null, text: string): Result<CommandOperation> {
    try {
      const value = model(context); if (!value) return failure('TABLE_REQUIRED');
      let source: Tree | undefined;
      if (document) {
        const root = decode(document); const tables = root.children.filter(child => context.schema.nodes[child.record.kind]?.role === 'table');
        if (tables.length) {
          if (root.children.length !== 1) return failure('TABLE_DIMENSION_MISMATCH');
          source = tables[0]!;
        }
      }
      if (!source) {
        const parsed = parseTSV(text); if (!parsed.ok) return parsed;
        source = node('table', parsed.value.map(row => node('row', row.map(text => node('cell', [paragraph(text)])))));
      }
      const sourceContext = treeContext(source, context); const sourceGrid = tableGrid(sourceContext, []);
      const top = value.range.top, left = value.range.left;
      const rectangle = { top, left, bottom: top + sourceGrid.height, right: left + sourceGrid.width };
      const multiple = context.selection.type === 'cells' && selectedCells(value.grid, value.range).length > 1;
      if (multiple && (rectangle.bottom !== value.range.bottom || rectangle.right !== value.range.right)) return failure('TABLE_DIMENSION_MISMATCH');
      if (!quota(Math.max(value.height, rectangle.bottom), Math.max(value.width, rectangle.right))) return failure('QUOTA_EXCEEDED');
      while (value.height < rectangle.bottom) insertStripe(value, 'row', value.height);
      while (value.width < rectangle.right) insertStripe(value, 'column', value.width);
      const current = build(value); const grid = tableGrid(treeContext(current, context), []);
      const closed = cellRange(grid, cellsSelection([], rectangle))!;
      if (closed.top !== top || closed.left !== left || closed.bottom !== rectangle.bottom || closed.right !== rectangle.right) return failure('TABLE_DIMENSION_MISMATCH');
      value.cells = value.cells.filter(cell => !within(cell, rectangle));
      for (const cell of sourceGrid.cells) {
        const tree = portable(decode(sourceContext.subtree(cell.path)));
        if (value.tree.record.attributes.role === 'presentation') { const { scope: _scope, ...attributes } = tree.record.attributes; tree.record = { ...tree.record, kind: 'cell', attributes }; }
        value.cells.push({ row: top + cell.row, column: left + cell.column, rowspan: cell.rowspan, colspan: cell.colspan, tree });
      }
      return commit(context, value, top, left);
    } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_TABLE'); }
  },
  clear(context: CommandContext): Result<CommandOperation> { return replaceCells(context); },
};
