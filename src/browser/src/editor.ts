import { CoreHandle } from '../../wasm/pkg/wasm_editor.js';
import type { Change, Command, CommandContext, CommandOperation, CommandState, Diagnostic, EditorEvents, EditorOptions, ExportContent, Lifecycle, Mark, NodeRecord, NodeView, Plugin, PluginClipboard, Position, PublishedContent, Result, Schema, Selection, StaticNodeView, Step, Transaction, View } from './api/types';
import { failure, success } from './api/types';
import { Renderer } from './view/renderer';
import type { NativeSession } from './input/native-session';
import { captureNative, reconcileNative } from './input/native-session';
import { abortable, acquireMount, assertMountLive, createCore, loadWasm } from './api/runtime';
import { compare, insertBreak, joinBlocks, offsetPosition, ordered, replaceText, splitParagraph, textLeaves } from './input/operations';
import { insertFragment } from './input/fragment';
import { pasteClipboard } from './input/clipboard-fragment';
import { bindTableSelection } from './input/table-selection';
import { bindClipboard } from './input/clipboard';
import { deepActiveElement, disposeAll, mountUI, ownsFocus } from './dom-context';
import { loadStylesheets, resolveStylesheets } from './ui/stylesheets';
import { bindToolbarTooltip, setToolbarControl } from './ui/toolbar-control';
import { createColorPicker } from './ui/color-picker';
import { isToolbarControlVisible, ToolbarLayout } from './ui/toolbar-layout';
import { canonicalRecords, projectPublishedHTML } from './content/publication';
import { version } from '../../../package.json';

const errorCode = (error: unknown): string => typeof error === 'string' ? error : error instanceof Error ? error.message : 'INTERNAL_ERROR';

/**
 * Wasm の確定状態を正とし、所有した DOM と購読を destroy で解放する。
 * Coi trạng thái đã chốt trong Wasm là nguồn đúng và giải phóng DOM cùng đăng ký sở hữu bằng destroy.
 * @param core - 所有権を渡す初期化済み handle。通常は factory を使う。
 * Handle đã khởi tạo được chuyển quyền sở hữu; thông thường dùng factory.
 * @param options - mount 先と instance 固有の構成。
 * Đích gắn và cấu hình riêng của instance.
 * @param schemaJSON - core と一致する schema JSON。
 * JSON schema khớp core.
 * @param owned - factory が確保した instance 専用 DOM。
 * DOM riêng của instance do factory giữ quyền sở hữu.
 * @param releaseMount - 現在の lease だけを解放する関数。
 * Hàm chỉ nhả lease hiện tại.
 * @returns DOM と core の所有者となる editor。
 * Editor sở hữu DOM và core.
 * @example const result = await createEditor({ element }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
 */
export class Editor {
  /** mount 先を公開し、host UI を同じ document へ配置できるようにする。
   * Công khai đích gắn để đặt UI host trong cùng document. */
  readonly element: HTMLElement;
  /** host の DOM を変更せず、plugin UI を instance 内へ配置する。
   * Đặt UI plugin trong instance mà không thay DOM của host. */
  readonly ui: HTMLDivElement;
  /** preview に同じ配信先を渡し、URL の再解決を防ぐ。
   * Truyền cùng nguồn phân phối cho preview, tránh resolve URL lại. */
  readonly stylesheets: { readonly ui: string; readonly content: string };
  /** editor 所有の編集面であり、内容変更には model API を使う。
   * Đây là vùng sửa do editor sở hữu; dùng API model để đổi nội dung. */
  readonly surface: HTMLDivElement;
  /** plugin UI を追加できるように toolbar の所有範囲を公開する。
   * Công khai vùng sở hữu toolbar để thêm UI plugin. */
  readonly toolbar: HTMLDivElement;
  private renderer: Renderer;
  private view: Omit<View, 'document'>;
  private readonly schema: Schema;
  private status: Lifecycle = 'initializing';
  private readOnly: boolean;
  private readonly abort = new AbortController();
  private readonly listeners = new Map<keyof EditorEvents, Set<(value: never) => void>>();
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly commands = new Map<string, Command>();
  private readonly deferred: Array<() => void> = [];
  private native: NativeSession | null = null;
  private storedMarks: readonly Mark[] | undefined;
  private dialog: HTMLDialogElement | undefined;
  private dialogRefreshIds: (() => void) | undefined;
  private readonly highlightCode: Plugin['highlightCode'];
  private readonly clipboards: readonly PluginClipboard[];
  private toolbarLayout: ToolbarLayout | undefined;
  private readonly plugins: readonly Plugin[];
  private readonly pluginCleanups: Array<() => void> = [];
  private readonly statusbar: HTMLDivElement;
  private trailingComposition = false;
  private readonly owned: ReturnType<typeof mountUI>;
  private readonly options: Pick<EditorOptions, 'toolbar' | 'locale'>;
  private readonly optionsTheme: string;
  /**
   * 初期化済み handle を所有するため、通常は createEditor から生成する。
   * Sở hữu handle đã khởi tạo nên thông thường tạo qua createEditor.
   * @param core - 所有権を渡す初期化済み handle。
   * Handle đã khởi tạo được chuyển quyền sở hữu.
   * @param options - mount と plugin の設定。
   * Cấu hình gắn và plugin.
   * @param schemaJSON - handle と一致する schema JSON。
   * JSON schema khớp handle.
   * @example const result = await createEditor({ element }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
   */
  private constructor(private readonly core: CoreHandle, options: EditorOptions, private schemaJSON: string, owned: ReturnType<typeof mountUI>, private readonly releaseMount: () => void) {
    const locale = Object.fromEntries((options.plugins ?? []).flatMap(plugin => Object.entries(plugin.locale ?? {})).concat(Object.entries(options.locale ?? {})));
    this.options = { locale, ...(options.toolbar !== undefined ? { toolbar: options.toolbar } : {}) };
    this.element = options.element;
    this.owned = owned;
    this.ui = owned.ui;
    this.stylesheets = Object.freeze(resolveStylesheets(options.stylesheets, this.element.ownerDocument.baseURI));
    this.highlightCode = options.plugins?.find(plugin => plugin.highlightCode)?.highlightCode;
    this.clipboards = (options.plugins ?? []).flatMap(plugin => plugin.clipboard ? [plugin.clipboard] : []);
    this.plugins = options.plugins ?? [];
    this.readOnly = options.readOnly ?? false;
    this.optionsTheme = options.theme ?? '';
    this.schema = JSON.parse(schemaJSON);
    const view: View = JSON.parse(core.getView());
    const { document: _records, ...metadata } = view;
    this.view = metadata;
    const document = this.element.ownerDocument;
    this.surface = document.createElement('div');
    this.surface.className = 'wasme-surface';
    this.surface.setAttribute('role', 'textbox');
    this.surface.setAttribute('aria-multiline', 'true');
    this.surface.setAttribute('aria-label', options.label ?? locale.document ?? 'Document');
    this.surface.dataset.placeholder = options.placeholder ?? locale.placeholder ?? 'Start writing…';
    this.surface.spellcheck = true;
    this.toolbar = document.createElement('div');
    this.toolbar.className = 'wasme-toolbar';
    this.toolbar.setAttribute('role', 'toolbar');
    this.toolbar.setAttribute('aria-label', locale.toolbar ?? 'Editor tools');
    const statusbar = document.createElement('div'); statusbar.className = 'wasme-statusbar';
    const branding = document.createElement('span'); branding.className = 'wasme-branding';
    const project = document.createElement('a'); project.textContent = 'WASM editor';
    project.href = 'https://github.com/vocweb/wasm-editor';
    project.target = '_blank'; project.rel = 'noopener noreferrer';
    branding.append(`v${version} · Built by `, project);
    statusbar.append(branding);
    this.statusbar = statusbar;
    this.renderer = new Renderer(this.surface, this.schema, view, true, this.plugins);
    if (options.theme) this.renderer.root.outer.dataset.wasmeTheme = options.theme;
    try {
    const identifiers = new Set<string>();
    for (const plugin of options.plugins ?? []) {
      if (!plugin.id || identifiers.has(plugin.id)) throw new Error('INVALID_PLUGIN');
      identifiers.add(plugin.id);
      for (const [name, command] of Object.entries(plugin.commands ?? {})) {
        if (this.commands.has(name) || ['undo', 'redo', 'fullViewport'].includes(name)) throw new Error('INVALID_PLUGIN');
        this.commands.set(name, command);
      }
    }
      if (options.theme) this.ui.dataset.wasmeTheme = options.theme;
      this.ui.replaceChildren(this.toolbar, this.surface, statusbar);
      this.buildToolbar();
      bindToolbarTooltip(this.toolbar, this.abort.signal);
      this.bindInput();
      this.core.setReadOnly(this.readOnly);
      this.updateUI();
      this.status = 'ready';
      this.decorateCode();
      if (options.signal) options.signal.addEventListener('abort', () => this.destroy(), { once: true, signal: this.abort.signal });
    } catch (error) {
      try { disposeAll([() => this.abort.abort(), () => this.toolbarLayout?.destroy(), () => this.renderer.destroy()]); }
      catch (cleanup) { console.error('Wasm Editor cleanup failed', cleanup); }
      throw error;
    }
  }
  private emit<K extends keyof EditorEvents>(event: K, value: EditorEvents[K]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      try { listener(value as never); } catch (error) { console.error('Wasm Editor event listener failed', error); }
    }
  }
  private mutable(internal = false, selectionOnly = false): Result<never> | null {
    if (this.status === 'destroyed') return failure('DESTROYED');
    if (this.status === 'failed') return failure('FAILED');
    if (this.status === 'rendering' || (this.status === 'composing' && !internal) || (this.native !== null && !internal)) return failure('BUSY');
    if (this.readOnly && !selectionOnly) return failure('READ_ONLY');
    return null;
  }
  private recover(): boolean {
    try {
      const view: View = JSON.parse(this.core.getView());
      this.renderer.destroy();
      this.renderer = new Renderer(this.surface, this.schema, view, true, this.plugins);
      this.renderer.root.outer.dataset.wasmeTheme = this.optionsTheme;
      const { document: _records, ...metadata } = view;
      this.view = metadata;
      this.renderer.restore(view.selection);
      this.dialogRefreshIds?.();
      return true;
    } catch { this.status = 'failed'; this.surface.contentEditable = 'false'; return false; }
  }
  private mutate(action: () => string, source: string, full = false, internal = false, selectionOnly = false): Result<Change | View> {
    const blocked = this.mutable(internal, selectionOnly);
    if (blocked) return blocked;
    this.status = 'rendering';
    let committed = false;
    try {
      const output: Change | View = JSON.parse(action());
      committed = true;
      try {
        if ('document' in output) { this.renderer.destroy(); this.renderer = new Renderer(this.surface, this.schema, output, true, this.plugins); this.renderer.root.outer.dataset.wasmeTheme = this.optionsTheme; }
        else this.renderer.apply(output);
        if ('document' in output) {
          const { document: _records, ...metadata } = output;
          this.view = metadata;
        } else this.view = { ...this.view, ...output };
        this.renderer.restore(output.selection);
      } catch (error) {
        if (!this.recover()) throw error;
      }
      this.dialogRefreshIds?.();
      this.updateUI();
      if ('deltas' in output && output.deltas.some(delta => delta.type !== 'selection') || full) this.emit('documentChange', { revision: output.revision, source, deltas: 'deltas' in output ? output.deltas : [] });
      this.emit('selectionChange', { revision: output.revision, selection: output.selection });
      this.emit('commandStateChange', { revision: output.revision });
      return success(output, 'diagnostics' in output ? output.diagnostics : []);
    } catch (error) {
      const code = committed ? 'RENDER_FAILED' : errorCode(error);
      if (!committed) this.recover();
      const result = failure(code);
      if (!result.ok) this.emit('error', result.error);
      return result;
    } finally {
      this.settle();
    }
  }
  private settle(): void {
    if (this.status !== 'failed' && this.status !== 'destroyed') this.status = 'ready';
    this.decorateCode();
  }
  private decorateCode(): void {
    if (this.highlightCode) queueMicrotask(() => { if (this.status === 'ready' && !this.native) this.renderer.decorateCode(this.highlightCode!, () => this.status === 'ready' && !this.native); });
  }
  private syncSelection(selection: Selection = this.currentSelection()): void {
    if (JSON.stringify(selection) === JSON.stringify(this.view.selection)) return;
    this.storedMarks = undefined;
    const previous = this.status;
    this.status = 'rendering';
    try {
      const change: Change = JSON.parse(this.core.dispatch(JSON.stringify({ version: 1, revision: this.view.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection })));
      this.view = { ...this.view, ...change };
      this.updateUI();
      this.emit('selectionChange', { revision: change.revision, selection: change.selection });
      this.emit('commandStateChange', { revision: change.revision });
    } finally { if (!this.abort.signal.aborted) this.status = previous; }
  }
  private commit(steps: readonly Step[], selection: Selection | null, kind: Transaction['kind'], internal = false, readOnlySafe = false): Result<Change | View> {
    const selectionOnly = readOnlySafe && steps.length === 0;
    const blocked = this.mutable(internal, selectionOnly); if (blocked) return blocked;
    try { this.syncSelection(); } catch (error) { return failure(errorCode(error)); }
    const transaction: Transaction = { version: 1, revision: this.view.revision, kind, timestampMs: Date.now(), steps, selection };
    return this.mutate(() => this.core.dispatch(JSON.stringify(transaction)), kind, false, internal, selectionOnly);
  }
  private currentSelection(): Selection { return this.renderer.selection() ?? this.view.selection; }
  private context(): CommandContext {
    return { revision: this.view.revision, selection: this.currentSelection(), schema: this.schema, ...(this.storedMarks !== undefined ? { storedMarks: this.storedMarks } : {}),
      nodeAt: path => this.renderer.at(path).record,
      childrenAt: path => this.renderer.at(path).children.map(child => child.record),
      tableGrid: path => this.renderer.grid(path),
      subtree: path => this.renderer.records(this.renderer.at(path)) };
  }
  private updateUI(): void {
    this.surface.contentEditable = String(!this.readOnly && this.status !== 'failed');
    this.surface.setAttribute('aria-readonly', String(this.readOnly));
    const children = this.renderer.root.children;
    this.surface.dataset.empty = String(children.length === 1 && children[0]!.record.kind === 'paragraph' && children[0]!.children.every(child => child.record.text === ''));
    this.renderer.setReadOnly(this.readOnly);
    for (const [name, button] of this.buttons) {
      const state = this.getCommandState(name);
      button.disabled = !state.ok || !state.value.enabled;
      button.setAttribute('aria-pressed', state.ok && state.value.mixed ? 'mixed' : String(state.ok && state.value.active));
    }
  }
  private buildToolbar(): void {
    const layout = this.toolbarLayout = new ToolbarLayout(this, this.options.locale?.moreTools ?? 'More tools', () => this.updateUI());
    const more = layout.more;
    more.addEventListener('toggle', () => this.updateUI(), { signal: this.abort.signal });
    if (this.options.toolbar === false) { this.toolbar.hidden = true; return; }
    const entries = this.options.toolbar ?? ['undo', 'redo', 'fullViewport'];
    for (const name of entries) {
      const command = this.commands.get(name);
      const label = this.options.locale?.[name] ?? command?.label ?? ({ undo: 'Undo', redo: 'Redo', fullViewport: 'Expand editor' } as Record<string, string>)[name];
      if (!label) throw new Error('UNKNOWN_COMMAND');
      const button = this.element.ownerDocument.createElement('button');
      button.type = 'button'; button.dataset.command = name;
      setToolbarControl(button, name, label);
      if (this.buttons.size < 12 && ['bold', 'paragraph', 'bulletList', 'link', 'fullViewport'].includes(name)) button.classList.add('wasme-toolbar-group-start');
      if (command?.input) button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('mousedown', event => event.preventDefault(), { signal: this.abort.signal });
      button.addEventListener('click', () => {
        const run = () => {
          if (more) more.open = false;
          if (command?.input) { this.openCommandDialog(name, command); return; }
          const result = this.executeCommand(name);
          if (!result.ok) this.emit('error', result.error);
          if (this.status !== 'destroyed') { this.surface.focus(); this.renderer.restore(this.view.selection); }
        };
        if (this.status === 'composing') this.deferred.push(run); else run();
      }, { signal: this.abort.signal });
      this.buttons.set(name, button);
      layout.register(name, button, false, true);
    }
    this.toolbar.addEventListener('keydown', event => {
      if (event.defaultPrevented || !(event.target instanceof HTMLElement) || !event.target.matches('button, summary')) return;
      const enabled = Array.from(this.toolbar.querySelectorAll<HTMLElement>('button, summary')).filter(button => !button.matches(':disabled') && isToolbarControlVisible(button));
      const index = enabled.indexOf(deepActiveElement(this.owned.root) as HTMLElement);
      if (event.key === 'Tab' && !event.shiftKey && event.target.matches('.wasme-menu-group[open] > summary')) {
        const group = event.target.parentElement;
        const first = enabled.find(control => control !== event.target && group?.contains(control));
        if (first) { event.preventDefault(); first.focus(); }
        return;
      }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const forward = this.toolbar.matches(':dir(rtl)') ? -1 : 1;
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : (index + (event.key === 'ArrowRight' ? forward : -forward) + enabled.length) % enabled.length;
        enabled[target]?.focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (layout.closeDisclosure(event.target)) return;
        this.surface.focus(); this.renderer.restore(this.view.selection);
      }
    }, { signal: this.abort.signal });
  }
  private openCommandDialog(name: string, command: Command): void {
    const inputSpec = command.input;
    if (!inputSpec || this.dialog) return;
    try { this.syncSelection(); } catch (error) { this.emit('error', { code: errorCode(error), message: errorCode(error) }); return; }
    const document = this.element.ownerDocument;
    const dialog = document.createElement('dialog');
    const session = new AbortController();
    this.abort.signal.addEventListener('abort', () => session.abort(), { once: true, signal: session.signal });
    this.dialog = dialog;
    dialog.className = 'wasme-dialog';
    dialog.setAttribute('aria-label', command.label);
    const form = document.createElement('form');
    const heading = document.createElement('h2'); heading.textContent = command.label;
    const label = document.createElement(inputSpec.type === 'color' ? 'div' : 'label'); label.textContent = inputSpec.type === 'color' ? '' : inputSpec.label;
    const state = this.getCommandState(name);
    const initialValue = state.ok ? state.value.value ?? inputSpec.value ?? '' : inputSpec.value ?? '';
    let input: HTMLElement;
    let inputValue: () => string;
    let focusInput: () => void;
    if (inputSpec.type === 'color') {
      const picker = createColorPicker(document, inputSpec.options ?? [], initialValue, inputSpec.label, session.signal, this.owned.root);
      input = picker.element; inputValue = () => picker.value; focusInput = () => picker.focus();
      this.dialogRefreshIds = picker.refreshIds;
    } else {
      const field = document.createElement(inputSpec.options ? 'select' : 'input');
      field.setAttribute('aria-label', inputSpec.label);
      if (field instanceof HTMLSelectElement) for (const value of inputSpec.options ?? []) {
        const option = document.createElement('option'); option.value = value; option.textContent = value; field.append(option);
      }
      field.value = initialValue;
      input = field; inputValue = () => field.value; focusInput = () => field.focus();
    }
    label.append(input);
    const error = document.createElement('p'); error.setAttribute('role', 'alert');
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions';
    const cancel = document.createElement('button'); cancel.type = 'button'; setToolbarControl(cancel, 'cancel', this.options.locale?.cancel ?? 'Cancel', true);
    const apply = document.createElement('button'); apply.type = 'submit'; setToolbarControl(apply, 'apply', this.options.locale?.apply ?? 'Apply', true); apply.classList.add('wasme-primary-action');
    actions.append(cancel, apply); form.append(heading, label, error, actions); dialog.append(form); this.ui.append(dialog);
    bindToolbarTooltip(dialog, session.signal);
    const selection = this.view.selection;
    const revision = this.view.revision;
    const close = () => { session.abort(); dialog.close(); dialog.remove(); this.dialog = undefined; this.dialogRefreshIds = undefined; if (this.status !== 'destroyed') { this.surface.focus(); this.renderer.restore(this.view.selection); } };
    cancel.addEventListener('click', close, { signal: this.abort.signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: this.abort.signal });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (this.view.revision !== revision) { error.textContent = 'The document changed. Cancel and open this tool again.'; return; }
      this.renderer.restore(selection);
      const result = this.executeCommand(name, inputValue());
      if (!result.ok) { error.textContent = result.error.message; return; }
      close();
    }, { signal: this.abort.signal });
    dialog.showModal(); focusInput();
  }
  private targetSelection(event: InputEvent): Selection {
    const range = typeof event.getTargetRanges === 'function' ? event.getTargetRanges()[0] : undefined;
    if (!range) return this.currentSelection();
    const anchor = this.renderer.point(range.startContainer, range.startOffset);
    const head = this.renderer.point(range.endContainer, range.endOffset);
    if (!anchor || !head) throw new Error('INVALID_SELECTION');
    return { type: 'text', anchor, head };
  }
  private startNative(event?: InputEvent): void {
    if (this.native) return;
    const actual = this.currentSelection();
    this.syncSelection(actual);
    if (this.abort.signal.aborted) throw new Error('DESTROYED');
    const selection = event?.inputType === 'insertReplacementText' ? this.targetSelection(event) : actual;
    this.native = captureNative(this.renderer, selection, this.view.revision, event?.inputType ?? 'composition');
  }
  private finishNative(composition: boolean): void {
    const native = this.native;
    this.native = null;
    if (this.abort.signal.aborted) return;
    if (!native) { this.recover(); return; }
    try {
      if (native.revision !== this.view.revision) throw new Error('STALE_REVISION');
      let operation;
      if (!composition && native.inputType === 'insertParagraph') operation = splitParagraph(this.renderer, native.selection);
      else if (!composition && native.inputType === 'insertLineBreak') operation = insertBreak(this.renderer, native.selection);
      else if (!composition && ['deleteContentBackward', 'deleteContentForward'].includes(native.inputType)) {
        if (this.recover()) this.erase(native.inputType === 'deleteContentBackward');
        return;
      } else operation = reconcileNative(this.renderer, native, this.storedMarks);
      try { this.renderer.restoreRange(native); this.renderer.restore(this.view.selection); }
      catch {
        if (!this.recover()) { this.emit('error', { code: 'RENDER_FAILED', message: 'View recovery failed' }); return; }
      }
      if (operation) this.commit(operation.steps, native.inputType === 'insertReplacementText' ? null : operation.selection, composition ? 'composition' : native.inputType.startsWith('delete') ? 'delete' : 'typing', true);
    } catch (error) { this.recover(); this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
  }
  private insertText(text: string, kind: Transaction['kind'] = 'typing', selection: Selection = this.currentSelection(), preserveSelection = false): Result<Change | View> {
    const blocked = this.mutable(); if (blocked) return blocked;
    try {
      this.syncSelection();
      if (selection.type === 'text' && [selection.anchor, selection.head].some(point => this.schema.nodes[this.renderer.at(point.path).record.kind]?.atom)) {
        const paragraph = Object.entries(this.schema.nodes).find(([, spec]) => spec.html.tag === 'p')?.[0];
        if (!paragraph) return failure('INVALID_SCHEMA');
        const context = { ...this.context(), selection };
        const operation = pasteClipboard(context, [
          { kind: this.schema.root, attributes: {}, marks: [], text: null, children: 1 },
          { kind: paragraph, attributes: {}, marks: [], text: null, children: 1 },
          { kind: 'text', attributes: {}, marks: this.storedMarks ?? [], text, children: 0 },
        ]);
        return operation.ok ? this.applyOperation(operation.value, kind, operation.diagnostics) : operation;
      }
      const operation = replaceText(this.renderer, selection, text, this.storedMarks);
      return this.commit(operation.steps, preserveSelection ? null : operation.selection, kind);
    }
    catch (error) { return failure(errorCode(error)); }
  }
  private erase(backward: boolean): Result<Change | View> {
    try {
      const selection = this.currentSelection();
      const [start, end] = ordered(selection);
      if (compare(start, end) !== 0) return this.insertText('', 'delete');
      const parentPath = start.path.slice(0, -1);
      const parent = this.renderer.at(parentPath);
      const index = start.path.at(-1)!;
      let first = index;
      let last = index + 1;
      while (first > 0 && parent.children[first - 1]?.record.text !== null) first--;
      while (last < parent.children.length && parent.children[last]?.record.text !== null) last++;
      const leaves = parent.children.slice(first, last);
      let offset = 0;
      for (const leaf of leaves) { if (leaf.path.length === start.path.length && leaf.path.every((part, index) => start.path[index] === part)) break; offset += leaf.record.text!.length; }
      offset += start.offset;
      const boundary = this.core.graphemeBoundary(JSON.stringify({ paths: leaves.map(leaf => leaf.path), offset, forward: !backward }));
      if (boundary === offset) {
        const adjacent = backward ? index - 1 : index + 1;
        const atom = parent.children[adjacent];
        if (atom && this.schema.nodes[atom.record.kind]?.atom) {
          const position = { path: [...parentPath, backward ? index - 1 : index], offset: start.offset };
          return this.commit([{ type: 'replaceChildren', path: parentPath, from: adjacent, to: adjacent + 1, insert: [] }], { type: 'text', anchor: position, head: position }, 'delete');
        }
        const operation = joinBlocks(this.renderer, selection, backward);
        return operation ? this.commit(operation.steps, operation.selection, 'delete') : success({ version: 1, revision: this.view.revision, selection, undo: this.view.undo, redo: this.view.redo, deltas: [] });
      }
      const other = offsetPosition(leaves, boundary);
      const operation = replaceText(this.renderer, { type: 'text', anchor: backward ? other : start, head: backward ? end : other }, '');
      return this.commit(operation.steps, operation.selection, 'delete');
    } catch (error) { return failure(errorCode(error)); }
  }
  private bindInput(): void {
    const listen = { signal: this.abort.signal };
    // Firefox は mousedown で caret を置いてから focus を発火するため、その restore はクリック位置を古い選択で上書きしてしまう。
    // Firefox đặt caret trước khi phát focus, nên restore tại focus sẽ ghi đè vị trí click bằng selection cũ.
    let pointerFocus = false;
    this.surface.addEventListener('mousedown', () => { pointerFocus = true; }, listen);
    this.surface.addEventListener('mouseup', () => { pointerFocus = false; }, listen);
    this.surface.addEventListener('blur', () => { pointerFocus = false; }, listen);
    this.surface.addEventListener('focus', () => {
      if (this.status !== 'ready' || this.native) return;
      if (pointerFocus) { pointerFocus = false; return; }
      try { this.renderer.restore(this.view.selection); }
      catch (error) { this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
    }, listen);
    bindTableSelection(this.surface, () => this.renderer, selection => {
      try { this.renderer.restore(selection); this.syncSelection(selection); }
      catch (error) { this.recover(); this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
    }, () => this.status === 'ready' && !this.native, this.abort.signal);
    bindClipboard(this.surface, this.clipboards, {
      context: () => { this.syncSelection(); return this.context(); },
      canMutate: () => this.mutable() === null,
      diagnostics: items => this.emit('diagnostics', items),
      point: (x, y) => {
        const document = this.surface.ownerDocument, root = this.owned.root;
        const target = root.elementFromPoint(x, y);
        if (!target || !this.surface.contains(target)) return null;
        if (typeof document.caretPositionFromPoint === 'function') {
          const caret = (document.caretPositionFromPoint as (x: number, y: number, options: { shadowRoots: ShadowRoot[] }) => CaretPosition | null)(x, y, { shadowRoots: [root] });
          if (caret) { const point = this.renderer.point(caret.offsetNode, caret.offset); if (point) return point; }
        }
        const scoped = root as ShadowRoot & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
        const range = scoped.caretRangeFromPoint?.(x, y) ?? document.caretRangeFromPoint?.(x, y);
        return range ? this.renderer.point(range.startContainer, range.startOffset) : null;
      },
      parse: html => this.parseClipboard(html),
      serialize: document => this.serializeClipboard(document),
      apply: (operation, revision, diagnostics) => revision === this.view.revision ? this.applyOperation(operation, 'paste', diagnostics) : failure('STALE_REVISION'),
      insert: (document, revision, diagnostics) => revision === this.view.revision ? this.insertDocument(document, 'paste', diagnostics) : failure('STALE_REVISION'),
      error: code => this.emit('error', { code, message: code.replaceAll('_', ' ').toLowerCase() }),
    }, this.abort.signal);
    this.surface.addEventListener('beforeinput', event => {
      if (this.status === 'composing' || event.isComposing) return;
      if (this.trailingComposition && ['insertCompositionText', 'insertFromComposition'].includes(event.inputType)) return;
      this.trailingComposition = false;
      if (this.mutable()) { if (event.cancelable) event.preventDefault(); return; }
      if (!event.cancelable) { try { this.startNative(event); } catch (error) { this.recover(); this.emit('error', { code: errorCode(error), message: errorCode(error) }); } return; }
      let result: Result<unknown> | undefined;
      for (const [name, command] of this.commands) {
        if (!command.inputTypes?.includes(event.inputType)) continue;
        const state = this.getCommandState(name);
        if (!state.ok || !state.value.enabled) continue;
        event.preventDefault();
        const result = this.executeCommand(name, event.data ?? '');
        if (!result.ok) this.emit('error', result.error);
        return;
      }
      if (event.inputType === 'insertText' || event.inputType === 'insertReplacementText') {
        event.preventDefault();
        try { result = this.insertText(event.data ?? '', 'typing', this.targetSelection(event), event.inputType === 'insertReplacementText'); } catch (error) { result = failure(errorCode(error)); }
      }
      else if (event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward') { event.preventDefault(); result = this.erase(event.inputType === 'deleteContentBackward'); }
      else if (event.inputType === 'deleteByCut' || event.inputType === 'deleteByDrag') { event.preventDefault(); }
      else if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') { event.preventDefault(); result = event.inputType === 'historyUndo' ? this.undo() : this.redo(); }
      else if (event.inputType === 'insertParagraph') {
        event.preventDefault();
        try { const operation = splitParagraph(this.renderer, this.currentSelection()); result = this.commit(operation.steps, operation.selection, 'command'); } catch (error) { result = failure(errorCode(error)); }
      } else if (event.inputType === 'insertLineBreak') {
        event.preventDefault();
        try { const operation = insertBreak(this.renderer, this.currentSelection()); result = this.commit(operation.steps, operation.selection, 'command'); } catch (error) { result = failure(errorCode(error)); }
      }
      else { event.preventDefault(); result = failure('UNSUPPORTED_INPUT'); }
      if (result && !result.ok) this.emit('error', result.error);
    }, listen);
    this.surface.addEventListener('input', event => {
      if (this.status === 'composing' || event.isComposing) return;
      if (this.trailingComposition) { this.recover(); return; }
      if (!this.native) {
        if (this.mutable()) { this.recover(); return; }
        try { this.native = captureNative(this.renderer, this.view.selection, this.view.revision, event.inputType); }
        catch (error) { this.recover(); this.emit('error', { code: errorCode(error), message: errorCode(error) }); return; }
      }
      this.finishNative(false);
    }, listen);
    this.surface.addEventListener('compositionstart', () => {
      if (this.mutable()) return;
      this.trailingComposition = false;
      this.status = 'composing';
      try { this.startNative(); this.emit('lifecycle', 'composing'); }
      catch (error) { this.native = null; this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
    }, listen);
    this.surface.addEventListener('compositionend', () => {
      if (this.status !== 'composing') return;
      this.trailingComposition = true;
      this.finishNative(true);
      if (this.status === 'composing') this.status = 'ready';
      this.emit('lifecycle', this.status);
      for (const run of this.deferred.splice(0)) { if (this.abort.signal.aborted) break; run(); }
    }, listen);
    this.surface.addEventListener('keydown', event => {
      if (event.isComposing || this.status === 'composing') return;
      const shortcut = `${event.metaKey || event.ctrlKey ? 'Mod+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key.length === 1 ? event.key.toLowerCase() : event.key}`;
      for (const [name, command] of this.commands) {
        if (command.shortcut !== shortcut) continue;
        const state = this.getCommandState(name);
        if (!state.ok || !state.value.enabled) continue;
        event.preventDefault();
        const result = this.executeCommand(name);
        if (!result.ok) this.emit('error', result.error);
        return;
      }
      // browser ごとに beforeinput の分類が違うため、Shift+Enter の意図を先に確定する。
      // Vì browser phân loại beforeinput khác nhau, xác định ý định Shift+Enter trước khi nhận sự kiện đó.
      if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault();
        try {
          const operation = insertBreak(this.renderer, this.currentSelection());
          const result = this.commit(operation.steps, operation.selection, 'command');
          if (!result.ok) this.emit('error', result.error);
        } catch (error) { this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) this.redo(); else this.undo(); }
    }, listen);
    this.surface.addEventListener('change', event => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || !target.dataset.weTask) return;
      try {
        const item = this.renderer.at(JSON.parse(target.dataset.weTask));
        const leaf = textLeaves(item)[0];
        if (!leaf) return;
        const position = { path: leaf.path, offset: 0 };
        this.renderer.restore({ type: 'text', anchor: position, head: position });
        const result = this.executeCommand('toggleTask');
        if (!result.ok) { this.recover(); this.emit('error', result.error); }
      } catch (error) { this.recover(); this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
    }, listen);
    this.surface.addEventListener('click', event => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('a')) event.preventDefault();
      const image = target.closest('img');
      if (image && this.status === 'ready' && !this.native) {
        const node = this.renderer.fromDOM(image);
        if (node) {
          const selection: Selection = { type: 'text', anchor: { path: node.path, offset: 0 }, head: { path: node.path, offset: 1 } };
          try { this.renderer.restore(selection); this.syncSelection(selection); } catch (error) { this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
        }
      }
    }, listen);
    this.element.ownerDocument.addEventListener('selectionchange', () => {
      if (this.status !== 'ready' || this.native || !ownsFocus(this.surface)) return;
      const selection = this.renderer.selection();
      if (!selection || JSON.stringify(selection) === JSON.stringify(this.view.selection)) return;
      try { this.syncSelection(selection); }
      catch (error) { this.recover(); this.emit('error', { code: errorCode(error), message: errorCode(error) }); }
    }, listen);
  }
  /**
   * HTML は明示要求時だけ生成し、常時の全文 serialization を避ける。
   * Chỉ tạo HTML khi yêu cầu tường minh để tránh tuần tự hóa toàn văn liên tục.
   * @returns 正規 HTML と損失診断、または読取失敗。
   * HTML chuẩn cùng chẩn đoán tổn thất hoặc thất bại đọc.
   * @example const result = editor.getHTML(); if (!result.ok) throw new Error(result.error.code); const html = result.value.content;
   */
  getHTML(): Result<ExportContent> { return this.read(() => JSON.parse(this.core.getHTML())); }
  /**
   * 呼出時の状態だけを公開し、非同期装飾中の編集と破棄を安全に分離する。
   * Chỉ xuất trạng thái lúc gọi để tách an toàn việc sửa và hủy trong khi tô sáng bất đồng bộ.
   * @returns 正規化済み HTML と snapshot の版、または検証失敗。
   * HTML đã chuẩn hóa cùng phiên bản snapshot hoặc thất bại kiểm tra.
   * @example const result = await editor.getPublishedHTML(); if (result.ok) await save(result.value.content);
   */
  async getPublishedHTML(): Promise<Result<PublishedContent>> {
    if (this.status === 'destroyed') return failure('DESTROYED');
    if (this.status === 'failed') return failure('FAILED');
    if (this.status !== 'ready' || this.native || this.trailingComposition) return failure('BUSY');
    const destroyed = () => this.status === 'destroyed';
    let temporary: CoreHandle | undefined;
    try {
      const view: View = JSON.parse(this.core.getView()), schema: Schema = JSON.parse(this.schemaJSON);
      const schemaJSON = JSON.stringify(schema), theme = this.optionsTheme, highlightCode = this.highlightCode;
      const nodeViews: Record<string, NodeView> = Object.create(null), staticNodeViews: Record<string, StaticNodeView> = Object.create(null);
      for (const plugin of this.plugins) for (const [kind, render] of Object.entries(plugin.nodeViews ?? {})) {
        nodeViews[kind] = render;
        const staticRender = plugin.staticNodeViews?.[kind]; if (staticRender) staticNodeViews[kind] = staticRender;
      }
      const expected = canonicalRecords(view.document, schema);
      const projected = await projectPublishedHTML({ nodes: view.document, schema, ownerDocument: this.element.ownerDocument.implementation.createHTMLDocument(''), nodeViews, staticNodeViews, ...(theme ? { theme } : {}), ...(highlightCode ? { highlightCode } : {}) });
      if (destroyed()) return failure('DESTROYED');
      if (!projected.ok) return projected;
      temporary = new CoreHandle(schemaJSON, '');
      const content = temporary.normalizePublishedHTML(projected.value);
      temporary.setHTML(content);
      const imported: View = JSON.parse(temporary.getView());
      if (canonicalRecords(imported.document, schema) !== expected) return failure('PUBLISH_ROUNDTRIP_FAILED');
      const diagnostics: readonly Diagnostic[] = imported.diagnostics.some(diagnostic => ['HTML_ATTRIBUTE_REMOVED', 'HTML_CONTROL_REMOVED', 'HTML_WRAPPER_REMOVED'].includes(diagnostic.code))
        ? [...imported.diagnostics, { code: 'PUBLISH_PRESENTATION_REMOVED', message: 'Validated presentation was omitted on re-import; semantic records are unchanged.' }]
        : imported.diagnostics;
      return success({ content, diagnostics, revision: view.revision }, diagnostics);
    } catch (error) { return failure(destroyed() ? 'DESTROYED' : errorCode(error)); }
    finally { temporary?.destroy(); temporary?.free(); }
  }
  /**
   * schema のコピーを返し、host による変更が editor の検証を変えないようにする。
   * Trả bản sao schema để thay đổi từ host không đổi việc kiểm tra của editor.
   * @returns schema のコピー、または読取失敗。
   * Bản sao schema hoặc thất bại đọc.
   * @example const result = editor.getSchema(); if (!result.ok) throw new Error(result.error.code); const schema = result.value;
   */
  getSchema(): Result<Schema> { return this.read(() => JSON.parse(this.schemaJSON) as Schema); }
  /**
   * 保存判断を host に委ね、暗黙の autosave を避ける。
   * Giao host quyết định lưu để tránh autosave ngầm.
   * @returns 保存用 snapshot JSON、または読取失敗。
   * JSON snapshot để lưu hoặc thất bại đọc.
   * @example const result = editor.getState(); if (!result.ok) throw new Error(result.error.code); const saved = result.value;
   */
  getState(): Result<string> { return this.read(() => this.core.getSnapshot()); }
  /**
   * 確定選択と現在の revision を組にし、古い snapshot と混同させない。
   * Ghép vùng chọn đã chốt với revision hiện tại để không nhầm với snapshot cũ.
   * @returns 選択のコピーと版、または読取失敗。
   * Bản sao vùng chọn cùng phiên bản hoặc thất bại đọc.
   * @example const result = editor.getSelection(); if (!result.ok) throw new Error(result.error.code); const revision = result.value.revision;
   */
  getSelection(): Result<{ revision: number; selection: Selection }> {
    if (this.status === 'failed') return failure('FAILED');
    return this.read(() => ({ revision: this.view.revision, selection: structuredClone(this.view.selection) }));
  }
  private read<T>(action: () => T): Result<T> {
    if (this.status === 'destroyed') return failure('DESTROYED');
    try { return success(action()); } catch (error) { return failure(errorCode(error)); }
  }
  /**
   * 共通 parser で文書を置き換え、以前の文書の履歴を持ち越さない。
   * Thay tài liệu qua parser chung và không giữ lịch sử của tài liệu trước.
   * @param html - 現在の schema で検証する HTML。
   * HTML cần kiểm tra bằng schema hiện tại.
   * @returns 変更と診断、または変更不可の失敗。
   * Thay đổi cùng chẩn đoán hoặc thất bại khi không thể sửa.
   * @example const result = editor.setHTML('<p>Hello</p>'); if (!result.ok) throw new Error(result.error.code);
   */
  setHTML(html: string): Result<Change | View> { const result = this.mutate(() => this.core.setHTML(html), 'setHTML', true); if (result.ok) { this.storedMarks = undefined; this.updateUI(); } return result; }
  /**
   * snapshot を検証して復元し、古い編集の世代を持ち越さない。
   * Kiểm tra rồi khôi phục snapshot và không giữ thế hệ chỉnh sửa cũ.
   * @param snapshot - 保存済みの snapshot JSON。
   * JSON snapshot đã lưu.
   * @returns 復元後の view、または不正状態や変更不可の失敗。
   * View sau khôi phục hoặc thất bại do trạng thái sai hay không thể sửa.
   * @example const saved = editor.getState(); if (!saved.ok) throw new Error(saved.error.code); const result = editor.setState(saved.value); if (!result.ok) throw new Error(result.error.code);
   */
  setState(snapshot: string): Result<Change | View> { const result = this.mutate(() => this.core.setSnapshot(snapshot), 'setState', true); if (result.ok) { this.storedMarks = undefined; this.updateUI(); } return result; }
  /**
   * revision と全 step を core に検証させ、部分的な編集を避ける。
   * Để core kiểm tra revision và toàn bộ step nhằm tránh sửa một phần.
   * @param transaction - 現在の revision を基準にする編集意図。
   * Ý định sửa dựa trên revision hiện tại.
   * @returns 確定変更、または古い版や不正操作の失敗。
   * Thay đổi đã chốt hoặc thất bại do phiên bản cũ hay thao tác sai.
   * @example const result = editor.dispatch(transaction); if (!result.ok) throw new Error(result.error.code);
   */
  dispatch(transaction: Transaction): Result<Change | View> { return this.mutate(() => this.core.dispatch(JSON.stringify(transaction)), 'dispatch', false, false, Array.isArray(transaction?.steps) && transaction.steps.length === 0); }
  /**
   * core の inverse を使い、DOM の逆操作で履歴を再構成しない。
   * Dùng inverse của core thay vì dựng lại lịch sử bằng thao tác DOM ngược.
   * @returns 取消し後の変更、または履歴なし等の失敗。
   * Thay đổi sau hoàn tác hoặc thất bại như không có lịch sử.
   * @example const result = editor.undo(); if (!result.ok) throw new Error(result.error.code);
   */
  undo(): Result<Change | View> { const result = this.mutate(() => this.core.undo(), 'undo'); if (result.ok) { this.storedMarks = undefined; this.updateUI(); } return result; }
  /**
   * 同じ検証・描画経路で履歴を再生する。
   * Phát lại lịch sử qua cùng luồng kiểm tra và hiển thị.
   * @returns 再実行後の変更、または履歴なし等の失敗。
   * Thay đổi sau làm lại hoặc thất bại như không có lịch sử.
   * @example const result = editor.redo(); if (!result.ok) throw new Error(result.error.code);
   */
  redo(): Result<Change | View> { const result = this.mutate(() => this.core.redo(), 'redo'); if (result.ok) { this.storedMarks = undefined; this.updateUI(); } return result; }
  /**
   * 最新の選択へ command の意図を適用し、直接 DOM 変更を避ける。
   * Áp dụng ý định command vào vùng chọn mới nhất để tránh sửa DOM trực tiếp.
   * @param name - 登録済み command 名、または組込み command 名。
   * Tên command đã đăng ký hoặc command tích hợp.
   * @param value - command ごとの入力文字列。
   * Chuỗi đầu vào riêng của command.
   * @returns command の結果、または不明な名前や実行不可の失敗。
   * Kết quả command hoặc thất bại do tên không biết hay không thể thực thi.
   * @example const result = editor.executeCommand('bold'); if (!result.ok) throw new Error(result.error.code);
   */
  executeCommand(name: string, value?: string): Result<unknown> {
    if (name === 'undo') return this.undo();
    if (name === 'redo') return this.redo();
    if (name === 'fullViewport') {
      if (this.status === 'destroyed') return failure('DESTROYED');
      this.ui.classList.toggle('wasme-full-viewport'); this.updateUI(); return success(undefined);
    }
    const command = this.commands.get(name);
    if (!command) return failure('UNKNOWN_COMMAND');
    const blocked = this.mutable(false, command.readOnly === true); if (blocked) return blocked;
    try { this.syncSelection(); } catch (error) { return failure(errorCode(error)); }
    let operation;
    this.status = 'rendering';
    try { operation = command.execute(this.context(), value); }
    catch (error) { return failure(errorCode(error)); }
    finally { this.settle(); }
    if (!operation.ok) return operation;
    return this.applyOperation(operation.value, 'command', operation.diagnostics, command.readOnly === true);
  }
  private applyOperation(operation: CommandOperation, kind: Transaction['kind'], diagnostics: readonly Diagnostic[] = [], readOnlySafe = false): Result<Change | View> {
    if (this.readOnly && (operation.steps.length || operation.storedMarks !== undefined || operation.content)) return failure('READ_ONLY');
    if (operation.content) {
      if (operation.steps.length || operation.storedMarks !== undefined || operation.selection) return failure('INVALID_OPERATION');
      if (operation.content.format === 'text') return operation.content.mode === 'replace' ? failure('INVALID_OPERATION') : this.insertText(operation.content.text, kind);
      if (operation.content.mode !== 'replace') {
        const result = this.importContent(operation.content.text, operation.content.format);
        if (result.ok && diagnostics.length) { this.emit('diagnostics', diagnostics); return success(result.value, [...diagnostics, ...result.diagnostics]); }
        return result;
      }
      let temporary: CoreHandle | undefined;
      try {
        temporary = new CoreHandle(this.schemaJSON, operation.content.format === 'html' ? operation.content.text : '');
        if (operation.content.format === 'markdown') temporary.setMarkdown(operation.content.text);
        const imported: View = JSON.parse(temporary.getView());
        return this.applyOperation({ steps: [
          { type: 'setAttributes', path: [], attributes: imported.document[0]!.attributes },
          { type: 'replaceChildren', path: [], from: 0, to: this.renderer.root.children.length, insert: imported.document.slice(1) },
        ], selection: imported.selection }, kind, [...diagnostics, ...imported.diagnostics]);
      } catch (error) { return failure(errorCode(error)); }
      finally { temporary?.destroy(); temporary?.free(); }
    }
    if (operation.storedMarks !== undefined) {
      let validation: CoreHandle | undefined;
      try {
        validation = new CoreHandle(this.schemaJSON, '');
        const view: View = JSON.parse(validation.getView());
        if (view.selection.type !== 'text') return failure('INVALID_SELECTION');
        validation.dispatch(JSON.stringify({ version: 1, revision: view.revision, kind: 'command', timestampMs: 0, steps: [{ type: 'setMarks', path: view.selection.head.path, marks: operation.storedMarks }], selection: null }));
      } catch (error) { return failure(errorCode(error)); }
      finally { validation?.destroy(); validation?.free(); }
    }
    const result = this.commit(operation.steps, operation.selection ?? null, kind, false, readOnlySafe);
    if (result.ok && operation.storedMarks !== undefined) { this.storedMarks = operation.storedMarks; this.updateUI(); this.emit('commandStateChange', { revision: this.view.revision }); }
    if (result.ok && diagnostics.length) { this.emit('diagnostics', diagnostics); return success(result.value, [...result.diagnostics, ...diagnostics]); }
    return result;
  }
  private parseClipboard(html: string): Result<readonly NodeRecord[]> {
    let temporary: CoreHandle | undefined;
    try {
      temporary = new CoreHandle(this.schemaJSON, html);
      const view: View = JSON.parse(temporary.getView());
      return success(view.document, view.diagnostics);
    } catch (error) { return failure(errorCode(error)); }
    finally { temporary?.destroy(); temporary?.free(); }
  }
  private serializeClipboard(document: readonly NodeRecord[]): Result<string> {
    let temporary: CoreHandle | undefined;
    try {
      if (document[0]?.kind !== this.schema.root) return failure('INVALID_FRAGMENT');
      temporary = new CoreHandle(this.schemaJSON, '');
      const view: View = JSON.parse(temporary.getView());
      temporary.dispatch(JSON.stringify({ version: 1, revision: view.revision, kind: 'command', timestampMs: 0, selection: null, steps: [{ type: 'replaceChildren', path: [], from: 0, to: view.document[0]!.children, insert: document.slice(1) }] }));
      const result: ExportContent = JSON.parse(temporary.getHTML());
      return success(result.content, result.diagnostics);
    } catch (error) { return failure(errorCode(error)); }
    finally { temporary?.destroy(); temporary?.free(); }
  }
  /**
   * model から状態を導き、実行せずに host UI を更新できるようにする。
   * Suy trạng thái từ model để cập nhật UI host mà không thực thi.
   * @param name - 状態を照会する command 名。
   * Tên command cần hỏi trạng thái.
   * @returns 有効性と適用状態、または照会失敗。
   * Tính khả dụng và trạng thái áp dụng hoặc thất bại truy vấn.
   * @example const result = editor.getCommandState('undo'); if (!result.ok) throw new Error(result.error.code); const enabled = result.value.enabled;
   */
  getCommandState(name: string): Result<CommandState> {
    if (this.status === 'destroyed') return failure('DESTROYED');
    const enabled = !this.readOnly && this.status !== 'failed';
    if (name === 'undo' || name === 'redo') return success({ enabled: enabled && this.view[name] > 0, active: false, mixed: false });
    if (name === 'fullViewport') return success({ enabled: true, active: this.ui.classList.contains('wasme-full-viewport'), mixed: false });
    const command = this.commands.get(name);
    if (!command) return failure('UNKNOWN_COMMAND');
    const canRun = (!this.readOnly || command.readOnly === true) && this.status !== 'failed';
    try { const state = command.state?.(this.context()) ?? { enabled: canRun, active: false, mixed: false }; return success({ ...state, enabled: canRun && state.enabled }); }
    catch (error) { return failure(errorCode(error)); }
  }
  /**
   * 別 handle で検証後に選択へ挿入し、不正な fragment の部分適用を避ける。
   * Kiểm tra bằng handle riêng rồi chèn vào vùng chọn để tránh áp dụng một phần fragment sai.
   * @param content - 挿入する HTML または Markdown。
   * HTML hoặc Markdown cần chèn.
   * @param format - 入力の解釈を html または markdown に限定する。
   * Giới hạn cách diễn giải đầu vào ở html hoặc markdown.
   * @returns 挿入変更と損失診断、または失敗。
   * Thay đổi chèn và chẩn đoán tổn thất hoặc thất bại.
   * @example const result = editor.importContent('**Hello**', 'markdown'); if (!result.ok) throw new Error(result.error.code);
   */
  importContent(content: string, format: 'html' | 'markdown'): Result<Change | View> {
    const blocked = this.mutable(); if (blocked) return blocked;
    let temporary: CoreHandle | undefined;
    try {
      temporary = new CoreHandle(this.schemaJSON, format === 'html' ? content : '');
      if (format === 'markdown') temporary.setMarkdown(content);
      const imported: View = JSON.parse(temporary.getView());
      return this.insertDocument(imported.document, 'import', imported.diagnostics);
    } catch (error) { return failure(errorCode(error)); }
    finally { temporary?.destroy(); temporary?.free(); }
  }
  private insertDocument(document: readonly NodeRecord[], kind: Transaction['kind'], diagnostics: readonly Diagnostic[] = []): Result<Change | View> {
    const blocked = this.mutable(); if (blocked) return blocked;
    try {
      const context = this.context();
      if (context.selection.type === 'cells') {
        const clipboard = this.clipboards.find(clipboard => clipboard.accepts(context));
        if (!clipboard) return failure('INVALID_SELECTION');
        const operation = clipboard.paste(context, document, '');
        return operation.ok ? this.applyOperation(operation.value, kind, [...diagnostics, ...operation.diagnostics]) : operation;
      }
      return this.applyOperation(insertFragment(this.renderer, document, context.selection), kind, diagnostics);
    } catch (error) { return failure(errorCode(error)); }
  }
  /**
   * 出力形式を明示させ、変換による損失を診断として返す。
   * Yêu cầu nêu định dạng đầu ra và trả tổn thất chuyển đổi qua chẩn đoán.
   * @param format - 出力する html または markdown。
   * html hoặc markdown cần xuất.
   * @returns 出力文字列と診断、または読取失敗。
   * Chuỗi đầu ra cùng chẩn đoán hoặc thất bại đọc.
   * @example const result = editor.exportContent('markdown'); if (!result.ok) throw new Error(result.error.code); const text = result.value.content;
   */
  exportContent(format: 'html' | 'markdown'): Result<ExportContent> { return this.read(() => JSON.parse(format === 'html' ? this.core.getHTML() : this.core.getMarkdown())); }
  /**
   * core と UI の書込み可否を揃え、入力途中の切替を拒否する。
   * Đồng bộ khả năng ghi của core và UI, từ chối chuyển đổi giữa lúc nhập.
   * @param value - true なら文書変更を禁止する。
   * true để cấm thay đổi tài liệu.
   * @returns 成功、または BUSY や DESTROYED の失敗。
   * Thành công hoặc thất bại BUSY hay DESTROYED.
   * @example const result = editor.setReadOnly(true); if (!result.ok) throw new Error(result.error.code);
   */
  setReadOnly(value: boolean): Result<void> {
    if (this.status === 'destroyed') return failure('DESTROYED');
    if (this.status === 'composing' || this.status === 'rendering' || this.native) return failure('BUSY');
    this.core.setReadOnly(value); this.readOnly = value; this.updateUI(); this.emit('commandStateChange', { revision: this.view.revision }); return success(undefined);
  }
  /**
   * instance 単位で購読し、host の寿命に合わせて解除できるようにする。
   * Đăng ký theo instance để có thể hủy theo vòng đời host.
   * @param event - payload 型を決める event 名。
   * Tên event xác định kiểu payload.
   * @param listener - event を受け取る関数。
   * Hàm nhận event.
   * @returns 解除関数。destroy 後の購読は何も登録しない。
   * Hàm hủy đăng ký; đăng ký sau destroy không thêm gì.
   * @example const unsubscribe = editor.on('documentChange', change => { hostRevision = change.revision; }); unsubscribe();
   */
  on<K extends keyof EditorEvents>(event: K, listener: (value: EditorEvents[K]) => void): () => void {
    if (this.status === 'destroyed') return () => {};
    let entries = this.listeners.get(event); if (!entries) { entries = new Set(); this.listeners.set(event, entries); }
    entries.add(listener as (value: never) => void);
    return () => this.off(event, listener);
  }
  /**
   * 同じ listener の参照を外し、不要な host 参照を残さない。
   * Gỡ đúng tham chiếu listener để không giữ tham chiếu host không cần thiết.
   * @param event - 登録時の event 名。
   * Tên event đã đăng ký.
   * @param listener - 登録時と同じ関数参照。
   * Cùng tham chiếu hàm khi đăng ký.
   * @returns 値なし。未登録でも追加処理しない。
   * Không trả giá trị; không xử lý thêm nếu chưa đăng ký.
   * @example editor.off('documentChange', listener);
   */
  off<K extends keyof EditorEvents>(event: K, listener: (value: EditorEvents[K]) => void): void { this.listeners.get(event)?.delete(listener as (value: never) => void); }
  /**
   * 所有 listener・DOM・handle を解放し、二重 free を防ぐ。
   * Giải phóng listener, DOM và handle sở hữu để ngăn free hai lần.
   * @returns 値なし。元の子 DOM と class を復元する。
   * Không trả giá trị; phục hồi DOM con và class gốc.
   * @example editor.destroy();
   */
  destroy(): void {
    if (this.status === 'destroyed') return;
    this.status = 'destroyed'; this.deferred.length = 0; this.native = null;
    this.storedMarks = undefined;
    disposeAll([
      () => this.abort.abort(),
      () => { this.dialog?.remove(); this.dialog = undefined; this.dialogRefreshIds = undefined; },
      ...this.pluginCleanups.splice(0),
      () => this.toolbarLayout?.destroy(),
      () => this.renderer.destroy(),
      () => { this.commands.clear(); this.schemaJSON = ''; },
      () => this.core.destroy(),
      () => this.core.free(),
      () => this.owned.restore(),
      this.releaseMount,
      () => { this.emit('lifecycle', 'destroyed'); this.listeners.clear(); this.buttons.clear(); },
    ]);
  }
  /** CSS と所有権を確定してから plugin を呼び、再入時も古い lease を解放しない。
   * Chỉ gọi plugin sau khi chốt CSS và quyền sở hữu, không nhả lease cũ khi tái nhập.
   * @param options - mount と instance の設定。
   * Cấu hình mount và instance.
   * @returns CSS 準備済み editor、または初期化の失敗。
   * Editor có CSS sẵn sàng hoặc thất bại khởi tạo.
   * @example const result = await Editor.create({ element }); if (result.ok) result.value.destroy();
   */
  static async create(options: EditorOptions): Promise<Result<Editor>> {
    if (options.html !== undefined && options.snapshot !== undefined) return failure('INVALID_OPTIONS');
    if (options.signal?.aborted) return failure('ABORTED');
    if (!options.element.isConnected) return failure('MOUNT_NOT_CONNECTED');
    const release = acquireMount(options.element);
    if (!release) return failure('ALREADY_MOUNTED');
    let core: CoreHandle | undefined;
    let owned: ReturnType<typeof mountUI> | undefined;
    let editor: Editor | undefined;
    let ready = false;
    try {
      await abortable(loadWasm(options), options.signal);
      assertMountLive(options);
      core = createCore(options);
      owned = mountUI(options.element);
      editor = new Editor(core, options, core.getSchema(), owned, release);
      core = undefined;
      assertMountLive(options);
      await loadStylesheets(owned.root, [editor.stylesheets.ui, editor.stylesheets.content, ...(options.plugins ?? []).flatMap(plugin => plugin.stylesheets ?? [])], editor.abort.signal);
      assertMountLive(options);
      for (const plugin of editor.plugins) {
        const cleanup = plugin.setup?.(editor);
        if (cleanup) {
          if (editor.status === 'destroyed') cleanup(); else editor.pluginCleanups.push(cleanup);
        }
        if (options.signal?.aborted) throw new Error('ABORTED');
        if (editor.status === 'destroyed') throw new Error('DESTROYED');
        if (!options.element.isConnected) throw new Error('MOUNT_NOT_CONNECTED');
      }
      // plugin の補助 UI より下に statusbar を固定する。
      // Giữ thanh trạng thái ở dưới các phần giao diện phụ do plugin thêm vào.
      editor.ui.append(editor.statusbar);
      assertMountLive(options);
      if (editor.status === 'destroyed') throw new Error('DESTROYED');
      ready = true;
      return success(editor);
    } catch (error) { return failure(options.signal?.aborted ? 'ABORTED' : errorCode(error)); }
    finally {
      if (!ready) try {
        if (editor) editor.destroy();
        else disposeAll([() => core?.destroy(), () => core?.free(), () => owned?.restore(), release]);
      } catch (cleanup) { console.error('Wasm Editor cleanup failed', cleanup); }
    }
  }
}

/**
 * Wasm 準備と設定検証を終えてから DOM の所有を引き受ける。
 * Hoàn tất chuẩn bị Wasm và kiểm tra cấu hình trước khi nhận sở hữu DOM.
 * @param options - mount 先、初期内容、schema、plugin の設定。
 * Đích gắn, nội dung ban đầu, schema và cấu hình plugin.
 * @returns 初期化済み editor、または初期化失敗。
 * Editor đã khởi tạo hoặc thất bại khởi tạo.
 * @example const result = await createEditor({ element, html: '<p>Hello</p>' }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
 */
export async function createEditor(options: EditorOptions): Promise<Result<Editor>> {
  return Editor.create(options);
}
