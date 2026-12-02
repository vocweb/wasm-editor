import { describe, expect, it } from 'vitest';
import { pageDimensions } from '../src/index';

describe('printable page settings', () => {
  it('uses real A4 dimensions and swaps printable axes for landscape', () => {
    expect(pageDimensions({ paper: 'A4', orientation: 'portrait', margin: 20 })).toEqual({ ok: true, value: { width: 210, height: 297, contentWidth: 170, contentHeight: 257 }, diagnostics: [] });
    expect(pageDimensions({ paper: 'Letter', orientation: 'landscape', margin: 10 })).toEqual({ ok: true, value: { width: 279.4, height: 215.9, contentWidth: 259.4, contentHeight: 195.9 }, diagnostics: [] });
  });
  it('rejects margins that cannot enter the supported layout contract', () => {
    for (const margin of [-1, 51, Infinity, NaN]) expect(pageDimensions({ paper: 'A4', orientation: 'portrait', margin }).ok).toBe(false);
  });
});
