import type { Plugin } from '../../../browser/src/index';

/**
 * UI の翻訳を plugin に分離し、保存する Model/Schema を変えない。
 * Tách bản dịch UI thành plugin để không đổi Model/Schema lưu trữ.
 * @param messages - command 名や UI key に対応する翻訳。
 * Bản dịch tương ứng tên command và key UI.
 * @returns UI の文言だけを提供する plugin。
 * Plugin chỉ cung cấp lời UI.
 * @example const plugin = localize({ undo: 'Hoàn tác' });
 */
export function localize(messages: Readonly<Record<string, string>>): Plugin { return { id: 'localize', locale: messages }; }
