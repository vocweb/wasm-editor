import type { Attributes, Change, HtmlRule, Mark, NodeRecord, NodeView, Plugin, Position, Schema, Selection, View } from '../api/types';
import { cellRange, tableGrid, type TableGrid } from '../api/table';

export interface Rendered { record: NodeRecord; children: Rendered[]; readonly outer: HTMLElement; readonly content: HTMLElement; readonly text: Text | null; path: number[] }
export interface RenderRange { readonly parentPath: readonly number[]; readonly from: number; readonly to: number; readonly left: ChildNode | null; readonly right: ChildNode | null }
const attributes: Readonly<Record<string, string>> = { reference: 'data-reference', protected: 'data-protected', checked: 'data-checked', language: 'data-language', style_name: 'data-style', multilevel: 'data-multilevel', asset_id: 'data-asset-id', media_src: 'data-media-src', media_type: 'data-media-type', provider: 'data-provider', merge_key: 'data-merge-key', merge_value: 'data-merge-value', fillable: 'data-fillable', mention_id: 'data-mention-id', mention_label: 'data-mention-label', footnote_number: 'data-footnote-number' };
const voidTags: Readonly<Record<string, true>> = { br: true, hr: true, img: true };

// Rust の検証済み DTO だけを DOM API で描画し、文字列を実行構文として扱わない。
// Chỉ render DTO đã kiểm của Rust bằng DOM API để không coi chuỗi là cú pháp thực thi.
export class Renderer {
  root: Rendered;
  private readonly mapped = new WeakMap<Node, Rendered>();
  private readonly codeDirty = new Set<Rendered>();
  private readonly codeGeneration = new WeakMap<Rendered, number>();
  private readOnly = false;
  private cellSelection: Extract<Selection, { type: 'cells' }> | undefined;
  private readonly selectedCells = new Set<HTMLElement>();
  private readonly tableGrids = new WeakMap<Rendered, TableGrid>();
  private readonly nodeCleanups = new Map<Rendered, () => void>();
  private readonly nodeViews: Readonly<Record<string, NodeView>>;
  constructor(readonly element: HTMLElement, readonly schema: Schema, view: View, readonly editable: boolean, plugins: readonly Plugin[] = []) {
    const nodeViews: Record<string, NodeView> = Object.create(null);
    for (const plugin of plugins) for (const [kind, render] of Object.entries(plugin.nodeViews ?? {})) {
      if (!schema.nodes[kind]) continue;
      if (nodeViews[kind] || !schema.nodes[kind]!.atom) throw new Error('INVALID_PLUGIN');
      nodeViews[kind] = render;
    }
    this.nodeViews = nodeViews;
    this.readOnly = !editable;
    this.root = this.forest(view.document, [])[0]!;
    if (!this.root || this.root.record.kind !== schema.root) throw new Error('INVALID_VIEW');
    element.replaceChildren(this.root.outer);
  }
  setReadOnly(value: boolean): void {
    if (this.readOnly === value) return;
    this.readOnly = value;
    for (const checkbox of this.element.querySelectorAll<HTMLInputElement>('input[data-we-task]')) checkbox.disabled = value;
  }
  fromDOM(node: Node): Rendered | null {
    if (!this.element.contains(node)) return null;
    let current: Node | null = node;
    while (current && !this.mapped.has(current)) current = current.parentNode;
    return current ? this.mapped.get(current) ?? null : null;
  }
  grid(path: readonly number[]): TableGrid {
    const table = this.at(path);
    let grid = this.tableGrids.get(table);
    if (!grid) {
      grid = tableGrid({ schema: this.schema, nodeAt: path => this.at(path).record, childrenAt: path => this.at(path).children.map(child => child.record) }, path);
      this.tableGrids.set(table, grid);
    }
    return grid;
  }
  private invalidateTable(node: Rendered): void {
    while (node.path.length && this.schema.nodes[node.record.kind]?.role !== 'table') node = this.at(node.path.slice(0, -1));
    this.tableGrids.delete(node);
  }
  clearCellSelection(): void {
    this.cellSelection = undefined;
    for (const element of this.selectedCells) delete element.dataset.weCellSelected;
    this.selectedCells.clear();
    this.element.removeAttribute('aria-description');
  }
  private applyRule(element: HTMLElement, rule: HtmlRule, values: Attributes): void {
    for (const [key, mapping] of Object.entries(rule.attributes)) {
      const value = values[key];
      if (value === undefined || value === false && !['checked', 'fillable'].includes(mapping)) continue;
      if (mapping === 'protected') {
        if (this.editable && value === true) element.contentEditable = 'false';
        element.setAttribute('data-protected', String(value));
      } else if (mapping === 'language') element.setAttribute('data-language', String(value));
      else if (mapping === 'src' || mapping === 'href') element.setAttribute(mapping, new URL(String(value), this.schema.policy.base_url ?? this.element.ownerDocument.URL).href);
      else if (mapping === 'srcset') element.setAttribute('srcset', String(value).split(',').map(candidate => {
        const [url, width] = candidate.trim().split(/\s+/); return `${new URL(url!, this.schema.policy.base_url ?? this.element.ownerDocument.URL).href} ${width}`;
      }).join(', '));
      else element.setAttribute(attributes[mapping] ?? mapping, typeof value === 'boolean' && ['checked', 'multilevel', 'fillable'].includes(mapping) ? String(value) : value === true ? '' : String(value));
    }
    for (const [key, property] of Object.entries(rule.styles)) {
      const value = values[key];
      if (value !== undefined) element.style.setProperty(property.replaceAll('_', '-'), String(value));
    }
    if (rule.tag === 'a' && element.getAttribute('target') === '_blank') element.setAttribute('rel', 'noopener noreferrer');
  }
  private marks(text: Text, marks: readonly Mark[]): Node {
    let inner: Node = text;
    for (const mark of [...marks].reverse()) {
      const rule = this.schema.marks[mark.kind]?.html;
      if (!rule) throw new Error('INVALID_SCHEMA');
      const element = this.element.ownerDocument.createElement(rule.tag);
      this.applyRule(element, rule, mark.attributes);
      element.append(inner);
      inner = element;
    }
    return inner;
  }
  private forest(records: readonly NodeRecord[], base: number[]): Rendered[] {
    let cursor = 0;
    const node = (path: number[]): Rendered => {
      const record = records[cursor++];
      if (!record) throw new Error('INVALID_VIEW');
      const spec = this.schema.nodes[record.kind];
      if (!spec) throw new Error('INVALID_SCHEMA');
      const tag = spec.html.tag === 'document' ? 'div' : spec.html.tag === 'text' ? 'span' : spec.html.tag;
      const content = this.element.ownerDocument.createElement(tag);
      const outer = tag === 'img' ? this.element.ownerDocument.createElement('span') : content;
      if (outer !== content) outer.append(content);
      outer.dataset.weNode = record.kind;
      const text = record.text === null ? null : this.element.ownerDocument.createTextNode(record.text);
      const result: Rendered = { record, children: [], outer, content, text, path };
      this.mapped.set(outer, result); this.mapped.set(content, result);
      this.applyRule(content, spec.html, record.attributes);
      if (text) { this.mapped.set(text, result); outer.append(this.marks(text, record.marks)); }
      for (let index = 0; index < record.children; index++) result.children.push(node([...path, index]));
      for (const child of result.children) outer.append(child.outer);
      this.taskCheckbox(result);
      if (spec.html.tag === 'pre') this.codeDirty.add(result);
      if (this.editable && spec.atom && !voidTags[outer.tagName.toLowerCase()]) outer.contentEditable = 'false';
      if (this.editable && text && (text.length === 0 || text.data.endsWith('\n'))) outer.append(this.element.ownerDocument.createElement('br'));
      this.decorateNode(result);
      return result;
    };
    const result: Rendered[] = [];
    while (cursor < records.length) result.push(node([...base.slice(0, -1), (base.at(-1) ?? 0) + result.length]));
    if (base.length === 0 && result.length === 1) this.repath(result[0]!, []);
    return result;
  }
  private repath(node: Rendered, path: number[]): void {
    node.path = path;
    if (this.schema.nodes[node.record.kind]?.role === 'table') this.tableGrids.delete(node);
    node.children.forEach((child, index) => this.repath(child, [...path, index]));
    const checkbox = node.outer.querySelector<HTMLInputElement>(':scope > input[data-we-task]');
    if (checkbox) checkbox.dataset.weTask = JSON.stringify(path);
  }
  at(path: readonly number[]): Rendered {
    let node = this.root;
    for (const index of path) { const child = node.children[index]; if (!child) throw new Error('INVALID_POSITION'); node = child; }
    return node;
  }
  apply(change: Change): void {
    for (const delta of change.deltas) {
      if (delta.type === 'selection') continue;
      const node = this.at(delta.path);
      const spec = this.schema.nodes[node.record.kind]!;
      if (delta.type === 'children' && ['table', 'row'].includes(spec.role)) this.invalidateTable(node);
      if (delta.type === 'attributes' && (spec.role === 'table' || spec.role === 'cell' && Object.entries(spec.html.attributes).some(([name, mapping]) => ['rowspan', 'colspan'].includes(mapping) && node.record.attributes[name] !== delta.attributes[name]))) this.invalidateTable(node);
      if (delta.type === 'text') {
        if (!node.text) throw new Error('INVALID_VIEW');
        if (!node.outer.contains(node.text)) node.outer.replaceChildren(node.text);
        node.text.replaceData(delta.from, delta.to - delta.from, delta.insert);
        node.record = { ...node.record, text: node.text.data };
        for (const child of Array.from(node.outer.children)) if (child.tagName === 'BR') child.remove();
        if (this.editable && (node.text.length === 0 || node.text.data.endsWith('\n'))) node.outer.append(this.element.ownerDocument.createElement('br'));
      } else if (delta.type === 'children') {
        const inserted = this.forest(delta.insert, [...delta.path, delta.from]);
        const reference = node.children[delta.to]?.outer ?? null;
        for (const removed of node.children.slice(delta.from, delta.to)) { this.releaseNode(removed); removed.outer.remove(); }
        for (const child of inserted) node.content.insertBefore(child.outer, reference);
        node.children.splice(delta.from, delta.to - delta.from, ...inserted);
        node.record = { ...node.record, children: node.children.length };
        node.children.forEach((child, index) => this.repath(child, [...delta.path, index]));
        if (node.record.kind === 'footnote_definition') this.decorateNode(node);
      } else if (delta.type === 'marks') {
        if (!node.text) throw new Error('INVALID_VIEW');
        node.record = { ...node.record, marks: delta.marks };
        node.outer.replaceChildren(this.marks(node.text, delta.marks));
        if (this.editable && (node.text.length === 0 || node.text.data.endsWith('\n'))) node.outer.append(this.element.ownerDocument.createElement('br'));
      } else {
        node.record = { ...node.record, attributes: delta.attributes };
        this.nodeCleanups.get(node)?.(); this.nodeCleanups.delete(node);
        for (const attribute of Array.from(node.content.attributes)) if (attribute.name !== 'data-we-node') node.content.removeAttribute(attribute.name);
        this.applyRule(node.content, this.schema.nodes[node.record.kind]!.html, delta.attributes);
        if (this.editable && spec.atom) node.outer.contentEditable = 'false';
        this.taskCheckbox(node);
        this.decorateNode(node);
      }
      let block = node;
      while (block.path.length && this.schema.nodes[block.record.kind]?.html.tag !== 'pre') block = this.at(block.path.slice(0, -1));
      if (this.schema.nodes[block.record.kind]?.html.tag === 'pre') this.codeDirty.add(block);
    }
  }
  restoreRange(range: RenderRange): void {
    const parent = this.at(range.parentPath);
    if (!this.element.contains(parent.outer) || range.left && range.left.parentNode !== parent.content || range.right && range.right.parentNode !== parent.content) throw new Error('INVALID_NATIVE_EDIT');
    const records = parent.children.slice(range.from, range.to).flatMap(child => this.records(child));
    for (const removed of parent.children.slice(range.from, range.to)) this.releaseNode(removed);
    const restored = this.forest(records, [...range.parentPath, range.from]);
    let node = range.left?.nextSibling ?? parent.content.firstChild;
    while (node && node !== range.right) { const next = node.nextSibling; node.remove(); node = next; }
    if (range.right && node !== range.right) throw new Error('INVALID_NATIVE_EDIT');
    for (const child of restored) parent.content.insertBefore(child.outer, range.right);
    parent.children.splice(range.from, range.to - range.from, ...restored);
  }
  records(node: Rendered = this.root): NodeRecord[] {
    const result: NodeRecord[] = [];
    const visit = (entry: Rendered) => { result.push(entry.record); entry.children.forEach(visit); };
    visit(node);
    return result;
  }
  private decorateNode(node: Rendered): void {
    if (this.schema.nodes[node.record.kind]?.html.tag === 'img') {
      const image = node.content;
      node.outer.replaceChildren(image);
      image.removeAttribute('href'); image.removeAttribute('target');
      if (node.record.attributes.href) {
        const link = this.element.ownerDocument.createElement('a');
        link.href = new URL(String(node.record.attributes.href), this.schema.policy.base_url ?? this.element.ownerDocument.URL).href;
        if (node.record.attributes.target === '_blank') { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
        link.append(image); node.outer.append(link);
      }
    }
    if (node.record.kind === 'footnote_definition') {
      node.outer.querySelector(':scope > [data-footnote-backlink]')?.remove();
      const link = this.element.ownerDocument.createElement('a');
      link.setAttribute('href', `#${String(node.record.attributes.reference)}`);
      link.dataset.footnoteBacklink = 'true'; link.contentEditable = 'false';
      link.textContent = `↩ ${String(node.record.attributes.number)}`;
      link.setAttribute('aria-label', `Back to footnote ${String(node.record.attributes.number)}`);
      node.outer.append(link);
    }
    if (!this.nodeViews[node.record.kind]) {
      if (node.record.kind === 'merge_field') node.outer.textContent = String(node.record.attributes.value || `{{${String(node.record.attributes.key)}}}`);
      else if (node.record.kind === 'mention') node.outer.textContent = `@${String(node.record.attributes.label)}`;
      else if (node.record.kind === 'footnote_ref') {
        const sup = this.element.ownerDocument.createElement('sup'), link = this.element.ownerDocument.createElement('a');
        link.setAttribute('href', `#${String(node.record.attributes.reference)}`); link.textContent = String(node.record.attributes.number);
        sup.append(link); node.outer.replaceChildren(sup);
      }
    }
    const rule = this.schema.nodes[node.record.kind]!.html;
    const sourceKey = Object.entries(rule.attributes).find(([, mapping]) => mapping === 'media_src')?.[0];
    if (this.schema.nodes[node.record.kind]?.atom && sourceKey && !this.nodeViews[node.record.kind]) {
      const titleKey = Object.entries(rule.attributes).find(([, mapping]) => mapping === 'title')?.[0];
      const link = this.element.ownerDocument.createElement('a');
      const source = String(node.record.attributes[sourceKey]);
      link.href = new URL(source, this.schema.policy.base_url ?? this.element.ownerDocument.URL).href;
      link.textContent = String(titleKey && node.record.attributes[titleKey] || source); link.rel = 'noopener noreferrer';
      node.outer.replaceChildren(link);
    }
    const cleanup = this.nodeViews[node.record.kind]?.(node.outer, node.record, this.schema);
    if (cleanup) this.nodeCleanups.set(node, cleanup);
  }
  private releaseNode(node: Rendered): void {
    this.nodeCleanups.get(node)?.(); this.nodeCleanups.delete(node);
    for (const child of node.children) this.releaseNode(child);
  }
  destroy(): void { for (const cleanup of this.nodeCleanups.values()) cleanup(); this.nodeCleanups.clear(); }
  private taskCheckbox(node: Rendered): void {
    let checkbox = node.outer.querySelector<HTMLInputElement>(':scope > input[data-we-task]');
    if (this.schema.nodes[node.record.kind]?.html.tag !== 'li' || node.record.attributes.checked === undefined) { checkbox?.remove(); return; }
    if (!checkbox) {
      checkbox = this.element.ownerDocument.createElement('input');
      checkbox.type = 'checkbox'; checkbox.contentEditable = 'false';
      checkbox.setAttribute('aria-label', 'Completed task');
      node.outer.prepend(checkbox);
    }
    checkbox.dataset.weTask = JSON.stringify(node.path);
    checkbox.checked = node.record.attributes.checked === true;
    checkbox.disabled = this.readOnly;
  }
  decorateCode(highlight: NonNullable<Plugin['highlightCode']>, ready: () => boolean): void {
    if (!ready()) return;
    for (const block of this.codeDirty) {
      this.codeDirty.delete(block);
      const text = block.children.map(child => child.record.text ?? '').join('');
      const language = String(block.record.attributes.language ?? 'plaintext');
      const generation = (this.codeGeneration.get(block) ?? 0) + 1;
      this.codeGeneration.set(block, generation);
      void highlight(text, language).then(result => {
        if (this.codeGeneration.get(block) !== generation || !this.element.contains(block.outer)) return;
        if (!ready()) { this.codeDirty.add(block); return; }
        if (!result.ok || result.value.map(span => span.text).join('') !== text || block.children.map(child => child.record.text ?? '').join('') !== text) return;
        const selection = this.selection();
        let offset = 0;
        for (const child of block.children) {
          const value = child.record.text ?? '';
          const fragment = this.element.ownerDocument.createDocumentFragment();
          let tokenOffset = 0;
          for (const token of result.value) {
            const from = Math.max(offset, tokenOffset);
            const to = Math.min(offset + value.length, tokenOffset + token.text.length);
            if (to > from) {
              const span = this.element.ownerDocument.createElement('span');
              if (['plain', 'comment', 'string', 'number', 'keyword', 'punctuation', 'tag'].includes(token.kind)) span.className = `we-code-${token.kind}`;
              span.textContent = token.text.slice(from - tokenOffset, to - tokenOffset);
              fragment.append(span);
            }
            tokenOffset += token.text.length;
          }
          child.outer.replaceChildren(fragment);
          if (!value && child.text) child.outer.append(child.text);
          if (this.editable && (!value || value.endsWith('\n'))) child.outer.append(this.element.ownerDocument.createElement('br'));
          offset += value.length;
        }
        if (selection) this.restore(selection);
      }).catch(() => {});
    }
  }
  private edge(node: Rendered, end: boolean): Position | null {
    if (node.text || this.schema.nodes[node.record.kind]?.atom) return { path: node.path, offset: end ? node.text?.length ?? 1 : 0 };
    for (let index = end ? node.children.length - 1 : 0; end ? index >= 0 : index < node.children.length; index += end ? -1 : 1) {
      const position = this.edge(node.children[index]!, end);
      if (position) return position;
    }
    return null;
  }
  point(container: Node, offset: number): Position | null {
    if (!this.element.contains(container) && container !== this.element) return null;
    if (container === this.element) return this.edge(this.root, offset > 0);
    let candidate: Node | null = container;
    while (candidate && !this.mapped.has(candidate)) candidate = candidate.parentNode;
    const entry = candidate ? this.mapped.get(candidate) : this.root;
    if (!entry) return null;
    if (entry.text) {
      if (container === entry.text) return { path: entry.path, offset: Math.min(offset, entry.text.length) };
      const range = this.element.ownerDocument.createRange();
      range.selectNodeContents(entry.outer);
      range.setEnd(container, offset);
      return { path: entry.path, offset: Math.min(range.toString().length, entry.text.length) };
    }
    if (container === entry.outer && this.schema.nodes[entry.record.kind]?.atom && this.schema.nodes[entry.record.kind]?.role === 'inline') {
      const parent = this.at(entry.path.slice(0, -1));
      const adjacent = parent.children[entry.path.at(-1)! + (offset > 0 ? 1 : -1)];
      if (adjacent?.text) return { path: adjacent.path, offset: offset > 0 ? 0 : adjacent.text.length };
    }
    const after = container.childNodes[offset];
    if (after) {
      const child = entry.children.find(value => value.outer === after || value.outer.contains(after));
      if (child) return this.edge(child, false);
    }
    return this.edge(entry, true);
  }
  selection(): Selection | null {
    if (this.cellSelection) return this.cellSelection;
    const selection = this.element.ownerDocument.getSelection();
    if (!selection?.anchorNode || !selection.focusNode) return null;
    const anchor = this.point(selection.anchorNode, selection.anchorOffset);
    const head = this.point(selection.focusNode, selection.focusOffset);
    return anchor && head ? { type: 'text', anchor, head } : null;
  }
  private domPoint(position: Position): [Node, number] {
    const entry = this.at(position.path);
    if (entry.text) {
      if (entry.outer.contains(entry.text)) return [entry.text, Math.min(position.offset, entry.text.length)];
      const walker = this.element.ownerDocument.createTreeWalker(entry.outer, NodeFilter.SHOW_TEXT);
      let offset = position.offset;
      let text: Node | null;
      while ((text = walker.nextNode())) {
        const length = text.textContent?.length ?? 0;
        if (offset <= length) return [text, offset];
        offset -= length;
      }
      return [entry.outer, entry.outer.childNodes.length];
    }
    const parent = entry.outer.parentNode;
    if (!parent) throw new Error('INVALID_POSITION');
    return [parent, Array.prototype.indexOf.call(parent.childNodes, entry.outer) + Math.min(position.offset, 1)];
  }
  restore(selection: Selection): void {
    this.clearCellSelection();
    let anchor: Position, head: Position;
    if (selection.type === 'cells') {
      const grid = this.grid(selection.table);
      const range = cellRange(grid, selection);
      if (!range) throw new Error('INVALID_SELECTION');
      this.cellSelection = selection;
      for (const cell of grid.cells) if (cell.row < range.bottom && cell.row + cell.rowspan > range.top && cell.column < range.right && cell.column + cell.colspan > range.left) {
        const element = this.at(cell.path).outer;
        element.dataset.weCellSelected = 'true'; this.selectedCells.add(element);
      }
      this.element.setAttribute('aria-description', `${range.bottom - range.top} rows and ${range.right - range.left} columns selected`);
      const position = this.edge(this.at(grid.slots[range.top]![range.left]!.path), false);
      if (!position) throw new Error('INVALID_POSITION');
      anchor = position; head = position;
    } else { anchor = selection.anchor; head = selection.head; }
    const [anchorNode, anchorOffset] = this.domPoint(anchor);
    const [headNode, headOffset] = this.domPoint(head);
    this.element.ownerDocument.getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, headNode, headOffset);
  }
}
