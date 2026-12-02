/// 木の所有権を公開せず位置を渡すため、`path` は子番号、`offset` は UTF-16 単位とする。例: `Position { path: vec![0], offset: 2 }`。
/// Để truyền vị trí mà không lộ quyền sở hữu cây, `path` chứa chỉ số con, `offset` dùng đơn vị UTF-16. Ví dụ: `Position { path: vec![0], offset: 2 }`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Position {
    /// 内部ノードへの参照を避けるため、ルートからの子番号だけを保持する。例: `vec![0, 1]`。
    /// Để tránh tham chiếu nút nội bộ, chỉ giữ chỉ số con từ gốc. Ví dụ: `vec![0, 1]`.
    pub path: Vec<u32>,
    /// ブラウザーと同じ座標系を保つため、葉内の UTF-16 単位を使う。例: `2`。
    /// Để giữ cùng hệ tọa độ với trình duyệt, dùng đơn vị UTF-16 trong lá. Ví dụ: `2`.
    pub offset: u32,
}

/// 選択方向と表の論理座標を失わないため、文字選択とセル選択を区別する。例: `Selection::Cells { table: vec![0], anchor: [1, 2], head: [0, 0] }`。
/// Để không mất hướng chọn và tọa độ logic của bảng, phân biệt vùng chữ với vùng ô. Ví dụ: `Selection::Cells { table: vec![0], anchor: [1, 2], head: [0, 0] }`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Selection {
    /// 逆方向の選択も復元するため、`anchor` と `head` を並べ替えない。
    /// Để khôi phục cả vùng chọn ngược, không sắp xếp lại `anchor` và `head`.
    Text {
        /// 選択を拡張するときの固定端を保つため、開始操作の位置を記録する。
        /// Để giữ đầu cố định khi mở rộng vùng chọn, ghi vị trí bắt đầu thao tác.
        anchor: Position,
        /// 操作中の向きを保つため、移動端の位置を記録する。
        /// Để giữ hướng thao tác, ghi vị trí đầu đang di chuyển.
        head: Position,
    },
    /// 結合セルでも同じ座標を使うため、`table` のパスと `[行, 列]` の両端を記録する。
    /// Để dùng cùng tọa độ cả với ô gộp, ghi đường dẫn `table` và hai đầu `[hàng, cột]`.
    Cells {
        /// 別の表のセルを混在させないため、対象の表をパスで識別する。
        /// Để không trộn ô của bảng khác, định danh bảng đích bằng đường dẫn.
        table: Vec<u32>,
        /// 選択方向を復元するため、固定端の論理的な行と列を保持する。
        /// Để khôi phục hướng chọn, giữ hàng và cột logic của đầu cố định.
        anchor: [u32; 2],
        /// 選択方向を復元するため、移動端の論理的な行と列を保持する。
        /// Để khôi phục hướng chọn, giữ hàng và cột logic của đầu di chuyển.
        head: [u32; 2],
    },
}
