import { lex } from './lexer';
import type { HighlightSpan } from '../highlight';

const keywords = new Set('important inherit initial unset revert auto none block inline flex grid absolute relative fixed sticky hidden visible solid transparent'.split(' '));
export function highlight(text: string): readonly HighlightSpan[] {
  return lex(text, { keywords, blockComment: ['/*', '*/'], quotes: '"\'' });
}
