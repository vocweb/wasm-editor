import { failure, success } from '../../../browser/src/api/types';
import type { CommandContext, CommandOperation, Mark, NodeRecord, Position, Result, Step } from '../../../browser/src/api/types';

export function comparePaths(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const difference = left[index]! - right[index]!;
    if (difference) return difference;
  }
  return left.length - right.length;
}
export function comparePositions(left: Position, right: Position): number { return comparePaths(left.path, right.path) || left.offset - right.offset; }
export function collapsed(context: CommandContext): boolean { return context.selection.type === 'text' && comparePositions(context.selection.anchor, context.selection.head) === 0; }
export interface SelectedText { readonly path: readonly number[]; readonly record: NodeRecord; readonly from: number; readonly to: number }
export function selectedText(context: CommandContext): readonly SelectedText[] {
  if (context.selection.type !== 'text') return [];
  const { anchor, head } = context.selection;
  const [start, end] = comparePositions(anchor, head) <= 0 ? [anchor, head] : [head, anchor];
  if (comparePaths(start.path, end.path) === 0) {
    const record = context.nodeAt(start.path);
    return record.text === null ? [] : [{ path: start.path, record, from: start.offset, to: end.offset }];
  }
  const result: SelectedText[] = [];
  function visit(path: readonly number[], record: NodeRecord): void {
    if (comparePaths(path, end.path) > 0) return;
    if (comparePaths(path, start.path) < 0 && !path.every((part, index) => start.path[index] === part)) return;
    if (record.text !== null) {
      const from = comparePaths(path, start.path) === 0 ? start.offset : 0;
      const to = comparePaths(path, end.path) === 0 ? end.offset : record.text.length;
      if (to > from || record.text.length === 0 || (comparePositions(start, end) === 0 && comparePaths(path, start.path) === 0)) result.push({ path, record, from, to });
      return;
    }
    context.childrenAt(path).forEach((child, index) => visit([...path, index], child));
  }
  let depth = 0;
  while (depth < Math.min(start.path.length, end.path.length) && start.path[depth] === end.path[depth]) depth++;
  const scope = start.path.slice(0, depth);
  visit(scope, context.nodeAt(scope));
  return result;
}
export function caretMarks(context: CommandContext): readonly Mark[] {
  if (context.storedMarks !== undefined) return context.storedMarks;
  return context.selection.type === 'text' ? context.nodeAt(context.selection.head.path).marks : [];
}
export function mapSelectedText(context: CommandContext, transform: (selected: SelectedText) => NodeRecord): Result<CommandOperation> {
  if (context.selection.type !== 'text') return failure('INVALID_SELECTION');
  const steps: Step[] = [];
  let anchor = context.selection.anchor; let head = context.selection.head;
  const forward = comparePositions(anchor, head) <= 0;
  for (const selected of [...selectedText(context)].reverse()) {
    const { path, record, from, to } = selected;
    if (to === from || record.text === null) continue;
    const replacement = transform(selected);
    if (replacement.text === record.text.slice(from, to) && JSON.stringify(replacement.marks) === JSON.stringify(record.marks)) continue;
    const parent = path.slice(0, -1); const index = path.at(-1)!;
    const insert: NodeRecord[] = [];
    if (from > 0) insert.push({ ...record, text: record.text.slice(0, from) });
    const middle = insert.length;
    insert.push(replacement);
    if (to < record.text.length) insert.push({ ...record, text: record.text.slice(to) });
    steps.push({ type: 'replaceChildren', path: parent, from: index, to: index + 1, insert });
    function map(position: Position, isStart: boolean): Position {
      if (comparePaths(position.path, path) === 0) {
        if (position.offset < from || (position.offset === from && !isStart && from > 0)) return position;
        if (position.offset > to || (position.offset === to && isStart && to < record.text!.length)) return { path: [...parent, index + middle + 1], offset: position.offset - to };
        return { path: [...parent, index + middle], offset: position.offset === to ? (replacement.text?.length ?? 0) : Math.min(position.offset - from, replacement.text?.length ?? 0) };
      }
      if (position.path.length > parent.length && parent.every((part, depth) => position.path[depth] === part) && position.path[parent.length]! > index) {
        const mapped = [...position.path]; mapped[parent.length] = mapped[parent.length]! + insert.length - 1; return { ...position, path: mapped };
      }
      return position;
    }
    anchor = map(anchor, forward); head = map(head, !forward);
  }
  return success({ steps, selection: { type: 'text', anchor, head } });
}
export function mapMarks(context: CommandContext, transform: (marks: readonly Mark[]) => readonly Mark[]): Result<CommandOperation> {
  if (context.selection.type !== 'text') return failure('INVALID_SELECTION');
  if (collapsed(context)) return success({ steps: [], storedMarks: transform(caretMarks(context)) });
  return mapSelectedText(context, selected => ({ ...selected.record, text: selected.record.text!.slice(selected.from, selected.to), marks: transform(selected.record.marks) }));
}
