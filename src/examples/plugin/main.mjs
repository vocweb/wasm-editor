import { createEditor } from '@wasm-editor/editor';
import { guidePlugin } from './guide-plugin.mts';

const wrapper = document.querySelector('[data-plugin-example]');
const status = wrapper.querySelector('[data-status]'), roundtrip = wrapper.querySelector('[data-roundtrip]'), destroy = wrapper.querySelector('[data-destroy]'), output = wrapper.querySelector('[data-output]');
const controller = new AbortController();
let editor;
function roundTrip() {
  const html = editor.getHTML(); if (!html.ok) { status.textContent = html.error.code; return; }
  const restored = editor.setHTML(html.value.content); if (!restored.ok) { status.textContent = restored.error.code; return; }
  output.value = html.value.content; status.textContent = 'Round-trip complete';
}
function cleanup() {
  controller.abort(); editor?.destroy(); editor = undefined;
  roundtrip.removeEventListener('click', roundTrip); destroy.removeEventListener('click', cleanup);
  window.removeEventListener('pagehide', cleanup);
  roundtrip.disabled = true; destroy.disabled = true; status.textContent = 'Destroyed';
}
window.addEventListener('pagehide', cleanup, { once: true });
const result = await createEditor({ element: wrapper.querySelector('[data-editor]'), html: '<p>Public plugin text</p>', plugins: [guidePlugin()], toolbar: ['guideEmphasis', 'undo'], label: 'Plugin document', signal: controller.signal });
if (controller.signal.aborted) { if (result.ok) result.value.destroy(); }
else if (!result.ok) status.textContent = result.error.code;
else {
  editor = result.value;
  status.textContent = 'Ready'; roundtrip.disabled = false; destroy.disabled = false;
  roundtrip.addEventListener('click', roundTrip); destroy.addEventListener('click', cleanup);
}
