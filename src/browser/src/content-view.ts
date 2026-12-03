import type { CoreHandle } from '../../wasm/pkg/wasm_editor.js';
import type { Diagnostic, EditorOptions, Result, Schema, View } from './api/types';
import { failure, success } from './api/types';
import { createCore, loadWasm, mounted } from './api/runtime';
import { Renderer } from './view/renderer';
import './ui/editor.css';

/**
 * 表示に必要な設定だけを受け取り、編集用の入力状態を持ち込まない。
 * Chỉ nhận cấu hình cần để hiển thị và không đưa trạng thái nhập liệu chỉnh sửa vào.
 * @example const options: ContentViewOptions = { element, html: '<p>Hello</p>' };
 */
export interface ContentViewOptions extends Pick<EditorOptions, 'element' | 'html' | 'schema' | 'plugins' | 'theme' | 'signal' | 'wasm'> {
  /** article を支援技術が識別できるようにする。
   * Giúp công nghệ hỗ trợ nhận diện article. */
  readonly label?: string
}

/**
 * 編集 UI を持たず、core の policy と renderer を編集時と共有する。
 * Không có UI chỉnh sửa và chia sẻ policy core cùng renderer với chế độ sửa.
 * @param core - 所有権を渡す初期化済み handle。通常は factory を使う。
 * Handle đã khởi tạo được chuyển quyền sở hữu; thông thường dùng factory.
 * @param element - mount 中に子 DOM を所有する表示先。
 * Đích hiển thị giao quyền sở hữu DOM con trong lúc gắn.
 * @param schema - core と一致する schema。
 * Schema khớp core.
 * @param view - core と一致する初期 view。
 * View ban đầu khớp core.
 * @param options - 表示と寿命の設定。
 * Cấu hình hiển thị và vòng đời.
 * @returns DOM と core の所有者となる読取専用 view。
 * View chỉ đọc sở hữu DOM và core.
 * @example const result = await createContentView({ element }); if (!result.ok) throw new Error(result.error.code); result.value.destroy();
 */
export class ContentView {
  private destroyed = false;
  private readonly original: Node[];
  private readonly originalClass: string;
  private readonly abort = new AbortController();
  private readonly surface: HTMLDivElement;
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
  constructor(private readonly core: CoreHandle, private readonly element: HTMLElement, schema: Schema, view: View, options: ContentViewOptions) {
    this.original = Array.from(element.childNodes);
    this.originalClass = element.className;
    this.surface = element.ownerDocument.createElement('div');
    this.surface.className = 'we-surface';
    this.surface.contentEditable = 'false';
    this.surface.setAttribute('role', 'article');
    this.surface.setAttribute('aria-label', options.label ?? 'Document');
    this.renderer = new Renderer(this.surface, schema, view, false, options.plugins);
    if (options.theme) this.renderer.root.outer.dataset.wasmeTheme = options.theme;
    this.diagnostics = view.diagnostics;
    if (options.theme) element.classList.add(options.theme);
    element.classList.add('we-editor', 'we-viewer');
    element.replaceChildren(this.surface);
    const highlight = options.plugins?.find(plugin => plugin.highlightCode)?.highlightCode;
    if (highlight) this.renderer.decorateCode(highlight, () => !this.destroyed);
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
    this.abort.abort();
    this.renderer.destroy();
    this.core.destroy(); this.core.free(); mounted.delete(this.element);
    try {
      this.renderer.root.children.length = 0;
      this.renderer.root.outer.textContent = '';
      this.surface.textContent = '';
      this.element.replaceChildren(...this.original);
    } finally { this.element.className = this.originalClass; }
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
  if (options.signal?.aborted) return failure('ABORTED');
  if (mounted.has(options.element)) return failure('ALREADY_MOUNTED');
  mounted.add(options.element);
  let core: CoreHandle | undefined;
  let created = false;
  try {
    await loadWasm(options);
    if (options.signal?.aborted) return failure('ABORTED');
    core = createCore(options);
    const view: View = JSON.parse(core.getView());
    const viewer = new ContentView(core, options.element, JSON.parse(core.getSchema()), view, options);
    created = true;
    return success(viewer, view.diagnostics);
  } catch (error) {
    core?.destroy(); core?.free();
    return failure(typeof error === 'string' ? error : error instanceof Error ? error.message : 'INTERNAL_ERROR');
  } finally { if (!created) mounted.delete(options.element); }
}
