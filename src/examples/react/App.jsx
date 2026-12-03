import { useEffect, useRef, useState } from 'react';
import { createEditor } from '@wasm-editor/editor';
import '@wasm-editor/editor/style.css';
import '@wasm-editor/editor/wasme-style.css';

export default function App() {
  const element = useRef(null);
  const editor = useRef(null);
  const initialization = useRef(Promise.resolve());
  const [status, setStatus] = useState('Đang tải trình soạn thảo...');
  const [ready, setReady] = useState(false);
  const [output, setOutput] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const cleanup = () => {
      controller.abort();
      editor.current?.destroy();
      editor.current = null;
    };
    window.addEventListener('pagehide', cleanup, { once: true });

    async function mount() {
      try {
        const result = await createEditor({
          element: element.current,
          html: '<p>Xin chào từ React.</p>',
          label: 'Nội dung tài liệu',
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          if (result.ok) result.value.destroy();
          return;
        }
        if (!result.ok) {
          setStatus(`${result.error.code}: ${result.error.message}`);
          return;
        }
        editor.current = result.value;
        result.value.on('error', error => { setStatus(`${error.code}: ${error.message}`); });
        setReady(true);
        setStatus('Sẵn sàng. Chỉ xuất nội dung khi bấm Xuất HTML.');
      } catch (error) {
        if (!controller.signal.aborted) {
          setStatus(error instanceof Error ? error.message : String(error));
        }
      }
    }

    // StrictMode の再 mount は前回の初期化終了を待ち、同じ要素の二重所有を防ぐ。
    // Lần mount lại của StrictMode chờ khởi tạo trước kết thúc để tránh hai instance cùng sở hữu một phần tử.
    initialization.current = initialization.current.then(async () => { if (!controller.signal.aborted) await mount(); });
    return () => {
      window.removeEventListener('pagehide', cleanup);
      cleanup();
    };
  }, []);

  function exportHTML() {
    if (!editor.current) return;
    const result = editor.current.getHTML();
    if (!result.ok) {
      setStatus(`${result.error.code}: ${result.error.message}`);
      return;
    }
    setOutput(result.value.content);
    setStatus('Đã xuất HTML vào ô văn bản, chưa lưu lên máy chủ.');
  }

  return (
    <main>
      <h1>Ví dụ React</h1>
      <p role="status">{status}</p>
      <div ref={element} />
      <button type="button" disabled={!ready} onClick={exportHTML}>Xuất HTML</button>
      <label>HTML đã xuất<textarea rows={8} readOnly value={output} /></label>
    </main>
  );
}
