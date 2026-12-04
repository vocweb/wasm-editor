import { createEditor, createContentView } from '../../editor/src/index';
import type { ContentView, Editor, EditorEvents } from '../../editor/src/index';
import './page.css';

const parameters = new URLSearchParams(location.search);
const html = parameters.get('html') ?? (parameters.get('case') === 'empty' ? '' : '<h1>A place for clear thinking</h1><p>Start with an idea. Keep the words that matter.</p><p>Xin chào thế giới. 日本語を入力できます。👩‍💻</p>');
const wrapper = document.querySelector<HTMLElement>('main')!;
const editorElement = wrapper.querySelector<HTMLElement>('#editor')!;
const viewerElement = wrapper.querySelector<HTMLElement>('#viewer')!;
const status = wrapper.querySelector<HTMLElement>('#status')!;
const controller = new AbortController();
let previewController: AbortController | undefined;
let viewer: ContentView | undefined;
const events: EditorEvents['documentChange'][] = [];
const errors: string[] = [];

declare global {
  interface Window {
    acceptance: { editor: Editor; events: typeof events; errors: typeof errors; createEditor: typeof createEditor; createContentView: typeof createContentView };
  }
}
window.addEventListener('pagehide', () => { controller.abort(); previewController?.abort(); viewer?.destroy(); if (window.acceptance) window.acceptance.editor.destroy(); }, { once: true });
const result = await createEditor({ element: editorElement, html, placeholder: 'Begin your document', label: 'Document editor', signal: controller.signal });
if (result.ok) {
  const editor = result.value;
  window.acceptance = { editor, events, errors, createEditor, createContentView };
  status.textContent = 'Ready. Changes stay in this page until you export.';
  editor.on('documentChange', event => { events.push(event); status.textContent = `Document changed. Revision ${event.revision}.`; });
  editor.on('error', error => { errors.push(error.code); status.textContent = `Editing stopped: ${error.message}.`; });
  const preview = async () => {
    const exported = editor.getHTML();
    if (!exported.ok) { status.textContent = exported.error.message; return; }
    previewController?.abort(); viewer?.destroy();
    const pending = new AbortController(); previewController = pending;
    const next = await createContentView({ element: viewerElement, html: exported.value.content, label: 'Reading view', stylesheets: editor.stylesheets, signal: pending.signal });
    if (pending.signal.aborted || controller.signal.aborted) { if (next.ok) next.value.destroy(); return; }
    if (next.ok) viewer = next.value; else status.textContent = next.error.message;
  };
  wrapper.querySelector<HTMLButtonElement>('#preview')!.addEventListener('click', preview, { signal: controller.signal });
  wrapper.querySelector<HTMLButtonElement>('#export')!.addEventListener('click', () => {
    const output = editor.getHTML();
    if (!output.ok) { status.textContent = output.error.message; return; }
    wrapper.querySelector<HTMLElement>('#export-section')!.hidden = false;
    wrapper.querySelector<HTMLTextAreaElement>('#html-output')!.value = output.value.content;
  }, { signal: controller.signal });
  await preview();
} else { status.textContent = `Cannot start editor: ${result.error.message}.`; }
