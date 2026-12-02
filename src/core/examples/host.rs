use wasm_editor_core::error::Result;
use wasm_editor_core::history::History;
use wasm_editor_core::interchange::{export_html, export_snapshot, import_html};
use wasm_editor_core::limits::Limits;
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::schema::Schema;
use wasm_editor_core::transaction::{EditKind, State, Step, Transaction};

fn main() -> Result<()> {
    let schema = Schema::basic();
    let limits = Limits::default();
    let imported = import_html(&schema, "<p>Native host</p>", &limits)?;
    let caret = Position { path: vec![0, 0], offset: 11 };
    let selection = Selection::Text { anchor: caret.clone(), head: caret };
    let mut state = State::new(imported.root, selection, schema, limits)?;
    let mut history = History::new();
    let transaction = Transaction {
        revision: state.revision(),
        kind: EditKind::Command,
        timestamp_ms: 0,
        selection: None,
        steps: vec![Step::ReplaceText { path: vec![0, 0], from: 11, to: 11, insert: " works".into() }],
    };
    history.apply(&mut state, transaction)?;
    println!("{}", export_html(&state)?.content);
    println!("{}", export_snapshot(&state)?);
    history.undo(&mut state)?;
    println!("{}", export_html(&state)?.content);
    Ok(())
}
