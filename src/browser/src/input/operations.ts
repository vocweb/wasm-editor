import type { Mark, NodeRecord, Position, Selection, Step } from '../api/types';
import type { Rendered, Renderer } from '../view/renderer';
import { replaceRange } from './range';

export function compare(a: Position, b: Position): number {
  for (let index = 0; index < Math.min(a.path.length, b.path.length); index++) {
    const difference = a.path[index]! - b.path[index]!;
    if (difference) return difference;
  }
  return a.path.length - b.path.length || a.offset - b.offset;
}
export function ordered(selection: Selection): [Position, Position] {
  if (selection.type !== 'text') throw new Error('INVALID_SELECTION');
  return compare(selection.anchor, selection.head) <= 0 ? [selection.anchor, selection.head] : [selection.head, selection.anchor];
}
export function textDifference(before: string, after: string): { from: number; to: number; insert: string } {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  if (from > 0 && /[\uD800-\uDBFF]/.test(before[from - 1]!)) from--;
  let suffix = 0;
  while (suffix < before.length - from && suffix < after.length - from && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;
  if (suffix > 0 && /[\uDC00-\uDFFF]/.test(before[before.length - suffix]!)) suffix--;
  return { from, to: before.length - suffix, insert: after.slice(from, after.length - suffix) };
}
function leaf(record: NodeRecord, text: string): NodeRecord { return { ...record, text, children: 0 }; }
export function replaceText(renderer: Renderer, selection: Selection, insert: string, marks?: readonly Mark[]): { steps: Step[]; selection: Selection } {
  const [start, end] = ordered(selection);
  const first = renderer.at(start.path);
  const last = renderer.at(end.path);
  if (first.record.text === null || last.record.text === null) throw new Error('INVALID_SELECTION');
  const parent = start.path.slice(0, -1);
  if (parent.length !== end.path.length - 1 || !parent.every((part, index) => end.path[index] === part)) return replaceRange(renderer, start, end, insert, marks);
  if (insert && marks !== undefined && JSON.stringify(marks) !== JSON.stringify(first.record.marks)) {
    const prefix = first.record.text.slice(0, start.offset);
    const suffix = last.record.text.slice(end.offset);
    const middle = [...(prefix ? [leaf(first.record, prefix)] : []), { ...leaf(first.record, insert), marks }, ...(suffix ? [leaf(last.record, suffix)] : [])];
    const position = { path: [...parent, start.path.at(-1)! + (prefix ? 1 : 0)], offset: insert.length };
    return { steps: [{ type: 'replaceChildren', path: parent, from: start.path.at(-1)!, to: end.path.at(-1)! + 1, insert: middle }], selection: { type: 'text', anchor: position, head: position } };
  }
  const position = { path: start.path, offset: start.offset + insert.length };
  if (start.path.at(-1) === end.path.at(-1)) return { steps: [{ type: 'replaceText', path: start.path, from: start.offset, to: end.offset, insert }], selection: { type: 'text', anchor: position, head: position } };
  const records = [leaf(first.record, first.record.text.slice(0, start.offset) + insert)];
  const tail = last.record.text.slice(end.offset);
  if (tail) records.push(leaf(last.record, tail));
  return { steps: [{ type: 'replaceChildren', path: parent, from: start.path.at(-1)!, to: end.path.at(-1)! + 1, insert: records }], selection: { type: 'text', anchor: position, head: position } };
}
export function splitParagraph(renderer: Renderer, selection: Selection): { steps: Step[]; selection: Selection } {
  const [start, end] = ordered(selection);
  const parentPath = start.path.slice(0, -1);
  const endParent = end.path.slice(0, -1);
  const parent = renderer.at(parentPath);
  const last = renderer.at(endParent);
  const firstLeaf = renderer.at(start.path);
  const lastLeaf = renderer.at(end.path);
  if (firstLeaf.record.text === null || lastLeaf.record.text === null) throw new Error('INVALID_SELECTION');
  const spec = renderer.schema.nodes[parent.record.kind];
  if (spec?.text_only) return replaceText(renderer, selection, '\n');
  const sameParent = parentPath.length === endParent.length && parentPath.every((part, index) => endParent[index] === part);
  if (!sameParent && (parentPath.length !== 1 || endParent.length !== 1)) throw new Error('INVALID_SELECTION');
  if (spec?.role !== 'block' || !['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(spec.html.tag)) throw new Error('INVALID_SELECTION');
  const firstIndex = start.path.at(-1)!;
  const lastIndex = end.path.at(-1)!;
  const leading = parent.children.slice(0, firstIndex).flatMap(child => renderer.records(child));
  const trailing = last.children.slice(lastIndex + 1).flatMap(child => renderer.records(child));
  const grandparent = parentPath.slice(0, -1);
  const blockIndex = parentPath.at(-1)!;
  const paragraph = Object.entries(renderer.schema.nodes).find(([, value]) => value.html.tag === 'p')?.[0];
  if (!paragraph) throw new Error('INVALID_SCHEMA');
  const position = { path: [...grandparent, blockIndex + 1, 0], offset: 0 };
  return { steps: [{ type: 'replaceChildren', path: grandparent, from: blockIndex, to: endParent.at(-1)! + 1,
    insert: [{ ...parent.record, children: firstIndex + 1 }, ...leading, leaf(firstLeaf.record, firstLeaf.record.text.slice(0, start.offset)),
      { ...last.record, kind: paragraph, attributes: {}, children: last.children.length - lastIndex }, leaf(lastLeaf.record, lastLeaf.record.text.slice(end.offset)), ...trailing] }],
    selection: { type: 'text', anchor: position, head: position } };
}
export function insertBreak(renderer: Renderer, selection: Selection): { steps: Step[]; selection: Selection } {
  const [start, end] = ordered(selection);
  const parentPath = start.path.slice(0, -1);
  if (!parentPath.every((part, index) => end.path[index] === part) || start.path.length !== end.path.length) throw new Error('INVALID_SELECTION');
  const parent = renderer.at(parentPath);
  if (renderer.schema.nodes[parent.record.kind]?.text_only) return replaceText(renderer, selection, '\n');
  const kind = Object.entries(renderer.schema.nodes).find(([, spec]) => spec.html.tag === 'br')?.[0];
  const first = renderer.at(start.path).record;
  const last = renderer.at(end.path).record;
  if (!kind || first.text === null || last.text === null) throw new Error('INVALID_SELECTION');
  const position = { path: [...parentPath, start.path.at(-1)! + 2], offset: 0 };
  return { steps: [{ type: 'replaceChildren', path: parentPath, from: start.path.at(-1)!, to: end.path.at(-1)! + 1,
    insert: [leaf(first, first.text.slice(0, start.offset)), { kind, attributes: {}, marks: [], text: null, children: 0 }, leaf(last, last.text.slice(end.offset))] }],
    selection: { type: 'text', anchor: position, head: position } };
}
export function joinBlocks(renderer: Renderer, selection: Selection, backward: boolean): { steps: Step[]; selection: Selection } | null {
  const [start] = ordered(selection);
  let branch = renderer.at(start.path.slice(0, -1));
  while (branch.path.length) {
    const parent = renderer.at(branch.path.slice(0, -1));
    if (['table', 'row'].includes(renderer.schema.nodes[parent.record.kind]!.role)) return null;
    const adjacent = parent.children[branch.path.at(-1)! + (backward ? -1 : 1)];
    if (adjacent) {
      const phrasing = (node: Rendered) => ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(renderer.schema.nodes[node.record.kind]!.html.tag);
      if (branch.record.kind !== adjacent.record.kind && !(phrasing(branch) && phrasing(adjacent))) return null;
      const leaves = textLeaves(adjacent);
      const edge = backward ? leaves.at(-1) : leaves[0];
      if (!edge) return null;
      const other = { path: edge.path, offset: backward ? edge.record.text!.length : 0 };
      return replaceRange(renderer, backward ? other : start, backward ? start : other, '');
    }
    branch = parent;
  }
  return null;
}
export function blockOf(renderer: Renderer, path: readonly number[]): Rendered {
  let current = [...path];
  while (current.length) {
    const node = renderer.at(current);
    if (renderer.schema.nodes[node.record.kind]?.role === 'block') return node;
    current = current.slice(0, -1);
  }
  throw new Error('INVALID_SELECTION');
}
export function textLeaves(node: Rendered): Rendered[] {
  const result: Rendered[] = [];
  const visit = (entry: Rendered) => { if (entry.record.text !== null) result.push(entry); else entry.children.forEach(visit); };
  visit(node);
  return result;
}
export function offsetPosition(leaves: readonly Rendered[], offset: number): Position {
  for (const leaf of leaves) {
    const length = leaf.record.text!.length;
    if (offset <= length) return { path: leaf.path, offset };
    offset -= length;
  }
  const last = leaves.at(-1);
  if (!last) throw new Error('INVALID_POSITION');
  return { path: last.path, offset: last.record.text!.length };
}
