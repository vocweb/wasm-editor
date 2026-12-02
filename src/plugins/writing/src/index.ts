import { failure, success } from '../../../browser/src/api/types';
import type { Attributes, Command, CommandContext, CommandOperation, NodeRecord, Plugin, Result } from '../../../browser/src/api/types';
import { automatic, validateRules } from './auto';
import type { TextRule, WritingRules } from './auto';
import { mountStatistics } from './statistics';
import { mountWriting } from './ui';

export { countText } from './statistics';
export type { TextStatistics } from './statistics';
export type { TextRule } from './auto';
/**
 * 自動処理を明示して、利用者が選んだ入力方針を保つ。
 * Nêu rõ xử lý tự động để giữ chính sách nhập người dùng đã chọn.
 * @example const options: WritingOptions = { autolink: false };
 */
export interface WritingOptions {
  /** 入力した block 記号の変換を切り替える。既定は true。
   * Bật hoặc tắt đổi ký hiệu block đã nhập; mặc định true. */
  readonly autoformat?: boolean;
  /** URL の自動リンク化を切り替える。既定は true。
   * Bật hoặc tắt tự tạo liên kết URL; mặc định true. */
  readonly autolink?: boolean;
  /** 空白入力時の末尾置換を切り替える。既定は true。
   * Bật hoặc tắt thay đuôi khi nhập khoảng trắng; mặc định true. */
  readonly textReplacement?: boolean;
  /** 既定の文字置換を置換する規則列。
   * Dãy quy tắc thay thế các phép đổi ký tự mặc định. */
  readonly rules?: readonly TextRule[]
}
/**
 * 挿入可能な文字を有限の catalog にし、任意 HTML の入力にしない。
 * Giới hạn ký tự chèn ở catalog hữu hạn thay vì đầu vào HTML tùy ý.
 * @example const character = specialCharacters.find(item => item.name === 'Copyright');
 */
export const specialCharacters = [
  { name: 'Copyright', value: '©' }, { name: 'Registered trademark', value: '®' }, { name: 'Trademark', value: '™' }, { name: 'Euro', value: '€' }, { name: 'Yen', value: '¥' },
  { name: 'Nonbreaking space', value: '\u00a0' }, { name: 'Bullet', value: '•' }, { name: 'Ellipsis', value: '…' }, { name: 'Check mark', value: '✓' },
  { name: 'Smiling face', value: '🙂' }, { name: 'Celebration', value: '🎉' }, { name: 'Thumbs up', value: '👍' }, { name: 'Heart', value: '❤️' }, { name: 'Developer', value: '👩‍💻' },
] as const;
/**
 * slash 入力を既知の構造 command だけに対応させる。
 * Chỉ ánh xạ nhập slash vào command cấu trúc đã biết.
 * @example const names = slashCommands.map(command => command.name);
 */
export const slashCommands = [
  { name: 'paragraph', label: 'Paragraph' }, { name: 'heading1', label: 'Heading 1' }, { name: 'heading2', label: 'Heading 2' },
  { name: 'bulletList', label: 'Bullet list' }, { name: 'orderedList', label: 'Numbered list' }, { name: 'quote', label: 'Quote' }, { name: 'codeBlock', label: 'Code block' },
] as const;
function slash(context: CommandContext, name = ''): Result<CommandOperation> {
  if (!slashCommands.some(command => command.name === name) || context.selection.type !== 'text') return failure('INVALID_COMMAND');
  const path = context.selection.head.path.slice(0, -1), block = context.nodeAt(path);
  if (!['paragraph', 'heading1', 'heading2'].includes(block.kind)) return failure('INVALID_SELECTION');
  const children = context.subtree(path).slice(1);
  const onlySlash = children.length === 1 && children[0]?.text === '/';
  const body = onlySlash ? [{ ...children[0]!, text: '' }] : children;
  const record = (kind: string, count: number, attributes: Attributes = {}): NodeRecord => ({ kind, children: count, text: null, attributes, marks: [] });
  let records: readonly NodeRecord[];
  let leafPath: number[];
  const parent = path.slice(0, -1), at = path.at(-1)!;
  if (name === 'bulletList' || name === 'orderedList') {
    records = [record(name === 'bulletList' ? 'bullet_list' : 'ordered_list', 1), record('list_item', 1), record('paragraph', block.children, block.attributes), ...body]; leafPath = [...parent, at, 0, 0, 0];
  } else if (name === 'quote') { records = [record('blockquote', 1), record('paragraph', block.children, block.attributes), ...body]; leafPath = [...parent, at, 0, 0]; }
  else if (name === 'codeBlock') {
    if (body.some(node => node.text === null)) return failure('INVALID_CODE_CONTENT');
    const text = body.map(node => node.text).join('');
    const { id, lang, dir } = block.attributes;
    records = [record('code_block', 1, { language: 'plaintext', ...(id ? { id } : {}), ...(lang ? { lang } : {}), ...(dir ? { dir } : {}) }), { kind: 'text', attributes: {}, children: 0, marks: [], text }]; leafPath = [...parent, at, 0];
  } else { records = [record(name, block.children, block.attributes), ...body]; leafPath = [...parent, at, 0]; }
  const position = { path: leafPath, offset: 0 };
  return success({ steps: [{ type: 'replaceChildren', path: parent, from: at, to: at + 1, insert: records }], selection: { type: 'text', anchor: position, head: position } });
}
/**
 * 自動入力の状態を instance 内に保ち、別 editor の設定を変えない。
 * Giữ trạng thái nhập tự động trong instance để không đổi cấu hình editor khác.
 * @param options - 自動処理の初期値と置換規則。不正な規則は例外となる。
 * Giá trị ban đầu xử lý tự động và quy tắc thay; quy tắc sai gây exception.
 * @returns 文章入力補助と統計 UI の plugin。
 * Plugin hỗ trợ nhập văn bản và UI thống kê.
 * @example const plugin = writing({ autolink: false });
 */
export function writing(options: WritingOptions = {}): Plugin {
  const rules: WritingRules = { autoformat: options.autoformat ?? true, autolink: options.autolink ?? true, replace: options.textReplacement ?? true, rules: options.rules ?? [{ from: '(c)', to: '©' }, { from: '(r)', to: '®' }, { from: '...', to: '…' }] };
  validateRules(rules.rules);
  const toggle = (key: 'autoformat' | 'autolink' | 'replace', label: string): Command => ({ label, readOnly: true, state: () => ({ enabled: true, active: rules[key], mixed: false }), execute() { rules[key] = !rules[key]; return success({ steps: [] }); } });
  return { id: 'writing', commands: {
    writingAutoformat: { label: 'Apply writing rules', execute: context => automatic(context, rules) },
    toggleAutoformat: toggle('autoformat', 'Automatic formatting'), toggleAutolink: toggle('autolink', 'Automatic links'), toggleTextReplacement: toggle('replace', 'Automatic text replacement'),
    insertCharacter: { label: 'Insert special character', execute(_context, value = '') { const entry = specialCharacters.find(item => item.value === value || item.name === value); return entry ? success({ steps: [], content: { text: entry.value, format: 'text' } }) : failure('UNKNOWN_CHARACTER'); } },
    sourceEdit: { label: 'Apply HTML source', execute: (_context, value = '') => success({ steps: [], content: { text: value, format: 'html', mode: 'replace' } }) },
    slashCommand: { label: 'Apply slash command', state: context => {
      if (context.selection.type !== 'text') return { enabled: false, active: false, mixed: false };
      const leaf = context.nodeAt(context.selection.head.path), block = context.nodeAt(context.selection.head.path.slice(0, -1));
      return { enabled: ['paragraph', 'heading1', 'heading2'].includes(block.kind), active: false, mixed: false, ...(leaf.text !== null ? { value: leaf.text } : {}) };
    }, execute: slash },
  }, setup(editor) {
    const cleanupUI = mountWriting(editor, specialCharacters, slashCommands), cleanupStatistics = mountStatistics(editor);
    let generation = 0, destroyed = false;
    const unsubscribe = editor.on('documentChange', change => {
      const token = ++generation;
      if (change.source !== 'typing' || !change.deltas.some(delta => delta.type === 'text' && delta.insert.endsWith(' '))) return;
      queueMicrotask(() => { if (!destroyed && token === generation) editor.executeCommand('writingAutoformat'); });
    });
    return () => { destroyed = true; generation++; unsubscribe(); cleanupUI(); cleanupStatistics(); };
  } };
}
