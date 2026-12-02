use wasm_editor_core::{EditorError, history::History, interchange::{export_html, export_markdown, export_snapshot, import_html, import_markdown, import_snapshot}, limits::Limits, model::{AttributeValue, Attributes, Node}, position::{Position, Selection}, schema::Schema, transaction::{EditKind, State, Step, Transaction}};

fn state(html: &str) -> State {
    let schema = Schema::basic();
    let imported = import_html(&schema, html, &Limits::default()).unwrap();
    let point = Position { path: vec![0, 0], offset: 0 };
    State::new(imported.root, Selection::Text { anchor: point.clone(), head: point }, schema, Limits::default()).unwrap()
}
fn transaction(state: &State, steps: Vec<Step>) -> Transaction { Transaction { revision: state.revision(), steps, selection: None, kind: EditKind::Command, timestamp_ms: 0 } }
fn fill(state: &State, value: &str) -> Step {
    let mut attributes = state.root().at(&[0, 1]).unwrap().attributes().clone();
    attributes.insert("value".into(), AttributeValue::Text(value.into()));
    Step::SetAttributes { path: vec![0, 1], attributes }
}
const PROTECTED: &str = "<p data-protected='true'>Fixed <span data-node-type='merge_field' data-merge-key='person.name' data-fillable='true'></span> tail</p>";

#[test]
fn merge_fields_roundtrip_with_escaped_plain_values_and_missing_placeholder() {
    let current = state("<p>Dear <span data-node-type='merge_field' data-merge-key='person.name' data-merge-value='&lt;script&gt;&amp; {{not.code}}' data-fillable='true'>untrusted fallback<script>discarded</script></span><span data-node-type='merge_field' data-merge-key='missing'></span></p>");
    let html = export_html(&current).unwrap().content;
    assert!(html.contains("&lt;script&gt;&amp; {{not.code}}"));
    assert!(html.contains("{{missing}}"));
    assert!(!html.contains("untrusted fallback"));
    assert!(!html.contains("<script>"));
    assert_eq!(export_html(&state(&html)).unwrap().content, html);
    let restored = import_snapshot(Schema::basic(), &export_snapshot(&current).unwrap(), Limits::default()).unwrap();
    assert_eq!(export_html(&restored).unwrap().content, html);
    let markdown = export_markdown(&current).unwrap().content;
    let root = import_markdown(current.schema(), &markdown, current.limits()).unwrap().root;
    assert_eq!(root, *current.root());
}

#[test]
fn fill_changes_only_designated_value_with_one_undo_and_redo() {
    let mut current = state(PROTECTED); let before = export_html(&current).unwrap().content; let mut history = History::new();
    let step = fill(&current, "<b>An & Bình</b>");
    history.apply(&mut current, Transaction { revision: 0, steps: vec![step], selection: None, kind: EditKind::Command, timestamp_ms: 0 }).unwrap();
    let after = export_html(&current).unwrap().content;
    assert!(after.contains("&lt;b&gt;An &amp; Bình&lt;/b&gt;")); assert_eq!(history.undo_len(), 1);
    assert!(after.contains("Fixed ")); assert!(after.contains(" tail"));
    history.undo(&mut current).unwrap(); assert_eq!(export_html(&current).unwrap().content, before);
    history.redo(&mut current).unwrap(); assert_eq!(export_html(&current).unwrap().content, after);
    assert_eq!(current.root().metrics().html_bytes, after.len() as u64);
}

#[test]
fn protected_field_cannot_change_identity_flags_or_document_structure() {
    let mut current = state(PROTECTED); let before = export_snapshot(&current).unwrap();
    let original = current.root().at(&[0, 1]).unwrap().attributes().clone();
    for (key, value) in [("key", AttributeValue::Text("other".into())), ("fillable", AttributeValue::Bool(false)), ("protected", AttributeValue::Bool(false))] {
        let mut attributes = original.clone(); attributes.insert(key.into(), value);
        let tx = transaction(&current, vec![Step::SetAttributes { path: vec![0, 1], attributes }]);
        assert_eq!(current.apply(tx).unwrap_err(), EditorError::ReadOnly);
    }
    let mut removed_key = original; removed_key.remove("key");
    let tx = transaction(&current, vec![Step::SetAttributes { path: vec![0, 1], attributes: removed_key }]); assert_eq!(current.apply(tx).unwrap_err(), EditorError::ReadOnly);
    for step in [Step::ReplaceText { path: vec![0, 0], from: 0, to: 1, insert: "X".into() }, Step::ReplaceChildren { path: vec![], from: 0, to: 1, insert: vec![Node::branch("paragraph", Attributes::new(), vec![Node::text("changed", vec![]).unwrap()]).unwrap()] }] {
        let tx = transaction(&current, vec![step]); assert_eq!(current.apply(tx).unwrap_err(), EditorError::ReadOnly);
    }
    let allowed = fill(&current, "value");
    let tx = transaction(&current, vec![allowed, Step::ReplaceText { path: vec![0, 2], from: 0, to: 1, insert: "X".into() }]);
    assert_eq!(current.apply(tx).unwrap_err(), EditorError::ReadOnly);
    assert_eq!(export_snapshot(&current).unwrap(), before);
}

#[test]
fn global_readonly_invalid_values_and_nonfillable_fields_remain_closed() {
    let mut current = state(PROTECTED);
    let step = fill(&current, "value"); current.set_read_only(true);
    let tx = transaction(&current, vec![step]); assert_eq!(current.apply(tx).unwrap_err(), EditorError::ReadOnly);
    current.set_read_only(false);
    let step = fill(&current, "bad\0value"); let tx = transaction(&current, vec![step]); assert_eq!(current.apply(tx).unwrap_err(), EditorError::InvalidAttribute);
    for html in [PROTECTED.replace("data-fillable='true'", "data-fillable='false'"), PROTECTED.replace("data-fillable='true'", "data-fillable='true' data-protected='true'")] {
        let mut current = state(&html); let step = fill(&current, "value"); let tx = transaction(&current, vec![step]); assert_eq!(current.apply(tx).unwrap_err(), EditorError::ReadOnly);
    }
}

#[test]
fn root_language_direction_roundtrip_html_markdown_snapshot_and_history() {
    let mut current = state("<p>Tiếng Việt עברית</p>"); let before = export_html(&current).unwrap().content; let mut history = History::new();
    let attributes = Attributes::from([("lang".into(), AttributeValue::Text("vi".into())), ("dir".into(), AttributeValue::Text("rtl".into()))]);
    history.apply(&mut current, Transaction { revision: 0, steps: vec![Step::SetAttributes { path: vec![], attributes }], selection: None, kind: EditKind::Command, timestamp_ms: 0 }).unwrap();
    let html = export_html(&current).unwrap().content; assert!(html.starts_with("<div data-node-type=\"doc\"")); assert!(html.contains("dir=\"rtl\"")); assert!(html.contains("lang=\"vi\""));
    assert_eq!(export_html(&state(&html)).unwrap().content, html);
    let markdown = export_markdown(&current).unwrap().content; let imported = import_markdown(current.schema(), &markdown, current.limits()).unwrap(); assert_eq!(imported.root.attributes(), current.root().attributes());
    let restored = import_snapshot(Schema::basic(), &export_snapshot(&current).unwrap(), Limits::default()).unwrap(); assert_eq!(export_html(&restored).unwrap().content, html);
    assert_eq!(current.root().metrics().html_bytes, html.len() as u64);
    history.undo(&mut current).unwrap(); assert_eq!(export_html(&current).unwrap().content, before);
    history.redo(&mut current).unwrap(); assert_eq!(export_html(&current).unwrap().content, html);
    let filtered = state("<div data-node-type='doc' lang='vi' dir='bad' onclick='bad()' style='position:fixed'><p>Safe</p></div>");
    let output = export_html(&filtered).unwrap().content; assert!(output.contains("lang=\"vi\"")); assert!(!output.contains("onclick")); assert!(!output.contains("position")); assert!(!output.contains("dir="));
}
