import { createEditor } from '../../../browser/src/editor';
import type { EditorOptions } from '../../../browser/src/api/types';
import { success } from '../../../browser/src/api/types';
import { documentImport } from '../../../plugins/import/src/index';
import type { DocumentAdapter } from '../../../plugins/import/src/index';

export async function createDocumentsEditor(options: Omit<EditorOptions, 'plugins'>, adapter: DocumentAdapter) {
  const importer = documentImport(adapter);
  const result = await createEditor({ ...options, plugins: [importer] });
  if (!result.ok) { importer.destroy(); return result; }
  return success({ editor: result.value, importer }, result.diagnostics);
}
