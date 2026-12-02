import { lex } from './lexer';
import type { HighlightSpan } from '../highlight';

const keywords = new Set('abstract any as assert asserts async await boolean break case catch class const constructor continue declare default delete do else enum export extends false finally for from function if implements import in infer instanceof interface is keyof let module namespace never new null number object of override private protected public readonly return satisfies static string super switch symbol this throw true try type typeof undefined unique unknown var void while yield'.split(' '));
export function highlight(text: string): readonly HighlightSpan[] {
  return lex(text, { keywords, lineComment: '//', blockComment: ['/*', '*/'], quotes: '"\'`' });
}
