import type { NodeView } from '../../../browser/src/api/types';

export const documentNodeViews: Readonly<Record<string, NodeView>> = {
  footnote_ref(element, record) {
    const document = element.ownerDocument, superscript = document.createElement('sup'), link = document.createElement('a');
    link.href = `#${String(record.attributes.reference)}`; link.textContent = String(record.attributes.number); link.setAttribute('aria-label', `Footnote ${String(record.attributes.number)}`);
    superscript.append(link); element.replaceChildren(superscript);
    return () => superscript.remove();
  },
};
