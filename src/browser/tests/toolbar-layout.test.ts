import { describe, expect, it } from 'vitest';
import { fitToolbarRows } from '../src/ui/toolbar-layout';

describe('toolbar row placement', () => {
  const rows = [[['undo', 'redo'], ['bold', 'strike']], [['search', 'sourceEdit']]];
  const widths = new Map(['undo', 'redo', 'bold', 'strike', 'search', 'sourceEdit'].map(id => [id, 20] as const));
  it('keeps groups in their configured row and restores order after overflow', () => {
    const narrow = fitToolbarRows(rows, widths, 70, 20, 5, false);
    expect(narrow.visible).toEqual([[['undo', 'redo']], [['search', 'sourceEdit']]]);
    expect(narrow.overflow).toEqual(['bold', 'strike']);
    expect(fitToolbarRows(rows, widths, 200, 20, 5, false)).toEqual({ visible: rows, overflow: [], more: false });
  });
  it('reserves More on the last row when unlisted controls exist', () => {
    expect(fitToolbarRows(rows, widths, 60, 20, 5, true)).toEqual({ visible: [[['undo', 'redo']], [['search']]], overflow: ['bold', 'strike', 'sourceEdit'], more: true });
  });
  it('ignores missing optional controls and removes empty groups without leading separators', () => {
    expect(fitToolbarRows([[['missing'], ['bold']]], widths, 20, 20, 5, false)).toEqual({ visible: [[['bold']]], overflow: [], more: false });
  });
  it('retains every configured row even when only More fits', () => {
    expect(fitToolbarRows(rows, widths, 20, 20, 5, true)).toEqual({ visible: [[['undo']], []], overflow: ['redo', 'bold', 'strike', 'search', 'sourceEdit'], more: true });
  });
  it('supports one and three rows without moving controls across rows', () => {
    for (const count of [1, 3]) {
      const layout = Array.from({ length: count }, (_, index) => [[['undo', 'redo', 'bold'][index]!]]);
      expect(fitToolbarRows(layout, widths, 100, 20, 5, false).visible).toEqual(layout);
    }
  });
  it('moves a normalized menu trigger atomically and restores its configured position', () => {
    const grouped = [[['undo', 'listTools', 'bold']], [['tableTools']]];
    const sizes = new Map([['undo', 20], ['listTools', 30], ['bold', 20], ['tableTools', 30]]);
    expect(fitToolbarRows(grouped, sizes, 50, 20, 5, true)).toEqual({
      visible: [[['undo']], []], overflow: ['listTools', 'bold', 'tableTools'], more: true,
    });
    expect(fitToolbarRows(grouped, sizes, 200, 20, 5, false)).toEqual({
      visible: grouped, overflow: [], more: false,
    });
  });
});
