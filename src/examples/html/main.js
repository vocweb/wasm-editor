import { createEditor } from './node_modules/@wasm-editor/editor/dist/editor.js';

export async function mountExample(wrapper) {
  const element = wrapper.querySelector('[data-editor]');
  const status = wrapper.querySelector('[data-status]');
  const button = wrapper.querySelector('[data-export]');
  const output = wrapper.querySelector('[data-output]');
  const controller = new AbortController();
  let editor;
  function exportHTML() {
    if (!editor) return;
    const result = editor.getHTML();
    if (!result.ok) { status.textContent = `${result.error.code}: ${result.error.message}`; return; }
    output.value = result.value.content;
    status.textContent = 'Đã xuất HTML vào ô văn bản, chưa lưu lên máy chủ.';
  }
  function cleanup() {
    controller.abort();
    button.disabled = true;
    button.removeEventListener('click', exportHTML);
    window.removeEventListener('pagehide', cleanup);
    editor?.destroy(); editor = undefined;
  }
  window.addEventListener('pagehide', cleanup, { once: true });
  try {
    const result = await createEditor({ element, html: element.dataset.initialHtml, label: 'Nội dung tài liệu', signal: controller.signal });
    if (controller.signal.aborted) { if (result.ok) result.value.destroy(); }
    else if (!result.ok) status.textContent = `${result.error.code}: ${result.error.message}`;
    else {
      editor = result.value;
      editor.on('error', error => { status.textContent = `${error.code}: ${error.message}`; });
      button.addEventListener('click', exportHTML);
      button.disabled = false;
      status.textContent = 'Sẵn sàng. Chỉ xuất nội dung khi bấm Xuất HTML.';
    }
  } catch (error) {
    if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error);
  }
  return cleanup;
}

await Promise.all([...document.querySelectorAll('[data-editor-example]')].map(mountExample));
