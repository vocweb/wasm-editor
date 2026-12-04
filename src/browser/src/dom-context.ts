// Shadow 境界の内側を読み、別 instance の focus と選択を変更しない。
// Đọc bên trong ranh giới Shadow để không thay focus và vùng chọn của instance khác.
export function deepActiveElement(root: Document | ShadowRoot): Element | null {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

export function ownsFocus(element: HTMLElement): boolean {
  const active = deepActiveElement(element.getRootNode() as Document | ShadowRoot);
  return active === element || !!active && element.contains(active);
}

export function nativeSelection(element: HTMLElement): globalThis.Selection | null {
  const root = element.getRootNode() as Document | (ShadowRoot & { getSelection?: () => globalThis.Selection | null });
  return ('getSelection' in root ? root.getSelection?.() : null) ?? element.ownerDocument.getSelection();
}

export function selectionEndpoints(element: HTMLElement): { anchorNode: Node; anchorOffset: number; focusNode: Node; focusOffset: number } | null {
  const selection = nativeSelection(element);
  if (!selection) return null;
  const root = element.getRootNode();
  const composed = (selection as globalThis.Selection & { getComposedRanges?: (options: { shadowRoots: ShadowRoot[] }) => StaticRange[] }).getComposedRanges;
  // canonical anchor は mark 境界の反対側へ寄るため、元の composed endpoint を優先する。
  // Ưu tiên endpoint composed gốc vì anchor canonical có thể lệch sang phía bên kia của biên mark.
  const range = root instanceof ShadowRoot && composed ? composed.call(selection, { shadowRoots: [root] })[0] : undefined;
  if (range && element.contains(range.startContainer) && element.contains(range.endContainer)) {
    const backward = selection.direction === 'backward';
    return backward
      ? { anchorNode: range.endContainer, anchorOffset: range.endOffset, focusNode: range.startContainer, focusOffset: range.startOffset }
      : { anchorNode: range.startContainer, anchorOffset: range.startOffset, focusNode: range.endContainer, focusOffset: range.endOffset };
  }
  return selection.anchorNode && selection.focusNode && element.contains(selection.anchorNode) && element.contains(selection.focusNode)
    ? { anchorNode: selection.anchorNode, anchorOffset: selection.anchorOffset, focusNode: selection.focusNode, focusOffset: selection.focusOffset }
    : null;
}

export function mountUI(element: HTMLElement, viewer = false): { host: HTMLElement; root: ShadowRoot; ui: HTMLDivElement; restore(): void } {
  const parent = element.shadowRoot ?? element;
  const original = parent === element ? Array.from(element.childNodes) : undefined;
  const host = element.ownerDocument.createElement('div');
  host.className = 'wasme-host';
  const root = host.attachShadow({ mode: 'open' });
  const ui = element.ownerDocument.createElement('div');
  ui.className = viewer ? 'wasme-editor wasme-viewer' : 'wasme-editor';
  root.append(ui);
  if (original) element.replaceChildren(host); else parent.append(host);
  let restored = false;
  return { host, root, ui, restore() {
    if (restored) return;
    restored = true;
    host.remove();
    if (original) element.replaceChildren(...original);
  } };
}

export function disposeAll(actions: readonly (() => void)[]): void {
  let first: unknown;
  for (const action of actions) try { action(); } catch (error) { if (first === undefined) first = error; else console.error('Wasm Editor cleanup failed', error); }
  if (first !== undefined) throw first;
}

let uiId = 0;
export function uniqueUIId(root: Document | ShadowRoot, prefix: string, suffixes: readonly string[] = ['']): string {
  let id: string;
  do { id = `wasme-${prefix}-${++uiId}`; } while (suffixes.some(suffix => root.querySelector(`[id="${id + suffix}"]`)));
  return id;
}

// scroll は Shadow 境界を越えないため、外側の app root も同じ寿命で購読する。
// Scroll không vượt ranh giới Shadow nên đăng ký cả root app bên ngoài theo cùng vòng đời.
export function bindScrollRoots(element: HTMLElement, listener: EventListener, signal: AbortSignal, seen = new WeakSet<EventTarget>()): void {
  let node: Node = element;
  for (;;) {
    const root = node.getRootNode();
    if (!seen.has(root)) { seen.add(root); root.addEventListener('scroll', listener, { capture: true, signal }); }
    if (!(root instanceof ShadowRoot)) break;
    node = root.host;
  }
}
