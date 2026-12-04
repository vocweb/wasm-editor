import { createEditor } from '../sdk/editor.js';

const wrapper = document.body, controller = new AbortController();
let editor;
window.addEventListener('pagehide', () => { controller.abort(); editor?.destroy(); }, { once: true });
const result = await createEditor({ element: wrapper.querySelector('#editor'), html: '<p>Publish this text</p>', label: 'Publish document', toolbar: ['bold', 'italic', 'undo'], signal: controller.signal });
const status = wrapper.querySelector('#status'), publish = wrapper.querySelector('#publish'), read = wrapper.querySelector('#read');
if (!result.ok) status.textContent = result.error.code;
else {
  editor = result.value;
  status.textContent = 'Ready'; publish.disabled = false;
  publish.addEventListener('click', async () => {
    const published = await result.value.getPublishedHTML();
    if (!published.ok) { status.textContent = published.error.code; return; }
    const response = await fetch('./api/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: published.value.content }) });
    const saved = await response.json();
    if (!response.ok) { status.textContent = saved.error; return; }
    read.href = `./static?id=${saved.id}`; read.hidden = false; status.textContent = 'Saved';
  }, { signal: controller.signal });
}
