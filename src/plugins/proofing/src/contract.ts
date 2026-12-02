import type { Plugin, Result } from '../../../browser/src/api/types';
/**
 * 連結した校正文を元の node へ対応させ、表示 DOM に依存しない。
 * Ánh xạ văn bản kiểm lỗi nối lại với node gốc để không phụ thuộc DOM hiển thị.
 * @example const range: ProofingRange = { path: [0, 0], start: 0, end: 5, language: 'en' };
 */
export interface ProofingRange {
  /** 修正時に元の text node を解決する。
   * Tra node text gốc khi sửa. */
  readonly path: readonly number[];
  /** 連結 text 内の UTF-16 開始位置を示す。
   * Chỉ vị trí bắt đầu UTF-16 trong text nối. */
  readonly start: number;
  /** 排他的な終端で元の文字範囲を復元する。
   * Dùng cuối loại trừ để khôi phục phạm vi ký tự gốc. */
  readonly end: number;
  /** node から継承した言語をサービスに伝える。
   * Truyền ngôn ngữ thừa kế từ node cho dịch vụ. */
  readonly language: string
}
/**
 * 校正対象を版に固定し、応答を別の文書へ適用しない。
 * Cố định đối tượng kiểm lỗi theo phiên bản để không áp phản hồi lên tài liệu khác.
 * @example const input: ProofingInput = { revision: 0, text: '', ranges: [], language: 'en' };
 */
export interface ProofingInput {
  /** 応答と現在文書の一致を確認する。
   * Kiểm tra phản hồi khớp tài liệu hiện tại. */
  readonly revision: number;
  /** text node を改行で結び、サービスが検査する平文を渡す。
   * Nối text node bằng xuống dòng để truyền văn bản thuần cho dịch vụ kiểm tra. */
  readonly text: string;
  /** 連結 text と node の対応を保持する。
   * Giữ ánh xạ giữa text nối và node. */
  readonly ranges: readonly ProofingRange[];
  /** 言語指定がない node の既定値を定める。
   * Xác định ngôn ngữ mặc định cho node chưa chỉ định. */
  readonly language: string
}
/**
 * 修正候補を元の文字範囲に固定し、誤った文字の置換を防ぐ。
 * Cố định đề xuất sửa theo phạm vi ký tự gốc để ngăn thay nhầm chữ.
 * @example const kind: Annotation['kind'] = 'spelling';
 */
export interface Annotation {
  /** 候補を一意に選択するために使う。
   * Dùng để chọn duy nhất một đề xuất. */
  readonly id: string;
  /** ProofingInput.ranges の index で元 node を指す。
   * Chỉ node gốc bằng chỉ số trong ProofingInput.ranges. */
  readonly range: number;
  /** range 内の UTF-16 開始位置に限定する。
   * Giới hạn ở vị trí bắt đầu UTF-16 trong range. */
  readonly from: number;
  /** range 内の排他的な終端に限定する。
   * Giới hạn ở cuối loại trừ trong range. */
  readonly to: number;
  /** 元文字列と一致させ、ずれた修正を拒否する。
   * Yêu cầu khớp chuỗi gốc để từ chối sửa lệch. */
  readonly text: string;
  /** 問題の理由を平文で説明する。
   * Giải thích lý do vấn đề bằng văn bản thuần. */
  readonly message: string;
  /** 綴りと文法を有限の分類で区別する。
   * Phân biệt chính tả và ngữ pháp bằng phân loại hữu hạn. */
  readonly kind: 'spelling' | 'grammar';
  /** 適用可能な置換文字列だけを許可し、空文字は削除を表す。
   * Chỉ cho phép chuỗi thay thế đã đề xuất; chuỗi rỗng biểu thị xóa. */
  readonly suggestions: readonly string[]
}
/**
 * 校正結果を元の版に結び付ける。
 * Gắn kết quả kiểm lỗi với phiên bản gốc.
 * @example const report: ProofingReport = { revision: 0, annotations: [] };
 */
export interface ProofingReport {
  /** 入力と同じ revision を要求する。
   * Yêu cầu revision giống đầu vào. */
  readonly revision: number;
  /** 検証済みの修正候補を一覧化する。
   * Liệt kê đề xuất sửa đã kiểm tra. */
  readonly annotations: readonly Annotation[]
}
/**
 * サービスの進行と検出数を混同しない。
 * Không nhầm tiến độ dịch vụ với số lỗi phát hiện.
 * @example const progress: ProofingProgress = { loaded: 1 };
 */
export interface ProofingProgress {
  /** 完了量を total と同じ単位で通知する。
   * Báo lượng hoàn tất cùng đơn vị với total. */
  readonly loaded: number;
  /** 全量が分かるときだけ進捗の分母を渡す。
   * Chỉ truyền tổng khi đã biết để làm mẫu số tiến độ. */
  readonly total?: number
}
/**
 * 呼出ごとの UI と中止を校正実装から分離する。
 * Tách UI và hủy theo lần gọi khỏi triển khai kiểm lỗi.
 * @example const options: ProofingOptions = { signal: controller.signal };
 */
export interface ProofingOptions {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal?: AbortSignal;
  /**
   * 応答前の進行を host が表示できるようにする。
   * Cho host hiển thị tiến độ trước khi có phản hồi.
   * @param value - 検証済みの進捗。
   * Tiến độ đã kiểm tra.
   * @returns 値なし。例外は PROOFING_PROGRESS_FAILED となる。
   * Không trả giá trị; exception thành PROOFING_PROGRESS_FAILED.
   * @example const options: ProofingOptions = { onProgress: value => { loaded = value.loaded; } };
   */
  readonly onProgress?: (value: ProofingProgress) => void
}
/**
 * 外部校正へ必要な中止と進捗だけを渡す。
 * Chỉ truyền hủy và tiến độ cần thiết cho kiểm lỗi ngoài.
 * @example context.signal.throwIfAborted();
 */
export interface ProofingContext {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal: AbortSignal;
  /**
   * サービスの待機中にも進捗を通知できるようにする。
   * Cho thông báo tiến độ cả khi chờ dịch vụ.
   * @param value - 非負の loaded と任意の total。
   * loaded không âm và total tùy chọn.
   * @returns 値なし。
   * Không trả giá trị.
   * @example context.progress({ loaded: 1 });
   */
  readonly progress: (value: ProofingProgress) => void
}
/**
 * 校正サービスの選択と通信を host の責務にする。
 * Giao host trách nhiệm chọn dịch vụ kiểm lỗi và giao tiếp.
 * @example const adapter: ProofingAdapter = { check: hostCheck };
 */
export interface ProofingAdapter {
  /**
   * snapshot の平文を検査し、editor を直接変更しない。
   * Kiểm tra văn bản thuần snapshot mà không sửa editor trực tiếp.
   * @param input - 版と node 対応を含む校正対象。
   * Đối tượng kiểm lỗi chứa phiên bản và ánh xạ node.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 同じ版の report と診断、または失敗。
   * Report cùng phiên bản và chẩn đoán hoặc thất bại.
   * @example const result = await adapter.check(input, context); if (!result.ok) throw new Error(result.error.code);
   */
  readonly check: (input: ProofingInput, context: ProofingContext) => Promise<Result<ProofingReport>>
}
/**
 * 校正の結果を一つの editor の版と寿命に限定する。
 * Giới hạn kết quả kiểm lỗi theo phiên bản và vòng đời của một editor.
 * @example const plugin = proofing(adapter); const result = await createEditor({ element, plugins: [plugin] }); if (!result.ok) { plugin.destroy(); throw new Error(result.error.code); } result.value.destroy();
 */
export interface Proofing extends Plugin {
  /**
   * 現在文書の平文を検査し、文書変更後の応答を拒否する。
   * Kiểm tra văn bản thuần tài liệu hiện tại và từ chối phản hồi sau khi tài liệu đổi.
   * @param language - 既定の校正言語 tag。
   * Tag ngôn ngữ kiểm lỗi mặc định.
   * @param options - 呼出単位の中止と進捗。
   * Hủy và tiến độ theo lần gọi.
   * @returns 現在版の候補、または中止・古い版などの失敗。
   * Đề xuất cho phiên bản hiện tại hoặc thất bại do hủy, phiên bản cũ và các lỗi khác.
   * @example const result = await plugin.check('vi'); if (!result.ok) throw new Error(result.error.code);
   */
  readonly check: (language: string, options?: ProofingOptions) => Promise<Result<ProofingReport>>;
  /**
   * 検証済み候補の値だけを適用し、任意の置換を許可しない。
   * Chỉ áp giá trị đề xuất đã kiểm tra để không cho thay thế tùy ý.
   * @param annotationId - 現在の report にある候補 id。
   * id đề xuất trong report hiện tại.
   * @param suggestion - その候補の suggestions に含まれる文字列。
   * Chuỗi thuộc suggestions của đề xuất đó.
   * @returns 確定変更、または古い候補や不正値の失敗。
   * Thay đổi đã chốt hoặc thất bại do đề xuất cũ hay giá trị sai.
   * @example const result = plugin.apply(annotation.id, annotation.suggestions[0]!); if (!result.ok) throw new Error(result.error.code);
   */
  readonly apply: (annotationId: string, suggestion: string) => Result<unknown>;
  /**
   * 進行中の検査と表示候補を取り消す。
   * Hủy kiểm tra đang chạy và đề xuất hiển thị.
   * @returns 値なし。進行中の呼出しは PROOFING_CANCELLED となる。
   * Không trả giá trị; lần gọi đang chạy thành PROOFING_CANCELLED.
   * @example plugin.cancel();
   */
  readonly cancel: () => void;
  /**
   * editor の寿命後に校正結果を適用させない。
   * Không cho áp kết quả kiểm lỗi sau vòng đời editor.
   * @returns 値なし。以後の操作は拒否する。
   * Không trả giá trị; từ chối thao tác về sau.
   * @example plugin.destroy();
   */
  readonly destroy: () => void;
}
