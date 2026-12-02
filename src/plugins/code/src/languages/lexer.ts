import type { HighlightKind, HighlightSpan } from '../highlight';

interface Profile {
  readonly keywords: ReadonlySet<string>;
  readonly lineComment?: string;
  readonly blockComment?: readonly [string, string];
  readonly quotes: string;
  readonly tripleQuotes?: boolean;
  readonly tags?: boolean;
}

export function lex(text: string, profile: Profile): readonly HighlightSpan[] {
  const spans: HighlightSpan[] = [];
  let cursor = 0;
  let plainStart = 0;
  while (cursor < text.length) {
    const start = cursor;
    const char = text[cursor]!;
    let kind: HighlightKind = 'plain';
    if (profile.lineComment && text.startsWith(profile.lineComment, cursor)) {
      const end = text.indexOf('\n', cursor + profile.lineComment.length);
      cursor = end < 0 ? text.length : end;
      kind = 'comment';
    } else if (profile.blockComment && text.startsWith(profile.blockComment[0], cursor)) {
      const end = text.indexOf(profile.blockComment[1], cursor + profile.blockComment[0].length);
      cursor = end < 0 ? text.length : end + profile.blockComment[1].length;
      kind = 'comment';
    } else if (profile.quotes.includes(char)) {
      const quote = profile.tripleQuotes && text.startsWith(char.repeat(3), cursor) ? char.repeat(3) : char;
      cursor += quote.length;
      while (cursor < text.length) {
        if (text[cursor] === '\\') { cursor = Math.min(text.length, cursor + 2); continue; }
        if (text.startsWith(quote, cursor)) { cursor += quote.length; break; }
        cursor++;
      }
      kind = 'string';
    } else if (profile.tags && char === '<' && /[A-Za-z/!]/.test(text[cursor + 1] ?? '')) {
      cursor++;
      let quote = '';
      while (cursor < text.length) {
        const next = text[cursor++]!;
        if (quote) { if (next === quote) quote = ''; }
        else if (next === '"' || next === "'") quote = next;
        else if (next === '>') break;
      }
      kind = 'tag';
    } else if (/[0-9]/.test(char)) {
      cursor++;
      while (cursor < text.length && /[0-9A-Fa-f_xXobOB.]/.test(text[cursor]!)) cursor++;
      kind = 'number';
    } else if (/[A-Za-z_$]/.test(char)) {
      cursor++;
      while (cursor < text.length && /[A-Za-z0-9_$]/.test(text[cursor]!)) cursor++;
      if (profile.keywords.has(text.slice(start, cursor))) kind = 'keyword';
    } else {
      cursor++;
      if ('{}[]();:,.=+-*/<>!&|?%'.includes(char)) kind = 'punctuation';
    }
    if (kind !== 'plain') {
      if (start > plainStart) spans.push({ text: text.slice(plainStart, start), kind: 'plain' });
      spans.push({ text: text.slice(start, cursor), kind });
      plainStart = cursor;
    }
  }
  if (plainStart < text.length) spans.push({ text: text.slice(plainStart), kind: 'plain' });
  return spans;
}
