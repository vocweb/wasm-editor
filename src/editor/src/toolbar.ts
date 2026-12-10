/**
 * command 名を SDK に集め、browser engine に標準機能を依存させない。
 * Gom tên command tại SDK để browser engine không phụ thuộc tính năng chuẩn.
 * @example const toolbar = defaultToolbar.filter(name => name !== 'fullViewport');
 */
export const defaultToolbar: readonly string[] = [
  'undo', 'redo', 'bold', 'italic', 'underline', 'paragraph', 'heading2', 'bulletList', 'orderedList', 'link', 'codeBlock', 'fullViewport',
  'strike', 'superscript', 'subscript', 'font', 'fontSize', 'textColor', 'backgroundColor', 'highlight',
  'heading1', 'heading3', 'heading4', 'heading5', 'heading6', 'quote', 'insertSpoiler', 'spoilerTitle', 'alignment', 'indent', 'outdent', 'lineHeight', 'namedStyle', 'horizontalRule',
  'clearFormat', 'copyFormat', 'paintFormat', 'paintFormatRepeat', 'cancelFormatPaint', 'upperCase', 'lowerCase', 'titleCase',
  'taskList', 'multilevelList', 'listStyle', 'listStart', 'listReversed', 'listContinue', 'listRestart', 'toggleTask', 'listIndent', 'listOutdent',
  'unlink', 'linkTitle', 'linkTarget', 'anchor', 'removeAnchor', 'inlineCode', 'codeLanguage', 'codeIndent', 'codeOutdent', 'codeExit',
  'insertTable', 'addRowBefore', 'addRowAfter', 'addColumnBefore', 'addColumnAfter', 'deleteRow', 'deleteColumn',
  'selectRow', 'selectColumn', 'selectTable', 'mergeCells', 'splitCells', 'headerRow', 'headerColumn', 'headerScope', 'tableCaption', 'tableLayout',
  'tableAlign', 'cellAlign', 'cellVerticalAlign', 'tableWidth', 'tableHeight', 'cellWidth', 'cellHeight', 'columnWidth',
  'tableBorderWidth', 'cellBorderWidth', 'tableBorderStyle', 'cellBorderStyle', 'tableBorderColor', 'cellBorderColor', 'tableBackground', 'cellBackground',
  'insertImage', 'insertInlineImage', 'imageURL', 'imageAlt', 'imageTitle', 'imageLink', 'imageLinkTarget', 'imageWidth', 'imageCaption', 'imageInline', 'imageBlock', 'removeImage',
  'insertAudio', 'insertVideo', 'insertEmbed',
  'toggleAutoformat', 'toggleAutolink', 'toggleTextReplacement', 'toggleMarkdownPaste',
  'contentLanguage', 'contentDirection', 'textLanguage', 'textDirection',
  'insertPageBreak',
];
