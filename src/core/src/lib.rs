//! DOM と独立した検証を可能にするため、編集状態と Unicode 処理を Rust 内で所有する。
//! Để kiểm chứng độc lập với DOM, giữ trạng thái chỉnh sửa và xử lý Unicode trong Rust.
#![forbid(unsafe_code)]
#![deny(clippy::all)]

/// 固定エラー分類で境界違反を扱い、文書内容をログへ持ち出さない。
/// Xử lý vi phạm biên bằng phân loại lỗi cố định để không đưa nội dung tài liệu vào log.
pub mod error;
/// 逆操作を履歴として所有し、文書全体の複製に依存しない Undo を提供する。
/// Sở hữu thao tác đảo trong lịch sử để cung cấp Undo không phụ thuộc vào bản sao toàn tài liệu.
pub mod history;
/// 入出力を同じ Schema と予算に通し、変換損失を診断から確認できるようにする。
/// Cho nhập xuất đi qua cùng Schema và ngân sách để nhận biết mất mát chuyển đổi qua chẩn đoán.
///
/// 同じ設定で HTML、Markdown、snapshot を往復させ、保存形式と交換形式を区別する。
/// Dùng cùng cấu hình để chuyển qua lại HTML, Markdown và snapshot, phân biệt định dạng lưu với định dạng trao đổi.
/// ```
/// use wasm_editor_core::{
///     interchange::{import_html, export_html, import_markdown, export_markdown,
///         export_snapshot, import_snapshot},
///     limits::Limits,
///     position::{Position, Selection},
///     schema::Schema,
///     transaction::State,
/// };
///
/// let schema = Schema::basic();
/// let limits = Limits::default();
/// let imported = import_html(&schema, "<p>Hello</p>", &limits)?;
/// assert!(imported.diagnostics.is_empty());
/// let cursor = Position { path: vec![0, 0], offset: 0 };
/// let state = State::new(imported.root, Selection::Text {
///     anchor: cursor.clone(), head: cursor,
/// }, schema.clone(), limits.clone())?;
/// assert_eq!(export_html(&state)?.content, "<p>Hello</p>");
/// let markdown = export_markdown(&state)?;
/// assert!(markdown.diagnostics.is_empty());
/// let from_markdown = import_markdown(&schema, &markdown.content, &limits)?;
/// assert!(from_markdown.diagnostics.is_empty());
/// assert_eq!(from_markdown.root.at(&[0, 0])?.text_buffer().unwrap().to_text(), "Hello");
/// let json = export_snapshot(&state)?;
/// let restored = import_snapshot(schema, &json, limits)?;
/// assert_eq!(export_html(&restored)?.content, export_html(&state)?.content);
/// assert_eq!(restored.selection(), state.selection());
/// # Ok::<(), wasm_editor_core::EditorError>(())
/// ```
pub mod interchange;
/// 検証と履歴で予算を共有し、入力ごとの資源使用を有限に保つ。
/// Chia sẻ ngân sách giữa kiểm tra và lịch sử để giữ sử dụng tài nguyên mỗi đầu vào hữu hạn.
pub mod limits;
/// 不変ノードを共有し、未検証の組み立てと State による検証を分離する。
/// Chia sẻ nút bất biến, tách việc lắp ráp chưa kiểm tra khỏi kiểm tra bằng State.
///
/// factory で組み立てた木も State の境界を通し、Schema と選択の整合性を確かめる。
/// Cây lắp bằng factory vẫn đi qua biên State để kiểm tra tính nhất quán của Schema và vùng chọn.
/// ```
/// use wasm_editor_core::{
///     limits::Limits, model::{Attributes, Node}, position::{Position, Selection},
///     schema::Schema, transaction::State,
/// };
///
/// let text = Node::text("Hello", vec![])?;
/// let paragraph = Node::branch("paragraph", Attributes::new(), vec![text])?;
/// let root = Node::branch("doc", Attributes::new(), vec![paragraph])?;
/// let cursor = Position { path: vec![0, 0], offset: 5 };
/// let state = State::new(root, Selection::Text {
///     anchor: cursor.clone(), head: cursor,
/// }, Schema::basic(), Limits::default())?;
/// assert_eq!(state.root().metrics().utf16, 5);
/// assert_eq!(state.revision(), 0);
/// # Ok::<(), wasm_editor_core::EditorError>(())
/// ```
pub mod model;
mod parser_sink;
/// 有限の HTML/CSS 宣言と URL 検証で、ホストの任意コードに安全性を委ねない。
/// Dùng khai báo HTML/CSS hữu hạn và kiểm tra URL để không giao an toàn cho mã tùy ý của host.
pub mod policy;
/// 木の参照を外へ渡さず、UTF-16 座標と選択方向を交換する。
/// Trao đổi tọa độ UTF-16 và hướng chọn mà không truyền tham chiếu cây ra ngoài.
pub mod position;
/// 公開 HTML の検証を交換形式から分離し、表示用の文法だけを追加する。
/// Tách kiểm tra HTML xuất bản khỏi định dạng trao đổi để chỉ bổ sung ngữ pháp trình bày.
pub mod publication;
/// 構造と属性領域を宣言で所有し、編集と codec の検証を一致させる。
/// Sở hữu cấu trúc và miền thuộc tính bằng khai báo để thống nhất kiểm tra của chỉnh sửa và codec.
pub mod schema;
/// Unicode の境界処理を共有し、ブラウザー座標で文字を破壊しない。
/// Chia sẻ xử lý biên Unicode để không phá ký tự khi dùng tọa độ trình duyệt.
pub mod text;
/// revision に結び付いた変更を一括で確定し、失敗した候補を公開しない。
/// Chốt nguyên khối thay đổi gắn với revision để không công khai ứng viên thất bại.
///
/// 履歴経由で確定してから Undo/Redo し、逆操作と選択の復元を同じ経路で扱う。
/// Chốt qua lịch sử rồi Undo/Redo để xử lý thao tác đảo và khôi phục vùng chọn qua cùng đường đi.
/// ```
/// use wasm_editor_core::{
///     history::History, limits::Limits, model::{Attributes, Node},
///     position::{Position, Selection}, schema::Schema,
///     transaction::{EditKind, State, Step, Transaction},
/// };
///
/// let paragraph = Node::branch("paragraph", Attributes::new(),
///     vec![Node::text("Hi", vec![])?])?;
/// let root = Node::branch("doc", Attributes::new(), vec![paragraph])?;
/// let cursor = Position { path: vec![0, 0], offset: 2 };
/// let mut state = State::new(root, Selection::Text {
///     anchor: cursor.clone(), head: cursor,
/// }, Schema::basic(), Limits::default())?;
/// let mut history = History::new();
/// let revision = state.revision();
/// let applied = history.apply(&mut state, Transaction {
///     revision,
///     steps: vec![Step::ReplaceText {
///         path: vec![0, 0], from: 2, to: 2, insert: "!".into(),
///     }],
///     selection: None, kind: EditKind::Typing, timestamp_ms: 0,
/// })?;
/// assert_eq!(applied.inverse.len(), 1);
/// assert_eq!(state.root().at(&[0, 0])?.text_buffer().unwrap().to_text(), "Hi!");
/// history.undo(&mut state)?;
/// assert_eq!(state.root().at(&[0, 0])?.text_buffer().unwrap().to_text(), "Hi");
/// history.redo(&mut state)?;
/// assert_eq!(state.root().at(&[0, 0])?.text_buffer().unwrap().to_text(), "Hi!");
/// # Ok::<(), wasm_editor_core::EditorError>(())
/// ```
pub mod transaction;

pub use error::{EditorError, Result};
