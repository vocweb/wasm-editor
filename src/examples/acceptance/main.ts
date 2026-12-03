import { createEditor, createContentView } from '../../editor/src/index';
import type { ContentView, Editor, EditorEvents } from '../../editor/src/index';
import './page.css';
import '../../browser/src/ui/wasme-style.css';

const parameters = new URLSearchParams(location.search);
const html = parameters.get('html') ?? (parameters.get('case') === 'empty' ? '' : '<h1>A place for clear thinking</h1><p>Start with an idea. Keep the words that matter.</p><p>Xin chào thế giới. 日本語を入力できます。👩‍💻</p>');
const editorElement = document.querySelector<HTMLElement>('#editor')!;
const viewerElement = document.querySelector<HTMLElement>('#viewer')!;
const status = document.querySelector<HTMLElement>('#status')!;
let viewer: ContentView | undefined;
const events: EditorEvents['documentChange'][] = [];
const errors: string[] = [];

declare global {
  interface Window {
    acceptance: { editor: Editor; events: typeof events; errors: typeof errors; createEditor: typeof createEditor; createContentView: typeof createContentView };
  }
}
const result = await createEditor({ element: editorElement, html, placeholder: 'Begin your document', label: 'Document editor' });
if (result.ok) {
  const editor = result.value;
  window.acceptance = { editor, events, errors, createEditor, createContentView };
  status.textContent = 'Ready. Changes stay in this page until you export.';
  editor.on('documentChange', event => { events.push(event); status.textContent = `Document changed. Revision ${event.revision}.`; });
  editor.on('error', error => { errors.push(error.code); status.textContent = `Editing stopped: ${error.message}.`; });
  const preview = async () => {
    const exported = editor.getHTML();
    if (!exported.ok) { status.textContent = exported.error.message; return; }
    viewer?.destroy();
    const next = await createContentView({ element: viewerElement, html: exported.value.content, label: 'Reading view' });
    if (next.ok) viewer = next.value; else status.textContent = next.error.message;
  };
  document.querySelector<HTMLButtonElement>('#preview')!.addEventListener('click', preview);
  document.querySelector<HTMLButtonElement>('#export')!.addEventListener('click', () => {
    const output = editor.getHTML();
    if (!output.ok) { status.textContent = output.error.message; return; }
    document.querySelector<HTMLElement>('#export-section')!.hidden = false;
    document.querySelector<HTMLTextAreaElement>('#html-output')!.value = output.value.content;
  });
  window.addEventListener('pagehide', () => { viewer?.destroy(); editor.destroy(); }, { once: true });
  await preview();
} else { status.textContent = `Cannot start editor: ${result.error.message}.`; }
