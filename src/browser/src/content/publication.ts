import type { NodeRecord, NodeView, Plugin, Result, Schema, StaticNodeView } from '../api/types';
import { failure, success } from '../api/types';
import { decoratePresentation, presentationElement, presentationMarks, presentationURL, tokenKinds } from './presentation';
import { buildContentMediaCard } from './media';

export interface PublicationInput {
  readonly nodes: readonly NodeRecord[];
  readonly schema: Schema;
  readonly ownerDocument: Document;
  readonly nodeViews: Readonly<Record<string, NodeView>>;
  readonly staticNodeViews: Readonly<Record<string, StaticNodeView>>;
  readonly theme?: string;
  readonly highlightCode?: NonNullable<Plugin['highlightCode']>;
}

export async function projectPublishedHTML(input: PublicationInput): Promise<Result<string>> {
  try {
    const { schema, ownerDocument: document } = input;
    let cursor = 0;
    const highlights: Array<() => Promise<void>> = [];
    const node = (): { element: HTMLElement; record: NodeRecord } => {
      const record = input.nodes[cursor++];
      if (!record) throw new Error('INVALID_VIEW');
      const { outer, content } = presentationElement(document, record, schema, schema.policy.base_url);
      if (record.text !== null) outer.append(presentationMarks(document, document.createTextNode(record.text), record.marks, schema, schema.policy.base_url));
      const children: Array<{ element: HTMLElement; record: NodeRecord }> = [];
      for (let index = 0; index < record.children; index++) { const child = node(); children.push(child); outer.append(child.element); }
      decoratePresentation(outer, content, record, schema, schema.policy.base_url);
      if (record.attributes.checked !== undefined && schema.nodes[record.kind]?.html.tag === 'li') {
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.disabled = true;
        checkbox.setAttribute('aria-label', 'Completed task');
        if (record.attributes.checked === true) checkbox.setAttribute('checked', '');
        outer.prepend(checkbox);
      }
      if (input.nodeViews[record.kind]) {
        const render = input.staticNodeViews[record.kind];
        if (!render) throw new Error('PUBLISH_UNSUPPORTED_NODE_VIEW');
        render(outer, record, schema);
      } else if (schema.nodes[record.kind]?.atom) {
        const mappings = schema.nodes[record.kind]!.html.attributes;
        const mapped = (name: string) => { const key = Object.keys(mappings).find(key => mappings[key] === name); return key === undefined ? undefined : record.attributes[key]; };
        if (mapped('merge_key') !== undefined) outer.textContent = String(mapped('merge_value') ?? `{{${String(mapped('merge_key'))}}}`);
        else if (mapped('mention_id') !== undefined) outer.textContent = `@${String(mapped('mention_label'))}`;
        else if (mapped('footnote_number') !== undefined) {
          const sup = document.createElement('sup'), link = document.createElement('a');
          link.setAttribute('href', `#${String(mapped('reference'))}`); link.textContent = String(mapped('footnote_number'));
          link.setAttribute('aria-label', `Footnote ${String(mapped('footnote_number'))}`); sup.append(link); outer.replaceChildren(sup);
        } else if (mapped('media_src') !== undefined) {
          buildContentMediaCard(outer, presentationURL(String(mapped('media_src')), schema.policy.base_url), String(mapped('title') ?? `${mapped('media_type') ?? 'Media'} content`));
        }
      }
      if (schema.nodes[record.kind]?.html.tag === 'pre' && input.highlightCode) highlights.push(async () => {
        const text = children.map(child => child.record.text ?? '').join('');
        let highlighted;
        try { highlighted = await input.highlightCode!(text, String(record.attributes.language ?? 'plaintext')); }
        catch { throw new Error('PUBLISH_HIGHLIGHT_FAILED'); }
        if (!highlighted.ok || highlighted.value.map(token => token.text).join('') !== text || highlighted.value.some(token => !tokenKinds.includes(token.kind))) throw new Error('PUBLISH_HIGHLIGHT_FAILED');
        let offset = 0;
        for (const child of children) {
          const value = child.record.text ?? '', fragment = document.createDocumentFragment();
          let tokenOffset = 0;
          for (const token of highlighted.value) {
            const from = Math.max(offset, tokenOffset), to = Math.min(offset + value.length, tokenOffset + token.text.length);
            if (to > from) { const span = document.createElement('span'); span.className = `wasme-code-${token.kind}`; span.textContent = token.text.slice(from - tokenOffset, to - tokenOffset); fragment.append(span); }
            tokenOffset += token.text.length;
          }
          child.element.replaceChildren(fragment); offset += value.length;
        }
      });
      return { element: outer, record };
    };
    const root = node();
    if (cursor !== input.nodes.length || root.record.kind !== schema.root) return failure('INVALID_VIEW');
    if (input.theme) root.element.dataset.wasmeTheme = input.theme;
    for (const highlight of highlights) await highlight();
    return success(root.element.outerHTML);
  } catch (error) { return failure(error instanceof Error ? error.message : 'PUBLISH_UNSAFE_HTML'); }
}

export function canonicalRecords(nodes: readonly NodeRecord[], schema: Schema): string {
  const values = (attributes: NodeRecord['attributes'], rule: Schema['nodes'][string]['html']) => Object.fromEntries(Object.entries(attributes).filter(([key, value]) => !(rule.attributes[key] === 'reversed' && value === false)).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => {
    const name = rule.attributes[key], property = rule.styles[key];
    if (property) { const style = document.createElement('span').style; style.setProperty(property.replaceAll('_', '-'), String(value)); return [key, style.getPropertyValue(property.replaceAll('_', '-'))]; }
    if (['href', 'src', 'media_src'].includes(name ?? '')) return [key, presentationURL(String(value), schema.policy.base_url)];
    if (name === 'srcset') return [key, String(value).split(',').map(candidate => { const [url, width] = candidate.trim().split(/\s+/); return `${presentationURL(url!, schema.policy.base_url)} ${width}`; }).join(', ')];
    return [key, value];
  }));
  return JSON.stringify(nodes.map(record => ({ ...record, attributes: values(record.attributes, schema.nodes[record.kind]!.html), marks: record.marks.map(mark => ({ kind: mark.kind, attributes: values(mark.attributes, schema.marks[mark.kind]!.html) })) })));
}
