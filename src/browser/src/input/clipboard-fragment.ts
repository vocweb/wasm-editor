import { failure, success } from '../api/types';
import type { CommandContext, CommandOperation, Diagnostic, NodeRecord, Position, Result, Schema, Selection, Step } from '../api/types';
import { compare, ordered } from './operations';
import { uniqueFragment } from './fragment';

interface Tree { record: NodeRecord; children: Tree[]; origin?: readonly number[]; point?: number }
const text = (value = ''): Tree => ({ record: { kind: 'text', attributes: {}, marks: [], text: value, children: 0 }, children: [] });
const paragraph = (): Tree => ({ record: { kind: 'paragraph', attributes: {}, marks: [], text: null, children: 1 }, children: [text()] });
const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((part, index) => part === b[index]);
function decode(records: readonly NodeRecord[]): Tree {
  let cursor = 0;
  function visit(path: readonly number[]): Tree {
    const record = records[cursor++]; if (!record) throw new Error('INVALID_DOCUMENT');
    return { record, origin: path, children: Array.from({ length: record.children }, (_, index) => visit([...path, index])) };
  }
  const root = visit([]); if (cursor !== records.length) throw new Error('INVALID_DOCUMENT'); return root;
}
function flatten(tree: Tree): NodeRecord[] { return [{ ...tree.record, children: tree.children.length }, ...tree.children.flatMap(flatten)]; }
function at(root: Tree, path: readonly number[]): Tree { let node = root; for (const part of path) { const child = node.children[part]; if (!child) throw new Error('INVALID_POSITION'); node = child; } return node; }
function length(node: Tree): number { return node.record.text?.length ?? 1; }
function position(root: Tree, point: Position): Tree {
  const node = at(root, point.path);
  if (node.children.length || !Number.isInteger(point.offset) || point.offset < 0 || point.offset > length(node)) throw new Error('INVALID_POSITION');
  if (node.record.text !== null && point.offset > 0 && point.offset < node.record.text.length && /[\uD800-\uDBFF]/.test(node.record.text[point.offset - 1]!) && /[\uDC00-\uDFFF]/.test(node.record.text[point.offset]!)) throw new Error('INVALID_POSITION');
  return node;
}
function bounds(node: Tree): [Position, Position] {
  if (!node.children.length) return [{ path: node.origin!, offset: 0 }, { path: node.origin!, offset: length(node) }];
  return [bounds(node.children[0]!)[0], bounds(node.children.at(-1)!)[1]];
}
// figure の画像を選ぶ操作は caption を含む widget 選択とし、不正な caption 単体を残さない。
// Coi chọn ảnh trong figure là chọn widget kèm chú thích để không để lại chú thích đứng riêng không hợp lệ.
function widgetSelection(root: Tree, selection: Selection, schema: Schema): Selection {
  let [start, end] = ordered(selection);
  if (compare(start, end) === 0) return selection;
  function visit(node: Tree) {
    const image = node.children[0];
    if (schema.nodes[node.record.kind]!.html.tag === 'figure' && !schema.nodes[node.record.kind]!.atom && image && schema.nodes[image.record.kind]!.html.tag === 'img') {
      const [imageStart, imageEnd] = bounds(image);
      if (compare(end, imageStart) > 0 && compare(start, imageEnd) < 0) {
        const [first, last] = bounds(node);
        if (compare(first, start) < 0) start = first;
        if (compare(last, end) > 0) end = last;
      }
    }
    node.children.forEach(visit);
  }
  visit(root);
  return { type: 'text', anchor: start, head: end };
}
function fill(node: Tree, schema: Schema): Tree {
  if (node.children.length || schema.nodes[node.record.kind]!.min_children === 0) return node;
  const spec = schema.nodes[node.record.kind]!;
  node.children = spec.children.includes('text') ? [text()] : spec.html.tag === 'ul' || spec.html.tag === 'ol' ? [{ record: { kind: 'list_item', attributes: {}, marks: [], text: null, children: 1 }, children: [paragraph()] }] : [paragraph()];
  return node;
}
function empty(node: Tree, schema: Schema): Tree {
  if (schema.nodes[node.record.kind]!.role === 'cell') return { record: node.record, children: [paragraph()] };
  if (node.record.text !== null) return { record: { ...node.record, text: '' }, children: [] };
  const children = node.children.map(child => empty(child, schema)).filter(child => !schema.nodes[child.record.kind]!.atom);
  return fill({ record: node.record, children }, schema);
}
function plain(node: Tree, schema: Schema): string {
  if (node.record.text !== null) return node.record.text;
  const spec = schema.nodes[node.record.kind]!;
  if (spec.html.tag === 'br') return '\n';
  if (spec.atom) return String(node.record.attributes.label ?? node.record.attributes.alt ?? node.record.attributes.value ?? '');
  const separator = spec.role === 'row' ? '\t' : spec.children.includes('text') ? '' : '\n';
  return node.children.map(child => plain(child, schema)).join(separator);
}

// document の継承属性を断片へ具体化し、貼付け先の文書設定を上書きしない。
// Cụ thể hóa thuộc tính kế thừa của tài liệu vào fragment để không ghi đè cấu hình tài liệu đích.
function inheritMetadata(root: Tree, schema: Schema): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const mapping of ['lang', 'dir']) {
    const source = Object.entries(schema.nodes[root.record.kind]!.html.attributes).find(([, value]) => value === mapping)?.[0];
    const value = source ? root.record.attributes[source] : undefined;
    if (value === undefined) continue;
    for (const child of root.children) {
      const target = Object.entries(schema.nodes[child.record.kind]!.html.attributes).find(([, value]) => value === mapping)?.[0];
      if (target) { if (child.record.attributes[target] === undefined) child.record = { ...child.record, attributes: { ...child.record.attributes, [target]: value } }; }
      else diagnostics.push({ code: 'CLIPBOARD_METADATA_DROPPED', message: `${mapping} cannot be represented on ${child.record.kind}` });
    }
  }
  root.record = { ...root.record, attributes: {} };
  return diagnostics;
}
function visitTree(root: Tree, visit: (node: Tree) => void): void { visit(root); root.children.forEach(child => visitTree(child, visit)); }
function footnotes(root: Tree, schema: Schema): void {
  const refs = new Map<string, Tree>(), definitions = new Map<string, Tree>();
  visitTree(root, node => { if (node.record.kind === 'footnote_ref') refs.set(String(node.record.attributes.id), node); if (node.record.kind === 'footnote_definition') definitions.set(String(node.record.attributes.id), node); });
  const valid = (node: Tree) => node.record.kind === 'footnote_ref' ? definitions.get(String(node.record.attributes.reference))?.record.attributes.reference === node.record.attributes.id : node.record.kind === 'footnote_definition' ? refs.get(String(node.record.attributes.reference))?.record.attributes.reference === node.record.attributes.id : true;
  function prune(node: Tree): void { node.children = node.children.filter(valid); node.children.forEach(prune); fill(node, schema); }
  prune(root);
  let number = 0;
  visitTree(root, node => {
    if (node.record.kind !== 'footnote_ref') return;
    node.record = { ...node.record, attributes: { ...node.record.attributes, number: ++number } };
    const definition = definitions.get(String(node.record.attributes.reference));
    if (definition) definition.record = { ...definition.record, attributes: { ...definition.record.attributes, number } };
  });
}
function carryFootnotes(fragment: Tree, source: Tree): void {
  const definitions = new Map<string, Tree>(), references = new Set<string>();
  visitTree(source, node => { if (node.record.kind === 'footnote_definition') definitions.set(String(node.record.attributes.id), node); });
  visitTree(fragment, node => { if (node.record.kind === 'footnote_ref') references.add(String(node.record.attributes.reference)); });
  function strip(node: Tree): void {
    node.children = node.children.flatMap(child => child.record.kind === 'footnote_definition' ? references.has(String(child.record.attributes.id)) ? [] : child.children : [child]);
    if (node.record.kind === 'document_title') node.record = { ...node.record, kind: 'heading1' };
    node.children.forEach(strip);
  }
  strip(fragment);
  for (const id of references) { const definition = definitions.get(id); if (!definition) throw new Error('INVALID_FOOTNOTE'); fragment.children.push(decode(flatten(definition))); }
}
function insertPortable(root: Tree, point: Position, records: readonly NodeRecord[], schema: Schema): Position {
  const incoming = decode(records), definitions = incoming.children.filter(node => node.record.kind === 'footnote_definition');
  incoming.children = incoming.children.filter(node => node.record.kind !== 'footnote_definition');
  if (!incoming.children.length) throw new Error('INVALID_FRAGMENT');
  const caret = insert(root, point, flatten(incoming), schema);
  root.children.push(...definitions); footnotes(root, schema);
  return caret;
}

// DOM の装飾ではなく確定モデルを切り出し、選択外の文字や NodeView を clipboard へ漏らさない。
// Cắt từ mô hình đã chốt thay vì DOM trang trí để clipboard không lộ chữ ngoài vùng chọn hoặc NodeView.
export function selectClipboard(context: CommandContext): Result<{ document: readonly NodeRecord[]; text: string }> {
  try {
    const root = decode(context.subtree([])), [start, end] = ordered(widgetSelection(root, context.selection, context.schema));
    if (compare(start, end) === 0) return failure('EMPTY_SELECTION');
    position(root, start); position(root, end);
    function slice(node: Tree): Tree | null {
      const [first, last] = bounds(node);
      if (compare(last, start) <= 0 || compare(first, end) >= 0) return null;
      if (node.record.text !== null) {
        const from = same(node.origin!, start.path) ? start.offset : 0, to = same(node.origin!, end.path) ? end.offset : node.record.text.length;
        return { record: { ...node.record, text: node.record.text.slice(from, to) }, children: [] };
      }
      if (context.schema.nodes[node.record.kind]!.atom) return { record: node.record, children: [] };
      const preserveGrid = ['table', 'row'].includes(context.schema.nodes[node.record.kind]!.role);
      const children = node.children.flatMap(child => { const selected = slice(child); return selected ? [selected] : preserveGrid && context.schema.nodes[child.record.kind]!.role !== 'caption' ? [empty(child, context.schema)] : []; });
      if (context.schema.nodes[node.record.kind]!.html.tag === 'figure' && !children.some(child => context.schema.nodes[child.record.kind]!.html.tag === 'img')) {
        const caption = children.find(child => context.schema.nodes[child.record.kind]!.html.tag === 'figcaption');
        const kind = Object.entries(context.schema.nodes).find(([, spec]) => spec.html.tag === 'p')?.[0];
        if (caption && kind) return { record: { ...caption.record, kind, attributes: Object.fromEntries(Object.entries(caption.record.attributes).filter(([key]) => key in context.schema.nodes[kind]!.attributes)) }, children: caption.children };
      }
      return fill({ record: node.record, children }, context.schema);
    }
    const fragment = slice(root); if (!fragment) return failure('EMPTY_SELECTION');
    carryFootnotes(fragment, root);
    const diagnostics = inheritMetadata(fragment, context.schema);
    return success({ document: flatten(fragment), text: plain(fragment, context.schema) }, diagnostics);
  } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_SELECTION'); }
}
function locate(root: Tree, predicate: (node: Tree) => boolean): Position | null {
  let found: Position | null = null;
  function visit(node: Tree, path: readonly number[]) { if (predicate(node)) found = { path, offset: node.point ?? 0 }; node.children.forEach((child, index) => visit(child, [...path, index])); }
  visit(root, []); return found;
}
function remove(root: Tree, selection: Selection, schema: Schema, target?: Position): Position {
  const [start, end] = ordered(widgetSelection(root, selection, schema));
  const boundaries = [start, end].filter(point => position(root, point).record.text !== null);
  const firstPath = start.path.slice(0, -1), lastPath = end.path.slice(0, -1);
  const siblings = firstPath.length > 0 && firstPath.length === lastPath.length && same(firstPath.slice(0, -1), lastPath.slice(0, -1)) && !same(firstPath, lastPath);
  const left = siblings ? at(root, firstPath) : null, right = siblings ? at(root, lastPath) : null;
  const container = siblings ? at(root, firstPath.slice(0, -1)) : null;
  if (target) position(root, target).point = target.offset;
  function trim(node: Tree, isRoot = false): Tree | null {
    const [first, last] = bounds(node);
    if (compare(last, start) <= 0 || compare(first, end) >= 0) return node;
    if (node.record.text !== null) {
      const from = same(node.origin!, start.path) ? start.offset : 0, to = same(node.origin!, end.path) ? end.offset : node.record.text.length;
      const value = node.record.text.slice(0, from) + node.record.text.slice(to);
      if (node.point !== undefined && node.point >= to) node.point -= to - from;
      node.record = { ...node.record, text: value }; return node;
    }
    const boundary = boundaries.some(point => node.origin!.every((part, index) => part === point.path[index]));
    if (!isRoot && !boundary && compare(first, start) >= 0 && compare(last, end) <= 0) return null;
    if (schema.nodes[node.record.kind]!.atom) return null;
    const grid = ['table', 'row'].includes(schema.nodes[node.record.kind]!.role);
    const figure = schema.nodes[node.record.kind]!.html.tag === 'figure' && node.children.some(child => schema.nodes[child.record.kind]!.html.tag === 'img');
    node.children = node.children.flatMap(child => { const kept = trim(child); return kept ? [kept] : grid ? [empty(child, schema)] : []; });
    if (figure && !node.children.some(child => schema.nodes[child.record.kind]!.html.tag === 'img')) return null;
    return fill(node, schema);
  }
  trim(root, true);
  footnotes(root, schema);
  if (left && right && container && [left, right].every(node => /^(?:p|h[1-6])$/.test(schema.nodes[node.record.kind]!.html.tag))) {
    const from = container.children.indexOf(left), to = container.children.indexOf(right);
    if (from >= 0 && to > from) { left.children.push(...right.children); container.children.splice(from, to - from + 1, left); }
  }
  const mapped = target ? locate(root, node => node.point !== undefined) : locate(root, node => !!node.origin && same(node.origin, start.path));
  if (mapped) { const node = at(root, mapped.path); return { path: mapped.path, offset: target ? mapped.offset : Math.min(start.offset, length(node)) }; }
  const leaves: Position[] = [];
  function visit(node: Tree, path: readonly number[]) { if (node.record.text !== null || schema.nodes[node.record.kind]!.atom) leaves.push({ path, offset: 0 }); else node.children.forEach((child, index) => visit(child, [...path, index])); }
  visit(root, []); if (target || !leaves.length) throw new Error('INVALID_DROP_TARGET'); return leaves.find(value => compare(value, start) >= 0) ?? { path: leaves.at(-1)!.path, offset: length(at(root, leaves.at(-1)!.path)) };
}
function operation(root: Tree, context: CommandContext, caret: Position): CommandOperation {
  const before = decode(context.subtree([])), steps: Step[] = [];
  const equal = (a: Tree, b: Tree) => JSON.stringify(flatten(a)) === JSON.stringify(flatten(b));
  function diff(a: Tree, b: Tree, path: readonly number[]) {
    if (equal(a, b)) return;
    if (a.record.text !== null && b.record.text !== null) {
      steps.push({ type: 'replaceText', path, from: 0, to: a.record.text.length, insert: b.record.text }); return;
    }
    const aligned = a.children.length === b.children.length && a.children.every((child, index) => child.record.kind === b.children[index]!.record.kind && JSON.stringify(child.record.attributes) === JSON.stringify(b.children[index]!.record.attributes) && JSON.stringify(child.record.marks) === JSON.stringify(b.children[index]!.record.marks));
    if (aligned) { a.children.forEach((child, index) => diff(child, b.children[index]!, [...path, index])); return; }
    let from = 0, to = a.children.length, end = b.children.length;
    while (from < to && from < end && equal(a.children[from]!, b.children[from]!)) from++;
    while (to > from && end > from && equal(a.children[to - 1]!, b.children[end - 1]!)) { to--; end--; }
    steps.push({ type: 'replaceChildren', path, from, to, insert: b.children.slice(from, end).flatMap(flatten) });
  }
  diff(before, root, []);
  return { steps, selection: { type: 'text', anchor: caret, head: caret } };
}
export function clearClipboard(context: CommandContext): Result<CommandOperation> {
  try { const root = decode(context.subtree([])); return success(operation(root, context, remove(root, context.selection, context.schema))); }
  catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_SELECTION'); }
}
function insert(root: Tree, point: Position, fragment: readonly NodeRecord[], schema: Schema): Position {
  const leaf = position(root, point), parentPath = point.path.slice(0, -1), parent = at(root, parentPath), index = point.path.at(-1)!;
  const incoming = decode(fragment).children;
  if (schema.nodes[leaf.record.kind]!.atom && !schema.nodes[parent.record.kind]!.children.includes('text') && incoming.every(child => schema.nodes[parent.record.kind]!.children.includes(schema.nodes[child.record.kind]!.role))) {
    const from = index + point.offset;
    parent.children.splice(from, 0, ...incoming);
    let last = incoming.at(-1)!; const path = [...parentPath, from + incoming.length - 1];
    while (last.children.length) { path.push(last.children.length - 1); last = last.children.at(-1)!; }
    return { path, offset: length(last) };
  }
  if (schema.nodes[parent.record.kind]!.text_only && leaf.record.text !== null) {
    const value = plain({ record: { ...root.record, children: incoming.length }, children: incoming }, schema);
    leaf.record = { ...leaf.record, text: leaf.record.text.slice(0, point.offset) + value + leaf.record.text.slice(point.offset) };
    return { path: point.path, offset: point.offset + value.length };
  }
  const split = leaf.record.text !== null ? [{ ...leaf, record: { ...leaf.record, text: leaf.record.text.slice(0, point.offset) } }, { ...leaf, record: { ...leaf.record, text: leaf.record.text.slice(point.offset) } }] : point.offset === 0 ? [text(), leaf] : [leaf, text()];
  const inline = incoming.length === 1 && schema.nodes[incoming[0]!.record.kind]!.html.tag === 'p' && Object.keys(incoming[0]!.record.attributes).length === 0;
  if (inline && schema.nodes[parent.record.kind]!.children.includes('text') && !schema.nodes[parent.record.kind]!.text_only) {
    const children = incoming[0]!.children;
    parent.children.splice(index, 1, split[0]!, ...children, split[1]!);
    return { path: [...parentPath, index + children.length + 1], offset: 0 };
  }
  if (!parentPath.length || !schema.nodes[parent.record.kind]!.children.includes('text') || schema.nodes[parent.record.kind]!.text_only) throw new Error('INVALID_DROP_TARGET');
  const container = at(root, parentPath.slice(0, -1)), block = parentPath.at(-1)!;
  const trailing = { ...parent.record.attributes };
  for (const [name, mapping] of Object.entries(schema.nodes[parent.record.kind]!.html.attributes)) if (mapping === 'id') delete trailing[name];
  const left: Tree = { record: parent.record, children: [...parent.children.slice(0, index), split[0]!] };
  const right: Tree = { record: { ...parent.record, attributes: trailing }, children: [split[1]!, ...parent.children.slice(index + 1)] };
  container.children.splice(block, 1, left, ...incoming, right);
  return { path: [...parentPath.slice(0, -1), block + incoming.length + 1, 0], offset: 0 };
}

// atom や構造を跨ぐ選択も同じモデル置換で扱い、先に DOM を壊さない。
// Thay vùng chọn chứa atom hoặc băng qua cấu trúc trên cùng mô hình, không sửa DOM trước.
export function pasteClipboard(context: CommandContext, document: readonly NodeRecord[]): Result<CommandOperation> {
  try {
    const root = decode(context.subtree([])), [start, end] = ordered(widgetSelection(root, context.selection, context.schema));
    const point = compare(start, end) === 0 ? start : remove(root, context.selection, context.schema);
    const incoming = decode(document), diagnostics = inheritMetadata(incoming, context.schema);
    const caret = insertPortable(root, point, uniqueFragment(flatten(incoming), flatten(root), context.schema), context.schema);
    return success(operation(root, context, caret), diagnostics);
  } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_SELECTION'); }
}

// 削除後のモデル上で drop 位置を写像し、移動の全変更を一つの検証済み transaction にする。
// Ánh xạ điểm thả trên mô hình sau xóa để toàn bộ di chuyển nằm trong một transaction được kiểm tra.
export function dropClipboard(context: CommandContext, document: readonly NodeRecord[], target: Position, source?: Selection): Result<CommandOperation> {
  try {
    const root = decode(context.subtree([])); position(root, target);
    let point = target;
    if (source) {
      const [start, end] = ordered(widgetSelection(root, source, context.schema));
      if (compare(target, start) >= 0 && compare(target, end) <= 0) return failure('INVALID_DROP_TARGET');
      point = remove(root, source, context.schema, target);
    }
    const incoming = decode(document), diagnostics = inheritMetadata(incoming, context.schema);
    const portable = uniqueFragment(flatten(incoming), flatten(root), context.schema);
    const caret = insertPortable(root, point, portable, context.schema);
    return success(operation(root, context, caret), diagnostics);
  } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_DROP_TARGET'); }
}
