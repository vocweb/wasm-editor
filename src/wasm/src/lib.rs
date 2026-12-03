//! JS 文字列の検証を変換より先に行い、不正な surrogate の置換を防ぐ。
//! Kiểm chuỗi JS trước khi chuyển đổi để ngăn thay surrogate không hợp lệ.
#![forbid(unsafe_code)]
#![deny(clippy::all)]

mod engine;
#[cfg(test)]
mod engine_tests;

use engine::Engine;
use js_sys::JsString;
use wasm_bindgen::prelude::*;
use wasm_editor_core::EditorError;

fn input(value: JsString, maximum: usize) -> Result<String, JsValue> {
    if value.length() as usize > maximum { return Err(error(EditorError::QuotaExceeded)); }
    if !value.is_valid_utf16() { return Err(error(EditorError::InvalidEncoding)); }
    let value = String::from(value);
    if value.len() > maximum { return Err(error(EditorError::QuotaExceeded)); }
    Ok(value)
}
fn error(value: EditorError) -> JsValue { JsValue::from_str(value.code()) }

/// Rust の状態を単一の所有者に閉じ込める。例: `new CoreHandle("", "<p>Hi</p>")`。
/// Giữ trạng thái Rust trong một chủ sở hữu. Ví dụ: `new CoreHandle("", "<p>Hi</p>")`.
#[wasm_bindgen]
pub struct CoreHandle { engine: Option<Engine> }
#[wasm_bindgen]
impl CoreHandle {
    /// config と HTML を検証して handle を返し、失敗時は固定コードを返す。
    /// Kiểm config và HTML rồi trả handle, khi lỗi chỉ trả mã cố định.
    #[wasm_bindgen(constructor)]
    pub fn new(config: JsString, html: JsString) -> Result<CoreHandle, JsValue> {
        let config = input(config, 1024 * 1024)?;
        let html = input(html, 10 * 1024 * 1024)?;
        Ok(Self { engine: Some(Engine::new(&config, &html).map_err(error)?) })
    }
    /// 明示的な出力時だけ HTML を生成する。例: `handle.getHTML()`。
    /// Chỉ tạo HTML khi xuất tường minh. Ví dụ: `handle.getHTML()`.
    #[wasm_bindgen(js_name = getHTML)]
    pub fn get_html(&self) -> Result<String, JsValue> { self.live()?.html().map_err(error) }
    /// handle の Schema と予算で再直列化し、公開時の検証漏れを防ぐ。
    /// Tuần tự hóa lại bằng Schema và ngân sách của handle để tránh bỏ sót kiểm tra khi xuất bản.
    #[wasm_bindgen(js_name = normalizePublishedHTML)]
    pub fn normalize_published_html(&self, html: JsString) -> Result<String, JsValue> {
        let engine = self.live()?;
        let html = input(html, 10 * 1024 * 1024)?;
        engine.normalize_published_html(&html).map_err(error)
    }
    /// 損失診断を含め Markdown を生成する。例: `handle.getMarkdown()`。
    /// Tạo Markdown kèm chẩn đoán mất mát. Ví dụ: `handle.getMarkdown()`.
    #[wasm_bindgen(js_name = getMarkdown)]
    pub fn get_markdown(&self) -> Result<String, JsValue> { self.live()?.markdown().map_err(error) }
    /// 永続化の要求時だけ snapshot を生成する。例: `handle.getSnapshot()`。
    /// Chỉ tạo snapshot khi có yêu cầu lưu. Ví dụ: `handle.getSnapshot()`.
    #[wasm_bindgen(js_name = getSnapshot)]
    pub fn get_snapshot(&self) -> Result<String, JsValue> { self.live()?.snapshot().map_err(error) }
    /// 復旧時だけ全 DTO を転送する。例: `handle.getView()`。
    /// Chỉ truyền toàn DTO khi khởi tạo hoặc phục hồi. Ví dụ: `handle.getView()`.
    #[wasm_bindgen(js_name = getView)]
    pub fn get_view(&self) -> Result<String, JsValue> { Ok(self.live()?.view()) }
    /// self の固定 Schema を JSON で返し、renderer の規則重複を防ぐ。例: `JSON.parse(handle.getSchema())`。
    /// Trả Schema cố định của self dạng JSON để renderer không lặp bộ quy tắc. Ví dụ: `JSON.parse(handle.getSchema())`.
    #[wasm_bindgen(js_name = getSchema)]
    pub fn get_schema(&self) -> Result<String, JsValue> { Ok(self.live()?.schema()) }
    /// 古い履歴を消す全置換を明示する。例: `handle.setHTML("<p>Hi</p>")`。
    /// Phân biệt thay toàn bộ có xóa lịch sử. Ví dụ: `handle.setHTML("<p>Hi</p>")`.
    #[wasm_bindgen(js_name = setHTML)]
    pub fn set_html(&mut self, html: JsString) -> Result<String, JsValue> { let html = input(html, 10 * 1024 * 1024)?; self.live_mut()?.replace(&html, false).map_err(error) }
    /// parser の共有を保ち Markdown 全置換を検証する。例: `handle.setMarkdown("# Hi")`。
    /// Kiểm thay toàn bộ bằng Markdown qua parser dùng chung. Ví dụ: `handle.setMarkdown("# Hi")`.
    #[wasm_bindgen(js_name = setMarkdown)]
    pub fn set_markdown(&mut self, markdown: JsString) -> Result<String, JsValue> { let markdown = input(markdown, 10 * 1024 * 1024)?; self.live_mut()?.replace(&markdown, true).map_err(error) }
    /// 検証済み snapshot だけを全置換する。例: `handle.setSnapshot(snapshot)`。
    /// Chỉ thay toàn bộ bằng snapshot đã kiểm. Ví dụ: `handle.setSnapshot(snapshot)`.
    #[wasm_bindgen(js_name = setSnapshot)]
    pub fn set_snapshot(&mut self, snapshot: JsString) -> Result<String, JsValue> { let snapshot = input(snapshot, 50 * 1024 * 1024)?; self.live_mut()?.restore(&snapshot).map_err(error) }
    /// 局所差分だけを返して入力ごとの全転送を防ぐ。例: `handle.dispatch(transactionJSON)`。
    /// Chỉ trả delta cục bộ để ngăn truyền toàn bộ mỗi lần nhập. Ví dụ: `handle.dispatch(transactionJSON)`.
    pub fn dispatch(&mut self, transaction: JsString) -> Result<String, JsValue> { let transaction = input(transaction, 64 * 1024 * 1024)?; self.live_mut()?.dispatch(&transaction).map_err(error) }
    /// 保存した逆操作を使い入力を再実行しない。例: `handle.undo()`。
    /// Dùng thao tác đảo đã lưu thay vì chạy lại lệnh nhập. Ví dụ: `handle.undo()`.
    pub fn undo(&mut self) -> Result<String, JsValue> { self.live_mut()?.undo().map_err(error) }
    /// 同じ commit 経路で履歴を進める。例: `handle.redo()`。
    /// Tiến lịch sử qua cùng đường commit. Ví dụ: `handle.redo()`.
    pub fn redo(&mut self) -> Result<String, JsValue> { self.live_mut()?.redo().map_err(error) }
    /// 全変更経路で read-only を共有する。例: `handle.setReadOnly(true)`。
    /// Chia sẻ read-only cho mọi đường sửa. Ví dụ: `handle.setReadOnly(true)`.
    #[wasm_bindgen(js_name = setReadOnly)]
    pub fn set_read_only(&mut self, value: bool) -> Result<(), JsValue> { self.live_mut()?.set_read_only(value); Ok(()) }
    /// Mark をまたぐ連続葉だけを扱いブロック境界を守る。例: `handle.graphemeBoundary(requestJSON)`。
    /// Chỉ xét các lá liên tiếp qua Mark để giữ biên khối. Ví dụ: `handle.graphemeBoundary(requestJSON)`.
    #[wasm_bindgen(js_name = graphemeBoundary)]
    pub fn grapheme_boundary(&self, request: JsString) -> Result<u32, JsValue> { let request = input(request, 64 * 1024)?; self.live()?.boundary(&request).map_err(error) }
    /// 二重破棄でも安全に所有権を解放する。例: `handle.destroy()`。
    /// Giải phóng quyền sở hữu an toàn cả khi hủy hai lần. Ví dụ: `handle.destroy()`.
    pub fn destroy(&mut self) { self.engine.take(); }
}
impl CoreHandle {
    fn live(&self) -> Result<&Engine, JsValue> { self.engine.as_ref().ok_or_else(|| JsValue::from_str("DESTROYED")) }
    fn live_mut(&mut self) -> Result<&mut Engine, JsValue> { self.engine.as_mut().ok_or_else(|| JsValue::from_str("DESTROYED")) }
}
