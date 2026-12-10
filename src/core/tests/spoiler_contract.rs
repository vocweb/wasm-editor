use wasm_editor_core::{
    EditorError,
    interchange::{export_html, export_markdown, export_snapshot, import_html, import_markdown, import_snapshot},
    limits::Limits,
    position::{Position, Selection},
    publication::normalize,
    schema::Schema,
    transaction::State,
};

const COMPLEX: &str = "<details><summary>Category content</summary><h3>Category</h3><p>Long <strong>content</strong> <span style='color:red;font-family:serif'>line 1</span>.</p><p><img src='a.png' alt='A'></p><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table><figure data-node-type='media' data-media-type='video' data-media-src='clip.mp4'></figure></details>";

fn state_at(html: &str, path: Vec<u32>) -> State {
    let schema = Schema::basic();
    let root = import_html(&schema, html, &Limits::default()).unwrap().root;
    let point = Position { path, offset: 0 };
    State::new(root, Selection::Text { anchor: point.clone(), head: point }, schema, Limits::default()).unwrap()
}

fn output(html: &str, path: Vec<u32>) -> String {
    export_html(&state_at(html, path)).unwrap().content
}

#[test]
fn spoiler_roundtrips_html_snapshot_and_markdown_with_full_formatting() {
    let schema = Schema::basic();
    let first = output(COMPLEX, vec![0, 2, 0]);
    assert!(first.contains("<details><summary>Category content</summary>"));
    assert!(first.contains("<h3>Category</h3>"));
    assert!(first.contains("<strong>content</strong>"));
    assert!(first.contains("<img alt=\"A\" src=\"a.png\">"));
    assert!(first.contains("<table>"));
    assert!(first.contains("data-media-type=\"video\""));
    assert!(first.contains("data-media-src=\"clip.mp4\""));
    let restored = import_html(&schema, &first, &Limits::default()).unwrap();
    assert!(restored.diagnostics.is_empty());
    let second = export_html(&State::new(restored.root, Selection::Text { anchor: Position { path: vec![0, 2, 0], offset: 0 }, head: Position { path: vec![0, 2, 0], offset: 0 } }, schema.clone(), Limits::default()).unwrap()).unwrap().content;
    assert_eq!(second, first);

    let snapshot = export_snapshot(&state_at(COMPLEX, vec![0, 2, 0])).unwrap();
    let from_snapshot = import_snapshot(Schema::basic(), &snapshot, Limits::default()).unwrap();
    assert_eq!(export_html(&from_snapshot).unwrap().content, first);

    let markdown = export_markdown(&state_at(COMPLEX, vec![0, 2, 0])).unwrap();
    assert!(markdown.content.contains("<details>"));
    assert!(markdown.content.contains("<summary>Category content</summary>"));
    let from_markdown = import_markdown(&schema, &markdown.content, &Limits::default()).unwrap();
    let markdown_state = State::new(from_markdown.root, Selection::Text { anchor: Position { path: vec![0, 2, 0], offset: 0 }, head: Position { path: vec![0, 2, 0], offset: 0 } }, schema, Limits::default()).unwrap();
    assert_eq!(export_html(&markdown_state).unwrap().content, first);
}

#[test]
fn missing_summary_is_added_and_the_document_stays_editable() {
    let schema = Schema::basic();
    let imported = import_html(&schema, "<details><p>Body</p></details>", &Limits::default()).unwrap();
    assert!(imported.diagnostics.iter().any(|diagnostic| diagnostic.code == "HTML_SUMMARY_ADDED"));
    let rendered = output("<details><p>Body</p></details>", vec![0, 1, 0]);
    assert_eq!(rendered, "<details><summary>Details</summary><p>Body</p></details>");
}

#[test]
fn misplaced_summary_is_moved_and_extra_summaries_become_paragraphs() {
    let schema = Schema::basic();
    let moved = import_html(&schema, "<details><p>Body</p><summary>Title</summary></details>", &Limits::default()).unwrap();
    assert!(moved.diagnostics.iter().any(|diagnostic| diagnostic.code == "HTML_SUMMARY_MOVED"));
    assert_eq!(output("<details><p>Body</p><summary>Title</summary></details>", vec![0, 1, 0]), "<details><summary>Title</summary><p>Body</p></details>");

    let extra = import_html(&schema, "<details><summary>A</summary><summary>B</summary></details>", &Limits::default()).unwrap();
    assert!(extra.diagnostics.iter().any(|diagnostic| diagnostic.code == "HTML_SUMMARY_REMOVED"));
    assert_eq!(output("<details><summary>A</summary><summary>B</summary></details>", vec![0, 1, 0]), "<details><summary>A</summary><p>B</p></details>");
}

#[test]
fn orphan_summary_and_schema_without_summary_child_are_rejected() {
    let schema = Schema::basic();
    assert!(import_html(&schema, "<summary>Orphan</summary>", &Limits::default()).is_err());
    let mut config = serde_json::to_value(&schema).unwrap();
    config["nodes"]["spoiler"]["children"] = serde_json::json!(["block"]);
    assert!(matches!(Schema::from_json_config(&config.to_string()), Err(EditorError::InvalidSchema)));
    assert!(Schema::from_json_config(&serde_json::to_string(&schema).unwrap()).is_ok());
}

#[test]
fn published_spoiler_is_canonical_idempotent_and_reimportable() {
    let schema = Schema::basic();
    let published = "<div class=\"wasme-content\" data-node-type=\"doc\"><details data-node-type=\"spoiler\"><summary data-node-type=\"spoiler_title\">Title</summary><p data-node-type=\"paragraph\"><span>Body</span></p></details></div>";
    let first = normalize(&schema, published, &Limits::default()).unwrap();
    assert!(first.contains("<details"));
    assert!(first.contains("<summary"));
    assert_eq!(normalize(&schema, &first, &Limits::default()).unwrap(), first);
    let imported = import_html(&schema, &first, &Limits::default()).unwrap();
    assert_eq!(imported.root.child(0).unwrap().kind(), "spoiler");
}
