import type { Plugin } from '../../../browser/src/api/types';
import { tableCommands } from './commands';
import { replaceCells, tableClipboard } from './clipboard';

export { parseTSV, tableClipboard } from './clipboard';
/**
 * 結合セルの論理座標を共有し、表の編集と clipboard を揃える。
 * Chia sẻ tọa độ logic ô gộp để thống nhất sửa bảng và clipboard.
 * @returns 表 command とセル clipboard の plugin。
 * Plugin command bảng và clipboard ô.
 * @example const plugin = table();
 */
export function table(): Plugin {
  return { id: 'table', commands: { ...tableCommands(), tableReplace: { label: 'Replace selected cells', inputTypes: ['insertText', 'deleteContentBackward', 'deleteContentForward'], state: context => ({ enabled: context.selection.type === 'cells', active: false, mixed: false }), execute: replaceCells } }, clipboard: tableClipboard };
}
