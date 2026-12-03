import type { Attributes, HtmlRule, Mark, NodeRecord, Schema } from '../api/types';

const attributes: Readonly<Record<string, string>> = { reference: 'data-reference', protected: 'data-protected', checked: 'data-checked', language: 'data-language', style_name: 'data-style', multilevel: 'data-multilevel', asset_id: 'data-asset-id', media_src: 'data-media-src', media_type: 'data-media-type', provider: 'data-provider', merge_key: 'data-merge-key', merge_value: 'data-merge-value', fillable: 'data-fillable', mention_id: 'data-mention-id', mention_label: 'data-mention-label', footnote_number: 'data-footnote-number' };
export const tokenKinds = ['plain', 'comment', 'string', 'number', 'keyword', 'punctuation', 'tag'] as const;

export function presentationURL(value: string, base: string | null): string {
  if (value.startsWith('#')) return value;
  try { return new URL(value).href; }
  catch { if (!base) throw new Error('PUBLISH_BASE_URL_REQUIRED'); return new URL(value, base).href; }
}

export function applyPresentationRule(element: HTMLElement, rule: HtmlRule, values: Attributes, base: string | null): void {
  for (const [key, mapping] of Object.entries(rule.attributes)) {
    const value = values[key];
    if (value === undefined || value === false && mapping === 'reversed') continue;
    const name = attributes[mapping] ?? mapping;
    if (mapping === 'src' || mapping === 'href' || mapping === 'media_src') element.setAttribute(name, presentationURL(String(value), base));
    else if (mapping === 'srcset') element.setAttribute(name, String(value).split(',').map(candidate => {
      const [url, width] = candidate.trim().split(/\s+/); return `${presentationURL(url!, base)} ${width}`;
    }).join(', '));
    else element.setAttribute(name, String(value));
  }
  for (const [key, property] of Object.entries(rule.styles)) if (values[key] !== undefined) element.style.setProperty(property.replaceAll('_', '-'), String(values[key]));
  if (rule.tag === 'a' && element.getAttribute('target') === '_blank') element.setAttribute('rel', 'noopener noreferrer');
}

export function presentationMarks(document: Document, text: Text, marks: readonly Mark[], schema: Schema, base: string | null): Node {
  let inner: Node = text;
  for (let index = marks.length - 1; index >= 0; index--) {
    const mark = marks[index]!, rule = schema.marks[mark.kind]?.html;
    if (!rule) throw new Error('INVALID_SCHEMA');
    const element = document.createElement(rule.tag);
    element.dataset.markType = mark.kind;
    applyPresentationRule(element, rule, mark.attributes, base);
    element.append(inner); inner = element;
  }
  return inner;
}

export function presentationElement(document: Document, record: NodeRecord, schema: Schema, base: string | null): { outer: HTMLElement; content: HTMLElement } {
  const spec = schema.nodes[record.kind];
  if (!spec) throw new Error('INVALID_SCHEMA');
  const tag = spec.html.tag === 'document' ? 'div' : spec.html.tag === 'text' ? 'span' : spec.html.tag;
  const content = document.createElement(tag), outer = tag === 'img' ? document.createElement('span') : content;
  if (outer !== content) { outer.className = 'wasme-image'; outer.append(content); }
  if (record.kind === schema.root) outer.className = 'wasme-content';
  content.dataset.nodeType = record.kind;
  applyPresentationRule(content, spec.html, record.attributes, base);
  return { outer, content };
}

export function decoratePresentation(outer: HTMLElement, content: HTMLElement, record: NodeRecord, schema: Schema, base: string | null): void {
  const document = outer.ownerDocument;
  if (schema.nodes[record.kind]?.html.tag === 'img') {
    outer.replaceChildren(content); content.removeAttribute('href'); content.removeAttribute('target');
    if (record.attributes.href) {
      const link = document.createElement('a');
      link.setAttribute('href', presentationURL(String(record.attributes.href), base));
      if (record.attributes.target === '_blank') { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      link.append(content); outer.append(link);
    }
  }
  if (record.kind === 'footnote_definition') {
    outer.querySelector(':scope > [data-footnote-backlink]')?.remove();
    const link = document.createElement('a');
    link.setAttribute('href', `#${String(record.attributes.reference)}`); link.dataset.footnoteBacklink = 'true';
    link.textContent = `↩ ${String(record.attributes.number)}`; link.setAttribute('aria-label', `Back to footnote ${String(record.attributes.number)}`); outer.append(link);
  }
}
