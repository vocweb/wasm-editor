import type { Editor } from '../editor';

/**
 * 属性値を有限のスカラーに限定し、ホスト固有のオブジェクトを文書へ混ぜない。
 * Giới hạn giá trị thuộc tính ở scalar hữu hạn để không trộn đối tượng riêng của host vào tài liệu.
 * @example const attributes: Attributes = { lang: 'vi' };
 */
export type Attributes = Readonly<Record<string, string | number | boolean>>;
/**
 * 装飾の種類と属性を分け、同じ schema で検証できるようにする。
 * Tách loại định dạng và thuộc tính để kiểm tra bằng cùng schema.
 * @example const mark: Mark = { kind: 'strong', attributes: {} };
 */
export interface Mark {
  /** schema の mark 名で検証先を定める。
   * Dùng tên mark trong schema để xác định quy tắc kiểm tra. */
  readonly kind: string;
  /** mark に属する値だけを保持し、node の属性と混同しない。
   * Chỉ giữ giá trị thuộc mark để không nhầm với thuộc tính node. */
  readonly attributes: Attributes
}
/**
 * DOM 座標ではなく木の座標を使い、再描画後も位置を検証できるようにする。
 * Dùng tọa độ cây thay cho DOM để kiểm tra vị trí sau khi vẽ lại.
 * @example const point: Position = { path: [0, 0], offset: 0 };
 */
export interface Position {
  /** root からの子 index 列で対象 node を指定する。
   * Dùng dãy chỉ số con từ root để chỉ định node đích. */
  readonly path: readonly number[];
  /** UTF-16 単位で browser の文字位置と揃える。
   * Dùng đơn vị UTF-16 để khớp vị trí ký tự của browser. */
  readonly offset: number
}
/**
 * テキストと表の選択を区別し、セル座標を文字 offset として扱わせない。
 * Phân biệt chọn văn bản và bảng để không coi tọa độ ô là offset ký tự.
 * @example const selection: Selection = { type: 'text', anchor: point, head: point };
 */
export type Selection = {
  /** 文字選択の分岐を明示する。
   * Nêu nhánh chọn văn bản. */
  readonly type: 'text';
  /** 木の path と UTF-16 offset を使い、DOM の位置から独立させる。
   * Dùng path cây và offset UTF-16 để độc lập với vị trí DOM. */
  readonly anchor: Position;
  /** 木の path と UTF-16 offset を使い、DOM の位置から独立させる。
   * Dùng path cây và offset UTF-16 để độc lập với vị trí DOM. */
  readonly head: Position
}
  | {
  /** セル選択を文字 offset と区別する。
   * Phân biệt chọn ô với offset ký tự. */
  readonly type: 'cells';
  /** 対象の表を物理経路で識別する。
   * Nhận diện bảng đích bằng đường dẫn vật lý. */
  readonly table: readonly number[];
  /** 論理行・列の index で選択の起点を指定する。
   * Chỉ điểm đầu vùng chọn bằng chỉ số hàng và cột logic. */
  readonly anchor: readonly [number, number];
  /** 論理行・列の index で選択の終点を指定する。
   * Chỉ điểm cuối vùng chọn bằng chỉ số hàng và cột logic. */
  readonly head: readonly [number, number]
};
/**
 * 前順の平坦な列と子の数で木を表し、Wasm 境界で DOM を渡さない。
 * Biểu diễn cây bằng dãy tiền thứ tự và số con để không truyền DOM qua biên Wasm.
 * @example const node: NodeRecord = { kind: 'text', attributes: {}, marks: [], text: 'Hello', children: 0 };
 */
export interface NodeRecord {
  /** schema の node 名で構造の検証先を選ぶ。
   * Dùng tên node trong schema để chọn quy tắc kiểm tra cấu trúc. */
  readonly kind: string;
  /** schema が許可する node 固有の値だけを渡す。
   * Chỉ truyền giá trị riêng của node được schema cho phép. */
  readonly attributes: Attributes;
  /** node に適用する装飾を保持する。
   * Giữ các định dạng áp dụng cho node. */
  readonly marks: readonly Mark[];
  /** null と文字列を区別し、構造 node とテキストを混同しない。
   * Phân biệt null và chuỗi để không nhầm node cấu trúc với văn bản. */
  readonly text: string | null;
  /** 直下の子の数で平坦列の部分木境界を復元する。
   * Dùng số con trực tiếp để khôi phục ranh giới cây con trong dãy phẳng. */
  readonly children: number
}
/**
 * 編集意図を四種類に限定し、木の変更を core にまとめて検証させる。
 * Giới hạn ý định sửa ở bốn loại để core kiểm tra các thay đổi cây cùng nhau.
 * @example const step: Step = { type: 'replaceText', path: [0, 0], from: 0, to: 0, insert: 'Hello' };
 */
export type Step = {
  /** 文字置換を構造変更と区別する。
   * Phân biệt thay chữ với đổi cấu trúc. */
  readonly type: 'replaceText';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** UTF-16 の含む開始位置で置換範囲を定める。
   * Xác định vùng thay bằng vị trí đầu UTF-16 có bao gồm. */
  readonly from: number;
  /** UTF-16 の含まない終端で置換範囲を閉じる。
   * Đóng vùng thay bằng cuối UTF-16 không bao gồm. */
  readonly to: number;
  /** 挿入する平文を HTML として扱わない。
   * Không xử lý văn bản thuần cần chèn như HTML. */
  readonly insert: string
}
  | {
  /** 子列の置換を一括検証する。
   * Kiểm tra thay dãy con cùng nhau. */
  readonly type: 'replaceChildren';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** 直下の子 index の含む開始位置を示す。
   * Chỉ vị trí đầu có bao gồm của chỉ số con trực tiếp. */
  readonly from: number;
  /** 直下の子 index の含まない終端を示す。
   * Chỉ vị trí cuối không bao gồm của chỉ số con trực tiếp. */
  readonly to: number;
  /** 前順の fragment で構造の検証を可能にする。
   * Dùng fragment tiền thứ tự để có thể kiểm tra cấu trúc. */
  readonly insert: readonly NodeRecord[]
}
  | {
  /** 装飾列の全置換として意図を固定する。
   * Cố định ý định là thay toàn bộ dãy định dạng. */
  readonly type: 'setMarks';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** 許可する装飾の検証を schema に委ねる。
   * Giao schema kiểm tra định dạng được phép. */
  readonly marks: readonly Mark[]
}
  | {
  /** 属性集合の全置換として意図を固定する。
   * Cố định ý định là thay toàn bộ tập thuộc tính. */
  readonly type: 'setAttributes';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** 許可する属性の検証を schema に委ねる。
   * Giao schema kiểm tra thuộc tính được phép. */
  readonly attributes: Attributes
};
/**
 * 確定した差分だけを通知し、DOM の一時変化を状態として公開しない。
 * Chỉ thông báo chênh lệch đã chốt để không công khai thay đổi DOM tạm như trạng thái.
 */
export type Delta = {
  /** 文字の確定差分を renderer に伝える。
   * Truyền chênh lệch chữ đã chốt cho renderer. */
  readonly type: 'text';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** UTF-16 の含む開始位置で置換範囲を定める。
   * Xác định vùng thay bằng vị trí đầu UTF-16 có bao gồm. */
  readonly from: number;
  /** UTF-16 の含まない終端で置換範囲を閉じる。
   * Đóng vùng thay bằng cuối UTF-16 không bao gồm. */
  readonly to: number;
  /** 確定した挿入文字列だけを描画へ渡す。
   * Chỉ truyền chuỗi chèn đã chốt cho hiển thị. */
  readonly insert: string
}
  | {
  /** 構造の確定差分を文字変更と区別する。
   * Phân biệt chênh lệch cấu trúc đã chốt với thay đổi chữ. */
  readonly type: 'children';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** 直下の子 index の含む開始位置を示す。
   * Chỉ vị trí đầu có bao gồm của chỉ số con trực tiếp. */
  readonly from: number;
  /** 直下の子 index の含まない終端を示す。
   * Chỉ vị trí cuối không bao gồm của chỉ số con trực tiếp. */
  readonly to: number;
  /** 前順列で確定した構造を渡す。
   * Truyền cấu trúc đã chốt theo dãy tiền thứ tự. */
  readonly insert: readonly NodeRecord[]
}
  | {
  /** 装飾だけの再描画を識別する。
   * Nhận diện vẽ lại riêng định dạng. */
  readonly type: 'marks';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** 許可する装飾の検証を schema に委ねる。
   * Giao schema kiểm tra định dạng được phép. */
  readonly marks: readonly Mark[]
}
  | {
  /** 属性だけの再描画を識別する。
   * Nhận diện vẽ lại riêng thuộc tính. */
  readonly type: 'attributes';
  /** root からの物理経路で編集先を指定する。
   * Chỉ định đích sửa bằng đường dẫn vật lý từ root. */
  readonly path: readonly number[];
  /** 許可する属性の検証を schema に委ねる。
   * Giao schema kiểm tra thuộc tính được phép. */
  readonly attributes: Attributes
}
  | {
  /** 文書内容を変えない選択差分を区別する。
   * Phân biệt chênh lệch vùng chọn không đổi nội dung tài liệu. */
  readonly type: 'selection'
};
/**
 * 損失や制限をエラーと分け、成功時にもホストが判断できるようにする。
 * Tách tổn thất và giới hạn khỏi lỗi để host có thể quyết định cả khi thành công.
 * @example const diagnostic: Diagnostic = { code: 'LOSS', message: 'Conversion omitted unsupported content' };
 */
export interface Diagnostic {
  /** 機械的な分岐には表示文ではなく code を使う。
   * Dùng code thay vì lời hiển thị để phân nhánh bằng chương trình. */
  readonly code: string;
  /** 人が損失の理由を把握するための説明を保持する。
   * Giữ lời giải thích để người dùng hiểu lý do tổn thất. */
  readonly message: string
}
/**
 * revision と差分を同時に渡し、古い表示へ変更を適用させない。
 * Truyền revision cùng chênh lệch để không áp dụng thay đổi lên bản hiển thị cũ.
 * @example const revision = change.revision;
 */
export interface Change {
  /** wire 契約を識別し、別形式の入力を混同しない。
   * Nhận diện hợp đồng wire để không nhầm với định dạng khác. */
  readonly version: 1;
  /** 次の transaction の基準を確定する。
   * Xác định mốc cho transaction tiếp theo. */
  readonly revision: number;
  /** 変更後の選択を描画と同期する。
   * Đồng bộ vùng chọn sau thay đổi với phần hiển thị. */
  readonly selection: Selection;
  /** undo UI が core の履歴量を参照できるようにする。
   * Cho UI undo tham chiếu lượng lịch sử trong core. */
  readonly undo: number;
  /** redo UI が core の履歴量を参照できるようにする。
   * Cho UI redo tham chiếu lượng lịch sử trong core. */
  readonly redo: number;
  /** 確定済みの差分だけを renderer へ渡す。
   * Chỉ truyền chênh lệch đã chốt cho renderer. */
  readonly deltas: readonly Delta[]
}
/**
 * 全文の再構築に必要な列を持ち、差分だけの Change と区別する。
 * Giữ dãy cần để dựng lại toàn văn và phân biệt với Change chỉ chứa chênh lệch.
 * @example const records = view.document;
 */
export interface View extends Omit<Change, 'deltas'> {
  /** 前順列として文書を渡し、DOM への依存を避ける。
   * Truyền tài liệu theo thứ tự tiền thứ tự để tránh phụ thuộc DOM. */
  readonly document: readonly NodeRecord[];
  /** 正規化で生じた損失を全文と一緒に伝える。
   * Truyền tổn thất do chuẩn hóa cùng toàn văn. */
  readonly diagnostics: readonly Diagnostic[]
}
/**
 * HTML への対応を schema 内で宣言し、自由な HTML 実行を避ける。
 * Khai báo ánh xạ HTML trong schema để tránh thực thi HTML tùy ý.
 * @example const rule: HtmlRule = { tag: 'p', attributes: {}, styles: {} };
 */
export interface HtmlRule {
  /** serializer が使う tag を有限の schema に結び付ける。
   * Gắn tag dùng bởi serializer với schema hữu hạn. */
  readonly tag: string;
  /** 文書属性名から HTML 属性名への対応を宣言する。
   * Khai báo ánh xạ từ tên thuộc tính tài liệu sang tên thuộc tính HTML. */
  readonly attributes: Readonly<Record<string, string>>;
  /** 文書属性名から CSS property への対応を宣言する。
   * Khai báo ánh xạ từ tên thuộc tính tài liệu sang thuộc tính CSS. */
  readonly styles: Readonly<Record<string, string>>
}
/**
 * 属性ごとの検証領域を宣言し、URL や CSS を無制限な文字列にしない。
 * Khai báo miền kiểm tra cho từng thuộc tính để URL và CSS không thành chuỗi vô hạn chế.
 * @example const domain: AttributeDomain = { type: 'integer', min: 1, max: 10 };
 */
export type AttributeDomain = {
  /** core の有限の属性検証種別を選ぶ。
   * Chọn loại kiểm tra thuộc tính hữu hạn của core. */
  readonly type: 'bool' | 'id' | 'reference' | 'identifier' | 'image_sources'
}
  | {
  /** 整数以外の値を同じ領域として扱わない。
   * Không coi giá trị ngoài số nguyên là cùng miền. */
  readonly type: 'integer';
  /** 整数の下限を含む境界で指定する。
   * Chỉ định giới hạn dưới có bao gồm của số nguyên. */
  readonly min: number;
  /** 整数の上限を含む境界で指定する。
   * Chỉ định giới hạn trên có bao gồm của số nguyên. */
  readonly max: number
}
  | {
  /** 平文を他の領域と区別する。
   * Phân biệt văn bản thuần với miền khác. */
  readonly type: 'text';
  /** UTF-8 bytes の上限で wire の量を制限する。
   * Giới hạn lượng wire bằng tối đa bytes UTF-8. */
  readonly max_bytes: number
}
  | {
  /** 閉じた値の集合として検証する。
   * Kiểm tra theo tập giá trị đóng. */
  readonly type: 'enum';
  /** 許可する文字列だけを列挙する。
   * Chỉ liệt kê chuỗi được phép. */
  readonly values: readonly string[]
}
  | {
  /** URL の検証を平文から分離する。
   * Tách kiểm tra URL khỏi văn bản thuần. */
  readonly type: 'url';
  /** 用途に対応する URL policy を選ぶ。
   * Chọn policy URL ứng với mục đích. */
  readonly kind: 'link' | 'image' | 'media'
}
  | {
  /** CSS を任意の文字列として扱わない。
   * Không xử lý CSS như chuỗi tùy ý. */
  readonly type: 'css';
  /** 検証する CSS property を限定する。
   * Giới hạn thuộc tính CSS cần kiểm tra. */
  readonly property: string;
  /** property に許可する値だけを列挙する。
   * Chỉ liệt kê giá trị cho phép của thuộc tính. */
  readonly values: readonly string[]
};
/**
 * 必須性と領域を組にして、欠落と不正値を別々に判定できるようにする。
 * Ghép tính bắt buộc với miền giá trị để phân biệt thiếu dữ liệu và giá trị sai.
 * @example const attribute: AttributeSpec = { required: false, domain: { type: 'bool' } };
 */
export interface AttributeSpec {
  /** 欠落を許すかを schema が決める。
   * Để schema quyết định có cho phép thiếu hay không. */
  readonly required: boolean;
  /** 値の境界を core と共有する。
   * Chia sẻ ranh giới giá trị với core. */
  readonly domain: AttributeDomain
}
/**
 * 構造と HTML 対応を一箇所に宣言し、plugin と core の意味を揃える。
 * Khai báo cấu trúc và ánh xạ HTML cùng chỗ để thống nhất ý nghĩa giữa plugin và core.
 * @example const role = nodeSpec.role;
 */
export interface NodeSpec {
  /** tag ではなく意味上の役割で編集処理を選べるようにする。
   * Cho phép chọn thao tác sửa theo vai trò ngữ nghĩa thay vì tag. */
  readonly role: string;
  /** 内部を直接編集しない単位かを宣言する。
   * Khai báo có phải đơn vị không sửa trực tiếp bên trong hay không. */
  readonly atom: boolean;
  /** 子をテキストに制限する必要を宣言する。
   * Khai báo yêu cầu giới hạn con ở văn bản. */
  readonly text_only: boolean;
  /** 正規 HTML と同じ意味に対応させる。
   * Ánh xạ cùng ý nghĩa với HTML chuẩn. */
  readonly html: HtmlRule;
  /** 許可する装飾名だけを列挙する。
   * Chỉ liệt kê tên định dạng được phép. */
  readonly marks: readonly string[];
  /** 許可する子 node 名だけを列挙する。
   * Chỉ liệt kê tên node con được phép. */
  readonly children: readonly string[];
  /** 空構造の可否を core が検証できるようにする。
   * Cho core kiểm tra cấu trúc rỗng có hợp lệ hay không. */
  readonly min_children: number;
  /** 子の増加を schema の上限に制限する。
   * Giới hạn số con theo mức tối đa của schema. */
  readonly max_children: number;
  /** node ごとに許す属性を閉じた集合として定める。
   * Xác định tập đóng các thuộc tính được phép cho từng node. */
  readonly attributes: Readonly<Record<string, AttributeSpec>>
}
/**
 * 装飾の値と HTML 対応を node 構造から独立させる。
 * Tách giá trị và ánh xạ HTML của định dạng khỏi cấu trúc node.
 * @example const mark: MarkSpec = { attributes: {}, html: { tag: 'strong', attributes: {}, styles: {} } };
 */
export interface MarkSpec {
  /** 装飾が受け取れる値を制限する。
   * Giới hạn giá trị mà định dạng nhận được. */
  readonly attributes: Readonly<Record<string, AttributeSpec>>;
  /** 装飾を安全な HTML 規則に対応させる。
   * Ánh xạ định dạng với quy tắc HTML an toàn. */
  readonly html: HtmlRule
}
/**
 * 構造と外部取得 policy をまとめ、表示と編集で同じ検証境界を使う。
 * Gộp cấu trúc và policy tải ngoài để hiển thị và chỉnh sửa dùng cùng ranh giới kiểm tra.
 * @example const result = editor.getSchema(); if (!result.ok) throw new Error(result.error.code); const schema: Schema = result.value;
 */
export interface Schema {
  /** schema の wire 形式を固定する。
   * Cố định định dạng wire của schema. */
  readonly version: 1;
  /** 文書全体の構造を検証する node 名を指定する。
   * Chỉ định tên node dùng để kiểm tra cấu trúc toàn tài liệu. */
  readonly root: string;
  /** 許可する node 定義を名前で解決する。
   * Tra cứu định nghĩa node được phép theo tên. */
  readonly nodes: Readonly<Record<string, NodeSpec>>;
  /** 許可する装飾定義を名前で解決する。
   * Tra cứu định nghĩa định dạng được phép theo tên. */
  readonly marks: Readonly<Record<string, MarkSpec>>;
  /** 基準 URL と画像・media の許可 origin を文書の検証に含める。
   * Đưa URL cơ sở và origin ảnh, media được phép vào kiểm tra tài liệu. */
  readonly policy: {
    /** 相対 URL の基準と同一 origin の判定を揃える。
     * Thống nhất URL cơ sở cho URL tương đối và đánh giá cùng origin. */
    readonly base_url: string | null;
    /** 画像で許可する追加 origin を明示する。
     * Nêu rõ origin bổ sung được phép cho ảnh. */
    readonly image_origins: readonly string[];
    /** 外部 media で許可する追加 origin を明示する。
     * Nêu rõ origin bổ sung được phép cho media ngoài. */
    readonly media_origins: readonly string[]
  }
}
/**
 * 失敗を値で公開し、ホストが UI の回復方針を選べるようにする。
 * Công khai thất bại dưới dạng giá trị để host chọn cách khôi phục UI.
 * @example const error: EditorError = { code: 'DESTROYED', message: 'Editor was destroyed' };
 */
export interface EditorError {
  /** 分岐に使う識別子を表示文から分離する。
   * Tách mã dùng để phân nhánh khỏi lời hiển thị. */
  readonly code: string;
  /** 人が失敗理由を理解するための説明を保持する。
   * Giữ lời giải thích để người dùng hiểu lý do thất bại. */
  readonly message: string
}
/**
 * ok で分岐してから値へアクセスさせ、成功時の損失も diagnostics に残す。
 * Yêu cầu phân nhánh theo ok trước khi đọc giá trị và giữ tổn thất khi thành công trong diagnostics.
 * @example const result = editor.getState(); if (!result.ok) throw new Error(result.error.code); const saved = result.value;
 */
export type Result<T> = {
  /** value へのアクセスを成功分岐に限定する。
   * Giới hạn truy cập value trong nhánh thành công. */
  readonly ok: true;
  /** 成功時にだけ結果の値を公開する。
   * Chỉ công khai giá trị kết quả khi thành công. */
  readonly value: T;
  /** 成功でも変換損失を捨てない。
   * Không bỏ tổn thất chuyển đổi cả khi thành công. */
  readonly diagnostics: readonly Diagnostic[]
} | {
  /** error の確認を失敗分岐に限定する。
   * Giới hạn kiểm tra error trong nhánh thất bại. */
  readonly ok: false;
  /** 回復方針を code で選べるようにする。
   * Cho chọn cách khôi phục theo code. */
  readonly error: EditorError;
  /** 失敗までに得た損失の説明も保持する。
   * Giữ cả giải thích tổn thất thu được trước thất bại. */
  readonly diagnostics: readonly Diagnostic[]
};
/**
 * 入力中や破棄後を ready と区別し、ホストが操作可能性を判断できるようにする。
 * Phân biệt đang nhập và đã hủy với ready để host đánh giá khả năng thao tác.
 * @example const lifecycle: Lifecycle = 'ready';
 */
export type Lifecycle = 'initializing' | 'ready' | 'composing' | 'rendering' | 'failed' | 'destroyed';
/**
 * 出力と変換損失を組にして、文字列だけの成功判定を避ける。
 * Ghép đầu ra với tổn thất chuyển đổi để tránh đánh giá thành công chỉ bằng chuỗi.
 * @example const result = editor.getHTML(); if (!result.ok) throw new Error(result.error.code); const content: ExportContent = result.value;
 */
export interface ExportContent {
  /** 指定形式の出力をホストへ渡し、保存先は決めない。
   * Truyền đầu ra theo định dạng đã chọn cho host mà không quyết định nơi lưu. */
  readonly content: string;
  /** 出力に伴う損失を呼出元が確認できるようにする。
   * Cho bên gọi kiểm tra tổn thất đi kèm đầu ra. */
  readonly diagnostics: readonly Diagnostic[]
}
/**
 * 非同期出力を呼出時の版に結び付け、後続編集と混同させない。
 * Gắn đầu ra bất đồng bộ với phiên bản lúc gọi để không nhầm với chỉnh sửa tiếp theo.
 * @example const result = await editor.getPublishedHTML(); if (result.ok) console.log(result.value.revision);
 */
export interface PublishedContent extends ExportContent {
  /** 保存する内容の版を示し、最新状態との比較を可能にする。
   * Nêu phiên bản nội dung lưu để so sánh với trạng thái mới nhất. */
  readonly revision: number
}
/**
 * command には読取窓口だけを渡し、変更は operation として検証させる。
 * Chỉ truyền cửa sổ đọc cho command để thay đổi được kiểm tra dưới dạng operation.
 * @example const root = context.nodeAt([]);
 */
export interface CommandContext {
  /** operation が参照した版を識別する。
   * Nhận diện phiên bản mà operation đã tham chiếu. */
  readonly revision: number;
  /** DOM ではなく model の選択を command に渡す。
   * Truyền vùng chọn của model thay vì DOM cho command. */
  readonly selection: Selection;
  /** 既定の node 名に依存せず構造を判断できるようにする。
   * Cho phép đánh giá cấu trúc mà không phụ thuộc tên node mặc định. */
  readonly schema: Schema;
  /** collapsed selection の次の入力に使う装飾を区別する。
   * Phân biệt định dạng dùng cho lần nhập tiếp theo tại vùng chọn thu gọn. */
  readonly storedMarks?: readonly Mark[];
  /**
   * 既存の grid 計算を再利用し、結合セルの座標を揃える。
   * Tái dùng tính grid hiện có để thống nhất tọa độ ô gộp.
   * @param path - 表 node の経路。
   * Đường dẫn node bảng.
   * @returns 表の論理 grid。
   * Grid logic của bảng.
   * @example context.tableGrid?.([0]);
   */
  readonly tableGrid?: (path: readonly number[]) => import('./table').TableGrid;
  /**
   * model の node を読み、DOM の一時状態を参照させない。
   * Đọc node model để không tham chiếu trạng thái DOM tạm.
   * @param path - root 基準の経路。
   * Đường dẫn tính từ root.
   * @returns 対象の node。
   * Node đích.
   * @example context.nodeAt([]);
   */
  readonly nodeAt: (path: readonly number[]) => NodeRecord;
  /**
   * 直下の子だけを読み、平坦列の後続 node と混同しない。
   * Chỉ đọc con trực tiếp để không nhầm với node kế tiếp trong dãy phẳng.
   * @param path - 親 node の経路。
   * Đường dẫn node cha.
   * @returns 子の順序付き列。
   * Dãy con có thứ tự.
   * @example context.childrenAt([]);
   */
  readonly childrenAt: (path: readonly number[]) => readonly NodeRecord[];
  /**
   * 部分木を前順列で渡し、operation の insert に再利用できるようにする。
   * Truyền cây con theo dãy tiền thứ tự để tái dùng trong insert của operation.
   * @param path - 部分木の root。
   * Root của cây con.
   * @returns root を含む列。
   * Dãy bao gồm root.
   * @example context.subtree([0]);
   */
  readonly subtree: (path: readonly number[]) => readonly NodeRecord[]
}
/**
 * 有効性と適用状態を分け、混在する選択を単純な on/off にしない。
 * Tách tính khả dụng và trạng thái áp dụng để vùng chọn hỗn hợp không chỉ còn bật hoặc tắt.
 * @example const state: CommandState = { enabled: true, active: false, mixed: false };
 */
export interface CommandState {
  /** 実行前に UI が操作可否を伝えられるようにする。
   * Cho UI thể hiện khả năng thao tác trước khi thực thi. */
  readonly enabled: boolean;
  /** 選択全体への適用状態を示す。
   * Thể hiện trạng thái áp dụng trên toàn vùng chọn. */
  readonly active: boolean;
  /** 異なる値の選択を非適用と区別する。
   * Phân biệt vùng chọn có giá trị khác nhau với chưa áp dụng. */
  readonly mixed: boolean;
  /** input の現在値を表示文字列として渡す。
   * Truyền giá trị hiện tại của input dưới dạng chuỗi hiển thị. */
  readonly value?: string;
  /** 無効な理由をホストが説明できるようにする。
   * Cho host giải thích lý do không khả dụng. */
  readonly reason?: string
}
/**
 * revision と一連の step を束ね、古い版への部分適用を防ぐ。
 * Gộp revision và dãy step để ngăn áp dụng một phần lên phiên bản cũ.
 * @example const transaction: Transaction = { version: 1, revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: null };
 */
export interface Transaction {
  /** wire 契約を固定する。
   * Cố định hợp đồng wire. */
  readonly version: 1;
  /** 編集の基準版を明示する。
   * Nêu rõ phiên bản làm mốc sửa. */
  readonly revision: number;
  /** 履歴のまとめ方を入力の由来に結び付ける。
   * Gắn cách nhóm lịch sử với nguồn thao tác nhập. */
  readonly kind: 'typing' | 'delete' | 'composition' | 'paste' | 'import' | 'command';
  /** ミリ秒の時刻を履歴 grouping の判断へ渡す。
   * Truyền thời điểm mili giây cho việc quyết định nhóm lịch sử. */
  readonly timestampMs: number;
  /** 同じ版に対する編集を一括検証する。
   * Kiểm tra chung các chỉnh sửa trên cùng phiên bản. */
  readonly steps: readonly Step[];
  /** null で既存選択の調整を core に任せる。
   * Dùng null để giao core điều chỉnh vùng chọn hiện tại. */
  readonly selection: Selection | null
}
/**
 * command の意図を core の変更と入力内容に分けて返す。
 * Tách ý định của command thành thay đổi core và nội dung đầu vào.
 * @example const operation: CommandOperation = { steps: [] };
 */
export interface CommandOperation {
  /** 検証可能な変更だけを commit に渡す。
   * Chỉ truyền thay đổi có thể kiểm tra cho commit. */
  readonly steps: readonly Step[];
  /** command が必要とする変更後の選択を指定する。
   * Chỉ định vùng chọn sau thay đổi mà command cần. */
  readonly selection?: Selection;
  /** 次の入力の装飾を文書変更と区別する。
   * Phân biệt định dạng lần nhập tiếp theo với thay đổi tài liệu. */
  readonly storedMarks?: readonly Mark[];
  /** 生の内容を既存 importer に通し、直接 DOM へ挿入しない。
   * Đưa nội dung thô qua importer hiện có thay vì chèn trực tiếp vào DOM. */
  readonly content?: {
    /** 通常の parser を通す元の内容を渡す。
     * Truyền nội dung gốc đi qua parser thông thường. */
    readonly text: string;
    /** 入力の解釈を有限の三形式に限定する。
     * Giới hạn diễn giải đầu vào ở ba định dạng hữu hạn. */
    readonly format: 'html' | 'markdown' | 'text';
    /** 選択への挿入と全文置換を明示的に区別する。
     * Phân biệt rõ chèn vào vùng chọn và thay toàn văn. */
    readonly mode?: 'insert' | 'replace'
  }
}
/**
 * 宣言された command を UI と入力経路で共有する。
 * Chia sẻ command khai báo giữa UI và luồng nhập.
 * @example const command: Command = { label: 'Inspect', readOnly: true, execute: () => ({ ok: true, value: { steps: [] }, diagnostics: [] }) };
 */
export interface Command {
  /** 翻訳がない場合も操作目的を伝えられるようにする。
   * Cho phép truyền đạt mục đích thao tác cả khi chưa có bản dịch. */
  readonly label: string;
  /**
   * 直接変更せず operation を返し、core の検証を通す。
   * Trả operation thay vì sửa trực tiếp để qua kiểm tra của core.
   * @param context - 現在の読取 context。
   * Context đọc hiện tại.
   * @param value - command 固有の入力文字列。
   * Chuỗi đầu vào riêng của command.
   * @returns 検証前の operation または失敗。
   * Operation trước kiểm tra hoặc thất bại.
   * @example const result = command.execute(context); if (!result.ok) throw new Error(result.error.code);
   */
  readonly execute: (context: CommandContext, value?: string) => Result<CommandOperation>;
  /**
   * 実行せずに UI 状態を判断できるようにする。
   * Cho phép đánh giá trạng thái UI mà không thực thi.
   * @param context - 現在の読取 context。
   * Context đọc hiện tại.
   * @returns 操作の可否と適用状態。
   * Khả năng thao tác và trạng thái áp dụng.
   * @example command.state?.(context);
   */
  readonly state?: (context: CommandContext) => CommandState;
  /** input を宣言し、command ごとの dialog 実装の重複を避ける。
   * Khai báo input để tránh lặp triển khai dialog cho từng command. */
  readonly input?: {
    /** 支援技術も入力の目的を識別できるようにする。
     * Giúp công nghệ hỗ trợ nhận diện mục đích input. */
    readonly label: string;
    /** 色は swatch と名前で選ばせ、通常の select の意味を変えない。
     * Cho phép chọn màu bằng swatch và tên mà không đổi ngữ nghĩa select thông thường. */
    readonly type?: 'color';
    /** 有限の選択肢がある場合は自由入力と区別する。
     * Phân biệt với nhập tự do khi có tập lựa chọn hữu hạn. */
    readonly options?: readonly string[];
    /** command 状態に値がない場合の既定値を示す。
     * Chỉ giá trị mặc định khi trạng thái command chưa có giá trị. */
    readonly value?: string
  };
  /** browser 入力を command 名へ対応させる。
   * Ánh xạ thao tác browser với tên command. */
  readonly shortcut?: string;
  /** beforeinput の種類を同じ command へ集約する。
   * Gom các loại beforeinput về cùng command. */
  readonly inputTypes?: readonly string[];
  /** 読取専用でも選択などの安全な操作を許すために使う。
   * Dùng để cho phép thao tác an toàn như chọn khi chỉ đọc. */
  readonly readOnly?: boolean
}
/**
 * 装飾結果を文字列と有限の分類だけに制限し、HTML 注入を避ける。
 * Giới hạn kết quả tô sáng ở chuỗi và phân loại hữu hạn để tránh chèn HTML.
 * @example const span: HighlightSpan = { text: 'let', kind: 'keyword' };
 */
export interface HighlightSpan {
  /** 元の文字を HTML として解釈させない。
   * Không cho diễn giải ký tự gốc thành HTML. */
  readonly text: string;
  /** renderer が許可した style 分類を使う。
   * Dùng phân loại style được renderer cho phép. */
  readonly kind: 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'punctuation' | 'tag'
}
/**
 * clipboard の選択別処理を値として返し、DOM の直接変更を避ける。
 * Trả xử lý clipboard theo vùng chọn dưới dạng giá trị để tránh sửa DOM trực tiếp.
 * @example const result = clipboard.copy(context); if (!result.ok) throw new Error(result.error.code); const text = result.value.text;
 */
export interface PluginClipboard {
  /** text と cells の経路を明示的に分ける。
   * Tách rõ luồng text và cells. */
  readonly selection?: 'text' | 'cells';
  /**
   * 対応しない選択を別 plugin に委ねる。
   * Giao vùng chọn không hỗ trợ cho plugin khác.
   * @param context - 選択を含む読取 context。
   * Context đọc chứa vùng chọn.
   * @returns この plugin が扱えるか。
   * Plugin này có xử lý được hay không.
   * @example clipboard.accepts(context);
   */
  readonly accepts: (context: CommandContext) => boolean;
  /**
   * model と平文を併せて返し、外部アプリとの互換性を保つ。
   * Trả cả model và văn bản thuần để giữ tương thích với ứng dụng ngoài.
   * @param context - コピー元の context。
   * Context nguồn sao chép.
   * @returns 選択 fragment または失敗。
   * Fragment đã chọn hoặc thất bại.
   * @example const result = clipboard.copy(context); if (!result.ok) throw new Error(result.error.code);
   */
  readonly copy: (context: CommandContext) => Result<{ document: readonly NodeRecord[]; text: string }>;
  /**
   * 貼付けを operation に変換し、core に検証させる。
   * Đổi thao tác dán thành operation để core kiểm tra.
   * @param context - 貼付け先の context。
   * Context đích dán.
   * @param document - 検証対象の fragment、なければ null。
   * Fragment cần kiểm tra hoặc null khi không có.
   * @param text - 外部由来の平文。
   * Văn bản thuần từ bên ngoài.
   * @returns 貼付け操作または失敗。
   * Thao tác dán hoặc thất bại.
   * @example const result = clipboard.paste(context, null, 'text'); if (!result.ok) throw new Error(result.error.code);
   */
  readonly paste: (context: CommandContext, document: readonly NodeRecord[] | null, text: string) => Result<CommandOperation>;
  /**
   * 切取り後の削除を通常の変更検証に通す。
   * Đưa việc xóa sau khi cắt qua kiểm tra thay đổi thông thường.
   * @param context - 消去対象の context。
   * Context cần xóa.
   * @returns 消去操作または失敗。
   * Thao tác xóa hoặc thất bại.
   * @example const result = clipboard.clear(context); if (!result.ok) throw new Error(result.error.code);
   */
  readonly clear: (context: CommandContext) => Result<CommandOperation>
}
/**
 * 表示専用の拡張に cleanup を持たせ、node の置換時に資源を残さない。
 * Cho phần mở rộng hiển thị cung cấp cleanup để không giữ tài nguyên khi thay node.
 * @param element - renderer 所有の描画先。
 * Đích hiển thị do renderer sở hữu.
 * @param record - 検証済み node。
 * Node đã kiểm tra.
 * @param schema - URL policy を含む schema。
 * Schema chứa policy URL.
 * @returns 置換時の cleanup、または追加資源がなければ void。
 * Cleanup khi thay thế hoặc void khi không có tài nguyên bổ sung.
 * @example const cleanup = nodeView(element, record, schema); if (cleanup) cleanup();
 */
export type NodeView = (element: HTMLElement, record: NodeRecord, schema: Schema) => void | (() => void);
/**
 * 静的出力を実行時の資源から分離し、公開時の外部接続を防ぐ。
 * Tách đầu ra tĩnh khỏi tài nguyên runtime để ngăn kết nối ngoài khi xuất bản.
 * @param element - 静的な出力先。
 * Đích đầu ra tĩnh.
 * @param record - 検証済み node。
 * Node đã kiểm tra.
 * @param schema - snapshot の検証規則。
 * Quy tắc kiểm tra của snapshot.
 * @returns 値なし。同期 DOM だけを構築する。
 * Không trả giá trị; chỉ dựng DOM đồng bộ.
 * @example const render: StaticNodeView = (element, record) => { element.textContent = String(record.attributes.label); };
 */
export type StaticNodeView = (element: HTMLElement, record: NodeRecord, schema: Schema) => void;
/**
 * 機能を宣言にまとめ、browser engine を個別 plugin から独立させる。
 * Gom tính năng vào khai báo để browser engine độc lập với từng plugin.
 * @example const plugin: Plugin = { id: 'host-tools' };
 */
export interface Plugin {
  /** 重複を検出し、instance ごとの構成を識別する。
   * Nhận diện cấu hình từng instance và phát hiện trùng lặp. */
  readonly id: string;
  /** root 内で CSS を待ち、未装飾の plugin UI を ready と扱わない。
   * Đợi CSS trong root để không coi UI plugin chưa định dạng là ready. */
  readonly stylesheets?: readonly string[];
  /** 名前で command を解決し、toolbar と入力を共有する。
   * Tra cứu command theo tên để chia sẻ giữa toolbar và nhập liệu. */
  readonly commands?: Readonly<Record<string, Command>>;
  /** 追加の構造も core の schema 検証へ組み込む。
   * Đưa cấu trúc bổ sung vào kiểm tra schema của core. */
  readonly nodes?: Readonly<Record<string, NodeSpec>>;
  /** 追加の装飾も core の schema 検証へ組み込む。
   * Đưa định dạng bổ sung vào kiểm tra schema của core. */
  readonly marks?: Readonly<Record<string, MarkSpec>>;
  /** UI の翻訳を保存文書から分離する。
   * Tách bản dịch UI khỏi tài liệu lưu trữ. */
  readonly locale?: Readonly<Record<string, string>>;
  /**
   * 非同期の装飾を有限の span に限定する。
   * Giới hạn tô sáng bất đồng bộ ở các span hữu hạn.
   * @param text - 元の code 文字列。
   * Chuỗi mã gốc.
   * @param language - 言語識別子。
   * Mã nhận diện ngôn ngữ.
   * @returns span 列または失敗。
   * Dãy span hoặc thất bại.
   * @example const result = await plugin.highlightCode?.('let x = 1', 'javascript'); if (result && !result.ok) throw new Error(result.error.code);
   */
  readonly highlightCode?: (text: string, language: string) => Promise<Result<readonly HighlightSpan[]>>;
  /** 選択固有の clipboard 意図を core の変更経路に接続する。
   * Nối ý định clipboard riêng của vùng chọn với luồng thay đổi core. */
  readonly clipboard?: PluginClipboard;
  /** node 名で表示拡張を選び、文書データへ DOM を混ぜない。
   * Chọn phần mở rộng hiển thị theo tên node để không trộn DOM vào dữ liệu tài liệu. */
  readonly nodeViews?: Readonly<Record<string, NodeView>>;
  /** 同じ plugin の表示拡張に静的能力を明示させ、ID から推測しない。
   * Yêu cầu plugin khai báo khả năng tĩnh cho phần hiển thị của chính nó, không suy từ ID. */
  readonly staticNodeViews?: Readonly<Record<string, StaticNodeView>>;
  /**
   * instance ごとの購読に cleanup を持たせ、editor の破棄に追従させる。
   * Gắn cleanup với đăng ký từng instance để theo vòng đời hủy editor.
   * @param editor - 構築済みの editor。
   * Editor đã dựng.
   * @returns 購読や UI の cleanup、または void。
   * Cleanup đăng ký và UI hoặc void.
   * @example const cleanup = plugin.setup?.(editor); if (cleanup) cleanup();
   */
  readonly setup?: (editor: Editor) => void | (() => void)
}
/**
 * mounting と初期内容の所有境界をホストが明示できるようにする。
 * Cho host nêu rõ ranh giới sở hữu khi gắn vào trang và nội dung ban đầu.
 * @example const options: EditorOptions = { element, html: '<p>Hello</p>' };
 */
export interface EditorOptions {
  /** mount 中は editor に子 DOM を委ね、destroy で元の子へ戻す。
   * Giao DOM con cho editor trong lúc gắn và trả lại con gốc khi destroy. */
  readonly element: HTMLElement;
  /** 信頼する配信 URL だけを受け取り、記事から CSS 権限を得ない。
   * Chỉ nhận URL phân phối đáng tin cậy, không lấy quyền CSS từ bài viết. */
  readonly stylesheets?: { readonly ui?: string; readonly content?: string };
  /** snapshot と併用せず、HTML を core の検証へ渡す。
   * Không dùng cùng snapshot và truyền HTML qua kiểm tra core. */
  readonly html?: string;
  /** HTML と併用せず、保存済み状態を復元する。
   * Không dùng cùng HTML và khôi phục trạng thái đã lưu. */
  readonly snapshot?: string;
  /** JSON schema で host の構造と URL policy を明示する。
   * Nêu cấu trúc và policy URL của host bằng schema JSON. */
  readonly schema?: string;
  /** instance 固有の機能構成を渡す。
   * Truyền cấu hình tính năng riêng cho instance. */
  readonly plugins?: readonly Plugin[];
  /** command 名の順序、または false で UI の非表示を指定する。
   * Chỉ định thứ tự tên command hoặc false để ẩn UI. */
  readonly toolbar?: readonly string[] | false;
  /** plugin の翻訳より host の文言を優先する。
   * Ưu tiên lời của host hơn bản dịch plugin. */
  readonly locale?: Readonly<Record<string, string>>;
  /** root 内の theme を示し、host の class を変更しない。
   * Chỉ theme bên trong root, không thay class của host. */
  readonly theme?: string;
  /** 空文書の案内を保存内容に混ぜない。
   * Không trộn lời gợi ý tài liệu rỗng vào nội dung lưu. */
  readonly placeholder?: string;
  /** 初期の書込み可否を core と DOM で揃える。
   * Đồng bộ quyền ghi ban đầu giữa core và DOM. */
  readonly readOnly?: boolean;
  /** 編集面を支援技術が識別できるようにする。
   * Giúp công nghệ hỗ trợ nhận diện vùng sửa. */
  readonly label?: string;
  /** 初期化の中止と生成後の破棄を host の寿命へ結び付ける。
   * Gắn hủy khởi tạo và hủy instance đã tạo với vòng đời host. */
  readonly signal?: AbortSignal;
  /** 既存の Wasm 配送経路を使い、SDK 固有の配信を強制しない。
   * Dùng luồng phân phối Wasm hiện có để không ép cách phân phối riêng của SDK. */
  readonly wasm?: URL | Response | ArrayBuffer | WebAssembly.Module;
}
/**
 * event 名と payload を対応させ、購読側の型を維持する。
 * Ghép tên event với payload để giữ kiểu cho bên đăng ký.
 * @example const unsubscribe = editor.on('diagnostics', diagnostics => { hostDiagnostics = diagnostics; }); unsubscribe();
 */
export interface EditorEvents {
  /** 確定版と差分を通知し、保存判断を host に委ねる。
   * Thông báo phiên bản đã chốt và chênh lệch để host quyết định lưu. */
  documentChange: {
    /** 通知後の照会と同じ版を識別する。
     * Nhận diện cùng phiên bản cho truy vấn sau thông báo. */
    readonly revision: number;
    /** 変更の由来を伝え、host が保存判断に使えるようにする。
     * Truyền nguồn thay đổi để host quyết định lưu. */
    readonly source: string;
    /** 全文置換では空の場合もあり、完全な文書は読取 API で取得する。
     * Có thể rỗng khi thay toàn văn; lấy tài liệu đầy đủ bằng API đọc. */
    readonly deltas: readonly Delta[]
  };
  /** 選択 UI を文書変更と別に更新できるようにする。
   * Cho phép cập nhật UI vùng chọn riêng với thay đổi tài liệu. */
  selectionChange: {
    /** 通知後の照会と同じ版を識別する。
     * Nhận diện cùng phiên bản cho truy vấn sau thông báo. */
    readonly revision: number;
    /** model の確定選択を host UI と同期する。
     * Đồng bộ vùng chọn đã chốt của model với UI host. */
    readonly selection: Selection
  };
  /** command UI の再照会を必要な版に結び付ける。
   * Gắn việc truy vấn lại UI command với phiên bản cần thiết. */
  commandStateChange: {
    /** 通知後の照会と同じ版を識別する。
     * Nhận diện cùng phiên bản cho truy vấn sau thông báo. */
    readonly revision: number
  };
  /** 成功時の損失も host へ通知する。
   * Thông báo cả tổn thất khi thành công cho host. */
  diagnostics: readonly Diagnostic[];
  /** 非同期入力経路の失敗を host が扱えるようにする。
   * Cho host xử lý thất bại trong luồng nhập bất đồng bộ. */
  error: EditorError;
  /** 操作可能性を host の UI と共有する。
   * Chia sẻ khả năng thao tác với UI của host. */
  lifecycle: Lifecycle;
}

// エラーを値で返し、ホストが破棄済みや不正入力を例外なしで扱えるようにする。
// Trả lỗi dưới dạng giá trị để host xử lý trạng thái đã hủy hoặc đầu vào sai mà không dùng exception.
export function failure(code: string): Result<never> { return { ok: false, error: { code, message: code.replaceAll('_', ' ').toLowerCase() }, diagnostics: [] }; }
// 成功値と診断を分け、変換時の損失を黙って捨てない。
// Tách giá trị thành công và chẩn đoán để không âm thầm bỏ mất thông tin chuyển đổi.
export function success<T>(value: T, diagnostics: readonly Diagnostic[] = []): Result<T> { return { ok: true, value, diagnostics }; }
