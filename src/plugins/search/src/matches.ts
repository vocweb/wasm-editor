import type { CommandContext, NodeRecord, Position, Selection, Step } from '../../../browser/src/api/types';
import { comparePositions } from '../../formatting/src/selection';

/**
 * 正規化した文字列の検索意図を渡し、保存文字列は書き換えない。
 * Truyền ý định tìm chuỗi chuẩn hóa mà không đổi chuỗi lưu.
 * @example const query: SearchQuery = { text: 'Hello', replacement: 'Hi', wholeWord: true };
 */
export interface SearchQuery {
  /** 空文字では一致を作らず、検索対象を明示する。
   * Không tạo khớp khi chuỗi rỗng để nêu rõ đối tượng tìm. */
  readonly text: string;
  /** 置換する平文を指定し、省略時は削除として扱う。
   * Chỉ định văn bản thuần thay thế; bỏ qua để xóa. */
  readonly replacement?: string;
  /** 既定の大文字小文字を無視する比較から切り替える。
   * Chuyển khỏi so sánh mặc định không phân biệt hoa thường. */
  readonly matchCase?: boolean;
  /** 語境界に一致を限定する場合に指定する。
   * Chỉ định khi giới hạn khớp ở ranh giới từ. */
  readonly wholeWord?: boolean
}
interface Leaf { readonly path: readonly number[]; readonly record: NodeRecord; readonly start: number; readonly protected: boolean }
export interface SearchMatch { readonly selection: Selection & { readonly type: 'text' }; readonly leaves: readonly Leaf[]; readonly from: number; readonly to: number; readonly protected: boolean }
const isProtected = (record: NodeRecord): boolean => record.attributes.protected === true || record.marks.some(mark => mark.attributes.protected === true);
const equalPosition = (left: Position, right: Position): boolean => comparePositions(left, right) === 0;

export function selectedMatch(context: CommandContext, matches: readonly SearchMatch[]): number {
  if (context.selection.type !== 'text') return -1;
  const { anchor, head } = context.selection;
  return matches.findIndex(match => (equalPosition(anchor, match.selection.anchor) && equalPosition(head, match.selection.head)) || (equalPosition(head, match.selection.anchor) && equalPosition(anchor, match.selection.head)));
}

export function searchMatches(context: CommandContext, query: SearchQuery): readonly SearchMatch[] {
  if (!query.text) return [];
  const matches: SearchMatch[] = [];
  function scan(leaves: readonly Leaf[], locale: string | undefined): void {
    if (leaves.length === 0) return;
    const text = leaves.map(leaf => leaf.record.text!).join('');
    let segmenter: Intl.Segmenter;
    try { segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' }); }
    catch { locale = undefined; segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' }); }
    const fold = (value: string): string => query.matchCase ? value.normalize('NFC') : value.normalize('NFC').toLocaleLowerCase(locale).replaceAll('\u03c2', '\u03c3').normalize('NFC');
    const needle = fold(query.text);
    if (!needle) return;
    // 正規化投影だけに境界表を持ち、保存文字列や Mark 境界を変更しない。
    // Chỉ gắn bảng ranh giới vào projection chuẩn hóa, không sửa chuỗi lưu hoặc ranh giới Mark.
    const boundaries = new Map<number, number>([[0, 0]]);
    const projected: string[] = [];
    let projectedLength = 0;
    for (const part of segmenter.segment(text)) {
      const value = fold(part.segment); projected.push(value); projectedLength += value.length;
      boundaries.set(projectedLength, part.index + part.segment.length);
    }
    const haystack = projected.join('');
    const wordStarts = new Set<number>(); const wordEnds = new Set<number>();
    if (query.wholeWord) {
      for (const word of new Intl.Segmenter(locale, { granularity: 'word' }).segment(text)) {
        if (word.isWordLike) { wordStarts.add(word.index); wordEnds.add(word.index + word.segment.length); }
      }
    }
    function position(offset: number, end: boolean): Position {
      const leaf = end ? leaves.find(item => offset > item.start && offset <= item.start + item.record.text!.length) : leaves.find(item => offset >= item.start && offset < item.start + item.record.text!.length);
      return { path: leaf!.path, offset: offset - leaf!.start };
    }
    let cursor = 0;
    while (cursor <= haystack.length - needle.length) {
      const index = haystack.indexOf(needle, cursor);
      if (index < 0) break;
      const from = boundaries.get(index); const to = boundaries.get(index + needle.length);
      if (from !== undefined && to !== undefined && (!query.wholeWord || (wordStarts.has(from) && wordEnds.has(to)))) {
        const covered = leaves.filter(leaf => leaf.start < to && leaf.start + leaf.record.text!.length > from);
        matches.push({ selection: { type: 'text', anchor: position(from, false), head: position(to, true) }, leaves: covered, from, to, protected: covered.some(leaf => leaf.protected) });
        cursor = index + needle.length;
      } else cursor = index + 1;
    }
  }
  function visit(path: readonly number[], record: NodeRecord, protectedParent: boolean, locale: string | undefined): void {
    const protectedNode = protectedParent || isProtected(record);
    if (typeof record.attributes.lang === 'string') locale = record.attributes.lang;
    const children = context.childrenAt(path);
    let leaves: Leaf[] = []; let offset = 0;
    for (let index = 0; index < children.length; index++) {
      const child = children[index]!; const childPath = [...path, index];
      if (child.text !== null) {
        leaves.push({ path: childPath, record: child, start: offset, protected: protectedNode || isProtected(child) }); offset += child.text.length;
      } else {
        scan(leaves, locale); leaves = []; offset = 0;
        if (!context.schema.nodes[child.kind]?.atom) visit(childPath, child, protectedNode, locale);
      }
    }
    scan(leaves, locale);
  }
  visit([], context.nodeAt([]), false, undefined);
  return matches;
}

export function replacementSteps(matches: readonly SearchMatch[], replacement: string): readonly Step[] {
  const steps: Step[] = [];
  // 後方から同じ text leaf を編集し、前方の UTF-16 offset と未選択 Mark を保つ。
  // Sửa từ cuối trên cùng text leaf để giữ offset UTF-16 phía trước và Mark ngoài vùng chọn.
  for (const match of [...matches].reverse()) {
    for (let index = match.leaves.length - 1; index >= 0; index--) {
      const leaf = match.leaves[index]!;
      steps.push({ type: 'replaceText', path: leaf.path, from: Math.max(0, match.from - leaf.start), to: Math.min(leaf.record.text!.length, match.to - leaf.start), insert: index === 0 ? replacement : '' });
    }
  }
  return steps;
}
