<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { createEditor } from '@wasm-editor/editor';
import '@wasm-editor/editor/style.css';
import '@wasm-editor/editor/wasme-style.css';

const element = ref(null);
const status = ref('Đang tải trình soạn thảo...');
const ready = ref(false);
const output = ref('');
const controller = new AbortController();
let editor;

function cleanup() {
  controller.abort();
  ready.value = false;
  editor?.destroy();
  editor = undefined;
}

onMounted(async () => {
  window.addEventListener('pagehide', cleanup, { once: true });
  try {
    const result = await createEditor({
      element: element.value,
      html: '<p>Xin chào từ Vue.</p>',
      label: 'Nội dung tài liệu',
      signal: controller.signal,
    });
    if (controller.signal.aborted) {
      if (result.ok) result.value.destroy();
      return;
    }
    if (!result.ok) {
      status.value = `${result.error.code}: ${result.error.message}`;
      return;
    }
    editor = result.value;
    editor.on('error', error => { status.value = `${error.code}: ${error.message}`; });
    ready.value = true;
    status.value = 'Sẵn sàng. Chỉ xuất nội dung khi bấm Xuất HTML.';
  } catch (error) {
    if (!controller.signal.aborted) {
      status.value = error instanceof Error ? error.message : String(error);
    }
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', cleanup);
  cleanup();
});

function exportHTML() {
  if (!editor) return;
  const result = editor.getHTML();
  if (!result.ok) {
    status.value = `${result.error.code}: ${result.error.message}`;
    return;
  }
  output.value = result.value.content;
  status.value = 'Đã xuất HTML vào ô văn bản, chưa lưu lên máy chủ.';
}
</script>

<template>
  <main>
    <h1>Ví dụ Vue</h1>
    <p role="status">{{ status }}</p>
    <div ref="element"></div>
    <button type="button" :disabled="!ready" @click="exportHTML">Xuất HTML</button>
    <label>HTML đã xuất<textarea rows="8" readonly :value="output"></textarea></label>
  </main>
</template>
