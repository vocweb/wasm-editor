import { lex } from './lexer';
import type { HighlightSpan } from '../highlight';

const keywords = new Set(['true', 'false', 'null']);
export function highlight(text: string): readonly HighlightSpan[] {
  return lex(text, { keywords, quotes: '"' });
}
