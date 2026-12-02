import type { Mark, Position, Selection, Step } from '../api/types';
import type { Rendered, Renderer, RenderRange } from '../view/renderer';
import { blockOf, offsetPosition, ordered, replaceText, textDifference, textLeaves } from './operations';

export interface NativeSession extends RenderRange {
  readonly revision: number;
  readonly selection: Selection;
  readonly inputType: string;
  readonly rootScope: boolean;
  readonly parent: HTMLElement;
  readonly leaves: readonly Rendered[];
  readonly before: string;
  readonly prefix: string;
  readonly suffix: string;
  readonly sameBlock: boolean;
}

// 元の範囲と世代を保持し、DOM が block を結合しても別文書へ差分を適用しない。
// Giữ vùng gốc và thế hệ để không áp delta sang tài liệu khác dù DOM gộp block khi nhập.
export function captureNative(renderer: Renderer, selection: Selection, revision: number, inputType: string): NativeSession {
  const [start, end] = ordered(selection);
  const first = blockOf(renderer, start.path);
  const last = blockOf(renderer, end.path);
  const parentPath = first.path.slice(0, -1);
  if (parentPath.length !== last.path.length - 1 || !parentPath.every((part, index) => last.path[index] === part)) throw new Error('INVALID_SELECTION');
  const parent = renderer.at(parentPath);
  const siblings = parent.children.slice(first.path.at(-1)!, last.path.at(-1)! + 1);
  const leaves = siblings.flatMap(textLeaves);
  const offset = (position: Position): number => {
    let total = 0;
    for (const leaf of leaves) {
      if (position.path.length === leaf.path.length && position.path.every((part, index) => leaf.path[index] === part)) return total + position.offset;
      total += leaf.record.text!.length;
    }
    throw new Error('INVALID_POSITION');
  };
  const before = leaves.map(leaf => leaf.record.text).join('');
  return { revision, selection: structuredClone(selection), inputType, parentPath, from: first.path.at(-1)!, to: last.path.at(-1)! + 1, rootScope: parentPath.length === 0 && first.path.at(-1) === 0 && last.path.at(-1) === parent.children.length - 1, parent: parent.content, left: first.outer.previousSibling, right: last.outer.nextSibling,
    leaves, before, prefix: before.slice(0, offset(start)), suffix: before.slice(offset(end)), sameBlock: first === last };
}

// 挿入範囲を優先して atom/Mark 境界の左右を保ち、文脈修正だけ差分へ戻す。
// Ưu tiên vùng chèn gốc để giữ đúng phía tại biên atom/Mark, chỉ dùng diff cho sửa ngữ cảnh.
export function reconcileNative(renderer: Renderer, session: NativeSession, marks?: readonly Mark[]): { steps: Step[]; selection: Selection } | null {
  let after = '';
  if (!renderer.element.contains(session.parent)) {
    if (!session.rootScope) throw new Error('INVALID_NATIVE_EDIT');
    after = renderer.element.textContent ?? '';
  } else {
    if (session.left && session.left.parentNode !== session.parent || session.right && session.right.parentNode !== session.parent) throw new Error('INVALID_NATIVE_EDIT');
    let node = session.left?.nextSibling ?? session.parent.firstChild;
    while (node && node !== session.right) { after += node.textContent ?? ''; node = node.nextSibling; }
  }
  if (after === session.before) return null;
  if (after.length >= session.prefix.length + session.suffix.length && after.startsWith(session.prefix) && after.endsWith(session.suffix)) {
    return replaceText(renderer, session.selection, after.slice(session.prefix.length, after.length - session.suffix.length), marks);
  }
  if (!session.sameBlock) throw new Error('INVALID_NATIVE_EDIT');
  const difference = textDifference(session.before, after);
  const [start, end] = ordered(session.selection);
  const position = (offset: number, preferred: Position): Position => {
    let total = 0;
    for (const leaf of session.leaves) {
      const length = leaf.record.text!.length;
      if (preferred.path.length === leaf.path.length && preferred.path.every((part, index) => leaf.path[index] === part) && offset >= total && offset <= total + length) return { path: leaf.path, offset: offset - total };
      total += length;
    }
    return offsetPosition(session.leaves, offset);
  };
  const anchor = position(difference.from, start);
  const head = position(difference.to, end);
  const first = session.leaves.findIndex(leaf => leaf.path.length === anchor.path.length && leaf.path.every((part, index) => anchor.path[index] === part));
  const last = session.leaves.findIndex(leaf => leaf.path.length === head.path.length && leaf.path.every((part, index) => head.path[index] === part));
  for (let index = first + 1; index <= last; index++) {
    const previous = session.leaves[index - 1]!.path;
    const current = session.leaves[index]!.path;
    if (previous.length !== current.length || !previous.slice(0, -1).every((part, partIndex) => current[partIndex] === part) || previous.at(-1)! + 1 !== current.at(-1)!) throw new Error('INVALID_NATIVE_EDIT');
  }
  return replaceText(renderer, { type: 'text', anchor, head }, difference.insert, marks);
}
