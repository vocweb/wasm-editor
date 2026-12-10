use std::collections::{BTreeMap, BTreeSet};
use cssparser::{Parser, ParserInput, Token};
use serde::{Deserialize, Serialize};
use url::Url;
use crate::error::{EditorError, Result};

/// 宣言するタグを有限にして実行構文を排除する。Schema の入力と出力規則に使う。例: `HtmlTag::P`。
/// Giới hạn thẻ khai báo để loại cú pháp thực thi. Dùng trong quy tắc nhập và xuất của Schema. Ví dụ: `HtmlTag::P`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HtmlTag {
    /// 文書の根を表し、余分な HTML 要素を出力しない。
    /// Biểu diễn gốc tài liệu mà không xuất phần tử HTML thừa.
    Document,
    /// 文字を要素名として扱わず、エスケープ対象にする。
    /// Giữ chữ là nội dung cần escape, không coi là tên phần tử.
    Text,
    /// 本文の段落を見出しと区別して交換する。
    /// Trao đổi đoạn văn bản riêng với tiêu đề.
    P,
    /// 最上位見出しや文書題名の意味を保つ。
    /// Giữ ý nghĩa tiêu đề cấp cao nhất hoặc nhan đề tài liệu.
    H1,
    /// 二段目の見出し階層を交換時にも保つ。
    /// Giữ phân cấp tiêu đề mức hai khi trao đổi.
    H2,
    /// 三段目の見出し階層を交換時にも保つ。
    /// Giữ phân cấp tiêu đề mức ba khi trao đổi.
    H3,
    /// 四段目の見出し階層を交換時にも保つ。
    /// Giữ phân cấp tiêu đề mức bốn khi trao đổi.
    H4,
    /// 五段目の見出し階層を交換時にも保つ。
    /// Giữ phân cấp tiêu đề mức năm khi trao đổi.
    H5,
    /// 六段目の見出し階層を交換時にも保つ。
    /// Giữ phân cấp tiêu đề mức sáu khi trao đổi.
    H6,
    /// 目次などの案内領域を通常の本文と区別する。
    /// Phân biệt vùng điều hướng như mục lục với thân văn bản thường.
    Nav,
    /// 脚注定義などの構造化した領域を保持する。
    /// Giữ vùng có cấu trúc như định nghĩa chú thích.
    Section,
    /// 引用のブロック境界を通常の段落と区別する。
    /// Phân biệt ranh giới khối trích dẫn với đoạn văn thường.
    Blockquote,
    /// 折りたたみ領域を通常のブロックから区別する。
    /// Phân biệt vùng gấp với khối thường.
    Details,
    /// 折りたたみの見出しを通常の段落から区別する。
    /// Phân biệt tiêu đề vùng gấp với đoạn thường.
    Summary,
    /// 項目の順序に番号の意味を付けないリストを保つ。
    /// Giữ danh sách mà thứ tự mục không mang ý nghĩa đánh số.
    Ul,
    /// 番号付きリストの順序の意味を保つ。
    /// Giữ ý nghĩa thứ tự của danh sách đánh số.
    Ol,
    /// リスト内の項目境界を保持する。
    /// Giữ ranh giới mục trong danh sách.
    Li,
    /// コードブロックの空白を通常の本文と区別する。
    /// Phân biệt khoảng trắng khối mã với văn bản thường.
    Pre,
    /// 表の格子検証を適用する構造を明示する。
    /// Đánh dấu cấu trúc cần áp kiểm tra lưới bảng.
    Table,
    /// 表の説明を行データとして扱わない。
    /// Không coi mô tả bảng là dữ liệu hàng.
    Caption,
    /// セルを行ごとに検証できるようにする。
    /// Cho phép kiểm tra ô theo từng hàng.
    Tr,
    /// 通常セルを見出しセルと区別する。
    /// Phân biệt ô thường với ô tiêu đề.
    Td,
    /// 見出しセルの意味と scope を保持する。
    /// Giữ ý nghĩa ô tiêu đề và scope.
    Th,
    /// 画像と説明または媒体を一つのブロックとして扱う。
    /// Xử lý ảnh và mô tả hoặc nội dung đa phương tiện như một khối.
    Figure,
    /// 画像説明を通常の段落や表説明と区別する。
    /// Phân biệt mô tả ảnh với đoạn thường và mô tả bảng.
    Figcaption,
    /// インライン属性を保持し、任意タグを必要としない。
    /// Giữ thuộc tính nội dòng mà không cần thẻ tùy ý.
    Span,
    /// 段落を分けない明示的改行を保つ。
    /// Giữ ngắt dòng tường minh mà không tách đoạn.
    Br,
    /// 区切りや改ページを子のない要素で表現する。
    /// Biểu diễn đường phân cách hoặc ngắt trang bằng phần tử không con.
    Hr,
    /// 画像を URL policy の対象として識別する。
    /// Nhận diện ảnh là đối tượng của chính sách URL.
    Img,
    /// 強調の意味を装飾用 CSS と区別して保つ。
    /// Giữ ý nghĩa nhấn mạnh riêng với CSS trang trí.
    Strong,
    /// 語調の強調を独立した Mark として保つ。
    /// Giữ nhấn giọng như Mark riêng.
    Em,
    /// 下線を有限の Mark 表現で保持する。
    /// Giữ gạch chân bằng biểu diễn Mark hữu hạn.
    U,
    /// 取り消し線を有限の Mark 表現で保持する。
    /// Giữ gạch bỏ bằng biểu diễn Mark hữu hạn.
    S,
    /// 上付き文字の意味を通常位置と区別する。
    /// Phân biệt ý nghĩa chữ trên với vị trí thường.
    Sup,
    /// 下付き文字の意味を通常位置と区別する。
    /// Phân biệt ý nghĩa chữ dưới với vị trí thường.
    Sub,
    /// インラインコードをブロックコードと区別する。
    /// Phân biệt mã nội dòng với khối mã.
    Code,
    /// リンクを URL 検証の対象として識別する。
    /// Nhận diện liên kết là đối tượng cần kiểm tra URL.
    A,
}
impl HtmlTag {
    pub(crate) fn name(self) -> &'static str { match self { Self::Document | Self::Text => "", Self::P => "p", Self::H1 => "h1", Self::H2 => "h2", Self::H3 => "h3", Self::H4 => "h4", Self::H5 => "h5", Self::H6 => "h6", Self::Nav => "nav", Self::Section => "section", Self::Blockquote => "blockquote", Self::Details => "details", Self::Summary => "summary", Self::Ul => "ul", Self::Ol => "ol", Self::Li => "li", Self::Pre => "pre", Self::Table => "table", Self::Caption => "caption", Self::Tr => "tr", Self::Td => "td", Self::Th => "th", Self::Figure => "figure", Self::Figcaption => "figcaption", Self::Span => "span", Self::Br => "br", Self::Hr => "hr", Self::Img => "img", Self::Strong => "strong", Self::Em => "em", Self::U => "u", Self::S => "s", Self::Sup => "sup", Self::Sub => "sub", Self::Code => "code", Self::A => "a" } }
    pub(crate) fn void(self) -> bool { matches!(self, Self::Br | Self::Hr | Self::Img) }
    pub(crate) fn inline(self) -> bool { matches!(self, Self::Text | Self::Span | Self::Br | Self::Img | Self::Strong | Self::Em | Self::U | Self::S | Self::Sup | Self::Sub | Self::Code | Self::A) }
    pub(crate) fn phrasing(self) -> bool { matches!(self, Self::P | Self::H1 | Self::H2 | Self::H3 | Self::H4 | Self::H5 | Self::H6 | Self::Caption | Self::Figcaption | Self::Summary | Self::Span | Self::Strong | Self::Em | Self::U | Self::S | Self::Sup | Self::Sub | Self::Code | Self::A) }
}
/// 属性の出力先を有限にして event 名を排除する。入力は Schema の対応表、結果は安全な名前。例: `HtmlAttribute::Href`。
/// Giới hạn đích thuộc tính để loại tên sự kiện. Đầu vào là ánh xạ Schema, kết quả là tên an toàn. Ví dụ: `HtmlAttribute::Href`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HtmlAttribute {
    /// 文書内で一意な参照先を保持する。
    /// Giữ đích tham chiếu duy nhất trong tài liệu.
    Id,
    /// 参照整合性を data 属性として往復させる。
    /// Chuyển qua lại tính nhất quán tham chiếu qua thuộc tính data.
    Reference,
    /// 編集保護の意図を有限の data 属性に閉じ込める。
    /// Giữ ý định bảo vệ chỉnh sửa trong thuộc tính data hữu hạn.
    Protected,
    /// 遷移先をリンク用 URL 検証に結び付ける。
    /// Gắn đích chuyển hướng với kiểm tra URL liên kết.
    Href,
    /// 画像の参照先を画像用 URL 検証に結び付ける。
    /// Gắn nguồn ảnh với kiểm tra URL ảnh.
    Src,
    /// 補足説明を実行構文ではなく文字列で保持する。
    /// Giữ mô tả bổ sung dưới dạng chuỗi, không phải cú pháp thực thi.
    Title,
    /// 画像の代替内容を保持する。
    /// Giữ nội dung thay thế ảnh.
    Alt,
    /// 画像寸法を有限の属性対応として扱う。
    /// Xử lý kích thước ngang ảnh bằng ánh xạ thuộc tính hữu hạn.
    Width,
    /// 画像の高さを有限の属性対応として扱う。
    /// Xử lý chiều cao ảnh bằng ánh xạ thuộc tính hữu hạn.
    Height,
    /// 行結合を格子検証で扱えるようにする。
    /// Cho phép kiểm tra lưới xử lý gộp hàng.
    Rowspan,
    /// 列結合を格子検証で扱えるようにする。
    /// Cho phép kiểm tra lưới xử lý gộp cột.
    Colspan,
    /// 番号付きリストの開始番号を保持する。
    /// Giữ số bắt đầu của danh sách đánh số.
    Start,
    /// リストの逆順番号付けを保持する。
    /// Giữ cách đánh số ngược của danh sách.
    Reversed,
    /// チェック状態をイベントではなく data 属性で交換する。
    /// Trao đổi trạng thái đánh dấu bằng thuộc tính data thay vì sự kiện.
    Checked,
    /// リンクの遷移先コンテキストを宣言で制限する。
    /// Giới hạn ngữ cảnh mở liên kết bằng khai báo.
    Target,
    /// リンク関係を固定された属性名で表現する。
    /// Biểu diễn quan hệ liên kết bằng tên thuộc tính cố định.
    Rel,
    /// 自然言語の宣言を内容から分離する。
    /// Tách khai báo ngôn ngữ tự nhiên khỏi nội dung.
    Lang,
    /// 文字方向を自然言語とは別に宣言する。
    /// Khai báo hướng chữ riêng với ngôn ngữ tự nhiên.
    Dir,
    /// コードの言語を実行せずに data 属性として保つ。
    /// Giữ ngôn ngữ mã bằng thuộc tính data mà không thực thi.
    Language,
    /// 名前付きスタイルを任意 CSS と区別する。
    /// Phân biệt kiểu có tên với CSS tùy ý.
    StyleName,
    /// 多段リストの意図を data 属性で保持する。
    /// Giữ ý định danh sách nhiều cấp bằng thuộc tính data.
    Multilevel,
    /// 表の提示目的を有限の属性宣言で保持する。
    /// Giữ mục đích trình bày bảng bằng khai báo thuộc tính hữu hạn.
    Role,
    /// 表の配置を任意 HTML なしで交換する。
    /// Trao đổi căn chỉnh bảng mà không cần HTML tùy ý.
    Align,
    /// 見出しセルが説明する範囲を保持する。
    /// Giữ phạm vi mà ô tiêu đề mô tả.
    Scope,
    /// ホスト管理の資産識別子を URL と区別する。
    /// Phân biệt mã tài nguyên do host quản lý với URL.
    AssetId,
    /// 媒体の参照先を専用 URL policy に通す。
    /// Cho nguồn đa phương tiện đi qua chính sách URL riêng.
    MediaSrc,
    /// 媒体種別を実行要素ではなく data 属性で保つ。
    /// Giữ loại đa phương tiện bằng thuộc tính data thay vì phần tử thực thi.
    MediaType,
    /// 媒体提供元の宣言を埋め込みコードと区別する。
    /// Phân biệt khai báo nhà cung cấp đa phương tiện với mã nhúng.
    Provider,
    /// 複数画像候補を画像 URL policy で検証できるようにする。
    /// Cho phép kiểm tra nhiều ứng viên ảnh bằng chính sách URL ảnh.
    Srcset,
    /// 差し込み対象の識別を表示値と分離する。
    /// Tách định danh trường trộn khỏi giá trị hiển thị.
    MergeKey,
    /// 差し込み値だけの更新を識別できるようにする。
    /// Cho phép nhận diện cập nhật riêng giá trị trường trộn.
    MergeValue,
    /// 保護領域内で値を更新できる意図を明示する。
    /// Thể hiện ý định cho phép cập nhật giá trị trong vùng bảo vệ.
    Fillable,
    /// メンションの識別を表示ラベルと分離する。
    /// Tách định danh mention khỏi nhãn hiển thị.
    MentionId,
    /// メンションの表示を識別子から独立して保持する。
    /// Giữ hiển thị mention độc lập với mã định danh.
    MentionLabel,
    /// 脚注の参照と定義で番号の整合性を検証する。
    /// Kiểm tra tính nhất quán số giữa tham chiếu và định nghĩa chú thích.
    FootnoteNumber,
}
impl HtmlAttribute {
    pub(crate) fn name(self) -> &'static str { match self { Self::Id => "id", Self::Reference => "data-reference", Self::Protected => "data-protected", Self::Href => "href", Self::Src => "src", Self::Title => "title", Self::Alt => "alt", Self::Width => "width", Self::Height => "height", Self::Rowspan => "rowspan", Self::Colspan => "colspan", Self::Start => "start", Self::Reversed => "reversed", Self::Checked => "data-checked", Self::Target => "target", Self::Rel => "rel", Self::Lang => "lang", Self::Dir => "dir", Self::Language => "data-language", Self::StyleName => "data-style", Self::Multilevel => "data-multilevel", Self::Role => "role", Self::Align => "align", Self::Scope => "scope", Self::AssetId => "data-asset-id", Self::MediaSrc => "data-media-src", Self::MediaType => "data-media-type", Self::Provider => "data-provider", Self::Srcset => "srcset", Self::MergeKey => "data-merge-key", Self::MergeValue => "data-merge-value", Self::Fillable => "data-fillable", Self::MentionId => "data-mention-id", Self::MentionLabel => "data-mention-label", Self::FootnoteNumber => "data-footnote-number" } }
}
/// CSS のプロパティを限定して任意宣言を防ぐ。入力と出力は同じ型を使う。例: `CssProperty::Color`。
/// Giới hạn thuộc tính CSS để chặn khai báo tùy ý. Nhập và xuất dùng cùng kiểu. Ví dụ: `CssProperty::Color`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CssProperty {
    /// 文字色だけを宣言し、任意 CSS を許可しない。
    /// Chỉ khai báo màu chữ, không cho phép CSS tùy ý.
    Color,
    /// 背景色を文字色と別の許可領域で扱う。
    /// Xử lý màu nền bằng miền cho phép riêng với màu chữ.
    BackgroundColor,
    /// 書体を Schema の有限値に制限する。
    /// Giới hạn phông chữ theo giá trị hữu hạn của Schema.
    FontFamily,
    /// 文字サイズを Schema の有限値に制限する。
    /// Giới hạn cỡ chữ theo giá trị hữu hạn của Schema.
    FontSize,
    /// 行間を検証済みの値だけで交換する。
    /// Trao đổi giãn dòng chỉ bằng giá trị đã kiểm tra.
    LineHeight,
    /// 段落内の配置を方向指定と区別する。
    /// Phân biệt căn chỉnh trong đoạn với chỉ định hướng.
    TextAlign,
    /// 文字の進行方向を配置とは別に保つ。
    /// Giữ hướng tiến chữ riêng với căn chỉnh.
    Direction,
    /// 横寸法を許可された CSS 値だけで表す。
    /// Biểu diễn kích thước ngang chỉ bằng giá trị CSS cho phép.
    Width,
    /// 縦寸法を許可された CSS 値だけで表す。
    /// Biểu diễn kích thước dọc chỉ bằng giá trị CSS cho phép.
    Height,
    /// 枠線の太さを他の枠線設定と分離する。
    /// Tách độ dày viền khỏi cấu hình viền khác.
    BorderWidth,
    /// 枠線の種類を有限値で保持する。
    /// Giữ kiểu viền bằng giá trị hữu hạn.
    BorderStyle,
    /// 枠線の色を背景色と区別する。
    /// Phân biệt màu viền với màu nền.
    BorderColor,
    /// セル内の縦配置を横配置と区別する。
    /// Phân biệt căn dọc trong ô với căn ngang.
    VerticalAlign,
    /// インデントを任意の余白宣言へ拡張しない。
    /// Không mở rộng thụt lề thành khai báo khoảng lề tùy ý.
    MarginLeft,
    /// リストの記号を検証済みの値で交換する。
    /// Trao đổi ký hiệu danh sách bằng giá trị đã kiểm tra.
    ListStyleType,
    /// 改ページの意図を有限の宣言で保持する。
    /// Giữ ý định ngắt trang bằng khai báo hữu hạn.
    BreakAfter,
}
impl CssProperty {
    pub(crate) fn name(self) -> &'static str { match self { Self::Color => "color", Self::BackgroundColor => "background-color", Self::FontFamily => "font-family", Self::FontSize => "font-size", Self::LineHeight => "line-height", Self::TextAlign => "text-align", Self::Direction => "direction", Self::Width => "width", Self::Height => "height", Self::BorderWidth => "border-width", Self::BorderStyle => "border-style", Self::BorderColor => "border-color", Self::VerticalAlign => "vertical-align", Self::MarginLeft => "margin-left", Self::ListStyleType => "list-style-type", Self::BreakAfter => "break-after" } }
}
/// 利用目的で URL の許可域を分ける。validate_url の入力であり許可結果を変える。例: `UrlKind::Image`。
/// Tách miền URL theo mục đích sử dụng. Là đầu vào của validate_url và quyết định kết quả cho phép. Ví dụ: `UrlKind::Image`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UrlKind {
    /// 遷移用の scheme を資源読み込みと区別して許可する。
    /// Cho phép scheme chuyển hướng riêng với việc tải tài nguyên.
    Link,
    /// 画像用 origin 集合で読み込み先を制限する。
    /// Giới hạn nơi tải bằng tập origin dành cho ảnh.
    Image,
    /// 媒体用 origin 集合を画像の許可と分離する。
    /// Tách tập origin đa phương tiện khỏi quyền cho ảnh.
    Media,
}
/// tag/attributes/styles だけを宣言して HTML コールバックを排除する。Schema へ渡す規則。例: `HtmlRule::new(HtmlTag::P)`。
/// Chỉ khai báo tag/attributes/styles để loại callback HTML. Là quy tắc truyền vào Schema. Ví dụ: `HtmlRule::new(HtmlTag::P)`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HtmlRule {
    /// 安全な有限タグを選び、任意の要素名を持ち込ませない。
    /// Chọn thẻ hữu hạn an toàn để không đưa tên phần tử tùy ý vào.
    pub tag: HtmlTag,
    /// モデル属性名から出力先を宣言し、イベント属性への迂回を防ぐ。
    /// Khai báo đích xuất từ tên thuộc tính mô hình để ngăn lách sang thuộc tính sự kiện.
    #[serde(default)]
    pub attributes: BTreeMap<String, HtmlAttribute>,
    /// モデル属性を検証可能な CSS 出力先だけに結び付ける。
    /// Chỉ gắn thuộc tính mô hình với đích CSS có thể kiểm tra.
    #[serde(default)]
    pub styles: BTreeMap<String, CssProperty>,
}
impl HtmlRule {
    /// tag を受け空の対応表を持つ規則を返し、暗黙の属性許可を避ける。例: `HtmlRule::new(HtmlTag::P)`。
    /// Nhận tag và trả quy tắc có ánh xạ rỗng để tránh ngầm cho phép thuộc tính. Ví dụ: `HtmlRule::new(HtmlTag::P)`.
    pub fn new(tag:HtmlTag)->Self {Self {tag,attributes:BTreeMap::new(),styles:BTreeMap::new()}}
}
/// base_url と origin 集合で取得先を制限し、ネットワーク権限を付与しない。Schema の入力。例: `Policy::default()`。
/// Giới hạn đích bằng base_url và tập origin, không cấp quyền tải mạng. Là đầu vào của Schema. Ví dụ: `Policy::default()`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    /// 相対 URL の基準と同一 origin の判定をホストが明示できるようにする。
    /// Cho host chỉ rõ cơ sở URL tương đối và cách xác định cùng origin.
    pub base_url: Option<String>,
    /// 正規化済み HTTPS origin に限って画像の外部参照を許可する。
    /// Chỉ cho phép nguồn ảnh ngoài qua origin HTTPS chuẩn hóa.
    #[serde(default)]
    pub image_origins: BTreeSet<String>,
    /// 媒体の外部参照権限を画像の権限から分離する。
    /// Tách quyền nguồn đa phương tiện ngoài khỏi quyền ảnh.
    #[serde(default)]
    pub media_origins: BTreeSet<String>,
}
impl Policy {
    pub(crate) fn validate(&self) -> Result<()> {
        if let Some(base) = &self.base_url { let url = Url::parse(base).map_err(|_| EditorError::InvalidSchema)?; if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() || url.host_str().is_none() { return Err(EditorError::InvalidSchema); } }
        for origin in self.image_origins.iter().chain(&self.media_origins) { let url = Url::parse(origin).map_err(|_| EditorError::InvalidSchema)?; if url.scheme() != "https" || url.origin().ascii_serialization() != *origin || !url.username().is_empty() || url.password().is_some() { return Err(EditorError::InvalidSchema); } }
        Ok(())
    }
    /// self/value/kind を URL parser で検査し、許可なら ()、違反ならエラーを返す。取得は行わない。例: `policy.validate_url("/a.png", UrlKind::Image)`。
    /// Kiểm self/value/kind bằng trình phân tích URL, trả () nếu cho phép hoặc lỗi khi vi phạm. Không tải dữ liệu. Ví dụ: `policy.validate_url("/a.png", UrlKind::Image)`.
    pub fn validate_url(&self, value: &str, kind: UrlKind) -> Result<()> {
        if value.is_empty() || value.trim() != value || value.chars().any(|ch| ch.is_control() || ch == '\\') || encoded_control(value) { return Err(EditorError::InvalidAttribute); }
        if kind!=UrlKind::Link && value.starts_with("//") {return Err(EditorError::InvalidAttribute);}
        let absolute = Url::parse(value);
        let relative = matches!(absolute, Err(url::ParseError::RelativeUrlWithoutBase));
        let url = if relative { Url::parse(self.base_url.as_deref().unwrap_or("https://editor.invalid/")).and_then(|base| base.join(value)) } else { absolute }.map_err(|_| EditorError::InvalidAttribute)?;
        if !url.username().is_empty() || url.password().is_some() { return Err(EditorError::InvalidAttribute); }
        match kind {
            UrlKind::Link if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") => Ok(()),
            UrlKind::Image | UrlKind::Media => {
                if !matches!(url.scheme(),"http"|"https") { return Err(EditorError::InvalidAttribute); }
                let base = self.base_url.as_ref().and_then(|base| Url::parse(base).ok());
                let same_origin = base.as_ref().is_some_and(|base| base.origin() == url.origin());
                let allowed = match kind { UrlKind::Image => &self.image_origins, _ => &self.media_origins };
                if same_origin || (relative && !value.starts_with("//") && base.is_none()) || allowed.contains(&url.origin().ascii_serialization()) { Ok(()) } else { Err(EditorError::InvalidAttribute) }
            },
            _ => Err(EditorError::InvalidAttribute),
        }
    }
    pub(crate) fn validate_image_sources(&self,value:&str)->bool {
        let mut count=0;
        value.split(',').all(|candidate| {
            count+=1;
            let mut parts=candidate.split_ascii_whitespace();
            let Some(url)=parts.next() else {return false;};
            let Some(width)=parts.next().and_then(|value|value.strip_suffix('w')) else {return false;};
            count<=16 && parts.next().is_none() && !width.is_empty() && width.bytes().all(|byte|byte.is_ascii_digit()) && width.parse::<u32>().is_ok_and(|width|width>0) && self.validate_url(url,UrlKind::Image).is_ok()
        })
    }
}
fn encoded_control(value: &str) -> bool {
    value.as_bytes().windows(3).any(|part| part[0] == b'%' && hex(part[1]).zip(hex(part[2])).is_some_and(|(a, b)| { let byte = a * 16 + b; byte < 32 || byte == 127 || byte == b'\\' }))
}
fn hex(byte: u8) -> Option<u8> { match byte { b'0'..=b'9' => Some(byte - b'0'), b'a'..=b'f' => Some(byte - b'a' + 10), b'A'..=b'F' => Some(byte - b'A' + 10), _ => None } }
pub(crate) fn css_value(property: CssProperty, value: &str) -> bool {
    let mut input = ParserInput::new(value);
    let mut parser = Parser::new(&mut input);
    let Ok(token) = parser.next().cloned() else { return false; };
    let valid = match (property, token) {
        (CssProperty::Color | CssProperty::BackgroundColor | CssProperty::BorderColor, Token::Hash(value) | Token::IDHash(value)) => matches!(value.len(), 3 | 4 | 6 | 8) && value.bytes().all(|byte| byte.is_ascii_hexdigit()),
        (CssProperty::Color | CssProperty::BackgroundColor | CssProperty::BorderColor, Token::Ident(value)) => matches!(value.as_ref(), "black" | "white" | "red" | "green" | "blue" | "yellow" | "gray" | "transparent"),
        (CssProperty::FontFamily, Token::Ident(value)) => matches!(value.as_ref(), "sans-serif" | "serif" | "monospace"),
        (CssProperty::TextAlign, Token::Ident(value)) => matches!(value.as_ref(), "left" | "right" | "center" | "justify" | "start" | "end"),
        (CssProperty::ListStyleType, Token::Ident(value)) => matches!(value.as_ref(), "disc" | "circle" | "square" | "decimal" | "lower-alpha" | "upper-alpha" | "lower-roman" | "upper-roman"),
        (CssProperty::BreakAfter, Token::Ident(value)) => value.as_ref()=="page",
        (CssProperty::Direction, Token::Ident(value)) => matches!(value.as_ref(), "ltr" | "rtl"),
        (CssProperty::VerticalAlign, Token::Ident(value)) => matches!(value.as_ref(), "top" | "middle" | "bottom" | "baseline"),
        (CssProperty::BorderStyle, Token::Ident(value)) => matches!(value.as_ref(), "none" | "solid" | "dashed" | "dotted" | "double"),
        (CssProperty::LineHeight, Token::Number { value, .. }) => [1.0, 1.15, 1.5, 2.0].contains(&value),
        (CssProperty::FontSize, Token::Dimension { value, unit, .. }) => unit.eq_ignore_ascii_case("px") && [10.0,12.0,14.0,16.0,18.0,24.0,32.0,48.0].contains(&value),
        (CssProperty::Width | CssProperty::Height | CssProperty::MarginLeft | CssProperty::BorderWidth, Token::Dimension { value, unit, .. }) => unit.eq_ignore_ascii_case("px") && value.is_finite() && (0.0..=10000.0).contains(&value),
        _ => false,
    };
    valid && parser.is_exhausted()
}
pub(crate) fn parse_style(value: &str) -> Vec<(String, String)> {
    let mut input = ParserInput::new(value);
    let mut parser = Parser::new(&mut input);
    let mut result = Vec::new();
    while !parser.is_exhausted() {
        let declaration = parser.parse_until_before(cssparser::Delimiter::Semicolon, |parser| {
            let name = parser.expect_ident_cloned()?.to_ascii_lowercase();
            parser.expect_colon()?;
            let start = parser.position();
            while parser.next_including_whitespace_and_comments().is_ok() {}
            let value = parser.slice_from(start).trim().to_owned();
            Ok::<_, cssparser::ParseError<'_, ()>>((name, value))
        });
        if let Ok(declaration) = declaration { result.push(declaration); }
        if parser.expect_semicolon().is_err() { break; }
    }
    result
}
