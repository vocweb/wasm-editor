import { createEditor } from '../../../browser/src/editor';
import type { EditorOptions } from '../../../browser/src/api/types';
import { success } from '../../../browser/src/api/types';
import { mentions } from '../../../plugins/mentions/src/index';
import type { MentionSource } from '../../../plugins/mentions/src/index';

export async function createMentionsEditor(options: Omit<EditorOptions, 'plugins'>, source: MentionSource) {
  const picker = mentions(source);
  const result = await createEditor({ ...options, plugins: [picker] });
  if (!result.ok) { picker.destroy(); return result; }
  return success({ editor: result.value, picker }, result.diagnostics);
}
