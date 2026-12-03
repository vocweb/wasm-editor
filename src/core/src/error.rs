use std::fmt;

/// 境界違反を panic にせず扱うため、呼び出し元へ分類だけを返す。例: EditorError::InvalidPosition。
/// Để xử lý vi phạm biên mà không panic, chỉ trả phân loại lỗi cho bên gọi. Ví dụ: EditorError::InvalidPosition.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EditorError {
    /// 宣言の矛盾を文書の不正と区別し、設定を修正できるようにする。
    /// Phân biệt mâu thuẫn khai báo với tài liệu sai để có thể sửa cấu hình.
    InvalidSchema,
    /// 木の形や参照整合性を満たさない候補の確定を防ぐ。
    /// Ngăn chốt ứng viên không đạt cấu trúc cây hoặc tính nhất quán tham chiếu.
    InvalidNode,
    /// 型や許可領域から外れた属性を安全な出力へ持ち込ませない。
    /// Không cho thuộc tính sai kiểu hoặc ngoài miền cho phép đi vào đầu ra an toàn.
    InvalidAttribute,
    /// 範囲外や Unicode 境界違反を座標の問題として扱う。
    /// Xử lý vượt phạm vi hoặc vi phạm biên Unicode như lỗi tọa độ.
    InvalidPosition,
    /// 表現できない入力を黙って置換せず、符号化の問題として返す。
    /// Trả lỗi mã hóa thay vì âm thầm thay thế đầu vào không biểu diễn được.
    InvalidEncoding,
    /// 操作の契約違反を他の入力形式の失敗と区別する。
    /// Phân biệt vi phạm hợp đồng thao tác với lỗi của định dạng đầu vào khác.
    InvalidTransaction,
    /// 保存形式の破損を通常の編集失敗と区別する。
    /// Phân biệt hỏng định dạng lưu với thất bại chỉnh sửa thông thường.
    InvalidSnapshot,
    /// Markdown の制約違反を交換形式の問題として報告する。
    /// Báo vi phạm ràng buộc Markdown như lỗi định dạng trao đổi.
    InvalidMarkdown,
    /// 公開用の文法違反を黙って除去せず、呼び出し側に拒否を伝える。
    /// Báo từ chối cho bên gọi thay vì âm thầm loại bỏ vi phạm ngữ pháp xuất bản.
    PublishUnsafeHtml,
    /// 管理画面の URL を推測せず、公開 URL の基準を明示させる。
    /// Yêu cầu chỉ rõ cơ sở URL xuất bản thay vì đoán URL trang quản trị.
    PublishBaseUrlRequired,
    /// 古い座標を新しい文書へ適用せず、呼び出し側に再同期を求める。
    /// Yêu cầu bên gọi đồng bộ lại thay vì áp tọa độ cũ lên tài liệu mới.
    StaleRevision,
    /// 資源予算による拒否を内容の不正と区別する。
    /// Phân biệt từ chối do ngân sách tài nguyên với nội dung sai.
    QuotaExceeded,
    /// 文書や保護領域への変更拒否を明示する。
    /// Thể hiện rõ việc từ chối sửa tài liệu hoặc vùng được bảo vệ.
    ReadOnly,
    /// 再生対象がない状態を成功と取り違えないようにする。
    /// Tránh coi trạng thái không có thao tác để phát lại là thành công.
    HistoryEmpty,
    /// 整数や共有座標の表現範囲を超える計算を確定させない。
    /// Không chốt phép tính vượt miền biểu diễn số nguyên hoặc tọa độ dùng chung.
    Overflow,
}

/// エラー契約を一つに保つため、成功値 T または EditorError を返す。例: Result<()>。
/// Để giữ một hợp đồng lỗi, trả giá trị thành công T hoặc EditorError. Ví dụ: Result<()>.
pub type Result<T, E = EditorError> = std::result::Result<T, E>;

impl EditorError {
    /// 内容をログへ漏らさないため、引数 self から固定コードを返す。例: EditorError::ReadOnly.code()。
    /// Để không lộ nội dung qua log, trả mã cố định từ tham số self. Ví dụ: EditorError::ReadOnly.code().
    pub const fn code(self) -> &'static str {
        match self {
            Self::InvalidSchema => "INVALID_SCHEMA",
            Self::InvalidNode => "INVALID_NODE",
            Self::InvalidAttribute => "INVALID_ATTRIBUTE",
            Self::InvalidPosition => "INVALID_POSITION",
            Self::InvalidEncoding => "INVALID_ENCODING",
            Self::InvalidTransaction => "INVALID_TRANSACTION",
            Self::InvalidSnapshot => "INVALID_SNAPSHOT",
            Self::InvalidMarkdown => "INVALID_MARKDOWN",
            Self::PublishUnsafeHtml => "PUBLISH_UNSAFE_HTML",
            Self::PublishBaseUrlRequired => "PUBLISH_BASE_URL_REQUIRED",
            Self::StaleRevision => "STALE_REVISION",
            Self::QuotaExceeded => "QUOTA_EXCEEDED",
            Self::ReadOnly => "READ_ONLY",
            Self::HistoryEmpty => "HISTORY_EMPTY",
            Self::Overflow => "OVERFLOW",
        }
    }
}

impl fmt::Display for EditorError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.code())
    }
}

impl std::error::Error for EditorError {}
