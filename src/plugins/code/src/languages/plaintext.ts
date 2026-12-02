import type { HighlightSpan } from '../highlight';

export function highlight(text: string): readonly HighlightSpan[] {
  return text === '' ? [] : [{ text, kind: 'plain' }];
}
