import { success } from '../api/types';
import type { CommandContext, CommandOperation, Diagnostic, NodeRecord, PluginClipboard, Position, Result, Selection } from '../api/types';
import { clearClipboard, dropClipboard, pasteClipboard, selectClipboard } from './clipboard-fragment';
import { compare } from './operations';

interface ClipboardHost {
  readonly context: () => CommandContext;
  readonly canMutate: () => boolean;
  readonly parse: (html: string) => Result<readonly NodeRecord[]>;
  readonly serialize: (document: readonly NodeRecord[]) => Result<string>;
  readonly apply: (operation: CommandOperation, revision: number, diagnostics: readonly Diagnostic[]) => Result<unknown>;
  readonly insert: (document: readonly NodeRecord[], revision: number, diagnostics: readonly Diagnostic[]) => Result<unknown>;
  readonly point: (x: number, y: number) => Position | null;
  readonly diagnostics?: (diagnostics: readonly Diagnostic[]) => void;
  readonly error: (code: string) => void;
}
const dragType = 'application/x-wasm-editor-drag';

// clipboard 書込み成功まで cut を commit せず、HTML は共通 Rust 境界を通す。
// Chưa ghi clipboard thành công thì chưa commit cut; HTML luôn qua biên Rust chung.
export function bindClipboard(surface: HTMLElement, plugins: readonly PluginClipboard[], host: ClipboardHost, signal: AbortSignal): void {
  let plainPaste = false;
  let drag: { readonly token: string; readonly revision: number; readonly selection: Selection; readonly document: readonly NodeRecord[] } | null = null;
  const report = (result: Result<unknown>) => { if (!result.ok) host.error(result.error.code); };
  const copy = (event: ClipboardEvent, cut: boolean) => {
    try {
      const context = host.context();
      if (context.selection.type === 'text' && compare(context.selection.anchor, context.selection.head) === 0) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const plugin = plugins.find(plugin => plugin.selection === (context.selection.type === 'cells' ? 'cells' : 'text') && plugin.accepts(context)) ?? (context.selection.type === 'cells' ? plugins.find(plugin => plugin.accepts(context)) : undefined);
      const copied = plugin ? plugin.copy(context) : selectClipboard(context);
      if (!copied.ok) { host.error(copied.error.code); return; }
      const html = host.serialize(copied.value.document);
      if (!html.ok) { host.error(html.error.code); return; }
      if (!event.clipboardData) { host.error('CLIPBOARD_UNAVAILABLE'); return; }
      event.clipboardData.setData('text/html', html.value);
      event.clipboardData.setData('text/plain', copied.value.text);
      if (copied.diagnostics.length || html.diagnostics.length) host.diagnostics?.([...copied.diagnostics, ...html.diagnostics]);
      if (cut && host.canMutate()) {
        const operation = plugin ? plugin.clear(context) : clearClipboard(context);
        if (!operation.ok) { host.error(operation.error.code); return; }
        report(host.apply(operation.value, context.revision, operation.diagnostics));
      }
    } catch { event.preventDefault(); event.stopImmediatePropagation(); host.error('CLIPBOARD_FAILED'); }
  };
  surface.addEventListener('copy', event => copy(event, false), { signal });
  surface.addEventListener('cut', event => copy(event, true), { signal });
  surface.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'v') plainPaste = true;
  }, { signal });
  surface.addEventListener('keyup', event => { if (event.key === 'Shift' || event.key === 'Meta' || event.key === 'Control' || event.key.toLowerCase() === 'v') plainPaste = false; }, { signal });
  surface.addEventListener('blur', () => { plainPaste = false; }, { signal });
  surface.addEventListener('paste', event => {
    event.preventDefault(); event.stopImmediatePropagation();
    const forcePlain = plainPaste; plainPaste = false;
    try {
      if (!host.canMutate()) return;
      const context = host.context();
      const html = event.clipboardData?.getData('text/html') ?? '';
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!event.clipboardData) { host.error('CLIPBOARD_UNAVAILABLE'); return; }
      const code = context.selection.type === 'text' && context.schema.nodes[context.nodeAt(context.selection.head.path.slice(0, -1)).kind]?.text_only;
      const table = plugins.find(plugin => plugin.selection !== 'text' && plugin.accepts(context));
      if (forcePlain || code) {
        if (context.selection.type === 'cells' && table) {
          const operation = table.paste(context, null, text);
          if (!operation.ok) { host.error(operation.error.code); return; }
          report(host.apply(operation.value, context.revision, operation.diagnostics));
        } else report(host.apply({ steps: [], content: { text, format: 'text' } }, context.revision, []));
        return;
      }
      let document: readonly NodeRecord[] | null = null;
      const diagnostics: Diagnostic[] = [];
      // HTML の実構造を優先し、Markdown らしい表示文字列だけでは上書きしない。
      // Ưu tiên cấu trúc HTML thực, không ghi đè chỉ vì chữ hiển thị giống Markdown.
      const structured = /<(?:p|div|h[1-6]|ul|ol|li|table|tr|td|th|pre|blockquote|strong|b|em|i|u|s|span|a|img|br|hr|figure)\b/i.test(html);
      if (structured) {
        const parsed = host.parse(html);
        if (!parsed.ok) { host.error(parsed.error.code); return; }
        diagnostics.push(...parsed.diagnostics);
        const hasContent = parsed.value.some(record => record.text !== null && record.text.length > 0 || context.schema.nodes[record.kind]?.atom && context.schema.nodes[record.kind]?.html.tag !== 'br' || context.schema.nodes[record.kind]?.role === 'table');
        if (!hasContent && text) document = null;
        else {
          document = parsed.value;
          const hasTable = document[1] && context.schema.nodes[document[1].kind]?.role === 'table' && document[0]?.children === 1;
          if (context.selection.type === 'text' && !(hasTable && table)) {
            const plugin = plugins.find(plugin => plugin.selection === 'text' && plugin.accepts(context));
            if (plugin) {
              const operation = plugin.paste(context, document, text);
              if (!operation.ok) { host.error(operation.error.code); return; }
              report(host.apply(operation.value, context.revision, [...diagnostics, ...operation.diagnostics]));
            } else if (context.nodeAt(context.selection.anchor.path).text === null || context.nodeAt(context.selection.head.path).text === null) {
              const operation = pasteClipboard(context, document);
              if (!operation.ok) { host.error(operation.error.code); return; }
              report(host.apply(operation.value, context.revision, [...diagnostics, ...operation.diagnostics]));
            } else report(host.insert(document, context.revision, diagnostics));
            return;
          }
        }
      }
      const matrix = context.selection.type === 'cells' || document !== null && !!table || context.selection.type === 'text' && !!table && /[\t\r\n]/.test(text);
      const plugin = matrix ? table : plugins.find(plugin => plugin.selection === 'text' && plugin.accepts(context));
      const operation = plugin ? plugin.paste(context, document, text) : success<CommandOperation>({ steps: [], content: { text, format: 'text' } });
      if (!operation.ok) { host.error(operation.error.code); return; }
      report(host.apply(operation.value, context.revision, [...diagnostics, ...operation.diagnostics]));
    } catch { host.error('CLIPBOARD_FAILED'); }
  }, { signal });
  surface.addEventListener('dragstart', event => {
    try {
      const context = host.context();
      if (!event.dataTransfer || context.selection.type !== 'text' || compare(context.selection.anchor, context.selection.head) === 0) { event.preventDefault(); return; }
      const copied = selectClipboard(context); if (!copied.ok) { event.preventDefault(); host.error(copied.error.code); return; }
      const html = host.serialize(copied.value.document); if (!html.ok) { event.preventDefault(); host.error(html.error.code); return; }
      const token = crypto.randomUUID();
      event.dataTransfer.setData('text/html', html.value);
      event.dataTransfer.setData('text/plain', copied.value.text);
      event.dataTransfer.setData(dragType, token);
      event.dataTransfer.effectAllowed = 'copyMove';
      drag = { token, revision: context.revision, selection: context.selection, document: copied.value.document };
      if (copied.diagnostics.length || html.diagnostics.length) host.diagnostics?.([...copied.diagnostics, ...html.diagnostics]);
    } catch { drag = null; event.preventDefault(); host.error('CLIPBOARD_FAILED'); }
  }, { signal });
  surface.addEventListener('dragover', event => {
    if (!host.canMutate() || !event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = drag && !event.ctrlKey && !event.altKey ? 'move' : 'copy';
  }, { signal });
  surface.addEventListener('dragend', () => { drag = null; }, { signal });
  surface.addEventListener('drop', event => {
    event.preventDefault(); event.stopImmediatePropagation();
    try {
      if (!host.canMutate() || !event.dataTransfer) return;
      const context = host.context(), target = host.point(event.clientX, event.clientY);
      if (!target) { host.error('INVALID_DROP_TARGET'); return; }
      const token = event.dataTransfer.getData(dragType);
      if (token && (!drag || drag.token !== token || drag.revision !== context.revision)) { host.error('STALE_DRAG'); return; }
      let document: readonly NodeRecord[], diagnostics: readonly Diagnostic[] = [];
      if (drag && token === drag.token) document = drag.document;
      else {
        const html = event.dataTransfer.getData('text/html');
        const text = event.dataTransfer.getData('text/plain');
        if (!html && !text) { host.error('UNSUPPORTED_DROP'); return; }
        const parsed = host.parse(html || `<p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>')}</p>`);
        if (!parsed.ok) { host.error(parsed.error.code); return; }
        document = parsed.value; diagnostics = parsed.diagnostics;
      }
      const moving = drag && token === drag.token && !event.ctrlKey && !event.altKey;
      const operation = dropClipboard(context, document, target, moving ? drag!.selection : undefined);
      drag = null;
      if (!operation.ok) { host.error(operation.error.code); return; }
      report(host.apply(operation.value, context.revision, [...diagnostics, ...operation.diagnostics]));
    } catch { host.error('CLIPBOARD_FAILED'); }
  }, { signal });
}
