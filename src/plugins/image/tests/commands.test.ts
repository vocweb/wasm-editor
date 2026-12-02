import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { initSync, CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, NodeRecord, Schema, Selection, View } from '../../../browser/src/api/types';
import { image } from '../src/index';

beforeAll(() => { initSync({ module: readFileSync(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
function harness(html: string) {
  const core = new CoreHandle('', html); const commands = image().commands!;
  const context = (): CommandContext => {
    const view = JSON.parse(core.getView()) as View; const records = new Map<string, { record: NodeRecord; from: number; to: number }>(); let index = 0;
    const visit = (path: number[]) => { const from = index, record = view.document[index++]!; for (let child = 0; child < record.children; child++) visit([...path, child]); records.set(path.join('/'), { record, from, to: index }); };
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(core.getSchema()) as Schema, nodeAt: path => records.get(path.join('/'))!.record, childrenAt: path => Array.from({ length: records.get(path.join('/'))!.record.children }, (_, child) => records.get([...path, child].join('/'))!.record), subtree: path => { const range = records.get(path.join('/'))!; return view.document.slice(range.from, range.to); } };
  };
  const select = (selection: Selection) => core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 0, steps: [], selection }));
  return { core, context, select, run(name: string, value?: string) { const result = commands[name]!.execute(context(), value); if (!result.ok) throw new Error(result.error.code); return core.dispatch(JSON.stringify({ version: 1, revision: context().revision, kind: 'command', timestampMs: 1, selection: result.value.selection ?? null, steps: result.value.steps })); },
    html: (): string => JSON.parse(core.getHTML()).content, close: () => { core.destroy(); core.free(); } };
}
it('block insertion splits marked content at the requested selection and is one Undo', () => {
  const h = harness('<p><strong>AB</strong></p>');
  try {
    const point = { path: [0, 0], offset: 1 }; h.select({ type: 'text', anchor: point, head: point });
    const before = h.html(); h.run('insertImage', '/picture.png');
    const output = h.html(); expect(output.indexOf('<strong>A</strong>')).toBeLessThan(output.indexOf('<figure')); expect(output.indexOf('<figure')).toBeLessThan(output.indexOf('<strong>B</strong>'));
    h.core.undo(); expect(h.html()).toBe(before);
  } finally { h.close(); }
});
it('resize preserves declared aspect ratio and invalid source cannot commit', () => {
  const h = harness('<p><img src="/picture.png" width="200" height="100" alt="sample"></p>');
  try {
    h.select({ type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 0], offset: 1 } });
    h.run('imageWidth', '80'); expect(h.html()).toContain('height="40"'); expect(h.html()).toContain('width="80"');
    const before = h.html(); expect(() => h.run('imageURL', 'javascript:alert(1)')).toThrow(); expect(h.html()).toBe(before);
  } finally { h.close(); }
});
it('caption survives conversion to inline and Undo restores the complete figure', () => {
  const h = harness('<figure data-node-type="image_block"><img src="/picture.png"><figcaption>Caption</figcaption></figure>');
  try {
    h.select({ type: 'text', anchor: { path: [0, 0], offset: 0 }, head: { path: [0, 0], offset: 1 } });
    const before = h.html(); h.run('imageInline'); expect(h.html()).not.toContain('<figure'); expect(h.html()).toContain('<p>Caption</p>');
    h.core.undo(); expect(h.html()).toBe(before);
  } finally { h.close(); }
});
it('host asset insertion keeps identity and validates every responsive source through core', () => {
  const h = harness('<p>Text</p>');
  try {
    h.run('insertAssetImage', JSON.stringify({ src: '/picture.png', asset_id: 'asset-1', variants: [{ url: '/small.png', width: 320 }, { url: '/large.png', width: 640 }] }));
    expect(h.html()).toContain('data-asset-id="asset-1"'); expect(h.html()).toContain('srcset="/small.png 320w, /large.png 640w"');
    const before = h.html(); expect(() => h.run('insertAssetImage', JSON.stringify({ src: '/picture.png', asset_id: 'asset-2', variants: [{ url: 'https://blocked.example/image.png', width: 320 }] }))).toThrow(); expect(h.html()).toBe(before);
  } finally { h.close(); }
});
