import { lex } from './lexer';
import type { HighlightSpan } from '../highlight';

const keywords = new Set('async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield'.split(' '));
export function highlight(text: string): readonly HighlightSpan[] {
  return lex(text, { keywords, lineComment: '//', blockComment: ['/*', '*/'], quotes: '"\'`' });
}
