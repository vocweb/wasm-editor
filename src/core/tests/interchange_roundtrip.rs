use std::rc::Rc;
use wasm_editor_core::{EditorError, limits::Limits, model::{Attributes, Node}, position::{Position, Selection}, schema::Schema, transaction::{EditKind, State, Step, Transaction}};
use wasm_editor_core::interchange::{import_html, export_html, import_markdown, export_markdown, export_snapshot, import_snapshot};
fn state(html: &str, limits: Limits) -> State { let schema=Schema::basic(); let root=import_html(&schema,html,&limits).unwrap().root; let mut path=vec![]; let mut node=&root; while node.text_buffer().is_none() && node.child_count()!=0 {path.push(0); node=node.child(0).unwrap();} let p=Position {path,offset:0}; State::new(root,Selection::Text {anchor:p.clone(),head:p},schema,limits).unwrap() }
fn edit(state: &mut State, insert: &str) -> Result<(),EditorError> { state.apply(Transaction {revision:state.revision(),steps:vec![Step::ReplaceText {path:vec![0,0],from:0,to:0,insert:insert.into()}],selection:None,kind:EditKind::Typing,timestamp_ms:0}).map(|_|()) }
#[test]
fn html_semantic_roundtrip_preserves_unicode_marks_lists_tables_and_code() {
    let input="<h2 lang=vi>Tiếng Việt 😀</h2><p><strong>B</strong><em>I</em><a href='/page?a=1&amp;b=2'>link</a><br><img src='/image.png' alt='x'></p><ol start=3><li><p>one</p><ul><li><p>two</p></li></ul></li></ol><table><tr><th>H</th><td><p>C</p></td></tr></table><pre><code>\n&lt;x&gt;\n  y</code></pre>";
    let first=state(input,Limits::default()); let html=export_html(&first).unwrap().content; let second=state(&html,Limits::default()); assert_eq!(export_html(&second).unwrap().content,html); assert!(html.contains("Tiếng Việt 😀")); assert!(html.contains("start=\"3\"")); assert!(html.contains("&lt;x&gt;"));
}
#[test]
fn markdown_extensions_and_combined_raw_html_use_same_pipeline() {
    let schema=Schema::basic(); let md="# title\n\n- [x] done\n- [ ] open\n\n~~gone~~ and **bold**\n\n| H | B |\n| - | - |\n| A | C |\n\n<strong>safe<script>bad</script>end</strong>";
    let imported=import_markdown(&schema,md,&Limits::default()).unwrap(); assert!(!imported.diagnostics.is_empty());
    let p=Position {path:vec![0,0],offset:0}; let state=State::new(imported.root,Selection::Text {anchor:p.clone(),head:p},schema,Limits::default()).unwrap();
    let output=export_markdown(&state).unwrap().content; assert!(output.contains("[x]")); assert!(output.contains("[ ]")); assert!(output.contains("~~gone~~")); assert!(output.contains("| H | B |")); assert!(!output.contains("bad")); assert!(output.contains("safe"));
}
#[test]
fn snapshot_preserves_revision_selection_and_depth_sixty_four() {
    let mut node=Node::branch("paragraph",Attributes::new(),vec![Node::text("deep 😀",vec![]).unwrap()]).unwrap();
    for _ in 0..62 {node=Node::branch("blockquote",Attributes::new(),vec![node]).unwrap();}
    let root=Node::branch("doc",Attributes::new(),vec![node]).unwrap(); let p=Position {path:vec![0;64],offset:0}; let first=State::new(root,Selection::Text {anchor:p.clone(),head:p},Schema::basic(),Limits::default()).unwrap();
    let json=export_snapshot(&first).unwrap(); let second=import_snapshot(Schema::basic(),&json,Limits::default()).unwrap(); assert_eq!(export_snapshot(&second).unwrap(),json); assert_eq!(second.root().metrics().depth,64);
    let mut revised=state("<p>x</p>",Limits::default()); edit(&mut revised,"&").unwrap(); let json=export_snapshot(&revised).unwrap(); let restored=import_snapshot(Schema::basic(),&json,Limits::default()).unwrap(); assert_eq!(restored.revision(),1); assert_eq!(restored.selection(),revised.selection());
}
#[test]
fn cached_sizes_are_exact_after_text_marks_attributes_and_structure() {
    let mut state=state("<p>&amp;&lt;&gt;\"\n😀</p><p>untouched</p>",Limits::default()); let sibling=state.root().child(1).unwrap().clone();
    for insert in ["&", "\"\\\n\t", "😀"] {edit(&mut state,insert).unwrap(); let html=export_html(&state).unwrap().content; let snapshot=export_snapshot(&state).unwrap(); assert_eq!(state.root().metrics().html_bytes,html.len() as u64); assert_eq!(state.snapshot_bytes().unwrap(),snapshot.len() as u64); assert!(Rc::ptr_eq(&sibling,state.root().child(1).unwrap()));}
}
#[test]
fn accumulated_escape_and_snapshot_overhead_reject_before_atomic_commit() {
    let limits=Limits {max_input_bytes:16,..Limits::default()}; let mut current=state("<p>x</p>",limits); edit(&mut current,"&").unwrap(); let root=current.root().clone(); let selection=current.selection().clone(); let revision=current.revision(); assert_eq!(edit(&mut current,"&"),Err(EditorError::QuotaExceeded)); assert!(Rc::ptr_eq(&root,current.root())); assert_eq!(&selection,current.selection()); assert_eq!(revision,current.revision());
    let initial=state("<p>x</p>",Limits::default()); let bytes=export_snapshot(&initial).unwrap().len(); let limits=Limits {max_snapshot_bytes:bytes,..Limits::default()}; let mut state=import_snapshot(Schema::basic(),&export_snapshot(&initial).unwrap(),limits).unwrap(); assert_eq!(edit(&mut state,"x"),Err(EditorError::QuotaExceeded));
}
#[test]
fn canonical_sizes_follow_attribute_mark_and_child_count_digit_changes() {
    use wasm_editor_core::model::{AttributeValue,Mark};
    let mut current=state("<p>x</p>",Limits::default());
    for step in [Step::SetMarks {path:vec![0,0],marks:vec![Mark::new("strong",Attributes::new())]},Step::SetAttributes {path:vec![0],attributes:Attributes::from([("id".into(),AttributeValue::Text("anchor".into()))])},Step::ReplaceChildren {path:vec![],from:1,to:1,insert:(0..9).map(|_|Node::branch("paragraph",Attributes::new(),vec![Node::text("a\"&\r",vec![]).unwrap()]).unwrap()).collect()}] {
        current.apply(Transaction {revision:current.revision(),steps:vec![step],selection:None,kind:EditKind::Command,timestamp_ms:0}).unwrap();
        assert_eq!(current.root().metrics().html_bytes,export_html(&current).unwrap().content.len() as u64);
        assert_eq!(current.snapshot_bytes().unwrap(),export_snapshot(&current).unwrap().len() as u64);
    }
    let html=export_html(&current).unwrap().content;let root=import_html(current.schema(),&html,current.limits()).unwrap().root;assert_eq!(root.child_count(),10);
}
#[test]
fn markdown_loss_diagnostics_do_not_change_the_original_state() {
    let current=state("<p style='text-align:center'><u>styled</u><span style='color:red'>red</span></p><table><tr><td colspan=2>merged</td></tr></table>",Limits::default());let before=export_snapshot(&current).unwrap();let output=export_markdown(&current).unwrap();
    assert!(output.content.contains("styled"));assert!(output.content.contains("merged"));assert!(output.diagnostics.iter().any(|diagnostic|diagnostic.code=="MARKDOWN_TABLE_SPAN_LOST"));assert!(output.diagnostics.iter().any(|diagnostic|diagnostic.code=="MARKDOWN_MARK_LOST"));assert_eq!(export_snapshot(&current).unwrap(),before);
}
#[test]
fn empty_and_atomic_html_keep_a_valid_caret_and_mark_runs_stay_separate() {
    for html in ["","<hr>","<img src='/a.png' alt='image'>"] {
        let current=state(html,Limits::default());current.validate_selection(current.selection()).unwrap();
        let output=export_html(&current).unwrap().content;assert_eq!(export_html(&state(&output,Limits::default())).unwrap().content,output);
    }
    let current=state("<p>a<strong>\u{301}</strong>👩‍💻</p>",Limits::default());let paragraph=current.root().child(0).unwrap();assert_eq!(paragraph.child_count(),3);assert_eq!(paragraph.child(1).unwrap().marks()[0].kind,"strong");
}
#[test]
fn markdown_adjacent_identical_emphasis_leaves_are_not_ambiguous() {
    let mut current=state("<p><em>a</em><em>b</em></p>",Limits::default());
    let output=export_markdown(&current).unwrap().content;assert!(output.contains("*ab*"));
    let imported=import_markdown(current.schema(),&output,current.limits()).unwrap();
    current.apply(Transaction {revision:0,steps:vec![Step::ReplaceChildren {path:vec![],from:0,to:1,insert:imported.root.children().cloned().collect()}],selection:None,kind:EditKind::Import,timestamp_ms:0}).unwrap();
    assert_eq!(current.root().child(0).unwrap().child(0).unwrap().marks()[0].kind,"em");
}
#[test]
fn sixty_four_applied_marks_reload_with_tiny_model_limits_and_sixty_five_reject() {
    use std::collections::BTreeMap;
    use wasm_editor_core::{model::Mark,policy::{HtmlRule,HtmlTag},schema::{MarkSpec,Role}};
    let basic=Schema::basic();let mut doc=basic.node_spec("doc").unwrap().clone();doc.children.remove(&Role::Table);doc.children.remove(&Role::Title);
    let mut paragraph=basic.node_spec("paragraph").unwrap().clone();paragraph.children.remove(&Role::Inline);let mut text=basic.node_spec("text").unwrap().clone();
    let declarations:BTreeMap<String,MarkSpec>=(0..65).map(|index|(format!("mark{index}"),MarkSpec {attributes:BTreeMap::new(),html:HtmlRule::new(HtmlTag::Strong)})).collect();
    text.marks=declarations.keys().cloned().collect();
    let schema=Schema::new("doc".into(),BTreeMap::from([("doc".into(),doc),("paragraph".into(),paragraph),("text".into(),text)]),declarations).unwrap();
    let marks:Vec<Mark>=(0..64).map(|index|Mark::new(format!("mark{index}"),Attributes::new())).collect();
    let root=Node::branch("doc",Attributes::new(),vec![Node::branch("paragraph",Attributes::new(),vec![Node::text("x",marks).unwrap()]).unwrap()]).unwrap();
    let p=Position {path:vec![0,0],offset:0};let limits=Limits {max_nodes:3,max_depth:2,..Limits::default()};let mut current=State::new(root,Selection::Text {anchor:p.clone(),head:p},schema.clone(),limits.clone()).unwrap();
    let html=export_html(&current).unwrap().content;let imported=import_html(&schema,&html,&limits).unwrap();assert_eq!(imported.root.child(0).unwrap().child(0).unwrap().marks().len(),64);
    let before=current.root().clone();let marks=(0..65).map(|index|Mark::new(format!("mark{index}"),Attributes::new())).collect();
    assert_eq!(current.apply(Transaction {revision:0,steps:vec![Step::SetMarks {path:vec![0,0],marks}],selection:None,kind:EditKind::Command,timestamp_ms:0}).unwrap_err(),EditorError::QuotaExceeded);assert!(Rc::ptr_eq(&before,current.root()));
}

#[test]
fn formatting_and_list_attributes_roundtrip_without_accepting_arbitrary_styles() {
    let input="<p data-style='lead' style='margin-left:80px;line-height:1.5'>Lead</p><ol start='4' reversed data-multilevel='true' style='list-style-type:lower-roman'><li data-checked='false'><p>Task</p></li></ol>";
    let first=state(input,Limits::default());
    let html=export_html(&first).unwrap().content;
    assert!(html.contains("data-style=\"lead\""));
    assert!(html.contains("margin-left:80px"));
    assert!(html.contains("list-style-type:lower-roman"));
    assert!(html.contains("data-multilevel=\"true\""));
    assert!(html.contains("data-checked=\"false\""));
    assert_eq!(export_html(&state(&html,Limits::default())).unwrap().content,html);
    let filtered=export_html(&state("<p data-style='arbitrary' style='margin-left:999px;position:fixed'>safe</p>",Limits::default())).unwrap().content;
    assert_eq!(filtered,"<p>safe</p>");
}
