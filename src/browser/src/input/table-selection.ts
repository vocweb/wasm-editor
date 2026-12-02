import type { Selection } from '../api/types';
import { cellRange } from '../api/table';
import type { Rendered, Renderer } from '../view/renderer';
import { textLeaves } from './operations';

// Shift+クリックと矢印を同じ論理座標へ変換し、DOM の矩形を Model と混同しない。
// Đổi Shift+click và phím mũi tên sang cùng tọa độ logic, không coi hình chữ nhật DOM là Model.
export function bindTableSelection(surface: HTMLElement, current: () => Renderer, select: (selection: Selection) => void, ready: () => boolean, signal: AbortSignal): void {
  const ancestor = (renderer: Renderer, node: Rendered | null, role: string): Rendered | null => {
    while (node) {
      if (renderer.schema.nodes[node.record.kind]?.role === role) return node;
      node = node.path.length ? renderer.at(node.path.slice(0, -1)) : null;
    }
    return null;
  };
  const closed = (renderer: Renderer, selection: Extract<Selection, { type: 'cells' }>): Selection => {
    const range = cellRange(renderer.grid(selection.table), selection);
    if (!range) throw new Error('INVALID_SELECTION');
    const forwardRow = selection.anchor[0] <= selection.head[0], forwardColumn = selection.anchor[1] <= selection.head[1];
    return { type: 'cells', table: selection.table,
      anchor: [forwardRow ? range.top : range.bottom - 1, forwardColumn ? range.left : range.right - 1],
      head: [forwardRow ? range.bottom - 1 : range.top, forwardColumn ? range.right - 1 : range.left] };
  };
  surface.addEventListener('pointerdown', event => {
    if (!ready()) return;
    const renderer = current();
    const target = event.target;
    if (!(target instanceof Node)) return;
    const cell = ancestor(renderer, renderer.fromDOM(target), 'cell');
    const table = ancestor(renderer, cell, 'table');
    const selection = renderer.selection();
    if (!event.shiftKey || !cell || !table || !selection) { renderer.clearCellSelection(); return; }
    const grid = renderer.grid(table.path);
    const head = grid.cells.find(entry => entry.path.length === cell.path.length && entry.path.every((value, index) => cell.path[index] === value));
    const origin = selection.type === 'text' ? grid.cells.find(entry => entry.path.every((value, index) => selection.head.path[index] === value)) : null;
    if (!head || selection.type === 'cells' && (selection.table.length !== table.path.length || !selection.table.every((value, index) => table.path[index] === value)) || selection.type === 'text' && !origin) return;
    event.preventDefault();
    select(closed(renderer, { type: 'cells', table: table.path, anchor: selection.type === 'cells' ? selection.anchor : [origin!.row, origin!.column], head: [head.row, head.column] }));
  }, { signal });
  surface.addEventListener('keydown', event => {
    if (!ready() || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const renderer = current();
    const selection = renderer.selection();
    if (selection?.type !== 'cells' || !['Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const grid = renderer.grid(selection.table);
    const edge = grid.slots[selection.head[0]]![selection.head[1]]!;
    const row = Math.min(grid.height - 1, Math.max(0, event.key === 'ArrowDown' ? edge.row + edge.rowspan : event.key === 'ArrowUp' ? edge.row - 1 : selection.head[0]));
    const column = Math.min(grid.width - 1, Math.max(0, event.key === 'ArrowRight' ? edge.column + edge.colspan : event.key === 'ArrowLeft' ? edge.column - 1 : selection.head[1]));
    event.preventDefault();
    if (event.shiftKey && event.key !== 'Escape') select(closed(renderer, { ...selection, head: [row, column] }));
    else {
      const cell = grid.slots[event.key === 'Escape' ? selection.anchor[0] : row]![event.key === 'Escape' ? selection.anchor[1] : column]!;
      const leaf = textLeaves(renderer.at(cell.path))[0];
      if (!leaf) return;
      const position = { path: leaf.path, offset: 0 };
      select({ type: 'text', anchor: position, head: position });
    }
  }, { signal });
}
