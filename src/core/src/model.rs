use std::collections::BTreeMap;
use std::rc::Rc;
use imbl::{GenericVector, shared_ptr::RcK};
use crate::error::{EditorError, Result};
use crate::text::TextBuffer;
use serde::{Deserialize, Serialize};
use crate::interchange::encoding::Envelope;

/// 生の HTML を保持せず属性を型付けする。例: `AttributeValue::Bool(true)`。
/// Định kiểu thuộc tính thay vì giữ HTML thô. Ví dụ: `AttributeValue::Bool(true)`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum AttributeValue {
    /// 真偽だけの領域を文字列と区別し、暗黙変換を避ける。
    /// Phân biệt miền đúng sai với chuỗi để tránh chuyển kiểu ngầm.
    Bool(bool),
    /// 整数の範囲を Schema 側で検証し、小数を持ち込ませない。
    /// Cho Schema kiểm tra miền số nguyên để không đưa số thập phân vào.
    Integer(i64),
    /// 文字列の許可領域を Schema に委ね、生 HTML として解釈しない。
    /// Giao miền chuỗi cho Schema, không diễn giải như HTML thô.
    Text(String),
}
// untagged の中間木を作らず、不正な属性 container を割当前に拒む。
// Không tạo cây trung gian của untagged để từ chối container thuộc tính sai trước khi cấp phát.
impl<'de> Deserialize<'de> for AttributeValue {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Primitive;
        impl<'de> serde::de::Visitor<'de> for Primitive {
            type Value = AttributeValue;
            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { formatter.write_str("a boolean, integer, or string attribute") }
            fn visit_bool<E: serde::de::Error>(self, value: bool) -> Result<Self::Value, E> { Ok(AttributeValue::Bool(value)) }
            fn visit_i64<E: serde::de::Error>(self, value: i64) -> Result<Self::Value, E> { Ok(AttributeValue::Integer(value)) }
            fn visit_u64<E: serde::de::Error>(self, value: u64) -> Result<Self::Value, E> { i64::try_from(value).map(AttributeValue::Integer).map_err(|_| E::custom("integer attribute out of range")) }
            fn visit_str<E: serde::de::Error>(self, value: &str) -> Result<Self::Value, E> { Ok(AttributeValue::Text(value.to_owned())) }
            fn visit_string<E: serde::de::Error>(self, value: String) -> Result<Self::Value, E> { Ok(AttributeValue::Text(value)) }
        }
        deserializer.deserialize_any(Primitive)
    }
}
/// 属性名の順序を固定し出力を再現可能にする。例: `Attributes::new()`。
/// Cố định thứ tự tên thuộc tính để đầu ra tái lập được. Ví dụ: `Attributes::new()`.
pub type Attributes = BTreeMap<String, AttributeValue>;
/// マークの意味を Schema に委ねる。例: `Mark::new("strong", Attributes::new())`。
/// Giao ý nghĩa dấu định dạng cho Schema. Ví dụ: `Mark::new("strong", Attributes::new())`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mark {
    /// Schema の宣言を参照し、描画用の任意コールバックを不要にする。
    /// Tham chiếu khai báo Schema để không cần callback vẽ tùy ý.
    pub kind: String,
    /// 宣言済み領域で検証できるよう、値を型付きで公開する。
    /// Công khai giá trị có kiểu để kiểm tra được bằng miền đã khai báo.
    pub attributes: Attributes,
}
impl Mark {
    /// kind と attributes を受け取り宣言を返す。例: `Mark::new("strong", Attributes::new())`。
    /// Nhận kind và attributes, trả khai báo. Ví dụ: `Mark::new("strong", Attributes::new())`.
    /// 宣言を組み立てるだけで、登録名と属性領域の検証は State の境界に委ねる。
    /// Chỉ lắp khai báo, giao việc kiểm tra tên đăng ký và miền thuộc tính cho biên State.
    pub fn new(kind: impl Into<String>, attributes: Attributes) -> Self { Self { kind: kind.into(), attributes } }
}
/// 木の集計を保持し入力ごとの全走査を避ける。例: `node.metrics().nodes`。
/// Giữ tổng hợp cây để tránh duyệt toàn bộ mỗi lần nhập. Ví dụ: `node.metrics().nodes`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Metrics {
    /// 自身を含むノード数を保持し、部分木の quota を走査なしで判定する。
    /// Giữ số nút gồm cả chính nút để kiểm quota cây con không cần duyệt.
    pub nodes:u64,
    /// テキストだけの UTF-8 量を保持し、属性や符号化後の量と区別する。
    /// Giữ lượng UTF-8 riêng của văn bản, phân biệt với thuộc tính và lượng sau mã hóa.
    pub utf8:u64,
    /// 部分木のテキストをブラウザーと同じ単位で計上する。
    /// Tính văn bản cây con bằng cùng đơn vị với trình duyệt.
    pub utf16:u64,
    /// 内容の計上値を保持し、実際の allocator 使用量とは区別する。
    /// Giữ lượng nội dung được tính, phân biệt với sử dụng thực tế của allocator.
    pub payload_bytes:u64,
    /// 葉を 0 とする最長経路を保持し、再帰の予算を判定する。
    /// Giữ đường dài nhất với lá là 0 để kiểm ngân sách đệ quy.
    pub depth:u32,
    /// 保護された子孫の削除を全走査なしで拒否できるようにする。
    /// Cho phép từ chối xóa hậu duệ được bảo vệ mà không duyệt toàn bộ.
    pub protected_nodes:u64,
    /// Schema で準備した部分木の HTML 長を保持し、編集時の全文出力を避ける。例: `state.root().metrics().html_bytes`。
    /// Giữ độ dài HTML của cây con đã chuẩn bị bằng Schema để tránh xuất toàn văn khi sửa. Ví dụ: `state.root().metrics().html_bytes`.
    pub html_bytes:u64,
    /// 各 record と区切り 1 byte を加算し、State の JSON 長を局所更新する。例: `state.snapshot_bytes()`。
    /// Cộng từng record với một byte phân cách để cập nhật cục bộ độ dài JSON của State. Ví dụ: `state.snapshot_bytes()`.
    pub snapshot_bytes:u64,
}
/// Rc の子列は単一スレッドで不変性を維持する。例: `Node::text("a", vec![])`。
/// Dãy con Rc giữ tính bất biến trong một luồng. Ví dụ: `Node::text("a", vec![])`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Node { kind: Rc<str>, attributes: Rc<Attributes>, marks: Rc<Vec<Mark>>, text: Option<TextBuffer>, children: GenericVector<Rc<Node>, RcK>, metrics: Metrics, envelope: Option<Rc<Envelope>> }

pub(crate) fn attributes_bytes(attrs: &Attributes) -> u64 {
    attrs.iter().map(|(key, value)| key.len() as u64 + match value { AttributeValue::Bool(_) => 1, AttributeValue::Integer(_) => 8, AttributeValue::Text(text) => text.len() as u64 }).sum()
}
impl Node {
    /// text と marks から共有葉を返し過大値を拒む。例: `Node::text("a", vec![])`。
    /// Nhận text và marks, trả lá dùng chung và từ chối giá trị quá lớn. Ví dụ: `Node::text("a", vec![])`.
    /// NUL、適用 Mark 上限、長さや集計の超過をエラーにし、Schema の検証は State に委ねる。
    /// Trả lỗi cho NUL, vượt giới hạn Mark áp dụng, độ dài hoặc tổng hợp, giao kiểm tra Schema cho State.
    pub fn text(text: &str, marks: Vec<Mark>) -> Result<Rc<Self>> {
        if text.contains('\0') { return Err(EditorError::InvalidEncoding); }
        Self::build("text".into(), Rc::new(Attributes::new()), Rc::new(marks), Some(TextBuffer::from_text(text)), GenericVector::new())
    }
    /// kind と属性と子を受け共有枝を返す。例: `Node::branch("doc", Attributes::new(), vec![])`。
    /// Nhận kind, thuộc tính và con, trả nhánh dùng chung. Ví dụ: `Node::branch("doc", Attributes::new(), vec![])`.
    /// 構築時は集計可能性だけを検証し、kind や親子関係の妥当性は State に委ねる。
    /// Khi dựng chỉ kiểm tra khả năng tổng hợp, giao tính hợp lệ của kind và quan hệ cha con cho State.
    pub fn branch(kind: impl Into<String>, attributes: Attributes, children: Vec<Rc<Self>>) -> Result<Rc<Self>> {
        Self::build(Rc::from(kind.into()), Rc::new(attributes), Rc::new(vec![]), None, children.into_iter().collect())
    }
    fn build(kind: Rc<str>, attributes: Rc<Attributes>, marks: Rc<Vec<Mark>>, text: Option<TextBuffer>, children: GenericVector<Rc<Self>, RcK>) -> Result<Rc<Self>> {
        if marks.len()>crate::limits::MAX_APPLIED_MARKS {return Err(EditorError::QuotaExceeded);}
        let mut node = Self { kind, attributes, marks, text, children, metrics: Metrics::default(), envelope: None };
        node.metrics = node.own_metrics()?;
        for child in &node.children { node.metrics = add(node.metrics, child.metrics)?; node.metrics.depth = node.metrics.depth.max(child.metrics.depth.checked_add(1).ok_or(EditorError::Overflow)?); }
        Ok(Rc::new(node))
    }
    fn own_metrics(&self) -> Result<Metrics> {
        let utf8 = self.text.as_ref().map_or(0, |text| text.len_bytes() as u64);
        let utf16 = self.text.as_ref().map_or(0, |text| text.len_utf16() as u64);
        if utf16 > u32::MAX as u64 { return Err(EditorError::QuotaExceeded); }
        let marks = self.marks.iter().map(|mark| mark.kind.len() as u64 + attributes_bytes(&mark.attributes) + 8).sum::<u64>();
        Ok(Metrics { nodes: 1, utf8, utf16, payload_bytes: 32 + self.kind.len() as u64 + attributes_bytes(&self.attributes) + marks + utf8, depth: 0, protected_nodes: u64::from(self.is_protected()), html_bytes: self.text.as_ref().map_or(0,TextBuffer::html_bytes), snapshot_bytes: crate::interchange::snapshot::own_size(self)? })
    }
    /// 型名を借用して不要な複製を避ける。例: `node.kind()`。
    /// Mượn tên kiểu để tránh sao chép thừa. Ví dụ: `node.kind()`.
    pub fn kind(&self) -> &str { &self.kind }
    /// 属性を借用し直接変更を防ぐ。例: `node.attributes()`。
    /// Mượn thuộc tính để ngăn sửa trực tiếp. Ví dụ: `node.attributes()`.
    pub fn attributes(&self) -> &Attributes { &self.attributes }
    /// マークを借用し直接変更を防ぐ。例: `node.marks()`。
    /// Mượn dấu định dạng để ngăn sửa trực tiếp. Ví dụ: `node.marks()`.
    pub fn marks(&self) -> &[Mark] { &self.marks }
    /// 子を複製せず列挙し内部 collection を隠す。例: `node.children().len()`。
    /// Duyệt con không sao chép và giấu collection nội bộ. Ví dụ: `node.children().len()`.
    pub fn children(&self) -> impl DoubleEndedIterator<Item = &Rc<Node>> + ExactSizeIterator { self.children.iter() }
    /// 子数を返し collection の型を隠す。例: `node.child_count()`。
    /// Trả số con và giấu kiểu collection. Ví dụ: `node.child_count()`.
    pub fn child_count(&self) -> usize { self.children.len() }
    /// index を受け子を借用し範囲外なら None を返す。例: `node.child(0)`。
    /// Nhận index, mượn con và trả None nếu vượt phạm vi. Ví dụ: `node.child(0)`.
    pub fn child(&self, index: usize) -> Option<&Rc<Node>> { self.children.get(index) }
    pub(crate) fn child_vector(&self) -> &GenericVector<Rc<Node>, RcK> { &self.children }
    /// 葉の rope を借用し全文複製を避ける。例: `node.text_buffer()`。
    /// Mượn rope của lá để tránh sao chép toàn văn. Ví dụ: `node.text_buffer()`.
    pub fn text_buffer(&self) -> Option<&TextBuffer> { self.text.as_ref() }
    /// 集計を返し quota 判定を定数時間にする。例: `node.metrics()`。
    /// Trả tổng hợp để kiểm quota trong thời gian hằng số. Ví dụ: `node.metrics()`.
    pub fn metrics(&self) -> Metrics { self.metrics }
    /// Node と Mark の保護を同じ経路で判定する。例: `node.is_protected()`。
    /// Kiểm bảo vệ của Node và Mark qua cùng đường xử lý. Ví dụ: `node.is_protected()`.
    pub fn is_protected(&self) -> bool {
        matches!(self.attributes.get("protected"), Some(AttributeValue::Bool(true)))
            || self.marks.iter().any(|mark| matches!(mark.attributes.get("protected"), Some(AttributeValue::Bool(true))))
    }
    /// path を受け対象を返し範囲外を拒む。例: `root.at(&[0])`。
    /// Nhận path, trả đích và từ chối vượt phạm vi. Ví dụ: `root.at(&[0])`.
    /// 空の path や存在しない子は InvalidPosition とし、self 自身ではなく子孫の共有参照を返す。
    /// Trả InvalidPosition cho path rỗng hoặc con không tồn tại, trả tham chiếu chia sẻ tới hậu duệ thay vì chính self.
    pub fn at(&self, path: &[u32]) -> Result<&Rc<Node>> {
        let (first, rest) = path.split_first().ok_or(EditorError::InvalidPosition)?;
        let mut node = self.children.get(*first as usize).ok_or(EditorError::InvalidPosition)?;
        for index in rest { node = node.children.get(*index as usize).ok_or(EditorError::InvalidPosition)?; }
        Ok(node)
    }
    pub(crate) fn with_text(&self, text: TextBuffer) -> Result<Rc<Self>> {
        let utf8 = text.len_bytes() as u64;
        let utf16 = text.len_utf16() as u64;
        if utf16 > u32::MAX as u64 { return Err(EditorError::QuotaExceeded); }
        let mut node = self.clone();
        node.metrics.payload_bytes = delta(self.metrics.payload_bytes, self.metrics.utf8, utf8)?;
        node.metrics.utf8 = utf8;
        node.metrics.utf16 = utf16;
        node.metrics.html_bytes = delta(self.metrics.html_bytes, self.text.as_ref().map_or(0,TextBuffer::html_bytes), text.html_bytes())?;
        node.metrics.snapshot_bytes = delta(self.metrics.snapshot_bytes, self.text.as_ref().map_or(0,TextBuffer::json_bytes), text.json_bytes())?;
        node.text = Some(text);
        Ok(Rc::new(node))
    }
    pub(crate) fn with_marks(&self, marks: Vec<Mark>) -> Result<Rc<Self>> { Self::build(self.kind.clone(), self.attributes.clone(), Rc::new(marks), self.text.clone(), self.children.clone()) }
    pub(crate) fn with_attributes(&self, attributes: Attributes) -> Result<Rc<Self>> { Self::build(self.kind.clone(), Rc::new(attributes), self.marks.clone(), self.text.clone(), self.children.clone()) }
    pub(crate) fn shared_marks(&self) -> Rc<Vec<Mark>> { self.marks.clone() }
    pub(crate) fn shared_attributes(&self) -> Rc<Attributes> { self.attributes.clone() }
    pub(crate) fn with_children(&self, children: GenericVector<Rc<Self>, RcK>) -> Result<Rc<Self>> { Self::build(self.kind.clone(), self.attributes.clone(), self.marks.clone(), self.text.clone(), children) }
    pub(crate) fn envelope(&self) -> Option<&Envelope> { self.envelope.as_deref() }
    pub(crate) fn with_envelope(&self, envelope: Envelope) -> Result<Rc<Self>> {
        let mut node = self.clone();
        let old = self.envelope.as_ref().map_or(0,|value|(value.prefix.len()+value.suffix.len()) as u64);
        let new = (envelope.prefix.len()+envelope.suffix.len()) as u64;
        node.metrics.html_bytes = delta(node.metrics.html_bytes,old,new)?;
        node.envelope = Some(Rc::new(envelope));
        Ok(Rc::new(node))
    }
    pub(crate) fn replace_path(root: &Rc<Self>, path: &[u32], replacement: Rc<Self>) -> Result<Rc<Self>> {
        let Some((index, rest)) = path.split_first() else { return Ok(replacement); };
        let old = root.children.get(*index as usize).ok_or(EditorError::InvalidPosition)?;
        let new = Self::replace_path(old, rest, replacement)?;
        let mut children = root.children.clone();
        children.set(*index as usize, new.clone());
        let mut result = root.as_ref().clone();
        result.children = children;
        result.metrics.nodes = delta(root.metrics.nodes, old.metrics.nodes, new.metrics.nodes)?;
        result.metrics.utf8 = delta(root.metrics.utf8, old.metrics.utf8, new.metrics.utf8)?;
        result.metrics.utf16 = delta(root.metrics.utf16, old.metrics.utf16, new.metrics.utf16)?;
        result.metrics.payload_bytes = delta(root.metrics.payload_bytes, old.metrics.payload_bytes, new.metrics.payload_bytes)?;
        result.metrics.protected_nodes = delta(root.metrics.protected_nodes, old.metrics.protected_nodes, new.metrics.protected_nodes)?;
        result.metrics.html_bytes = delta(root.metrics.html_bytes,old.metrics.html_bytes,new.metrics.html_bytes)?;
        result.metrics.snapshot_bytes = delta(root.metrics.snapshot_bytes,old.metrics.snapshot_bytes,new.metrics.snapshot_bytes)?;
        if old.metrics.depth != new.metrics.depth { result.metrics.depth = result.children.iter().map(|child| child.metrics.depth + 1).max().unwrap_or(0); }
        Ok(Rc::new(result))
    }
}
fn delta(total: u64, old: u64, new: u64) -> Result<u64> { total.checked_sub(old).and_then(|value| value.checked_add(new)).ok_or(EditorError::Overflow) }
fn add(mut total: Metrics, value: Metrics) -> Result<Metrics> {
    total.nodes = total.nodes.checked_add(value.nodes).ok_or(EditorError::Overflow)?;
    total.utf8 = total.utf8.checked_add(value.utf8).ok_or(EditorError::Overflow)?;
    total.utf16 = total.utf16.checked_add(value.utf16).ok_or(EditorError::Overflow)?;
    total.payload_bytes = total.payload_bytes.checked_add(value.payload_bytes).ok_or(EditorError::Overflow)?;
    total.protected_nodes = total.protected_nodes.checked_add(value.protected_nodes).ok_or(EditorError::Overflow)?;
    total.html_bytes = total.html_bytes.checked_add(value.html_bytes).ok_or(EditorError::Overflow)?;
    total.snapshot_bytes = total.snapshot_bytes.checked_add(value.snapshot_bytes).ok_or(EditorError::Overflow)?;
    Ok(total)
}
