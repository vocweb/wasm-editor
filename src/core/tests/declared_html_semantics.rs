use std::{collections::BTreeMap, rc::Rc};
use wasm_editor_core::{
    EditorError,
    interchange::{export_html, import_html},
    limits::Limits,
    model::{AttributeValue, Attributes, Node},
    policy::HtmlAttribute,
    position::{Position, Selection},
    schema::{AttributeDomain, AttributeSpec, MarkSpec, NodeSpec, Role, Schema},
    transaction::{EditKind, State, Step, Transaction},
};

fn declarations() -> BTreeMap<String, NodeSpec> {
    let basic = Schema::basic();
    let mut nodes: BTreeMap<String, NodeSpec> = ["doc", "paragraph", "text", "code_block", "table", "row", "cell", "header_cell"]
        .into_iter().map(|kind| (kind.into(), basic.node_spec(kind).unwrap().clone())).collect();
    nodes.get_mut("doc").unwrap().children.remove(&Role::Title);
    nodes.get_mut("paragraph").unwrap().children.remove(&Role::Inline);
    nodes.get_mut("text").unwrap().marks.clear();
    nodes.get_mut("table").unwrap().children.remove(&Role::Caption);
    for kind in ["cell", "header_cell"] {
        let spec = nodes.get_mut(kind).unwrap();
        for (old, key, mapping) in [("rowspan", "row_extent", HtmlAttribute::Rowspan), ("colspan", "column_extent", HtmlAttribute::Colspan)] {
            let attribute = spec.attributes.remove(old).unwrap();
            spec.html.attributes.remove(old);
            spec.attributes.insert(key.into(), attribute);
            spec.html.attributes.insert(key.into(), mapping);
        }
    }
    let code = nodes.get_mut("code_block").unwrap();
    let language = code.attributes.remove("language").unwrap();
    code.html.attributes.remove("language");
    code.attributes.insert("code_info".into(), language);
    code.html.attributes.insert("code_info".into(), HtmlAttribute::Language);
    nodes
}

fn schema() -> Schema {
    Schema::new("doc".into(), declarations(), BTreeMap::new()).unwrap()
}

fn cell(kind: &str, attributes: Attributes) -> Rc<Node> {
    let paragraph = Node::branch("paragraph", Attributes::new(), vec![Node::text("merged", vec![]).unwrap()]).unwrap();
    Node::branch(kind, attributes, vec![paragraph]).unwrap()
}

fn merged_table(kind: &str) -> Rc<Node> {
    let merged = cell(kind, Attributes::from([
        ("row_extent".into(), AttributeValue::Integer(2)),
        ("column_extent".into(), AttributeValue::Integer(2)),
    ]));
    Node::branch("table", Attributes::new(), vec![
        Node::branch("row", Attributes::new(), vec![merged]).unwrap(),
        Node::branch("row", Attributes::new(), vec![]).unwrap(),
    ]).unwrap()
}

#[test]
fn renamed_spans_build_the_declared_logical_grid() {
    let schema = schema();
    let expected = vec![vec![[0, 0], [0, 0]], vec![[0, 0], [0, 0]]];
    for kind in ["cell", "header_cell"] {
        assert_eq!(schema.grid(&merged_table(kind), &Limits::default()).unwrap(), expected);
    }
    let imported = import_html(&schema, "<table><tr><td rowspan=2 colspan=2>merged</td></tr><tr></tr></table>", &Limits::default()).unwrap();
    let table = imported.root.child(0).unwrap();
    assert_eq!(schema.grid(table, &Limits::default()).unwrap(), expected);
    let cell = table.at(&[0, 0]).unwrap();
    assert_eq!(cell.attributes().get("row_extent"), Some(&AttributeValue::Integer(2)));
    assert_eq!(cell.attributes().get("column_extent"), Some(&AttributeValue::Integer(2)));
    assert!(!cell.attributes().contains_key("rowspan"));
    assert!(!cell.attributes().contains_key("colspan"));
}

#[test]
fn renamed_spans_enforce_grid_quotas() {
    let schema = schema();
    let table = merged_table("cell");
    for limits in [
        Limits { max_table_rows: 1, ..Limits::default() },
        Limits { max_table_columns: 1, ..Limits::default() },
        Limits { max_table_cells: 3, ..Limits::default() },
    ] {
        assert_eq!(schema.grid(&table, &limits).unwrap_err(), EditorError::QuotaExceeded);
        let root = Node::branch("doc", Attributes::new(), vec![table.clone()]).unwrap();
        let selection = Selection::Cells { table: vec![0], anchor: [0, 0], head: [1, 1] };
        assert_eq!(State::new(root, selection, schema.clone(), limits).unwrap_err(), EditorError::QuotaExceeded);
    }
    let tall = cell("cell", Attributes::from([("row_extent".into(), AttributeValue::Integer(2))]));
    let table = Node::branch("table", Attributes::new(), vec![Node::branch("row", Attributes::new(), vec![tall]).unwrap()]).unwrap();
    assert_eq!(schema.grid(&table, &Limits::default()).unwrap_err(), EditorError::QuotaExceeded);
}

#[test]
fn missing_declared_spans_default_to_one() {
    let table = Node::branch("table", Attributes::new(), vec![
        Node::branch("row", Attributes::new(), vec![cell("cell", Attributes::new())]).unwrap(),
    ]).unwrap();
    assert_eq!(schema().grid(&table, &Limits::default()).unwrap(), vec![vec![[0, 0]]]);
    let mut nodes = declarations();
    let spec = nodes.get_mut("cell").unwrap();
    for key in ["row_extent", "column_extent"] {
        spec.attributes.remove(key);
        spec.html.attributes.remove(key);
    }
    let schema = Schema::new("doc".into(), nodes, BTreeMap::new()).unwrap();
    assert_eq!(schema.grid(&table, &Limits::default()).unwrap(), vec![vec![[0, 0]]]);
}

#[test]
fn renamed_spans_keep_cell_selection_merged_closed() {
    let root = Node::branch("doc", Attributes::new(), vec![merged_table("cell")]).unwrap();
    let closed = Selection::Cells { table: vec![0], anchor: [1, 1], head: [0, 0] };
    let mut state = State::new(root, closed.clone(), schema(), Limits::default()).unwrap();
    let before = state.root().clone();
    for (anchor, head) in [([0, 0], [0, 0]), ([0, 0], [0, 1]), ([0, 0], [1, 0]), ([1, 1], [1, 1])] {
        let partial = Selection::Cells { table: vec![0], anchor, head };
        assert_eq!(state.validate_selection(&partial), Err(EditorError::InvalidPosition));
        let transaction = Transaction { revision: 0, steps: vec![], selection: Some(partial), kind: EditKind::Command, timestamp_ms: 0 };
        assert_eq!(state.apply(transaction).unwrap_err(), EditorError::InvalidPosition);
        assert!(Rc::ptr_eq(&before, state.root()));
        assert_eq!(state.selection(), &closed);
        assert_eq!(state.revision(), 0);
    }
    assert!(state.validate_selection(&Selection::Cells { table: vec![0], anchor: [0, 0], head: [1, 1] }).is_ok());
}

#[test]
fn language_mapping_rejects_unsafe_registered_info() {
    let unsafe_values = ["", "rust code", "rust\tcode", "rust\ncode", "rust\rcode", "rust`", "```", "<html>", "a/b", "a\\b", "a\"b", "a'b", "a\0b", "a\u{7f}b", "日本語", "é", "a\u{a0}b"];
    for value in unsafe_values.into_iter().map(String::from).chain(std::iter::once("a".repeat(65))) {
        let mut nodes = declarations();
        nodes.get_mut("code_block").unwrap().attributes.get_mut("code_info").unwrap().domain = AttributeDomain::Enum { values: ["rust".into(), value.clone()].into() };
        assert!(matches!(Schema::new("doc".into(), nodes, BTreeMap::new()), Err(EditorError::InvalidSchema)), "accepted {value:?}");
    }
    for domain in [AttributeDomain::Enum { values: Default::default() }, AttributeDomain::Text { max_bytes: 64 }] {
        let mut nodes = declarations();
        nodes.get_mut("code_block").unwrap().attributes.get_mut("code_info").unwrap().domain = domain;
        assert!(matches!(Schema::new("doc".into(), nodes, BTreeMap::new()), Err(EditorError::InvalidSchema)));
    }
}

#[test]
fn language_mapping_accepts_the_bounded_ascii_info_grammar() {
    let mut nodes = declarations();
    let values = ["plaintext", "C++", "C#", "fsharp.net", "objective-c", "snake_case", "v1"]
        .into_iter().map(String::from).chain(std::iter::once("a".repeat(64))).collect();
    nodes.get_mut("code_block").unwrap().attributes.get_mut("code_info").unwrap().domain = AttributeDomain::Enum { values };
    assert!(Schema::new("doc".into(), nodes, BTreeMap::new()).is_ok());
}

#[test]
fn renamed_language_import_uses_the_declared_key_and_explicit_value() {
    let mut nodes = declarations();
    nodes.get_mut("code_block").unwrap().attributes.get_mut("code_info").unwrap().domain = AttributeDomain::Enum { values: ["plaintext".into(), "C++".into()].into() };
    let schema = Schema::new("doc".into(), nodes, BTreeMap::new()).unwrap();
    for (html, expected) in [
        ("<pre><code class='language-C++'>Tiếng Việt 😀</code></pre>", "C++"),
        ("<pre data-language='plaintext'><code class='language-C++'>Tiếng Việt 😀</code></pre>", "plaintext"),
    ] {
        let root = import_html(&schema, html, &Limits::default()).unwrap().root;
        let code = root.child(0).unwrap();
        assert_eq!(code.attributes().get("code_info"), Some(&AttributeValue::Text(expected.into())));
        assert!(!code.attributes().contains_key("language"));
        let position = Position { path: vec![0, 0], offset: 0 };
        let state = State::new(root, Selection::Text { anchor: position.clone(), head: position }, schema.clone(), Limits::default()).unwrap();
        let exported = export_html(&state).unwrap().content;
        assert!(exported.contains(&format!("data-language=\"{expected}\"")));
        let reloaded = import_html(&schema, &exported, &Limits::default()).unwrap().root;
        assert_eq!(reloaded.child(0).unwrap().attributes().get("code_info"), Some(&AttributeValue::Text(expected.into())));
    }
}

#[test]
fn html_nul_input_rejects_before_tokenizer_repair() {
    for html in ["\0", "<p>before\0after</p>", "<p title='a\0b'>safe</p>", "<!--\0--><p>safe</p>", "<script>\0</script><p>safe</p>", "<p\0>safe</p>"] {
        assert!(matches!(import_html(&Schema::basic(), html, &Limits::default()), Err(EditorError::InvalidEncoding)), "accepted {html:?}");
    }
    assert!(matches!(import_html(&Schema::basic(), "\0", &Limits { max_input_bytes: 0, ..Limits::default() }), Err(EditorError::InvalidEncoding)));
    assert_eq!(Node::text("before\0after", vec![]).unwrap_err(), EditorError::InvalidEncoding);
}

#[test]
fn html_import_preserves_legitimate_unicode() {
    let text = "Tiếng Việt 日本語 e\u{301} 😀 👩‍💻 \u{fffd}";
    let schema = Schema::basic();
    let root = import_html(&schema, &format!("<p>{text}</p>"), &Limits::default()).unwrap().root;
    assert_eq!(root.at(&[0, 0]).unwrap().text_buffer().unwrap().to_text(), text);
    let position = Position { path: vec![0, 0], offset: 0 };
    let state = State::new(root, Selection::Text { anchor: position.clone(), head: position }, schema.clone(), Limits::default()).unwrap();
    let html = export_html(&state).unwrap().content;
    assert!(html.contains(text));
    let reloaded = import_html(&schema, &html, &Limits::default()).unwrap().root;
    assert_eq!(reloaded.at(&[0, 0]).unwrap().text_buffer().unwrap().to_text(), text);
}

#[test]
fn protected_mapping_rejects_noncanonical_node_and_mark_keys() {
    let mut nodes = declarations();
    let paragraph = nodes.get_mut("paragraph").unwrap();
    let protected = paragraph.attributes.remove("protected").unwrap();
    paragraph.html.attributes.remove("protected");
    paragraph.attributes.insert("locked".into(), protected);
    paragraph.html.attributes.insert("locked".into(), HtmlAttribute::Protected);
    assert!(matches!(Schema::new("doc".into(), nodes, BTreeMap::new()), Err(EditorError::InvalidSchema)));

    let mut nodes = declarations();
    nodes.get_mut("text").unwrap().marks.insert("locked_mark".into());
    let mark = MarkSpec {
        attributes: BTreeMap::from([("locked".into(), AttributeSpec { required: false, domain: AttributeDomain::Bool })]),
        html: wasm_editor_core::policy::HtmlRule {
            tag: wasm_editor_core::policy::HtmlTag::Span,
            attributes: BTreeMap::from([("locked".into(), HtmlAttribute::Protected)]),
            styles: BTreeMap::new(),
        },
    };
    assert!(matches!(Schema::new("doc".into(), nodes, BTreeMap::from([("locked_mark".into(), mark)])), Err(EditorError::InvalidSchema)));
    assert!(Schema::new("doc".into(), declarations(), BTreeMap::new()).is_ok());
}

#[test]
fn atom_only_html_reload_preserves_transaction_state_with_same_node_quota() {
    let schema = Schema::basic();
    let limits = Limits { max_nodes: 3, ..Limits::default() };
    let root = import_html(&schema, "<p>x</p>", &limits).unwrap().root;
    let caret = Position { path: vec![0, 0], offset: 0 };
    let mut state = State::new(root, Selection::Text { anchor: caret.clone(), head: caret }, schema.clone(), limits.clone()).unwrap();
    let atom_caret = Position { path: vec![0], offset: 1 };
    let selection = Selection::Text { anchor: atom_caret.clone(), head: atom_caret };
    let atom = Node::branch("horizontal_rule", Attributes::new(), vec![]).unwrap();
    state.apply(Transaction {
        revision: 0,
        steps: vec![Step::ReplaceChildren { path: vec![], from: 0, to: 1, insert: vec![atom] }],
        selection: Some(selection.clone()),
        kind: EditKind::Command,
        timestamp_ms: 0,
    }).unwrap();
    assert_eq!(state.root().metrics().nodes, 2);
    let html = export_html(&state).unwrap().content;
    let imported = import_html(&schema, &html, &limits).unwrap();
    assert_eq!(imported.root.metrics().nodes, 2);
    assert_eq!(imported.root.child_count(), 1);
    assert_eq!(imported.root.child(0).unwrap().kind(), "horizontal_rule");
    let reloaded = State::new(imported.root, selection.clone(), schema, limits).unwrap();
    assert_eq!(reloaded.selection(), &selection);
    assert_eq!(export_html(&reloaded).unwrap().content, html);
}

#[test]
fn canonical_protected_marks_guard_text_and_ancestor_removal() {
    use wasm_editor_core::{model::Mark, policy::{HtmlRule, HtmlTag}, history::History};
    let mut nodes = declarations();
    nodes.get_mut("text").unwrap().marks.insert("lock".into());
    let marks = BTreeMap::from([("lock".into(), MarkSpec {
        attributes: BTreeMap::from([("protected".into(), AttributeSpec { required: true, domain: AttributeDomain::Bool })]),
        html: HtmlRule { tag: HtmlTag::Strong, attributes: BTreeMap::from([("protected".into(), HtmlAttribute::Protected)]), styles: BTreeMap::new() },
    })]);
    let schema = Schema::new("doc".into(), nodes, marks).unwrap();
    let root = import_html(&schema, "<p>a<strong data-protected=true>b</strong>c</p>", &Limits::default()).unwrap().root;
    let anchor = Position { path: vec![0, 0], offset: 0 };
    let mut state = State::new(root, Selection::Text { head: anchor.clone(), anchor: anchor.clone() }, schema.clone(), Limits::default()).unwrap();
    let before = state.root().clone();
    for step in [
        Step::ReplaceText { path: vec![0, 1], from: 0, to: 1, insert: "changed".into() },
        Step::ReplaceChildren { path: vec![], from: 0, to: 1, insert: vec![] },
    ] {
        let transaction = Transaction { revision: state.revision(), steps: vec![step], selection: None, kind: EditKind::Command, timestamp_ms: 0 };
        assert_eq!(state.apply(transaction).unwrap_err(), EditorError::ReadOnly);
        assert!(Rc::ptr_eq(&before, state.root()));
    }
    let root = import_html(&schema, "<p>open</p>", &Limits::default()).unwrap().root;
    let mut state = State::new(root, Selection::Text { head: anchor.clone(), anchor }, schema, Limits::default()).unwrap();
    let mut history = History::new();
    let transaction = Transaction { revision: 0, steps: vec![Step::SetMarks { path: vec![0, 0], marks: vec![Mark::new("lock", Attributes::from([("protected".into(), AttributeValue::Bool(true))]))] }], selection: None, kind: EditKind::Command, timestamp_ms: 0 };
    history.apply(&mut state, transaction).unwrap();
    assert!(state.root().at(&[0, 0]).unwrap().is_protected());
    history.undo(&mut state).unwrap();
    assert!(!state.root().at(&[0, 0]).unwrap().is_protected());
    history.redo(&mut state).unwrap();
    assert!(state.root().at(&[0, 0]).unwrap().is_protected());
}
