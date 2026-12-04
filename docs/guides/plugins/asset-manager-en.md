# Asset manager plugin

[English](asset-manager-en.md) | [Tiếng Việt](asset-manager-vi.md)

[Plugin guides](../readme-en.md#plugin-guides) | [Host integrations](../integrations/integration-en.md)

[`assetManager(adapter)`](../../../src/plugins/asset-manager/src/index.ts) connects the editor to an asset store that your application owns. The [contract](../../../src/plugins/asset-manager/src/contract.ts) defines the inputs, metadata, progress, and results. The SDK exports `assetManager` and the `Asset`, `AssetAdapter`, and `AssetManager` types; the other contract types are reachable through those, for example `Parameters<NonNullable<AssetAdapter['list']>>[0]`.

The plugin is not part of `defaultPlugins`. Without it there is no asset UI. The factory registers no endpoint, backend, or secret and sends no request when it is created. The dialog calls `list` when it opens; every other operation starts from a user action. Blobs, credentials, and task state are never serialized into the document.

## Register the plugin

```ts
import { assetManager, createEditor, type AssetAdapter } from '@wasm-editor/editor';

export async function mountWithAssets(element: HTMLElement, adapter: AssetAdapter) {
  const manager = assetManager(adapter);
  const result = await createEditor({ element, plugins: [manager] });
  if (!result.ok) {
    manager.destroy();
    throw new Error(result.error.code);
  }
  return result.value;
}
```

`setup` adds the `Assets` toolbar button and the dialog. `editor.destroy()` runs the plugin cleanup, which also destroys the manager. The default toolbar profile does not place `assets`; see the [button catalog](../readme-en.md#button-catalog). Inserting needs the standard image plugin and a schema whose image policy allows your asset origin. Use one manager instance per editor.

## Capabilities and methods

Each method on `AssetAdapter` is optional and declares one capability. `manager.capabilities` is a read-only boolean map fixed when the manager is created, so keep the adapter's methods unchanged for the life of the instance. Calling a capability the adapter does not provide returns `ASSET_UNAVAILABLE`, never a fake success.

| Method | Input | Value inside `Result` |
| --- | --- | --- |
| `list(query?, options?)` | Cursor, limit, folder, MIME types | `AssetPage`: assets and the next cursor |
| `search(query, options?)` | Same as `list`, plus `text` | `AssetPage` |
| `select(query?, options?)` | Filter for a host picker | `Asset` |
| `upload(input, options?)` | `{ file: Blob, name, folderId? }` | `Asset` |
| `rename(id, name, options?)` | Durable ID and new name | `Asset` |
| `delete(id, options?)` | Durable ID | `{ id }` |
| `transform(id, operations, options?)` | Crop, rotate by 90/180/270 degrees, flip, resize, compress | `Asset` |
| `variants(id, requests, options?)` | Name, width, optional height, MIME type, quality | List of `AssetVariant` |

Every method returns `Promise<Result<T>>` and passes through the typed error and diagnostics your adapter returns. An adapter that throws or rejects produces `ASSET_ADAPTER_FAILED`; the exception message is not forwarded because it may contain a secret. Sanitize diagnostics before you return them. If the caller's progress callback throws, the task ends with `ASSET_PROGRESS_FAILED`.

## Asset metadata

An `Asset` has `id`, `name`, `mimeType`, `size` in bytes, `url`, optional `width` and `height`, optional `expiresAt`, and optional `variants`. Each variant has its own durable ID. Do not use an expiring URL as an asset's identity: the document stores `asset_id`, and the URL must stay valid for as long as published content refers to it.

Your service verifies MIME type, size, and access rights. A file extension or a MIME type reported by the browser is not proof that a file is safe. `quality` ranges from 0 to 1; crop and resize use pixels. Reject an unsupported operation or value with an error `Result` and diagnostics.

## Progress, cancellation, and stale results

Each adapter call receives an `AssetContext` with `signal` and `progress({ loaded, total?, phase? })`. For uploads, `loaded` and `total` are bytes; for other tasks, use one consistent unit per phase. Callers pass `AssetOptions` with `signal`, `onProgress`, and `key`.

`key` defaults to the method name and identifies a lane. A new call in the same lane immediately ends the previous call with `ASSET_STALE` and aborts its signal. Give parallel uploads separate keys. Share one key across `list`, `search`, and `select` in a picker session so a newer request replaces an older one across methods.

- `cancel(key)` cancels one lane; `cancel()` cancels every tracked task. Neither returns a value; the pending promise of each cancelled task resolves to `ASSET_CANCELLED`.
- An external signal also produces `ASSET_CANCELLED`. A signal that is already aborted never reaches your adapter.
- `destroy()` ends every task with `ASSET_DESTROYED` and rejects all later calls. Calling it again is safe.
- The returned promise settles even when your adapter does not cooperate. Late responses, rejections, and progress are ignored. Manager instances share no state.

Aborting cannot undo a side effect your server has already accepted. Your service must actually stop, or later reconcile, uploads, transforms, and deletes. The dialog uses its own lane and signal: it cancels that lane when it closes or when the document changes, and closing it does not cancel lanes your own UI uses. The cleanup returned by `setup` calls `destroy()` when the editor is destroyed.

## Document and UI boundary

The [dialog](../../../src/plugins/asset-manager/src/ui.ts) offers list and search with paging, upload, selection through your picker, rename, delete after confirmation, crop, rotate, flip, resize, compress, and responsive variants. Progress, cancellation, errors, and diagnostics reflect what the adapter returns. Controls for capabilities you did not provide are disabled. The dialog shows names and metadata only: it does not preview images and does not request image URLs from list results. It refuses SVG uploads, and Insert stays disabled unless the selected asset has an `image/*` MIME type other than SVG.

When the dialog opens it records the document revision and the selection. Any `documentChange` event marks the session stale and blocks insertion, even when `setHTML` or `setState` returns the revision to its earlier value. The dialog also checks `getCommandState('insertAssetImage')` before tasks and insertion, so a read-only editor cannot insert.

To insert, the dialog checks the revision, restores the selection with a transaction that has no content steps, and calls `insertAssetImage` with `src`, `asset_id`, alt text, dimensions, and `{ url, width }` for each variant. The core applies URL policy, the origin allow-list, limits, and `srcset`; the plugin has no second sanitizer. If the core rejects the insertion, the dialog stays open and reports the error.

Removing an image from a document never calls `delete`. Deleting from the store is a separate action that asks the user to confirm, because the asset may be used elsewhere. Your application owns permissions, storage lifecycle, and access credentials.

## Tests in this repository

- Adapter contract: `pnpm exec vitest run --config src/tools/config/vitest.config.ts src/plugins/asset-manager/tests/contract.test.ts` ([`contract.test.ts`](../../../src/plugins/asset-manager/tests/contract.test.ts)).
- Dialog in a browser: `pnpm exec playwright test --config src/plugins/asset-manager/tests/playwright.config.ts` ([`ui.spec.ts`](../../../src/plugins/asset-manager/tests/ui.spec.ts)).

Both use synthetic adapters that isolate the host boundary. They cover the dialog, real document operations, errors, diagnostics, cancellation, late results, document replacement, and cleanup. They do not prove a real backend, real uploads or transforms, or your own host integration; test those against your service.
