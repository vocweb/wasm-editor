import type { Editor } from '../../../browser/src/editor';
import { bindToolbarTooltip, setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog';
import { registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import { ownsFocus } from '../../../browser/src/dom-context';

interface Character { readonly name: string; readonly value: string }
interface PaletteCommand { readonly name: string; readonly label: string }
export function mountWriting(editor: Editor, characters: readonly Character[], palette: readonly PaletteCommand[]): () => void {
  const document = editor.element.ownerDocument, lifetime = new AbortController();
  let active: (() => void) | undefined, disposed = false;
  const report = document.createElement('output'); report.className = 'wasme-writing-status'; report.setAttribute('aria-label', 'Writing tool result');
  editor.ui.append(report);
  const controls: Array<{ element: HTMLButtonElement; unregister: () => void }> = [];
  const button = (name: typeof toolbarControls.writing[number], label: string, run: () => void) => {
    const element = document.createElement('button'); element.type = 'button'; setToolbarControl(element, name, label); element.setAttribute('aria-haspopup', 'dialog');
    if (!controls.length) element.classList.add('wasme-toolbar-group-start');
    element.addEventListener('mousedown', event => event.preventDefault(), { signal: lifetime.signal });
    element.addEventListener('click', run, { signal: lifetime.signal }); controls.push({ element, unregister: registerToolbarControl(editor, name, element) }); return element;
  };
  function dialog(title: string) {
    if (active || disposed) return null;
    const captured = editor.getSelection(); if (!captured.ok) return null;
    const selection = captured.value, session = new AbortController();
    const element = document.createElement('dialog'); element.className = 'wasme-dialog'; element.setAttribute('aria-label', title);
    const heading = document.createElement('h2'); heading.textContent = title;
    const form = document.createElement('form'), error = document.createElement('p'); error.setAttribute('role', 'alert');
    const cancel = document.createElement('button'); cancel.type = 'button'; setToolbarControl(cancel, 'cancel', 'Cancel', true);
    let stale = false, closed = false;
    const unsubscribe = editor.on('documentChange', () => { stale = true; });
    const close = () => {
      if (closed) return; const restoreFocus = !disposed && ownsFocus(element); closed = true; session.abort(); unsubscribe(); element.close(); element.remove(); active = undefined;
      if (restoreFocus) { editor.surface.focus(); const current = editor.getSelection(); if (!stale && current.ok && current.value.revision === selection.revision) editor.dispatch({ version: 1, revision: selection.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: selection.selection }); }
    };
    const run = (name: string, value: string): boolean => {
      const current = editor.getSelection();
      if (stale || !current.ok || current.value.revision !== selection.revision) { error.textContent = 'The document changed. Cancel and open this tool again.'; return false; }
      const restored = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: selection.selection });
      if (!restored.ok) { error.textContent = restored.error.message; return false; }
      const result = editor.executeCommand(name, value);
      if (!result.ok) { error.textContent = result.error.message; return false; }
      report.textContent = result.diagnostics.length ? result.diagnostics.map(item => `${item.code}: ${item.message}`).join('\n') : 'Applied.';
      close(); return true;
    };
    cancel.addEventListener('click', close, { signal: session.signal });
    element.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: session.signal });
    form.addEventListener('submit', event => event.preventDefault(), { signal: session.signal });
    form.append(heading, error); element.append(form); editor.ui.append(element); active = close;
    return { element, form, error, cancel, run, signal: session.signal, show: (focus: HTMLElement) => { bindToolbarTooltip(element, session.signal); element.showModal(); focus.focus(); } };
  }
  const source = button(toolbarControls.writing[0], 'HTML source', () => {
    const content = editor.getHTML(); if (!content.ok) return;
    const view = dialog('HTML source'); if (!view) return;
    view.element.classList.add('wasme-source-dialog');
    const label = document.createElement('label'); label.textContent = 'Filtered HTML fragment';
    const textarea = document.createElement('textarea'); textarea.setAttribute('aria-label', 'Filtered HTML fragment'); textarea.rows = 12; textarea.value = content.value.content;
    label.append(textarea); view.form.append(label);
    const apply = document.createElement('button'); apply.type = 'button'; setToolbarControl(apply, 'sourceEdit', 'Apply source', true); apply.classList.add('wasme-primary-action');
    const state = editor.getCommandState('sourceEdit'); apply.disabled = !state.ok || !state.value.enabled; textarea.readOnly = apply.disabled;
    apply.addEventListener('click', () => view.run('sourceEdit', textarea.value), { signal: view.signal });
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions'; actions.append(view.cancel, apply);
    view.form.append(actions); view.show(textarea);
  });
  const special = button(toolbarControls.writing[1], 'Special characters', () => {
    const view = dialog('Special characters and emoji'); if (!view) return;
    const label = document.createElement('label'); label.textContent = 'Character';
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Character');
    for (const entry of characters) { const option = document.createElement('option'); option.value = entry.value; option.textContent = `${entry.name} ${entry.value}`; select.append(option); }
    label.append(select);
    const insert = document.createElement('button'); insert.type = 'button'; setToolbarControl(insert, 'insertCharacter', 'Insert character', true); insert.classList.add('wasme-primary-action');
    insert.addEventListener('click', () => view.run('insertCharacter', select.value), { signal: view.signal });
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions'; actions.append(view.cancel, insert);
    view.form.append(label, actions); view.show(select);
  });
  const openPalette = () => {
    const view = dialog('Commands'); if (!view) return;
    const label = document.createElement('label'); label.textContent = 'Find a command';
    const input = document.createElement('input'); input.type = 'search'; input.setAttribute('aria-label', 'Find a command'); label.append(input);
    const list = document.createElement('div'); list.className = 'wasme-command-list'; list.setAttribute('role', 'group'); list.setAttribute('aria-label', 'Commands');
    const entries: Array<{ command: PaletteCommand; button: HTMLButtonElement }> = [];
    for (const command of palette) {
      const choice = document.createElement('button'); choice.type = 'button'; setToolbarControl(choice, command.name, command.label, true);
      const state = editor.getCommandState(command.name); choice.disabled = !state.ok || !state.value.enabled;
      choice.addEventListener('click', () => view.run('slashCommand', command.name), { signal: view.signal }); list.append(choice); entries.push({ command, button: choice });
    }
    input.addEventListener('input', () => { for (const entry of entries) entry.button.hidden = !entry.command.label.toLowerCase().includes(input.value.toLowerCase()); }, { signal: view.signal });
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions'; actions.append(view.cancel);
    view.form.append(label, list, actions); view.show(input);
  };
  const commands = button(toolbarControls.writing[2], 'Commands', openPalette);
  let pending = 0;
  const unsubscribe = editor.on('documentChange', change => {
    const token = ++pending;
    if (change.source !== 'typing' || !change.deltas.some(delta => delta.type === 'text' && delta.insert === '/')) return;
    queueMicrotask(() => {
      if (disposed || token !== pending || active) return;
      const state = editor.getCommandState('slashCommand');
      if (state.ok && state.value.enabled && state.value.value === '/') openPalette();
    });
  });
  const update = () => {
    for (const [control, name] of [[special, 'insertCharacter'], [commands, 'slashCommand']] as const) { const state = editor.getCommandState(name); control.disabled = !state.ok || !state.value.enabled; }
  };
  const unsubscribeState = editor.on('commandStateChange', update); update();
  source.disabled = false;
  return () => { disposed = true; pending++; active?.(); unsubscribe(); unsubscribeState(); lifetime.abort(); for (const { element, unregister } of controls) { unregister(); element.remove(); } report.remove(); };
}
