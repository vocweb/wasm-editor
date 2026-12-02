import { cellRange, tableGrid } from '../../../browser/src/api/table';
import type { CellRange, GridCell, TableGrid } from '../../../browser/src/api/table';
import type { Attributes, CommandContext, NodeRecord, Position, Selection } from '../../../browser/src/api/types';

export interface Tree { record: NodeRecord; children: Tree[] }
export function node(kind: string, children: Tree[] = [], attributes: Attributes = {}, text: string | null = null): Tree { return { record: { kind, attributes, marks: [], text, children: children.length }, children }; }
export function paragraph(text = ''): Tree { return node('paragraph', [node('text', [], {}, text)]); }
export function emptyCell(): Tree { return node('cell', [paragraph()]); }
export function decode(records: readonly NodeRecord[]): Tree {
  let index = 0;
  function visit(): Tree { const record = records[index++]; if (!record) throw new Error('INVALID_DOCUMENT'); return { record, children: Array.from({ length: record.children }, visit) }; }
  const tree = visit(); if (index !== records.length) throw new Error('INVALID_DOCUMENT'); return tree;
}
export function flatten(tree: Tree): NodeRecord[] { return [{ ...tree.record, children: tree.children.length }, ...tree.children.flatMap(flatten)]; }
export function firstText(tree: Tree, path: readonly number[]): Position | null {
  if (tree.record.text !== null) return { path, offset: 0 };
  for (const [index, child] of tree.children.entries()) { const found = firstText(child, [...path, index]); if (found) return found; }
  return null;
}
export function textSelection(position: Position): Selection { return { type: 'text', anchor: position, head: position }; }
export function cellsSelection(path: readonly number[], range: CellRange): Selection { return { type: 'cells', table: path, anchor: [range.top, range.left], head: [range.bottom - 1, range.right - 1] }; }
export function selectedTable(context: CommandContext): { grid: TableGrid; range: CellRange } | null {
  const selection = context.selection;
  let path: readonly number[] | null = selection.type === 'cells' ? selection.table : null;
  if (!path && selection.type === 'text') for (let depth = selection.head.path.length - 1; depth > 0; depth--) {
    const candidate = selection.head.path.slice(0, depth);
    if (context.schema.nodes[context.nodeAt(candidate).kind]?.role === 'table') { path = candidate; break; }
  }
  if (!path) return null;
  const grid = tableGrid(context, path); const range = cellRange(grid, selection);
  return range ? { grid, range } : null;
}
export function selectedCells(grid: TableGrid, range: CellRange): GridCell[] {
  const found = new Set<GridCell>();
  for (let row = range.top; row < range.bottom; row++) for (let column = range.left; column < range.right; column++) found.add(grid.slots[row]![column]!);
  return [...found];
}
export function treeContext(tree: Tree, context: CommandContext): CommandContext {
  const at = (path: readonly number[]): Tree => { let current = tree; for (const index of path) { const next = current.children[index]; if (!next) throw new Error('INVALID_DOCUMENT'); current = next; } return current; };
  return { revision: context.revision, selection: context.selection, schema: context.schema, ...(context.storedMarks ? { storedMarks: context.storedMarks } : {}), nodeAt: path => at(path).record, childrenAt: path => at(path).children.map(child => child.record), subtree: path => flatten(at(path)) };
}
