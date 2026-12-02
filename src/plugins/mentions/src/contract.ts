import type { Plugin, Result } from '../../../browser/src/api/types';
/**
 * 表示名と永続識別子を分け、名前の変更で参照先を変えない。
 * Tách tên hiển thị với mã bền vững để đổi tên không đổi đích tham chiếu.
 * @example const mention: Mention = { id: 'person:1', label: 'An' };
 */
export interface Mention {
  /** 保存する参照先を安定した id で識別する。
   * Nhận diện đích tham chiếu lưu bằng id ổn định. */
  readonly id: string;
  /** HTML として扱わない表示文字列を渡す。
   * Truyền chuỗi hiển thị không được xử lý như HTML. */
  readonly label: string
}
/**
 * host の検索サービスに有限の結果を要求する。
 * Yêu cầu dịch vụ tìm kiếm host trả kết quả hữu hạn.
 * @example const query: MentionQuery = { text: 'An', limit: 50 };
 */
export interface MentionQuery {
  /** 検索語を source へ渡し、SDK に検索基盤を持たせない。
   * Truyền từ tìm cho source để SDK không giữ hạ tầng tìm kiếm. */
  readonly text: string;
  /** 結果件数を制限し、plugin は 50 を渡す。
   * Giới hạn số kết quả; plugin truyền 50. */
  readonly limit: number
}
/**
 * 検索の進行を結果件数と別に通知する。
 * Thông báo tiến độ tìm kiếm riêng với số kết quả.
 * @example const progress: MentionProgress = { loaded: 1 };
 */
export interface MentionProgress {
  /** 完了量を total と同じ単位で通知する。
   * Báo lượng hoàn tất cùng đơn vị với total. */
  readonly loaded: number;
  /** 全量が分かるときだけ進捗の分母を渡す。
   * Chỉ truyền tổng khi đã biết để làm mẫu số tiến độ. */
  readonly total?: number
}
/**
 * source へ中止と進捗の窓口だけを渡す。
 * Chỉ truyền cửa sổ hủy và tiến độ cho source.
 * @example context.signal.throwIfAborted();
 */
export interface MentionContext {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal: AbortSignal;
  /**
   * 非同期検索の進行を host UI へ返す。
   * Trả tiến độ tìm bất đồng bộ cho UI host.
   * @param value - 非負の loaded と任意の total。
   * loaded không âm và total tùy chọn.
   * @returns 値なし。
   * Không trả giá trị.
   * @example context.progress({ loaded: 1 });
   */
  readonly progress: (value: MentionProgress) => void
}
/**
 * 呼出単位の UI と中止を source 実装から分離する。
 * Tách UI và hủy theo lần gọi khỏi triển khai source.
 * @example const options: MentionOptions = { signal: controller.signal };
 */
export interface MentionOptions {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal?: AbortSignal;
  /**
   * 結果が届く前の進行を host が表示できるようにする。
   * Cho host hiển thị tiến độ trước khi nhận kết quả.
   * @param value - 検証済み進捗。
   * Tiến độ đã kiểm tra.
   * @returns 値なし。例外は MENTION_PROGRESS_FAILED となる。
   * Không trả giá trị; exception thành MENTION_PROGRESS_FAILED.
   * @example const options: MentionOptions = { onProgress: value => { loaded = value.loaded; } };
   */
  readonly onProgress?: (value: MentionProgress) => void
}
/**
 * 参照先の検索を host に委ね、SDK に利用者 directory を持たせない。
 * Giao host tìm đích tham chiếu để SDK không giữ danh bạ người dùng.
 * @example const source: MentionSource = { query: hostQuery };
 */
export interface MentionSource {
  /**
   * 検索結果を値で返し、外部サービスの失敗を通常の分岐にする。
   * Trả kết quả tìm dưới dạng giá trị để thất bại dịch vụ ngoài là nhánh thông thường.
   * @param query - 検索語と最大件数。
   * Từ tìm và số lượng tối đa.
   * @param context - 中止と進捗。
   * Hủy và tiến độ.
   * @returns 重複しない id の候補列、または失敗。
   * Dãy ứng viên có id không trùng hoặc thất bại.
   * @example const result = await source.query(query, context); if (!result.ok) throw new Error(result.error.code);
   */
  readonly query: (query: MentionQuery, context: MentionContext) => Promise<Result<readonly Mention[]>>
}
/**
 * 候補と文書 revision を結び付け、古い候補の誤挿入を防ぐ。
 * Gắn ứng viên với revision tài liệu để ngăn chèn nhầm ứng viên cũ.
 * @example const plugin = mentions(source); const result = await createEditor({ element, plugins: [plugin] }); if (!result.ok) { plugin.destroy(); throw new Error(result.error.code); } result.value.destroy();
 */
export interface Mentions extends Plugin {
  /**
   * 選択時の版を記録し、検索後の文書変更を検出する。
   * Ghi phiên bản vùng chọn để phát hiện thay đổi tài liệu sau tìm kiếm.
   * @param text - 4096 UTF-16 単位までの検索語。
   * Từ tìm tối đa 4096 đơn vị UTF-16.
   * @param options - 呼出単位の中止と進捗。
   * Hủy và tiến độ theo lần gọi.
   * @returns 最大 50 件の候補、または失敗。
   * Tối đa 50 ứng viên hoặc thất bại.
   * @example const result = await plugin.query('An'); if (!result.ok) throw new Error(result.error.code);
   */
  readonly query: (text: string, options?: MentionOptions) => Promise<Result<readonly Mention[]>>;
  /**
   * 直前の候補 id だけを許し、host からの任意 HTML 挿入を避ける。
   * Chỉ cho id ứng viên gần nhất để tránh chèn HTML tùy ý từ host.
   * @param id - 直前の有効な検索結果の id。
   * id thuộc kết quả tìm còn hiệu lực gần nhất.
   * @returns 挿入結果、または古い結果や不明 id の失敗。
   * Kết quả chèn hoặc thất bại do kết quả cũ hay id không biết.
   * @example const result = await plugin.select('person:1'); if (!result.ok) throw new Error(result.error.code);
   */
  readonly select: (id: string) => Promise<Result<unknown>>;
  /**
   * 待機と候補を取り消し、取消し後の選択を防ぐ。
   * Hủy chờ và ứng viên để ngăn chọn sau khi hủy.
   * @returns 値なし。進行中の呼出しは MENTION_CANCELLED となる。
   * Không trả giá trị; lần gọi đang chạy thành MENTION_CANCELLED.
   * @example plugin.cancel();
   */
  readonly cancel: () => void;
  /**
   * 検索を editor の寿命に閉じ込める。
   * Giới hạn tìm kiếm trong vòng đời editor.
   * @returns 値なし。以後の操作は拒否する。
   * Không trả giá trị; từ chối thao tác về sau.
   * @example plugin.destroy();
   */
  readonly destroy: () => void;
}
