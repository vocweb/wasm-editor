import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import init, { CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, CommandOperation, NodeRecord, Plugin, Selection, View } from '../../../browser/src/api/types';
import { backgroundColorValues, colorPalette, colorValues, normalizeColorValue } from '../../../browser/src/ui/color-palette';
import { formatting } from '../src/index';
import { mapMarks } from '../src/selection';

beforeAll(async () => { await init({ module_or_path: await readFile(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
function fixture(html: string, selection: Selection) {
  const handle = new CoreHandle('', html);
  handle.dispatch(JSON.stringify({ version: 1, revision: JSON.parse(handle.getView()).revision, kind: 'command', timestampMs: 0, steps: [], selection }));
  const context = (): CommandContext => {
    const view: View = JSON.parse(handle.getView());
    const records = new Map<string, readonly NodeRecord[]>();
    let cursor = 0;
    function visit(path: number[]): void {
      const start = cursor++; const record = view.document[start]!;
      for (let index = 0; index < record.children; index++) visit([...path, index]);
      records.set(path.join('/'), view.document.slice(start, cursor));
    }
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(handle.getSchema()), nodeAt: path => records.get(path.join('/'))![0]!, subtree: path => records.get(path.join('/'))!, childrenAt: path => Array.from({ length: records.get(path.join('/'))![0]!.children }, (_, index) => records.get([...path, index].join('/'))![0]!) };
  };
  function execute(plugin: Plugin, name: string, value?: string): CommandOperation {
    const result = plugin.commands![name]!.execute(context(), value);
    if (!result.ok) throw new Error(result.error.code);
    handle.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 1, steps: result.value.steps, selection: result.value.selection ?? null }));
    return result.value;
  }
  return { handle, context, execute, html: () => JSON.parse(handle.getHTML()).content as string, close: () => { handle.destroy(); handle.free(); } };
}
const range = (anchor: number, head: number): Selection => ({ type: 'text', anchor: { path: [0, 0], offset: anchor }, head: { path: [0, 0], offset: head } });
describe('formatting commands through Rust transactions', () => {
  it('splits a reverse partial range, retains direction and restores selection on Undo', () => {
    const f = fixture('<p>hello</p>', range(4, 1));
    try {
      f.execute(formatting(), 'bold');
      expect(f.html()).toBe('<p>h<strong>ell</strong>o</p>');
      expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [0, 1], offset: 3 }, head: { path: [0, 1], offset: 0 } });
      f.handle.undo(); expect(f.html()).toBe('<p>hello</p>'); expect(f.context().selection).toEqual(range(4, 1));
    } finally { f.close(); }
  });
  it('clears decoration without changing link, language or paragraph attributes', () => {
    const f = fixture('<p lang="vi" style="text-align:center"><a href="/x"><strong>hello</strong></a></p>', range(0, 5));
    try { f.execute(formatting(), 'clearFormat'); expect(f.context().nodeAt([0, 0]).marks).toEqual([{ kind: 'link', attributes: { href: '/x' } }]); expect(f.context().nodeAt([0, 0]).text).toBe('hello'); expect(f.context().nodeAt([0]).attributes).toMatchObject({ lang: 'vi', align: 'center' }); } finally { f.close(); }
  });
  it('keeps collapsed formatting in stored marks without changing content', () => {
    const f = fixture('<p>hello</p>', range(2, 2));
    try { const operation = f.execute(formatting(), 'bold'); expect(operation.steps).toEqual([]); expect(operation.storedMarks).toEqual([{ kind: 'strong', attributes: {} }]); expect(f.html()).toBe('<p>hello</p>'); } finally { f.close(); }
  });
  it('painter copies only decoration and is one-shot and instance-local', () => {
    const f = fixture('<p><strong>hello</strong></p>', range(0, 5)); const plugin = formatting();
    try {
      f.execute(plugin, 'copyFormat'); expect(plugin.commands!.paintFormat!.state!(f.context()).enabled).toBe(true);
      f.execute(plugin, 'clearFormat'); f.execute(plugin, 'paintFormat'); expect(f.html()).toBe('<p><strong>hello</strong></p>');
      expect(plugin.commands!.paintFormat!.state!(f.context()).enabled).toBe(false);
      expect(formatting().commands!.paintFormat!.state!(f.context()).enabled).toBe(false);
    } finally { f.close(); }
  });
  it('uses inherited Turkish locale and maps length-changing case selections', () => {
    const f = fixture('<p lang="tr">istanbul</p>', range(0, 8));
    try { f.execute(formatting(), 'upperCase'); expect(f.html()).toContain('İSTANBUL'); f.handle.undo(); f.execute(formatting(), 'titleCase'); expect(f.html()).toContain('İstanbul'); } finally { f.close(); }
  });
  it('inserts a separator with a usable trailing paragraph', () => {
    const f = fixture('<p>hello</p>', range(5, 5));
    try { f.execute(formatting(), 'horizontalRule'); expect(f.html()).toBe('<p>hello</p><hr><p></p>'); expect(f.context().selection).toEqual({ type: 'text', anchor: { path: [2, 0], offset: 0 }, head: { path: [2, 0], offset: 0 } }); } finally { f.close(); }
  });
  it('rejects values outside the schema without producing steps', () => {
    const f = fixture('<p>hello</p>', range(0, 5));
    try { expect(formatting().commands!.font!.execute(f.context(), 'arbitrary')).toMatchObject({ ok: false }); expect(f.html()).toBe('<p>hello</p>'); } finally { f.close(); }
  });
});

describe('formatting selection and block behavior', () => {
  it('adds a mark across mixed leaves without changing the unselected prefix or suffix', () => {
    const selection: Selection = { type: 'text', anchor: { path: [0, 0], offset: 1 }, head: { path: [0, 2], offset: 1 } };
    const f = fixture('<p>ab<strong>cd</strong>ef</p>', selection); const plugin = formatting();
    try {
      expect(plugin.commands!.bold!.state!(f.context()).mixed).toBe(true);
      f.execute(plugin, 'bold');
      expect(f.context().childrenAt([0]).map(node => [node.text, node.marks.some(mark => mark.kind === 'strong')])).toEqual([['a', false], ['b', true], ['cd', true], ['e', true], ['f', false]]);
      f.handle.undo(); expect(f.context().selection).toEqual(selection);
    } finally { f.close(); }
  });
  it('uses explicit empty stored marks rather than falling back to the caret marks', () => {
    const f = fixture('<p><strong>hello</strong></p>', range(2, 2));
    try {
      const context = { ...f.context(), storedMarks: [] };
      expect(formatting().commands!.bold!.state!(context).active).toBe(false);
      expect(mapMarks(context, marks => [...marks, { kind: 'em', attributes: {} }])).toMatchObject({ ok: true, value: { steps: [], storedMarks: [{ kind: 'em', attributes: {} }] } });
    } finally { f.close(); }
  });
  it('wraps and unwraps selected paragraphs and preserves directional selection', () => {
    const selection: Selection = { type: 'text', anchor: { path: [1, 0], offset: 3 }, head: { path: [0, 0], offset: 0 } };
    const f = fixture('<p>one</p><p>two</p>', selection); const plugin = formatting();
    try {
      f.execute(plugin, 'quote'); expect(f.html()).toBe('<blockquote><p>one</p><p>two</p></blockquote>');
      expect(plugin.commands!.quote!.state!(f.context()).active).toBe(true);
      f.execute(plugin, 'quote'); expect(f.html()).toBe('<p>one</p><p>two</p>'); expect(f.context().selection).toEqual(selection);
      f.execute(plugin, 'heading2'); expect(f.html()).toBe('<h2>one</h2><h2>two</h2>');
    } finally { f.close(); }
  });
  it('keeps painter repeat available until cancellation and never copies a link target', () => {
    const f = fixture('<p><a href="/x"><strong>hello</strong></a></p>', range(0, 5)); const plugin = formatting();
    try {
      f.execute(plugin, 'copyFormat'); f.execute(plugin, 'clearFormat'); f.execute(plugin, 'paintFormatRepeat');
      expect(plugin.commands!.paintFormatRepeat!.state!(f.context()).active).toBe(true);
      f.execute(plugin, 'clearFormat'); f.execute(plugin, 'paintFormatRepeat');
      expect(f.context().nodeAt([0, 0]).marks.filter(mark => mark.kind === 'link')).toEqual([{ kind: 'link', attributes: { href: '/x' } }]);
      f.execute(plugin, 'cancelFormatPaint'); expect(plugin.commands!.paintFormat!.execute(f.context())).toMatchObject({ ok: false });
    } finally { f.close(); }
  });
  it('maps the range end when uppercasing expands a character', () => {
    const f = fixture('<p lang="de">straße</p>', range(0, 6));
    try { f.execute(formatting(), 'upperCase'); expect(f.html()).toContain('STRASSE'); expect(f.context().selection).toEqual(range(0, 7)); } finally { f.close(); }
  });
});

describe('formatting schema-backed values', () => {
  it('offers exactly 256 unique named opaque colors and preserves classic names', () => {
    expect(colorValues).toHaveLength(256);
    expect(new Set(colorValues).size).toBe(256);
    expect(colorValues.every(value => /^#[0-9a-f]{6}$/.test(value))).toBe(true);
    const channels = [0, 51, 102, 153, 204, 255];
    for (const red of channels) for (const green of channels) for (const blue of channels) expect(colorValues).toContain(`#${[red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('')}`);
    for (let step = 1; step <= 32; step++) {
      const channel = Math.round(255 * step / 33).toString(16).padStart(2, '0');
      expect(colorValues).toContain(`#${channel.repeat(3)}`);
    }
    expect(colorPalette.every(entry => entry.name.length > 0)).toBe(true);
    expect(colorPalette.filter(entry => entry.name.startsWith('Gray '))).toHaveLength(36);
    for (const [name, value] of Object.entries({ Black: '#000000', Silver: '#c0c0c0', Gray: '#808080', White: '#ffffff', Maroon: '#800000', Red: '#ff0000', Purple: '#800080', Fuchsia: '#ff00ff', Green: '#008000', Lime: '#00ff00', Olive: '#808000', Yellow: '#ffff00', Navy: '#000080', Blue: '#0000ff', Teal: '#008080', Aqua: '#00ffff' })) {
      expect(colorPalette).toContainEqual({ value, name });
      expect(normalizeColorValue(name.toUpperCase())).toBe(value);
    }
    expect(normalizeColorValue('#ABCDEF')).toBe('#abcdef');
    expect(backgroundColorValues).toEqual(['transparent', ...colorValues]);
  });
  it.each([['textColor', 'color', colorValues], ['backgroundColor', 'background', backgroundColorValues], ['highlight', 'background', backgroundColorValues]] as const)('applies every palette value with %s and round-trips it through HTML', (command, mark, options) => {
    const f = fixture('<p>hello</p>'.repeat(options.length), range(0, 5)); const plugin = formatting();
    try {
      expect(plugin.commands![command]!.input).toMatchObject({ type: 'color', options });
      options.forEach((value, index) => {
        const position = { path: [index, 0], offset: 0 };
        f.handle.dispatch(JSON.stringify({ version: 1, revision: f.context().revision, kind: 'command', timestampMs: index + 2, steps: [], selection: { type: 'text', anchor: position, head: { ...position, offset: 5 } } }));
        f.execute(plugin, command, value);
        expect(f.context().nodeAt([index, 0]).marks).toContainEqual({ kind: mark, attributes: { value } });
      });
      f.handle.setHTML(f.html());
      options.forEach((value, index) => expect(f.context().nodeAt([index, 0]).marks).toContainEqual({ kind: mark, attributes: { value } }));
    } finally { f.close(); }
  });
  it.each([['textColor', 'color'], ['backgroundColor', 'background'], ['highlight', 'background']] as const)('rejects arbitrary CSS through %s and the underlying Wasm schema', (command, mark) => {
    const f = fixture('<p>hello</p>', range(0, 5));
    try {
      for (const value of ['#123456', 'rebeccapurple', 'rgb(1, 2, 3)', 'var(--color)', ...(mark === 'color' ? ['transparent'] : [])]) {
        expect(formatting().commands![command]!.execute(f.context(), value).ok).toBe(false);
        const operation = mapMarks(f.context(), () => [{ kind: mark, attributes: { value } }]);
        if (!operation.ok) throw new Error(operation.error.code);
        expect(() => f.handle.dispatch(JSON.stringify({ version: 1, revision: f.context().revision, kind: 'command', timestampMs: 1, steps: operation.value.steps, selection: null }))).toThrow();
      }
    } finally { f.close(); }
  });
  it.each([['textColor', ['black', 'white', 'red', 'green', 'blue'], 'color'], ['backgroundColor', ['yellow', 'transparent'], 'background'], ['highlight', ['yellow', 'transparent'], 'background']] as const)('retains legacy named values for %s', (command, aliases, mark) => {
    const f = fixture('<p>hello</p>', range(0, 5));
    try {
      for (const value of aliases) {
        f.execute(formatting(), command, value);
        expect(f.context().nodeAt([0, 0]).marks).toContainEqual({ kind: mark, attributes: { value } });
        const imported = fixture(f.html(), range(0, 5));
        try { expect(imported.context().nodeAt([0, 0]).marks).toContainEqual({ kind: mark, attributes: { value } }); } finally { imported.close(); }
      }
    } finally { f.close(); }
  });
  it.each([
    ['italic', 'em'], ['underline', 'underline'], ['strike', 'strike'], ['superscript', 'sup'], ['subscript', 'sub'],
  ])('toggles %s on selected text', (command, mark) => {
    const f = fixture('<p>hello</p>', range(0, 5)); const plugin = formatting();
    try {
      f.execute(plugin, command); expect(f.context().nodeAt([0, 0]).marks.some(value => value.kind === mark)).toBe(true);
      f.execute(plugin, command); expect(f.context().nodeAt([0, 0]).marks.some(value => value.kind === mark)).toBe(false);
    } finally { f.close(); }
  });
  it.each([
    ['font', 'serif', 'font'], ['fontSize', '24px', 'size'], ['textColor', '#FF0000', 'color'], ['backgroundColor', 'yellow', 'background'], ['highlight', '#ffff00', 'background'],
  ])('applies and round-trips %s', (command, value, mark) => {
    const f = fixture('<p>hello</p>', range(0, 5));
    try {
      f.execute(formatting(), command, value);
      expect(f.context().nodeAt([0, 0]).marks).toContainEqual({ kind: mark, attributes: { value: value.toLowerCase() } });
      const html = f.html(); f.handle.setHTML(html);
      expect(f.context().nodeAt([0, 0]).marks).toContainEqual({ kind: mark, attributes: { value: value.toLowerCase() } });
    } finally { f.close(); }
  });
  it('sets paragraph attributes without removing content and reverses indentation', () => {
    const f = fixture('<p>hello</p>', range(0, 5)); const plugin = formatting();
    try {
      f.execute(plugin, 'alignment', 'center'); f.execute(plugin, 'lineHeight', '1.5'); f.execute(plugin, 'namedStyle', 'lead'); f.execute(plugin, 'indent');
      expect(f.context().nodeAt([0]).attributes).toMatchObject({ align: 'center', line_height: '1.5', style_name: 'lead', indent: '40px' });
      f.execute(plugin, 'outdent'); expect(f.context().nodeAt([0]).attributes.indent).toBe('0px');
      expect(f.context().nodeAt([0, 0]).text).toBe('hello');
      expect(plugin.commands!.outdent!.state!(f.context()).enabled).toBe(false);
    } finally { f.close(); }
  });
});
