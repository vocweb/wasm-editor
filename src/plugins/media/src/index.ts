import type { Command, Plugin, StaticNodeView } from '../../../browser/src/api/types';
import { failure } from '../../../browser/src/api/types';
import { insertBlock } from '../../../browser/src/api/insert';

import { buildContentMediaCard, enhanceContentMedia } from '../../../browser/src/content/media';
import type { MediaProvider } from '../../../browser/src/content/media';
/**
 * 外部接続の許可と開始時点を host が選べるようにする。
 * Cho host chọn quyền kết nối ngoài và thời điểm bắt đầu.
 * @example const options: MediaOptions = { autoLoad: false };
 */
export interface MediaOptions {
  /** 埋込みを対応 provider の明示的な集合に限定する。
   * Giới hạn nhúng ở tập provider hỗ trợ được nêu rõ. */
  readonly providers?: readonly MediaProvider[];
  /** 既定では利用者の読込操作を待ち、true のときだけ自動接続する。
   * Mặc định chờ người dùng tải, chỉ tự kết nối khi true. */
  readonly autoLoad?: boolean
}

const staticMediaView: StaticNodeView = (element, record, schema) => {
  const value = String(record.attributes.src);
  let source = value;
  if (!value.startsWith('#')) {
    try { source = new URL(value).href; }
    catch {
      if (!schema.policy.base_url) throw new Error('PUBLISH_BASE_URL_REQUIRED');
      source = new URL(value, schema.policy.base_url).href;
    }
  }
  buildContentMediaCard(element, source, String(record.attributes.title ?? `${record.attributes.media_type ?? 'Media'} content`));
};

/**
 * media の表示と command をまとめ、再描画時に player の資源を片付ける。
 * Gộp hiển thị media và command, dọn tài nguyên player khi vẽ lại.
 * @param options - 許可 provider と外部接続の開始方針。
 * Provider cho phép và chính sách bắt đầu kết nối ngoài.
 * @returns media plugin。
 * Plugin media.
 * @example const plugin = media({ autoLoad: false });
 */
export function media(options: MediaOptions = {}): Plugin {
  const providers = options.providers ?? [];
  const command = (type: 'audio' | 'video' | 'embed', label: string): Command => ({ label, input: { label: `${type === 'embed' ? 'Embed' : type === 'audio' ? 'Audio' : 'Video'} URL` },
    ...(type === 'embed' ? { state: () => ({ enabled: providers.length > 0, active: false, mixed: false, ...(providers.length ? {} : { reason: 'No embed provider configured' }) }) } : {}),
    execute(context, value = '') {
      const attributes: Record<string, string> = { src: value, media_type: type };
      if (type === 'embed') {
        let url: URL; try { url = new URL(value, context.schema.policy.base_url ?? 'https://invalid.local'); } catch { return failure('INVALID_MEDIA_URL'); }
        const provider = providers.find(provider => provider.origin === url.origin);
        if (!provider) return failure('MEDIA_PROVIDER_REQUIRED');
        attributes.provider = provider.id;
      }
      return insertBlock(context, [{ kind: 'media', attributes, marks: [], text: null, children: 0 }]);
    } });
  return { id: 'media', commands: { insertAudio: command('audio', 'Insert audio'), insertVideo: command('video', 'Insert video'), insertEmbed: command('embed', 'Insert embed') }, staticNodeViews: { media: staticMediaView }, nodeViews: {
    media(element, record, schema) {
      const base = schema.policy.base_url ?? element.ownerDocument.URL;
      const source = new URL(String(record.attributes.src), base);
      buildContentMediaCard(element, source.href, String(record.attributes.title ?? `${record.attributes.media_type ?? 'Media'} content`));
      const cleanup = enhanceContentMedia(element, { baseURL: base, allowedOrigins: schema.policy.media_origins, providers });
      let destroyed = false;
      if (options.autoLoad) queueMicrotask(() => { if (!destroyed && element.isConnected) element.querySelector<HTMLButtonElement>(':scope > button')?.click(); });
      return () => { destroyed = true; cleanup(); };
    },
  } };
}
