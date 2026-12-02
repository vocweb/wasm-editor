#![forbid(unsafe_code)]

use std::rc::Rc;
use wasm_editor_core::{EditorError, Result};
use wasm_editor_core::history::History;
use wasm_editor_core::interchange::{import_html, import_markdown, export_html, export_snapshot, import_snapshot};
use wasm_editor_core::limits::Limits;
use wasm_editor_core::model::{Attributes, Node};
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::schema::Schema;
use wasm_editor_core::transaction::{EditKind, State, Step, Transaction};

fn limits() -> Limits { Limits { max_nodes: 4096, max_depth: 64, max_input_bytes: 64 * 1024, max_snapshot_bytes: 256 * 1024, ..Limits::default() } }
fn first_position(node: &Node, schema: &Schema, path: &mut Vec<u32>) -> Option<Position> {
    if node.text_buffer().is_some() || schema.node_spec(node.kind()).ok()?.atom { return Some(Position { path: path.clone(), offset: 0 }); }
    for (index, child) in node.children().enumerate() { path.push(index as u32); if let Some(position) = first_position(child, schema, path) { return Some(position); } path.pop(); }
    None
}
fn state(root: Rc<Node>, schema: Schema, limits: Limits) -> Result<State> {
    let anchor = first_position(&root, &schema, &mut Vec::new()).expect("import must produce a selectable document");
    State::new(root, Selection::Text { head: anchor.clone(), anchor }, schema, limits)
}

/// 成功した入力の canonical 再読込と snapshot 同値を比較するため、data と markdown を受ける。
/// Nhận data và markdown để so sánh nạp lại canonical cùng tương đương snapshot khi nhập thành công.
pub fn codec(data: &[u8], markdown: bool) {
    let input = String::from_utf8_lossy(data);
    let schema = Schema::basic();
    let limits = limits();
    let imported = if markdown { import_markdown(&schema, &input, &limits) } else { import_html(&schema, &input, &limits) };
    if let Ok(imported) = imported {
        let original = match state(imported.root, schema.clone(), limits.clone()) {
            Ok(state) => state,
            Err(EditorError::QuotaExceeded) => return,
            Err(error) => panic!("import produced invalid model: {error}"),
        };
        let html = export_html(&original).expect("accepted model must export").content;
        let imported = import_html(&schema, &html, &limits).expect("canonical HTML must reload");
        let reloaded = state(imported.root, schema.clone(), limits.clone()).expect("canonical HTML must reload into State");
        assert_eq!(export_html(&reloaded).unwrap().content, html);
        let snapshot = export_snapshot(&original).expect("accepted model must snapshot");
        let reloaded = import_snapshot(schema, &snapshot, limits).expect("snapshot must reload");
        assert_eq!(export_html(&reloaded).unwrap().content, html);
        assert_eq!(reloaded.selection(), original.selection());
    }
}

/// 任意の byte 命令でも失敗の atomic 性と Undo/Redo を比較するため data を受ける。
/// Nhận data để so sánh tính atomic khi lỗi và Undo/Redo với mọi lệnh byte.
pub fn transactions(data: &[u8]) {
    let root = Node::branch("doc", Attributes::new(), vec![Node::branch("paragraph", Attributes::new(), vec![Node::text("a🌍é", vec![]).unwrap()]).unwrap()]).unwrap();
    let mut state = state(root, Schema::basic(), limits()).unwrap();
    let mut history = History::new();
    for (index, instruction) in data.chunks(4).enumerate() {
        let before = export_snapshot(&state).unwrap();
        let before_undo = history.undo_len();
        let before_redo = history.redo_len();
        let op = instruction[0] % 5;
        let result = match op {
            0 => history.undo(&mut state),
            1 => history.redo(&mut state),
            _ => {
                let from = u32::from(*instruction.get(1).unwrap_or(&0));
                let to = u32::from(*instruction.get(2).unwrap_or(&0));
                let insert = match instruction.get(3).copied().unwrap_or(0) % 4 { 0 => "", 1 => "🌍", 2 => "é", _ => "<&\"" };
                let revision = state.revision().saturating_sub(u64::from(op == 4));
                history.apply(&mut state, Transaction { revision, steps: vec![Step::ReplaceText { path: vec![0,0], from, to, insert: insert.into() }], selection: None, kind: EditKind::Command, timestamp_ms: index as u64 })
            }
        };
        if result.is_err() {
            assert_eq!(export_snapshot(&state).unwrap(), before);
            assert_eq!(history.undo_len(), before_undo);
            assert_eq!(history.redo_len(), before_redo);
        } else if op >= 2 && result.as_ref().is_ok_and(|applied| !applied.inverse.is_empty()) {
            let after = export_html(&state).unwrap().content;
            let after_selection = state.selection().clone();
            history.undo(&mut state).expect("committed transaction must undo");
            let restored = import_snapshot(Schema::basic(), &before, limits()).unwrap();
            assert_eq!(export_html(&state).unwrap().content, export_html(&restored).unwrap().content);
            assert_eq!(state.selection(), restored.selection());
            history.redo(&mut state).expect("undone transaction must redo");
            assert_eq!(export_html(&state).unwrap().content, after);
            assert_eq!(state.selection(), &after_selection);
        }
    }
}
