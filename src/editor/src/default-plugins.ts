import type { Plugin } from '../../browser/src/api/types';
import { formatting } from '../../plugins/formatting/src/index';
import { spoiler } from '../../plugins/spoiler/src/index';
import { lists } from '../../plugins/lists/src/index';
import { links } from '../../plugins/links/src/index';
import { code } from '../../plugins/code/src/index';
import { table } from '../../plugins/table/src/index';
import { image } from '../../plugins/image/src/index';
import { media } from '../../plugins/media/src/index';
import { writing } from '../../plugins/writing/src/index';
import { search } from '../../plugins/search/src/index';
import { templates } from '../../plugins/templates/src/index';
import { languageTools } from '../../plugins/localization/src/index';
import { clipboard } from '../../plugins/clipboard/src/index';
import { documentTools } from '../../plugins/document/src/index';
import { layout } from '../../plugins/layout/src/index';
import { composePlugins } from './compose-plugins';

/**
 * 一時状態を instance 間で共有しないよう、標準 plugin を毎回生成する。
 * Tạo plugin chuẩn mỗi lần để không chia sẻ trạng thái tạm giữa các instance.
 * @param overrides - 同じ id の標準 plugin を置換し、新しい id を追加する宣言。
 * Khai báo thay plugin chuẩn cùng id và thêm id mới.
 * @returns 合成済みの plugin 列。overrides 内の重複 id は例外となる。
 * Dãy plugin đã ghép; id trùng trong overrides gây exception.
 * @example const plugins = defaultPlugins([localize({ undo: 'Hoàn tác' })]);
 */
export function defaultPlugins(overrides: readonly Plugin[] = []): readonly Plugin[] {
  return composePlugins([formatting(), spoiler(), lists(), links(), code(), table(), image(), media(), writing(), search(), templates(), languageTools(), clipboard(), documentTools(), layout()], overrides);
}
