use std::rc::Rc;
use wasm_editor_core::{error::EditorError, interchange::{export_html, export_markdown, export_snapshot, import_html, import_snapshot}, limits::Limits, model::{AttributeValue, Attributes, Node}, position::Selection, schema::Schema, transaction::{EditKind, State, Step, Transaction}};

fn state(html: &str) -> State {
    let schema = Schema::basic();
    let root = import_html(&schema, html, &Limits::default()).unwrap().root;
    let grid = schema.grid(root.child(0).unwrap(), &Limits::default()).unwrap();
    let head = [grid.len() as u32 - 1, grid[0].len() as u32 - 1];
    State::new(root, Selection::Cells { table: vec![0], anchor: [0, 0], head }, schema, Limits::default()).unwrap()
}

#[test]
fn caption_scope_and_finite_styles_survive_html_and_snapshot() {
    let first = state("<table align='center' role='table' style='width:320px;border-width:2px;border-style:solid;border-color:red;background-color:yellow'><caption><strong>Quarter</strong></caption><tr><th scope='col' style='height:80px;text-align:right;vertical-align:middle'>Name</th><td><ul><li>Item</li></ul><table><tr><td>Nested</td></tr></table></td></tr></table>");
    let html = export_html(&first).unwrap().content;
    for expected in ["<caption><strong>Quarter</strong></caption>", "scope=\"col\"", "align=\"center\"", "role=\"table\"", "width:320px", "border-width:2px", "text-align:right", "vertical-align:middle", "Nested", "<ul>"] { assert!(html.contains(expected), "{html}"); }
    assert_eq!(first.root().metrics().html_bytes, html.len() as u64);
    assert_eq!(export_html(&state(&html)).unwrap().content, html);
    assert!(first.root().child(0).unwrap().child(0).unwrap().child(0).unwrap().marks().iter().all(|mark| mark.kind != "background"));
    let snapshot = export_snapshot(&first).unwrap();
    let restored = import_snapshot(Schema::basic(), &snapshot, Limits::default()).unwrap();
    assert_eq!(export_html(&restored).unwrap().content, html);
    assert_eq!(restored.selection(), first.selection());
}

#[test]
fn caption_grid_origins_are_physical_but_selection_is_logical() {
    let current = state("<table><caption>Title</caption><tr><td rowspan='2'>A</td><td>B</td></tr><tr><td>C</td></tr></table>");
    let table = current.root().child(0).unwrap();
    assert_eq!(current.schema().grid(table, current.limits()).unwrap(), vec![vec![[1, 0], [1, 1]], vec![[1, 0], [2, 0]]]);
    assert!(current.schema().grid(table, &Limits { max_table_rows: 2, ..Limits::default() }).is_ok());
    assert!(current.validate_selection(&Selection::Cells { table: vec![0], anchor: [0, 0], head: [1, 1] }).is_ok());
    assert_eq!(current.validate_selection(&Selection::Cells { table: vec![0], anchor: [0, 0], head: [0, 1] }), Err(EditorError::InvalidPosition));
}

#[test]
fn direct_layout_and_invalid_table_changes_reject_atomically() {
    let mut current = state("<table><caption>Title</caption><tr><th scope='col'>A</th><td>B</td></tr></table>");
    let table = current.root().child(0).unwrap();
    let caption = table.child(0).unwrap().clone();
    let changes = vec![
        Step::SetAttributes { path: vec![0], attributes: Attributes::from([("role".into(), AttributeValue::Text("presentation".into()))]) },
        Step::SetAttributes { path: vec![0], attributes: Attributes::from([("width".into(), AttributeValue::Text("999px".into()))]) },
        Step::ReplaceChildren { path: vec![0], from: 2, to: 2, insert: vec![caption] },
        Step::SetAttributes { path: vec![0, 1, 0], attributes: Attributes::from([("rowspan".into(), AttributeValue::Integer(2))]) },
    ];
    for step in changes {
        let root = current.root().clone();
        let before = export_snapshot(&current).unwrap();
        assert!(current.apply(Transaction { revision: current.revision(), steps: vec![step], selection: None, kind: EditKind::Command, timestamp_ms: 0 }).is_err());
        assert!(Rc::ptr_eq(&root, current.root()));
        assert_eq!(export_snapshot(&current).unwrap(), before);
    }
    let layout = import_html(&Schema::basic(), "<table role='presentation'><caption>Keep</caption><tr><th scope='col'>A</th></tr></table>", &Limits::default()).unwrap();
    assert_eq!(layout.root.child(0).unwrap().kind(), "paragraph");
    assert_eq!(layout.root.child(1).unwrap().child(0).unwrap().child(0).unwrap().kind(), "cell");
    assert!(layout.diagnostics.iter().any(|note| note.code == "HTML_LAYOUT_CAPTION_MOVED"));
    let invalid = Node::branch("table", Attributes::from([("role".into(), AttributeValue::Text("presentation".into()))]), vec![Node::branch("row", Attributes::new(), vec![Node::branch("header_cell", Attributes::new(), vec![Node::branch("paragraph", Attributes::new(), vec![Node::text("H", vec![]).unwrap()]).unwrap()]).unwrap()]).unwrap()]).unwrap();
    assert!(Schema::basic().grid(&invalid, &Limits::default()).is_err());
}

#[test]
fn markdown_reports_caption_layout_and_style_loss_without_mutating_state() {
    for html in ["<table style='width:320px'><caption>Keep title</caption><tr><th scope='col'>A</th><td>B</td></tr></table>", "<table role='presentation' style='background-color:yellow'><tr><td>A</td><td>B</td></tr></table>"] {
        let current = state(html);
        let before = export_snapshot(&current).unwrap();
        let output = export_markdown(&current).unwrap();
        assert!(output.content.contains("A"));
        assert!(output.diagnostics.iter().any(|note| note.code == "MARKDOWN_ATTRIBUTES_LOST"));
        if html.contains("caption") { assert!(output.content.contains("Keep title")); assert!(output.diagnostics.iter().any(|note| note.code == "MARKDOWN_TABLE_CAPTION_LOST")); }
        else { assert!(output.diagnostics.iter().any(|note| note.code == "MARKDOWN_TABLE_LAYOUT_LOST")); }
        assert_eq!(export_snapshot(&current).unwrap(), before);
    }
}
