import { lex } from './lexer';
import type { HighlightSpan } from '../highlight';

const keywords = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
export function highlight(text: string): readonly HighlightSpan[] {
  return lex(text, { keywords, lineComment: '#', quotes: '"\'', tripleQuotes: true });
}
