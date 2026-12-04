import type { Editor } from '../../../browser/src/editor';
import type { CommandOperation, EditorEvents, NodeRecord, Plugin, Selection, Transaction } from '../../../browser/src/api/types';
import { success } from '../../../browser/src/api/types';

interface SyntheticDocument {
  createElement(name: string): SyntheticElement;
  createElementNS(namespace: string, name: string): SyntheticElement;
}

class SyntheticElement {
  readonly content = { querySelectorAll: () => [] };
  readonly dataset: Record<string, string> = {};
  readonly children: SyntheticElement[] = [];
  private readonly attributes = new Map<string, string>();
  private parent: SyntheticElement | undefined;
  value = ''; max = 0; hidden = false; type = ''; textContent = ''; innerHTML = ''; className = '';
  readonly classList = {
    add: (...tokens: string[]) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...tokens])].join(' '); },
    contains: (token: string) => this.className.split(/\s+/).includes(token),
  };
  constructor(readonly ownerDocument: SyntheticDocument, readonly namespaceURI: string | null = null) {}
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  querySelector(selector: string): SyntheticElement | null {
    return selector === ':scope > .wasme-tool-label' ? this.children.find(child => child.classList.contains('wasme-tool-label')) ?? null : null;
  }
  append(...children: SyntheticElement[]): void {
    for (const child of children) { child.remove(); child.parent = this; this.children.push(child); }
  }
  replaceChildren(...children: SyntheticElement[]): void {
    for (const child of [...this.children]) child.remove();
    this.append(...children);
  }
  remove(): void {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = undefined;
  }
}
export function syntheticEditor(plugin: Plugin) {
  let revision = 0;
  const listeners = new Set<() => void>();
  const operations: CommandOperation[] = [], transactions: Transaction[] = [];
  const position = { path: [0, 0], offset: 0 };
  const selection: Selection = { type: 'text', anchor: position, head: position };
  const records: NodeRecord[] = [
    { kind: 'doc', attributes: { lang: 'vi' }, text: null, marks: [], children: 1 },
    { kind: 'paragraph', attributes: {}, text: null, marks: [], children: 1 },
    { kind: 'text', attributes: {}, text: 'wrng 😀', marks: [], children: 0 },
  ];
  const document: SyntheticDocument = {
    createElement: () => new SyntheticElement(document),
    createElementNS: namespace => new SyntheticElement(document, namespace),
  };
  const boundary = {
    element: { ownerDocument: document }, ui: new SyntheticElement(document), surface: new SyntheticElement(document), toolbar: new SyntheticElement(document),
    getSelection: () => success({ revision, selection }),
    getState: () => success(JSON.stringify({ document: records, revision: 0 })),
    getSchema: () => success({ policy: { image_origins: [], base_url: null } }),
    on(_event: keyof EditorEvents, listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    executeCommand(name: string) {
      const command = plugin.commands?.[name];
      if (!command) throw new Error('Unknown synthetic command');
      const result = command.execute({ schema: { nodes: { mention: { atom: true } } } } as unknown as Parameters<typeof command.execute>[0]);
      if (result.ok) operations.push(result.value);
      return result;
    },
    dispatch(transaction: Transaction) { transactions.push(transaction); return success(undefined); },
  };
  // この代役は callback 境界だけを調べ、Rust や DOM の実装証拠にしない。
  // Đối tượng thay thế chỉ kiểm ranh giới callback, không làm bằng chứng triển khai Rust hoặc DOM.
  const cleanup = plugin.setup?.(boundary as unknown as Editor);
  return { operations, transactions, records,
    change() { revision++; for (const listener of listeners) listener(); },
    selectionChange() { revision++; },
    destroy() { if (typeof cleanup === 'function') cleanup(); },
  };
}
export function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}
