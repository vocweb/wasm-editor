import { failure, success } from '../../../browser/src/api/types';
import type { Result } from '../../../browser/src/api/types';

export const codeLanguages = ['plaintext', 'rust', 'javascript', 'typescript', 'html', 'css', 'json', 'python'] as const;
export type CodeLanguage = typeof codeLanguages[number];
export type HighlightKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'punctuation' | 'tag';
export interface HighlightSpan { readonly text: string; readonly kind: HighlightKind }

export async function highlightCode(text: string, language: string): Promise<Result<readonly HighlightSpan[]>> {
  try {
    let module: { highlight(text: string): readonly HighlightSpan[] };
    // 選択した言語だけを読み込み、未使用の辞書で入力経路を遅くしない。
    // Chỉ tải ngôn ngữ được chọn để từ điển không dùng không làm chậm đường nhập.
    switch (language) {
      case 'plaintext': module = await import('./languages/plaintext'); break;
      case 'rust': module = await import('./languages/rust'); break;
      case 'javascript': module = await import('./languages/javascript'); break;
      case 'typescript': module = await import('./languages/typescript'); break;
      case 'html': module = await import('./languages/html'); break;
      case 'css': module = await import('./languages/css'); break;
      case 'json': module = await import('./languages/json'); break;
      case 'python': module = await import('./languages/python'); break;
      default: return failure('UNKNOWN_CODE_LANGUAGE');
    }
    return success(module.highlight(text));
  } catch {
    return failure('CODE_HIGHLIGHT_FAILED');
  }
}
