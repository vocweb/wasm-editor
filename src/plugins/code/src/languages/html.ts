import { lex } from './lexer';
import type { HighlightSpan } from '../highlight';

const keywords: ReadonlySet<string> = new Set();
export function highlight(text: string): readonly HighlightSpan[] {
  return lex(text, { keywords, blockComment: ['<!--', '-->'], quotes: '', tags: true });
}
