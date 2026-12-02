import { createEditor } from '../../../browser/src/editor';
import type { EditorOptions } from '../../../browser/src/api/types';
import { success } from '../../../browser/src/api/types';
import { proofing } from '../../../plugins/proofing/src/index';
import type { ProofingAdapter } from '../../../plugins/proofing/src/index';

export async function createLanguageEditor(options: Omit<EditorOptions, 'plugins'>, adapter: ProofingAdapter) {
  const checker = proofing(adapter);
  const result = await createEditor({ ...options, plugins: [checker] });
  if (!result.ok) { checker.destroy(); return result; }
  return success({ editor: result.value, checker }, result.diagnostics);
}
