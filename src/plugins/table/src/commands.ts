import { cellRange, tableGrid } from '../../../browser/src/api/table';
import type { CellRange, TableGrid } from '../../../browser/src/api/table';
import { failure, success } from '../../../browser/src/api/types';
import type { Command, CommandContext, CommandOperation, CommandState, Diagnostic, Result, Step } from '../../../browser/src/api/types';
import { backgroundColorValues, colorValues } from '../../../browser/src/ui/color-palette';
import { cellsSelection, decode, emptyCell, firstText, flatten, node, paragraph, selectedCells, selectedTable, textSelection, treeContext } from './selection';
import type { Tree } from './selection';

interface Cell { row: number; column: number; rowspan: number; colspan: number; tree: Tree }
interface Model { grid: TableGrid; range: CellRange; tree: Tree; rows: Tree[]; cells: Cell[]; width: number; height: number }
const sizes = ['40px', '80px', '120px', '160px', '240px', '320px', '480px', '640px', '800px', '1000px'];
const borders = { border_width: ['0px', '1px', '2px', '4px', '8px'], border_style: ['none', 'solid', 'dashed', 'dotted', 'double'], border_color: colorValues, background: backgroundColorValues };
function model(context: CommandContext): Model | null {
  const selected = selectedTable(context); if (!selected) return null;
  const { grid, range } = selected;
  return { grid, range, tree: decode(context.subtree(grid.path)), rows: grid.rows.map(row => decode(context.subtree(row.path))), cells: grid.cells.map(cell => ({ ...cell, tree: decode(context.subtree(cell.path)) })), width: grid.width, height: grid.height };
}
function within(cell: Cell, range: CellRange): boolean { return cell.row >= range.top && cell.row < range.bottom && cell.column >= range.left && cell.column < range.right; }
function build(value: Model): Tree {
  const captions = value.tree.children.filter(child => child.record.kind === 'table_caption');
  const rows = value.rows.map((row, index) => ({ ...row, children: value.cells.filter(cell => cell.row === index).sort((a, b) => a.column - b.column).map(cell => {
    const { rowspan: _rowspan, colspan: _colspan, ...attributes } = cell.tree.record.attributes;
    return { ...cell.tree, record: { ...cell.tree.record, attributes: { ...attributes, ...(cell.rowspan > 1 ? { rowspan: cell.rowspan } : {}), ...(cell.colspan > 1 ? { colspan: cell.colspan } : {}) } } };
  }) }));
  return { ...value.tree, children: [...captions, ...rows] };
}
function commit(context: CommandContext, value: Model, row = value.range.top, column = value.range.left, diagnostics: readonly Diagnostic[] = []): Result<CommandOperation> {
  const tree = build(value); const local = treeContext(tree, context); const grid = tableGrid(local, []);
  const cell = grid.slots[Math.min(row, grid.height - 1)]![Math.min(column, grid.width - 1)]!;
  const position = firstText(decode(local.subtree(cell.path)), [...value.grid.path, ...cell.path]);
  if (!position) return failure('INVALID_SELECTION');
  const path = value.grid.path; const index = path.at(-1)!;
  return success({ steps: [{ type: 'replaceChildren', path: path.slice(0, -1), from: index, to: index + 1, insert: flatten(tree) }], selection: textSelection(position) }, diagnostics);
}
function removeTable(context: CommandContext, value: Model): Result<CommandOperation> {
  const path = value.grid.path; const index = path.at(-1)!; const replacement = paragraph();
  return success({ steps: [{ type: 'replaceChildren', path: path.slice(0, -1), from: index, to: index + 1, insert: flatten(replacement) }], selection: textSelection(firstText(replacement, path)!) });
}
function quota(height: number, width: number): boolean { return height > 0 && width > 0 && height <= 1000 && width <= 100 && height * width <= 100_000; }
function insertStripe(value: Model, axis: 'row' | 'column', at: number): void {
  const span = axis === 'row' ? 'rowspan' : 'colspan';
  for (const cell of value.cells) { if (cell[axis] >= at) cell[axis]++; else if (cell[axis] + cell[span] > at) cell[span]++; }
  const length = axis === 'row' ? value.width : value.height;
  for (let index = 0; index < length; index++) {
    const row = axis === 'row' ? at : index, column = axis === 'column' ? at : index;
    if (!value.cells.some(cell => cell.row <= row && row < cell.row + cell.rowspan && cell.column <= column && column < cell.column + cell.colspan)) value.cells.push({ row, column, rowspan: 1, colspan: 1, tree: emptyCell() });
  }
  if (axis === 'row') { value.rows.splice(at, 0, node('row')); value.height++; } else value.width++;
}
function stripe(context: CommandContext, axis: 'row' | 'column', remove: boolean, before = false): Result<CommandOperation> {
  const value = model(context); if (!value) return failure('TABLE_REQUIRED');
  const start = axis === 'row' ? value.range.top : value.range.left, end = axis === 'row' ? value.range.bottom : value.range.right;
  if (!remove) { if (!quota(value.height + (axis === 'row' ? 1 : 0), value.width + (axis === 'column' ? 1 : 0))) return failure('QUOTA_EXCEEDED'); insertStripe(value, axis, before ? start : end); return commit(context, value, axis === 'row' ? (before ? start : end) : value.range.top, axis === 'column' ? (before ? start : end) : value.range.left); }
  if (end - start === (axis === 'row' ? value.height : value.width)) return removeTable(context, value);
  const span = axis === 'row' ? 'rowspan' : 'colspan';
  value.cells = value.cells.filter(cell => {
    const origin = cell[axis], boundary = origin + cell[span]; const overlap = Math.max(0, Math.min(end, boundary) - Math.max(start, origin));
    cell[span] -= overlap; cell[axis] = origin >= end ? origin - (end - start) : origin >= start ? start : origin;
    return cell[span] > 0;
  });
  if (axis === 'row') { value.rows.splice(start, end - start); value.height -= end - start; } else value.width -= end - start;
  return commit(context, value);
}
function merge(context: CommandContext): Result<CommandOperation> {
  const value = model(context); if (!value) return failure('TABLE_REQUIRED');
  const cells = value.cells.filter(cell => within(cell, value.range)).sort((a, b) => a.row - b.row || a.column - b.column);
  if (cells.length < 2) return failure('INVALID_SELECTION');
  const first = cells[0]!; first.tree.children = cells.flatMap(cell => cell.tree.children); first.rowspan = value.range.bottom - value.range.top; first.colspan = value.range.right - value.range.left;
  value.cells = value.cells.filter(cell => !cells.includes(cell) || cell === first);
  return commit(context, value);
}
function split(context: CommandContext): Result<CommandOperation> {
  const value = model(context); if (!value) return failure('TABLE_REQUIRED');
  for (const cell of [...value.cells]) if (within(cell, value.range)) {
    for (let row = cell.row; row < cell.row + cell.rowspan; row++) for (let column = cell.column; column < cell.column + cell.colspan; column++) if (row !== cell.row || column !== cell.column) value.cells.push({ row, column, rowspan: 1, colspan: 1, tree: emptyCell() });
    cell.rowspan = 1; cell.colspan = 1;
  }
  return commit(context, value);
}
function select(context: CommandContext, scope: 'row' | 'column' | 'table'): Result<CommandOperation> {
  const selected = selectedTable(context); if (!selected) return failure('TABLE_REQUIRED');
  const { grid, range } = selected;
  const expanded = { top: scope === 'row' ? range.top : 0, bottom: scope === 'row' ? range.bottom : grid.height, left: scope === 'column' ? range.left : 0, right: scope === 'column' ? range.right : grid.width };
  const closed = cellRange(grid, cellsSelection(grid.path, expanded))!;
  return success({ steps: [], selection: cellsSelection(grid.path, closed) });
}
function insertTable(context: CommandContext, input = '2x3'): Result<CommandOperation> {
  const match = /^(\d{1,4})\s*[x×]\s*(\d{1,3})$/.exec(input.trim()); if (!match) return failure('INVALID_TABLE_SIZE');
  const height = Number(match[1]), width = Number(match[2]); if (!quota(height, width)) return failure('QUOTA_EXCEEDED');
  if (context.selection.type !== 'text') return failure('INVALID_SELECTION');
  const { anchor, head } = context.selection; if (anchor.offset !== head.offset || anchor.path.join('/') !== head.path.join('/')) return failure('INVALID_SELECTION');
  let path = head.path.slice(0, -1);
  while (path.length && context.schema.nodes[context.nodeAt(path).kind]?.role !== 'block') path = path.slice(0, -1);
  if (!path.length) return failure('INVALID_SELECTION');
  const parent = path.slice(0, -1), index = path.at(-1)! + 1;
  const tree = node('table', Array.from({ length: height }, () => node('row', Array.from({ length: width }, emptyCell))));
  return success({ steps: [{ type: 'replaceChildren', path: parent, from: index, to: index, insert: flatten(tree) }], selection: textSelection(firstText(tree, [...parent, index])!) });
}
function state(context: CommandContext): CommandState { return { enabled: selectedTable(context) !== null, active: false, mixed: false }; }
function guarded(run: (context: CommandContext, input?: string) => Result<CommandOperation>): Command['execute'] { return (context, input) => { try { return run(context, input); } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_TABLE'); } }; }
function style(attribute: string, options: readonly string[], target: 'table' | 'cell' | 'column', label: string): Command {
  const color = attribute === 'border_color' || attribute === 'background';
  return { label, input: { label, options, ...(color ? { type: 'color' as const } : {}) }, state: context => {
    const selected = selectedTable(context); if (!selected) return { enabled: false, active: false, mixed: false };
    const records = target === 'table' ? [context.nodeAt(selected.grid.path)] : selectedCells(selected.grid, target === 'column' ? { ...selected.range, top: 0, bottom: selected.grid.height } : selected.range).map(cell => cell.record);
    const values = records.map(record => String(record.attributes[attribute] ?? ''));
    return { enabled: attribute !== 'scope' || records.every(record => record.kind === 'header_cell'), active: values.some(Boolean), mixed: values.some(value => value !== values[0]), value: values[0] ?? '' };
  }, execute: guarded((context, input) => {
    const value = color ? input?.toLowerCase() : input;
    if (!value || (!color && !options.includes(value))) return failure('INVALID_ATTRIBUTE');
    const selected = selectedTable(context); if (!selected) return failure('TABLE_REQUIRED');
    const entries = target === 'table' ? [{ path: selected.grid.path, record: context.nodeAt(selected.grid.path) }] : selected.grid.cells.filter(cell => target === 'column' ? cell.column < selected.range.right && cell.column + cell.colspan > selected.range.left : cell.row >= selected.range.top && cell.row < selected.range.bottom && cell.column >= selected.range.left && cell.column < selected.range.right);
    if (attribute === 'scope' && entries.some(entry => entry.record.kind !== 'header_cell')) return failure('HEADER_CELL_REQUIRED');
    if (color && entries.some(entry => {
      const domain = context.schema.nodes[entry.record.kind]?.attributes[attribute]?.domain;
      return domain?.type !== 'css' || !domain.values.includes(value);
    })) return failure('INVALID_ATTRIBUTE');
    const steps: Step[] = entries.map(entry => ({ type: 'setAttributes', path: entry.path, attributes: { ...entry.record.attributes, [attribute]: value } }));
    return success({ steps, selection: context.selection });
  }) };
}
function header(context: CommandContext, axis: 'row' | 'column'): Result<CommandOperation> {
  const value = model(context); if (!value) return failure('TABLE_REQUIRED');
  if (value.tree.record.attributes.role === 'presentation') return failure('LAYOUT_TABLE');
  const cells = value.cells.filter(cell => axis === 'row' ? cell.row < value.range.bottom && cell.row + cell.rowspan > value.range.top : cell.column < value.range.right && cell.column + cell.colspan > value.range.left);
  const remove = cells.every(cell => cell.tree.record.kind === 'header_cell');
  for (const cell of cells) { const { scope: _scope, ...attributes } = cell.tree.record.attributes; cell.tree.record = { ...cell.tree.record, kind: remove ? 'cell' : 'header_cell', attributes: { ...attributes, ...(!remove ? { scope: axis === 'row' ? 'col' : 'row' } : {}) } }; }
  return commit(context, value);
}
function caption(context: CommandContext, text = ''): Result<CommandOperation> {
  const value = model(context); if (!value) return failure('TABLE_REQUIRED');
  if (value.tree.record.attributes.role === 'presentation') return failure('LAYOUT_TABLE');
  value.tree.children = value.tree.children.filter(child => child.record.kind !== 'table_caption');
  if (text) value.tree.children.unshift(node('table_caption', [node('text', [], {}, text)]));
  return commit(context, value);
}
function layout(context: CommandContext, input = 'presentation'): Result<CommandOperation> {
  if (!['table', 'presentation'].includes(input)) return failure('INVALID_ATTRIBUTE');
  const value = model(context); if (!value) return failure('TABLE_REQUIRED');
  value.tree.record = { ...value.tree.record, attributes: { ...value.tree.record.attributes, role: input } };
  const captions = input === 'presentation' ? value.tree.children.filter(child => child.record.kind === 'table_caption') : [];
  if (input === 'presentation') {
    value.tree.children = value.tree.children.filter(child => child.record.kind !== 'table_caption');
    for (const cell of value.cells) { const { scope: _scope, ...attributes } = cell.tree.record.attributes; cell.tree.record = { ...cell.tree.record, kind: 'cell', attributes }; }
  }
  const result = commit(context, value); if (!result.ok || !captions.length) return result;
  const path = value.grid.path; const index = path.at(-1)!;
  return success({ ...result.value, steps: [...result.value.steps, { type: 'replaceChildren', path: path.slice(0, -1), from: index + 1, to: index + 1, insert: captions.flatMap(tree => flatten({ ...tree, record: { ...tree.record, kind: 'paragraph' } })) }] }, [{ code: 'TABLE_CAPTION_MOVED', message: 'Caption preserved as a paragraph after the layout table' }]);
}
function navigate(context: CommandContext, backwards: boolean): Result<CommandOperation> {
  const selected = selectedTable(context); if (!selected) return failure('TABLE_REQUIRED');
  const index = selected.grid.cells.findIndex(cell => cell.row === selected.range.top && cell.column === selected.range.left);
  const next = selected.grid.cells[index + (backwards ? -1 : 1)];
  if (next) { const position = firstText(decode(context.subtree(next.path)), next.path); return position ? success({ steps: [], selection: textSelection(position) }) : failure('INVALID_SELECTION'); }
  if (backwards) return failure('INVALID_SELECTION');
  if (!quota(selected.grid.height + 1, selected.grid.width)) return failure('QUOTA_EXCEEDED');
  const value = model(context)!; const row = value.height; insertStripe(value, 'row', row); return commit(context, value, row, 0);
}
function metadataState(context: CommandContext, type: 'row' | 'column' | 'caption' | 'layout'): CommandState {
  const selected = selectedTable(context); if (!selected) return { enabled: false, active: false, mixed: false };
  const presentation = context.nodeAt(selected.grid.path).attributes.role === 'presentation';
  if (type === 'layout') return { enabled: true, active: presentation, mixed: false, value: presentation ? 'presentation' : 'table' };
  if (type === 'caption') {
    const caption = context.childrenAt(selected.grid.path).findIndex(record => record.kind === 'table_caption');
    const text = caption < 0 ? '' : context.subtree([...selected.grid.path, caption]).map(record => record.text ?? '').join('');
    return { enabled: !presentation, active: caption >= 0, mixed: false, value: text };
  }
  const cells = selectedCells(selected.grid, type === 'row' ? { ...selected.range, left: 0, right: selected.grid.width } : { ...selected.range, top: 0, bottom: selected.grid.height });
  const count = cells.filter(cell => cell.record.kind === 'header_cell').length;
  return { enabled: !presentation, active: count === cells.length, mixed: count > 0 && count < cells.length };
}
export function tableCommands(): Record<string, Command> {
  const command = (label: string, run: (context: CommandContext, input?: string) => Result<CommandOperation>): Command => ({ label, execute: guarded(run), state });
  const commands: Record<string, Command> = {
    insertTable: { label: 'Insert table', input: { label: 'Rows x columns', value: '2x3' }, execute: guarded(insertTable), state: context => ({ enabled: context.selection.type === 'text', active: false, mixed: false }) },
    addRowBefore: command('Insert row before', context => stripe(context, 'row', false, true)), addRowAfter: command('Insert row after', context => stripe(context, 'row', false)),
    addColumnBefore: command('Insert column before', context => stripe(context, 'column', false, true)), addColumnAfter: command('Insert column after', context => stripe(context, 'column', false)),
    deleteRow: command('Delete rows', context => stripe(context, 'row', true)), deleteColumn: command('Delete columns', context => stripe(context, 'column', true)),
    selectRow: command('Select row', context => select(context, 'row')), selectColumn: command('Select column', context => select(context, 'column')), selectTable: command('Select table', context => select(context, 'table')),
    mergeCells: { ...command('Merge cells', merge), state: context => { const selected = selectedTable(context); return { enabled: !!selected && selectedCells(selected.grid, selected.range).length > 1, active: false, mixed: false }; } },
    splitCells: { ...command('Split cells', split), state: context => { const selected = selectedTable(context); return { enabled: !!selected && selectedCells(selected.grid, selected.range).some(cell => cell.rowspan > 1 || cell.colspan > 1), active: false, mixed: false }; } },
    headerRow: { ...command('Toggle header row', context => header(context, 'row')), state: context => metadataState(context, 'row') }, headerColumn: { ...command('Toggle header column', context => header(context, 'column')), state: context => metadataState(context, 'column') },
    tableCaption: { ...command('Table caption', caption), input: { label: 'Caption (empty removes it)' }, state: context => metadataState(context, 'caption') },
    tableLayout: { ...command('Table semantics', layout), input: { label: 'Table semantics', options: ['table', 'presentation'] }, state: context => metadataState(context, 'layout') },
    nextCell: { ...command('Next cell', context => navigate(context, false)), shortcut: 'Tab' }, previousCell: { ...command('Previous cell', context => navigate(context, true)), shortcut: 'Shift+Tab', state: context => { const selected = selectedTable(context); return { enabled: !!selected && (selected.range.top > 0 || selected.range.left > 0), active: false, mixed: false }; } },
    cellEnter: { ...command('Edit selected cell', context => { const selected = selectedTable(context); if (!selected || context.selection.type !== 'cells') return failure('INVALID_SELECTION'); const cell = selected.grid.slots[selected.range.top]![selected.range.left]!; const position = firstText(decode(context.subtree(cell.path)), cell.path); return position ? success({ steps: [], selection: textSelection(position) }) : failure('INVALID_SELECTION'); }), shortcut: 'Enter', state: context => ({ enabled: context.selection.type === 'cells', active: false, mixed: false }) },
    tableAlign: style('align', ['left', 'center', 'right'], 'table', 'Table alignment'), cellAlign: style('align', ['left', 'center', 'right', 'justify', 'start', 'end'], 'cell', 'Cell alignment'), cellVerticalAlign: style('vertical_align', ['top', 'middle', 'bottom', 'baseline'], 'cell', 'Cell vertical alignment'),
    tableWidth: style('width', sizes, 'table', 'Table width'), tableHeight: style('height', sizes, 'table', 'Table height'), cellWidth: style('width', sizes, 'cell', 'Cell width'), cellHeight: style('height', sizes, 'cell', 'Cell height'), columnWidth: style('width', sizes, 'column', 'Column width'),
    headerScope: style('scope', ['row', 'col', 'rowgroup', 'colgroup'], 'cell', 'Header scope'),
  };
  for (const [attribute, options] of Object.entries(borders)) for (const target of ['table', 'cell'] as const) { const suffix = attribute.split('_').map(part => part[0]!.toUpperCase() + part.slice(1)).join(''); commands[`${target}${suffix}`] = style(attribute, options, target, `${target === 'table' ? 'Table' : 'Cell'} ${attribute.replaceAll('_', ' ')}`); }
  return commands;
}
export { model, build, commit, insertStripe, quota, within };
