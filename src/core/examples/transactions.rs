use wasm_editor_core::error::{EditorError, Result};
use wasm_editor_core::history::History;
use wasm_editor_core::limits::Limits;
use wasm_editor_core::model::{Attributes, Node};
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::schema::Schema;
use wasm_editor_core::transaction::{EditKind, State, Step, Transaction};

fn content(state: &State) -> Result<String> {
    Ok(state.root().at(&[0, 0])?.text_buffer().ok_or(EditorError::InvalidNode)?.to_text())
}

fn main() -> Result<()> {
    let paragraph = Node::branch("paragraph", Attributes::new(), vec![Node::text("Xin chào", vec![])?])?;
    let document = Node::branch("doc", Attributes::new(), vec![paragraph])?;
    let caret = Position { path: vec![0, 0], offset: 8 };
    let selection = Selection::Text { anchor: caret.clone(), head: caret };
    let mut state = State::new(document, selection, Schema::basic(), Limits::default())?;
    let mut history = History::new();
    let transaction = Transaction {
        revision: state.revision(),
        steps: vec![Step::ReplaceText { path: vec![0, 0], from: 8, to: 8, insert: " 🌍".into() }],
        selection: None,
        kind: EditKind::Typing,
        timestamp_ms: 0,
    };
    history.apply(&mut state, transaction)?;
    println!("after edit: {}", content(&state)?);
    history.undo(&mut state)?;
    println!("after undo: {}", content(&state)?);
    history.redo(&mut state)?;
    println!("after redo: {}", content(&state)?);
    Ok(())
}
