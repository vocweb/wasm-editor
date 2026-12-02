export const toolbarControls = {
  writing: ['sourceEdit', 'insertCharacter', 'slashCommand'],
  search: ['search'],
  templates: ['templates'],
  document: ['documentTitle', 'insertTOC', 'updateTOC', 'insertFootnote', 'editFootnote', 'removeFootnote'],
  layout: ['pageLayout'],
  assets: ['assets'],
} as const;

export const toolbarPanels = {
  import: 'importOfficeContent',
  proofing: 'proofing',
  mentions: 'insertMention',
} as const;
