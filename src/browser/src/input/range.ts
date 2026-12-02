import type { Mark, NodeRecord, Position, Selection, Step } from '../api/types';
import type { Rendered, Renderer } from '../view/renderer';

type Slice = { record: NodeRecord; children: readonly Slice[]; caret?: number };

// 選択境界だけを切り出し、list/quote 内でも選択外の構造を残す。
// Chỉ cắt các nhánh ở biên vùng chọn để giữ cấu trúc ngoài vùng chọn trong list hoặc quote.
export function replaceRange(renderer: Renderer, start: Position, end: Position, insert: string, marks?: readonly Mark[]): { steps: Step[]; selection: Selection } {
  let depth = 0;
  while (depth < Math.min(start.path.length, end.path.length) && start.path[depth] === end.path[depth]) depth++;
  const parent = start.path.slice(0, depth);
  const first = start.path[depth]!;
  const last = end.path[depth]!;
  function cut(node: Rendered, position: Position, before: boolean): Slice[] {
    if (node.record.text !== null) {
      const value = before ? node.record.text.slice(0, position.offset) : node.record.text.slice(position.offset);
      if (!before) return [{ record: { ...node.record, text: value }, children: [] }];
      if (insert && marks !== undefined && JSON.stringify(marks) !== JSON.stringify(node.record.marks)) {
        return [...(value ? [{ record: { ...node.record, text: value }, children: [] }] : []), { record: { ...node.record, text: insert, marks }, children: [], caret: insert.length }];
      }
      return [{ record: { ...node.record, text: value + insert }, children: [], caret: value.length + insert.length }];
    }
    const index = position.path[node.path.length]!;
    const edge = node.children[index];
    if (!edge) throw new Error('INVALID_SELECTION');
    const children = before ? [...node.children.slice(0, index), ...cut(edge, position, before)] : [...cut(edge, position, before), ...node.children.slice(index + 1)];
    return [{ record: node.record, children }];
  }
  const phrasing = (node: Slice) => ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(renderer.schema.nodes[node.record.kind]!.html.tag);
  function merge(left: readonly Slice[], right: readonly Slice[]): Slice[] {
    const a = left.at(-1); const b = right[0];
    if (!a || !b) return [...left, ...right];
    let joined: Slice | undefined;
    if (a.record.text !== null && b.record.text !== null && JSON.stringify(a.record.marks) === JSON.stringify(b.record.marks)) joined = { record: { ...a.record, text: a.record.text + b.record.text }, children: [], ...(a.caret !== undefined ? { caret: a.caret } : b.caret !== undefined ? { caret: a.record.text.length + b.caret } : {}) };
    else if (a.record.text === null && b.record.text === null && !renderer.schema.nodes[a.record.kind]!.atom && (a.record.kind === b.record.kind || phrasing(a) && phrasing(b))) joined = { record: a.record, children: merge(a.children, b.children) };
    return joined ? [...left.slice(0, -1), joined, ...right.slice(1)] : [...left, ...right];
  }
  const result = merge(cut(renderer.at([...parent, first]), start, true), cut(renderer.at([...parent, last]), end, false));
  const records: NodeRecord[] = [];
  let caret: Position | undefined;
  function flatten(node: Slice, path: number[]) {
    records.push({ ...node.record, children: node.children.length });
    if (node.caret !== undefined) caret = { path, offset: node.caret };
    node.children.forEach((child, index) => flatten(child, [...path, index]));
  }
  result.forEach((node, index) => flatten(node, [...parent, first + index]));
  if (!caret) throw new Error('INVALID_SELECTION');
  return { steps: [{ type: 'replaceChildren', path: parent, from: first, to: last + 1, insert: records }], selection: { type: 'text', anchor: caret, head: caret } };
}
