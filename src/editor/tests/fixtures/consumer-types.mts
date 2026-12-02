import { createEditor, documentImport, proofing, mentions, layout, type Editor, type Result } from '@wasm-editor/editor';
import { createContentView } from '@wasm-editor/editor/view';

const result: Result<Editor> = await createEditor({ element: document.createElement('div'), html: '<p>Typed consumer</p>', plugins: [layout()] });
if (result.ok) {
  const html = result.value.getHTML();
  if (html.ok) await createContentView({ element: document.createElement('div'), html: html.value.content });
  result.value.destroy();
}
documentImport({ convert: async () => ({ ok: true, value: { html: '<p>Converted</p>', assets: [] }, diagnostics: [] }) });
proofing({ check: async input => ({ ok: true, value: { revision: input.revision, annotations: [] }, diagnostics: [] }) });
mentions({ query: async () => ({ ok: true, value: [{ id: 'object.1', label: 'Object' }], diagnostics: [] }) });
