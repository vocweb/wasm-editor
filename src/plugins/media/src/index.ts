import type { Command, Plugin } from '../../../browser/src/api/types';
import { failure } from '../../../browser/src/api/types';
import { insertBlock } from '../../../browser/src/api/insert';

/**
 * 埋込み先を host が明示し、任意の外部 player を許可しない。
 * Host nêu rõ đích nhúng để không cho phép player ngoài tùy ý.
 * @example const provider: MediaProvider = { id: 'host', origin: 'https://media.example', embedURL: source => new URL('/embed' + source.pathname, source.origin) };
 */
export interface MediaProvider {
  /** 保存した provider と実装を結び付ける。
   * Gắn provider đã lưu với phần triển khai. */
  readonly id: string;
  /** source と変換先に同じ origin を要求する。
   * Yêu cầu source và đích chuyển đổi có cùng origin. */
  readonly origin: string;
  /**
   * host の URL 変換にも同じ policy を適用する。
   * Áp cùng policy cho chuyển đổi URL của host.
   * @param source - 検証対象の source URL。
   * URL nguồn cần kiểm tra.
   * @returns 同じ provider origin の埋込み URL。
   * URL nhúng cùng origin provider.
   * @example provider.embedURL(new URL(sourceURL));
   */
  readonly embedURL: (source: URL) => URL
}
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
  return { id: 'media', commands: { insertAudio: command('audio', 'Insert audio'), insertVideo: command('video', 'Insert video'), insertEmbed: command('embed', 'Insert embed') }, nodeViews: {
    media(element, record, schema) {
      const document = element.ownerDocument;
      const title = String(record.attributes.title ?? `${record.attributes.media_type ?? 'Media'} content`);
      const base = schema.policy.base_url ?? document.URL;
      const source = new URL(String(record.attributes.src), base);
      const fallback = document.createElement('a'); fallback.href = source.href; fallback.textContent = title; fallback.rel = 'noopener noreferrer';
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Load media';
      const status = document.createElement('p'); status.setAttribute('role', 'status'); status.textContent = 'Not loaded. Loading connects to the media source.';
      element.classList.add('we-media'); element.replaceChildren(fallback, status, button);
      let player: HTMLMediaElement | HTMLIFrameElement | undefined;
      let destroyed = false;
      const allowed = (url: URL): boolean => !url.username && !url.password && (url.protocol === 'https:' || url.origin === new URL(base).origin) && (url.origin === new URL(base).origin || schema.policy.media_origins.includes(url.origin));
      const load = () => {
        if (destroyed || player) return;
        if (!allowed(source)) { status.textContent = 'Media URL is not allowed.'; return; }
        if (record.attributes.media_type === 'embed') {
          const provider = providers.find(provider => provider.id === record.attributes.provider && provider.origin === source.origin);
          if (!provider) { status.textContent = 'This embed provider is unavailable.'; button.disabled = true; return; }
          let target: URL;
          try { target = provider.embedURL(new URL(source)); } catch { status.textContent = 'The embed URL is unavailable.'; return; }
          if (!allowed(target) || target.origin !== provider.origin) { status.textContent = 'The embed URL is not allowed.'; return; }
          const iframe = document.createElement('iframe'); iframe.title = title; iframe.referrerPolicy = 'no-referrer'; iframe.setAttribute('sandbox', 'allow-scripts allow-presentation'); iframe.allow = 'fullscreen'; iframe.src = target.href; player = iframe;
        } else {
          const type = record.attributes.media_type;
          if (type !== 'audio' && type !== 'video') { status.textContent = 'This media type is unavailable.'; return; }
          const media = document.createElement(type); media.controls = true; media.preload = 'metadata';
          media.addEventListener('loadedmetadata', () => { if (!destroyed) status.textContent = 'Media ready.'; });
          media.addEventListener('error', () => { if (!destroyed) status.textContent = 'Media could not be loaded. The original link is still available.'; });
          media.src = source.href; player = media;
        }
        player.addEventListener('load', () => { if (!destroyed) status.textContent = 'Media loaded.'; });
        element.append(player); button.hidden = true; status.textContent = 'Loading media…';
      };
      button.addEventListener('click', load);
      if (options.autoLoad) queueMicrotask(() => { if (!destroyed && element.isConnected) load(); });
      return () => {
        destroyed = true; button.removeEventListener('click', load);
        if (player) { player.removeAttribute('src'); if (player instanceof HTMLMediaElement) { player.pause(); player.load(); } player.remove(); }
      };
    },
  } };
}
