import { createEditor } from '../../../browser/src/editor';
import type { EditorOptions, Plugin } from '../../../browser/src/api/types';
import { success } from '../../../browser/src/api/types';
import { defaultPlugins } from '../../../editor/src/default-plugins';
import { defaultToolbar } from '../../../editor/src/toolbar';
import { toolbarLayoutPlugin } from '../../../editor/src/toolbar-layout';
import { createDocumentsEditor } from '../../../examples/host-integration/src/documents';
import { createLanguageEditor } from '../../../examples/host-integration/src/language';
import { createMentionsEditor } from '../../../examples/host-integration/src/mentions';
import one from './one-row.json';
import two from './two-rows.json';
import three from './three-rows.json';

export async function mount(element: HTMLElement, count: 1 | 2 | 3, minimal = false) {
  const plugins = defaultPlugins();
  const rows = minimal ? [[['undo', 'redo', 'fullViewport', 'search']]] : (count === 1 ? one : count === 2 ? two : three).rows;
  const active = minimal ? plugins.filter(plugin => plugin.id === 'search') : plugins;
  return createEditor({ element, html: '<p>Alpha bravo</p>', plugins: [...active, toolbarLayoutPlugin(active, rows)], toolbar: minimal ? ['undo', 'redo', 'fullViewport'] : defaultToolbar });
}

export async function fallback(element: HTMLElement, toolbar?: EditorOptions['toolbar']) {
  return createEditor({ element, html: '<p>Alpha bravo</p>', plugins: defaultPlugins(), ...(toolbar !== undefined ? { toolbar } : {}) });
}

export async function mountPanels(element: HTMLElement, panels: { showOutline?: boolean; showDocumentMinimap?: boolean }, html: string) {
  const plugins = defaultPlugins();
  return createEditor({ element, html, label: 'Document editor', plugins: [...plugins, toolbarLayoutPlugin(plugins, undefined, panels)], toolbar: defaultToolbar });
}

export const filteredToolbar = defaultToolbar.filter(name => ['undo', 'fullViewport'].includes(name));

export async function wrappers(elements: HTMLElement[]) {
  return Promise.all([
    createDocumentsEditor({ element: elements[0]!, html: '<p>Original</p>' }, { convert: async () => success({ html: '<p>Imported</p>', assets: [] }) }),
    createLanguageEditor({ element: elements[1]!, html: '<p>wrng</p>' }, { check: async input => success({ revision: input.revision, annotations: [{ id: 'typo', range: 0, from: 0, to: 4, text: 'wrng', message: 'Spelling', kind: 'spelling', suggestions: ['wrong'] }] }) }),
    createMentionsEditor({ element: elements[2]!, html: '<p>Name</p>' }, { query: async () => success([{ id: 'person.1', label: 'Alice' }]) }),
  ]);
}

export function hostPlugin(): Plugin {
  return { id: 'search', setup(editor) {
    const node = editor.element.ownerDocument.createElement('button'); node.type = 'button'; node.textContent = 'Host search';
    node.addEventListener('click', () => { node.dataset.calls = String(Number(node.dataset.calls ?? 0) + 1); });
    const auxiliary = editor.element.ownerDocument.createElement('button'); auxiliary.type = 'button'; auxiliary.textContent = 'Host auxiliary';
    editor.toolbar.append(node, auxiliary);
    return () => { node.remove(); auxiliary.remove(); };
  } };
}
