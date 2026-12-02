import type { Plugin, Result } from '../../../browser/src/api/types';

/**
 * 資産の URL とメタデータを host 所有の値として受け取る。
 * Nhận URL và metadata tài nguyên dưới dạng giá trị do host sở hữu.
 * @example const variant: AssetVariant = { id: 'image:1', name: 'Image', url: 'https://assets.example/image.png', mimeType: 'image/png', size: 100 };
 */
export interface AssetVariant {
  /** 永続的な参照先と表示名を分離する。
   * Tách đích tham chiếu bền vững khỏi tên hiển thị. */
  readonly id: string;
  /** 利用者向けの名前を URL と区別する。
   * Phân biệt tên cho người dùng với URL. */
  readonly name: string;
  /** host がアクセス方針と有効期間を所有する URL を渡す。
   * Truyền URL có chính sách truy cập và thời hạn do host sở hữu. */
  readonly url: string;
  /** 表示や変換の判断に使う MIME type を明示する。
   * Nêu MIME type để quyết định hiển thị hoặc chuyển đổi. */
  readonly mimeType: string;
  /** 元資産の bytes 数を host が通知する。
   * Cho host báo số bytes tài nguyên gốc. */
  readonly size: number;
  /** 画像の横寸法が既知の場合だけ渡す。
   * Chỉ truyền chiều ngang ảnh khi đã biết. */
  readonly width?: number;
  /** 画像の縦寸法が既知の場合だけ渡す。
   * Chỉ truyền chiều dọc ảnh khi đã biết. */
  readonly height?: number;
  /** URL の期限がある場合に host が通知する。
   * Cho host báo khi URL có hạn. */
  readonly expiresAt?: string;
}
/**
 * 派生版を含む資産を参照し、ストレージ処理を SDK に持ち込まない。
 * Tham chiếu tài nguyên cùng phiên bản dẫn xuất mà không đưa xử lý lưu trữ vào SDK.
 * @example const asset: Asset = selectedAsset;
 */
export interface Asset extends AssetVariant {
  /** 派生資産を元の参照と一緒に扱えるようにする。
   * Cho xử lý tài nguyên dẫn xuất cùng tham chiếu gốc. */
  readonly variants?: readonly AssetVariant[];
}
/**
 * 一覧取得を host の paging と folder に合わせる。
 * Đồng bộ lấy danh sách với paging và folder của host.
 * @example const query: AssetQuery = { limit: 20 };
 */
export interface AssetQuery {
  /** opaque なページ位置を host にそのまま返す。
   * Trả nguyên vị trí trang opaque cho host. */
  readonly cursor?: string;
  /** 一回の取得量を host に要求する。
   * Yêu cầu host lượng lấy mỗi lần. */
  readonly limit?: number;
  /** host 所有の folder の範囲に絞る。
   * Thu hẹp phạm vi vào folder do host sở hữu. */
  readonly folderId?: string;
  /** 必要な MIME type だけを host へ要求する。
   * Chỉ yêu cầu host MIME type cần thiết. */
  readonly mimeTypes?: readonly string[];
}
/**
 * 検索語と一覧条件を同じ host の契約へ渡す。
 * Truyền từ tìm và điều kiện danh sách vào cùng hợp đồng host.
 * @example const query: AssetSearch = { text: 'logo', limit: 20 };
 */
export interface AssetSearch extends AssetQuery {
  /** 検索基盤の解釈を host に委ねる。
   * Giao host diễn giải từ tìm qua hạ tầng tìm kiếm. */
  readonly text: string
}
/**
 * 資産列と次ページの手がかりを一緒に返す。
 * Trả dãy tài nguyên cùng dấu hiệu trang tiếp theo.
 * @example const page: AssetPage = { assets: [] };
 */
export interface AssetPage {
  /** このページに含まれる資産だけを渡す。
   * Chỉ truyền tài nguyên thuộc trang này. */
  readonly assets: readonly Asset[];
  /** 続きがあるときだけ opaque な位置を返す。
   * Chỉ trả vị trí opaque khi còn trang tiếp theo. */
  readonly cursor?: string
}
/**
 * 元 bytes と host の格納意図を分離する。
 * Tách bytes gốc khỏi ý định lưu trữ của host.
 * @example const input: AssetUpload = { file, name: 'image.png' };
 */
export interface AssetUpload {
  /** upload の元 bytes を host に渡す。
   * Truyền bytes gốc upload cho host. */
  readonly file: Blob;
  /** 表示名を blob から独立して指定する。
   * Chỉ định tên hiển thị độc lập với blob. */
  readonly name: string;
  /** 格納先の選択を host 所有の id で行う。
   * Chọn nơi lưu bằng id do host sở hữu. */
  readonly folderId?: string
}
/**
 * 進行を結果と分け、host の処理段階を表示できるようにする。
 * Tách tiến độ khỏi kết quả để hiển thị giai đoạn xử lý host.
 * @example const progress: AssetProgress = { loaded: 1 };
 */
export interface AssetProgress {
  /** 完了量を total と同じ単位で通知する。
   * Báo lượng hoàn tất cùng đơn vị với total. */
  readonly loaded: number;
  /** 全量が分かるときだけ進捗の分母を渡す。
   * Chỉ truyền tổng khi đã biết để làm mẫu số tiến độ. */
  readonly total?: number;
  /** 処理段階を表示用に渡す。
   * Truyền giai đoạn để hiển thị. */
  readonly phase?: string
}
/**
 * adapter に中止と進捗の窓口を渡し、UI への依存を避ける。
 * Truyền cửa sổ hủy và tiến độ cho adapter để tránh phụ thuộc UI.
 * @example context.signal.throwIfAborted();
 */
export interface AssetContext {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal: AbortSignal;
  /**
   * host 側の処理進行を呼出元へ伝える。
   * Truyền tiến độ xử lý host cho bên gọi.
   * @param value - 呼出元へ渡す進捗。
   * Tiến độ truyền cho bên gọi.
   * @returns 値なし。
   * Không trả giá trị.
   * @example context.progress({ loaded: 1 });
   */
  readonly progress: (value: AssetProgress) => void
}
/**
 * 同じ key の新しい要求で古い結果を使わせない。
 * Không cho dùng kết quả cũ khi có yêu cầu mới cùng key.
 * @example const options: AssetOptions = { key: 'picker', signal: controller.signal };
 */
export interface AssetOptions {
  /** 中止の意図を adapter の処理へ伝える。
   * Truyền ý định hủy cho xử lý adapter. */
  readonly signal?: AbortSignal;
  /** 同じ key の先行処理を ASSET_STALE にし、省略時は操作名を使う。
   * Cho xử lý trước cùng key thành ASSET_STALE, dùng tên thao tác khi bỏ qua. */
  readonly key?: string;
  /**
   * UI 更新を adapter に埋め込まずに進捗を受け取る。
   * Nhận tiến độ mà không nhúng cập nhật UI vào adapter.
   * @param value - adapter が通知した進捗。
   * Tiến độ do adapter thông báo.
   * @returns 値なし。例外は ASSET_PROGRESS_FAILED となる。
   * Không trả giá trị; exception thành ASSET_PROGRESS_FAILED.
   * @example const options: AssetOptions = { onProgress: value => { loaded = value.loaded; } };
   */
  readonly onProgress?: (value: AssetProgress) => void
}
/**
 * 変換意図を有限の操作に限定し、画像処理を adapter に委ねる。
 * Giới hạn ý định chuyển đổi ở thao tác hữu hạn và giao adapter xử lý ảnh.
 * @example const operation: AssetTransform = { type: 'rotate', degrees: 90 };
 */
export type AssetTransform = {
  /** 切抜きの意図を他の変換と区別する。
   * Phân biệt ý định cắt với chuyển đổi khác. */
  readonly type: 'crop';
  /** 切抜き位置の横座標を host に渡す。
   * Truyền tọa độ ngang vị trí cắt cho host. */
  readonly x: number;
  /** 切抜き位置の縦座標を host に渡す。
   * Truyền tọa độ dọc vị trí cắt cho host. */
  readonly y: number;
  /** 切抜き幅の解釈と検証を host に委ねる。
   * Giao host diễn giải và kiểm tra chiều rộng cắt. */
  readonly width: number;
  /** 切抜き高さの解釈と検証を host に委ねる。
   * Giao host diễn giải và kiểm tra chiều cao cắt. */
  readonly height: number
}
  | {
  /** 回転を有限の操作として宣言する。
   * Khai báo xoay như thao tác hữu hạn. */
  readonly type: 'rotate';
  /** 直角単位の回転だけを宣言する。
   * Chỉ khai báo xoay theo góc vuông. */
  readonly degrees: 90 | 180 | 270
}
  | {
  /** 反転の意図を回転と区別する。
   * Phân biệt lật với xoay. */
  readonly type: 'flip';
  /** 反転軸を横と縦に限定する。
   * Giới hạn trục lật ở ngang và dọc. */
  readonly axis: 'horizontal' | 'vertical'
}
  | {
  /** 寸法変更の意図を宣言する。
   * Khai báo ý định đổi kích thước. */
  readonly type: 'resize';
  /** 希望する横寸法を host に渡す。
   * Truyền chiều ngang mong muốn cho host. */
  readonly width: number;
  /** 希望する縦寸法を host に渡す。
   * Truyền chiều dọc mong muốn cho host. */
  readonly height: number;
  /** 枠内へ収めるか覆うかを区別する。
   * Phân biệt vừa trong khung hay phủ khung. */
  readonly fit?: 'contain' | 'cover'
}
  | {
  /** 圧縮の意図を寸法変更と区別する。
   * Phân biệt nén với đổi kích thước. */
  readonly type: 'compress';
  /** 品質の尺度と検証を adapter に委ねる。
   * Giao adapter thang chất lượng và kiểm tra. */
  readonly quality: number
};
/**
 * 派生版の要件を値で渡し、変換実装を host に委ねる。
 * Truyền yêu cầu phiên bản dẫn xuất bằng giá trị và giao host triển khai chuyển đổi.
 * @example const request: AssetVariantRequest = { name: 'thumbnail', width: 128 };
 */
export interface AssetVariantRequest {
  /** 派生資産を用途名で識別する。
   * Nhận diện tài nguyên dẫn xuất bằng tên mục đích. */
  readonly name: string;
  /** 必要な横寸法を host の変換処理へ渡す。
   * Truyền chiều ngang cần thiết cho chuyển đổi host. */
  readonly width: number;
  /** 縦寸法が必要な場合だけ制約を渡す。
   * Chỉ truyền ràng buộc chiều dọc khi cần. */
  readonly height?: number;
  /** 形式の選択を host の対応能力に委ねる。
   * Giao chọn định dạng theo khả năng host. */
  readonly mimeType?: string;
  /** 圧縮品質の解釈を変換 adapter に委ねる。
   * Giao adapter chuyển đổi diễn giải chất lượng nén. */
  readonly quality?: number;
}
/**
 * 資産機能を host が提供した操作だけに限定する。
 * Giới hạn chức năng tài nguyên ở thao tác host cung cấp.
 * @example const adapter: AssetAdapter = { list: hostList };
 */
export interface AssetAdapter {
  /**
   * 一覧条件を host の paging へ委ねる。
   * Giao điều kiện danh sách cho paging host.
   * @param query - paging・folder・MIME 条件。
   * Điều kiện paging, folder và MIME.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 資産のページ、または失敗。
   * Trang tài nguyên hoặc thất bại.
   * @example const result = await adapter.list?.({}, context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly list?: (query: AssetQuery, context: AssetContext) => Promise<Result<AssetPage>>;
  /**
   * 検索の実装を host に委ねる。
   * Giao host triển khai tìm kiếm.
   * @param query - 検索語と一覧条件。
   * Từ tìm và điều kiện danh sách.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 検索結果のページ、または失敗。
   * Trang kết quả tìm hoặc thất bại.
   * @example const result = await adapter.search?.({ text: 'logo' }, context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly search?: (query: AssetSearch, context: AssetContext) => Promise<Result<AssetPage>>;
  /**
   * host の選択 UI を呼び出し、SDK に storage UI を固定しない。
   * Gọi UI chọn của host để SDK không cố định UI lưu trữ.
   * @param query - 選択候補の絞込み条件。
   * Điều kiện lọc ứng viên chọn.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 選択した資産、または失敗。
   * Tài nguyên đã chọn hoặc thất bại.
   * @example const result = await adapter.select?.({}, context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly select?: (query: AssetQuery, context: AssetContext) => Promise<Result<Asset>>;
  /**
   * bytes の保存を host のサービスへ委ねる。
   * Giao dịch vụ host lưu bytes.
   * @param input - 元 bytes と表示名・格納先。
   * Bytes gốc, tên hiển thị và nơi lưu.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 保存した資産、または失敗。
   * Tài nguyên đã lưu hoặc thất bại.
   * @example const result = await adapter.upload?.(input, context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly upload?: (input: AssetUpload, context: AssetContext) => Promise<Result<Asset>>;
  /**
   * 参照 id を保って host の表示名を変更する。
   * Đổi tên hiển thị tại host mà giữ id tham chiếu.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param name - 新しい表示名。
   * Tên hiển thị mới.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 更新した資産、または失敗。
   * Tài nguyên đã cập nhật hoặc thất bại.
   * @example const result = await adapter.rename?.('image:1', 'Logo', context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly rename?: (id: string, name: string, context: AssetContext) => Promise<Result<Asset>>;
  /**
   * 削除の認可と storage 操作を host に委ねる。
   * Giao host phân quyền xóa và thao tác lưu trữ.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 削除した id、または失敗。
   * id đã xóa hoặc thất bại.
   * @example const result = await adapter.delete?.('image:1', context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly delete?: (id: string, context: AssetContext) => Promise<Result<{ readonly id: string }>>;
  /**
   * 順序付きの変換意図を host に渡す。
   * Truyền ý định chuyển đổi có thứ tự cho host.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param operations - 順に適用する変換列。
   * Dãy chuyển đổi áp theo thứ tự.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 変換後の資産、または失敗。
   * Tài nguyên sau chuyển đổi hoặc thất bại.
   * @example const result = await adapter.transform?.('image:1', [{ type: 'rotate', degrees: 90 }], context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly transform?: (id: string, operations: readonly AssetTransform[], context: AssetContext) => Promise<Result<Asset>>;
  /**
   * 用途ごとの派生版生成を host に委ねる。
   * Giao host tạo phiên bản dẫn xuất theo mục đích.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param requests - 必要な派生版の要件。
   * Yêu cầu phiên bản dẫn xuất cần thiết.
   * @param context - 中止と進捗の窓口。
   * Cửa sổ hủy và tiến độ.
   * @returns 派生資産の列、または失敗。
   * Dãy tài nguyên dẫn xuất hoặc thất bại.
   * @example const result = await adapter.variants?.('image:1', [{ name: 'thumbnail', width: 128 }], context); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly variants?: (id: string, requests: readonly AssetVariantRequest[], context: AssetContext) => Promise<Result<readonly AssetVariant[]>>;
}
/**
 * 対応能力を adapter の操作名と一致させる。
 * Đồng bộ khả năng hỗ trợ với tên thao tác adapter.
 * @example const capability: AssetCapability = 'upload';
 */
export type AssetCapability = keyof AssetAdapter;
/**
 * 資産操作の中止と世代を管理し、保存や通信は adapter に委ねる。
 * Quản lý hủy và thế hệ thao tác tài nguyên, giao lưu trữ và giao tiếp cho adapter.
 * @example const manager = assetManager(adapter); try { const result = await manager.list(); if (!result.ok) throw new Error(result.error.code); } finally { manager.destroy(); }
 */
export interface AssetManager extends Plugin {
  /** 未対応操作を UI で提示する前に判定できるようにする。
   * Cho đánh giá thao tác chưa hỗ trợ trước khi thể hiện trên UI. */
  readonly capabilities: Readonly<Record<AssetCapability, boolean>>;
  /**
   * 一覧条件を host の paging へ委ねる。
   * Giao điều kiện danh sách cho paging host.
   * @param query - paging・folder・MIME 条件。
   * Điều kiện paging, folder và MIME.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 資産のページ、または失敗。
   * Trang tài nguyên hoặc thất bại.
   * @example const result = await manager.list({}); if (!result.ok) throw new Error(result.error.code);
   */
  readonly list: (query?: AssetQuery, options?: AssetOptions) => Promise<Result<AssetPage>>;
  /**
   * 検索の実装を host に委ねる。
   * Giao host triển khai tìm kiếm.
   * @param query - 検索語と一覧条件。
   * Từ tìm và điều kiện danh sách.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 検索結果のページ、または失敗。
   * Trang kết quả tìm hoặc thất bại.
   * @example const result = await manager.search({ text: 'logo' }); if (!result.ok) throw new Error(result.error.code);
   */
  readonly search: (query: AssetSearch, options?: AssetOptions) => Promise<Result<AssetPage>>;
  /**
   * host の選択 UI を呼び出し、SDK に storage UI を固定しない。
   * Gọi UI chọn của host để SDK không cố định UI lưu trữ.
   * @param query - 選択候補の絞込み条件。
   * Điều kiện lọc ứng viên chọn.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 選択した資産、または失敗。
   * Tài nguyên đã chọn hoặc thất bại.
   * @example const result = await manager.select({}); if (!result.ok) throw new Error(result.error.code);
   */
  readonly select: (query?: AssetQuery, options?: AssetOptions) => Promise<Result<Asset>>;
  /**
   * bytes の保存を host のサービスへ委ねる。
   * Giao dịch vụ host lưu bytes.
   * @param input - 元 bytes と表示名・格納先。
   * Bytes gốc, tên hiển thị và nơi lưu.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 保存した資産、または失敗。
   * Tài nguyên đã lưu hoặc thất bại.
   * @example const result = await manager.upload(input); if (!result.ok) throw new Error(result.error.code);
   */
  readonly upload: (input: AssetUpload, options?: AssetOptions) => Promise<Result<Asset>>;
  /**
   * 参照 id を保って host の表示名を変更する。
   * Đổi tên hiển thị tại host mà giữ id tham chiếu.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param name - 新しい表示名。
   * Tên hiển thị mới.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 更新した資産、または失敗。
   * Tài nguyên đã cập nhật hoặc thất bại.
   * @example const result = await manager.rename('image:1', 'Logo'); if (!result.ok) throw new Error(result.error.code);
   */
  readonly rename: (id: string, name: string, options?: AssetOptions) => Promise<Result<Asset>>;
  /**
   * 削除の認可と storage 操作を host に委ねる。
   * Giao host phân quyền xóa và thao tác lưu trữ.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 削除した id、または失敗。
   * id đã xóa hoặc thất bại.
   * @example const result = await manager.delete('image:1'); if (!result.ok) throw new Error(result.error.code);
   */
  readonly delete: (id: string, options?: AssetOptions) => Promise<Result<{ readonly id: string }>>;
  /**
   * 順序付きの変換意図を host に渡す。
   * Truyền ý định chuyển đổi có thứ tự cho host.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param operations - 順に適用する変換列。
   * Dãy chuyển đổi áp theo thứ tự.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 変換後の資産、または失敗。
   * Tài nguyên sau chuyển đổi hoặc thất bại.
   * @example const result = await manager.transform('image:1', [{ type: 'rotate', degrees: 90 }]); if (!result.ok) throw new Error(result.error.code);
   */
  readonly transform: (id: string, operations: readonly AssetTransform[], options?: AssetOptions) => Promise<Result<Asset>>;
  /**
   * 用途ごとの派生版生成を host に委ねる。
   * Giao host tạo phiên bản dẫn xuất theo mục đích.
   * @param id - host が所有する資産の id。
   * id tài nguyên do host sở hữu.
   * @param requests - 必要な派生版の要件。
   * Yêu cầu phiên bản dẫn xuất cần thiết.
   * @param options - 中止、同じ key の世代、進捗の設定。
   * Cấu hình hủy, thế hệ cùng key và tiến độ.
   * @returns 派生資産の列、または失敗。
   * Dãy tài nguyên dẫn xuất hoặc thất bại.
   * @example const result = await manager.variants('image:1', [{ name: 'thumbnail', width: 128 }]); if (!result.ok) throw new Error(result.error.code);
   */
  readonly variants: (id: string, requests: readonly AssetVariantRequest[], options?: AssetOptions) => Promise<Result<readonly AssetVariant[]>>;
  /**
   * 待機中の要求を解決し、遅い host 応答を使わせない。
   * Kết thúc yêu cầu đang chờ để không dùng phản hồi host trễ.
   * @param key - 取り消す key。省略時は全要求。
   * key cần hủy; bỏ qua để hủy mọi yêu cầu.
   * @returns 値なし。対象呼出しは ASSET_CANCELLED となる。
   * Không trả giá trị; lần gọi đích thành ASSET_CANCELLED.
   * @example manager.cancel('picker');
   */
  readonly cancel: (key?: string) => void;
  /**
   * 所有する要求を取り消し、host の寿命に合わせて manager を閉じる。
   * Hủy yêu cầu sở hữu và đóng manager theo vòng đời host.
   * @returns 値なし。進行中と以後の操作は ASSET_DESTROYED となる。
   * Không trả giá trị; thao tác đang chạy và về sau thành ASSET_DESTROYED.
   * @example manager.destroy();
   */
  readonly destroy: () => void;
}
