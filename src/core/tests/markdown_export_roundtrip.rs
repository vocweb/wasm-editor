use std::{collections::BTreeMap, rc::Rc};
use wasm_editor_core::{
    interchange::{export_markdown, import_html, import_markdown, ExportResult},
    limits::Limits,
    model::{AttributeValue, Attributes, Mark, Node},
    position::{Position, Selection},
    schema::{Role, Schema},
    transaction::State,
};
use wasm_editor_core::EditorError;

#[derive(Debug, PartialEq, Eq)]
enum Semantic {
    Text(String, Vec<Mark>),
    Branch(String, Attributes, Vec<Semantic>),
}

fn semantic(node: &Node) -> Semantic {
    if let Some(text) = node.text_buffer() {
        return Semantic::Text(text.to_text(), node.marks().to_vec());
    }
    let mut children = Vec::new();
    for child in node.children() {
        let child = semantic(child);
        if let Semantic::Text(text, marks) = &child
            && let Some(Semantic::Text(previous, previous_marks)) = children.last_mut()
            && previous_marks == marks {
            previous.push_str(text);
            continue;
        }
        children.push(child);
    }
    Semantic::Branch(node.kind().into(), node.attributes().clone(), children)
}

fn state(root: Rc<Node>, schema: Schema) -> State {
    let mut path = Vec::new();
    let mut node = &root;
    while node.text_buffer().is_none() && node.child_count() > 0 {
        path.push(0);
        node = node.child(0).unwrap();
    }
    let caret = Position { path, offset: 0 };
    State::new(root, Selection::Text { anchor: caret.clone(), head: caret }, schema, Limits::default()).unwrap()
}

fn roundtrip(input: &str) -> (ExportResult, State) {
    let schema = Schema::basic();
    let original = state(import_html(&schema, input, &Limits::default()).unwrap().root, schema);
    let output = export_markdown(&original).unwrap();
    let imported = import_markdown(original.schema(), &output.content, original.limits()).unwrap();
    assert_eq!(semantic(&imported.root), semantic(original.root()), "{}", output.content);
    (output, state(imported.root, original.schema().clone()))
}

#[test]
fn table_code_pipes_preserve_cell_grid_and_marks() {
    let (_, restored) = roundtrip("<table><tr><th><code>a|b</code></th><th>other</th></tr><tr><td>x</td><td>y</td></tr></table>");
    let table = restored.root().child(0).unwrap();
    assert_eq!(table.child_count(), 2);
    assert_eq!(table.child(0).unwrap().child_count(), 2);
    let code = table.child(0).unwrap().child(0).unwrap().child(0).unwrap().child(0).unwrap();
    assert_eq!(code.text_buffer().unwrap().to_text(), "a|b");
    assert_eq!(code.marks()[0].kind, "code");
}

#[test]
fn table_link_destination_and_title_pipes_preserve_attributes() {
    let (_, restored) = roundtrip("<table><tr><th><a href='/a|b' title='c|d'>label</a></th></tr></table>");
    let link = restored.root().child(0).unwrap().child(0).unwrap().child(0).unwrap().child(0).unwrap().child(0).unwrap();
    assert_eq!(link.marks()[0].attributes.get("href"), Some(&AttributeValue::Text("/a|b".into())));
    assert_eq!(link.marks()[0].attributes.get("title"), Some(&AttributeValue::Text("c|d".into())));
}

#[test]
fn punctuation_emphasis_preserves_intraword_marks() {
    for input in ["<p>a<em>!</em>b</p>", "<p>a<strong>!</strong>b</p>", "<p>a<em>!x</em>b</p>", "<p>a<em>x!</em>b</p>"] {
        roundtrip(input);
    }
}

#[test]
fn adjacent_different_mark_runs_preserve_boundaries() {
    for input in ["<p><em>a</em><strong>b</strong></p>", "<p><strong>a</strong><em>b</em></p>", "<p><em><strong>a</strong></em><em>b</em></p>"] {
        roundtrip(input);
    }
}

#[test]
fn leading_indentation_stays_a_paragraph() {
    let (_, restored) = roundtrip("<p>    indented text</p>");
    assert_eq!(restored.root().child(0).unwrap().kind(), "paragraph");
    assert_eq!(restored.root().child(0).unwrap().child(0).unwrap().text_buffer().unwrap().to_text(), "    indented text");
}

#[test]
fn paragraph_blank_lines_preserve_single_block() {
    let (_, restored) = roundtrip("<p>first\n\nsecond</p>");
    assert_eq!(restored.root().child_count(), 1);
    assert_eq!(restored.root().child(0).unwrap().child(0).unwrap().text_buffer().unwrap().to_text(), "first\n\nsecond");
}

#[test]
fn boundary_whitespace_and_empty_paragraphs_preserve_structure() {
    for input in ["<p> trailing </p>", "<p><em> spaced </em></p>", "<p>before</p><p></p><p>after</p>", "<h2>first\n\nsecond</h2>"] {
        roundtrip(input);
    }
}

#[test]
fn paragraph_blank_lines_preserve_nested_container_structure() {
    for input in ["<blockquote><p>first\n\nsecond</p><p>after</p></blockquote>", "<ul><li><p>first\n\nsecond</p></li><li><p>after</p></li></ul>"] {
        roundtrip(input);
    }
}

#[test]
fn ordinary_emphasis_merges_adjacent_equal_runs() {
    let (output, _) = roundtrip("<p><em>a</em><em>b</em> and <strong>bold</strong></p>");
    assert!(output.content.contains("*ab*"));
    assert!(output.content.contains("**bold**"));
}

#[test]
fn html_fallback_escapes_markup_and_linefeeds() {
    let (output, _) = roundtrip("<p>    &lt;script&gt;&amp;\n\n&lt;/script&gt;</p>");
    assert!(output.content.contains("&lt;script&gt;"));
    assert!(!output.content.contains("<script>"));
    assert!(output.content.contains("&#10;&#10;"));
}

fn mapped_schema(table: bool) -> Schema {
    let basic = Schema::basic();
    let names: &[&str] = if table { &["doc", "paragraph", "text", "table", "row", "cell", "header_cell"] } else { &["doc", "paragraph", "text", "code_block"] };
    let mut nodes: BTreeMap<_, _> = names.iter().map(|name| ((*name).into(), basic.node_spec(name).unwrap().clone())).collect();
    nodes.get_mut("doc").unwrap().children.remove(&Role::Title);
    nodes.get_mut("paragraph").unwrap().children.remove(&Role::Inline);
    nodes.get_mut("text").unwrap().marks.clear();
    if !table { nodes.get_mut("doc").unwrap().children.remove(&Role::Table); }
    if table { nodes.get_mut("table").unwrap().children.remove(&Role::Caption); }
    for spec in nodes.values_mut() {
        for (old, new) in [("language", "code_language"), ("rowspan", "row_span"), ("colspan", "column_span")] {
            if let Some(attribute) = spec.attributes.remove(old) {
                spec.attributes.insert(new.into(), attribute);
                let mapping = spec.html.attributes.remove(old).unwrap();
                spec.html.attributes.insert(new.into(), mapping);
            }
        }
    }
    Schema::new("doc".into(), nodes, BTreeMap::new()).unwrap()
}

#[test]
fn html_fallback_respects_encoded_linefeed_quota() {
    let schema = Schema::basic();
    let original = state(import_html(&schema, "<p>a\n\nb</p>", &Limits::default()).unwrap().root, schema);
    let limits = Limits { max_input_bytes: 12, ..Limits::default() };
    let bounded = State::new(original.root().clone(), original.selection().clone(), original.schema().clone(), limits).unwrap();
    assert_eq!(export_markdown(&bounded).unwrap_err(), EditorError::QuotaExceeded);
}

#[test]
fn declared_code_language_mapping_roundtrips() {
    let schema = mapped_schema(false);
    let original = state(import_html(&schema, "<pre data-language='rust'><code>let x = 1;\n</code></pre>", &Limits::default()).unwrap().root, schema);
    assert_eq!(original.root().child(0).unwrap().attributes().get("code_language"), Some(&AttributeValue::Text("rust".into())));
    let output = export_markdown(&original).unwrap();
    let restored = import_markdown(original.schema(), &output.content, original.limits()).unwrap();
    assert_eq!(semantic(&restored.root), semantic(original.root()));
}

#[test]
fn declared_table_spans_report_loss() {
    let schema = mapped_schema(true);
    let original = state(import_html(&schema, "<table><tr><th colspan='2'>merged</th></tr></table>", &Limits::default()).unwrap().root, schema);
    let output = export_markdown(&original).unwrap();
    assert!(output.diagnostics.iter().any(|diagnostic| diagnostic.code == "MARKDOWN_TABLE_SPAN_LOST"));
    let restored = import_markdown(original.schema(), &output.content, original.limits()).unwrap();
    let cell = restored.root.child(0).unwrap().child(0).unwrap().child(0).unwrap();
    assert_eq!(cell.child(0).unwrap().child(0).unwrap().text_buffer().unwrap().to_text(), "merged");
    assert!(!cell.attributes().contains_key("column_span"));
}
