import type { Plugin, Result } from '../../../browser/src/api/types';
import { failure, success } from '../../../browser/src/api/types';
import { insertBlock } from '../../../browser/src/api/insert';
import { mountLayout } from './ui';
import stylesheetUrl from './wasme-layout.css?url';

/**
 * 表示用の用紙設定を文書データと分離する。
 * Tách cấu hình giấy hiển thị khỏi dữ liệu tài liệu.
 * @example const settings: PageSettings = { paper: 'A4', orientation: 'portrait', margin: 20 };
 */
export interface PageSettings {
  /** 対応用紙を A4 と Letter に限定する。
   * Giới hạn giấy hỗ trợ ở A4 và Letter. */
  readonly paper: 'A4' | 'Letter';
  /** 向きを寸法の入替えとして扱う。
   * Xử lý hướng bằng cách đổi chiều kích thước. */
  readonly orientation: 'portrait' | 'landscape';
  /** 四辺共通の余白を mm、0 から 50 の範囲で指定する。
   * Chỉ định lề chung bốn cạnh theo mm trong khoảng 0 đến 50. */
  readonly margin: number
}
/**
 * 既定の表示設定を共有し、保存文書の内容へ混ぜない。
 * Chia sẻ cấu hình hiển thị mặc định mà không trộn vào nội dung tài liệu lưu.
 * @example const settings = { ...defaultPageSettings, margin: 15 };
 */
export const defaultPageSettings: PageSettings = { paper: 'A4', orientation: 'portrait', margin: 20 };
/**
 * 余白を含む mm 寸法を値で計算し、不正な設定を表示へ渡さない。
 * Tính kích thước mm cùng lề dưới dạng giá trị để không đưa cấu hình sai vào hiển thị.
 * @param settings - 用紙、向き、mm 余白。
 * Giấy, hướng và lề mm.
 * @returns 全体と本文の mm 寸法、または INVALID_PAGE_SETTINGS。
 * Kích thước mm toàn trang và nội dung hoặc INVALID_PAGE_SETTINGS.
 * @example const result = pageDimensions(defaultPageSettings); if (!result.ok) throw new Error(result.error.code); const width = result.value.width;
 */
export function pageDimensions(settings: PageSettings): Result<{ width: number; height: number; contentWidth: number; contentHeight: number }> {
  if (!['A4', 'Letter'].includes(settings.paper) || !['portrait', 'landscape'].includes(settings.orientation) || !Number.isFinite(settings.margin) || settings.margin < 0 || settings.margin > 50) return failure('INVALID_PAGE_SETTINGS');
  const size: readonly [number, number] = settings.paper === 'A4' ? [210, 297] : [215.9, 279.4];
  const width = settings.orientation === 'portrait' ? size[0] : size[1];
  const height = settings.orientation === 'portrait' ? size[1] : size[0];
  return success({ width, height, contentWidth: width - settings.margin * 2, contentHeight: height - settings.margin * 2 });
}
/**
 * ページ表示と改ページ command を同じ設定に結び付ける。
 * Gắn hiển thị trang và command ngắt trang với cùng cấu hình.
 * @param settings - instance の表示設定。不正値は例外となる。
 * Cấu hình hiển thị instance; giá trị sai gây exception.
 * @returns ページ表示の plugin。
 * Plugin hiển thị trang.
 * @example const plugin = layout({ ...defaultPageSettings, margin: 15 });
 */
export function layout(settings: PageSettings = defaultPageSettings): Plugin {
  if (!pageDimensions(settings).ok) throw new Error('INVALID_PAGE_SETTINGS');
  return { id: 'layout', stylesheets: [new URL(stylesheetUrl, import.meta.url).href], commands: {
    insertPageBreak: { label: 'Insert page break', execute: context => insertBlock(context, [{ kind: 'page_break', attributes: { break_after: 'page' }, marks: [], text: null, children: 0 }]) },
  }, setup: editor => mountLayout(editor, settings) };
}
