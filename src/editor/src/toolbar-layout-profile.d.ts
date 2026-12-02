declare module 'virtual:toolbar-layout-profile' {
  const layout: {
    rows: import('../../browser/src/ui/toolbar-layout').ToolbarRows;
    showOutline?: boolean;
    showDocumentMinimap?: boolean;
  };
  export default layout;
}
