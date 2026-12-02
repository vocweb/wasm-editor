use ropey::Rope;
use unicode_segmentation::{GraphemeCursor, GraphemeIncomplete};

use crate::error::{EditorError, Result};

/// 編集前の文字列と逆操作を共有するため、内部の rope を値として隠す。例: `TextBuffer::from_text("é")`。
/// Để chia sẻ văn bản trước sửa và thao tác nghịch đảo, ẩn rope nội bộ trong giá trị. Ví dụ: `TextBuffer::from_text("é")`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextBuffer(Rope, u64, u64);

// serializer が全文の一時 String を作らず出力できるよう、formatter へ chunk を順に渡す。
// Truyền lần lượt chunk cho formatter để serializer xuất mà không tạo String tạm chứa toàn văn.
impl std::fmt::Display for TextBuffer {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        for chunk in self.0.chunks() { formatter.write_str(chunk)?; }
        Ok(())
    }
}

impl TextBuffer {
    /// 入力の正規化を避けるため、`text` をそのまま保持した値を返す。例: `TextBuffer::from_text("e\u{301}")`。
    /// Để tránh chuẩn hóa đầu vào, trả giá trị giữ nguyên `text`. Ví dụ: `TextBuffer::from_text("e\u{301}")`.
    pub fn from_text(text: &str) -> Self {
        let (html,json)=crate::interchange::encoding::text_sizes(text);
        Self(Rope::from_str(text),html,json)
    }

    /// 割当なしで容量を計上するため、UTF-8 バイト数を返す。例: `TextBuffer::from_text("é").len_bytes() == 2`。
    /// Để tính dung lượng không cấp phát, trả số byte UTF-8. Ví dụ: `TextBuffer::from_text("é").len_bytes() == 2`.
    pub fn len_bytes(&self) -> usize {
        self.0.len_bytes()
    }

    /// ブラウザーの位置と一致させるため、UTF-16 単位数を返す。例: `TextBuffer::from_text("😀").len_utf16() == 2`。
    /// Để khớp vị trí trình duyệt, trả số đơn vị UTF-16. Ví dụ: `TextBuffer::from_text("😀").len_utf16() == 2`.
    pub fn len_utf16(&self) -> usize {
        self.0.len_utf16_cu()
    }

    /// 全文の走査を避けるため、保存済み長さから空かどうかを返す。例: `TextBuffer::from_text("").is_empty()`。
    /// Để tránh duyệt toàn văn, trả trạng thái rỗng từ độ dài đã lưu. Ví dụ: `TextBuffer::from_text("").is_empty()`.
    pub fn is_empty(&self) -> bool {
        self.0.len_bytes() == 0
    }

    /// 明示的な出力時だけコピーするため、新しい文字列を返す。例: `TextBuffer::from_text("é").to_text() == "é"`。
    /// Để chỉ sao chép khi xuất tường minh, trả chuỗi mới. Ví dụ: `TextBuffer::from_text("é").to_text() == "é"`.
    pub fn to_text(&self) -> String {
        self.0.to_string()
    }

    /// サロゲート分割を防ぐため、`offset` を検証してスカラー番号か `InvalidPosition` を返す。例: `TextBuffer::from_text("😀").scalar_index(2) == Ok(1)`。
    /// Để ngăn tách cặp surrogate, kiểm tra `offset` rồi trả chỉ số scalar hoặc `InvalidPosition`. Ví dụ: `TextBuffer::from_text("😀").scalar_index(2) == Ok(1)`.
    pub fn scalar_index(&self, offset: u32) -> Result<usize> {
        let offset = offset as usize;
        let scalar = self.0.try_utf16_cu_to_char(offset)
            .map_err(|_| EditorError::InvalidPosition)?;
        if self.0.char_to_utf16_cu(scalar) != offset {
            return Err(EditorError::InvalidPosition);
        }
        Ok(scalar)
    }

    /// 全文コピーなしで Undo するため、UTF-16 範囲 `[from, to)` を `insert` に替え、新値と削除値か `InvalidPosition` を返す。例: `TextBuffer::from_text("ab").replace(0, 1, "c")`。
    /// Để hoàn tác không sao chép toàn văn, thay khoảng UTF-16 `[from, to)` bằng `insert`, trả giá trị mới và phần xóa hoặc `InvalidPosition`. Ví dụ: `TextBuffer::from_text("ab").replace(0, 1, "c")`.
    pub fn replace(&self, from: u32, to: u32, insert: &str) -> Result<(Self, Self)> {
        self.replace_buffer(from, to, &Self::from_text(insert))
    }

    /// Undo の全文展開を避けるため、UTF-16 範囲 `[from, to)` を共有する `insert` で置換し、新値と削除値か `InvalidPosition` を返す。例: `text.replace_buffer(0, 2, &removed)`。
    /// Để tránh xuất toàn văn khi hoàn tác, thay khoảng UTF-16 `[from, to)` bằng `insert` dùng chung cấu trúc, trả giá trị mới và phần xóa hoặc `InvalidPosition`. Ví dụ: `text.replace_buffer(0, 2, &removed)`.
    pub fn replace_buffer(&self, from: u32, to: u32, insert: &Self) -> Result<(Self, Self)> {
        let (mut before, removed, after) = self.split_range(from, to)?;
        let (removed_html,removed_json)=removed.chunks().fold((0u64,0u64),|(html,json),chunk| {let (a,b)=crate::interchange::encoding::text_sizes(chunk);(html.saturating_add(a),json.saturating_add(b))});
        let html = self.1.checked_sub(removed_html).and_then(|size|size.checked_add(insert.1)).ok_or(EditorError::Overflow)?;
        let json = self.2.checked_sub(removed_json).and_then(|size|size.checked_add(insert.2)).ok_or(EditorError::Overflow)?;
        before.append(insert.0.clone());
        before.append(after);
        Ok((Self(before,html,json), Self(removed,removed_html,removed_json)))
    }
    pub(crate) fn html_bytes(&self) -> u64 { self.1 }
    pub(crate) fn json_bytes(&self) -> u64 { self.2 }
    pub(crate) fn chunks(&self) -> impl Iterator<Item=&str> { self.0.chunks() }

    fn split_range(&self, from: u32, to: u32) -> Result<(Rope, Rope, Rope)> {
        if from > to {
            return Err(EditorError::InvalidPosition);
        }
        let start = self.scalar_index(from)?;
        let end = self.scalar_index(to)?;
        let mut before = self.0.clone();
        let mut removed = before.try_split_off(start)
            .map_err(|_| EditorError::InvalidPosition)?;
        let after = removed.try_split_off(end - start)
            .map_err(|_| EditorError::InvalidPosition)?;
        Ok((before, removed, after))
    }
}

#[derive(Clone, Copy)]
struct RunChunks<'a> {
    runs: &'a [&'a TextBuffer],
    index: usize,
    byte_start: usize,
    utf16_start: usize,
}

impl<'a> RunChunks<'a> {
    fn seek(&mut self, byte: usize) -> Result<&'a TextBuffer> {
        while byte < self.byte_start {
            self.index = self.index.checked_sub(1).ok_or(EditorError::InvalidPosition)?;
            let run = self.runs.get(self.index).ok_or(EditorError::InvalidPosition)?;
            self.byte_start -= run.len_bytes();
            self.utf16_start -= run.len_utf16();
        }
        loop {
            let run = *self.runs.get(self.index).ok_or(EditorError::InvalidPosition)?;
            if byte < self.byte_start + run.len_bytes() {
                return Ok(run);
            }
            self.byte_start += run.len_bytes();
            self.utf16_start += run.len_utf16();
            self.index += 1;
        }
    }

    fn chunk(&mut self, byte: usize, before: bool) -> Result<(&'a str, usize)> {
        let target = if before {
            byte.checked_sub(1).ok_or(EditorError::InvalidPosition)?
        } else {
            byte
        };
        let run = self.seek(target)?;
        let (chunk, start, _, _) = run.0.chunk_at_byte(target - self.byte_start);
        Ok((chunk, self.byte_start + start))
    }
}

/// Mark 境界で文字を分割しないため、連結した `runs` の UTF-16 `offset` から `forward` 方向の隣接境界を返す。端は固定し、不正位置は `InvalidPosition`、長さ超過は `Overflow`。例: `grapheme_boundary(&[&TextBuffer::from_text("a\u{301}")], 0, true) == Ok(2)`。
/// Để không tách ký tự ở ranh giới Mark, trả biên kề theo hướng `forward` từ `offset` UTF-16 của `runs` nối liền. Giữ nguyên đầu cuối, vị trí sai trả `InvalidPosition`, vượt độ dài trả `Overflow`. Ví dụ: `grapheme_boundary(&[&TextBuffer::from_text("a\u{301}")], 0, true) == Ok(2)`.
pub fn grapheme_boundary(runs: &[&TextBuffer], offset: u32, forward: bool) -> Result<u32> {
    let mut bytes = 0usize;
    let mut utf16 = 0usize;
    let mut initial = None;
    for (index, run) in runs.iter().enumerate() {
        if initial.is_none() && (offset as usize) >= utf16
            && (offset as usize) - utf16 <= run.len_utf16()
        {
            let local = ((offset as usize) - utf16) as u32;
            let scalar = run.scalar_index(local)?;
            let byte = bytes.checked_add(run.0.char_to_byte(scalar)).ok_or(EditorError::Overflow)?;
            initial = Some((byte, index, bytes, utf16));
        }
        bytes = bytes.checked_add(run.len_bytes()).ok_or(EditorError::Overflow)?;
        utf16 = utf16.checked_add(run.len_utf16()).ok_or(EditorError::Overflow)?;
    }
    let end = u32::try_from(utf16).map_err(|_| EditorError::Overflow)?;
    if offset > end {
        return Err(EditorError::InvalidPosition);
    }
    if (forward && offset == end) || (!forward && offset == 0) {
        return Ok(offset);
    }
    let (byte, index, byte_start, utf16_start) = initial.ok_or(EditorError::InvalidPosition)?;
    let mut chunks = RunChunks { runs, index, byte_start, utf16_start };
    let mut cursor = GraphemeCursor::new(byte, bytes, true);
    let (mut chunk, mut chunk_start) = chunks.chunk(byte, !forward)?;
    let mut context = chunks;
    loop {
        let result = if forward {
            cursor.next_boundary(chunk, chunk_start)
        } else {
            cursor.prev_boundary(chunk, chunk_start)
        };
        match result {
            Ok(Some(boundary)) => {
                if boundary == bytes {
                    return Ok(end);
                }
                let run = chunks.seek(boundary)?;
                let scalar = run.0.try_byte_to_char(boundary - chunks.byte_start)
                    .map_err(|_| EditorError::InvalidPosition)?;
                let result = chunks.utf16_start + run.0.char_to_utf16_cu(scalar);
                return u32::try_from(result).map_err(|_| EditorError::Overflow);
            }
            Ok(None) => return Ok(if forward { end } else { 0 }),
            Err(GraphemeIncomplete::NextChunk) => {
                (chunk, chunk_start) = chunks.chunk(cursor.cur_cursor(), false)?;
            }
            Err(GraphemeIncomplete::PrevChunk) => {
                (chunk, chunk_start) = chunks.chunk(cursor.cur_cursor(), true)?;
            }
            Err(GraphemeIncomplete::PreContext(required_end)) => {
                let (previous, start) = context.chunk(required_end, true)?;
                let prefix = previous.get(..required_end - start)
                    .ok_or(EditorError::InvalidPosition)?;
                cursor.provide_context(prefix, start);
            }
            Err(GraphemeIncomplete::InvalidOffset) => return Err(EditorError::InvalidPosition),
        }
    }
}
