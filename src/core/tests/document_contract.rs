use wasm_editor_core::{EditorError, history::History, interchange::{export_html, export_markdown, export_snapshot, import_html, import_markdown, import_snapshot}, limits::Limits, model::{AttributeValue, Attributes, Node}, position::{Position, Selection}, schema::Schema, transaction::{EditKind, State, Step, Transaction}};

const FOOTNOTES: &str = "<p>Body<span data-node-type='footnote_ref' id='ref-1' data-reference='note-1' data-footnote-number='1'></span> tail</p><section id='note-1' data-reference='ref-1' data-footnote-number='1'><p>Note &amp; detail</p></section>";
fn state(html: &str) -> State {
    let schema = Schema::basic(); let root = import_html(&schema, html, &Limits::default()).unwrap().root;
    let point = Position {path:vec![0,0],offset:0};
    State::new(root, Selection::Text {anchor:point.clone(),head:point}, schema, Limits::default()).unwrap()
}
fn transaction(state: &State, steps: Vec<Step>) -> Transaction { Transaction {revision:state.revision(),steps,selection:None,kind:EditKind::Command,timestamp_ms:0} }

#[test]
fn title_toc_and_reciprocal_footnotes_roundtrip_html_snapshot_and_markdown() {
    let html = format!("<h1 data-node-type='document_title' id='title'>Tài liệu</h1><nav><ol><li><p><a href='#chapter'>Chapter</a></p><ol><li><p><a href='#sub'>Sub</a></p></li></ol></li></ol></nav><h2 id='chapter'>Chapter</h2><h3 id='sub'>Sub</h3>{FOOTNOTES}");
    let current = state(&html); let output = export_html(&current).unwrap().content;
    assert!(output.contains("data-node-type=\"document_title\"")); assert!(output.contains("<nav>"));
    assert!(output.contains("<sup><a href=\"#note-1\">1</a></sup>")); assert!(output.contains("href=\"#ref-1\" data-footnote-backlink=\"true\""));
    assert_eq!(export_html(&state(&output)).unwrap().content, output);
    let snapshot = export_snapshot(&current).unwrap(); let restored = import_snapshot(Schema::basic(), &snapshot, Limits::default()).unwrap();
    assert_eq!(export_html(&restored).unwrap().content, output); assert_eq!(current.root().metrics().html_bytes, output.len() as u64);
    let notes = state(FOOTNOTES); let markdown = export_markdown(&notes).unwrap().content;
    let restored = import_markdown(notes.schema(), &markdown, notes.limits()).unwrap(); assert_eq!(restored.root, *notes.root());
}

#[test]
fn orphan_and_forged_pair_transactions_fail_without_mutation_but_pair_delete_is_undoable() {
    let mut current = state(FOOTNOTES); let before = export_snapshot(&current).unwrap();
    let tx = transaction(&current, vec![Step::ReplaceChildren {path:vec![0],from:1,to:2,insert:vec![]}]);
    assert_eq!(current.apply(tx).unwrap_err(), EditorError::InvalidNode); assert_eq!(export_snapshot(&current).unwrap(), before);
    let mut attributes = current.root().at(&[0,1]).unwrap().attributes().clone(); attributes.insert("reference".into(), AttributeValue::Text("unrelated".into()));
    let tx = transaction(&current, vec![Step::SetAttributes {path:vec![0,1],attributes}]); assert!(current.apply(tx).is_err());
    let paragraph = Node::branch("paragraph", Attributes::new(), vec![Node::text("Body tail",vec![]).unwrap()]).unwrap();
    let tx = transaction(&current, vec![Step::ReplaceChildren {path:vec![],from:0,to:2,insert:vec![paragraph]}]);
    let mut history = History::new(); history.apply(&mut current,tx).unwrap(); assert!(!export_html(&current).unwrap().content.contains("footnote"));
    history.undo(&mut current).unwrap(); assert_eq!(export_html(&current).unwrap().content, export_html(&state(FOOTNOTES)).unwrap().content);
    history.redo(&mut current).unwrap(); assert_eq!(export_html(&current).unwrap().content, "<p>Body tail</p>");
}

#[test]
fn designated_title_must_be_first_root_child_and_schema_remains_finite() {
    let schema = Schema::basic(); let config = serde_json::to_string(&schema).unwrap(); assert!(Schema::from_json_config(&config).is_ok());
    assert!(import_html(&schema,"<p>Before</p><h1 data-node-type='document_title'>Late</h1>",&Limits::default()).is_err());
    assert!(import_html(&schema,"<blockquote><h1 data-node-type='document_title'>Nested</h1></blockquote>",&Limits::default()).is_err());
    assert!(import_html(&schema,&FOOTNOTES.replace("data-reference='ref-1'","data-reference='note-1'"),&Limits::default()).is_err());
    assert!(import_html(&schema,&FOOTNOTES.replacen("data-footnote-number='1'","data-footnote-number='2'",1),&Limits::default()).is_err());
    let ordinary = state("<h1>Ordinary heading</h1>"); assert_eq!(ordinary.root().child(0).unwrap().kind(),"heading1");
}

#[test]
fn page_break_and_mention_have_checked_roundtrip_and_escaped_fallback() {
    let current = state("<p>Hello <span data-node-type='mention' data-mention-id='person.1' data-mention-label='&lt;Admin&gt;&amp;'>untrusted<script>bad()</script></span></p><hr data-node-type='page_break' style='break-after:page'><hr>");
    let output = export_html(&current).unwrap().content;
    assert!(output.contains("@&lt;Admin&gt;&amp;")); assert!(!output.contains("untrusted")); assert!(!output.contains("<script>"));
    assert!(output.contains("data-node-type=\"page_break\"")); assert!(output.contains("break-after:page")); assert!(output.ends_with("<hr>"));
    assert_eq!(export_html(&state(&output)).unwrap().content, output);
    let restored = import_snapshot(Schema::basic(), &export_snapshot(&current).unwrap(), Limits::default()).unwrap(); assert_eq!(export_html(&restored).unwrap().content, output);
}
