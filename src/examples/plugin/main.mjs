import { createEditor } from '@wasm-editor/editor';
import '@wasm-editor/editor/style.css';
import '@wasm-editor/editor/wasme-style.css';
import { guidePlugin } from './guide-plugin.mts';

const status = document.querySelector('#status'), roundtrip = document.querySelector('#roundtrip'), destroy = document.querySelector('#destroy');
const result = await createEditor({ element: document.querySelector('#editor'), html: '<p>Public plugin text</p>', plugins: [guidePlugin()], toolbar: ['guideEmphasis', 'undo'], label: 'Plugin document' });
if (!result.ok) status.textContent = result.error.code;
else {
  const editor = result.value;
  status.textContent = 'Ready'; roundtrip.disabled = false; destroy.disabled = false;
  roundtrip.addEventListener('click', () => {
    const html = editor.getHTML(); if (!html.ok) { status.textContent = html.error.code; return; }
    const restored = editor.setHTML(html.value.content); if (!restored.ok) { status.textContent = restored.error.code; return; }
    document.querySelector('#output').value = html.value.content; status.textContent = 'Round-trip complete';
  });
  const cleanup = () => { editor.destroy(); roundtrip.disabled = true; destroy.disabled = true; status.textContent = 'Destroyed'; };
  destroy.addEventListener('click', cleanup); window.addEventListener('pagehide', cleanup, { once: true });
}
