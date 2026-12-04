import type { CoreHandle } from '../../wasm/pkg/wasm_editor.js';
import type { Diagnostic, EditorOptions, Result, Schema, View } from './api/types';
import { failure, success } from './api/types';
import { abortable, acquireMount, assertMountLive, createCore, loadWasm } from './api/runtime';
import { Renderer } from './view/renderer';
import { disposeAll, mountUI } from './dom-context';
import { loadStylesheets, resolveStylesheets } from './ui/stylesheets';
import { enhanceContentLinks } from './content/mount';

/**
 * 表示に必要な設定だけを受け取り、編集用の入力状態を持ち込まない。
 * Chỉ nhận cấu hình cần để hiển thị và không đưa trạng thái nhập liệu chỉnh sửa vào.
 * @example const options: ContentViewOptions = { element, html: '<p>Hello</p>' };
 */
export interface ContentViewOptions extends Pick<EditorOptions, 'element' | 'html' | 'schema' | 'plugins' | 'theme' | 'signal' | 'wasm' | 'stylesheets'> {
  /** article を支援技術が識別できるようにする。
   * Giúp công nghệ hỗ trợ nhận diện article. */
  readonly label?: string
}

/**
 * 編集 UI を持たず、core の policy と renderer を編集時と共有する。
 * Không có UI chỉnh sửa và chia sẻ policy core cùng renderer với chế độ sửa.
 * @param core - 所有権を渡す初期化済み handle。通常は factory を使う。
 * Handle đã khởi tạo được chuyển quyền sở hữu; thông thường dùng factory.
 * @param schema - core と一致する schema。
 * Schema khớp core.
 * @param view - core と一致する初期 view。
 * View ban đầu khớp core.
 * @param options - 表示と寿命の設定。
 * Cấu hình hiển thị và vòng đời.
 * @param owned - factory が確保した instance 専用 DOM。
 * DOM riêng của instance do factory giữ quyền sở hữu.
 * @param releaseMount - 現在の lease だけを解放する関数。
 * Hàm chỉ nhả lease hiện tại.
 * @returns DOM と core の所有者となる読取専用 view。
 * View chỉ đọc sở hữu DOM và core.
 * @example const result = await createContentView({ element }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
 */
export class ContentView {
  private destroyed = false;
  private readonly abort = new AbortController();
  /** 記事を root 内で参照し、document 全体を検索させない。
   * Tham chiếu bài viết trong root, không tìm toàn document. */
  readonly surface: HTMLDivElement;
  /** plugin と preview が同じ所有 shell を使えるようにする。
   * Cho plugin và preview dùng cùng shell sở hữu. */
  readonly ui: HTMLDivElement;
  /** 呼出元の mount を内部 shell と区別する。
   * Phân biệt mount của bên gọi với shell nội bộ. */
  readonly element: HTMLElement;
  /** preview の CSS 配信先を再解決せず共有する。
   * Chia sẻ nguồn CSS preview mà không resolve lại. */
  readonly stylesheets: { readonly ui: string; readonly content: string };
  private readonly linksCleanup: () => void;
  private readonly renderer: Renderer;
  /** 初期正規化の損失を表示成功と分けて確認できるようにする。
   * Cho kiểm tra tổn thất chuẩn hóa ban đầu riêng với việc hiển thị thành công. */
  readonly diagnostics: readonly Diagnostic[];
  /**
   * 初期化済み handle の所有を引き受けるため、通常は createContentView を使う。
   * Nhận sở hữu handle đã khởi tạo nên thông thường dùng createContentView.
   * @param core - 所有権を渡す初期化済み handle。
   * Handle đã khởi tạo được chuyển quyền sở hữu.
   * @param element - 元の子 DOM を復元する mount 先。
   * Đích gắn có DOM con gốc sẽ được phục hồi.
   * @param schema - handle と一致する schema。
   * Schema khớp handle.
   * @param view - handle と一致する初期 view。
   * View ban đầu khớp handle.
   * @param options - 表示と寿命の設定。
   * Cấu hình hiển thị và vòng đời.
   * @example const result = await createContentView({ element }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
   */
  private constructor(private readonly core: CoreHandle, schema: Schema, view: View, options: ContentViewOptions, private readonly owned: ReturnType<typeof mountUI>, private readonly releaseMount: () => void) {
    this.element = options.element;
    this.ui = owned.ui;
    this.stylesheets = Object.freeze(resolveStylesheets(options.stylesheets, this.element.ownerDocument.baseURI));
    this.surface = this.element.ownerDocument.createElement('div');
    this.surface.className = 'wasme-surface';
    this.surface.contentEditable = 'false';
    this.surface.setAttribute('role', 'article');
    this.surface.setAttribute('aria-label', options.label ?? 'Document');
    this.renderer = new Renderer(this.surface, schema, view, false, options.plugins);
    this.diagnostics = view.diagnostics;
    if (options.theme) {
      this.renderer.root.outer.dataset.wasmeTheme = options.theme;
      this.ui.dataset.wasmeTheme = options.theme;
    }
    this.ui.append(this.surface);
    this.linksCleanup = enhanceContentLinks(owned.root);
    if (options.signal) options.signal.addEventListener('abort', () => this.destroy(), { once: true, signal: this.abort.signal });
  }
  /**
   * 所有資源を解放し、元の子 DOM と class に戻して再 mount を可能にする。
   * Giải phóng tài nguyên sở hữu và trả DOM con cùng class gốc để có thể gắn lại.
   * @returns 値なし。破棄済みなら追加処理しない。
   * Không trả giá trị; không xử lý thêm nếu đã hủy.
   * @example view.destroy();
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    disposeAll([
      () => this.abort.abort(),
      this.linksCleanup,
      () => this.renderer.destroy(),
      () => this.core.destroy(),
      () => this.core.free(),
      () => this.owned.restore(),
      this.releaseMount,
    ]);
  }
  /** CSS 準備より前に handle を公開せず、abort は共有 Wasm を止めない。
   * Không công khai handle trước khi CSS sẵn sàng; abort không dừng Wasm dùng chung.
   * @param options - 接続済み mount と表示の設定。
   * Cấu hình mount đã kết nối và hiển thị.
   * @returns CSS 準備済み viewer、または初期化の失敗。
   * Viewer có CSS sẵn sàng hoặc thất bại khởi tạo.
   * @example const result = await ContentView.create({ element }); if (result.ok) result.value.destroy();
   */
  static async create(options: ContentViewOptions): Promise<Result<ContentView>> {
    if (options.signal?.aborted) return failure('ABORTED');
    if (!options.element.isConnected) return failure('MOUNT_NOT_CONNECTED');
    const release = acquireMount(options.element);
    if (!release) return failure('ALREADY_MOUNTED');
    let core: CoreHandle | undefined;
    let owned: ReturnType<typeof mountUI> | undefined;
    let viewer: ContentView | undefined;
    let ready = false;
    try {
      await abortable(loadWasm(options), options.signal);
      assertMountLive(options);
      core = createCore(options);
      const view: View = JSON.parse(core.getView());
      owned = mountUI(options.element, true);
      viewer = new ContentView(core, JSON.parse(core.getSchema()), view, options, owned, release);
      core = undefined;
      assertMountLive(options);
      await loadStylesheets(owned.root, [viewer.stylesheets.ui, viewer.stylesheets.content, ...(options.plugins ?? []).flatMap(plugin => plugin.stylesheets ?? [])], viewer.abort.signal);
      assertMountLive(options);
      if (viewer.destroyed) throw new Error('DESTROYED');
      const highlight = options.plugins?.find(plugin => plugin.highlightCode)?.highlightCode;
      if (highlight) viewer.renderer.decorateCode(highlight, () => !viewer!.destroyed);
      if (options.signal?.aborted) throw new Error('ABORTED');
      if (viewer.destroyed) throw new Error('DESTROYED');
      ready = true;
      return success(viewer, view.diagnostics);
    } catch (error) { return failure(options.signal?.aborted ? 'ABORTED' : typeof error === 'string' ? error : error instanceof Error ? error.message : 'INTERNAL_ERROR'); }
    finally {
      if (!ready) try {
        if (viewer) viewer.destroy();
        else disposeAll([() => core?.destroy(), () => core?.free(), () => owned?.restore(), release]);
      } catch (cleanup) { console.error('Wasm Editor cleanup failed', cleanup); }
    }
  }
}

/**
 * 初期 HTML を core で検証してから DOM の所有を引き受ける。
 * Kiểm tra HTML ban đầu trong core trước khi nhận sở hữu DOM.
 * @param options - mount 先、HTML、schema、表示拡張。
 * Đích gắn, HTML, schema và phần mở rộng hiển thị.
 * @returns view と診断、または初期化失敗。
 * View cùng chẩn đoán hoặc thất bại khởi tạo.
 * @example const result = await createContentView({ element, html: '<p>Hello</p>' }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
 */
export async function createContentView(options: ContentViewOptions): Promise<Result<ContentView>> {
  return ContentView.create(options);
}
