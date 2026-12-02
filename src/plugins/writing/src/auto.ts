import { success } from '../../../browser/src/api/types';
import type { Attributes, CommandContext, CommandOperation, NodeRecord, Result } from '../../../browser/src/api/types';

/**
 * 文字置換を有限の固定文字列に限定し、任意の正規表現を実行しない。
 * Giới hạn thay ký tự ở chuỗi cố định hữu hạn, không thực thi biểu thức chính quy tùy ý.
 * @example const rule: TextRule = { from: '(c)', to: '©' };
 */
export interface TextRule {
  /** 空白直前の末尾と一致させる非空文字列。
   * Chuỗi không rỗng khớp phần đuôi ngay trước khoảng trắng. */
  readonly from: string;
  /** 置換後の平文を指定し、HTML として扱わない。
   * Chỉ định văn bản thuần thay thế, không xử lý như HTML. */
  readonly to: string
}
export interface WritingRules { autoformat: boolean; autolink: boolean; replace: boolean; readonly rules: readonly TextRule[] }
const record = (kind: string, children = 0, text: string | null = null, attributes: Attributes = {}): NodeRecord => ({ kind, children, text, attributes, marks: [] });
export function automatic(context: CommandContext, options: WritingRules): Result<CommandOperation> {
  if (context.selection.type !== 'text') return success({ steps: [] });
  const { anchor, head } = context.selection;
  if (anchor.path.join('/') !== head.path.join('/') || anchor.offset !== head.offset) return success({ steps: [] });
  const leaf = context.nodeAt(head.path);
  if (leaf.text === null || leaf.marks.some(mark => ['code', 'a'].includes(context.schema.marks[mark.kind]?.html.tag ?? ''))) return success({ steps: [] });
  for (let depth = 0; depth < head.path.length; depth++) {
    const node = context.nodeAt(head.path.slice(0, depth)), spec = context.schema.nodes[node.kind];
    if (spec?.text_only || Object.entries(spec?.html.attributes ?? {}).some(([key, mapping]) => mapping === 'protected' && node.attributes[key] === true)) return success({ steps: [] });
  }
  const parent = head.path.slice(0, -1), block = context.nodeAt(parent), index = head.path.at(-1)!;
  const start = Math.max(0, head.offset - 1024), prefix = leaf.text.slice(start, head.offset);
  if (options.replace) for (const rule of options.rules) {
    if (!rule.from || !prefix.endsWith(rule.from + ' ')) continue;
    const from = head.offset - rule.from.length - 1;
    const position = { path: head.path, offset: from + rule.to.length + 1 };
    return success({ steps: [{ type: 'replaceText', path: head.path, from, to: head.offset, insert: rule.to + ' ' }], selection: { type: 'text', anchor: position, head: position } });
  }
  if (options.autoformat && block.kind === 'paragraph' && block.children === 1 && start === 0) {
    let replacement: NodeRecord[] | undefined;
    const heading = /^(#{1,6}) $/.exec(prefix);
    if (heading) replacement = [record(`heading${heading[1]!.length}`, 1, null, block.attributes), record('text', 0, '')];
    else if (/^[-*+] $/.test(prefix) || /^1\. $/.test(prefix)) replacement = [record(prefix === '1. ' ? 'ordered_list' : 'bullet_list', 1), record('list_item', 1), record('paragraph', 1, null, block.attributes), record('text', 0, '')];
    else if (prefix === '> ') replacement = [record('blockquote', 1), record('paragraph', 1, null, block.attributes), record('text', 0, '')];
    else if (prefix === '``` ') {
      const { id, lang, dir } = block.attributes;
      replacement = [record('code_block', 1, null, { language: 'plaintext', ...(id ? { id } : {}), ...(lang ? { lang } : {}), ...(dir ? { dir } : {}) }), record('text', 0, '')];
    }
    if (replacement && prefix.length === leaf.text.length) {
      const path = parent.slice(0, -1), at = parent.at(-1)!;
      const depth = replacement.length - 1;
      const position = { path: [...path, at, ...Array.from({ length: depth }, () => 0)], offset: 0 };
      return success({ steps: [{ type: 'replaceChildren', path, from: at, to: at + 1, insert: replacement }], selection: { type: 'text', anchor: position, head: position } });
    }
  }
  if (options.autoformat) for (const [delimiter, kind] of [['**', 'strong'], ['__', 'strong'], ['*', 'em'], ['_', 'em'], ['`', 'code']]) {
    if (!prefix.endsWith(delimiter! + ' ')) continue;
    const end = prefix.length - delimiter!.length - 1, opening = prefix.lastIndexOf(delimiter!, end - delimiter!.length);
    if (opening < 0 || opening + delimiter!.length >= end || !context.schema.marks[kind!]) continue;
    const from = start + opening, inner = prefix.slice(opening + delimiter!.length, end);
    const before = leaf.text.slice(0, from), after = ' ' + leaf.text.slice(head.offset);
    const insert: NodeRecord[] = [...(before ? [{ ...leaf, text: before }] : []), { ...leaf, text: inner, marks: [...leaf.marks.filter(mark => mark.kind !== kind), { kind: kind!, attributes: {} }] }, { ...leaf, text: after }];
    const position = { path: [...parent, index + insert.length - 1], offset: 1 };
    return success({ steps: [{ type: 'replaceChildren', path: parent, from: index, to: index + 1, insert }], selection: { type: 'text', anchor: position, head: position } });
  }
  if (options.autolink && context.schema.marks.link) {
    const match = /(?:^|\s)(https?:\/\/[^\s<>]+) $/.exec(prefix);
    if (match) {
      const url = match[1]!, from = head.offset - url.length - 1;
      if (from > 0 && !/\s/.test(leaf.text[from - 1]!)) return success({ steps: [] });
      const before = leaf.text.slice(0, from), after = ' ' + leaf.text.slice(head.offset);
      const insert = [...(before ? [{ ...leaf, text: before }] : []), { ...leaf, text: url, marks: [...leaf.marks, { kind: 'link', attributes: { href: url } }] }, { ...leaf, text: after }];
      const position = { path: [...parent, index + insert.length - 1], offset: 1 };
      return success({ steps: [{ type: 'replaceChildren', path: parent, from: index, to: index + 1, insert }], selection: { type: 'text', anchor: position, head: position } });
    }
  }
  return success({ steps: [] });
}
export function validateRules(rules: readonly TextRule[]): void {
  if (rules.length > 100 || rules.some(rule => !rule.from || rule.from.length > 128 || rule.to.length > 4096)) throw new Error('INVALID_WRITING_RULES');
}
