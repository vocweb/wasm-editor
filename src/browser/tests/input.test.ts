import { describe, expect, it } from 'vitest';
import { compare, ordered, textDifference } from '../src/input/operations';

describe('native input reconciliation', () => {
  it.each([
    ['abc', 'abXc', { from: 2, to: 2, insert: 'X' }],
    ['a😀b', 'a😁b', { from: 1, to: 3, insert: '😁' }],
    ['Xin chao', 'Xin chào', { from: 6, to: 7, insert: 'à' }],
    ['a👩‍💻z', 'az', { from: 1, to: 6, insert: '' }],
    ['e\u0301', 'e\u0300', { from: 1, to: 2, insert: '\u0300' }],
    ['', '한글', { from: 0, to: 0, insert: '한글' }],
    ['abc', 'abc', { from: 3, to: 3, insert: '' }],
  ])('keeps a scalar-safe splice for %j -> %j', (before, after, expected) => {
    expect(textDifference(before, after)).toEqual(expected);
    const delta = textDifference(before, after);
    expect(before.slice(0, delta.from) + delta.insert + before.slice(delta.to)).toBe(after);
  });
  it('orders reverse selections numerically without losing their original orientation', () => {
    const anchor = { path: [1, 10], offset: 0 };
    const head = { path: [1, 2], offset: 4 };
    const selection = { type: 'text', anchor, head } as const;
    expect(ordered(selection)).toEqual([head, anchor]);
    expect(selection.anchor).toBe(anchor);
    expect(compare({ path: [1, 2], offset: 3 }, head)).toBeLessThan(0);
  });
});
