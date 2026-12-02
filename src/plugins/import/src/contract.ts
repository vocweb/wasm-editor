import type { Plugin, Result } from '../../../browser/src/api/types';
import type { Asset } from '../../asset-manager/src/contract';

/**
 * 変換の進行を host が表示し、完了結果とは区別する。
 * Cho host hiển thị tiến độ chuyển đổi riêng với kết quả hoàn tất.
 * @example const progress: ImportProgress = { loaded: 1, total: 3 };
 */
export interface ImportProgress {
  /** 完了量を total と同じ単位で通知する。
   * Báo lượng hoàn tất cùng đơn vị với total. */
  readonly loaded: number;
  /** 全量が分かるときだけ進捗の分母を渡す。
   * Chỉ truyền tổng khi đã biết để làm mẫu số tiến độ. */
  readonly total?: number;
  /** 変換段階を表示用に伝え、成功判定には使わない。
   * Truyền giai đoạn để hiển thị, không dùng đánh giá thành công. */
  readonly phase?: string
}
/**
 * 変換の中止と進捗を host のサービス境界へ渡す。
 * Truyền hủy và tiến độ chuyển đổi qua biên dịch vụ host.
 * @example context.signal.throwIfAborted();
 */
export interface ImportContext {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal: AbortSignal;
  /**
   * 変換の待機中にも進捗を host へ返す。
   * Trả tiến độ cho host cả khi đang chờ chuyển đổi.
   * @param value - 非負の loaded と任意の全量・段階。
   * loaded không âm cùng tổng và giai đoạn tùy chọn.
   * @returns 値なし。
   * Không trả giá trị.
   * @example context.progress({ loaded: 1 });
   */
  readonly progress: (value: ImportProgress) => void
}
/**
 * 呼出元ごとの中止と進捗表示を変換実装から分離する。
 * Tách hủy và hiển thị tiến độ từng bên gọi khỏi triển khai chuyển đổi.
 * @example const options: ImportOptions = { signal: controller.signal };
 */
export interface ImportOptions {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal?: AbortSignal;
  /**
   * UI 更新を変換処理へ埋め込まずに進捗を受け取る。
   * Nhận tiến độ mà không nhúng cập nhật UI vào chuyển đổi.
   * @param value - 検証済みの進捗。
   * Tiến độ đã kiểm tra.
   * @returns 値なし。例外は IMPORT_PROGRESS_FAILED となる。
   * Không trả giá trị; exception trở thành IMPORT_PROGRESS_FAILED.
   * @example const options: ImportOptions = { onProgress: value => { loaded = value.loaded; } };
   */
  readonly onProgress?: (value: ImportProgress) => void
}
/**
 * Office 変換を host に委ね、browser 内で archive を展開しない。
 * Giao chuyển đổi Office cho host, không giải nén archive trong browser.
 * @example const input: OfficeInput = { file, name: 'letter.docx', format: 'docx' };
 */
export interface OfficeInput {
  /** 変換サービスへ渡す元 bytes を保持する。
   * Giữ bytes gốc để truyền cho dịch vụ chuyển đổi. */
  readonly file: Blob;
  /** format と一致する拡張子で入力の取り違えを防ぐ。
   * Dùng phần mở rộng khớp format để tránh nhầm đầu vào. */
  readonly name: string;
  /** R1 の Office 入力を docx と dotx に限定する。
   * Giới hạn đầu vào Office R1 ở docx và dotx. */
  readonly format: 'docx' | 'dotx'
}
/**
 * 変換 HTML と画像情報を一緒に検証し、無関係な外部画像を挿入させない。
 * Kiểm tra HTML chuyển đổi cùng thông tin ảnh để không chèn ảnh ngoài không liên quan.
 * @example const converted: ConvertedDocument = { html: '<p>Hello</p>', assets: [] };
 */
export interface ConvertedDocument {
  /** 最終的に editor の parser に通す HTML を返す。
   * Trả HTML sẽ đi qua parser của editor. */
  readonly html: string;
  /** HTML の画像 id と永続 URL を照合するために返す。
   * Trả dữ liệu để đối chiếu id ảnh và URL bền vững trong HTML. */
  readonly assets: readonly Asset[]
}
/**
 * browser が保証できない archive の安全性を変換サービスの責務にする。
 * Giao dịch vụ chuyển đổi trách nhiệm an toàn archive mà browser không thể bảo đảm.
 * @example const adapter: DocumentAdapter = { convert: hostConvert };
 */
export interface DocumentAdapter {
  /**
   * 変換側がマクロ・XML 実体・展開爆弾・外部取得を遮断し、展開量を制限する。
   * Converter phải chặn macro, XML entity, bom giải nén và tải ngoài, đồng thời giới hạn lượng giải nén.
   * @param input - docx または dotx の元ファイル。
   * Tệp docx hoặc dotx gốc.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 永続画像を含む変換結果と損失診断、または失敗。
   * Kết quả chuyển đổi chứa ảnh bền vững cùng chẩn đoán tổn thất hoặc thất bại.
   * @example const result = await adapter.convert(input, context); if (!result.ok) throw new Error(result.error.code);
   */
  readonly convert: (input: OfficeInput, context: ImportContext) => Promise<Result<ConvertedDocument>>;
}
/**
 * 一つの editor に変換を結び付け、古い文書への遅延挿入を拒否する。
 * Gắn chuyển đổi với một editor và từ chối chèn trễ vào tài liệu cũ.
 * @example const plugin = documentImport(adapter); const result = await createEditor({ element, plugins: [plugin] }); if (!result.ok) { plugin.destroy(); throw new Error(result.error.code); } result.value.destroy();
 */
export interface DocumentImport extends Plugin {
  /**
   * 変換後も revision を照合し、変更済みの選択へ結果を挿入させない。
   * Đối chiếu revision sau chuyển đổi để không chèn kết quả vào vùng chọn đã thay đổi.
   * @param input - 非空の Office ファイルと一致する名前・形式。
   * Tệp Office không rỗng cùng tên và định dạng khớp.
   * @param options - 呼出単位の中止と進捗。
   * Hủy và tiến độ của lần gọi.
   * @returns 挿入済みの変換結果、または中止・古い結果・検証失敗。
   * Kết quả chuyển đổi đã chèn hoặc thất bại do hủy, kết quả cũ hay kiểm tra.
   * @example const result = await plugin.importFile(input); if (!result.ok) throw new Error(result.error.code);
   */
  readonly importFile: (input: OfficeInput, options?: ImportOptions) => Promise<Result<ConvertedDocument>>;
  /**
   * 待機中の変換を解決し、非協調サービスを待ち続けない。
   * Kết thúc chờ chuyển đổi để không chờ mãi dịch vụ không hợp tác.
   * @returns 値なし。進行中の呼出しは IMPORT_CANCELLED となる。
   * Không trả giá trị; lần gọi đang chạy thành IMPORT_CANCELLED.
   * @example plugin.cancel();
   */
  readonly cancel: () => void;
  /**
   * editor の寿命後に結果を使わせない。
   * Không cho dùng kết quả sau vòng đời editor.
   * @returns 値なし。以後の変換は拒否する。
   * Không trả giá trị; từ chối chuyển đổi về sau.
   * @example plugin.destroy();
   */
  readonly destroy: () => void;
}
