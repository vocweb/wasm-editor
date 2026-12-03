import { createEditor } from '../sdk/editor.js';

const result = await createEditor({ element: document.querySelector('#editor'), html: '<p>Publish this text</p>', label: 'Publish document', toolbar: ['bold', 'italic', 'undo'] });
const status = document.querySelector('#status'), publish = document.querySelector('#publish'), read = document.querySelector('#read');
if (!result.ok) status.textContent = result.error.code;
else {
  status.textContent = 'Ready'; publish.disabled = false;
  publish.addEventListener('click', async () => {
    const published = await result.value.getPublishedHTML();
    if (!published.ok) { status.textContent = published.error.code; return; }
    const response = await fetch('./api/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: published.value.content }) });
    const saved = await response.json();
    if (!response.ok) { status.textContent = saved.error; return; }
    read.href = `./static?id=${saved.id}`; read.hidden = false; status.textContent = 'Saved';
  });
  window.addEventListener('pagehide', () => result.value.destroy(), { once: true });
}
