import initWasm, { CoreHandle } from '../../../wasm/pkg/wasm_editor.js';
import type { EditorOptions, Schema } from './types';

let loading: Promise<unknown> | undefined;
const mounted = new WeakMap<HTMLElement, object>();

export function acquireMount(element: HTMLElement): (() => void) | undefined {
  if (mounted.has(element)) return undefined;
  const owner = {};
  mounted.set(element, owner);
  return () => { if (mounted.get(element) === owner) mounted.delete(element); };
}

// 非同期の待機ごとに同じ順で確認し、editor と viewer の失敗 code を揃える。
// Kiểm tra cùng thứ tự sau mỗi lần chờ bất đồng bộ để editor và viewer trả cùng mã lỗi.
export function assertMountLive(options: Pick<EditorOptions, 'element' | 'signal'>): void {
  if (options.signal?.aborted) throw new Error('ABORTED');
  if (!options.element.isConnected) throw new Error('MOUNT_NOT_CONNECTED');
}

export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new Error('ABORTED'));
  return new Promise<T>((resolve, reject) => {
    const aborted = () => { signal.removeEventListener('abort', aborted); reject(new Error('ABORTED')); };
    signal.addEventListener('abort', aborted, { once: true });
    promise.then(value => { signal.removeEventListener('abort', aborted); resolve(value); }, error => { signal.removeEventListener('abort', aborted); reject(error); });
  });
}

// 同じ bindgen instance の初期化を共有し、editor と viewer の並行起動を競合させない。
// Chia sẻ khởi tạo cùng instance bindgen để editor và viewer chạy đồng thời không tranh chấp.
export async function loadWasm(options: Pick<EditorOptions, 'wasm'>): Promise<void> {
  const attempt = loading ??= initWasm(options.wasm ? { module_or_path: options.wasm } : undefined);
  try { await attempt; }
  catch (error) { if (loading === attempt) loading = undefined; throw new Error('WASM_LOAD_FAILED', { cause: error }); }
}

// 登録を初期化時に一度だけ統合し、editor と viewer に同じ凍結 Schema を使わせる。
// Chỉ ghép đăng ký một lần khi khởi tạo để editor và viewer dùng cùng Schema cố định.
export function createCore(options: Pick<EditorOptions, 'html' | 'snapshot' | 'schema' | 'plugins'>): CoreHandle {
  let config = options.schema ?? '';
  if (options.plugins?.some(plugin => plugin.nodes || plugin.marks)) {
    let schema: Schema;
    if (config) schema = JSON.parse(config);
    else {
      const base = new CoreHandle('', '');
      try { schema = JSON.parse(base.getSchema()); } finally { base.destroy(); base.free(); }
    }
    const nodes = { ...schema.nodes };
    const marks = { ...schema.marks };
    const registeredMarks: string[] = [];
    for (const plugin of options.plugins) {
      for (const [name, declaration] of Object.entries(plugin.nodes ?? {})) {
        if (Object.hasOwn(nodes, name)) throw new Error('INVALID_PLUGIN');
        Object.defineProperty(nodes, name, { value: declaration, enumerable: true });
      }
      for (const [name, declaration] of Object.entries(plugin.marks ?? {})) {
        if (Object.hasOwn(marks, name)) throw new Error('INVALID_PLUGIN');
        Object.defineProperty(marks, name, { value: declaration, enumerable: true });
        registeredMarks.push(name);
      }
    }
    if (registeredMarks.length) for (const [name, declaration] of Object.entries(nodes)) if (declaration.role === 'text') {
      Object.defineProperty(nodes, name, { value: { ...declaration, marks: [...new Set([...declaration.marks, ...registeredMarks])] }, enumerable: true });
    }
    config = JSON.stringify({ ...schema, nodes, marks });
  }
  const core = new CoreHandle(config, options.html ?? '');
  try {
    if (options.snapshot !== undefined) core.setSnapshot(options.snapshot);
    return core;
  } catch (error) { core.destroy(); core.free(); throw error; }
}
