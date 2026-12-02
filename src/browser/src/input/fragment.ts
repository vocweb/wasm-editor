import type { Attributes, CommandOperation, HtmlRule, NodeRecord, Schema, Selection } from '../api/types';
import type { Renderer } from '../view/renderer';
import { ordered } from './operations';

// コピーされた断片だけの ID と参照を付け替え、既存リンクの宛先を変えない。
// Chỉ đổi ID và tham chiếu trong fragment được sao chép, không đổi đích liên kết đang có.
export function uniqueFragment(records: readonly NodeRecord[], existing: readonly NodeRecord[], schema: Schema): readonly NodeRecord[] {
  const occupied = new Set<string>();
  const remapped = new Map<string, string>();
  const identifiers = (attributes: Attributes, rule: HtmlRule, visit: (id: string) => void) => {
    for (const [name, mapping] of Object.entries(rule.attributes)) if (mapping === 'id' && typeof attributes[name] === 'string') visit(attributes[name]);
  };
  const visit = (record: NodeRecord, callback: (attributes: Attributes, rule: HtmlRule) => void) => {
    callback(record.attributes, schema.nodes[record.kind]!.html);
    for (const mark of record.marks) callback(mark.attributes, schema.marks[mark.kind]!.html);
  };
  for (const record of existing) visit(record, (attributes, rule) => {
    identifiers(attributes, rule, id => occupied.add(id));
    for (const [name, mapping] of Object.entries(rule.attributes)) {
      const value = attributes[name];
      if (mapping === 'reference' && typeof value === 'string') occupied.add(value);
      if (mapping === 'href' && typeof value === 'string' && value.startsWith('#')) {
        try { occupied.add(decodeURIComponent(value.slice(1))); } catch { occupied.add(value.slice(1)); }
      }
    }
  });
  const original = new Set<string>();
  for (const record of records) visit(record, (attributes, rule) => identifiers(attributes, rule, id => original.add(id)));
  for (const id of original) {
    if (!occupied.has(id)) { occupied.add(id); continue; }
    let index = 1;
    let candidate: string;
    const prefix = [...id].slice(0, 48).join('');
    do { candidate = `${prefix}-copy-${index++}`; } while (occupied.has(candidate) || original.has(candidate));
    occupied.add(candidate); remapped.set(id, candidate);
  }
  if (!remapped.size) return records;
  const attributes = (values: Attributes, rule: HtmlRule): Attributes => Object.fromEntries(Object.entries(values).map(([name, value]) => {
    const mapping = rule.attributes[name];
    if (typeof value === 'string') {
      if (mapping === 'id' || mapping === 'reference') value = remapped.get(value) ?? value;
      else if (mapping === 'href' && value.startsWith('#')) value = remapped.has(value.slice(1)) ? `#${remapped.get(value.slice(1))!}` : value;
    }
    return [name, value];
  }));
  return records.map(record => ({ ...record, attributes: attributes(record.attributes, schema.nodes[record.kind]!.html), marks: record.marks.map(mark => ({ ...mark, attributes: attributes(mark.attributes, schema.marks[mark.kind]!.html) })) }));
}

// 同じ親の paragraph 範囲へ挿入し、表セルや list 内でも外側を置換しない。
// Chèn vào dải paragraph cùng cha để không thay nhầm cấu trúc bên ngoài ô bảng hoặc list.
export function insertFragment(renderer: Renderer, document: readonly NodeRecord[], selection: Selection): CommandOperation {
  const [start, end] = ordered(selection);
  const firstPath = start.path.slice(0, -1), lastPath = end.path.slice(0, -1);
  const container = firstPath.slice(0, -1);
  if (!firstPath.length || firstPath.length !== lastPath.length || !container.every((part, index) => lastPath[index] === part)) throw new Error('INVALID_SELECTION');
  const first = renderer.at(firstPath), last = renderer.at(lastPath);
  const root = document[0];
  if (!root) throw new Error('INVALID_VIEW');
  const records = uniqueFragment(document.slice(1), renderer.records(), renderer.schema);
  const inline = records[0];
  const leftLeaf = renderer.at(start.path).record, rightLeaf = renderer.at(end.path).record;
  if (leftLeaf.text === null || rightLeaf.text === null) throw new Error('INVALID_SELECTION');
  if (root.children === 1 && inline && Object.keys(inline.attributes).length === 0 && renderer.schema.nodes[inline.kind]?.html.tag === 'p' && first === last) {
    const position = { path: [...firstPath, start.path.at(-1)! + inline.children + 1], offset: 0 };
    return { steps: [{ type: 'replaceChildren', path: firstPath, from: start.path.at(-1)!, to: end.path.at(-1)! + 1, insert: [{ ...leftLeaf, text: leftLeaf.text.slice(0, start.offset) }, ...records.slice(1), { ...rightLeaf, text: rightLeaf.text.slice(end.offset) }] }], selection: { type: 'text', anchor: position, head: position } };
  }
  const leftChildren = first.children.slice(0, start.path.at(-1)!).flatMap(child => renderer.records(child));
  const rightChildren = last.children.slice(end.path.at(-1)! + 1).flatMap(child => renderer.records(child));
  const trailing = { ...last.record.attributes };
  for (const [name, mapping] of Object.entries(renderer.schema.nodes[last.record.kind]!.html.attributes)) if (mapping === 'id') delete trailing[name];
  const inserted: NodeRecord[] = [{ ...first.record, children: start.path.at(-1)! + 1 }, ...leftChildren, { ...leftLeaf, text: leftLeaf.text.slice(0, start.offset) }, ...records,
    { ...last.record, attributes: trailing, children: last.children.length - end.path.at(-1)! }, { ...rightLeaf, text: rightLeaf.text.slice(end.offset) }, ...rightChildren];
  const position = { path: [...container, firstPath.at(-1)! + root.children + 1, 0], offset: 0 };
  return { steps: [{ type: 'replaceChildren', path: container, from: firstPath.at(-1)!, to: lastPath.at(-1)! + 1, insert: inserted }], selection: { type: 'text', anchor: position, head: position } };
}
