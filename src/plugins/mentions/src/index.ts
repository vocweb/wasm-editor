import type { Editor } from '../../../browser/src/editor';
import { setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarPanels } from '../../../browser/src/ui/toolbar-catalog';
import { registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import { failure, success } from '../../../browser/src/api/types';
import type { Result, StaticNodeView } from '../../../browser/src/api/types';
import type { Mention, MentionOptions, Mentions, MentionSource } from './contract';
export type * from './contract';

export function mentionsValid(value: unknown): value is readonly Mention[] {
  if (!Array.isArray(value) || value.length > 50) return false;
  const ids = new Set<string>();
  return value.every(item => {
    if (!item || typeof item.id !== 'string' || !/^[\p{Alphabetic}\p{Number}_:.-]+$/u.test(item.id) || new TextEncoder().encode(item.id).length > 256 || ids.has(item.id) || typeof item.label !== 'string' || !item.label || new TextEncoder().encode(item.label).length > 4096) return false;
    ids.add(item.id); return true;
  });
}
function escape(value: string): string { return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'); }
const mentionView: StaticNodeView = (element, record) => {
  element.textContent = `@${String(record.attributes.label ?? '')}`;
  element.setAttribute('aria-label', `Mention: ${String(record.attributes.label ?? '')}`);
};
/**
 * 検索先を host に委ね、応答を現在の文書と選択にだけ適用する。
 * Giao host nơi tìm và chỉ áp phản hồi lên tài liệu cùng vùng chọn hiện tại.
 * @param source - 候補の検索と認可を所有する host サービス。
 * Dịch vụ host sở hữu tìm ứng viên và phân quyền.
 * @returns 一つの editor に mount する mention plugin。
 * Plugin mention gắn với một editor.
 * @example const plugin = mentions(source); const result = await createEditor({ element, plugins: [plugin] }); if (!result.ok) { plugin.destroy(); throw new Error(result.error.code); } result.value.destroy();
 */
export function mentions(source: MentionSource): Mentions {
  let editor: Editor | undefined, generation = 0, destroyed = false;
  let cancelJob: ((code: string) => void) | undefined, chosen: Mention | undefined;
  let results: { values: readonly Mention[]; revision: number; generation: number } | undefined;
  const plugin: Mentions = {
    id: 'mentions',
    nodeViews: { mention: mentionView },
    staticNodeViews: { mention: mentionView },
    commands: { insertMention: { label: 'Insert mention', execute(context) {
      if (!chosen) return failure('MENTION_NOT_READY');
      if (!context.schema.nodes.mention?.atom) return failure('MENTION_UNAVAILABLE');
      return success({ steps: [], content: { format: 'html', text: `<span data-node-type="mention" data-mention-id="${escape(chosen.id)}" data-mention-label="${escape(chosen.label)}">@${escape(chosen.label)}</span>` } });
    } } },
    setup(instance) {
      if (editor || destroyed) throw new Error('MENTION_ALREADY_MOUNTED'); editor = instance;
      const document = instance.element.ownerDocument, panel = document.createElement('section'); panel.setAttribute('aria-label', 'Mentions');
      const form = document.createElement('form'), input = document.createElement('input'); input.type = 'search'; input.setAttribute('aria-label', 'Find mention');
      const submit = document.createElement('button'); submit.type = 'submit'; setToolbarControl(submit, 'insertMention', 'Find object', true);
      const cancel = document.createElement('button'); cancel.type = 'button'; setToolbarControl(cancel, 'cancelMention', 'Cancel mention', true);
      const status = document.createElement('output'); status.setAttribute('role', 'status');
      const progress = document.createElement('progress'); progress.hidden = true; progress.setAttribute('aria-label', 'Mention search progress');
      const list = document.createElement('ul'); list.setAttribute('aria-label', 'Mention results'); let disposed = false;
      form.onsubmit = event => {
        event.preventDefault(); list.replaceChildren(); status.textContent = 'Searching'; progress.hidden = false;
        void plugin.query(input.value, { onProgress(value) { progress.value = value.loaded; if (value.total !== undefined) progress.max = value.total; } }).then(result => {
          if (disposed) return;
          progress.hidden = true; status.textContent = [result.ok ? `${result.value.length} objects` : result.error.code, ...result.diagnostics.map(item => item.message)].join(' · ');
          if (!result.ok) return;
          for (const mention of result.value) { const row = document.createElement('li'), button = document.createElement('button'); button.type = 'button'; setToolbarControl(button, 'insertMention', mention.label, true); button.onmousedown = event => event.preventDefault(); button.onclick = () => { void plugin.select(mention.id).then(selected => { if (!disposed) { status.textContent = selected.ok ? 'Mention inserted' : selected.error.code; if (selected.ok) list.replaceChildren(); } }); }; row.append(button); list.append(row); }
        });
      };
      cancel.onclick = () => { plugin.cancel(); list.replaceChildren(); status.textContent = 'Cancelled'; }; form.append(input, submit); panel.append(form, cancel, progress, status, list);
      const unregister = registerToolbarControl(instance, toolbarPanels.mentions, panel, true);
      const unsubscribe = instance.on('documentChange', () => { generation++; results = undefined; list.replaceChildren(); cancelJob?.('MENTION_STALE'); });
      return () => { disposed = true; unsubscribe(); unregister(); panel.remove(); plugin.destroy(); editor = undefined; };
    },
    query(text, options: MentionOptions = {}) {
      if (destroyed) return Promise.resolve(failure('MENTION_DESTROYED'));
      if (!editor) return Promise.resolve(failure('MENTION_NOT_MOUNTED'));
      if (typeof text !== 'string' || text.length > 4096) return Promise.resolve(failure('MENTION_INVALID_QUERY'));
      if (typeof source.query !== 'function') return Promise.resolve(failure('MENTION_UNAVAILABLE'));
      if (options.signal?.aborted) return Promise.resolve(failure('MENTION_CANCELLED'));
      const instance = editor, selection = instance.getSelection(); if (!selection.ok) return Promise.resolve(selection);
      if (selection.value.selection.type !== 'text') return Promise.resolve(failure('INVALID_SELECTION'));
      cancelJob?.('MENTION_STALE'); results = undefined;
      const token = generation, controller = new AbortController();
      return new Promise<Result<readonly Mention[]>>(resolve => {
        let active = true;
        const finish = (result: Result<readonly Mention[]>, abort = false) => { if (!active) return; active = false; options.signal?.removeEventListener('abort', onAbort); if (cancelJob === cancel) cancelJob = undefined; resolve(result); if (abort) controller.abort(); };
        const cancel = (code: string) => finish(failure(code), true), onAbort = () => cancel('MENTION_CANCELLED'); cancelJob = cancel;
        options.signal?.addEventListener('abort', onAbort, { once: true });
        try {
          Promise.resolve(source.query({ text, limit: 50 }, { signal: controller.signal, progress(value) {
            if (!active) return;
            if (!value || typeof value !== 'object' || !Number.isFinite(value.loaded) || value.loaded < 0 || value.total !== undefined && (!Number.isFinite(value.total) || value.total < value.loaded)) { cancel('MENTION_INVALID_PROGRESS'); return; }
            try { options.onProgress?.(value); } catch { cancel('MENTION_PROGRESS_FAILED'); }
          } })).then(result => {
            if (!active) return;
            try {
              if (!result || typeof result.ok !== 'boolean' || !Array.isArray(result.diagnostics) || !result.diagnostics.every(item => item && typeof item.code === 'string' && typeof item.message === 'string')) { finish(failure('MENTION_INVALID_OUTPUT')); return; }
              if (!result.ok) { finish(typeof result.error?.code === 'string' && typeof result.error.message === 'string' ? result : failure('MENTION_INVALID_OUTPUT')); return; }
              const latest = instance.getSelection();
              if (destroyed || generation !== token || !latest.ok || latest.value.revision !== selection.value.revision) { cancel('MENTION_STALE'); return; }
              if (!mentionsValid(result.value)) { finish(failure('MENTION_INVALID_OUTPUT')); return; }
              const values = structuredClone(result.value); results = { values, revision: latest.value.revision, generation: token }; finish(success(structuredClone(values), result.diagnostics));
            } catch { finish(failure('MENTION_INVALID_OUTPUT')); }
          }, () => finish(failure('MENTION_SOURCE_FAILED')));
        } catch { finish(failure('MENTION_SOURCE_FAILED')); }
      });
    },
    select(id) {
      if (destroyed) return Promise.resolve(failure('MENTION_DESTROYED'));
      if (!editor || !results) return Promise.resolve(failure('MENTION_NOT_READY'));
      const selection = editor.getSelection();
      if (!selection.ok || selection.value.revision !== results.revision || generation !== results.generation) return Promise.resolve(failure('MENTION_STALE'));
      chosen = results.values.find(item => item.id === id);
      if (!chosen) return Promise.resolve(failure('MENTION_UNKNOWN_ID'));
      try { return Promise.resolve(editor.executeCommand('insertMention')); } finally { chosen = undefined; results = undefined; }
    },
    cancel() { results = undefined; cancelJob?.('MENTION_CANCELLED'); },
    destroy() { destroyed = true; generation++; results = undefined; cancelJob?.('MENTION_DESTROYED'); },
  };
  return plugin;
}
