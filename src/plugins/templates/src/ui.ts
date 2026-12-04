import type { Editor } from '../../../browser/src/editor';
import { bindToolbarTooltip, setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog';
import { focusToolbarOpener, registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import type { Result } from '../../../browser/src/api/types';
import { createContentView, type ContentView } from '../../../browser/src/content-view';
import { exportResolved, previewMergeFields, type StaticTemplate } from './index';
import { ownsFocus } from '../../../browser/src/dom-context';

/**
 * editor/catalog/initialValues を公開 API の dialog に結び、解除関数を返す。例: const cleanup = mountTemplates(editor, [])。
 * Nối editor/catalog/initialValues với dialog qua API công khai, trả hàm giải phóng. Ví dụ: const cleanup = mountTemplates(editor, []).
 */
export function mountTemplates(editor: Editor, catalog: readonly StaticTemplate[], initialValues?: Readonly<Record<string, string>>): () => void {
  const document = editor.element.ownerDocument;
  const lifetime = new AbortController();
  const opener = document.createElement('button'); opener.type = 'button'; setToolbarControl(opener, 'templates', 'Templates and fields'); opener.classList.add('wasme-toolbar-group-start'); opener.setAttribute('aria-haspopup', 'dialog');
  let closeActive: (() => void) | undefined;
  let disposed = false;
  opener.addEventListener('mousedown', event => event.preventDefault(), { signal: lifetime.signal });
  opener.addEventListener('click', () => {
    if (closeActive || disposed) return;
    let captured = editor.getSelection(); if (!captured.ok) return;
    const session = new AbortController();
    let viewer: ContentView | undefined; let projection = 0;
    let projectionAbort: AbortController | undefined;
    session.signal.addEventListener('abort', () => projectionAbort?.abort(), { once: true });
    const dialog = document.createElement('dialog'); dialog.className = 'wasme-dialog wasme-template-dialog'; dialog.setAttribute('aria-label', 'Templates and merge fields');
    const heading = document.createElement('h2'); heading.textContent = 'Templates and merge fields';
    const status = document.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const error = document.createElement('p'); error.setAttribute('role', 'alert');
    const controls = document.createElement('div'); controls.className = 'wasme-dialog-fields';
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions';
    const selectLabel = document.createElement('label'); selectLabel.textContent = 'Template';
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Template');
    for (const template of catalog) { const option = document.createElement('option'); option.value = template.id; option.textContent = template.title; select.append(option); }
    selectLabel.append(select); controls.append(selectLabel);
    const keyLabel = document.createElement('label'); keyLabel.textContent = 'Merge field key';
    const key = document.createElement('input'); key.setAttribute('aria-label', 'Merge field key'); keyLabel.append(key); controls.append(keyLabel);
    const valuesLabel = document.createElement('label'); valuesLabel.textContent = 'Merge values JSON';
    const values = document.createElement('textarea'); values.setAttribute('aria-label', 'Merge values JSON'); values.value = JSON.stringify(initialValues ?? {}, null, 2); valuesLabel.append(values);
    const explanation = document.createElement('p'); explanation.textContent = 'Values are plain text. Preview never changes the document or activates media. Missing values remain visible and block resolved export.';
    const outputLabel = document.createElement('label'); outputLabel.textContent = 'Resolved HTML preview';
    const output = document.createElement('textarea'); output.readOnly = true; output.rows = 8; output.setAttribute('aria-label', 'Resolved HTML preview'); outputLabel.append(output);
    const preview = document.createElement('div'); preview.setAttribute('aria-label', 'Sample data preview');
    const report = (result: Result<unknown>) => {
      error.textContent = result.ok ? '' : `${result.error.code}: ${result.error.message}`;
      status.textContent = result.diagnostics.map(item => `${item.code}: ${item.message}`).join('\n') || (result.ok ? 'Completed.' : '');
    };
    const button = (semanticName: string, label: string, action: () => void): HTMLButtonElement => {
      const control = document.createElement('button'); control.type = 'button'; setToolbarControl(control, semanticName, label, true); control.addEventListener('click', action, { signal: session.signal }); actions.append(control); return control;
    };
    const insert = (command: string, value: string) => {
      const current = editor.getSelection();
      if (!current.ok) { report(current); return; }
      if (!captured.ok || captured.value.revision !== current.value.revision) { error.textContent = 'STALE_REVISION: Close and reopen this dialog before inserting.'; return; }
      const restored = editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: captured.value.selection });
      if (!restored.ok) { report(restored); return; }
      captured = editor.getSelection();
      const result = editor.executeCommand(command, value); report(result); if (result.ok) captured = editor.getSelection();
    };
    const templateInsert = button('insertTemplate', 'Insert template', () => insert('insertTemplate', select.value));
    templateInsert.classList.add('wasme-primary-action');
    const fieldInsert = button('insertMergeField', 'Insert merge field', () => insert('insertMergeField', key.value));
    const fill = button('fillMergeFields', 'Apply field values', () => { const result = editor.executeCommand('fillMergeFields', values.value); report(result); if (result.ok) captured = editor.getSelection(); });
    const project = async (resolved: boolean) => {
      let data: Readonly<Record<string, string>>;
      try { data = JSON.parse(values.value) as Readonly<Record<string, string>>; } catch { error.textContent = 'INVALID_MERGE_VALUES: Enter a JSON object containing plain text values.'; return; }
      const result = resolved ? exportResolved(editor, data) : previewMergeFields(editor, data);
      report(result); output.value = result.ok ? result.value.content : '';
      if (result.ok && resolved) { output.focus(); output.select(); }
      if (!result.ok || resolved) return;
      const schema = editor.getSchema(); if (!schema.ok) { report(schema); return; }
      projectionAbort?.abort(); projectionAbort = new AbortController();
      viewer?.destroy(); viewer = undefined; const token = ++projection;
      const target = document.createElement('div'); preview.replaceChildren(target);
      const rendered = await createContentView({ element: target, html: result.value.content, schema: JSON.stringify(schema.value), stylesheets: editor.stylesheets, signal: projectionAbort.signal, label: 'Sample data preview' });
      if (token !== projection || session.signal.aborted) { if (rendered.ok) rendered.value.destroy(); return; }
      if (!rendered.ok) { report(rendered); return; }
      viewer = rendered.value;
      status.textContent = [...result.diagnostics, ...rendered.diagnostics].map(item => `${item.code}: ${item.message}`).join('\n') || 'Sample data preview ready.';
      if (Object.entries(schema.value.nodes).some(([kind, spec]) => spec.atom && !['atom', 'merge_field', 'hard_break', 'horizontal_rule', 'image', 'media'].includes(kind) && result.value.content.includes(`data-node-type="${kind}"`))) status.textContent += '\nPREVIEW_CUSTOM_RENDERER_UNAVAILABLE: Custom node views are not activated in this safe preview.';
    };
    button('previewValues', 'Preview values', () => { void project(false); }); button('exportHTML', 'Export resolved HTML', () => { void project(true); });
    const refresh = () => {
      const templateState = editor.getCommandState('insertTemplate'), fieldState = editor.getCommandState('insertMergeField'), fillState = editor.getCommandState('fillMergeFields');
      templateInsert.disabled = !catalog.length || !templateState.ok || !templateState.value.enabled;
      fieldInsert.disabled = !fieldState.ok || !fieldState.value.enabled;
      fill.disabled = !fillState.ok || !fillState.value.enabled;
    };
    const unsubscribe = editor.on('commandStateChange', refresh);
    const close = () => { const restoreFocus = !disposed && ownsFocus(dialog); projection++; session.abort(); viewer?.destroy(); viewer = undefined; unsubscribe(); dialog.close(); dialog.remove(); closeActive = undefined; if (restoreFocus) focusToolbarOpener(editor, opener); };
    button('close', 'Close', close); closeActive = close;
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: session.signal });
    dialog.append(heading, explanation, controls, valuesLabel, status, error, preview, outputLabel, actions);
    bindToolbarTooltip(dialog, session.signal);
    editor.ui.append(dialog); refresh(); dialog.showModal(); (catalog.length ? select : key).focus();
  }, { signal: lifetime.signal });
  const unregister = registerToolbarControl(editor, toolbarControls.templates[0], opener);
  return () => { disposed = true; lifetime.abort(); closeActive?.(); unregister(); opener.remove(); };
}
