import type { Editor } from '../../../browser/src/editor';
import { bindToolbarTooltip, setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog';
import { focusToolbarOpener, registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import type { SearchQuery } from './matches';
import { ownsFocus } from '../../../browser/src/dom-context';

export function mountSearch(editor: Editor, configure: (query: SearchQuery) => void): () => void {
  const document = editor.element.ownerDocument;
  const lifetime = new AbortController();
  const opener = document.createElement('button');
  opener.type = 'button'; setToolbarControl(opener, 'search', 'Search'); opener.classList.add('wasme-toolbar-group-start'); opener.setAttribute('aria-haspopup', 'dialog');
  let closeActive: (() => void) | undefined;
  let disposed = false;
  opener.addEventListener('mousedown', event => event.preventDefault(), { signal: lifetime.signal });
  opener.addEventListener('click', () => {
    if (closeActive || disposed || !editor.getSelection().ok) return;
    const session = new AbortController();
    const dialog = document.createElement('dialog'); dialog.className = 'wasme-dialog'; dialog.setAttribute('aria-label', 'Search and replace');
    const heading = document.createElement('h2'); heading.textContent = 'Search and replace';
    const form = document.createElement('form');
    const field = (labelText: string, type: string): HTMLInputElement => {
      const label = document.createElement('label'); label.textContent = labelText;
      const input = document.createElement('input'); input.type = type; input.setAttribute('aria-label', labelText);
      label.append(input); form.append(label); return input;
    };
    const text = field('Find text', 'search');
    const replacement = field('Replacement text', 'text');
    const matchCase = field('Match case', 'checkbox');
    const wholeWord = field('Whole word', 'checkbox');
    const status = document.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const error = document.createElement('p'); error.setAttribute('role', 'alert');
    const actions = document.createElement('div'); actions.className = 'wasme-dialog-actions';
    const button = (semanticName: string, label: string, action: () => void): HTMLButtonElement => {
      const control = document.createElement('button'); control.type = 'button'; setToolbarControl(control, semanticName, label, true);
      control.addEventListener('click', action, { signal: session.signal }); actions.append(control); return control;
    };
    const request = (): SearchQuery => ({ text: text.value, replacement: replacement.value, matchCase: matchCase.checked, wholeWord: wholeWord.checked });
    function refresh(): void {
      const nextState = editor.getCommandState('findNext');
      const replaceState = editor.getCommandState('replaceMatch');
      const allState = editor.getCommandState('replaceAll');
      const result = nextState.ok && nextState.value.value ? JSON.parse(nextState.value.value) as { total: number; current: number; writable: number } : { total: 0, current: 0, writable: 0 };
      status.textContent = !text.value ? 'Enter text to search.' : result.total ? `${result.current ? `Match ${result.current} of ${result.total}` : `${result.total} matches`}. ${result.total - result.writable} protected.` : 'No matches found.';
      next.disabled = previous.disabled = !nextState.ok || !nextState.value.enabled || result.total === 0;
      replace.disabled = !replaceState.ok || !replaceState.value.enabled;
      all.disabled = !allState.ok || !allState.value.enabled;
      replacement.disabled = editor.surface.getAttribute('aria-readonly') === 'true';
    }
    function run(command: string): void {
      error.textContent = '';
      const result = editor.executeCommand(command, JSON.stringify(request()));
      if (!result.ok) error.textContent = `${result.error.code}: ${result.error.message}`;
      else if (result.diagnostics.length) error.textContent = result.diagnostics.map(item => item.message).join(' ');
      refresh();
    }
    const previous = button('findPrevious', 'Previous match', () => run('findPrevious'));
    const next = button('findNext', 'Next match', () => run('findNext'));
    const replace = button('replaceMatch', 'Replace match', () => run('replaceMatch'));
    const all = button('replaceAll', 'Replace all', () => run('replaceAll'));
    all.classList.add('wasme-primary-action');
    function close(): void {
      const restoreFocus = !disposed && ownsFocus(dialog);
      session.abort(); unsubscribeState(); unsubscribeSelection();
      dialog.close(); dialog.remove(); closeActive = undefined;
      if (restoreFocus) focusToolbarOpener(editor, opener);
    }
    button('close', 'Close search', close);
    const unsubscribeState = editor.on('commandStateChange', refresh);
    const unsubscribeSelection = editor.on('selectionChange', refresh);
    closeActive = close;
    form.addEventListener('input', () => { configure(request()); error.textContent = ''; refresh(); }, { signal: session.signal });
    form.addEventListener('submit', event => { event.preventDefault(); if (!next.disabled) run('findNext'); }, { signal: session.signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: session.signal });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target === text) {
        event.preventDefault();
        if (event.shiftKey ? !previous.disabled : !next.disabled) run(event.shiftKey ? 'findPrevious' : 'findNext');
      }
    }, { signal: session.signal });
    dialog.append(heading, form, status, error, actions); editor.ui.append(dialog);
    bindToolbarTooltip(dialog, session.signal);
    configure(request()); refresh(); dialog.showModal(); text.focus();
  }, { signal: lifetime.signal });
  const unregister = registerToolbarControl(editor, toolbarControls.search[0], opener);
  const unsubscribe = editor.on('commandStateChange', () => { opener.disabled = !editor.getSelection().ok; });
  return () => { disposed = true; closeActive?.(); lifetime.abort(); unsubscribe(); unregister(); opener.remove(); };
}
