import type { Editor } from '../../../browser/src/editor';
import { setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarPanels } from '../../../browser/src/ui/toolbar-catalog';
import { registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import { failure, success } from '../../../browser/src/api/types';
import type { Result } from '../../../browser/src/api/types';
import type { ConvertedDocument, DocumentAdapter, DocumentImport, ImportOptions, ImportProgress } from './contract';
export type * from './contract';

export function convertedValid(value: unknown): value is ConvertedDocument {
  if (!value || typeof value !== 'object' || !('html' in value) || typeof value.html !== 'string' || !('assets' in value) || !Array.isArray(value.assets)) return false;
  const ids = new Set<string>();
  return value.assets.every(asset => {
    if (!asset || typeof asset.id !== 'string' || !/^[\p{Alphabetic}\p{Number}_:.-]+$/u.test(asset.id) || new TextEncoder().encode(asset.id).length > 256 || ids.has(asset.id) || typeof asset.name !== 'string' || typeof asset.mimeType !== 'string' || !asset.mimeType.startsWith('image/') || asset.mimeType === 'image/svg+xml' || !Number.isSafeInteger(asset.size) || asset.size < 0 || typeof asset.url !== 'string' || asset.expiresAt !== undefined) return false;
    ids.add(asset.id);
    try { const url = new URL(asset.url); return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
  });
}
/**
 * 安全な変換を host に委ね、結果の revision と画像 policy を挿入前に確認する。
 * Giao host chuyển đổi an toàn và kiểm tra revision cùng policy ảnh trước khi chèn.
 * @param adapter - archive の防御と変換を所有する host サービス。
 * Dịch vụ host sở hữu bảo vệ archive và chuyển đổi.
 * @returns 一つの editor に mount する変換 plugin。
 * Plugin chuyển đổi gắn với một editor.
 * @example const plugin = documentImport(adapter); const result = await createEditor({ element, plugins: [plugin] }); if (!result.ok) { plugin.destroy(); throw new Error(result.error.code); } result.value.destroy();
 */
export function documentImport(adapter: DocumentAdapter): DocumentImport {
  let editor: Editor | undefined, generation = 0, destroyed = false;
  let cancelJob: ((code: string) => void) | undefined;
  let pendingHTML: string | undefined;
  const plugin: DocumentImport = {
    id: 'document-import',
    commands: { importOfficeContent: { label: 'Insert converted document', execute: () => pendingHTML === undefined ? failure('IMPORT_NOT_READY') : success({ steps: [], content: { text: pendingHTML, format: 'html' } }) } },
    setup(instance) {
      if (editor || destroyed) throw new Error('IMPORT_ALREADY_MOUNTED');
      editor = instance;
      const document = instance.element.ownerDocument, panel = document.createElement('section'); panel.setAttribute('aria-label', 'Office import');
      const file = document.createElement('input'); file.type = 'file'; file.accept = '.docx,.dotx'; file.setAttribute('aria-label', 'DOCX or DOTX file');
      const status = document.createElement('output'); status.setAttribute('role', 'status');
      const progress = document.createElement('progress'); progress.setAttribute('aria-label', 'Import progress'); progress.hidden = true;
      const start = document.createElement('button'); start.type = 'button'; setToolbarControl(start, 'importOfficeContent', 'Import Office file', true);
      const cancel = document.createElement('button'); cancel.type = 'button'; setToolbarControl(cancel, 'cancelImport', 'Cancel import', true);
      let disposed = false;
      start.onclick = () => {
        const selected = file.files?.[0]; if (!selected) { status.textContent = 'Select a DOCX or DOTX file.'; return; }
        status.textContent = 'Converting'; progress.hidden = false;
        void plugin.importFile({ file: selected, name: selected.name, format: selected.name.toLowerCase().endsWith('.dotx') ? 'dotx' : 'docx' }, { onProgress(value) { progress.value = value.loaded; if (value.total !== undefined) progress.max = value.total; } }).then(result => {
          if (disposed) return;
          progress.hidden = true; status.textContent = [result.ok ? 'Imported' : result.error.code, ...result.diagnostics.map(item => item.message)].join(' · ');
        });
      };
      cancel.onclick = () => plugin.cancel(); panel.append(file, start, cancel, progress, status);
      const unregister = registerToolbarControl(instance, toolbarPanels.import, panel, true);
      const unsubscribe = instance.on('documentChange', () => { generation++; cancelJob?.('IMPORT_STALE'); });
      return () => { disposed = true; unsubscribe(); unregister(); panel.remove(); plugin.destroy(); editor = undefined; };
    },
    importFile(input, options: ImportOptions = {}) {
      if (destroyed) return Promise.resolve(failure('IMPORT_DESTROYED'));
      if (!editor) return Promise.resolve(failure('IMPORT_NOT_MOUNTED'));
      if (!input || typeof input !== 'object' || !(input.file instanceof Blob) || !input.file.size || !['docx', 'dotx'].includes(input.format) || typeof input.name !== 'string' || !input.name.toLowerCase().endsWith(`.${input.format}`)) return Promise.resolve(failure('IMPORT_INVALID_INPUT'));
      if (typeof adapter.convert !== 'function') return Promise.resolve(failure('IMPORT_UNAVAILABLE'));
      if (options.signal?.aborted) return Promise.resolve(failure('IMPORT_CANCELLED'));
      const instance = editor, selection = instance.getSelection(); if (!selection.ok) return Promise.resolve(selection);
      cancelJob?.('IMPORT_STALE');
      const token = generation, controller = new AbortController();
      return new Promise<Result<ConvertedDocument>>(resolve => {
        let active = true;
        const finish = (result: Result<ConvertedDocument>, abort = false) => { if (!active) return; active = false; options.signal?.removeEventListener('abort', onAbort); if (cancelJob === cancel) cancelJob = undefined; resolve(result); if (abort) controller.abort(); };
        const cancel = (code: string) => finish(failure(code), true), onAbort = () => cancel('IMPORT_CANCELLED'); cancelJob = cancel;
        options.signal?.addEventListener('abort', onAbort, { once: true });
        const progress = (value: ImportProgress) => {
          if (!active) return;
          if (!value || typeof value !== 'object' || !Number.isFinite(value.loaded) || value.loaded < 0 || value.total !== undefined && (!Number.isFinite(value.total) || value.total < value.loaded) || value.phase !== undefined && typeof value.phase !== 'string') { cancel('IMPORT_INVALID_PROGRESS'); return; }
          try { options.onProgress?.(value); } catch { cancel('IMPORT_PROGRESS_FAILED'); }
        };
        try {
          Promise.resolve(adapter.convert(input, { signal: controller.signal, progress })).then(result => {
            if (!active) return;
            try {
              if (!result || typeof result.ok !== 'boolean' || !Array.isArray(result.diagnostics) || !result.diagnostics.every(item => item && typeof item.code === 'string' && typeof item.message === 'string')) { finish(failure('IMPORT_INVALID_OUTPUT')); return; }
              if (!result.ok) { finish(typeof result.error?.code === 'string' && typeof result.error.message === 'string' ? result : failure('IMPORT_INVALID_OUTPUT')); return; }
              if (!convertedValid(result.value)) { finish(failure('IMPORT_INVALID_OUTPUT')); return; }
              const current = instance.getSelection();
              if (destroyed || generation !== token || !current.ok || current.value.revision !== selection.value.revision) { cancel('IMPORT_STALE'); return; }
              const schema = instance.getSchema(); if (!schema.ok) { finish(schema); return; }
              const parsed = instance.element.ownerDocument.createElement('template'); parsed.innerHTML = result.value.html;
              const assets = new Map(result.value.assets.map(asset => [asset.id, asset]));
              for (const image of parsed.content.querySelectorAll('img')) {
                const asset = assets.get(image.getAttribute('data-asset-id') ?? '');
                const origin = asset ? new URL(asset.url).origin : '';
                const base = schema.value.policy.base_url;
                if (!asset || image.getAttribute('src') !== asset.url || image.hasAttribute('srcset') || !(schema.value.policy.image_origins.includes(origin) || base !== null && new URL(base).origin === origin)) { finish(failure('IMPORT_ASSET_POLICY')); return; }
              }
              pendingHTML = result.value.html;
              cancelJob = undefined;
              const applied = instance.executeCommand('importOfficeContent'); pendingHTML = undefined;
              finish(applied.ok ? success(result.value, [...result.diagnostics, ...applied.diagnostics]) : applied);
            } catch { pendingHTML = undefined; finish(failure('IMPORT_INVALID_OUTPUT')); }
          }, () => finish(failure('IMPORT_ADAPTER_FAILED')));
        } catch { finish(failure('IMPORT_ADAPTER_FAILED')); }
      });
    },
    cancel() { cancelJob?.('IMPORT_CANCELLED'); },
    destroy() { destroyed = true; generation++; cancelJob?.('IMPORT_DESTROYED'); },
  };
  return plugin;
}
