import {
  faAlignLeft, faAnchor, faArrowDown, faArrowLeft, faArrowRight, faArrowUp, faArrowsLeftRight,
  faArrowsUpDown, faAt, faAudioDescription, faBold, faBorderAll, faBorderNone, faCheck,
  faCheckDouble, faChevronLeft, faChevronRight, faCode, faCopy, faCropSimple, faEllipsis, faEraser, faExpand, faEye, faEyeSlash, faFileCode, faFileExport, faFileImport,
  faFileLines, faFillDrip, faFolderOpen, faFont, faGear, faHeading, faHighlighter, faImage, faImages,
  faIndent, faItalic, faLanguage, faLink, faLinkSlash, faListCheck, faListOl, faListUl,
  faMagnifyingGlass, faMinus, faOutdent, faPaintbrush, faPalette, faParagraph, faPen, faPlus,
  faPrint, faQuoteRight, faRotateLeft, faRotateRight, faScissors, faSpellCheck,
  faStrikethrough, faSubscript, faSuperscript, faTable, faTableCells, faTableColumns,
  faTextHeight, faTextWidth, faTrash, faUnderline, faUpload, faVideo, faWandMagicSparkles,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { bindScrollRoots, deepActiveElement, uniqueUIId } from '../dom-context';

const icons: Readonly<Record<string, typeof faBold>> = {
  undo: faRotateLeft, redo: faRotateRight, bold: faBold, italic: faItalic, underline: faUnderline,
  paragraph: faParagraph, heading1: faHeading, heading2: faHeading, heading3: faHeading,
  heading4: faHeading, heading5: faHeading, heading6: faHeading,
  bulletList: faListUl, orderedList: faListOl, link: faLink, codeBlock: faFileCode, fullViewport: faExpand,
  strike: faStrikethrough, superscript: faSuperscript, subscript: faSubscript,
  font: faFont, fontSize: faTextHeight, textColor: faPalette, backgroundColor: faFillDrip, highlight: faHighlighter,
  quote: faQuoteRight, insertSpoiler: faEyeSlash, spoilerTitle: faPen, alignment: faAlignLeft, indent: faIndent, outdent: faOutdent, lineHeight: faArrowsUpDown,
  namedStyle: faPaintbrush, horizontalRule: faMinus, clearFormat: faEraser, copyFormat: faCopy,
  paintFormat: faPaintbrush, paintFormatRepeat: faPaintbrush, cancelFormatPaint: faXmark,
  upperCase: faFont, lowerCase: faFont, titleCase: faFont, taskList: faListCheck, multilevelList: faListOl,
  listStyle: faListUl, listStart: faListOl, listReversed: faArrowUp, listContinue: faListOl,
  listRestart: faRotateLeft, toggleTask: faCheck, listIndent: faIndent, listOutdent: faOutdent,
  unlink: faLinkSlash, linkTitle: faPen, linkTarget: faLink, anchor: faAnchor, removeAnchor: faLinkSlash,
  inlineCode: faCode, codeLanguage: faCode, codeIndent: faIndent, codeOutdent: faOutdent, codeExit: faArrowRight,
  insertTable: faTable, addRowBefore: faArrowUp, addRowAfter: faArrowDown,
  addColumnBefore: faArrowLeft, addColumnAfter: faArrowRight, deleteRow: faTrash, deleteColumn: faTrash,
  selectRow: faArrowsLeftRight, selectColumn: faArrowsUpDown, selectTable: faTable,
  mergeCells: faTableCells, splitCells: faTableColumns, headerRow: faTable, headerColumn: faTableColumns,
  headerScope: faTable, tableCaption: faPen, tableLayout: faTableColumns, tableAlign: faAlignLeft,
  cellAlign: faAlignLeft, cellVerticalAlign: faArrowsUpDown, tableWidth: faArrowsLeftRight,
  tableHeight: faArrowsUpDown, cellWidth: faArrowsLeftRight, cellHeight: faArrowsUpDown, columnWidth: faTextWidth,
  tableBorderWidth: faBorderAll, cellBorderWidth: faBorderAll, tableBorderStyle: faBorderNone,
  cellBorderStyle: faBorderNone, tableBorderColor: faPalette, cellBorderColor: faPalette,
  tableBackground: faFillDrip, cellBackground: faFillDrip,
  insertImage: faImage, insertInlineImage: faImage, imageURL: faLink, imageAlt: faFont,
  imageTitle: faPen, imageLink: faLink, imageLinkTarget: faLink, imageWidth: faArrowsLeftRight,
  imageCaption: faPen, imageInline: faImage, imageBlock: faImage, removeImage: faTrash,
  insertAudio: faAudioDescription, insertVideo: faVideo, insertEmbed: faCode,
  toggleAutoformat: faWandMagicSparkles, toggleAutolink: faLink, toggleTextReplacement: faSpellCheck,
  toggleMarkdownPaste: faFileCode, contentLanguage: faLanguage, contentDirection: faArrowsLeftRight,
  textLanguage: faLanguage, textDirection: faArrowsLeftRight, insertPageBreak: faScissors,
  moreTools: faEllipsis, sourceEdit: faCode, insertCharacter: faFont, slashCommand: faWandMagicSparkles,
  search: faMagnifyingGlass, templates: faFileLines, documentTitle: faHeading,
  insertTOC: faListUl, updateTOC: faRotateRight, insertFootnote: faSuperscript, editFootnote: faPen,
  removeFootnote: faTrash, pageLayout: faPrint, assets: faImages, importOfficeContent: faFileImport,
  cancelImport: faXmark, proofing: faSpellCheck, cancelProofing: faXmark, insertMention: faAt,
  cancelMention: faXmark, applyProofing: faCheckDouble,
  apply: faCheck, cancel: faXmark, close: faXmark, insert: faPlus,
  findPrevious: faArrowUp, findNext: faArrowDown, replaceMatch: faRotateRight, replaceAll: faCheckDouble,
  insertTemplate: faFileLines, insertMergeField: faCode, fillMergeFields: faCheckDouble,
  previewValues: faEye, exportHTML: faFileExport, previousPage: faChevronLeft, nextPage: faChevronRight,
  refreshPreview: faRotateRight, printDocument: faPrint, browseAssets: faFolderOpen, chooseAsset: faImages,
  cancelTask: faXmark, renameAsset: faPen, deleteAsset: faTrash, transformAsset: faCropSimple,
  createVariants: faImages, insertAssetImage: faImage, assetResult: faImage,
  uploadAsset: faUpload,
};

// 信頼済みの SVG データだけを描画し、翻訳した名前を支援技術と tooltip で共有する。
// Chỉ vẽ dữ liệu SVG đáng tin cậy và dùng chung nhãn đã dịch cho công nghệ hỗ trợ và tooltip.
export function setToolbarControl(element: HTMLElement, name: string, label: string, showLabel = false): void {
  const definition = icons[name] ?? faGear;
  const [width, height, , , paths] = definition.icon;
  const document = element.ownerDocument;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('wasme-tool-icon');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.dataset.icon = definition.iconName;
  for (const data of typeof paths === 'string' ? [paths] : paths) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', data);
    svg.append(path);
  }
  element.replaceChildren(svg);
  element.classList.add('wasme-icon-button');
  element.setAttribute('aria-label', label);
  element.dataset.tooltip = label;
  element.removeAttribute('title');
  setToolbarControlLabel(element, showLabel);
}

export function setToolbarControlLabel(element: HTMLElement, visible: boolean): void {
  if (!element.classList.contains('wasme-icon-button')) return;
  let text = element.querySelector<HTMLElement>(':scope > .wasme-tool-label');
  if (!text && visible) {
    text = element.ownerDocument.createElement('span');
    text.className = 'wasme-tool-label'; text.setAttribute('aria-hidden', 'true'); element.append(text);
  }
  if (text) { text.textContent = element.getAttribute('aria-label'); text.hidden = !visible; }
}


// toolbar に委譲して後付け plugin と disabled button も扱い、破棄時に購読を解放する。
// Ủy quyền qua toolbar để hỗ trợ plugin thêm sau và nút disabled, đồng thời hủy đăng ký theo vòng đời.
export function bindToolbarTooltip(toolbar: HTMLElement, signal: AbortSignal): void {
  const document = toolbar.ownerDocument, window = document.defaultView!;
  const tooltip = document.createElement('div');
  tooltip.className = 'wasme-tooltip';
  tooltip.id = uniqueUIId(toolbar.getRootNode() as Document | ShadowRoot, 'tooltip');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  toolbar.append(tooltip);
  let active: HTMLElement | undefined;
  let dismissed: HTMLElement | undefined;
  let hovered: HTMLElement | undefined;
  const scrollRoots = new WeakSet<EventTarget>();
  let pointerCandidate: HTMLElement | undefined;
  let pointerFocused: HTMLElement | undefined;
  const hide = () => {
    active?.removeAttribute('aria-describedby');
    active = undefined;
    tooltip.hidden = true;
  };
  const showControl = (target: HTMLElement) => {
    if (target === dismissed) return;
    hide();
    const root = toolbar.getRootNode() as Document | ShadowRoot;
    if (Array.from(root.querySelectorAll(`[id="${tooltip.id}"]`)).some(node => node !== tooltip)) tooltip.id = uniqueUIId(root, 'tooltip');
    bindScrollRoots(toolbar, reposition, signal, scrollRoots);
    active = target;
    tooltip.textContent = target.dataset.tooltip!;
    tooltip.hidden = false;
    tooltip.style.left = '0px';
    target.setAttribute('aria-describedby', tooltip.id);
    const bounds = target.getBoundingClientRect();
    const gap = parseFloat(window.getComputedStyle(tooltip).paddingLeft);
    const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
    tooltip.style.left = `${Math.max(gap, Math.min(bounds.left + (bounds.width - width) / 2, window.innerWidth - width - gap))}px`;
    tooltip.style.top = `${Math.max(gap, bounds.bottom + height + gap * 2 <= window.innerHeight ? bounds.bottom + gap : bounds.top - height - gap)}px`;
  };
  const focusedControl = () => {
    const target = deepActiveElement(toolbar.getRootNode() as Document | ShadowRoot)?.closest<HTMLElement>('[data-tooltip]');
    return target && toolbar.contains(target) ? target : undefined;
  };
  const show = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tooltip]') : null;
    if (event.type === 'pointerover' && target && toolbar.contains(target)) hovered = target;
    if (event.type === 'focusin' && target && toolbar.contains(target)) {
      if (pointerCandidate === target) pointerFocused = target;
      else if (pointerFocused !== target) pointerFocused = undefined;
    }
    reposition();
  };
  const reposition = () => {
    const focused = focusedControl();
    const target = focused && focused !== pointerFocused ? focused : hovered;
    if (target) showControl(target);
    else hide();
  };
  toolbar.addEventListener('pointerdown', event => {
    pointerCandidate = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tooltip]') ?? undefined : undefined;
    if (pointerCandidate === focusedControl()) pointerFocused = pointerCandidate;
  }, { signal });
  for (const type of ['pointerup', 'pointercancel']) toolbar.addEventListener(type, () => { pointerCandidate = undefined; }, { signal });
  document.addEventListener('keydown', () => { pointerCandidate = undefined; pointerFocused = undefined; }, { capture: true, signal });
  toolbar.addEventListener('pointerover', show, { signal });
  toolbar.addEventListener('focusin', show, { signal });
  toolbar.addEventListener('pointerout', event => {
    const target = event.target instanceof Element ? event.target.closest('[data-tooltip]') : null;
    if (!target || target.contains(event.relatedTarget as Node | null)) return;
    dismissed = undefined;
    hovered = undefined; reposition();
  }, { signal });
  toolbar.addEventListener('focusout', () => { dismissed = undefined; hide(); }, { signal });
  toolbar.addEventListener('click', () => { dismissed = active; hide(); }, { signal });
  toolbar.addEventListener('keydown', event => { if (event.key === 'Escape') { dismissed = active; hide(); } }, { signal });
  bindScrollRoots(toolbar, reposition, signal, scrollRoots);
  window.addEventListener('resize', reposition, { signal });
  signal.addEventListener('abort', () => { hide(); tooltip.remove(); }, { once: true });
}
