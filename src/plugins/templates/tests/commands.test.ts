import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { initSync, CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { CommandContext, NodeRecord, Schema, View } from '../../../browser/src/api/types';
import { exportResolved, previewMergeFields, templates } from '../src/index';

beforeAll(() => { initSync({ module: readFileSync(new URL('../../../wasm/pkg/wasm_editor_bg.wasm', import.meta.url)) }); });
function harness(html: string, schema = '') {
  const core = new CoreHandle(schema, html);
  const context = (): CommandContext => {
    const view = JSON.parse(core.getView()) as View;
    const records = new Map<string, { node: NodeRecord; from: number; to: number }>(); let index = 0;
    const visit = (path: number[]) => { const from = index, node = view.document[index++]!; for (let child = 0; child < node.children; child++) visit([...path, child]); records.set(path.join('/'), { node, from, to: index }); };
    visit([]);
    return { revision: view.revision, selection: view.selection, schema: JSON.parse(core.getSchema()) as Schema, nodeAt: path => records.get(path.join('/'))!.node, childrenAt: path => Array.from({ length: records.get(path.join('/'))!.node.children }, (_, child) => records.get([...path, child].join('/'))!.node), subtree: path => { const entry = records.get(path.join('/'))!; return view.document.slice(entry.from, entry.to); } };
  };
  return { core, context, close: () => { core.destroy(); core.free(); } };
}
it('static templates return checked-core content operations, unknown IDs do not write', () => {
  const h = harness('<p>Before</p>');
  try {
    const plugin = templates({ templates: [{ id: 'letter', title: 'Letter', html: '<p>Hello<script>removed</script></p>' }] });
    const result = plugin.commands!.insertTemplate!.execute(h.context(), 'letter');
    expect(result.ok && result.value.content).toEqual({ text: '<p>Hello<script>removed</script></p>', format: 'html' });
    if (!result.ok) throw new Error(result.error.code);
    const checked = new CoreHandle('', result.value.content!.text);
    try { expect(JSON.parse(checked.getHTML()).content).toBe('<p>Hello</p>'); expect(JSON.parse(checked.getView()).diagnostics.length).toBeGreaterThan(0); } finally { checked.destroy(); checked.free(); }
    expect(plugin.commands!.insertTemplate!.execute(h.context(), 'unknown').ok).toBe(false);
  } finally { h.close(); }
});
it('field fill is one real core transaction and undo preserves protected structure', () => {
  const h = harness('<p data-protected="true">Fixed <span data-node-type="merge_field" data-merge-key="name" data-fillable="true"></span> tail</p>');
  try {
    const before = JSON.parse(h.core.getHTML()).content;
    const result = templates().commands!.fillMergeFields!.execute(h.context(), JSON.stringify({ name: '<img src=x onerror=bad()> & {{code}}' }));
    if (!result.ok) throw new Error(result.error.code);
    h.core.dispatch(JSON.stringify({ version: 1, revision: h.context().revision, kind: 'command', timestampMs: 0, steps: result.value.steps, selection: null }));
    const output = JSON.parse(h.core.getHTML()).content as string;
    expect(output).toContain('&lt;img src=x onerror=bad()&gt; &amp; {{code}}'); expect(output).not.toContain('<img');
    h.core.undo(); expect(JSON.parse(h.core.getHTML()).content).toBe(before);
    h.core.redo(); expect(JSON.parse(h.core.getHTML()).content).toBe(output);
    h.core.setReadOnly(true);
    const filled = templates().commands!.fillMergeFields!.execute(h.context(), '{"name":"Other"}');
    if (!filled.ok) throw new Error(filled.error.code);
    expect(() => h.core.dispatch(JSON.stringify({ version: 1, revision: h.context().revision, kind: 'command', timestampMs: 0, steps: filled.value.steps, selection: null }))).toThrow();
  } finally { h.close(); }
});
it('missing values produce diagnostics and untrusted values cannot create markup in resolved output', () => {
  const h = harness('<p>Hello <span data-node-type="merge_field" data-merge-key="name" data-fillable="true"></span></p>');
  try {
    const editor = { getHTML: () => ({ ok: true as const, value: JSON.parse(h.core.getHTML()), diagnostics: [] }) };
    const before = h.core.getSnapshot();
    const preview = previewMergeFields(editor, {}); expect(preview.ok && preview.value.content).toContain('{{name}}'); expect(preview.diagnostics[0]?.code).toBe('MERGE_VALUE_MISSING');
    const missing = exportResolved(editor, {}); expect(missing.ok).toBe(false); expect(!missing.ok && missing.error.code).toBe('MERGE_VALUES_MISSING');
    const output = exportResolved(editor, { name: '<script>alert(1)</script>&' });
    expect(output.ok && output.value.content).toBe('<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;&amp;</p>'); expect(h.core.getSnapshot()).toBe(before);
    expect(previewMergeFields(editor, { name: 'bad\0value' }).ok).toBe(false);
    const filled = templates().commands!.fillMergeFields!.execute(h.context(), '{}'); expect(filled.diagnostics[0]?.code).toBe('MERGE_VALUE_MISSING');
  } finally { h.close(); }
});
it('locked fields and code contexts reject commands before dispatch', () => {
  const h = harness('<p data-protected="true">Fixed <span data-node-type="merge_field" data-merge-key="name" data-fillable="false"></span></p>');
  const code = harness('<pre><code>const x = 1;</code></pre>');
  try {
    expect(templates().commands!.fillMergeFields!.execute(h.context(), '{"name":"An"}').ok).toBe(false);
    expect(templates().commands!.insertMergeField!.execute(code.context(), 'name').ok).toBe(false);
    expect(templates().commands!.insertMergeField!.execute(code.context(), 'x()').ok).toBe(false);
  } finally { h.close(); code.close(); }
});
it('resolved output recognizes a field when the custom schema needs no span type marker', () => {
  const base = new CoreHandle('', '');
  let schema: Schema;
  try { schema = JSON.parse(base.getSchema()) as Schema; } finally { base.destroy(); base.free(); }
  const { atom: _atom, mention: _mention, footnote_ref: _footnote, ...nodes } = schema.nodes;
  const h = harness('<p>Hello <span data-merge-key="name" data-fillable="true"></span></p>', JSON.stringify({ ...schema, nodes }));
  try {
    const editor = { getHTML: () => ({ ok: true as const, value: JSON.parse(h.core.getHTML()), diagnostics: [] }) };
    expect(editor.getHTML().value.content).not.toContain('data-node-type="merge_field"');
    const missing = exportResolved(editor, {}); expect(!missing.ok && missing.error.code).toBe('MERGE_VALUES_MISSING');
    const resolved = exportResolved(editor, { name: 'An & Bình' }); expect(resolved.ok && resolved.value.content).toBe('<p>Hello An &amp; Bình</p>');
  } finally { h.close(); }
});
