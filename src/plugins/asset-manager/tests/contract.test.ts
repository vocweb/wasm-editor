import { describe, expect, it } from 'vitest';
import { failure, success } from '../../../browser/src/api/types';
import type { Plugin, Result } from '../../../browser/src/api/types';
import { assetManager } from '../src/index';
import type { Asset, AssetAdapter, AssetContext, AssetPage, AssetProgress, AssetTransform, AssetVariantRequest } from '../src/index';

const asset: Asset = { id: 'asset-1', name: 'photo.png', mimeType: 'image/png', size: 123, url: 'https://assets.example.test/photo.png', width: 20, height: 10 };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function errorCode(result: Result<unknown>): string | undefined { return result.ok ? undefined : result.error.code; }

// ホスト境界を隔離し、架空のサービスを実運用の証拠として扱わない。
// Cô lập ranh giới host để không coi dịch vụ giả lập là bằng chứng tích hợp thực tế.
describe('asset adapter contract', () => {
  it('is an opt-in Plugin and exposes only configured capabilities', async () => {
    const manager = assetManager({ list: async () => success({ assets: [asset] }) });
    const plugin: Plugin = manager;
    expect(plugin.id).toBe('asset-manager');
    expect(manager.capabilities.list).toBe(true);
    expect(manager.capabilities.upload).toBe(false);
    expect(await manager.list()).toEqual(success({ assets: [asset] }));
    expect(errorCode(await manager.upload({ file: new Blob(['image']), name: 'photo.png' }))).toBe('ASSET_UNAVAILABLE');
    manager.destroy();
  });

  it('forwards all operations and preserves stable metadata and diagnostics', async () => {
    const calls: unknown[] = [];
    const diagnostic = { code: 'HOST_REENCODED', message: 'Reencoded by host' };
    const transforms: readonly AssetTransform[] = [{ type: 'crop', x: 0, y: 0, width: 10, height: 10 }, { type: 'rotate', degrees: 90 }, { type: 'flip', axis: 'horizontal' }, { type: 'resize', width: 10, height: 10 }, { type: 'compress', quality: 0.8 }];
    const requests: readonly AssetVariantRequest[] = [{ name: 'small', width: 10, mimeType: 'image/webp', quality: 0.8 }];
    const variant = { ...asset, id: 'variant-1', name: 'small', mimeType: 'image/webp' };
    const adapter: AssetAdapter = {
      list: async query => { calls.push(query); return success({ assets: [asset], cursor: 'next' }); },
      search: async query => { calls.push(query); return success({ assets: [asset] }); },
      select: async query => { calls.push(query); return success(asset); },
      upload: async (input, context) => { calls.push(input); context.progress({ loaded: input.file.size, total: input.file.size }); return success(asset, [diagnostic]); },
      rename: async (id, name) => { calls.push([id, name]); return success({ ...asset, name }); },
      delete: async id => { calls.push(id); return success({ id }); },
      transform: async (id, operations) => { calls.push([id, operations]); return success(asset); },
      variants: async (id, variants) => { calls.push([id, variants]); return success([variant]); },
    };
    const manager = assetManager(adapter);
    const input = { file: new Blob(['image'], { type: 'image/png' }), name: 'photo.png' };
    const progress: AssetProgress[] = [];
    expect((await manager.list({ cursor: 'first', limit: 5 })).ok).toBe(true);
    expect((await manager.search({ text: 'photo', mimeTypes: ['image/png'] })).ok).toBe(true);
    expect(await manager.select({ folderId: 'folder' })).toEqual(success(asset));
    expect(await manager.upload(input, { onProgress: value => progress.push(value) })).toEqual(success(asset, [diagnostic]));
    expect(await manager.rename(asset.id, 'new.png')).toEqual(success({ ...asset, name: 'new.png' }));
    expect(await manager.delete(asset.id)).toEqual(success({ id: asset.id }));
    expect(await manager.transform(asset.id, transforms)).toEqual(success(asset));
    expect(await manager.variants(asset.id, requests)).toEqual(success([variant]));
    expect(calls).toEqual([{ cursor: 'first', limit: 5 }, { text: 'photo', mimeTypes: ['image/png'] }, { folderId: 'folder' }, input, [asset.id, 'new.png'], asset.id, [asset.id, transforms], [asset.id, requests]]);
    expect(progress).toEqual([{ loaded: input.file.size, total: input.file.size }]);
    expect(asset.id).not.toBe(asset.url);
    manager.destroy();
  });

  it('settles cancellation immediately when the host ignores abort and suppresses late progress', async () => {
    const pending = deferred<Result<Asset>>();
    let context!: AssetContext;
    const progress: AssetProgress[] = [];
    const manager = assetManager({ upload: (_input, value) => { context = value; return pending.promise; } });
    const result = manager.upload({ file: new Blob(['image']), name: 'photo.png' }, { key: 'upload-1', onProgress: value => progress.push(value) });
    context.progress({ loaded: 1 });
    manager.cancel('upload-1');
    expect(context.signal.aborted).toBe(true);
    expect(errorCode(await result)).toBe('ASSET_CANCELLED');
    context.progress({ loaded: 5 });
    pending.resolve(success(asset));
    await Promise.resolve();
    expect(progress).toEqual([{ loaded: 1 }]);
    manager.destroy();
  });

  it('supersedes stale work in the same lane without affecting independent keys or instances', async () => {
    const pending = [deferred<Result<AssetPage>>(), deferred<Result<AssetPage>>()];
    const contexts: AssetContext[] = [];
    const adapter: AssetAdapter = { list: (_query, context) => { contexts.push(context); return pending[contexts.length - 1]!.promise; } };
    const manager = assetManager(adapter);
    const first = manager.list();
    const latest = manager.list();
    expect(errorCode(await first)).toBe('ASSET_STALE');
    expect(contexts[0]!.signal.aborted).toBe(true);
    pending[0]!.resolve(success({ assets: [{ ...asset, id: 'stale' }] }));
    pending[1]!.resolve(success({ assets: [asset] }));
    expect(await latest).toEqual(success({ assets: [asset] }));
    const never = new Promise<Result<AssetPage>>(() => {});
    const a = assetManager({ list: async () => never });
    const b = assetManager({ list: async () => never });
    const a1 = a.list({}, { key: 'one' });
    const a2 = a.list({}, { key: 'two' });
    const b1 = b.list({}, { key: 'one' });
    a.cancel('one');
    expect(errorCode(await a1)).toBe('ASSET_CANCELLED');
    a.destroy();
    expect(errorCode(await a2)).toBe('ASSET_DESTROYED');
    b.cancel();
    expect(errorCode(await b1)).toBe('ASSET_CANCELLED');
    manager.destroy();
    b.destroy();
  });

  it('supports external abort and skips already aborted calls', async () => {
    let calls = 0;
    let context!: AssetContext;
    const manager = assetManager({ select: (_query, value) => { calls++; context = value; return new Promise(() => {}); } });
    const controller = new AbortController();
    const result = manager.select({}, { signal: controller.signal });
    controller.abort();
    expect(errorCode(await result)).toBe('ASSET_CANCELLED');
    expect(context.signal.aborted).toBe(true);
    expect(errorCode(await manager.select({}, { signal: controller.signal }))).toBe('ASSET_CANCELLED');
    expect(calls).toBe(1);
    manager.destroy();
  });

  it('preserves host errors but does not expose thrown credentials or reject after cancellation', async () => {
    const hostError: Result<Asset> = { ...failure('HOST_DENIED'), diagnostics: [{ code: 'HOST_PERMISSION', message: 'Denied by host' }] };
    const pending = deferred<Result<Asset>>();
    const manager = assetManager({ select: async () => hostError, upload: () => { throw new Error('secret-token'); }, rename: () => pending.promise });
    expect(await manager.select()).toEqual(hostError);
    expect(await manager.upload({ file: new Blob(), name: 'photo.png' })).toEqual(failure('ASSET_ADAPTER_FAILED'));
    const rename = manager.rename(asset.id, 'renamed');
    manager.cancel();
    pending.reject(new Error('late-secret'));
    expect(errorCode(await rename)).toBe('ASSET_CANCELLED');
    await Promise.resolve();
    manager.destroy();
  });

  it('destroys every tracked operation, suppresses callbacks and refuses future work', async () => {
    const contexts: AssetContext[] = [];
    let count = 0;
    const manager = assetManager({ list: (_query, context) => { contexts.push(context); return new Promise(() => {}); } });
    const first = manager.list({}, { key: 'first', onProgress: () => { count++; } });
    const second = manager.list({}, { key: 'second' });
    manager.destroy();
    manager.destroy();
    expect(errorCode(await first)).toBe('ASSET_DESTROYED');
    expect(errorCode(await second)).toBe('ASSET_DESTROYED');
    expect(contexts.every(context => context.signal.aborted)).toBe(true);
    contexts[0]!.progress({ loaded: 1 });
    expect(count).toBe(0);
    expect(errorCode(await manager.list())).toBe('ASSET_DESTROYED');
    expect(contexts).toHaveLength(2);
  });

  it('does not treat unvalidated adapter URLs as a document insertion', async () => {
    const untrusted = { ...asset, url: 'javascript:alert(1)' };
    const manager = assetManager({ select: async () => success(untrusted) });
    expect(await manager.select()).toEqual(success(untrusted));
    expect(manager.commands).toBeUndefined();
    manager.destroy();
  });
});

describe('asset adapter error isolation', () => {
  it('normalizes an asynchronous host rejection without leaking its message', async () => {
    const manager = assetManager({ list: async () => { throw new Error('private-credential'); } });
    expect(await manager.list()).toEqual(failure('ASSET_ADAPTER_FAILED'));
    manager.destroy();
  });

  it('aborts work when a progress observer throws and ignores later success', async () => {
    let context!: AssetContext;
    const pending = deferred<Result<Asset>>();
    const manager = assetManager({ upload: (_input, value) => { context = value; return pending.promise; } });
    const result = manager.upload({ file: new Blob(['image']), name: 'photo.png' }, { onProgress: () => { throw new Error('observer-error'); } });
    expect(() => context.progress({ loaded: 1 })).not.toThrow();
    expect(errorCode(await result)).toBe('ASSET_PROGRESS_FAILED');
    expect(context.signal.aborted).toBe(true);
    pending.resolve(success(asset));
    await Promise.resolve();
    manager.destroy();
  });
});
