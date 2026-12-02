import { createContentView } from './node_modules/@wasm-editor/editor/dist/view.js';

const result = await createContentView({ element: document.querySelector('#viewer'), html: '<p><span lang="vi">Chào bạn.</span> <span data-node-type="mention" data-mention-id="object.1" data-mention-label="An">@An</span></p>', label: 'Standalone reading view' });
document.querySelector('#status').textContent = result.ok ? 'Ready' : result.error.code;
if (result.ok) window.addEventListener('pagehide', () => result.value.destroy(), { once: true });
