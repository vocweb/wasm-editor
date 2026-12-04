import { createEditor, createContentView, assetManager, templates, languageTools } from '../../../editor/src/index';
import { createEditor as createBrowserEditor } from '../../../browser/src/editor';
import type { Editor } from '../../../browser/src/editor';
import type { EditorOptions, Plugin, Selection as ModelSelection } from '../../../browser/src/api/types';

export { createEditor, createBrowserEditor, createContentView };
export type { Editor, EditorOptions, Plugin };

export interface NativeRecord {
  instance: number;
  type: string;
  inputType: string | null;
  data: string | null;
  trusted: boolean;
  revision: number | null;
  focused: boolean;
  anchor: number | null;
  head: number | null;
  root: string;
  selection: ModelSelection | null;
  html: string | null;
}

const instances = document.querySelector<HTMLElement>('#instances')!;
const editors: Editor[] = [];
const logs: NativeRecord[] = [];
const readyTimes: number[] = [];
const wrappers: HTMLElement[] = [];
const originals: Node[] = [];

export async function mount(index: number, options: Partial<EditorOptions> = {}) {
  let wrapper = wrappers[index];
  if (!wrapper) {
    wrapper = document.createElement('section'); wrapper.dataset.instance = String(index);
    const element = document.createElement('div'); element.dataset.mount = '';
    const original = document.createElement('span'); original.textContent = `Original host ${index}`;
    originals[index] = original; element.append(original);
    const output = document.createElement('textarea'); output.dataset.output = ''; output.setAttribute('aria-label', `Export ${index}`);
    const save = document.createElement('button'); save.type = 'button'; save.dataset.export = ''; save.textContent = `Export ${index}`;
    save.addEventListener('click', () => {
      const result = editors[index]!.getHTML();
      if (!result.ok) throw new Error(result.error.code);
      output.value = result.value.content;
    });
    wrapper.append(element, save, output); wrappers[index] = wrapper; instances.append(wrapper);
  }
  const element = wrapper.querySelector<HTMLElement>('[data-mount]')!;
  const start = performance.now();
  const created = await createEditor({
    element,
    html: `<p id="shared">Instance ${index} 😀</p><p><strong>marked</strong><br>tail</p>`,
    label: `Document ${index}`,
    theme: index % 2 ? 'dark' : 'default',
    readOnly: index === 4,
    plugins: [assetManager({}), templates({ values: { name: `Person ${index}` } }), languageTools({ uiDirection: index % 2 ? 'rtl' : 'ltr' })],
    ...options,
  });
  if (!created.ok) throw new Error(created.error.code);
  const editor = created.value; editors[index] = editor; readyTimes[index] = performance.now() - start;
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input', 'focusin', 'focusout']) {
    editor.surface.addEventListener(type, event => {
      const state = editor.getSelection(), content = editor.getHTML();
      const root = editor.surface.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
      const selection = root.getSelection?.() ?? document.getSelection();
      logs.push({ instance: index, type, inputType: event instanceof InputEvent ? event.inputType : null, data: event instanceof InputEvent || event instanceof CompositionEvent ? event.data : null, trusted: event.isTrusted, revision: state.ok ? state.value.revision : null, focused: root.activeElement === editor.surface, anchor: selection?.anchorOffset ?? null, head: selection?.focusOffset ?? null, html: content.ok ? content.value.content : null, root: root instanceof ShadowRoot ? `shadow:${index}` : 'document', selection: state.ok ? state.value.selection : null });
      if (logs.length > 512) logs.splice(0, logs.length - 512);
    });
  }
  return editor;
}

const ready = Promise.all(Array.from({ length: 5 }, (_, index) => mount(index)));
window.sdkIsolation = { editors, wrappers, originals, logs, readyTimes, mount, ready, createEditor, createBrowserEditor, createContentView };

declare global {
  interface Window {
    sdkIsolation: {
      editors: Editor[];
      wrappers: HTMLElement[];
      originals: Node[];
      logs: NativeRecord[];
      readyTimes: number[];
      mount: typeof mount;
      ready: Promise<Editor[]>;
      createEditor: typeof createEditor;
      createBrowserEditor: typeof createBrowserEditor;
      createContentView: typeof createContentView;
    };
  }
}
