use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::rc::Rc;
use imbl::{GenericOrdMap, shared_ptr::RcK};
use crate::error::{EditorError, Result};
use crate::limits::Limits;
use crate::model::{AttributeValue, Attributes, Node};
use serde::{Deserialize, Serialize};
use crate::policy::{CssProperty, HtmlAttribute, HtmlRule, HtmlTag, Policy, UrlKind};

/// 構造の意味を有限集合に固定する。例: `Role::Block`。
/// Cố định ý nghĩa cấu trúc bằng tập hữu hạn. Ví dụ: `Role::Block`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    /// 検証の起点を通常の子ノードと区別する。
    /// Phân biệt điểm bắt đầu kiểm tra với nút con thường.
    Document,
    /// 文書先頭の題名を通常の見出しと区別する。
    /// Phân biệt nhan đề đầu tài liệu với tiêu đề thường.
    Title,
    /// ブロック単位の子構造をインラインから分離する。
    /// Tách cấu trúc con cấp khối khỏi nội dòng.
    Block,
    /// 本文中の要素をブロックから区別する。
    /// Phân biệt phần tử trong dòng văn bản với khối.
    Inline,
    /// 文字内容を子ノードの構造と区別して検証する。
    /// Kiểm tra nội dung chữ riêng với cấu trúc nút con.
    Text,
    /// 論理格子の検証が必要な領域を識別する。
    /// Nhận diện vùng cần kiểm tra lưới logic.
    Table,
    /// 表説明を論理行数に含めないようにする。
    /// Không tính mô tả bảng vào số hàng logic.
    Caption,
    /// 画像説明を表説明とは別の親構造で検証する。
    /// Kiểm tra mô tả ảnh theo cấu trúc cha riêng với mô tả bảng.
    ImageCaption,
    /// 折りたたみ見出しを通常のブロックから区別する。
    /// Phân biệt tiêu đề vùng gấp với khối thường.
    Summary,
    /// セルを表の行単位に制限する。
    /// Giới hạn ô theo đơn vị hàng của bảng.
    Row,
    /// 結合範囲を検証するセルを他のブロックと区別する。
    /// Phân biệt ô cần kiểm tra miền gộp với khối khác.
    Cell,
}
/// 属性の領域を宣言し任意コードを排除する。例: `AttributeDomain::Bool`。
/// Khai báo miền thuộc tính để loại mã tùy ý. Ví dụ: `AttributeDomain::Bool`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AttributeDomain {
    /// 文字列による曖昧な真偽表現を受け付けない。
    /// Không nhận biểu diễn đúng sai mơ hồ bằng chuỗi.
    Bool,
    /// 整数を宣言済みの閉区間だけに制限する。
    /// Giới hạn số nguyên trong khoảng đóng đã khai báo.
    Integer {
        /// 下限を含め、Schema で共通に検証できるようにする。
        /// Gồm cận dưới để kiểm tra thống nhất trong Schema.
        min: i64,
        /// 上限を含め、共有可能な整数範囲を超えさせない。
        /// Gồm cận trên để không vượt miền số nguyên dùng chung.
        max: i64,
    },
    /// 文字数ではなく保存量で自由文字列を制限する。
    /// Giới hạn chuỗi tự do theo dung lượng lưu thay vì số ký tự.
    Text {
        /// UTF-8 バイト数で属性の保存予算を宣言する。
        /// Khai báo ngân sách lưu thuộc tính bằng số byte UTF-8.
        max_bytes: u32,
    },
    /// 任意の文字列を受けず、有限の選択肢に閉じる。
    /// Không nhận chuỗi tùy ý, giới hạn trong lựa chọn hữu hạn.
    Enum {
        /// 空でない許可集合により入力と出力の意味を一致させる。
        /// Đồng nhất ý nghĩa nhập xuất bằng tập cho phép không rỗng.
        values: BTreeSet<String>,
    },
    /// 文書内の一意性を参照整合性と合わせて検証する。
    /// Kiểm tra tính duy nhất trong tài liệu cùng tính nhất quán tham chiếu.
    Id,
    /// 存在する Id への参照だけを確定できるようにする。
    /// Chỉ cho chốt tham chiếu tới Id tồn tại.
    Reference,
    /// ホスト用の識別子を文書内 Id の一意性検証から分離する。
    /// Tách định danh cho host khỏi kiểm tra tính duy nhất của Id trong tài liệu.
    Identifier,
    /// 画像候補列を幅指定と URL policy の両方で制限する。
    /// Giới hạn danh sách ảnh bằng cả chỉ định chiều rộng và chính sách URL.
    ImageSources,
    /// URL を利用目的に応じた policy に通す。
    /// Cho URL đi qua chính sách theo mục đích sử dụng.
    Url {
        /// 画像や媒体の権限をリンクの scheme 許可と混同しない。
        /// Không nhầm quyền ảnh hoặc đa phương tiện với scheme liên kết được phép.
        kind: UrlKind,
    },
    /// CSS の出力先と値を宣言に閉じ込める。
    /// Giữ đích xuất và giá trị CSS trong khai báo.
    Css {
        /// 許可値を検証する CSS の意味を固定する。
        /// Cố định ý nghĩa CSS dùng để kiểm tra giá trị cho phép.
        property: CssProperty,
        /// プロパティに適合する有限の値だけを通す。
        /// Chỉ cho qua giá trị hữu hạn phù hợp với thuộc tính CSS.
        values: BTreeSet<String>,
    },
}
/// 必須属性を同じ検証器で扱う。例: `AttributeSpec { required: false, domain: AttributeDomain::Bool }`。
/// Dùng cùng bộ kiểm cho thuộc tính bắt buộc. Ví dụ: `AttributeSpec { required: false, domain: AttributeDomain::Bool }`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttributeSpec {
    /// 必須値の欠落を任意属性の省略と区別する。
    /// Phân biệt thiếu giá trị bắt buộc với bỏ thuộc tính tùy chọn.
    pub required: bool,
    /// 同じ領域で編集時と codec の値を検証する。
    /// Kiểm tra giá trị khi sửa và trong codec bằng cùng miền.
    pub domain: AttributeDomain,
}
/// 子の役割と個数を宣言し外部 validator を不要にする。例: `Schema::basic()`。
/// Khai báo vai trò và số con để không cần validator bên ngoài. Ví dụ: `Schema::basic()`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NodeSpec {
    /// 型名と独立した構造上の意味で親子関係を検証する。
    /// Kiểm tra quan hệ cha con theo ý nghĩa cấu trúc độc lập với tên kiểu.
    pub role: Role,
    /// 子の型名を列挙せず、許可する構造の役割を宣言する。
    /// Khai báo vai trò cấu trúc được phép thay vì liệt kê tên kiểu con.
    pub children: BTreeSet<Role>,
    /// 空の構造を許すかどうかを codec と編集で一致させる。
    /// Thống nhất việc cho phép cấu trúc rỗng giữa codec và chỉnh sửa.
    pub min_children: u32,
    /// 子数の局所的な上限を文書全体の quota と区別する。
    /// Phân biệt cận số con cục bộ với quota toàn tài liệu.
    pub max_children: u32,
    /// 子を持たない編集単位として前後の位置を検証する。
    /// Kiểm tra vị trí trước sau như đơn vị sửa không có nút con.
    pub atom: bool,
    /// コード領域などで Mark 付きや非 Text の子を拒む。
    /// Từ chối con có Mark hoặc không phải Text trong vùng như khối mã.
    pub text_only: bool,
    /// 未宣言の属性を持ち込ませず、値の領域を共有する。
    /// Không cho đưa thuộc tính chưa khai báo vào, chia sẻ miền giá trị.
    pub attributes: BTreeMap<String, AttributeSpec>,
    /// 適用可能な Mark を登録済みの名前に限定する。
    /// Giới hạn Mark áp dụng bằng tên đã đăng ký.
    pub marks: BTreeSet<String>,
    /// 入力と出力で別の HTML 規則を持たせない。
    /// Không duy trì quy tắc HTML khác nhau giữa nhập và xuất.
    pub html: HtmlRule,
}
/// マーク属性と HTML 規則を同じ検証に通す。引数は宣言、結果は仕様。例: `Schema::basic()`。
/// Kiểm thuộc tính dấu và quy tắc HTML cùng nhau. Đầu vào là khai báo, kết quả là đặc tả. Ví dụ: `Schema::basic()`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarkSpec {
    /// 装飾の値も Node と同じ属性検証へ通す。
    /// Cho cả giá trị định dạng đi qua cùng kiểm tra thuộc tính với Node.
    pub attributes: BTreeMap<String, AttributeSpec>,
    /// 装飾を安全な有限 HTML 宣言で交換する。
    /// Trao đổi định dạng bằng khai báo HTML hữu hạn an toàn.
    pub html: HtmlRule,
}
/// 不変の宣言を共有して複製時の深いコピーを防ぐ。例: `Schema::basic().clone()`。
/// Chia sẻ khai báo bất biến để tránh sao chép sâu khi nhân bản. Ví dụ: `Schema::basic().clone()`.
#[derive(Clone, Debug)]
pub struct Schema { data: Rc<SchemaData> }
#[derive(Debug)]
struct SchemaData { nodes: BTreeMap<String, NodeSpec>, marks: BTreeMap<String, MarkSpec>, root: String, policy: Policy }
// 描画側へ検証済みの宣言だけを渡し、別の既定 Schema を持たせない。
// Chỉ chuyển khai báo đã kiểm cho phía render để không duy trì Schema mặc định thứ hai.
impl Serialize for Schema {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut config = serializer.serialize_struct("Schema", 5)?;
        config.serialize_field("version", &1u32)?;
        config.serialize_field("root", &self.data.root)?;
        config.serialize_field("nodes", &self.data.nodes)?;
        config.serialize_field("marks", &self.data.marks)?;
        config.serialize_field("policy", &self.data.policy)?;
        config.end()
    }
}
#[derive(Clone, Debug, Default)]
pub(crate) struct IdIndex { ids: GenericOrdMap<String, u32, RcK>, references: GenericOrdMap<String, u32, RcK>, footnotes: GenericOrdMap<String, (String,i64,bool), RcK> }
impl Schema {
    /// root と宣言を受け不正な役割参照を拒む。例: `Schema::basic()`。
    /// Nhận root và khai báo, từ chối tham chiếu vai trò sai. Ví dụ: `Schema::basic()`.
    /// 既定の URL policy で検証済み Schema または InvalidSchema を返し、設定の誤りを境界で止める。
    /// Trả Schema đã kiểm tra hoặc InvalidSchema với chính sách URL mặc định để chặn lỗi cấu hình tại biên.
    pub fn new(root: String, nodes: BTreeMap<String, NodeSpec>, marks: BTreeMap<String, MarkSpec>) -> Result<Self> {
        Self::with_policy(root, nodes, marks, Policy::default())
    }
    /// root/nodes/marks/policy を一体で検証し迂回を防ぎ、Schema またはエラーを返す。例: `Schema::with_policy(root, nodes, marks, Policy::default())`。
    /// Kiểm root/nodes/marks/policy cùng nhau để chặn vượt kiểm tra, trả Schema hoặc lỗi. Ví dụ: `Schema::with_policy(root, nodes, marks, Policy::default())`.
    pub fn with_policy(root: String, nodes: BTreeMap<String, NodeSpec>, marks: BTreeMap<String, MarkSpec>, policy: Policy) -> Result<Self> {
        policy.validate()?;
        if nodes.get(&root).is_none_or(|spec| spec.role != Role::Document) { return Err(EditorError::InvalidSchema); }
        for (name, spec) in &nodes {
            if !identifier(name) || spec.min_children > spec.max_children || (spec.atom && (spec.min_children != 0 || spec.max_children != 0 || !spec.children.is_empty())) || (spec.role == Role::Text && (name!="text" || !spec.children.is_empty() || spec.min_children != 0)) || spec.marks.iter().any(|name| !marks.contains_key(name)) { return Err(EditorError::InvalidSchema); }
            validate_domains(&spec.attributes)?;
            validate_html_rule(&spec.html, &spec.attributes)?;
            if (spec.role == Role::Document) != (spec.html.tag == HtmlTag::Document) || (spec.role == Role::Text) != (spec.html.tag == HtmlTag::Text) || (spec.html.tag.void() && !spec.atom) { return Err(EditorError::InvalidSchema); }
            if matches!(spec.html.tag, HtmlTag::Table) != (spec.role == Role::Table) || matches!(spec.html.tag, HtmlTag::Tr) != (spec.role == Role::Row) || matches!(spec.html.tag, HtmlTag::Td | HtmlTag::Th) != (spec.role == Role::Cell) { return Err(EditorError::InvalidSchema); }
            if (spec.html.tag == HtmlTag::Caption) != (spec.role == Role::Caption) { return Err(EditorError::InvalidSchema); }
            if (spec.html.tag == HtmlTag::Figcaption) != (spec.role == Role::ImageCaption) { return Err(EditorError::InvalidSchema); }
            if (spec.html.tag == HtmlTag::Summary) != (spec.role == Role::Summary) { return Err(EditorError::InvalidSchema); }
            if spec.html.tag == HtmlTag::Details && !spec.children.contains(&Role::Summary) { return Err(EditorError::InvalidSchema); }
            if matches!(spec.html.tag,HtmlTag::Strong|HtmlTag::Em|HtmlTag::U|HtmlTag::S|HtmlTag::Sup|HtmlTag::Sub|HtmlTag::Code|HtmlTag::A) {return Err(EditorError::InvalidSchema);}
            if (spec.role==Role::Inline)!=(spec.html.tag.inline() && spec.html.tag!=HtmlTag::Text) || (spec.atom && !matches!(spec.html.tag,HtmlTag::Span|HtmlTag::Br|HtmlTag::Hr|HtmlTag::Img|HtmlTag::Figure)) || (spec.html.tag==HtmlTag::Pre && (!spec.text_only || spec.children.len()!=1 || !spec.children.contains(&Role::Text))) {return Err(EditorError::InvalidSchema);}
            if spec.html.tag==HtmlTag::Figure && spec.atom && ![HtmlAttribute::MediaSrc,HtmlAttribute::MediaType].iter().all(|mapping|spec.html.attributes.iter().any(|(key,value)|value==mapping && spec.attributes[key].required)) {return Err(EditorError::InvalidSchema);}
            if spec.html.attributes.values().any(|mapping|matches!(mapping,HtmlAttribute::MergeKey|HtmlAttribute::MergeValue|HtmlAttribute::Fillable)) && (!spec.atom || spec.html.tag!=HtmlTag::Span || !spec.html.attributes.iter().any(|(key,mapping)|*mapping==HtmlAttribute::MergeKey && spec.attributes[key].required)) {return Err(EditorError::InvalidSchema);}
            if spec.html.attributes.values().any(|mapping|matches!(mapping,HtmlAttribute::MentionId|HtmlAttribute::MentionLabel)) && (!spec.atom || spec.html.tag!=HtmlTag::Span || ![HtmlAttribute::MentionId,HtmlAttribute::MentionLabel].iter().all(|mapping|spec.html.attributes.iter().any(|(key,value)|value==mapping && spec.attributes[key].required))) {return Err(EditorError::InvalidSchema);}
            if (spec.role==Role::Title && spec.html.tag!=HtmlTag::H1) || spec.html.attributes.values().any(|mapping|*mapping==HtmlAttribute::FootnoteNumber) && (!matches!(spec.html.tag,HtmlTag::Span|HtmlTag::Section) || (spec.html.tag==HtmlTag::Span)!=spec.atom || ![HtmlAttribute::Id,HtmlAttribute::Reference,HtmlAttribute::FootnoteNumber].iter().all(|mapping|spec.html.attributes.iter().any(|(key,value)|value==mapping && spec.attributes[key].required))) {return Err(EditorError::InvalidSchema);}
            for role in &spec.children {
                if !nodes.values().any(|child| child.role==*role && html_child(spec.html.tag,child.html.tag)) { return Err(EditorError::InvalidSchema); }
            }
        }
        for (name,spec) in &marks {
            if !identifier(name) {return Err(EditorError::InvalidSchema);}
            validate_domains(&spec.attributes)?;
            validate_html_rule(&spec.html, &spec.attributes)?;
            if !spec.html.tag.inline() || spec.html.tag.void() || spec.html.tag == HtmlTag::Text { return Err(EditorError::InvalidSchema); }
        }
        Ok(Self { data: Rc::new(SchemaData { nodes, marks, root, policy }) })
    }
    /// config の version 1 宣言を制限付きで読み、Schema またはエラーを返して任意コードを排除する。例: `Schema::from_json_config(config)`。
    /// Đọc khai báo version 1 trong config có giới hạn, trả Schema hoặc lỗi để loại mã tùy ý. Ví dụ: `Schema::from_json_config(config)`.
    pub fn from_json_config(config: &str) -> Result<Self> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Config { version: u32, root: String, nodes: BTreeMap<String, NodeSpec>, marks: BTreeMap<String, MarkSpec>, policy: Policy }
        crate::interchange::snapshot::preflight(config,1024*1024,32,100_000,None).map_err(|error|if error==EditorError::QuotaExceeded {error}else {EditorError::InvalidSchema})?;
        let config: Config = serde_json::from_str(config).map_err(|_| EditorError::InvalidSchema)?;
        if config.version != 1 { return Err(EditorError::InvalidSchema); }
        Self::with_policy(config.root, config.nodes, config.marks, config.policy)
    }
    /// 基礎の文書と表を宣言で返す。例: `Schema::basic()`。
    /// Trả khai báo tài liệu và bảng cơ bản. Ví dụ: `Schema::basic()`.
    /// 引数なしで基礎宣言を返し、ホストが最初の利用に独自設定を用意せずに済むようにする。
    /// Trả khai báo cơ bản không cần tham số để host không phải chuẩn bị cấu hình riêng cho lần dùng đầu.
    pub fn basic() -> Self {
        let common = BTreeMap::from([
            ("protected".into(), AttributeSpec { required: false, domain: AttributeDomain::Bool }),
            ("id".into(), AttributeSpec { required: false, domain: AttributeDomain::Id }),
            ("reference".into(), AttributeSpec { required: false, domain: AttributeDomain::Reference }),
            ("lang".into(), AttributeSpec { required: false, domain: AttributeDomain::Text { max_bytes: 64 } }),
            ("dir".into(), enumeration(&["ltr", "rtl", "auto"])),
        ]);
        let mut marks = BTreeMap::new();
        for (name, tag) in [("strong", HtmlTag::Strong), ("em", HtmlTag::Em), ("code", HtmlTag::Code), ("underline", HtmlTag::U), ("strike", HtmlTag::S), ("sup", HtmlTag::Sup), ("sub", HtmlTag::Sub)] {
            marks.insert(name.into(), MarkSpec { attributes: BTreeMap::new(), html: HtmlRule::new(tag) });
        }
        let link_attributes = BTreeMap::from([
            ("href".into(), AttributeSpec { required: true, domain: AttributeDomain::Url { kind: UrlKind::Link } }),
            ("title".into(), AttributeSpec { required: false, domain: AttributeDomain::Text { max_bytes: 4096 } }),
            ("target".into(), enumeration(&["_blank", "_self"])),
        ]);
        marks.insert("link".into(), MarkSpec { attributes: link_attributes, html: HtmlRule { tag: HtmlTag::A, attributes: BTreeMap::from([("href".into(), HtmlAttribute::Href), ("title".into(), HtmlAttribute::Title), ("target".into(), HtmlAttribute::Target)]), styles: BTreeMap::new() } });
        for (name, property, values) in [("color", CssProperty::Color, color_values(&["black", "white", "red", "green", "blue"])), ("background", CssProperty::BackgroundColor, color_values(&["transparent", "yellow"])), ("font", CssProperty::FontFamily, ["sans-serif", "serif", "monospace"].into_iter().map(String::from).collect()), ("size", CssProperty::FontSize, ["10px","12px","14px","16px","18px","24px","32px","48px"].into_iter().map(String::from).collect())] {
            marks.insert(name.into(), MarkSpec { attributes: BTreeMap::from([("value".into(), AttributeSpec { required: true, domain: AttributeDomain::Css { property, values } })]), html: HtmlRule { tag: HtmlTag::Span, attributes: BTreeMap::new(), styles: BTreeMap::from([("value".into(), property)]) } });
        }
        let mut nodes = BTreeMap::new();
        for (name, role, tag, children, min, atom, text_only) in [
            ("doc", Role::Document, HtmlTag::Document, vec![Role::Title, Role::Block, Role::Table], 1, false, false),
            ("document_title", Role::Title, HtmlTag::H1, vec![Role::Text, Role::Inline], 1, false, false),
            ("table_of_contents", Role::Block, HtmlTag::Nav, vec![Role::Block], 1, false, false),
            ("footnote_definition", Role::Block, HtmlTag::Section, vec![Role::Block, Role::Table], 1, false, false),
            ("footnote_ref", Role::Inline, HtmlTag::Span, vec![], 0, true, false),
            ("mention", Role::Inline, HtmlTag::Span, vec![], 0, true, false),
            ("page_break", Role::Block, HtmlTag::Hr, vec![], 0, true, false),
            ("paragraph", Role::Block, HtmlTag::P, vec![Role::Text, Role::Inline], 1, false, false),
            ("text", Role::Text, HtmlTag::Text, vec![], 0, false, false),
            ("atom", Role::Inline, HtmlTag::Span, vec![], 0, true, false),
            ("merge_field", Role::Inline, HtmlTag::Span, vec![], 0, true, false),
            ("hard_break", Role::Inline, HtmlTag::Br, vec![], 0, true, false),
            ("horizontal_rule", Role::Block, HtmlTag::Hr, vec![], 0, true, false),
            ("code_block", Role::Block, HtmlTag::Pre, vec![Role::Text], 1, false, true),
            ("blockquote", Role::Block, HtmlTag::Blockquote, vec![Role::Block, Role::Table], 1, false, false),
            ("spoiler", Role::Block, HtmlTag::Details, vec![Role::Summary, Role::Block, Role::Table], 1, false, false),
            ("spoiler_title", Role::Summary, HtmlTag::Summary, vec![Role::Text, Role::Inline], 1, false, false),
            ("bullet_list", Role::Block, HtmlTag::Ul, vec![Role::Block], 1, false, false),
            ("ordered_list", Role::Block, HtmlTag::Ol, vec![Role::Block], 1, false, false),
            ("list_item", Role::Block, HtmlTag::Li, vec![Role::Block, Role::Table], 1, false, false),
            ("table", Role::Table, HtmlTag::Table, vec![Role::Caption, Role::Row], 1, false, false),
            ("table_caption", Role::Caption, HtmlTag::Caption, vec![Role::Text, Role::Inline], 1, false, false),
            ("row", Role::Row, HtmlTag::Tr, vec![Role::Cell], 0, false, false),
            ("cell", Role::Cell, HtmlTag::Td, vec![Role::Block, Role::Table], 1, false, false),
            ("header_cell", Role::Cell, HtmlTag::Th, vec![Role::Block, Role::Table], 1, false, false),
            ("image", Role::Inline, HtmlTag::Img, vec![], 0, true, false),
            ("image_block", Role::Block, HtmlTag::Figure, vec![Role::Inline, Role::ImageCaption], 1, false, false),
            ("image_caption", Role::ImageCaption, HtmlTag::Figcaption, vec![Role::Text, Role::Inline], 1, false, false),
            ("media", Role::Block, HtmlTag::Figure, vec![], 0, true, false),
            ("heading1", Role::Block, HtmlTag::H1, vec![Role::Text, Role::Inline], 1, false, false),
            ("heading2", Role::Block, HtmlTag::H2, vec![Role::Text, Role::Inline], 1, false, false),
            ("heading3", Role::Block, HtmlTag::H3, vec![Role::Text, Role::Inline], 1, false, false),
            ("heading4", Role::Block, HtmlTag::H4, vec![Role::Text, Role::Inline], 1, false, false),
            ("heading5", Role::Block, HtmlTag::H5, vec![Role::Text, Role::Inline], 1, false, false),
            ("heading6", Role::Block, HtmlTag::H6, vec![Role::Text, Role::Inline], 1, false, false),
        ] {
            let mut attributes = if matches!(tag, HtmlTag::Text | HtmlTag::Document | HtmlTag::Summary) { BTreeMap::new() } else { common.clone() };
            if tag==HtmlTag::Document {for key in ["lang","dir"] {attributes.insert(key.into(),common[key].clone());}}
            let mut html = HtmlRule::new(tag);
            for (name, mapping) in [("protected",HtmlAttribute::Protected),("id",HtmlAttribute::Id),("reference",HtmlAttribute::Reference),("lang",HtmlAttribute::Lang),("dir",HtmlAttribute::Dir)] { if attributes.contains_key(name) { html.attributes.insert(name.into(), mapping); } }
            if role == Role::Cell { for (name, mapping) in [("rowspan",HtmlAttribute::Rowspan),("colspan",HtmlAttribute::Colspan)] { attributes.insert(name.into(), AttributeSpec { required: false, domain: AttributeDomain::Integer { min: 1, max: 1000 } }); html.attributes.insert(name.into(), mapping); } }
            if tag == HtmlTag::Table {
                attributes.insert("role".into(), enumeration(&["table", "presentation"]));
                html.attributes.insert("role".into(), HtmlAttribute::Role);
                attributes.insert("align".into(), enumeration(&["left", "center", "right"]));
                html.attributes.insert("align".into(), HtmlAttribute::Align);
            }
            if tag == HtmlTag::Th {
                attributes.insert("scope".into(), enumeration(&["row", "col", "rowgroup", "colgroup"]));
                html.attributes.insert("scope".into(), HtmlAttribute::Scope);
            }
            if matches!(tag, HtmlTag::Table | HtmlTag::Td | HtmlTag::Th) {
                for (name, property, values) in [
                    ("width", CssProperty::Width, vec!["40px","80px","120px","160px","240px","320px","480px","640px","800px","1000px"]),
                    ("height", CssProperty::Height, vec!["40px","80px","120px","160px","240px","320px","480px","640px","800px","1000px"]),
                    ("border_width", CssProperty::BorderWidth, vec!["0px","1px","2px","4px","8px"]),
                    ("border_style", CssProperty::BorderStyle, vec!["none","solid","dashed","dotted","double"]),
                ] {
                    attributes.insert(name.into(), AttributeSpec { required: false, domain: AttributeDomain::Css { property, values: values.into_iter().map(String::from).collect() } });
                    html.styles.insert(name.into(), property);
                }
                for (name, property, aliases) in [
                    ("border_color", CssProperty::BorderColor, &["black","white","red","green","blue"][..]),
                    ("background", CssProperty::BackgroundColor, &["transparent","white","yellow"][..]),
                ] {
                    attributes.insert(name.into(), AttributeSpec { required: false, domain: AttributeDomain::Css { property, values: color_values(aliases) } });
                    html.styles.insert(name.into(), property);
                }
            }
            if role == Role::Cell {
                for (name, property, values) in [("align", CssProperty::TextAlign, vec!["left","center","right","justify","start","end"]), ("vertical_align", CssProperty::VerticalAlign, vec!["top","middle","bottom","baseline"])] {
                    attributes.insert(name.into(), AttributeSpec { required: false, domain: AttributeDomain::Css { property, values: values.into_iter().map(String::from).collect() } });
                    html.styles.insert(name.into(), property);
                }
            }
            if tag == HtmlTag::Ol { attributes.insert("start".into(), AttributeSpec { required:false,domain:AttributeDomain::Integer {min:1,max:1_000_000} }); html.attributes.insert("start".into(),HtmlAttribute::Start); attributes.insert("reversed".into(),AttributeSpec {required:false,domain:AttributeDomain::Bool}); html.attributes.insert("reversed".into(),HtmlAttribute::Reversed); }
            if matches!(tag,HtmlTag::Ul|HtmlTag::Ol) {
                attributes.insert("style".into(),AttributeSpec {required:false,domain:AttributeDomain::Css {property:CssProperty::ListStyleType,values:["disc","circle","square","decimal","lower-alpha","upper-alpha","lower-roman","upper-roman"].into_iter().map(String::from).collect()}});
                html.styles.insert("style".into(),CssProperty::ListStyleType);
                attributes.insert("multilevel".into(),AttributeSpec {required:false,domain:AttributeDomain::Bool});
                html.attributes.insert("multilevel".into(),HtmlAttribute::Multilevel);
            }
            if tag == HtmlTag::Li { attributes.insert("checked".into(), AttributeSpec { required:false,domain:AttributeDomain::Bool }); html.attributes.insert("checked".into(),HtmlAttribute::Checked); }
            if tag == HtmlTag::Pre { attributes.insert("language".into(), enumeration(&["plaintext","rust","javascript","typescript","html","css","json","python"])); html.attributes.insert("language".into(),HtmlAttribute::Language); }
            if tag == HtmlTag::Img { for (name, domain, mapping, required) in [("src",AttributeDomain::Url {kind:UrlKind::Image},HtmlAttribute::Src,true),("srcset",AttributeDomain::ImageSources,HtmlAttribute::Srcset,false),("alt",AttributeDomain::Text {max_bytes:4096},HtmlAttribute::Alt,false),("title",AttributeDomain::Text {max_bytes:4096},HtmlAttribute::Title,false),("width",AttributeDomain::Integer {min:1,max:10000},HtmlAttribute::Width,false),("height",AttributeDomain::Integer {min:1,max:10000},HtmlAttribute::Height,false),("asset_id",AttributeDomain::Identifier,HtmlAttribute::AssetId,false),("href",AttributeDomain::Url {kind:UrlKind::Link},HtmlAttribute::Href,false)] { attributes.insert(name.into(),AttributeSpec {required,domain}); html.attributes.insert(name.into(),mapping); } attributes.insert("target".into(),enumeration(&["_self","_blank"])); html.attributes.insert("target".into(),HtmlAttribute::Target); }
            if name=="media" {
                for (key,domain,mapping,required) in [("src",AttributeDomain::Url {kind:UrlKind::Media},HtmlAttribute::MediaSrc,true),("media_type",AttributeDomain::Enum {values:["audio","video","embed"].into_iter().map(String::from).collect()},HtmlAttribute::MediaType,true),("provider",AttributeDomain::Text {max_bytes:256},HtmlAttribute::Provider,false),("title",AttributeDomain::Text {max_bytes:4096},HtmlAttribute::Title,false),("asset_id",AttributeDomain::Identifier,HtmlAttribute::AssetId,false)] {attributes.insert(key.into(),AttributeSpec {required,domain});html.attributes.insert(key.into(),mapping);}
            }
            if name=="merge_field" {
                for (key,domain,mapping,required) in [("key",AttributeDomain::Identifier,HtmlAttribute::MergeKey,true),("value",AttributeDomain::Text {max_bytes:1_048_576},HtmlAttribute::MergeValue,false),("fillable",AttributeDomain::Bool,HtmlAttribute::Fillable,false)] {attributes.insert(key.into(),AttributeSpec {required,domain});html.attributes.insert(key.into(),mapping);}
            }
            if name=="mention" {
                for (key,domain,mapping) in [("object_id",AttributeDomain::Identifier,HtmlAttribute::MentionId),("label",AttributeDomain::Text {max_bytes:4096},HtmlAttribute::MentionLabel)] {attributes.insert(key.into(),AttributeSpec {required:true,domain});html.attributes.insert(key.into(),mapping);}
            }
            if name=="page_break" {
                attributes.insert("break_after".into(),AttributeSpec {required:true,domain:AttributeDomain::Css {property:CssProperty::BreakAfter,values:["page".into()].into_iter().collect()}});
                html.styles.insert("break_after".into(),CssProperty::BreakAfter);
            }
            if matches!(name,"footnote_ref"|"footnote_definition") {
                attributes.get_mut("id").unwrap().required=true;
                attributes.get_mut("reference").unwrap().required=true;
                attributes.insert("number".into(),AttributeSpec {required:true,domain:AttributeDomain::Integer {min:1,max:1_000_000}});
                html.attributes.insert("number".into(),HtmlAttribute::FootnoteNumber);
            }
            if matches!(tag,HtmlTag::P|HtmlTag::H1|HtmlTag::H2|HtmlTag::H3|HtmlTag::H4|HtmlTag::H5|HtmlTag::H6) { for (name,property,values) in [("align",CssProperty::TextAlign,vec!["left","right","center","justify","start","end"]),("line_height",CssProperty::LineHeight,vec!["1","1.15","1.5","2"])] { attributes.insert(name.into(),AttributeSpec {required:false,domain:AttributeDomain::Css {property,values:values.into_iter().map(String::from).collect()}}); html.styles.insert(name.into(),property); } }
            if matches!(tag,HtmlTag::P|HtmlTag::H1|HtmlTag::H2|HtmlTag::H3|HtmlTag::H4|HtmlTag::H5|HtmlTag::H6) {
                attributes.insert("indent".into(),AttributeSpec {required:false,domain:AttributeDomain::Css {property:CssProperty::MarginLeft,values:(0..=8).map(|level|format!("{}px",level*40)).collect()}});
                html.styles.insert("indent".into(),CssProperty::MarginLeft);
                attributes.insert("style_name".into(),enumeration(&["body","lead","small"]));
                html.attributes.insert("style_name".into(),HtmlAttribute::StyleName);
            }
            nodes.insert(name.into(), NodeSpec { role, children: children.into_iter().collect(), min_children: min, max_children: if atom {0} else if name=="image_block" {2} else {u32::MAX}, atom, text_only, attributes, marks: if role == Role::Text { marks.keys().cloned().collect() } else { BTreeSet::new() }, html });
        }
        Self { data: Rc::new(SchemaData { nodes, marks, root: "doc".into(), policy: Policy::default() }) }
    }
    pub(crate) fn root_kind(&self) -> &str { &self.data.root }
    pub(crate) fn nodes(&self) -> &BTreeMap<String, NodeSpec> { &self.data.nodes }
    pub(crate) fn marks(&self) -> &BTreeMap<String, MarkSpec> { &self.data.marks }
    /// self の URL 規則を借用で返し、初期化後の変更を防ぐ。例: `schema.policy()`。
    /// Trả tham chiếu quy tắc URL của self để ngăn sửa sau khởi tạo. Ví dụ: `schema.policy()`.
    pub fn policy(&self) -> &Policy { &self.data.policy }
    /// node の宣言を返し未知型を拒む。例: `schema.node_spec("text")`。
    /// Trả khai báo node, từ chối kiểu lạ. Ví dụ: `schema.node_spec("text")`.
    /// kind は登録名であり、未登録なら InvalidSchema を返して暗黙の型を作らない。
    /// kind là tên đăng ký, trả InvalidSchema nếu chưa đăng ký để không tạo kiểu ngầm.
    pub fn node_spec(&self, kind: &str) -> Result<&NodeSpec> { self.data.nodes.get(kind).ok_or(EditorError::InvalidSchema) }
    pub(crate) fn validate_local(&self, node: &Node) -> Result<()> {
        let spec = self.node_spec(node.kind())?;
        if node.marks().len()>crate::limits::MAX_APPLIED_MARKS {return Err(EditorError::QuotaExceeded);}
        validate_attributes(node.attributes(), &spec.attributes, &self.data.policy)?;
        if node.child_count() < spec.min_children as usize || node.child_count() > spec.max_children as usize || (spec.atom && node.child_count() != 0) || (node.text_buffer().is_some() != (spec.role == Role::Text)) { return Err(EditorError::InvalidNode); }
        if spec.html.tag==HtmlTag::Figure && !spec.atom && (node.child_count()>2 || node.child(0).is_none_or(|child|!self.node_spec(child.kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Img)) || node.child(1).is_some_and(|child|!self.node_spec(child.kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Figcaption))) {return Err(EditorError::InvalidNode);}
        if spec.html.tag==HtmlTag::Details && node.child(0).is_none_or(|child|self.node_spec(child.kind()).is_ok_and(|spec|spec.role!=Role::Summary)) {return Err(EditorError::InvalidNode);}
        if spec.html.tag==HtmlTag::Img && spec.html.attributes.iter().any(|(key,mapping)|*mapping==HtmlAttribute::Target && node.attributes().contains_key(key)) && !spec.html.attributes.iter().any(|(key,mapping)|*mapping==HtmlAttribute::Href && node.attributes().contains_key(key)) {return Err(EditorError::InvalidAttribute);}
        if spec.role != Role::Text && !node.marks().is_empty() { return Err(EditorError::InvalidNode); }
        let mut marks = BTreeSet::new();
        for mark in node.marks() {
            if !spec.marks.contains(&mark.kind) || !marks.insert(&mark.kind) { return Err(EditorError::InvalidSchema); }
            validate_attributes(&mark.attributes, &self.data.marks.get(&mark.kind).ok_or(EditorError::InvalidSchema)?.attributes, &self.data.policy)?;
        }
        if node.marks().iter().filter(|mark| self.data.marks.get(&mark.kind).is_some_and(|spec| spec.html.tag == HtmlTag::A)).count() > 1 { return Err(EditorError::InvalidNode); }
        for (index,child) in node.children().enumerate() {
            let role = self.node_spec(child.kind())?.role;
            if role==Role::Title && (spec.role!=Role::Document || index!=0) {return Err(EditorError::InvalidNode);}
            if role==Role::Summary && (spec.html.tag!=HtmlTag::Details || index!=0) {return Err(EditorError::InvalidNode);}
            if !spec.children.contains(&role) || !html_child(spec.html.tag, self.node_spec(child.kind())?.html.tag) || (spec.text_only && (role != Role::Text || !child.marks().is_empty())) { return Err(EditorError::InvalidNode); }
        }
        Ok(())
    }
    pub(crate) fn validate_subtree(&self, node: &Node, limits: &Limits) -> Result<()> {
        if node.metrics().nodes > limits.max_nodes || node.metrics().depth > limits.max_depth { return Err(EditorError::QuotaExceeded); }
        self.validate_local(node)?;
        if self.node_spec(node.kind())?.role == Role::Table { self.grid(node, limits)?; }
        for child in node.children() { self.validate_subtree(child, limits)?; }
        Ok(())
    }
    pub(crate) fn validate_root(&self, node: &Node, limits: &Limits) -> Result<IdIndex> {
        if node.kind() != self.data.root { return Err(EditorError::InvalidNode); }
        self.validate_subtree(node, limits)?;
        let mut index = IdIndex::default();
        self.index_change(&mut index, node, true)?;
        Self::validate_index(&index)?;
        Ok(index)
    }
    pub(crate) fn index_change(&self, index: &mut IdIndex, node: &Node, add: bool) -> Result<()> {
        let spec = self.node_spec(node.kind())?;
        self.index_attributes(index, node.attributes(), &spec.attributes, add)?;
        if let Some((number_key,_))=spec.html.attributes.iter().find(|(_,mapping)|**mapping==HtmlAttribute::FootnoteNumber) {
            let text=|mapping|->Result<String> {spec.html.attributes.iter().find(|(_,value)|**value==mapping).and_then(|(key,_)|node.attributes().get(key)).and_then(|value|if let AttributeValue::Text(value)=value {Some(value.clone())} else {None}).ok_or(EditorError::InvalidAttribute)};
            let id=text(HtmlAttribute::Id)?;
            if add {
                let Some(AttributeValue::Integer(number))=node.attributes().get(number_key) else {return Err(EditorError::InvalidAttribute);};
                if index.footnotes.insert(id,(text(HtmlAttribute::Reference)?,*number,spec.atom)).is_some() {return Err(EditorError::InvalidNode);}
            } else {index.footnotes.remove(&id);}
        }
        for mark in node.marks() { self.index_attributes(index, &mark.attributes, &self.data.marks.get(&mark.kind).ok_or(EditorError::InvalidSchema)?.attributes, add)?; }
        for child in node.children() { self.index_change(index, child, add)?; }
        Ok(())
    }
    fn index_attributes(&self, index: &mut IdIndex, attrs: &Attributes, specs: &BTreeMap<String, AttributeSpec>, add: bool) -> Result<()> {
        for (key, value) in attrs {
            let AttributeValue::Text(value) = value else { continue; };
            let map = match specs.get(key).map(|spec| &spec.domain) { Some(AttributeDomain::Id) => &mut index.ids, Some(AttributeDomain::Reference) => &mut index.references, _ => continue };
            let count = map.get(value).copied().unwrap_or(0);
            let count = if add { count.checked_add(1) } else { count.checked_sub(1) }.ok_or(EditorError::InvalidNode)?;
            if count == 0 { map.remove(value); } else { map.insert(value.clone(), count); }
        }
        Ok(())
    }
    pub(crate) fn validate_index(index: &IdIndex) -> Result<()> {
        if index.ids.values().any(|count| *count != 1) || index.references.keys().any(|key| !index.ids.contains_key(key)) { return Err(EditorError::InvalidNode); }
        for (id,(target,number,reference)) in &index.footnotes {
            if !index.footnotes.get(target).is_some_and(|(back,other_number,other_reference)|back==id && number==other_number && reference!=other_reference) {return Err(EditorError::InvalidNode);}
        }
        Ok(())
    }
    pub(crate) fn html_span(&self, node: &Node, mapping: HtmlAttribute) -> Result<usize> {
        let Some((name, _)) = self.node_spec(node.kind())?.html.attributes.iter().find(|(_, declared)| **declared == mapping) else { return Ok(1); };
        match node.attributes().get(name) { None => Ok(1), Some(AttributeValue::Integer(value)) if *value > 0 => usize::try_from(*value).map_err(|_| EditorError::InvalidAttribute), _ => Err(EditorError::InvalidAttribute) }
    }
    /// table と limits から論理行列を返し重複や穴を拒む。例: `schema.grid(table, &Limits::default())`。
    /// Nhận table và limits, trả lưới logic, từ chối chồng lấn hoặc lỗ. Ví dụ: `schema.grid(table, &Limits::default())`.
    /// 各座標に物理子番号 [行, セル] を返し、caption と結合セルでも同じ選択規則を使う。
    /// Trả chỉ số con vật lý [hàng, ô] tại mỗi tọa độ để dùng cùng quy tắc chọn với caption và ô gộp.
    pub fn grid(&self, table: &Node, limits: &Limits) -> Result<Vec<Vec<[u32; 2]>>> {
        if self.node_spec(table.kind())?.role != Role::Table { return Err(EditorError::InvalidNode); }
        let caption_offset = usize::from(table.child(0).is_some_and(|child| self.node_spec(child.kind()).is_ok_and(|spec| spec.role == Role::Caption)));
        let rows = table.child_count() - caption_offset;
        let layout = self.node_spec(table.kind())?.html.attributes.iter().any(|(key, mapping)| *mapping == HtmlAttribute::Role && matches!(table.attributes().get(key), Some(AttributeValue::Text(value)) if value == "presentation"));
        if layout && caption_offset != 0 { return Err(EditorError::InvalidNode); }
        if rows == 0 || rows > limits.max_table_rows as usize { return Err(EditorError::QuotaExceeded); }
        let mut grid: Vec<Vec<Option<[u32; 2]>>> = vec![vec![]; rows];
        for (row_index, row) in table.children().skip(caption_offset).enumerate() {
            if self.node_spec(row.kind())?.role != Role::Row { return Err(EditorError::InvalidNode); }
            let mut column = 0usize;
            for (cell_index, cell) in row.children().enumerate() {
                if self.node_spec(cell.kind())?.role != Role::Cell { return Err(EditorError::InvalidNode); }
                if layout && self.node_spec(cell.kind())?.html.tag == HtmlTag::Th { return Err(EditorError::InvalidNode); }
                while column < grid[row_index].len() && grid[row_index][column].is_some() { column += 1; }
                let height = self.html_span(cell, HtmlAttribute::Rowspan)?;
                let width = self.html_span(cell, HtmlAttribute::Colspan)?;
                let bottom = row_index.checked_add(height).ok_or(EditorError::Overflow)?;
                let right = column.checked_add(width).ok_or(EditorError::Overflow)?;
                if bottom > rows || right > limits.max_table_columns as usize || rows as u64 * right as u64 > limits.max_table_cells { return Err(EditorError::QuotaExceeded); }
                for target in &mut grid[row_index..bottom] {
                    target.resize(target.len().max(right), None);
                    for slot in &mut target[column..right] {
                        if slot.is_some() { return Err(EditorError::InvalidNode); }
                        *slot = Some([(row_index + caption_offset) as u32, cell_index as u32]);
                    }
                }
                column = right;
            }
        }
        let width = grid[0].len();
        if width == 0 || grid.iter().any(|row| row.len() != width || row.iter().any(Option::is_none)) { return Err(EditorError::InvalidNode); }
        grid.into_iter().map(|row| row.into_iter().map(|slot| slot.ok_or(EditorError::InvalidNode)).collect()).collect()
    }
}
fn validate_domains(specs: &BTreeMap<String, AttributeSpec>) -> Result<()> {
    for (name, spec) in specs {
        if name.is_empty() || match &spec.domain { AttributeDomain::Integer { min, max } => min > max || *min < -9_007_199_254_740_991 || *max > 9_007_199_254_740_991, AttributeDomain::Enum {values} => values.is_empty(), AttributeDomain::Css {property,values} => values.is_empty() || values.iter().any(|value| !crate::policy::css_value(*property,value)), _ => false } { return Err(EditorError::InvalidSchema); }
    }
    Ok(())
}
fn validate_attributes(attrs: &Attributes, specs: &BTreeMap<String, AttributeSpec>, policy: &Policy) -> Result<()> {
    for (name, spec) in specs { if spec.required && !attrs.contains_key(name) { return Err(EditorError::InvalidAttribute); } }
    for (name, value) in attrs {
        let domain = &specs.get(name).ok_or(EditorError::InvalidAttribute)?.domain;
        if !domain.accepts(value,policy) { return Err(EditorError::InvalidAttribute); }
    }
    Ok(())
}
impl AttributeDomain {
    pub(crate) fn accepts(&self,value:&AttributeValue,policy:&Policy)->bool {
        if matches!(value,AttributeValue::Text(value) if value.contains('\0')) {return false;}
        match (self,value) {
            (Self::Bool,AttributeValue::Bool(_))=>true,
            (Self::Integer {min,max},AttributeValue::Integer(value))=>value>=min && value<=max,
            (Self::Text {max_bytes},AttributeValue::Text(value))=>value.len()<=*max_bytes as usize,
            (Self::Enum {values},AttributeValue::Text(value))=>values.contains(value),
            (Self::Id|Self::Reference|Self::Identifier,AttributeValue::Text(value))=>!value.is_empty() && value.len()<=256 && value.chars().all(|ch|ch.is_alphanumeric() || matches!(ch,'_'|'-'|':'|'.')),
            (Self::ImageSources,AttributeValue::Text(value))=>policy.validate_image_sources(value),
            (Self::Url {kind},AttributeValue::Text(value))=>policy.validate_url(value,*kind).is_ok(),
            (Self::Css {property,values},AttributeValue::Text(value))=>values.contains(value) && crate::policy::css_value(*property,value),
            _=>false,
        }
    }
}
fn identifier(value:&str)->bool {!value.is_empty() && value.len()<=64 && value.bytes().all(|byte|byte.is_ascii_alphanumeric() || matches!(byte,b'_'|b'-'))}
fn enumeration(values: &[&str]) -> AttributeSpec { AttributeSpec {required:false,domain:AttributeDomain::Enum {values:values.iter().map(|value| (*value).into()).collect()}} }
// 有限のパレットだけを生成し、任意の CSS 色が Schema を迂回しないようにする。
// Chỉ sinh bảng màu hữu hạn để màu CSS tùy ý không vượt qua Schema.
fn color_values(aliases: &[&str]) -> BTreeSet<String> {
    const CHANNELS: [u8; 6] = [0, 51, 102, 153, 204, 255];
    const CLASSIC: [[u8; 3]; 8] = [[128,0,0], [128,128,0], [0,128,0], [0,128,128], [0,0,128], [128,0,128], [128,128,128], [192,192,192]];
    const GRAYSCALE_STEPS: u16 = 32;
    let mut values: BTreeSet<String> = aliases.iter().map(|value| String::from(*value)).collect();
    let mut insert = |red: u8, green: u8, blue: u8| {
        let mut value = String::with_capacity(7);
        write!(&mut value, "#{red:02x}{green:02x}{blue:02x}").expect("writing to String");
        values.insert(value);
    };
    for red in CHANNELS { for green in CHANNELS { for blue in CHANNELS { insert(red, green, blue); } } }
    for [red, green, blue] in CLASSIC { insert(red, green, blue); }
    for step in 1..=GRAYSCALE_STEPS {
        let channel = ((255 * step + GRAYSCALE_STEPS.div_ceil(2)) / (GRAYSCALE_STEPS + 1)) as u8;
        insert(channel, channel, channel);
    }
    values
}
pub(crate) fn html_child(parent: HtmlTag, child: HtmlTag) -> bool {
    match parent {
        HtmlTag::Document | HtmlTag::Nav | HtmlTag::Section | HtmlTag::Blockquote | HtmlTag::Li | HtmlTag::Td | HtmlTag::Th => !child.inline() && !matches!(child,HtmlTag::Document|HtmlTag::Caption|HtmlTag::Figcaption|HtmlTag::Li|HtmlTag::Tr|HtmlTag::Td|HtmlTag::Th|HtmlTag::Summary),
        HtmlTag::Details => child == HtmlTag::Summary || (!child.inline() && !matches!(child,HtmlTag::Document|HtmlTag::Caption|HtmlTag::Figcaption|HtmlTag::Li|HtmlTag::Tr|HtmlTag::Td|HtmlTag::Th|HtmlTag::Summary)),
        HtmlTag::Ul | HtmlTag::Ol => child == HtmlTag::Li,
        HtmlTag::Table => matches!(child, HtmlTag::Caption | HtmlTag::Tr),
        HtmlTag::Tr => matches!(child,HtmlTag::Td|HtmlTag::Th),
        HtmlTag::Figure => matches!(child,HtmlTag::Img|HtmlTag::Figcaption),
        HtmlTag::Pre => child == HtmlTag::Text,
        tag if tag.phrasing() => child.inline(),
        _ => false,
    }
}
fn validate_html_rule(rule: &HtmlRule, specs: &BTreeMap<String,AttributeSpec>) -> Result<()> {
    if specs.len()!=rule.attributes.len()+rule.styles.len() || rule.tag==HtmlTag::Text && !specs.is_empty() || rule.tag==HtmlTag::Document && (!rule.styles.is_empty() || rule.attributes.values().any(|mapping|!matches!(mapping,HtmlAttribute::Lang|HtmlAttribute::Dir))) {return Err(EditorError::InvalidSchema);}
    let mut names = BTreeSet::new();
    for (name,mapping) in &rule.attributes {
        if !names.insert(mapping.name()) {return Err(EditorError::InvalidSchema);}
        let domain = &specs.get(name).ok_or(EditorError::InvalidSchema)?.domain;
        let valid = match mapping {
            HtmlAttribute::Href => matches!(rule.tag,HtmlTag::A|HtmlTag::Img) && matches!(domain,AttributeDomain::Url {kind:UrlKind::Link}),
            HtmlAttribute::Src => rule.tag == HtmlTag::Img && matches!(domain,AttributeDomain::Url {kind:UrlKind::Image}),
            HtmlAttribute::Srcset => rule.tag==HtmlTag::Img && matches!(domain,AttributeDomain::ImageSources),
            HtmlAttribute::Target => matches!(rule.tag,HtmlTag::A|HtmlTag::Img) && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"_blank"|"_self"))),
            HtmlAttribute::Rel => rule.tag == HtmlTag::A && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"noopener"|"noreferrer"|"noopener noreferrer"))),
            HtmlAttribute::Role => rule.tag == HtmlTag::Table && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"table"|"presentation"))),
            HtmlAttribute::Align => rule.tag == HtmlTag::Table && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"left"|"center"|"right"))),
            HtmlAttribute::Scope => rule.tag == HtmlTag::Th && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"row"|"col"|"rowgroup"|"colgroup"))),
            HtmlAttribute::Rowspan | HtmlAttribute::Colspan => matches!(rule.tag,HtmlTag::Td|HtmlTag::Th) && matches!(domain,AttributeDomain::Integer {min,max} if *min>=1 && *max<=1000),
            HtmlAttribute::Width | HtmlAttribute::Height => rule.tag == HtmlTag::Img && matches!(domain,AttributeDomain::Integer {min,max} if *min>=1 && *max<=10000),
            HtmlAttribute::Start => rule.tag == HtmlTag::Ol && matches!(domain,AttributeDomain::Integer {min,max} if *min>=1 && *max<=1_000_000),
            HtmlAttribute::Reversed => rule.tag == HtmlTag::Ol && matches!(domain,AttributeDomain::Bool),
            HtmlAttribute::Checked => rule.tag == HtmlTag::Li && matches!(domain,AttributeDomain::Bool),
            HtmlAttribute::Multilevel => matches!(rule.tag,HtmlTag::Ul|HtmlTag::Ol) && matches!(domain,AttributeDomain::Bool),
            HtmlAttribute::StyleName => rule.tag.phrasing() && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"body"|"lead"|"small"))),
            HtmlAttribute::Protected => name=="protected" && matches!(domain,AttributeDomain::Bool),
            HtmlAttribute::MergeKey => rule.tag==HtmlTag::Span && name=="key" && matches!(domain,AttributeDomain::Identifier),
            HtmlAttribute::MergeValue => rule.tag==HtmlTag::Span && name=="value" && matches!(domain,AttributeDomain::Text {..}),
            HtmlAttribute::Fillable => rule.tag==HtmlTag::Span && name=="fillable" && matches!(domain,AttributeDomain::Bool),
            HtmlAttribute::MentionId => rule.tag==HtmlTag::Span && name=="object_id" && matches!(domain,AttributeDomain::Identifier),
            HtmlAttribute::MentionLabel => rule.tag==HtmlTag::Span && name=="label" && matches!(domain,AttributeDomain::Text {max_bytes} if *max_bytes<=4096),
            HtmlAttribute::FootnoteNumber => matches!(rule.tag,HtmlTag::Span|HtmlTag::Section) && matches!(domain,AttributeDomain::Integer {min,max} if *min>=1 && *max<=1_000_000),
            HtmlAttribute::Id => matches!(domain,AttributeDomain::Id),
            HtmlAttribute::Reference => matches!(domain,AttributeDomain::Reference),
            HtmlAttribute::Dir => matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| matches!(value.as_str(),"ltr"|"rtl"|"auto"))),
            HtmlAttribute::Alt => rule.tag == HtmlTag::Img && matches!(domain,AttributeDomain::Text {..}),
            HtmlAttribute::Language => rule.tag == HtmlTag::Pre && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value| !value.is_empty() && value.len()<=64 && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte,b'_'|b'-'|b'+'|b'#'|b'.')))),
            HtmlAttribute::AssetId => matches!(rule.tag,HtmlTag::Img|HtmlTag::Figure) && matches!(domain,AttributeDomain::Identifier),
            HtmlAttribute::MediaSrc => rule.tag==HtmlTag::Figure && matches!(domain,AttributeDomain::Url {kind:UrlKind::Media}),
            HtmlAttribute::MediaType => rule.tag==HtmlTag::Figure && matches!(domain,AttributeDomain::Enum {values} if values.iter().all(|value|matches!(value.as_str(),"audio"|"video"|"embed"))),
            HtmlAttribute::Provider => rule.tag==HtmlTag::Figure && matches!(domain,AttributeDomain::Text {..}),
            HtmlAttribute::Title | HtmlAttribute::Lang => matches!(domain,AttributeDomain::Text {..}),
        };
        if !valid {return Err(EditorError::InvalidSchema);}
    }
    let mut properties = BTreeSet::new();
    for (name,property) in &rule.styles {
        if !properties.insert(property) || !matches!(&specs.get(name).ok_or(EditorError::InvalidSchema)?.domain,AttributeDomain::Css {property:domain,..} if domain==property) {return Err(EditorError::InvalidSchema);}
    }
    Ok(())
}
