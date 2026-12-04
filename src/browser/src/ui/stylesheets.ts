import ui from './wasme-editor.css?url';
import content from './wasme-style.css?url';

interface StylesheetLoad {
  readonly link: HTMLLinkElement;
  readonly promise: Promise<void>;
  readonly cancel: () => void;
  pending: boolean;
  users: number;
}

const roots = new WeakMap<ShadowRoot, Map<string, StylesheetLoad>>();

// URL の構文エラーだけを CSS 読み込み失敗へ揃え、setup や中断の例外は変えない。
// Chỉ chuẩn hóa lỗi cú pháp URL thành lỗi tải CSS, giữ nguyên lỗi setup và hủy.
function resolveStylesheetURL(url: string, baseURI: string): string {
  try { return new URL(url, baseURI).href; }
  catch (error) {
    if (error instanceof TypeError) throw new Error('CSS_LOAD_FAILED');
    throw error;
  }
}

// URL を一度だけ確定し、preview が別の既定値へ戻らないようにする。
// Chốt URL một lần để preview không quay lại một bộ mặc định khác.
export function resolveStylesheets(overrides: { readonly ui?: string; readonly content?: string } | undefined, baseURI: string): { readonly ui: string; readonly content: string } {
  return {
    ui: resolveStylesheetURL(overrides?.ui ?? ui, overrides?.ui === undefined ? import.meta.url : baseURI),
    content: resolveStylesheetURL(overrides?.content ?? content, overrides?.content === undefined ? import.meta.url : baseURI),
  };
}

// root ごとに共有し、別 instance の CSS や中断を巻き込まない。
// Chia sẻ trong từng root để không ảnh hưởng CSS hoặc hủy của instance khác.
export async function loadStylesheets(root: ShadowRoot, urls: readonly string[], signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error('ABORTED');
  const keys = [...new Set(urls.map(url => resolveStylesheetURL(url, root.ownerDocument.baseURI)))];
  let loads = roots.get(root);
  if (!loads) { loads = new Map(); roots.set(root, loads); }
  const owned: StylesheetLoad[] = [];
  let abort!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new Error('ABORTED'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    for (const key of keys) {
      let load = loads.get(key);
      if (!load) { load = createLoad(root, key, loads); loads.set(key, load); }
      load.users++; owned.push(load);
      if (!load.link.parentNode) root.append(load.link);
    }
    await Promise.race([Promise.all(owned.map(load => load.promise)), aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
    for (const load of owned) {
      load.users--;
      if (load.pending && load.users === 0) load.cancel();
    }
  }
}

function createLoad(root: ShadowRoot, url: string, loads: Map<string, StylesheetLoad>): StylesheetLoad {
  const link = root.ownerDocument.createElement('link');
  link.rel = 'stylesheet'; link.href = url;
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((ready, failed) => { resolve = ready; reject = failed; });
  const load: StylesheetLoad = { link, promise, pending: true, users: 0, cancel: () => finish(new Error('ABORTED')) };
  const finish = (error?: Error) => {
    if (!load.pending) return;
    load.pending = false;
    link.removeEventListener('load', loaded); link.removeEventListener('error', failed);
    if (error) { loads.delete(url); link.remove(); reject(error); }
    else resolve();
  };
  const loaded = () => finish(), failed = () => finish(new Error('CSS_LOAD_FAILED'));
  link.addEventListener('load', loaded); link.addEventListener('error', failed);
  return load;
}
