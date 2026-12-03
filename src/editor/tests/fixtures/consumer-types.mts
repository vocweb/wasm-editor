import { createEditor, documentImport, proofing, mentions, layout, type Editor, type Result } from '@wasm-editor/editor';
import { createContentView } from '@wasm-editor/editor/view';
import { mountContent, enhanceContentLinks, enhanceContentMedia, type ContentMount, type ContentMountOptions, type ContentMediaOptions } from '@wasm-editor/editor/content';
import type { PublishedContent, StaticNodeView } from '@wasm-editor/editor';

const options: ContentMountOptions = { element: document.createElement('div'), content: document.createDocumentFragment(), stylesheetUrl: '/sdk/wasme-style.css' };
const mounted: ContentMount = mountContent(options);
const mediaOptions: ContentMediaOptions = { baseURL: 'https://cms.example/', allowedOrigins: [] };
enhanceContentLinks(mounted.host.shadowRoot!)();
enhanceContentMedia(mounted.host.shadowRoot!, mediaOptions)();
await mounted.ready; mounted.destroy();
const staticView: StaticNodeView = (element, record) => { element.textContent = String(record.attributes.label); };
void staticView;

const result: Result<Editor> = await createEditor({ element: document.createElement('div'), html: '<p>Typed consumer</p>', plugins: [layout()] });
if (result.ok) {
  const html = result.value.getHTML();
  const published: Result<PublishedContent> = await result.value.getPublishedHTML(); void published;
  if (html.ok) await createContentView({ element: document.createElement('div'), html: html.value.content });
  result.value.destroy();
}
documentImport({ convert: async () => ({ ok: true, value: { html: '<p>Converted</p>', assets: [] }, diagnostics: [] }) });
proofing({ check: async input => ({ ok: true, value: { revision: input.revision, annotations: [] }, diagnostics: [] }) });
mentions({ query: async () => ({ ok: true, value: [{ id: 'object.1', label: 'Object' }], diagnostics: [] }) });
