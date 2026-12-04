import { failure } from '../../../browser/src/api/types';
import type { Result } from '../../../browser/src/api/types';
import type { AssetAdapter, AssetCapability, AssetContext, AssetManager, AssetOptions } from './contract';
import { mountAssetManager } from './ui';
import stylesheetUrl from './wasme-asset-manager.css?url';

export type { Asset, AssetAdapter, AssetCapability, AssetContext, AssetManager, AssetOptions, AssetPage, AssetProgress, AssetQuery, AssetSearch, AssetTransform, AssetUpload, AssetVariant, AssetVariantRequest } from './contract';

type Cancellation = 'ASSET_CANCELLED' | 'ASSET_STALE' | 'ASSET_DESTROYED';
interface Job { readonly cancel: (code: Cancellation) => void }

/**
 * host の資産操作を中止可能な窓口にまとめ、SDK に backend を持たせない。
 * Gom thao tác tài nguyên host vào cửa sổ có thể hủy để SDK không giữ backend.
 * @param adapter - host が提供する任意の資産操作。
 * Các thao tác tài nguyên tùy chọn do host cung cấp.
 * @returns 対応能力と中止・破棄を持つ manager plugin。
 * Plugin manager có khả năng hỗ trợ, hủy và kết thúc.
 * @example const manager = assetManager(adapter); try { const result = await manager.list(); if (!result.ok) throw new Error(result.error.code); } finally { manager.destroy(); }
 */
export function assetManager(adapter: AssetAdapter): AssetManager {
  const jobs = new Map<string, Job>();
  let destroyed = false;
  const capabilities = Object.freeze({
    list: typeof adapter.list === 'function',
    search: typeof adapter.search === 'function',
    select: typeof adapter.select === 'function',
    upload: typeof adapter.upload === 'function',
    rename: typeof adapter.rename === 'function',
    delete: typeof adapter.delete === 'function',
    transform: typeof adapter.transform === 'function',
    variants: typeof adapter.variants === 'function',
  });

  function run<T>(operation: AssetCapability, options: AssetOptions = {}, invoke: (context: AssetContext) => Promise<Result<T>>): Promise<Result<T>> {
    if (destroyed) return Promise.resolve(failure('ASSET_DESTROYED'));
    if (!capabilities[operation]) return Promise.resolve(failure('ASSET_UNAVAILABLE'));
    if (options.signal?.aborted) return Promise.resolve(failure('ASSET_CANCELLED'));
    const key = options.key ?? operation;
    const previous = jobs.get(key);
    const controller = new AbortController();
    return new Promise(resolve => {
      let active = true;
      function finish(result: Result<T>, abort = false): void {
        if (!active) return;
        active = false;
        if (jobs.get(key) === job) jobs.delete(key);
        options.signal?.removeEventListener('abort', onAbort);
        // 非協調なホストが完了しなくても、キャンセルされた呼出元を待たせない。
        // Không bắt bên gọi chờ host không hợp tác hoàn tất sau khi đã hủy.
        resolve(result);
        if (abort) controller.abort();
      }
      const job: Job = { cancel: code => finish(failure(code), true) };
      const onAbort = () => job.cancel('ASSET_CANCELLED');
      jobs.set(key, job);
      options.signal?.addEventListener('abort', onAbort, { once: true });
      previous?.cancel('ASSET_STALE');
      if (!active) return;
      const context: AssetContext = {
        signal: controller.signal,
        progress: value => {
          if (!active) return;
          try { options.onProgress?.(value); }
          catch { finish(failure('ASSET_PROGRESS_FAILED'), true); }
        },
      };
      try {
        // 遅い応答を必ず消費し、古い結果や秘密を含む例外を外へ漏らさない。
        // Luôn tiếp nhận phản hồi muộn để không phát tán kết quả cũ hoặc exception chứa bí mật.
        Promise.resolve(invoke(context)).then(result => finish(result), () => finish(failure('ASSET_ADAPTER_FAILED')));
      } catch { finish(failure('ASSET_ADAPTER_FAILED')); }
    });
  }

  const manager: AssetManager = {
    id: 'asset-manager', capabilities, stylesheets: [new URL(stylesheetUrl, import.meta.url).href],
    setup: editor => mountAssetManager(editor, manager),
    list: (query = {}, options) => run('list', options, context => adapter.list!(query, context)),
    search: (query, options) => run('search', options, context => adapter.search!(query, context)),
    select: (query = {}, options) => run('select', options, context => adapter.select!(query, context)),
    upload: (input, options) => run('upload', options, context => adapter.upload!(input, context)),
    rename: (id, name, options) => run('rename', options, context => adapter.rename!(id, name, context)),
    delete: (id, options) => run('delete', options, context => adapter.delete!(id, context)),
    transform: (id, operations, options) => run('transform', options, context => adapter.transform!(id, operations, context)),
    variants: (id, requests, options) => run('variants', options, context => adapter.variants!(id, requests, context)),
    cancel(key) {
      if (key !== undefined) jobs.get(key)?.cancel('ASSET_CANCELLED');
      else for (const job of [...jobs.values()]) job.cancel('ASSET_CANCELLED');
    },
    destroy() {
      destroyed = true;
      for (const job of [...jobs.values()]) job.cancel('ASSET_DESTROYED');
    },
  };
  return manager;
}
