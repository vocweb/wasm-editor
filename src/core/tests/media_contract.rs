use std::rc::Rc;
use wasm_editor_core::{EditorError, interchange::{export_html, export_markdown, export_snapshot, import_html, import_markdown, import_snapshot}, limits::Limits, model::{AttributeValue, Attributes, Node}, policy::{Policy, UrlKind}, position::{Position, Selection}, schema::Schema, transaction::{EditKind, State, Step, Transaction}};

fn state(schema: Schema, html: &str) -> State {
    let root=import_html(&schema,html,&Limits::default()).unwrap().root;
    let caret=Position {path:vec![0,0],offset:0};
    State::new(root,Selection::Text {anchor:caret.clone(),head:caret},schema,Limits::default()).unwrap()
}
fn state_with(schema: Schema, nodes: Vec<Rc<Node>>) -> Result<State,EditorError> {
    let mut children=vec![Node::branch("paragraph",Attributes::new(),vec![Node::text("caret",vec![]).unwrap()]).unwrap()];
    children.extend(nodes);
    let root=Node::branch("doc",Attributes::new(),children).unwrap();
    let caret=Position {path:vec![0,0],offset:0};
    State::new(root,Selection::Text {anchor:caret.clone(),head:caret},schema,Limits::default())
}
fn image(attributes: Attributes) -> Rc<Node> {Node::branch("image",attributes,vec![]).unwrap()}
fn media(media_type: &str, src: &str) -> Rc<Node> {
    Node::branch("media",Attributes::from([("src".into(),AttributeValue::Text(src.into())),("media_type".into(),AttributeValue::Text(media_type.into())),("provider".into(),AttributeValue::Text("host-provider".into())),("title".into(),AttributeValue::Text("Play <clip> & listen".into())),("asset_id".into(),AttributeValue::Text("asset:shared-1".into()))]),vec![]).unwrap()
}

#[test]
fn linked_inline_and_captioned_block_images_roundtrip_with_exact_cached_sizes() {
    let schema=Schema::from_json_config(&serde_json::to_string(&Schema::basic()).unwrap()).unwrap();
    let mut current=state(schema,"<p>caret <a href='/article' target='_blank'><img src='/image.png' alt='A &amp; B' width='640' height='320' data-asset-id='asset:shared-1'></a></p><figure>\n<img src='/image.png' alt='Block' width='320' height='160' data-asset-id='asset:shared-1'>\n<figcaption>Caption <em>text</em></figcaption>\n</figure>");
    let inline=current.root().child(0).unwrap().child(1).unwrap();
    assert_eq!(inline.kind(),"image");
    assert_eq!(inline.attributes()["href"],AttributeValue::Text("/article".into()));
    let block=current.root().child(1).unwrap();assert_eq!(block.kind(),"image_block");assert_eq!(block.child(1).unwrap().kind(),"image_caption");
    for width in [640,720] {
        let mut attributes=current.root().child(1).unwrap().child(0).unwrap().attributes().clone();attributes.insert("width".into(),AttributeValue::Integer(width));
        current.apply(Transaction {revision:current.revision(),steps:vec![Step::SetAttributes {path:vec![1,0],attributes}],selection:None,kind:EditKind::Command,timestamp_ms:0}).unwrap();
        let html=export_html(&current).unwrap().content;
        assert!(html.contains("<a href=\"/article\" target=\"_blank\" rel=\"noopener noreferrer\"><img"));
        assert!(html.contains("data-node-type=\"image_block\""));assert!(html.contains("<figcaption>Caption <em>text</em></figcaption>"));
        assert_eq!(current.root().metrics().html_bytes,html.len() as u64);
        assert_eq!(export_html(&state(current.schema().clone(),&html)).unwrap().content,html);
        let snapshot=export_snapshot(&current).unwrap();assert_eq!(current.snapshot_bytes().unwrap(),snapshot.len() as u64);
        assert_eq!(export_snapshot(&import_snapshot(current.schema().clone(),&snapshot,Limits::default()).unwrap()).unwrap(),snapshot);
    }
}

#[test]
fn image_dimensions_and_asset_identifiers_are_validated_without_uniqueness() {
    let source=Attributes::from([("src".into(),AttributeValue::Text("/image.png".into()))]);
    for (key,value) in [("width",AttributeValue::Integer(0)),("height",AttributeValue::Integer(10001)),("asset_id",AttributeValue::Text("not an identifier".into())),("href",AttributeValue::Text("javascript:bad".into())),("target",AttributeValue::Text("_blank".into()))] {
        let mut attributes=source.clone();attributes.insert(key.into(),value);
        let paragraph=Node::branch("paragraph",Attributes::new(),vec![image(attributes)]).unwrap();
        assert!(matches!(state_with(Schema::basic(),vec![paragraph]),Err(EditorError::InvalidAttribute)));
    }
    let valid=Node::branch("image_block",Attributes::new(),vec![image(source.clone()),Node::branch("image_caption",Attributes::new(),vec![Node::text("caption",vec![]).unwrap()]).unwrap()]).unwrap();
    assert!(state_with(Schema::basic(),vec![valid]).is_ok());
    let caption_first=Node::branch("image_block",Attributes::new(),vec![Node::branch("image_caption",Attributes::new(),vec![Node::text("caption",vec![]).unwrap()]).unwrap(),image(source)]).unwrap();
    assert!(matches!(state_with(Schema::basic(),vec![caption_first]),Err(EditorError::InvalidNode)));
}

#[test]
fn media_descriptors_export_only_inert_metadata_and_visible_fallbacks() {
    for kind in ["audio","video","embed"] {
        let mut current=state_with(Schema::basic(),vec![media(kind,"/clip?x=1&y=2"),media(kind,"/clip?x=1&y=2")]).unwrap();
        let html=export_html(&current).unwrap().content;
        assert!(html.contains("data-node-type=\"media\""));assert!(html.contains(&format!("data-media-type=\"{kind}\"")));
        assert!(html.contains("data-media-src=\"/clip?x=1&amp;y=2\""));assert!(html.contains("<a href=\"/clip?x=1&amp;y=2\" rel=\"noopener noreferrer\">Play &lt;clip&gt; &amp; listen</a>"));
        for active in ["<iframe","<audio","<video","<source"," src=","autoplay"] {assert!(!html.contains(active));}
        let reloaded=state(current.schema().clone(),&html);assert_eq!(reloaded.root().child(1).unwrap().kind(),"media");assert_eq!(reloaded.root().child(1).unwrap().attributes(),current.root().child(1).unwrap().attributes());assert_eq!(export_html(&reloaded).unwrap().content,html);
        assert_eq!(current.root().metrics().html_bytes,html.len() as u64);
        let mut attributes=current.root().child(1).unwrap().attributes().clone();attributes.insert("title".into(),AttributeValue::Text("New & title".into()));
        current.apply(Transaction {revision:0,steps:vec![Step::SetAttributes {path:vec![1],attributes}],selection:None,kind:EditKind::Command,timestamp_ms:0}).unwrap();
        let html=export_html(&current).unwrap().content;assert!(html.contains(">New &amp; title</a>"));assert_eq!(current.root().metrics().html_bytes,html.len() as u64);
    }
}

#[test]
fn image_and_media_origins_share_same_origin_but_keep_separate_allowlists() {
    let policy=Policy {base_url:Some("http://host.test/document".into()),image_origins:["https://images.test".into()].into(),media_origins:["https://media.test".into()].into()};
    for kind in [UrlKind::Image,UrlKind::Media] {
        for url in ["/local","http://host.test/local"] {assert!(policy.validate_url(url,kind).is_ok());}
        for url in ["javascript:bad","data:text/html,bad","blob:https://host.test/id","//media.test/clip","http://other.test/clip","https://other.test/clip"] {assert!(policy.validate_url(url,kind).is_err());}
    }
    assert!(policy.validate_url("https://images.test/a.png",UrlKind::Image).is_ok());assert!(policy.validate_url("https://media.test/a.mp4",UrlKind::Media).is_ok());
    assert!(policy.validate_url("https://images.test/a.png",UrlKind::Media).is_err());assert!(policy.validate_url("https://media.test/a.mp4",UrlKind::Image).is_err());
    let mut config=serde_json::to_value(Schema::basic()).unwrap();config["policy"]=serde_json::to_value(policy).unwrap();let schema=Schema::from_json_config(&config.to_string()).unwrap();
    assert!(matches!(state_with(schema.clone(),vec![media("video","https://other.test/clip")]),Err(EditorError::InvalidAttribute)));
    let safe=state(schema,"<p>caret</p><figure data-node-type='media' data-media-src='javascript:bad' data-media-type='video'><a href='/fallback'>fallback</a></figure>");
    assert!(safe.root().children().all(|node|node.kind()!="media"));assert!(export_html(&safe).unwrap().content.contains("fallback"));
    assert!(matches!(state_with(Schema::basic(),vec![media("arbitrary","/clip")]),Err(EditorError::InvalidAttribute)));
}

#[test]
fn markdown_keeps_image_source_alt_and_reports_caption_and_media_loss() {
    let current=state(Schema::basic(),"<p>caret <a href='/article'><img src='/inline.png' alt='Inline'></a></p><figure><img src='/block.png' alt='Block'><figcaption>Caption remains readable</figcaption></figure><figure data-node-type='media' data-media-src='/clip' data-media-type='video' title='Play clip'></figure>");
    let output=export_markdown(&current).unwrap();
    assert!(output.content.contains("[![Inline](</inline.png>)](</article>)"));assert!(output.content.contains("![Block](</block.png>)"));assert!(output.content.contains("Caption remains readable"));assert!(output.content.contains("[Play clip](</clip>)"));
    assert!(output.diagnostics.iter().any(|diagnostic|diagnostic.code=="MARKDOWN_IMAGE_CAPTION_LOST"));assert!(output.diagnostics.iter().any(|diagnostic|diagnostic.code=="MARKDOWN_MEDIA_LOST"));
    let imported=import_markdown(current.schema(),&output.content,current.limits()).unwrap();let image=imported.root.child(0).unwrap().child(1).unwrap();assert_eq!(image.kind(),"image");assert_eq!(image.attributes()["src"],AttributeValue::Text("/inline.png".into()));assert_eq!(image.attributes()["alt"],AttributeValue::Text("Inline".into()));
}

#[test]
fn responsive_image_candidates_roundtrip_and_validate_every_origin() {
    let current=state(Schema::basic(),"<p>caret <img src='/image.png' srcset='/small.png 320w, /large.png?x=1&amp;y=2 1280w' alt='Responsive'></p>");
    let html=export_html(&current).unwrap().content;
    assert!(html.contains("srcset=\"/small.png 320w, /large.png?x=1&amp;y=2 1280w\""));
    assert_eq!(current.root().metrics().html_bytes,html.len() as u64);
    assert_eq!(export_html(&state(current.schema().clone(),&html)).unwrap().content,html);
    let markdown=export_markdown(&current).unwrap();assert!(markdown.content.contains("![Responsive](</image.png>)"));assert!(markdown.diagnostics.iter().any(|diagnostic|diagnostic.code=="MARKDOWN_ATTRIBUTES_LOST"));
    let forbidden="/small.png 320w, https://outside.test/large.png 1280w";
    let invalid=image(Attributes::from([("src".into(),AttributeValue::Text("/image.png".into())),("srcset".into(),AttributeValue::Text(forbidden.into()))]));
    let paragraph=Node::branch("paragraph",Attributes::new(),vec![invalid]).unwrap();
    assert!(matches!(state_with(Schema::basic(),vec![paragraph]),Err(EditorError::InvalidAttribute)));
    let cleaned=state(Schema::basic(),&format!("<p>caret <img src='/image.png' srcset='{forbidden}'></p>"));assert!(!export_html(&cleaned).unwrap().content.contains("srcset="));
}
