/**
 * 接続先の変換を host に限定し、表示だけでは外部 player を作らない。
 * Chỉ host chuyển đổi đích kết nối, không tạo player ngoài khi chỉ hiển thị.
 * @example const provider: MediaProvider = { id: 'host', origin: 'https://media.example', embedURL: source => new URL('/embed' + source.pathname, source.origin) };
 */
export interface MediaProvider {
  /** 保存した provider と実装を結び付ける。
   * Gắn provider đã lưu với phần triển khai. */
  readonly id: string;
  /** source と変換先に同じ origin を要求する。
   * Yêu cầu nguồn và đích chuyển đổi có cùng origin. */
  readonly origin: string;
  /**
   * host の URL 変換にも接続 policy を適用する。
   * Áp policy kết nối cho cả chuyển đổi URL của host.
   * @param source - policy 検証済みの source URL。
   * URL nguồn đã được kiểm tra theo policy.
   * @returns 同じ provider origin の埋込み URL。
   * URL nhúng cùng origin provider.
   * @example provider.embedURL(new URL('https://media.example/clip'));
   */
  readonly embedURL: (source: URL) => URL
}

/**
 * 公開 HTML の metadata から権限を得ず、呼出元の policy だけを使う。
 * Không lấy quyền từ metadata HTML xuất bản, chỉ dùng policy của bên gọi.
 * @example const options: ContentMediaOptions = { baseURL: 'https://cms.example/article', allowedOrigins: ['https://media.example'] };
 */
export interface ContentMediaOptions {
  /** 相対 URL と同一 origin の判定を公開先の明示的な基準へ固定する。
   * Cố định việc resolve URL tương đối và xét cùng origin theo base rõ ràng của nơi xuất bản. */
  readonly baseURL: string;
  /** 保存 HTML が外部接続先を勝手に許可できないようにする。
   * Ngăn HTML đã lưu tự cấp quyền kết nối tới nguồn ngoài. */
  readonly allowedOrigins: readonly string[];
  /** 任意の embed URL ではなく host の変換処理だけを許可する。
   * Chỉ cho phép chuyển đổi của host thay vì URL nhúng tùy ý. */
  readonly providers?: readonly MediaProvider[]
}

const initialStatus = 'Not loaded. Loading connects to the media source.';
const controllers = new WeakMap<HTMLElement, () => void>();

/**
 * 同じ card を編集と公開で使い、同意前のネットワーク接続を避ける。
 * Dùng cùng card khi chỉnh sửa và xuất bản để tránh kết nối mạng trước đồng ý.
 * @param element - semantic metadata を保持する card の要素。
 * Phần tử card giữ metadata semantic.
 * @param source - policy 検証済みの参照先 URL。
 * URL đích đã được kiểm tra theo policy.
 * @param title - source link に安全な平文で表示する説明。
 * Mô tả hiển thị bằng văn bản thuần an toàn trên liên kết nguồn.
 * @returns player や listener を作らずに card を更新する。
 * Cập nhật card mà không tạo player hoặc listener.
 * @example buildContentMediaCard(figure, 'https://media.example/clip', 'Video clip');
 */
export function buildContentMediaCard(element: HTMLElement, source: string, title: string): void {
  const document = element.ownerDocument;
  const fallback = document.createElement('a'); fallback.setAttribute('href', source); fallback.textContent = title; fallback.rel = 'noopener noreferrer';
  const status = document.createElement('p'); status.setAttribute('role', 'status'); status.textContent = initialStatus;
  const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Load media'; button.disabled = true;
  element.classList.add('wasme-media'); element.replaceChildren(fallback, status, button);
}

/**
 * listener の所有期間を限定し、再適用や破棄で player を残さない。
 * Giới hạn vòng đời listener để không giữ player khi gắn lại hoặc hủy.
 * @param root - 自身を含む media card の探索範囲。
 * Phạm vi tìm card media, bao gồm chính phần tử gốc.
 * @param options - 保存 HTML とは独立した接続 policy。
 * Policy kết nối độc lập với HTML đã lưu.
 * @returns listener と player を片付ける冪等な関数。読込みは利用者の操作まで待つ。
 * Hàm dọn listener và player có tính idempotent. Chờ thao tác người dùng trước khi tải.
 * @example const cleanup = enhanceContentMedia(shadowRoot, { baseURL: 'https://cms.example/article', allowedOrigins: [] }); cleanup();
 */
export function enhanceContentMedia(root: ParentNode, options: ContentMediaOptions): () => void {
  const base = new URL(options.baseURL), providers = options.providers ?? [];
  const allowed = (url: URL): boolean => !url.username && !url.password && (url.protocol === 'https:' || url.origin === base.origin) && (url.origin === base.origin || options.allowedOrigins.includes(url.origin));
  const selector = '[data-node-type="media"].wasme-media';
  const cards = Array.from(root.querySelectorAll<HTMLElement>(selector));
  if ((root as Node).nodeType === 1 && (root as Element).matches(selector)) cards.unshift(root as HTMLElement);
  const cleanups: (() => void)[] = [];
  for (const element of cards) {
    controllers.get(element)?.();
    const button = element.querySelector<HTMLButtonElement>(':scope > button[type="button"]');
    const status = element.querySelector<HTMLElement>(':scope > p[role="status"]');
    if (!button || !status) continue;
    button.disabled = true; button.hidden = false; status.textContent = initialStatus;
    let source: URL;
    try { source = new URL(element.getAttribute('data-media-src') ?? '', base); }
    catch { status.textContent = 'Media URL is not allowed.'; continue; }
    if (!element.hasAttribute('data-media-src') || !allowed(source)) { status.textContent = 'Media URL is not allowed.'; continue; }
    const type = element.getAttribute('data-media-type');
    const provider = providers.find(provider => provider.id === element.getAttribute('data-provider') && provider.origin === source.origin);
    if (type === 'embed' && !provider) { status.textContent = 'This embed provider is unavailable.'; continue; }
    if (type !== 'embed' && type !== 'audio' && type !== 'video') { status.textContent = 'This media type is unavailable.'; continue; }
    const title = element.getAttribute('title') ?? `${type} content`;
    let player: HTMLMediaElement | HTMLIFrameElement | undefined, destroyed = false;
    const load = () => {
      if (destroyed || player) return;
      if (type === 'embed') {
        let target: URL;
        try { target = provider!.embedURL(new URL(source)); } catch { status.textContent = 'The embed URL is unavailable.'; return; }
        if (!allowed(target) || target.origin !== provider!.origin) { status.textContent = 'The embed URL is not allowed.'; return; }
        const iframe = element.ownerDocument.createElement('iframe'); iframe.title = title; iframe.referrerPolicy = 'no-referrer'; iframe.setAttribute('sandbox', 'allow-scripts allow-presentation'); iframe.allow = 'fullscreen'; iframe.src = target.href; player = iframe;
      } else {
        const media = element.ownerDocument.createElement(type); media.controls = true; media.preload = 'metadata';
        media.onloadedmetadata = () => { if (!destroyed) status.textContent = 'Media ready.'; };
        media.onerror = () => { if (!destroyed) status.textContent = 'Media could not be loaded. The original link is still available.'; };
        media.src = source.href; player = media;
      }
      player.onload = () => { if (!destroyed) status.textContent = 'Media loaded.'; };
      element.append(player); button.hidden = true; status.textContent = 'Loading media…';
    };
    const cleanup = () => {
      if (destroyed) return;
      destroyed = true; button.removeEventListener('click', load); button.disabled = true; button.hidden = false; status.textContent = initialStatus;
      if (player) {
        player.onload = null; player.removeAttribute('src');
        if (player.tagName !== 'IFRAME') { const media = player as HTMLMediaElement; media.onloadedmetadata = null; media.onerror = null; media.pause(); media.load(); }
        player.remove(); player = undefined;
      }
      if (controllers.get(element) === cleanup) controllers.delete(element);
    };
    controllers.set(element, cleanup); cleanups.push(cleanup);
    button.addEventListener('click', load); button.disabled = false;
  }
  return () => { for (const cleanup of cleanups) cleanup(); };
}
