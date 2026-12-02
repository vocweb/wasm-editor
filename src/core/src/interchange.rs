use std::rc::Rc;
use crate::{Result, limits::Limits, model::Node, schema::Schema, transaction::State};
#[path = "html.rs"] mod html;
#[path = "markdown.rs"] mod markdown;
#[path = "snapshot.rs"] pub(crate) mod snapshot;
#[path = "encoding.rs"] pub(crate) mod encoding;

/// code/message を固定値にして原文漏洩を防ぐ診断。結果の diagnostics に格納する。例: `result.diagnostics`。
/// Chẩn đoán dùng code/message cố định để tránh lộ văn bản nguồn. Lưu trong diagnostics của kết quả. Ví dụ: `result.diagnostics`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Diagnostic {
    /// 原文を含めずに損失種別を機械判定できる固定識別子。
    /// Mã cố định để máy phân loại mất mát mà không chứa văn bản nguồn.
    pub code: &'static str,
    /// 原文を引用せずに診断の理由を伝える固定説明。
    /// Giải thích cố định để truyền đạt lý do chẩn đoán mà không trích văn bản nguồn.
    pub message: &'static str,
}
/// root と diagnostics を返して安全な内容と損失を区別する。入力は codec、結果は検証済み木。例: `import_html(&schema, "", &limits)`。
/// Trả root và diagnostics để phân biệt nội dung an toàn với mất mát. Đầu vào là codec, kết quả là cây hợp lệ. Ví dụ: `import_html(&schema, "", &limits)`.
#[derive(Clone, Debug)]
pub struct ImportResult {
    /// 検証済みの木を共有し、State の構築で選択も検証できるようにする。
    /// Chia sẻ cây đã kiểm tra để việc dựng State còn kiểm tra được vùng chọn.
    pub root: Rc<Node>,
    /// 取り込み成功と内容損失を同一視しないため、診断を別に返す。
    /// Trả chẩn đoán riêng để không đồng nhất nhập thành công với không mất nội dung.
    pub diagnostics: Vec<Diagnostic>,
}
/// content と diagnostics を返して変換損失を隠さない。入力は State、結果は文字列。例: `export_html(&state)`。
/// Trả content và diagnostics để không giấu mất mát chuyển đổi. Đầu vào là State, kết quả là chuỗi. Ví dụ: `export_html(&state)`.
#[derive(Clone, Debug)]
pub struct ExportResult {
    /// 検証済み木から生成した文字列だけを交換先へ渡せるようにする。
    /// Cho phép chỉ chuyển chuỗi sinh từ cây đã kiểm tra tới nơi trao đổi.
    pub content: String,
    /// 出力形式で表せない内容を呼び出し側が検知できるようにする。
    /// Cho phép bên gọi nhận biết nội dung không biểu diễn được bằng định dạng xuất.
    pub diagnostics: Vec<Diagnostic>,
}
/// schema/html/limits を同じ検証器へ渡し、安全な ImportResult またはエラーを返す。例: `import_html(&schema, "<p>x</p>", &limits)`。
/// Chuyển schema/html/limits qua cùng bộ kiểm, trả ImportResult an toàn hoặc lỗi. Ví dụ: `import_html(&schema, "<p>x</p>", &limits)`.
pub fn import_html(schema: &Schema, html: &str, limits: &Limits) -> Result<ImportResult> { html::import(schema,html,limits) }
/// state の検証済み木だけから ExportResult を返し、入力 HTML を再利用しない。例: `export_html(&state)`。
/// Chỉ tạo ExportResult từ cây hợp lệ của state, không dùng lại HTML nguồn. Ví dụ: `export_html(&state)`.
pub fn export_html(state: &State) -> Result<ExportResult> { html::export(state) }
/// schema/markdown/limits から同じ HTML policy 経由で ImportResult またはエラーを返す。例: `import_markdown(&schema, "**x**", &limits)`。
/// Trả ImportResult hoặc lỗi từ schema/markdown/limits qua cùng chính sách HTML. Ví dụ: `import_markdown(&schema, "**x**", &limits)`.
pub fn import_markdown(schema: &Schema, markdown: &str, limits: &Limits) -> Result<ImportResult> { markdown::import(schema,markdown,limits) }
/// state を変更せず Markdown の ExportResult と損失診断を返す。例: `export_markdown(&state)`。
/// Không sửa state khi trả ExportResult Markdown cùng chẩn đoán mất mát. Ví dụ: `export_markdown(&state)`.
pub fn export_markdown(state: &State) -> Result<ExportResult> { markdown::export(state) }
/// state の永続データだけを version 1 JSON またはエラーとして返す。例: `export_snapshot(&state)`。
/// Chỉ trả dữ liệu bền vững của state dưới dạng JSON version 1 hoặc lỗi. Ví dụ: `export_snapshot(&state)`.
pub fn export_snapshot(state: &State) -> Result<String> { snapshot::export(state) }
/// schema/snapshot/limits を事前検査し、履歴を含まない State またはエラーを返す。例: `import_snapshot(schema, &json, limits)`。
/// Kiểm trước schema/snapshot/limits, trả State không chứa lịch sử hoặc lỗi. Ví dụ: `import_snapshot(schema, &json, limits)`.
pub fn import_snapshot(schema: Schema, snapshot: &str, limits: Limits) -> Result<State> { snapshot::import(schema,snapshot,limits) }
pub(crate) fn diagnose(diagnostics: &mut Vec<Diagnostic>, code: &'static str, message: &'static str) { if !diagnostics.iter().any(|diagnostic| diagnostic.code==code) { diagnostics.push(Diagnostic {code,message}); } }
