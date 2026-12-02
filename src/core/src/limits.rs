/// 境界で上限を共有し、巨大な候補の確保を防ぐ。例: `Limits::default()`。
/// Chia sẻ giới hạn tại biên để ngăn cấp phát ứng viên quá lớn. Ví dụ: `Limits::default()`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limits {
    /// 入出力に同じ上限を適用し再読込を保証する UTF-8 バイト数。例: `Limits::default().max_input_bytes`。
    /// Số byte UTF-8 dùng chung khi nhập và xuất để bảo đảm nạp lại. Ví dụ: `Limits::default().max_input_bytes`.
    pub max_input_bytes: usize,
    /// Snapshot の入力と出力を同時に制限する UTF-8 バイト数。例: `Limits::default().max_snapshot_bytes`。
    /// Số byte UTF-8 giới hạn đồng thời đầu vào và đầu ra snapshot. Ví dụ: `Limits::default().max_snapshot_bytes`.
    pub max_snapshot_bytes: usize,
    /// 木の幅を含めた総量を制限し、小さい深さでも過大な文書を拒む。
    /// Giới hạn tổng lượng gồm cả bề rộng cây để từ chối tài liệu quá lớn dù độ sâu nhỏ.
    pub max_nodes: u64,
    /// 葉を深さ 0 とする最大辺数を制限し、再帰検証を有限に保つ。
    /// Giới hạn số cạnh tối đa với lá ở độ sâu 0 để giữ kiểm tra đệ quy hữu hạn.
    pub max_depth: u32,
    /// 一つの Transaction と履歴再生群の操作数を制限する。
    /// Giới hạn số thao tác trong một Transaction và nhóm phát lại lịch sử.
    pub max_steps: u32,
    /// 操作 payload の計上値を制限し、大きな変更や逆操作を拒む。
    /// Giới hạn lượng payload thao tác được tính để từ chối thay đổi hoặc thao tác đảo quá lớn.
    pub max_transaction_bytes: u64,
    /// Undo 群の保持数を制限し、古い群から解放できるようにする。
    /// Giới hạn số nhóm Undo giữ lại để có thể giải phóng từ nhóm cũ nhất.
    pub max_history_groups: u32,
    /// 逆操作と選択の保持予算を制限し、プロセス全体のメモリとは区別する。
    /// Giới hạn ngân sách giữ thao tác đảo và vùng chọn, phân biệt với bộ nhớ toàn tiến trình.
    pub max_history_bytes: u64,
    /// caption を除く論理行数を制限し、表の展開を有限に保つ。
    /// Giới hạn số hàng logic không gồm caption để giữ việc mở rộng bảng hữu hạn.
    pub max_table_rows: u32,
    /// colspan 展開後の列数を制限し、少数セルからの過大確保を防ぐ。
    /// Giới hạn số cột sau khi mở rộng colspan để ngăn cấp phát quá lớn từ ít ô.
    pub max_table_columns: u32,
    /// 結合セルを展開した論理格子の面積を制限する。
    /// Giới hạn diện tích lưới logic sau khi mở rộng ô gộp.
    pub max_table_cells: u64,
}
impl Default for Limits {
    fn default() -> Self {
        Self { max_input_bytes: 10 * 1024 * 1024, max_snapshot_bytes: 50 * 1024 * 1024, max_nodes: 500_000, max_depth: 64, max_steps: 4096, max_transaction_bytes: 64 * 1024 * 1024, max_history_groups: 200, max_history_bytes: 64 * 1024 * 1024, max_table_rows: 1000, max_table_columns: 100, max_table_cells: 100_000 }
    }
}
/// 適用 Mark 数を固定して HTML の再帰深度を有限に保つ。登録総数は制限しない。例: `MAX_APPLIED_MARKS == 64`。
/// Cố định số Mark áp dụng để giữ độ sâu HTML hữu hạn. Không giới hạn tổng số đăng ký. Ví dụ: `MAX_APPLIED_MARKS == 64`.
pub const MAX_APPLIED_MARKS:usize=64;
