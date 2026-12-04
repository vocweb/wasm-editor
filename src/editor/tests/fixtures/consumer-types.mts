import { createEditor, documentImport, proofing, mentions, layout, type Editor, type Result } from '@wasm-editor/editor';
import { createContentView } from '@wasm-editor/editor/view';
import { mountContent, enhanceContentLinks, enhanceContentMedia, type ContentMount, type ContentMountOptions, type ContentMediaOptions } from '@wasm-editor/editor/content';
import type { PublishedContent, StaticNodeView } from '@wasm-editor/editor';

const mount = document.createElement('div'), editorMount = document.createElement('div'), viewerMount = document.createElement('div');
document.body.append(mount, editorMount, viewerMount);
const options: ContentMountOptions = { element: mount, content: document.createDocumentFragment(), stylesheetUrl: '/sdk/wasme-style.css' };
const mounted: ContentMount = mountContent(options);
const mediaOptions: ContentMediaOptions = { baseURL: 'https://cms.example/', allowedOrigins: [] };
enhanceContentLinks(mounted.host.shadowRoot!)();
enhanceContentMedia(mounted.host.shadowRoot!, mediaOptions)();
await mounted.ready; mounted.destroy();
const staticView: StaticNodeView = (element, record) => { element.textContent = String(record.attributes.label); };
void staticView;

const result: Result<Editor> = await createEditor({ element: editorMount, html: '<p>Typed consumer</p>', plugins: [layout(), { id: 'typed-css', stylesheets: ['/sdk/wasme-layout.css'] }], stylesheets: { ui: '/sdk/wasme-editor.css', content: '/sdk/wasme-style.css' } });
if (result.ok) {
  const html = result.value.getHTML();
  const published: Result<PublishedContent> = await result.value.getPublishedHTML(); void published;
  const ui: HTMLElement = result.value.ui;
  const stylesheets: { readonly ui: string; readonly content: string } = result.value.stylesheets;
  void ui;
  if (html.ok) {
    const view = await createContentView({ element: viewerMount, html: html.value.content, stylesheets });
    if (view.ok) { const surface: HTMLElement = view.value.surface; const shell: HTMLElement = view.value.ui; void surface; void shell; view.value.destroy(); }
  }
  result.value.destroy();
}
documentImport({ convert: async () => ({ ok: true, value: { html: '<p>Converted</p>', assets: [] }, diagnostics: [] }) });
proofing({ check: async input => ({ ok: true, value: { revision: input.revision, annotations: [] }, diagnostics: [] }) });
mentions({ query: async () => ({ ok: true, value: [{ id: 'object.1', label: 'Object' }], diagnostics: [] }) });
mount.remove(); editorMount.remove(); viewerMount.remove();
