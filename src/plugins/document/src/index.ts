import { failure, success } from '../../../browser/src/api/types';
import type { CommandContext, CommandOperation, Plugin, Result, Selection } from '../../../browser/src/api/types';
import { clearClipboard, pasteClipboard } from '../../../browser/src/input/clipboard-fragment';
import { compare, ordered } from '../../../browser/src/input/operations';
import { at, branch, documentOperation, firstPosition, flatten, freshId, headings, occupiedIds, readTree, text, walk } from './model';
import type { DocumentTree } from './model';
import { documentNodeViews, documentStaticNodeViews } from './view';
import { mountDocument } from './ui';

export { documentNodeViews } from './view';
export { headings } from './model';
export type { Heading } from './model';
function checked(run: () => CommandOperation): Result<CommandOperation> { try { return success(run()); } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_DOCUMENT'); } }
function footnoteAt(context: CommandContext): readonly number[] | null {
  if (context.selection.type !== 'text') return null;
  const path = [...context.selection.head.path];
  while (path.length) { if (['footnote_ref', 'footnote_definition'].includes(context.nodeAt(path).kind)) return path; path.pop(); }
  return null;
}
function deletionSelection(context: CommandContext, backward: boolean): Selection | null {
  if (context.selection.type !== 'text') return null;
  const [start, end] = ordered(context.selection);
  if (compare(start, end) !== 0) {
    const root = readTree(context.subtree([])); let found = false;
    walk(root, (node, path) => {
      if (node.record.kind === 'footnote_ref' && compare({ path, offset: 1 }, start) > 0 && compare({ path, offset: 0 }, end) < 0) found = true;
      if (node.record.kind === 'footnote_definition') {
        const first = firstPosition(node, path); let last = node; const lastPath = [...path];
        while (last.children.length) { lastPath.push(last.children.length - 1); last = last.children.at(-1)!; }
        if (compare({ path: lastPath, offset: last.record.text?.length ?? 1 }, start) > 0 && compare(first, end) < 0) found = true;
      }
    });
    return found ? context.selection : null;
  }
  let path = [...start.path], node = context.nodeAt(path);
  if (node.kind === 'footnote_ref' && start.offset === (backward ? 1 : 0)) return { type: 'text', anchor: { path, offset: 0 }, head: { path, offset: 1 } };
  if (start.offset !== (backward ? 0 : node.text?.length ?? 1)) return null;
  while (path.length) {
    const index = path.at(-1)! + (backward ? -1 : 1), parent = path.slice(0, -1), siblings = context.childrenAt(parent);
    if (index >= 0 && index < siblings.length) {
      path = [...parent, index]; node = context.nodeAt(path);
      while (node.children) { path.push(backward ? node.children - 1 : 0); node = context.nodeAt(path); }
      if (node.text === '') continue;
      return node.kind === 'footnote_ref' ? { type: 'text', anchor: { path, offset: 0 }, head: { path, offset: 1 } } : null;
    }
    path = parent;
  }
  return null;
}
function title(context: CommandContext, value = ''): Result<CommandOperation> {
  return checked(() => {
    const root = readTree(context.subtree([])), current = root.children[0];
    if (current?.record.kind === 'document_title') current.children = [text(value)];
    else root.children.unshift(branch('document_title', [text(value)]));
    return documentOperation(context, root);
  });
}
function toc(context: CommandContext, insert: boolean): Result<CommandOperation> {
  return checked(() => {
    const root = readTree(context.subtree([])), occupied = occupiedIds(context), entries = headings(root, false);
    if (!entries.length) {
      if (insert) throw new Error('NO_HEADINGS');
      const existing = root.children.filter(node => node.record.kind === 'table_of_contents'); if (!existing.length) throw new Error('NO_TOC');
      for (const node of existing) node.children = [branch('paragraph', [text('')])];
      return documentOperation(context, root);
    }
    const list = branch('ordered_list', []), stack: Array<{ level: number; list: DocumentTree; item?: DocumentTree }> = [{ level: 0, list }];
    for (const heading of entries) {
      const node = at(root, heading.path), id = heading.id ?? freshId(occupied, 'heading');
      if (!heading.id) node.record = { ...node.record, attributes: { ...node.record.attributes, id } };
      while (stack.length > 1 && stack.at(-1)!.level > heading.level) stack.pop();
      let parent = stack.at(-1)!;
      if (parent.item && heading.level > parent.level) { const nested = branch('ordered_list', []); parent.item.children.push(nested); parent = { level: heading.level, list: nested }; stack.push(parent); }
      else if (!parent.item || heading.level < parent.level) parent.level = heading.level;
      const label = text(heading.text || 'Untitled heading'); label.record = { ...label.record, marks: [{ kind: 'link', attributes: { href: `#${id}` } }] };
      const item = branch('list_item', [branch('paragraph', [label])]); parent.list.children.push(item); parent.item = item;
    }
    const existing = root.children.filter(node => node.record.kind === 'table_of_contents');
    if (insert) {
      if (existing.length) throw new Error('TOC_EXISTS');
      root.children.splice(root.children[0]?.record.kind === 'document_title' ? 1 : 0, 0, branch('table_of_contents', [list]));
    } else {
      if (!existing.length) throw new Error('NO_TOC');
      for (const node of existing) node.children = [readTree(flatten(list))];
    }
    return documentOperation(context, root);
  });
}
function footnoteInsertion(context: CommandContext): boolean {
  if (context.selection.type !== 'text') return false;
  for (const point of [context.selection.anchor, context.selection.head]) {
    const path = [...point.path];
    while (path.length) {
      const record = context.nodeAt(path);
      if (context.schema.nodes[record.kind]!.text_only || ['footnote_ref', 'footnote_definition', 'table_of_contents'].includes(record.kind)) return false;
      path.pop();
    }
  }
  return true;
}
function insertFootnote(context: CommandContext, value = ''): Result<CommandOperation> {
  try {
    if (!footnoteInsertion(context)) return failure('INVALID_SELECTION');
    const occupied = occupiedIds(context), reference = freshId(occupied, 'footnote-ref'), definition = freshId(occupied, 'footnote');
    const root = branch(context.schema.root, [branch('paragraph', [branch('footnote_ref', [], { id: reference, reference: definition, number: 1 })]), branch('footnote_definition', [branch('paragraph', [text(value)])], { id: definition, reference, number: 1 })]);
    return pasteClipboard(context, flatten(root));
  } catch (error) { return failure(error instanceof Error ? error.message : 'INVALID_SELECTION'); }
}
function removeFootnote(context: CommandContext): Result<CommandOperation> {
  const path = footnoteAt(context); if (!path) return failure('NO_FOOTNOTE');
  const selected = context.nodeAt(path); let target: readonly number[] | null = selected.kind === 'footnote_ref' ? path : null;
  if (!target) walk(readTree(context.subtree([])), (node, candidate) => { if (node.record.kind === 'footnote_ref' && node.record.attributes.id === selected.attributes.reference) target = candidate; });
  if (!target) return failure('INVALID_FOOTNOTE');
  return clearClipboard({ ...context, selection: { type: 'text', anchor: { path: target, offset: 0 }, head: { path: target, offset: 1 } } });
}
function editFootnote(context: CommandContext, value = ''): Result<CommandOperation> {
  return checked(() => {
    const path = footnoteAt(context); if (!path) throw new Error('NO_FOOTNOTE');
    const root = readTree(context.subtree([])), selected = at(root, path), id = selected.record.kind === 'footnote_definition' ? selected.record.attributes.id : selected.record.attributes.reference;
    let definition: DocumentTree | undefined;
    walk(root, node => { if (node.record.kind === 'footnote_definition' && node.record.attributes.id === id) definition = node; });
    if (!definition) throw new Error('INVALID_FOOTNOTE');
    definition.children = [branch('paragraph', [text(value)])];
    return documentOperation(context, root);
  });
}
/**
 * 見出し・目次・脚注の参照を model 上で整合させる。
 * Giữ tham chiếu tiêu đề, mục lục và chú thích nhất quán trong model.
 * @returns 文書構造の command と UI の plugin。
 * Plugin command và UI cấu trúc tài liệu.
 * @example const plugin = documentTools();
 */
export function documentTools(): Plugin {
  const deleteCommand = (backward: boolean) => ({ label: backward ? 'Delete preceding footnote' : 'Delete following footnote', inputTypes: [backward ? 'deleteContentBackward' : 'deleteContentForward'], state: (context: CommandContext) => ({ enabled: deletionSelection(context, backward) !== null, active: false, mixed: false }), execute(context: CommandContext) { const selection = deletionSelection(context, backward); return selection ? clearClipboard({ ...context, selection }) : failure('NO_FOOTNOTE'); } });
  return { id: 'document', nodeViews: documentNodeViews, staticNodeViews: documentStaticNodeViews, commands: {
    documentTitle: { label: 'Document title', execute: title, input: { label: 'Title' } },
    insertTOC: { label: 'Insert table of contents', execute: context => toc(context, true) },
    updateTOC: { label: 'Update table of contents', execute: context => toc(context, false) },
    insertFootnote: { label: 'Insert footnote', execute: insertFootnote, input: { label: 'Footnote text' }, state: context => ({ enabled: footnoteInsertion(context), active: false, mixed: false }) },
    removeFootnote: { label: 'Remove footnote', execute: removeFootnote, state: context => ({ enabled: footnoteAt(context) !== null, active: false, mixed: false }) },
    editFootnote: { label: 'Edit footnote', execute: editFootnote, input: { label: 'Footnote text' }, state: context => ({ enabled: footnoteAt(context) !== null, active: false, mixed: false }) },
    deleteFootnoteBackward: deleteCommand(true), deleteFootnoteForward: deleteCommand(false),
    navigateHeading: { label: 'Go to heading', readOnly: true, execute: (context, value = '') => checked(() => {
      const root = readTree(context.subtree([])), heading = headings(root).find(entry => entry.path.join('/') === value);
      if (!heading) throw new Error('NO_HEADING');
      const point = firstPosition(at(root, heading.path), heading.path); return { steps: [], selection: { type: 'text', anchor: point, head: point } };
    }) },
  }, setup: mountDocument };
}
