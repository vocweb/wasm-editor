import type { Result } from '../api/types';
import { failure, success } from '../api/types';

/**
 * 検証済み fragment の所有権を受け取り、HTML の検証と DOM の配置を分離する。
 * Nhận quyền sở hữu fragment đã kiểm tra để tách kiểm tra HTML khỏi đặt DOM.
 * @example const options: ContentMountOptions = { element, content: fragment, stylesheetUrl: '/sdk/wasme-style.css' };
 */
export interface ContentMountOptions {
  /** host の子だけを所有し、既存の記事を置換しない。
   * Chỉ sở hữu host con để không thay bài viết hiện có. */
  readonly element: HTMLElement;
  /** 呼出元で検証した内容を移し、文字列の安全性を推測しない。
   * Chuyển nội dung bên gọi đã kiểm tra, không suy đoán độ an toàn của chuỗi. */
  readonly content: DocumentFragment;
  /** 配送元を host が選び、記事から CSS 権限を取得しない。
   * Host chọn nguồn phân phối, không lấy quyền CSS từ bài viết. */
  readonly stylesheetUrl: string;
  /** 支援技術が複数の記事を区別できるようにする。
   * Giúp công nghệ hỗ trợ phân biệt nhiều bài viết. */
  readonly label?: string;
}

/**
 * CSS の準備と DOM の寿命を明示し、未装飾の描画を成功と混同させない。
 * Nêu rõ readiness CSS và vòng đời DOM để không nhầm hiển thị chưa định dạng với thành công.
 * @example const mounted = mountContent(options); const result = await mounted.ready; mounted.destroy();
 */
export interface ContentMount {
  /** 所有する host を返し、他の記事と区別する。
   * Trả host sở hữu để phân biệt với bài viết khác. */
  readonly host: HTMLElement;
  /** load/error を値で通知し、未処理 rejection を作らない。
   * Báo load/error bằng giá trị để không tạo rejection chưa xử lý. */
  readonly ready: Promise<Result<void>>;
  /** 所有 DOM と待機を解放し、二重破棄を許容する。
   * Giải phóng DOM sở hữu và trạng thái chờ, cho phép hủy hai lần.
   * @returns 値なし。
   * Không trả giá trị.
   * @example mounted.destroy();
   */
  destroy(): void;
}

/**
 * Shadow DOM に内容を直接配置し、外部 selector と slot による干渉を避ける。
 * Đặt nội dung trực tiếp vào Shadow DOM để tránh can thiệp qua selector ngoài và slot.
 * @param options - 検証済み fragment と信頼する CSS の配置先。
 * Fragment đã kiểm tra, CSS tin cậy và đích gắn.
 * @returns 所有 host、CSS の結果、冪等な破棄。
 * Host sở hữu, kết quả CSS và thao tác hủy idempotent.
 * @example const mounted = mountContent({ element, content: fragment, stylesheetUrl: '/sdk/wasme-style.css' }); const result = await mounted.ready;
 */
export function mountContent(options: ContentMountOptions): ContentMount {
  const document = options.element.ownerDocument, host = document.createElement('div');
  host.className = 'wasme-host';
  const shadow = host.attachShadow({ mode: 'open' }), link = document.createElement('link'), article = document.createElement('article');
  article.setAttribute('aria-label', options.label ?? 'Document');
  article.append(options.content);
  link.rel = 'stylesheet'; link.href = options.stylesheetUrl;
  let settle!: (result: Result<void>) => void, settled = false, destroyed = false;
  const ready = new Promise<Result<void>>(resolve => { settle = resolve; });
  const finish = (result: Result<void>) => {
    if (settled) return;
    settled = true; link.removeEventListener('load', loaded); link.removeEventListener('error', failed); settle(result);
  };
  const loaded = () => finish(success(undefined)), failed = () => finish(failure('CSS_LOAD_FAILED'));
  link.addEventListener('load', loaded); link.addEventListener('error', failed);
  shadow.append(link, article); options.element.append(host);
  return { host, ready, destroy() { if (destroyed) return; destroyed = true; finish(failure('DESTROYED')); host.remove(); } };
}

/**
 * fragment を同じ shadow root 内だけで解決し、CMS の router を変更しない。
 * Chỉ resolve fragment trong cùng shadow root để không đổi router CMS.
 * @param root - リンクと参照先を所有する shadow root。
 * Shadow root sở hữu link và đích tham chiếu.
 * @returns listener を外す冪等な cleanup。
 * Cleanup idempotent gỡ listener.
 * @example const cleanup = enhanceContentLinks(mounted.host.shadowRoot!); cleanup();
 */
export function enhanceContentLinks(root: ShadowRoot): () => void {
  const temporaryTargets = new Map<HTMLElement, () => void>();
  const click = (event: Event) => {
    const target = event.composedPath().find(node => (node as Element).nodeType === 1 && (node as Element).matches('a[href^="#"]')) as HTMLAnchorElement | undefined;
    if (!target || target.getRootNode() !== root) return;
    event.preventDefault();
    let id: string; try { id = decodeURIComponent(target.getAttribute('href')!.slice(1)); } catch { return; }
    const destination = root.getElementById(id);
    if (!(destination instanceof root.ownerDocument.defaultView!.HTMLElement)) return;
    destination.scrollIntoView({ block: 'nearest' });
    // tabindex を blur まで保ち、移動直後にブラウザーが focus を解除するのを防ぐ。
    // Giữ tabindex đến blur để trình duyệt không bỏ focus ngay sau khi điều hướng.
    if (!destination.hasAttribute('tabindex') && destination.tabIndex < 0) {
      destination.setAttribute('tabindex', '-1');
      const restore = () => {
        destination.removeEventListener('blur', restore);
        if (destination.getAttribute('tabindex') === '-1') destination.removeAttribute('tabindex');
        temporaryTargets.delete(destination);
      };
      temporaryTargets.set(destination, restore);
      destination.addEventListener('blur', restore, { once: true });
    }
    destination.focus({ preventScroll: true });
  };
  root.addEventListener('click', click);
  return () => { root.removeEventListener('click', click); for (const restore of temporaryTargets.values()) restore(); };
}
