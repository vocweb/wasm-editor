import type { NodeView, StaticNodeView } from '../../../browser/src/api/types';

const footnoteReference: StaticNodeView = (element, record) => {
  const document = element.ownerDocument, superscript = document.createElement('sup'), link = document.createElement('a');
  link.setAttribute('href', `#${String(record.attributes.reference)}`); link.textContent = String(record.attributes.number); link.setAttribute('aria-label', `Footnote ${String(record.attributes.number)}`);
  superscript.append(link); element.replaceChildren(superscript);
};

export const documentStaticNodeViews: Readonly<Record<string, StaticNodeView>> = { footnote_ref: footnoteReference };
export const documentNodeViews: Readonly<Record<string, NodeView>> = {
  footnote_ref(element, record, schema) {
    footnoteReference(element, record, schema);
    const superscript = element.firstChild;
    return () => superscript?.remove();
  },
};
