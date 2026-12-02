export { ContentView } from '../../browser/src/content-view';
export type { ContentViewOptions } from '../../browser/src/content-view';
import { createContentView as createBrowserView } from '../../browser/src/content-view';
import type { ContentView, ContentViewOptions } from '../../browser/src/content-view';
import { composePlugins } from './compose-plugins';
import { languageTools } from '../../plugins/localization/src/index';
import { media } from '../../plugins/media/src/index';
import { failure } from '../../browser/src/api/types';
import type { Result } from '../../browser/src/api/types';

/**
 * 閲覧にも言語と media の宣言を渡し、編集時の意味を失わせない。
 * Truyền khai báo ngôn ngữ và media cho chế độ đọc để không mất ý nghĩa khi soạn.
 * @param options - 表示先、初期 HTML、表示用 plugin の上書き。
 * Đích hiển thị, HTML ban đầu và plugin thay thế cho hiển thị.
 * @returns 初期化済み view、または初期化や plugin 構成の失敗。
 * View đã khởi tạo hoặc thất bại do khởi tạo hay cấu hình plugin.
 * @example
 * const result = await createContentView({ element, html: '<p>Hello</p>' });
 * if (!result.ok) throw new Error(result.error.code);
 * result.value.destroy();
 */
export async function createContentView(options: ContentViewOptions): Promise<Result<ContentView>> {
  try { return await createBrowserView({ ...options, plugins: composePlugins([languageTools(), media()], options.plugins ?? []) }); }
  catch { return failure('INVALID_PLUGIN'); }
}
