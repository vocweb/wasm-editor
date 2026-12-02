use wasm_editor_core::{EditorError, limits::Limits, model::{AttributeValue, Attributes, Mark}, schema::Schema, transaction::{EditKind, State, Step, Transaction}, position::{Position, Selection}, policy::{Policy, UrlKind}};
use wasm_editor_core::interchange::{import_html, export_html, import_snapshot};
fn cleaned(input:&str)->String {let schema=Schema::basic(); let root=import_html(&schema,input,&Limits::default()).unwrap().root; let mut path=vec![]; let mut node=&root; while node.text_buffer().is_none() && node.child_count()!=0 {path.push(0);node=node.child(0).unwrap();} let p=Position {path,offset:0}; let state=State::new(root,Selection::Text {anchor:p.clone(),head:p},schema,Limits::default()).unwrap(); export_html(&state).unwrap().content}
#[test]
fn active_subtrees_namespaces_and_events_cannot_survive_output_reload() {
    for input in ["<p onclick=alert(1)>ok<script>secret</script>end</p>","<svg><a href='javascript:evil'>secret</a></svg><p>okend</p>","<math><mtext>secret</mtext></math><p>okend</p>","<template><p>secret</p></template><iframe srcdoc='bad'>secret</iframe><p>okend</p>","<object><p>secret</p></object><p>okend</p>"] {let html=cleaned(input); assert!(!html.contains("secret")); assert!(!html.contains("onclick")); assert!(!html.contains("javascript")); assert_eq!(cleaned(&html),html);}
}
#[test]
fn url_normalization_and_origin_allowlists_fail_closed() {
    let policy=Policy::default();
    for url in ["javascript:alert(1)","jav\tascript:alert(1)","data:image/png,x","https://u:p@site.test/a","//third.test/a","\\\\third.test/a","/a%0ab"," javascript:evil"] {assert!(policy.validate_url(url,UrlKind::Image).is_err());}
    for url in ["https://site.test/a","http://site.test/a","mailto:a@site.test","tel:+123","#target","../page?q=1"] {assert!(policy.validate_url(url,UrlKind::Link).is_ok());}
    assert!(policy.validate_url("/image.png",UrlKind::Image).is_ok()); assert!(policy.validate_url("https://third.test/a.png",UrlKind::Image).is_err());
    let policy=Policy {base_url:Some("https://site.test/base".into()),image_origins:["https://cdn.test".into()].into(),media_origins:Default::default()};
    assert!(policy.validate_url("https://site.test/a",UrlKind::Image).is_ok()); assert!(policy.validate_url("https://cdn.test/a",UrlKind::Image).is_ok()); assert!(policy.validate_url("https://other.test/a",UrlKind::Image).is_err());
}
#[test]
fn css_tokenization_filters_executable_tokens_and_preserves_registered_values() {
    let html=cleaned("<p style='text-align:center;position:fixed;color:red;background-image:url(javascript:evil);font-size:16px'>ok<span style='color:expression(evil);font-family:monospace'>text</span></p>");
    assert!(html.contains("text-align:center")); assert!(html.contains("color:red")); assert!(html.contains("font-size:16px")); assert!(html.contains("font-family:monospace")); for bad in ["position", "url(", "expression", "javascript"] {assert!(!html.contains(bad));}
}
#[test]
fn transaction_url_attributes_use_the_same_policy() {
    let schema=Schema::basic(); let root=import_html(&schema,"<p>safe</p>",&Limits::default()).unwrap().root; let p=Position {path:vec![0,0],offset:0}; let mut state=State::new(root,Selection::Text {anchor:p.clone(),head:p},schema,Limits::default()).unwrap(); let before=state.root().clone();
    let marks=vec![Mark::new("link",Attributes::from([("href".into(),AttributeValue::Text("javascript:evil".into()))]))]; let tx=Transaction {revision:0,steps:vec![Step::SetMarks {path:vec![0,0],marks}],selection:None,kind:EditKind::Command,timestamp_ms:0}; assert_eq!(state.apply(tx).unwrap_err(),EditorError::InvalidAttribute); assert!(std::rc::Rc::ptr_eq(&before,state.root()));
}
#[test]
fn bytes_nodes_depth_and_snapshot_preflight_reject_instead_of_truncating() {
    assert!(matches!(import_html(&Schema::basic(),"<p>long</p>",&Limits {max_input_bytes:4,..Limits::default()}),Err(EditorError::QuotaExceeded)));
    assert!(matches!(import_html(&Schema::basic(),"<p>a</p><p>b</p>",&Limits {max_nodes:3,..Limits::default()}),Err(EditorError::QuotaExceeded)));
    let json=format!("{}0{}","[".repeat(200),"]".repeat(200)); assert!(matches!(import_snapshot(Schema::basic(),&json,Limits::default()),Err(EditorError::QuotaExceeded)));
    for json in ["{}","{\"version\":2,\"revision\":0,\"selection\":{},\"document\":[]}","{\"version\":1,\"version\":1}"] {assert!(import_snapshot(Schema::basic(),json,Limits::default()).is_err());}
}
#[test]
fn malformed_html5_foster_parenting_and_adoption_are_not_hand_parsed() {
    let first=cleaned("<table>outside<tr><td>cell</table><p><b>bold<i>both</b>italic</i>"); assert!(first.contains("outside")); assert!(first.contains("cell")); assert!(first.contains("bold")); assert!(first.contains("italic")); assert_eq!(cleaned(&first),first);
}
#[test]
fn json_schema_plugins_roundtrip_safe_tags_without_grammar_or_url_bypass() {
    use std::collections::BTreeMap;
    use wasm_editor_core::schema::Role;
    let basic=Schema::basic(); let mut doc=basic.node_spec("doc").unwrap().clone(); doc.children.remove(&Role::Table); doc.children.remove(&Role::Title);
    let mut text=basic.node_spec("text").unwrap().clone(); text.marks.clear();
    let mut paragraph=basic.node_spec("paragraph").unwrap().clone();paragraph.children.remove(&Role::Inline);
    let nodes=BTreeMap::from([("doc".to_owned(),doc),("paragraph".into(),paragraph.clone()),("callout".into(),paragraph),("text".into(),text)]);
    let config=serde_json::json!({"version":1,"root":"doc","nodes":nodes,"marks":{},"policy":{"base_url":null,"image_origins":[],"media_origins":[]}});
    let schema=Schema::from_json_config(&config.to_string()).unwrap();
    let root=import_html(&schema,"<p>normal</p><p data-node-type='callout'>plugin</p>",&Limits::default()).unwrap().root;
    assert_eq!(root.child(0).unwrap().kind(),"paragraph"); assert_eq!(root.child(1).unwrap().kind(),"callout");
    let p=Position {path:vec![0,0],offset:0}; let state=State::new(root,Selection::Text {anchor:p.clone(),head:p},schema.clone(),Limits::default()).unwrap();
    let html=export_html(&state).unwrap().content; let imported=import_html(&schema,&html,&Limits::default()).unwrap(); assert_eq!(imported.root.child(1).unwrap().kind(),"callout");
    let mut invalid=config.clone(); invalid["nodes"]["paragraph"]["children"]=serde_json::json!(["block"]); assert!(Schema::from_json_config(&invalid.to_string()).is_err());
    let mut invalid=config; invalid["nodes"]["callout"]["html"]["tag"]=serde_json::json!("script"); assert!(Schema::from_json_config(&invalid.to_string()).is_err());
}
#[test]
fn snapshot_preflight_bounds_node_arrays_before_serde_and_rejects_url_payloads() {
    let records=(0..20).map(|_|r#"{"kind":"text","attributes":{},"marks":[],"text":"x","children":0}"#).collect::<Vec<_>>().join(",");
    let json=format!(r#"{{"version":1,"revision":0,"selection":{{"type":"text","anchor":{{"path":[0],"offset":0}},"head":{{"path":[0],"offset":0}}}},"document":[{records}]}}"#);
    assert!(matches!(import_snapshot(Schema::basic(),&json,Limits {max_nodes:3,..Limits::default()}),Err(EditorError::QuotaExceeded)));
    let root=import_html(&Schema::basic(),"<p>safe</p>",&Limits::default()).unwrap().root;let p=Position {path:vec![0,0],offset:0};let state=State::new(root,Selection::Text {anchor:p.clone(),head:p},Schema::basic(),Limits::default()).unwrap();
    let mut json:serde_json::Value=serde_json::from_str(&wasm_editor_core::interchange::export_snapshot(&state).unwrap()).unwrap();json["document"][2]["marks"]=serde_json::json!([{"kind":"link","attributes":{"href":"javascript:evil"}}]);
    assert!(matches!(import_snapshot(Schema::basic(),&json.to_string(),Limits::default()),Err(EditorError::InvalidAttribute)));
}
#[test]
fn image_and_media_network_paths_never_borrow_an_assumed_https_scheme() {
    let policy=Policy {base_url:None,image_origins:["https://cdn.test".into()].into(),media_origins:["https://cdn.test".into()].into()};
    for kind in [UrlKind::Image,UrlKind::Media] {assert!(policy.validate_url("//cdn.test/a",kind).is_err());assert!(policy.validate_url("https://cdn.test/a",kind).is_ok());}
    let policy=Policy {base_url:Some("http://host.test/base".into()),..policy};
    for kind in [UrlKind::Image,UrlKind::Media] {assert!(policy.validate_url("//cdn.test/a",kind).is_err());assert!(policy.validate_url("/same-origin",kind).is_ok());assert!(policy.validate_url("https://cdn.test/a",kind).is_ok());assert!(policy.validate_url("http://cdn.test/a",kind).is_err());}
}
#[test]
fn integer_domains_and_transactions_cannot_lose_precision_at_the_js_boundary() {
    use std::collections::BTreeMap;
    use wasm_editor_core::schema::Role;
    let basic=Schema::basic();let mut doc=basic.node_spec("doc").unwrap().clone();doc.children.remove(&Role::Table);doc.children.remove(&Role::Title);
    let mut item=basic.node_spec("list_item").unwrap().clone();item.children.remove(&Role::Table);
    let mut text=basic.node_spec("text").unwrap().clone();text.marks.clear();
    let mut paragraph=basic.node_spec("paragraph").unwrap().clone();paragraph.children.remove(&Role::Inline);
    let nodes=BTreeMap::from([("doc".to_owned(),doc),("paragraph".into(),paragraph),("text".into(),text),("list_item".into(),item),("ordered_list".into(),basic.node_spec("ordered_list").unwrap().clone())]);
    let config=serde_json::json!({"version":1,"root":"doc","nodes":nodes,"marks":{},"policy":{"base_url":null,"image_origins":[],"media_origins":[]}});
    let schema=Schema::from_json_config(&config.to_string()).unwrap();
    for (key,value) in [("min",-9_007_199_254_740_992i64),("max",9_007_199_254_740_992)] {let mut invalid=config.clone();invalid["nodes"]["ordered_list"]["attributes"]["start"]["domain"][key]=value.into();assert!(matches!(Schema::from_json_config(&invalid.to_string()),Err(EditorError::InvalidSchema)));}
    let root=import_html(&schema,"<ol start=2><li><p>x</p></li></ol>",&Limits::default()).unwrap().root;
    let p=Position {path:vec![0,0,0,0],offset:0};let mut state=State::new(root,Selection::Text {anchor:p.clone(),head:p},schema,Limits::default()).unwrap();let before=state.root().clone();
    let tx=Transaction {revision:0,steps:vec![Step::SetAttributes {path:vec![0],attributes:Attributes::from([("start".into(),AttributeValue::Integer(9_007_199_254_740_992))])}],selection:None,kind:EditKind::Command,timestamp_ms:0};
    assert_eq!(state.apply(tx).unwrap_err(),EditorError::InvalidAttribute);assert!(std::rc::Rc::ptr_eq(&before,state.root()));
}

#[test]
fn excessive_attributes_abort_before_quadratic_work() {
    use std::cell::Cell;
    use html5ever::tendril::StrTendril;
    use html5ever::tokenizer::{BufferQueue, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts};

    struct TagCounter(Cell<usize>);
    impl TokenSink for TagCounter {
        type Handle = ();
        fn process_token(&self, token: Token, _line_number: u64) -> TokenSinkResult<()> {
            if matches!(token, Token::TagToken(_)) {
                self.0.set(self.0.get() + 1);
            }
            TokenSinkResult::Continue
        }
    }

    let many: String = (0..1_000).map(|index| format!(" data-{index}=x")).collect();
    let allowed: String = (0..128).map(|index| format!(" data-{index}=x")).collect();
    let prefix = format!("<p{allowed} extra='");
    for input in [format!("<p{many} "), format!("{prefix}{}", "x".repeat(64 * 1024))] {
        assert!(!input.contains('>'));
        let tokenizer = Tokenizer::new(TagCounter(Cell::new(0)), TokenizerOpts {
            max_attributes: Some(128),
            ..Default::default()
        });
        let buffer = BufferQueue::default();
        let mut consumed = 0;
        for chunk in input.as_bytes().chunks(256) {
            buffer.push_back(StrTendril::from_slice(std::str::from_utf8(chunk).unwrap()));
            let _ = tokenizer.feed(&buffer);
            consumed += chunk.len();
            if tokenizer.attribute_limit_exceeded() {
                break;
            }
        }
        assert!(tokenizer.attribute_limit_exceeded());
        assert!(consumed <= prefix.len().div_ceil(256) * 256);
        assert!(consumed < input.len());
        assert_eq!(tokenizer.sink.0.get(), 0);
        assert!(matches!(import_html(&Schema::basic(), &input, &Limits::default()), Err(EditorError::QuotaExceeded)));
    }
}

#[test]
fn attribute_quota_accepts_128_rejects_129_and_keeps_first_casefolded_value() {
    let attributes: String = (0..128).map(|index| format!(" data-{index}=x")).collect();
    let allowed = format!("<p{attributes}>safe</p><p{attributes}>again</p>");
    assert!(import_html(&Schema::basic(), &allowed, &Limits::default()).is_ok());
    let duplicates = format!("<p><a href='https://first.test/'{}{}>safe</a></p>",
        (0..127).map(|index| format!(" data-{index}=x")).collect::<String>(),
        " HREF='https://ignored.test/'".repeat(256));
    let html = cleaned(&duplicates);
    assert!(html.contains("https://first.test/"));
    assert!(!html.contains("ignored.test"));
    for ending in [" data-extra=x>safe</p>", " data-extra", " data-extra=", " data-extra='&amp"] {
        let input = format!("<p{attributes}{ending}");
        assert!(matches!(import_html(&Schema::basic(), &input, &Limits::default()), Err(EditorError::QuotaExceeded)), "{ending}");
    }
}

#[test]
fn attribute_quota_cannot_be_lost_at_chunk_or_tag_boundaries() {
    let attributes: String = (0..128).map(|index| format!(" data-{index}=x")).collect();
    for offset in [0, 1, 255] {
        for (extra, exceeded) in [("", false), (" data-extra=x", true)] {
            let prefix = format!("<p>{}</p><p{attributes}{extra}", "Việt😀".repeat(3));
            let padding = " ".repeat((offset + 256 - prefix.len() % 256) % 256);
            let input = format!("{padding}{prefix}>safe</p><p>next</p>");
            assert_eq!((padding.len() + prefix.len()) % 256, offset);
            let result = import_html(&Schema::basic(), &input, &Limits::default());
            if exceeded {
                assert!(matches!(result, Err(EditorError::QuotaExceeded)), "{offset}");
            } else {
                assert!(result.is_ok(), "{offset}");
            }
        }
    }
}
