import { failure, success } from '../../../browser/src/api/types';
import type { Plugin } from '../../../browser/src/api/types';
import { clearClipboard, pasteClipboard, selectClipboard } from '../../../browser/src/input/clipboard-fragment';

/**
 * 外部の平文を自動変換するかを host が選べるようにする。
 * Cho host chọn có tự chuyển văn bản thuần ngoài hay không.
 * @example const options: ClipboardOptions = { markdownPaste: false };
 */
export interface ClipboardOptions {
  /** 既定は true。明示的な Markdown 構文だけを検出し、通常の文を保つ。
   * Mặc định true; chỉ nhận cú pháp Markdown rõ ràng để giữ nguyên văn thông thường. */
  readonly markdownPaste?: boolean
}

// 明示的な Markdown 構文だけを検出し、普通の文章や表計算 TSV を勝手に変換しない。
// Chỉ nhận cú pháp Markdown rõ ràng để không tự đổi văn xuôi thông thường hoặc TSV bảng tính.
export function detectsMarkdown(text: string): boolean {
  if (text.includes('\t')) return false;
  return /^(?: {0,3}#{1,6}\s+\S| {0,3}(?:```|~~~)| {0,3}>\s+\S| {0,3}[-+*]\s+\S| {0,3}\d+[.)]\s+\S)/m.test(text)
    || /(?:\*\*[^*\n]+\*\*|__[^_\n]+__|!?\[[^\]\n]+\]\([^\s)]+\)|`[^`\n]+`)/.test(text);
}

/**
 * clipboard の権限要求を避け、入力イベントのデータと設定だけで貼付けを制御する。
 * Tránh yêu cầu quyền clipboard, chỉ điều khiển dán bằng dữ liệu event nhập và cấu hình.
 * @param options - Markdown 自動検出の初期設定。
 * Cấu hình ban đầu nhận diện Markdown tự động.
 * @returns text 選択向けの clipboard plugin。
 * Plugin clipboard cho vùng chọn text.
 * @example const plugin = clipboard({ markdownPaste: false });
 */
export function clipboard(options: ClipboardOptions = {}): Plugin {
  let markdown = options.markdownPaste ?? true;
  return {
    id: 'clipboard',
    clipboard: {
      selection: 'text',
      accepts: context => context.selection.type === 'text',
      copy: selectClipboard,
      clear: clearClipboard,
      paste: (context, document, text) => document ? pasteClipboard(context, document) : success({ steps: [], content: { text, format: markdown && detectsMarkdown(text) ? 'markdown' : 'text' } }),
    },
    commands: {
      pastePlainText: { label: 'Paste plain text', input: { label: 'Plain text' }, execute: (_context, value) => value === undefined ? failure('CLIPBOARD_TEXT_REQUIRED') : success({ steps: [], content: { text: value, format: 'text' } }) },
      pasteMarkdown: { label: 'Paste Markdown', input: { label: 'Markdown' }, execute: (_context, value) => value === undefined ? failure('CLIPBOARD_TEXT_REQUIRED') : success({ steps: [], content: { text: value, format: 'markdown' } }) },
      toggleMarkdownPaste: {
        label: 'Detect Markdown on paste', readOnly: true,
        state: () => ({ enabled: true, active: markdown, mixed: false }),
        execute: () => { markdown = !markdown; return success({ steps: [] }); },
      },
    },
  };
}
