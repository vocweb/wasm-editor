import type { Plugin } from '../../browser/src/api/types';
import { applyToolbarLayout, type ToolbarRows } from '../../browser/src/ui/toolbar-layout';
import layout from 'virtual:toolbar-layout-profile';

export function toolbarLayoutPlugin(plugins: readonly Plugin[], rows: ToolbarRows | false = layout.rows, panels: { showOutline?: boolean; showDocumentMinimap?: boolean } = layout): Plugin {
  let id = 'wasm-editor:toolbar-layout';
  while (plugins.some(plugin => plugin.id === id)) id += ':';
  return { id, setup: editor => {
    const panelsToRestore: Array<{ element: HTMLElement; hidden: HTMLElement['hidden'] }> = [];
    for (const [selector, visible] of [['.wasme-outline', panels.showOutline], ['.wasme-minimap', panels.showDocumentMinimap]] as const) {
      const element = editor.ui.querySelector<HTMLElement>(`:scope > ${selector}`);
      if (element) { panelsToRestore.push({ element, hidden: element.hidden }); element.hidden = visible !== true; }
    }
    const cleanup = rows === false ? undefined : applyToolbarLayout(editor, rows);
    return () => { cleanup?.(); for (const { element, hidden } of panelsToRestore) element.hidden = hidden; };
  } };
}
