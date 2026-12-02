import type { Editor } from '../../../browser/src/editor';
import { setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarPanels } from '../../../browser/src/ui/toolbar-catalog';
import { registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import { failure, success } from '../../../browser/src/api/types';
import type { NodeRecord, Result } from '../../../browser/src/api/types';
import type { Annotation, Proofing, ProofingAdapter, ProofingInput, ProofingOptions, ProofingReport } from './contract';
export type * from './contract';

export function proofingInput(document: readonly NodeRecord[], revision: number, language: string): ProofingInput {
  const parts: string[] = [], ranges: { path: readonly number[]; start: number; end: number; language: string }[] = [];
  const stack: { path: number[]; left: number; next: number; language: string }[] = [];
  let offset = 0;
  for (let index = 0; index < document.length; index++) {
    while (stack.length && stack.at(-1)!.left === 0) stack.pop();
    const node = document[index]!, parent = stack.at(-1), path = parent ? [...parent.path, parent.next++] : [];
    if (parent) parent.left--;
    const lang = typeof node.attributes.lang === 'string' ? node.attributes.lang : parent?.language ?? language;
    if (node.text !== null) {
      if (parts.length) { parts.push('\n'); offset++; }
      ranges.push({ path, start: offset, end: offset + node.text.length, language: lang }); parts.push(node.text); offset += node.text.length;
    }
    if (node.children) stack.push({ path, left: node.children, next: 0, language: lang });
  }
  return { revision, text: parts.join(''), ranges, language };
}
function boundary(text: string, offset: number): boolean {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length && !(offset > 0 && offset < text.length && /[\uD800-\uDBFF]/.test(text[offset - 1]!) && /[\uDC00-\uDFFF]/.test(text[offset]!));
}
export function reportValid(value: unknown, input: ProofingInput): value is ProofingReport {
  if (!value || typeof value !== 'object' || !('revision' in value) || value.revision !== input.revision || !('annotations' in value) || !Array.isArray(value.annotations)) return false;
  const ids = new Set<string>();
  return value.annotations.every((item: Annotation) => {
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) || !Number.isSafeInteger(item.range) || typeof item.message !== 'string' || !['spelling', 'grammar'].includes(item.kind) || !Array.isArray(item.suggestions) || !item.suggestions.every(text => typeof text === 'string') || typeof item.text !== 'string') return false;
    const range = input.ranges[item.range]; if (!range) return false;
    const text = input.text.slice(range.start, range.end);
    ids.add(item.id);
    return boundary(text, item.from) && boundary(text, item.to) && item.from < item.to && text.slice(item.from, item.to) === item.text;
  });
}
/**
 * 校正サービスを host に委ね、古い report と未提示の置換を拒否する。
 * Giao host dịch vụ kiểm lỗi, từ chối report cũ và thay thế chưa đề xuất.
 * @param adapter - 校正の通信と認可を所有する host サービス。
 * Dịch vụ host sở hữu giao tiếp kiểm lỗi và phân quyền.
 * @returns 一つの editor に mount する校正 plugin。
 * Plugin kiểm lỗi gắn với một editor.
 * @example const plugin = proofing(adapter); const result = await createEditor({ element, plugins: [plugin] }); if (!result.ok) { plugin.destroy(); throw new Error(result.error.code); } result.value.destroy();
 */
export function proofing(adapter: ProofingAdapter): Proofing {
  let editor: Editor | undefined, destroyed = false, generation = 0;
  let cancelJob: ((code: string) => void) | undefined;
  let current: { input: ProofingInput; report: ProofingReport; generation: number } | undefined;
  const plugin: Proofing = {
    id: 'proofing',
    setup(instance) {
      if (editor || destroyed) throw new Error('PROOFING_ALREADY_MOUNTED'); editor = instance;
      const document = instance.element.ownerDocument, panel = document.createElement('section'); panel.setAttribute('aria-label', 'Spelling and grammar');
      const language = document.createElement('input'); language.value = 'en'; language.setAttribute('aria-label', 'Proofing language');
      const check = document.createElement('button'); check.type = 'button'; setToolbarControl(check, 'proofing', 'Check spelling and grammar', true);
      const cancel = document.createElement('button'); cancel.type = 'button'; setToolbarControl(cancel, 'cancelProofing', 'Cancel check', true);
      const status = document.createElement('output'); status.setAttribute('role', 'status');
      const progress = document.createElement('progress'); progress.hidden = true; progress.setAttribute('aria-label', 'Proofing progress');
      const suggestions = document.createElement('ul'); suggestions.setAttribute('aria-label', 'Proofing suggestions'); let disposed = false;
      check.onclick = () => {
        suggestions.replaceChildren(); status.textContent = 'Checking'; progress.hidden = false;
        void plugin.check(language.value, { onProgress(value) { progress.value = value.loaded; if (value.total !== undefined) progress.max = value.total; } }).then(result => {
          if (disposed) return;
          progress.hidden = true; status.textContent = [result.ok ? `${result.value.annotations.length} suggestions` : result.error.code, ...result.diagnostics.map(item => item.message)].join(' · ');
          if (!result.ok) return;
          for (const annotation of result.value.annotations) {
            const row = document.createElement('li'), message = document.createElement('span'); message.textContent = annotation.message; row.append(message);
            for (const text of annotation.suggestions) { const button = document.createElement('button'); button.type = 'button'; setToolbarControl(button, 'proofing', text || 'Delete', true); button.onclick = () => { const applied = plugin.apply(annotation.id, text); status.textContent = applied.ok ? 'Applied' : applied.error.code; }; row.append(button); }
            suggestions.append(row);
          }
        });
      };
      cancel.onclick = () => plugin.cancel(); panel.append(language, check, cancel, progress, status, suggestions);
      const unregister = registerToolbarControl(instance, toolbarPanels.proofing, panel, true);
      const unsubscribe = instance.on('documentChange', () => { generation++; current = undefined; suggestions.replaceChildren(); cancelJob?.('PROOFING_STALE'); });
      return () => { disposed = true; unsubscribe(); unregister(); panel.remove(); plugin.destroy(); editor = undefined; };
    },
    check(language, options: ProofingOptions = {}) {
      if (destroyed) return Promise.resolve(failure('PROOFING_DESTROYED'));
      if (!editor) return Promise.resolve(failure('PROOFING_NOT_MOUNTED'));
      if (typeof language !== 'string' || !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(language)) return Promise.resolve(failure('PROOFING_INVALID_LANGUAGE'));
      if (typeof adapter.check !== 'function') return Promise.resolve(failure('PROOFING_UNAVAILABLE'));
      if (options.signal?.aborted) return Promise.resolve(failure('PROOFING_CANCELLED'));
      const instance = editor, state = instance.getState(), selection = instance.getSelection();
      if (!state.ok) return Promise.resolve(state); if (!selection.ok) return Promise.resolve(selection);
      let input: ProofingInput;
      try {
        const snapshot: { document: NodeRecord[] } = JSON.parse(state.value);
        input = proofingInput(snapshot.document, selection.value.revision, language);
      } catch { return Promise.resolve(failure('PROOFING_INVALID_STATE')); }
      cancelJob?.('PROOFING_STALE'); current = undefined;
      const token = generation, controller = new AbortController();
      return new Promise<Result<ProofingReport>>(resolve => {
        let active = true;
        const finish = (result: Result<ProofingReport>, abort = false) => { if (!active) return; active = false; options.signal?.removeEventListener('abort', onAbort); if (cancelJob === cancel) cancelJob = undefined; resolve(result); if (abort) controller.abort(); };
        const cancel = (code: string) => finish(failure(code), true), onAbort = () => cancel('PROOFING_CANCELLED'); cancelJob = cancel;
        options.signal?.addEventListener('abort', onAbort, { once: true });
        try {
          Promise.resolve(adapter.check(structuredClone(input), { signal: controller.signal, progress(value) {
            if (!active) return;
            if (!value || typeof value !== 'object' || !Number.isFinite(value.loaded) || value.loaded < 0 || value.total !== undefined && (!Number.isFinite(value.total) || value.total < value.loaded)) { cancel('PROOFING_INVALID_PROGRESS'); return; }
            try { options.onProgress?.(value); } catch { cancel('PROOFING_PROGRESS_FAILED'); }
          } })).then(result => {
            if (!active) return;
            try {
              if (!result || typeof result.ok !== 'boolean' || !Array.isArray(result.diagnostics) || !result.diagnostics.every(item => item && typeof item.code === 'string' && typeof item.message === 'string')) { finish(failure('PROOFING_INVALID_OUTPUT')); return; }
              if (!result.ok) { finish(typeof result.error?.code === 'string' && typeof result.error.message === 'string' ? result : failure('PROOFING_INVALID_OUTPUT')); return; }
              const latest = instance.getSelection();
              if (destroyed || generation !== token || !latest.ok || latest.value.revision !== input.revision) { cancel('PROOFING_STALE'); return; }
              if (!reportValid(result.value, input)) { finish(failure('PROOFING_INVALID_OUTPUT')); return; }
              const report = structuredClone(result.value); current = { input, report, generation: token }; finish(success(structuredClone(report), result.diagnostics));
            } catch { finish(failure('PROOFING_INVALID_OUTPUT')); }
          }, () => finish(failure('PROOFING_ADAPTER_FAILED')));
        } catch { finish(failure('PROOFING_ADAPTER_FAILED')); }
      });
    },
    apply(id, suggestion) {
      if (destroyed) return failure('PROOFING_DESTROYED');
      if (!editor || !current) return failure('PROOFING_NOT_READY');
      const selection = editor.getSelection();
      if (!selection.ok || selection.value.revision !== current.input.revision || generation !== current.generation) return failure('PROOFING_STALE');
      const annotation = current.report.annotations.find(item => item.id === id);
      if (!annotation || !annotation.suggestions.includes(suggestion)) return failure('PROOFING_INVALID_SUGGESTION');
      const range = current.input.ranges[annotation.range]!;
      return editor.dispatch({ version: 1, revision: current.input.revision, kind: 'command', timestampMs: Date.now(), selection: null, steps: [{ type: 'replaceText', path: range.path, from: annotation.from, to: annotation.to, insert: suggestion }] });
    },
    cancel() { current = undefined; cancelJob?.('PROOFING_CANCELLED'); },
    destroy() { destroyed = true; generation++; current = undefined; cancelJob?.('PROOFING_DESTROYED'); },
  };
  return plugin;
}
