import { createContentView } from './node_modules/@wasm-editor/editor/dist/view.js';

const wrapper = document.body, controller = new AbortController();
let viewer;
window.addEventListener('pagehide', () => { controller.abort(); viewer?.destroy(); }, { once: true });
const result = await createContentView({ element: wrapper.querySelector('#viewer'), html: '<p><span lang="vi">Chào bạn.</span> <span data-node-type="mention" data-mention-id="object.1" data-mention-label="An">@An</span></p>', label: 'Standalone reading view', signal: controller.signal });
if (controller.signal.aborted) { if (result.ok) result.value.destroy(); }
else { wrapper.querySelector('#status').textContent = result.ok ? 'Ready' : result.error.code; if (result.ok) viewer = result.value; }
