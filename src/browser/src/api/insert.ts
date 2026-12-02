import type { CommandContext, CommandOperation, NodeRecord, Result, Selection } from './types';
import { failure, success } from './types';
import { compare } from '../input/operations';

export function insertBlock(context: CommandContext, records: readonly NodeRecord[]): Result<CommandOperation> {
  if (context.selection.type !== 'text') return failure('INVALID_SELECTION');
  const [start, end] = compare(context.selection.anchor, context.selection.head) <= 0 ? [context.selection.anchor, context.selection.head] : [context.selection.head, context.selection.anchor];
  const first = context.nodeAt(start.path), last = context.nodeAt(end.path);
  const path = start.path.slice(0, -1), endPath = end.path.slice(0, -1), block = context.nodeAt(path), lastBlock = context.nodeAt(endPath);
  const parent = path.slice(0, -1), index = path.at(-1)!;
  const phrasing = (kind: string) => ['paragraph', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6'].includes(kind);
  if (first.text === null || last.text === null || !phrasing(block.kind) || !phrasing(lastBlock.kind) || parent.join('/') !== endPath.slice(0, -1).join('/')) return failure('INVALID_SELECTION');
  const firstIndex = start.path.at(-1)!, lastIndex = end.path.at(-1)!;
  const before = context.childrenAt(path).slice(0, firstIndex).flatMap((_, child) => context.subtree([...path, child]));
  before.push({ ...first, text: first.text.slice(0, start.offset) });
  const after = [{ ...last, text: last.text.slice(end.offset) }, ...context.childrenAt(endPath).slice(lastIndex + 1).flatMap((_, child) => context.subtree([...endPath, lastIndex + child + 1]))];
  const { id: _id, ...withoutId } = lastBlock.attributes;
  const attributes = path.join('/') === endPath.join('/') ? withoutId : lastBlock.attributes;
  const position = { path: [...parent, index + 2, 0], offset: 0 };
  const selection: Selection = { type: 'text', anchor: position, head: position };
  return success({ steps: [{ type: 'replaceChildren', path: parent, from: index, to: endPath.at(-1)! + 1, insert: [
    { ...block, children: firstIndex + 1 }, ...before, ...records,
    { kind: 'paragraph', attributes, marks: [], text: null, children: lastBlock.children - lastIndex }, ...after,
  ] }], selection });
}
