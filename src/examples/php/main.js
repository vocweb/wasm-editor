import { createEditor } from './node_modules/@wasm-editor/editor/dist/editor.js';

const element = document.querySelector('#editor');
const status = document.querySelector('#status');
const button = document.querySelector('#export');
const output = document.querySelector('#output');
const controller = new AbortController();
let editor;

function cleanup() {
  controller.abort();
  button.disabled = true;
  button.removeEventListener('click', exportHTML);
  editor?.destroy();
  editor = undefined;
}

function exportHTML() {
  if (!editor) return;
  const result = editor.getHTML();
  if (!result.ok) {
    status.textContent = `${result.error.code}: ${result.error.message}`;
    return;
  }
  output.value = result.value.content;
  status.textContent = 'Đã xuất HTML vào ô văn bản, chưa lưu lên máy chủ.';
}

window.addEventListener('pagehide', cleanup, { once: true });

try {
  const result = await createEditor({
    element,
    html: element.dataset.initialHtml,
    label: 'Nội dung tài liệu',
    signal: controller.signal,
  });
  if (controller.signal.aborted) {
    if (result.ok) result.value.destroy();
  } else if (!result.ok) {
    status.textContent = `${result.error.code}: ${result.error.message}`;
  } else {
    editor = result.value;
    editor.on('error', error => { status.textContent = `${error.code}: ${error.message}`; });
    button.addEventListener('click', exportHTML);
    button.disabled = false;
    status.textContent = 'Sẵn sàng. Chỉ xuất nội dung khi bấm Xuất HTML.';
  }
} catch (error) {
  if (!controller.signal.aborted) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
}
