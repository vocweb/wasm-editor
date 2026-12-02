use std::rc::Rc;
use wasm_editor_core::{EditorError, history::History, interchange::{export_snapshot, import_html, import_snapshot}, limits::Limits, position::{Position, Selection}, schema::Schema, transaction::{EditKind, State, Step, Transaction}};

fn initial() -> State {
    let schema = Schema::basic();
    let root = import_html(&schema, "<p>xx</p>", &Limits::default()).unwrap().root;
    let anchor = Position { path: vec![0, 0], offset: 0 };
    State::new(root, Selection::Text { head: anchor.clone(), anchor }, schema, Limits::default()).unwrap()
}
fn selection_changes(state: &mut State, history: &mut History) {
    for _ in 0..8 {
        let transaction = Transaction { revision: state.revision(), steps: vec![], selection: Some(state.selection().clone()), kind: EditKind::Command, timestamp_ms: 0 };
        history.apply(state, transaction).unwrap();
    }
}
fn deletion(state: &State) -> Transaction {
    Transaction { revision: state.revision(), steps: vec![Step::ReplaceText { path: vec![0, 0], from: 1, to: 2, insert: String::new() }], selection: None, kind: EditKind::Command, timestamp_ms: 1 }
}
#[test]
fn history_rejects_edit_if_revision_growth_would_make_undo_exceed_snapshot_quota() {
    let snapshot = export_snapshot(&initial()).unwrap();
    let mut state = import_snapshot(Schema::basic(), &snapshot, Limits { max_snapshot_bytes: snapshot.len(), ..Limits::default() }).unwrap();
    let mut history = History::new();
    selection_changes(&mut state, &mut history);
    let before = export_snapshot(&state).unwrap();
    let root = state.root().clone();
    let transaction = deletion(&state);
    assert_eq!(history.apply(&mut state, transaction).unwrap_err(), EditorError::QuotaExceeded);
    assert!(Rc::ptr_eq(state.root(), &root));
    assert_eq!(export_snapshot(&state).unwrap(), before);
    assert_eq!(history.undo_len(), 0);
    assert_eq!(history.redo_len(), 0);
}
#[test]
fn reserved_revision_digits_keep_undo_and_redo_replayable_across_nine_to_ten() {
    let snapshot = export_snapshot(&initial()).unwrap();
    let mut state = import_snapshot(Schema::basic(), &snapshot, Limits { max_snapshot_bytes: snapshot.len() + 15, ..Limits::default() }).unwrap();
    let mut history = History::new();
    selection_changes(&mut state, &mut history);
    let transaction = deletion(&state);
    history.apply(&mut state, transaction).unwrap();
    assert_eq!(state.revision(), 9);
    history.undo(&mut state).unwrap();
    assert_eq!(state.revision(), 10);
    assert_eq!(state.root().at(&[0, 0]).unwrap().text_buffer().unwrap().to_text(), "xx");
    history.redo(&mut state).unwrap();
    assert_eq!(state.root().at(&[0, 0]).unwrap().text_buffer().unwrap().to_text(), "x");
    assert!(state.snapshot_bytes().unwrap() <= state.limits().max_snapshot_bytes as u64);
}
#[test]
fn snapshot_mark_quota_rejects_before_reading_a_late_malformed_payload() {
    let mark = r#"{"kind":"strong","attributes":{}}"#;
    let input = format!(r#"{{"version":1,"revision":0,"selection":{{"type":"text","anchor":{{"path":[0,0],"offset":0}},"head":{{"path":[0,0],"offset":0}}}},"document":[{{"kind":"doc","attributes":{{}},"marks":[],"text":null,"children":1}},{{"kind":"paragraph","attributes":{{}},"marks":[],"text":null,"children":1}},{{"kind":"text","attributes":{{}},"marks":[{},"unterminated"#, vec![mark; 65].join(","));
    assert_eq!(import_snapshot(Schema::basic(), &input, Limits { max_nodes: 3, ..Limits::default() }).unwrap_err(), EditorError::QuotaExceeded);
}
#[test]
fn attribute_containers_are_rejected_without_deserializing_their_contents() {
    for malformed in ["[\"unterminated", "{\"key\":\"unterminated"] {
        let error = serde_json::from_str::<wasm_editor_core::model::AttributeValue>(malformed).unwrap_err();
        assert!(error.is_data());
    }
    assert_eq!(serde_json::from_str::<wasm_editor_core::model::AttributeValue>("42").unwrap(), wasm_editor_core::model::AttributeValue::Integer(42));
    assert_eq!(serde_json::from_str::<wasm_editor_core::model::AttributeValue>("\"valid\"").unwrap(), wasm_editor_core::model::AttributeValue::Text("valid".into()));
}
