import type { Editor } from '../../../browser/src/editor';
import { bindToolbarTooltip, setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog';
import { registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import type { View } from '../../../browser/src/api/types';
import { at, branch, headings, readTree, textContent } from './model';
import { nativeSelection, ownsFocus } from '../../../browser/src/dom-context';

export function mountDocument(editor: Editor): () => void {
  const document = editor.element.ownerDocument, lifetime = new AbortController(), initial = editor.getState();
  if (!initial.ok) return () => lifetime.abort();
  const snapshot: Pick<View, 'document'> = JSON.parse(initial.value);
  let root = readTree(snapshot.document), frame = 0, disposed = false, closeDialog: (() => void) | undefined;
  const outline = document.createElement('nav'); outline.className = 'wasme-outline'; outline.setAttribute('aria-label', 'Document outline');
  const heading = document.createElement('h2'); heading.textContent = 'Outline';
  const entries = document.createElement('ol'); outline.append(heading, entries); editor.ui.append(outline);
  const status = document.createElement('output'); status.setAttribute('aria-label', 'Document tools result'); editor.ui.append(status);
  const controls: Array<{ button: HTMLButtonElement; command: string; unregister: () => void }> = [];
  function renderOutline() {
    frame = 0; entries.replaceChildren();
    for (const entry of headings(root)) {
      const item = document.createElement('li'), button = document.createElement('button'); button.type = 'button'; button.textContent = entry.text || 'Untitled heading'; item.dataset.level = String(entry.level);
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => {
        const result = editor.executeCommand('navigateHeading', entry.path.join('/'));
        if (!result.ok) { status.textContent = result.error.message; return; }
        editor.surface.focus(); nativeSelection(editor.surface)?.anchorNode?.parentElement?.scrollIntoView({ block: 'nearest' });
      }); item.append(button); entries.append(item);
    }
  }
  const run = (command: string, value?: string) => { const result = editor.executeCommand(command, value); status.textContent = result.ok ? 'Applied.' : result.error.message; return result.ok; };
  function open(command: string, label: string) {
    if (closeDialog || disposed) return;
    const captured = editor.getSelection(); if (!captured.ok) return;
    const session = new AbortController();
    const selection = captured.value, dialog = document.createElement('dialog'), form = document.createElement('form'), inputLabel = document.createElement('label'), input = document.createElement('textarea'), error = document.createElement('p');
    dialog.className = 'wasme-dialog';
    const heading = document.createElement('h2'); heading.textContent = label;
    dialog.setAttribute('aria-label', label); inputLabel.textContent = label; input.setAttribute('aria-label', label); inputLabel.append(input); error.setAttribute('role', 'alert');
    if (command === 'documentTitle') input.value = root.children[0]?.record.kind === 'document_title' ? textContent(root.children[0]) : '';
    if (command === 'editFootnote' && selection.selection.type === 'text') {
      const path = [...selection.selection.head.path];
      while (path.length) {
        const node = at(root, path);
        if (node.record.kind === 'footnote_definition') { input.value = textContent(node); break; }
        if (node.record.kind === 'footnote_ref') { const definition = root.children.find(child => child.record.attributes.id === node.record.attributes.reference); if (definition) input.value = textContent(definition); break; }
        path.pop();
      }
    }
    const cancel = document.createElement('button'), apply = document.createElement('button'); cancel.type = 'button'; setToolbarControl(cancel, 'cancel', 'Cancel', true); apply.type = 'submit'; setToolbarControl(apply, 'apply', 'Apply', true); apply.classList.add('wasme-primary-action');
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions'; actions.append(cancel, apply);
    const close = () => {
      const restoreFocus = !disposed && ownsFocus(dialog);
      const selected = editor.getSelection();
      session.abort(); dialog.close(); dialog.remove(); closeDialog = undefined;
      if (restoreFocus) {
        editor.surface.focus();
        const current = editor.getSelection();
        if (selected.ok && current.ok) editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: selected.value.selection });
      }
    };
    cancel.addEventListener('click', close, { signal: session.signal }); dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: session.signal });
    form.addEventListener('submit', event => {
      event.preventDefault(); const current = editor.getSelection();
      if (!current.ok || current.value.revision !== selection.revision) { error.textContent = 'The document changed. Cancel and open this tool again.'; return; }
      const restored = editor.dispatch({ version: 1, revision: selection.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: selection.selection });
      if (!restored.ok) { error.textContent = restored.error.message; return; }
      if (run(command, input.value)) close(); else error.textContent = status.textContent;
    }, { signal: session.signal });
    form.append(heading, inputLabel, error, actions); dialog.append(form); editor.ui.append(dialog); closeDialog = close; bindToolbarTooltip(dialog, session.signal); dialog.showModal(); input.focus();
  }
  for (const [index, [command, label, input]] of ([['documentTitle', 'Document title', true], ['insertTOC', 'Insert table of contents', false], ['updateTOC', 'Update table of contents', false], ['insertFootnote', 'Insert footnote', true], ['editFootnote', 'Edit footnote', true], ['removeFootnote', 'Remove footnote', false]] as const).entries()) {
    const button = document.createElement('button'); button.type = 'button'; setToolbarControl(button, command, label);
    if (!controls.length) button.classList.add('wasme-toolbar-group-start');
    if (input) button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('mousedown', event => event.preventDefault(), { signal: lifetime.signal }); button.addEventListener('click', () => { if (input) open(command, label); else run(command); }, { signal: lifetime.signal });
    controls.push({ button, command, unregister: registerToolbarControl(editor, toolbarControls.document[index]!, button) });
  }
  const updateControls = () => { for (const { button, command } of controls) { const state = editor.getCommandState(command); button.disabled = !state.ok || !state.value.enabled; } };
  const offState = editor.on('commandStateChange', updateControls);
  const offDocument = editor.on('documentChange', change => {
    let outlineChanged = false;
    for (const delta of change.deltas) {
      if (delta.type === 'selection') continue;
      const node = at(root, delta.path);
      if (delta.type === 'text') {
        node.record = { ...node.record, text: (node.record.text ?? '').slice(0, delta.from) + delta.insert + (node.record.text ?? '').slice(delta.to) };
        for (let size = delta.path.length; size > 0; size--) { const ancestor = at(root, delta.path.slice(0, size)); if (/^(?:heading[1-6]|document_title)$/.test(ancestor.record.kind)) outlineChanged = true; }
      } else if (delta.type === 'attributes') node.record = { ...node.record, attributes: delta.attributes };
      else if (delta.type === 'marks') node.record = { ...node.record, marks: delta.marks };
      else {
        const count = delta.insert.reduce((total, record) => total + 1 - record.children, 0), incoming = readTree([{ ...branch('doc', []).record, children: count }, ...delta.insert]);
        node.children.splice(delta.from, delta.to - delta.from, ...incoming.children); outlineChanged = true;
      }
    }
    if (!change.deltas.length) {
      const current = editor.getState(); if (!current.ok) return;
      const snapshot: Pick<View, 'document'> = JSON.parse(current.value); root = readTree(snapshot.document); outlineChanged = true;
    }
    if (outlineChanged && !frame) frame = requestAnimationFrame(renderOutline);
  });
  renderOutline(); updateControls();
  return () => { disposed = true; if (frame) cancelAnimationFrame(frame); closeDialog?.(); lifetime.abort(); offDocument(); offState(); for (const { button, unregister } of controls) { unregister(); button.remove(); } outline.remove(); status.remove(); };
}
