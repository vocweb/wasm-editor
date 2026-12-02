import type { Attributes, CommandContext, CommandOperation, NodeRecord, Position, Step } from '../../../browser/src/api/types';

export interface DocumentTree { record: NodeRecord; children: DocumentTree[] }
export interface Heading { readonly path: readonly number[]; readonly level: number; readonly text: string; readonly id?: string }
export function readTree(records: readonly NodeRecord[]): DocumentTree {
  let cursor = 0;
  const visit = (): DocumentTree => { const record = records[cursor++]; if (!record) throw new Error('INVALID_DOCUMENT'); return { record, children: Array.from({ length: record.children }, visit) }; };
  const root = visit(); if (cursor !== records.length) throw new Error('INVALID_DOCUMENT'); return root;
}
export function flatten(tree: DocumentTree): NodeRecord[] { return [{ ...tree.record, children: tree.children.length }, ...tree.children.flatMap(flatten)]; }
export function branch(kind: string, children: DocumentTree[], attributes: Attributes = {}): DocumentTree { return { record: { kind, attributes, children: children.length, text: null, marks: [] }, children }; }
export function text(value: string): DocumentTree { return { record: { kind: 'text', attributes: {}, children: 0, text: value, marks: [] }, children: [] }; }
export function walk(root: DocumentTree, visit: (node: DocumentTree, path: readonly number[]) => void, path: readonly number[] = []): void { visit(root, path); root.children.forEach((child, index) => walk(child, visit, [...path, index])); }
export function textContent(tree: DocumentTree): string { return tree.record.text ?? (tree.record.kind === 'mention' ? `@${String(tree.record.attributes.label)}` : tree.record.kind === 'footnote_ref' ? '' : tree.children.map(textContent).join('')); }
export function headings(root: DocumentTree, title = true): Heading[] {
  const result: Heading[] = [];
  function visit(node: DocumentTree, path: readonly number[]) {
    if (['table_of_contents', 'footnote_definition'].includes(node.record.kind)) return;
    const level = node.record.kind === 'document_title' ? title ? 1 : 0 : /^heading[1-6]$/.test(node.record.kind) ? Number(node.record.kind.at(-1)) : 0;
    if (level) result.push({ path, level, text: textContent(node), ...(typeof node.record.attributes.id === 'string' ? { id: node.record.attributes.id } : {}) });
    node.children.forEach((child, index) => visit(child, [...path, index]));
  }
  visit(root, []); return result;
}
export function at(root: DocumentTree, path: readonly number[]): DocumentTree { let node = root; for (const part of path) { const child = node.children[part]; if (!child) throw new Error('INVALID_POSITION'); node = child; } return node; }
export function firstPosition(root: DocumentTree, path: readonly number[] = []): Position {
  if (!root.children.length) return { path, offset: 0 };
  return firstPosition(root.children[0]!, [...path, 0]);
}
export function occupiedIds(context: CommandContext): Set<string> {
  const occupied = new Set<string>();
  const collect = (attributes: Attributes, bindings: Readonly<Record<string, string>>) => {
    for (const [name, mapping] of Object.entries(bindings)) {
      const value = attributes[name]; if (typeof value !== 'string') continue;
      if (mapping === 'id' || mapping === 'reference') occupied.add(value);
      if (mapping === 'href' && value.startsWith('#')) { try { occupied.add(decodeURIComponent(value.slice(1))); } catch { occupied.add(value.slice(1)); } }
    }
  };
  for (const record of context.subtree([])) { collect(record.attributes, context.schema.nodes[record.kind]!.html.attributes); for (const mark of record.marks) collect(mark.attributes, context.schema.marks[mark.kind]!.html.attributes); }
  return occupied;
}
export function freshId(occupied: Set<string>, prefix: string): string { let index = 1; while (occupied.has(`${prefix}-${index}`)) index++; const id = `${prefix}-${index}`; occupied.add(id); return id; }
export function documentOperation(context: CommandContext, root: DocumentTree): CommandOperation {
  const before = readTree(context.subtree([])), steps: Step[] = [];
  const equal = (a: DocumentTree, b: DocumentTree) => JSON.stringify(flatten(a)) === JSON.stringify(flatten(b));
  function diff(a: DocumentTree, b: DocumentTree, path: readonly number[]) {
    if (equal(a, b)) return;
    if (a.record.text !== null && b.record.text !== null) {
      if (a.record.text !== b.record.text) steps.push({ type: 'replaceText', path, from: 0, to: a.record.text.length, insert: b.record.text });
      if (JSON.stringify(a.record.marks) !== JSON.stringify(b.record.marks)) steps.push({ type: 'setMarks', path, marks: b.record.marks });
      return;
    }
    if (JSON.stringify(a.record.attributes) !== JSON.stringify(b.record.attributes)) steps.push({ type: 'setAttributes', path, attributes: b.record.attributes });
    if (a.children.length === b.children.length && a.children.every((child, index) => child.record.kind === b.children[index]!.record.kind)) { a.children.forEach((child, index) => diff(child, b.children[index]!, [...path, index])); return; }
    let from = 0, to = a.children.length, end = b.children.length;
    while (from < to && from < end && equal(a.children[from]!, b.children[from]!)) from++;
    while (to > from && end > from && equal(a.children[to - 1]!, b.children[end - 1]!)) { to--; end--; }
    steps.push({ type: 'replaceChildren', path, from, to, insert: b.children.slice(from, end).flatMap(flatten) });
  }
  diff(before, root, []); return { steps };
}
