use wasm_editor_core::{EditorError, interchange::import_html, limits::Limits, model::AttributeValue, publication::normalize, schema::Schema};

fn root(content: &str) -> String {
    format!("<div class=\"wasme-content\" data-node-type=\"doc\">{content}</div>")
}

fn schema() -> Schema {
    let mut config = serde_json::to_value(Schema::basic()).unwrap();
    config["policy"]["base_url"] = serde_json::json!("https://example.test/articles/post");
    Schema::from_json_config(&config.to_string()).unwrap()
}

#[test]
fn canonical_publication_preserves_semantics_and_only_expected_presentation_diagnostics() {
    let schema = schema();
    let input = "<div data-wasme-theme='night' lang='vi' dir='rtl' data-node-type='doc' class='wasme-content'><p data-node-type='paragraph' style='text-align: center; margin-left: 80px'><span><strong data-mark-type='strong'>Tiếng Việt 😀 &lt;script&gt;</strong></span></p><ul data-node-type='bullet_list'><li data-node-type='list_item' data-checked='true'><input type='checkbox' disabled aria-label='Completed task' checked><p data-node-type='paragraph'><span>Done</span></p></li><li data-node-type='list_item' data-checked='false'><input type='checkbox' disabled aria-label='Completed task'><p data-node-type='paragraph'><span>Open</span></p></li></ul><pre data-node-type='code_block' data-language='html'><code><span class='wasme-code-tag'>&lt;a&gt;</span><span class='wasme-code-plain'>😀\n</span></code></pre></div>";
    let output = normalize(&schema, input, &Limits::default()).unwrap();
    assert_eq!(normalize(&schema, &output, &Limits::default()).unwrap(), output);
    assert!(output.contains("class=\"wasme-content\""));
    assert!(output.contains("data-wasme-theme=\"night\""));
    assert!(output.contains("style=\"margin-left:80px;text-align:center\""));
    assert!(output.contains("&lt;script&gt;"));
    let imported = import_html(&schema, &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.attributes().get("lang"), Some(&AttributeValue::Text("vi".into())));
    assert_eq!(imported.root.attributes().get("dir"), Some(&AttributeValue::Text("rtl".into())));
    let paragraph = imported.root.child(0).unwrap();
    assert_eq!(paragraph.attributes().get("indent"), Some(&AttributeValue::Text("80px".into())));
    assert_eq!(paragraph.child(0).unwrap().marks()[0].kind, "strong");
    let list = imported.root.child(1).unwrap();
    assert_eq!(list.child(0).unwrap().attributes().get("checked"), Some(&AttributeValue::Bool(true)));
    assert_eq!(list.child(1).unwrap().attributes().get("checked"), Some(&AttributeValue::Bool(false)));
    assert_eq!(imported.root.child(2).unwrap().child(0).unwrap().text_buffer().unwrap().to_text(), "<a>😀\n");
    assert!(imported.diagnostics.iter().all(|diagnostic| matches!(diagnostic.code, "HTML_ATTRIBUTE_REMOVED" | "HTML_WRAPPER_REMOVED" | "HTML_CONTROL_REMOVED")));
    assert!(imported.diagnostics.iter().any(|diagnostic| diagnostic.code == "HTML_CONTROL_REMOVED"));
    assert!(imported.diagnostics.iter().any(|diagnostic| diagnostic.code == "HTML_ATTRIBUTE_REMOVED"));
}

#[test]
fn urls_resolve_against_schema_base_but_local_fragments_remain_local() {
    let body = "<p data-node-type='paragraph'><a data-mark-type='link' href='../next'>Next</a><a data-mark-type='link' href='#note'>Note</a><span class='wasme-image'><a href='/image-page' target='_blank' rel='noopener noreferrer'><img data-node-type='image' src='/a.png' srcset='/a.png 320w, /b.png 640w' alt='A'></a></span></p>";
    let output = normalize(&schema(), &root(body), &Limits::default()).unwrap();
    assert!(output.contains("href=\"https://example.test/next\""));
    assert!(output.contains("href=\"#note\""));
    assert!(output.contains("src=\"https://example.test/a.png\""));
    assert!(output.contains("srcset=\"https://example.test/a.png 320w, https://example.test/b.png 640w\""));
    let imported = import_html(&schema(), &output, &Limits::default()).unwrap();
    let image = imported.root.child(0).unwrap().children().find(|node| node.kind() == "image").unwrap();
    assert_eq!(image.attributes().get("href"), Some(&AttributeValue::Text("https://example.test/image-page".into())));
    assert_eq!(normalize(&Schema::basic(), &root(body), &Limits::default()), Err(EditorError::PublishBaseUrlRequired));
    let fragment = root("<p data-node-type='paragraph'><a data-mark-type='link' href='#note'>Local</a></p>");
    assert!(normalize(&Schema::basic(), &fragment, &Limits::default()).unwrap().contains("href=\"#note\""));
}

#[test]
fn media_and_static_atoms_keep_descriptors_labels_and_inert_controls() {
    let html = root("<p data-node-type='paragraph'><span data-node-type='mention' data-mention-id='user-1' data-mention-label='An' aria-label='Mention: An'>@An</span><span data-node-type='merge_field' data-merge-key='name' data-merge-value='&lt;script&gt;' aria-label='Merge field name'>&lt;script&gt;</span></p><figure data-node-type='media' class='wasme-media' data-media-src='/clip.mp4' data-media-type='video' title='Clip'><a href='/clip.mp4' rel='noopener noreferrer'>Clip</a><p role='status'>Not loaded. Loading connects to the media source.</p><button type='button' disabled=''>Load media</button></figure>");
    let output = normalize(&schema(), &html, &Limits::default()).unwrap();
    assert!(output.contains("disabled=\"\""));
    assert!(output.contains("data-media-src=\"https://example.test/clip.mp4\""));
    assert!(!output.contains("<video"));
    let imported = import_html(&schema(), &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.child(0).unwrap().child(0).unwrap().kind(), "mention");
    assert_eq!(imported.root.child(0).unwrap().child(1).unwrap().attributes().get("value"), Some(&AttributeValue::Text("<script>".into())));
    assert_eq!(imported.root.child(1).unwrap().kind(), "media");
    assert_eq!(imported.root.child(1).unwrap().attributes().get("src"), Some(&AttributeValue::Text("https://example.test/clip.mp4".into())));
}

#[test]
fn cssom_colors_map_back_to_finite_schema_values_without_widening_import_policy() {
    let html = root("<p data-node-type='paragraph'><span data-mark-type='color' style='color:rgb(255, 0, 0)'>Red</span><span data-mark-type='background' style='background-color:rgba(0, 0, 0, 0)'>Clear</span></p>");
    let output = normalize(&schema(), &html, &Limits::default()).unwrap();
    assert!(output.contains("color:#ff0000"));
    assert!(output.contains("background-color:transparent"));
    let imported = import_html(&schema(), &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.child(0).unwrap().child(0).unwrap().marks()[0].attributes.get("value"), Some(&AttributeValue::Text("#ff0000".into())));
    let invalid = root("<p data-node-type='paragraph'><span data-mark-type='color' style='color:rgb(1, 2, 3)'>Wrong</span></p>");
    assert_eq!(normalize(&schema(), &invalid, &Limits::default()), Err(EditorError::PublishUnsafeHtml));
    let plain_import = import_html(&schema(), "<p><span style='color:rgb(255, 0, 0)'>Red</span></p>", &Limits::default()).unwrap();
    assert!(plain_import.root.child(0).unwrap().child(0).unwrap().marks().is_empty());
}

#[test]
fn active_foreign_urls_css_and_unknown_grammar_are_rejected_not_stripped() {
    for body in [
        "<script>alert(1)</script>", "<template><p>hidden</p></template>", "<slot>hidden</slot>",
        "<svg><a href='https://example.test'>foreign</a></svg>", "<iframe src='https://example.test'></iframe>",
        "<p data-node-type='paragraph' onclick='alert(1)'>Text</p>",
        "<p data-node-type='paragraph' data-unrecognized='x'>Text</p>",
        "<p data-node-type='paragraph' class='other'>Text</p>",
        "<p data-node-type='paragraph' dir='wrong'>Text</p>",
        "<p data-node-type='paragraph' style='position:fixed'>Text</p>",
        "<p data-node-type='paragraph' style='text-align:center;unknown'>Text</p>",
        "<p data-node-type='paragraph' style='text-align:center;background-image:url(https://example.test)'>Text</p>",
        "<p data-node-type='paragraph'><span data-mark-type='color' style='color:var(--host)'>Text</span></p>",
        "<p data-node-type='paragraph'><span data-mark-type='color' style='color:rgb(1,2,3)'>Text</span></p>",
        "<p data-node-type='paragraph'><a data-mark-type='link' href='javascript:alert(1)'>Text</a></p>",
        "<p data-node-type='paragraph'><a data-mark-type='link' href='https://example.test/%0aevil'>Text</a></p>",
        "<p data-node-type='paragraph'><span class='wasme-code-unknown'>Text</span></p>",
        "<p data-node-type='paragraph'><span class='wasme-code-tag'>Text</span></p>",
        "<p data-node-type='paragraph'><img data-node-type='image' src='https://outside.test/a.png'></p>",
        "<p data-node-type='paragraph'><img data-node-type='image' src='/safe.png' srcset='/safe.png 1w, javascript:alert(1) 2w'></p>",
        "<ul data-node-type='bullet_list'><li data-node-type='list_item' data-checked='false'><input type='checkbox' disabled checked aria-label='Completed task'><p data-node-type='paragraph'>Task</p></li></ul>",
        "<figure data-node-type='media' class='wasme-media' data-media-src='/clip.mp4' data-media-type='video'><button type='button'>Load</button></figure>",
        "<p data-node-type='not_registered'>Text</p>", "<p data-mark-type='strong'>Text</p>", "<p>Missing marker</p>",
    ] {
        assert_eq!(normalize(&schema(), &root(body), &Limits::default()), Err(EditorError::PublishUnsafeHtml), "{body}");
    }
    assert_eq!(normalize(&schema(), "<p data-node-type='paragraph'>No root</p>", &Limits::default()), Err(EditorError::PublishUnsafeHtml));
    assert_eq!(normalize(&schema(), &format!("{}{}", root("<p data-node-type='paragraph'>a</p>"), root("<p data-node-type='paragraph'>b</p>")), &Limits::default()), Err(EditorError::PublishUnsafeHtml));
}

#[test]
fn template_breakout_is_removed_by_canonical_serialization_and_text_is_escaped() {
    let html = format!("</template>{}", root("<p data-node-type='paragraph' title='bad'>Text</p>"));
    assert_eq!(normalize(&schema(), &html, &Limits::default()), Err(EditorError::PublishUnsafeHtml));
    let html = format!("</template>{}", root("<p data-node-type='paragraph'><span>&lt;/template&gt;&lt;script&gt;safe&lt;/script&gt;</span></p>"));
    let output = normalize(&schema(), &html, &Limits::default()).unwrap();
    assert!(!output.contains("</template>"));
    assert!(output.contains("&lt;/template&gt;&lt;script&gt;safe&lt;/script&gt;"));
    let title = root("<p data-node-type='paragraph'><img data-node-type='image' src='/a.png' alt='&quot;&gt;&lt;/template&gt;&lt;script&gt;'></p>");
    let output = normalize(&schema(), &title, &Limits::default()).unwrap();
    assert!(output.contains("alt=\"&quot;&gt;&lt;/template&gt;&lt;script&gt;\""));
    assert_eq!(normalize(&schema(), &output, &Limits::default()).unwrap(), output);
}

#[test]
fn tiny_quotas_bound_bytes_raw_nodes_raw_depth_and_semantic_nodes() {
    let basic = root("<p data-node-type='paragraph'><span>x</span></p>");
    let limits = Limits { max_input_bytes: basic.len() - 1, ..Limits::default() };
    assert_eq!(normalize(&schema(), &basic, &limits), Err(EditorError::QuotaExceeded));
    let limits = Limits { max_nodes: 3, ..Limits::default() };
    let many = root(&format!("<p data-node-type='paragraph'>{}</p>", "<span>x</span>".repeat(100)));
    assert_eq!(normalize(&schema(), &many, &limits), Err(EditorError::QuotaExceeded));
    let limits = Limits { max_depth: 2, ..Limits::default() };
    let deep = root(&format!("<p data-node-type='paragraph'>{}x{}</p>", "<span>".repeat(100), "</span>".repeat(100)));
    assert_eq!(normalize(&schema(), &deep, &limits), Err(EditorError::QuotaExceeded));
    let limits = Limits { max_nodes: 3, ..Limits::default() };
    let semantic = root("<p data-node-type='paragraph'>a</p><p data-node-type='paragraph'>b</p>");
    assert_eq!(normalize(&schema(), &semantic, &limits), Err(EditorError::QuotaExceeded));
}

#[test]
fn footnotes_keep_matching_references_and_local_accessible_links() {
    let html = root("<p data-node-type='paragraph'><span data-node-type='footnote_ref' id='ref-1' data-reference='note-1' data-footnote-number='1'><sup><a href='#note-1' aria-label='Footnote 1'>1</a></sup></span></p><section data-node-type='footnote_definition' id='note-1' data-reference='ref-1' data-footnote-number='1'><p data-node-type='paragraph'><span data-node-type='text'>Note</span></p><a href='#ref-1' data-footnote-backlink='true' aria-label='Back to footnote 1'>↩ 1</a></section>");
    let output = normalize(&schema(), &html, &Limits::default()).unwrap();
    assert!(output.contains("href=\"#note-1\""));
    assert!(output.contains("href=\"#ref-1\""));
    let imported = import_html(&schema(), &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.child(0).unwrap().child(0).unwrap().kind(), "footnote_ref");
    assert_eq!(imported.root.child(1).unwrap().attributes().get("reference"), Some(&AttributeValue::Text("ref-1".into())));
    assert_eq!(imported.root.child(1).unwrap().child_count(), 1);
}

#[test]
fn empty_text_markers_do_not_turn_into_atoms_and_theme_remains_explicit() {
    let html = "<div data-node-type='doc' class='wasme-content' data-wasme-theme='night'><p data-node-type='paragraph'><span data-node-type='text'></span></p><p data-node-type='paragraph'><span data-node-type='text'></span></p></div>";
    let output = normalize(&schema(), html, &Limits::default()).unwrap();
    let imported = import_html(&schema(), &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.child_count(), 2);
    for paragraph in imported.root.children() {
        assert_eq!(paragraph.child_count(), 1);
        assert_eq!(paragraph.child(0).unwrap().kind(), "text");
        assert_eq!(paragraph.child(0).unwrap().text_buffer().unwrap().to_text(), "");
    }
    let unsafe_theme = html.replace("data-wasme-theme='night'", "data-wasme-theme='night other'");
    assert_eq!(normalize(&schema(), &unsafe_theme, &Limits::default()), Err(EditorError::PublishUnsafeHtml));
}

#[test]
fn tables_keep_spans_layout_and_finite_cell_styles() {
    let html = root("<table data-node-type='table' role='presentation' style='width:320px'><tbody><tr data-node-type='row'><td data-node-type='cell' colspan='2' style='background-color:rgb(255, 255, 0);vertical-align:middle'><p data-node-type='paragraph'><span data-node-type='text'>Cell</span></p></td></tr></tbody></table>");
    let output = normalize(&schema(), &html, &Limits::default()).unwrap();
    let imported = import_html(&schema(), &output, &Limits::default()).unwrap();
    let table = imported.root.child(0).unwrap();
    assert_eq!(table.attributes().get("role"), Some(&AttributeValue::Text("presentation".into())));
    assert_eq!(table.attributes().get("width"), Some(&AttributeValue::Text("320px".into())));
    let cell = table.child(0).unwrap().child(0).unwrap();
    assert_eq!(cell.attributes().get("colspan"), Some(&AttributeValue::Integer(2)));
    assert_eq!(cell.attributes().get("background"), Some(&AttributeValue::Text("#ffff00".into())));
}

#[test]
fn custom_schema_root_and_node_markers_use_declared_rules_not_builtin_names() {
    let mut config = serde_json::to_value(schema()).unwrap();
    config["root"] = serde_json::json!("article");
    let nodes = config["nodes"].as_object_mut().unwrap();
    let document = nodes.remove("doc").unwrap();
    let paragraph = nodes.remove("paragraph").unwrap();
    nodes.insert("article".into(), document);
    nodes.insert("text_block".into(), paragraph);
    let schema = Schema::from_json_config(&config.to_string()).unwrap();
    let input = "<div data-node-type='article' class='wasme-content'><p data-node-type='text_block'><span data-node-type='text'>Custom</span></p></div>";
    let output = normalize(&schema, input, &Limits::default()).unwrap();
    assert_eq!(normalize(&schema, &output, &Limits::default()).unwrap(), output);
    let imported = import_html(&schema, &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.kind(), "article");
    assert_eq!(imported.root.child(0).unwrap().kind(), "text_block");
}

#[test]
fn invalid_semantic_domains_and_reference_indexes_are_not_silently_repaired() {
    for body in [
        "<p data-node-type='paragraph' id='same'>a</p><p data-node-type='paragraph' id='same'>b</p>",
        "<p data-node-type='paragraph' data-reference='missing'>Text</p>",
        "<p data-node-type='paragraph'><img data-node-type='image' src='/a.png' width='0'></p>",
        "<p data-node-type='paragraph'><span data-node-type='mention' data-mention-id='wrong value' data-mention-label='An'>@An</span></p>",
        "<figure data-node-type='media' class='wasme-media' data-media-src='/clip.mp4' data-media-type='wrong'></figure>",
        "<pre data-node-type='code_block'><code><p data-node-type='paragraph'>Not code text</p></code></pre>",
    ] {
        assert_eq!(normalize(&schema(), &root(body), &Limits::default()), Err(EditorError::PublishUnsafeHtml), "{body}");
    }
}

#[test]
fn footnote_presentation_cannot_drop_or_redirect_valid_descriptors() {
    let valid = root("<p data-node-type='paragraph'><span data-node-type='footnote_ref' id='ref-1' data-reference='note-1' data-footnote-number='1'><sup><a href='#note-1' aria-label='Footnote 1'>1</a></sup></span></p><section data-node-type='footnote_definition' id='note-1' data-reference='ref-1' data-footnote-number='1'><p data-node-type='paragraph'>Note</p><a href='#ref-1' data-footnote-backlink='true' aria-label='Back to footnote 1'>↩ 1</a></section>");
    assert!(normalize(&schema(), &valid, &Limits::default()).is_ok());
    for invalid in [
        valid.replace("href='#note-1'", "href='#wrong'"),
        valid.replace("href='#ref-1'", "href='#wrong'"),
        valid.replace("<sup><a href='#note-1' aria-label='Footnote 1'>1</a></sup>", ""),
        valid.replace(">1</a>", ">2</a>"),
        valid.replace("↩ 1", "↩ 2"),
        valid.replace("<a href='#ref-1' data-footnote-backlink='true' aria-label='Back to footnote 1'>↩ 1</a>", ""),
    ] {
        assert_eq!(normalize(&schema(), &invalid, &Limits::default()), Err(EditorError::PublishUnsafeHtml));
    }
}

#[test]
fn numeric_cssom_values_map_to_declared_case_and_decimal_candidates_only() {
    let mut config = serde_json::to_value(schema()).unwrap();
    config["marks"]["size"]["attributes"]["value"]["domain"]["values"] = serde_json::json!(["16PX"]);
    config["nodes"]["paragraph"]["attributes"]["line_height"]["domain"]["values"] = serde_json::json!(["1.0"]);
    let schema = Schema::from_json_config(&config.to_string()).unwrap();
    let input = root("<p data-node-type='paragraph' style='line-height:1'><span data-mark-type='size' style='font-size:16px'>Value</span></p>");
    let output = normalize(&schema, &input, &Limits::default()).unwrap();
    assert!(output.contains("line-height:1.0"));
    assert!(output.contains("font-size:16PX"));
    let imported = import_html(&schema, &output, &Limits::default()).unwrap();
    assert_eq!(imported.root.child(0).unwrap().attributes().get("line_height"), Some(&AttributeValue::Text("1.0".into())));
    assert_eq!(normalize(&schema, &input.replace("16px", "24px"), &Limits::default()), Err(EditorError::PublishUnsafeHtml));
}

#[test]
fn attributed_span_marks_do_not_diagnose_unrelated_atoms_or_text_wrappers() {
    let mut config = serde_json::to_value(schema()).unwrap();
    config["marks"]["language"] = serde_json::json!({"attributes":{"value":{"required":true,"domain":{"type":"text","max_bytes":64}}},"html":{"tag":"span","attributes":{"value":"lang"},"styles":{}}});
    config["marks"]["direction"] = serde_json::json!({"attributes":{"value":{"required":true,"domain":{"type":"enum","values":["ltr","rtl","auto"]}}},"html":{"tag":"span","attributes":{"value":"dir"},"styles":{}}});
    config["nodes"]["text"]["marks"].as_array_mut().unwrap().extend([serde_json::json!("language"), serde_json::json!("direction")]);
    let schema = Schema::from_json_config(&config.to_string()).unwrap();
    let html = root("<p data-node-type='paragraph'><span data-node-type='text'>Text</span><span data-node-type='mention' data-mention-id='user-1' data-mention-label='An' aria-label='Mention: An'>@An</span><span data-mark-type='language' lang='vi'>Việt</span></p>");
    let output = normalize(&schema, &html, &Limits::default()).unwrap();
    let imported = import_html(&schema, &output, &Limits::default()).unwrap();
    assert!(!imported.diagnostics.iter().any(|diagnostic| diagnostic.code=="HTML_REQUIRED_ATTRIBUTE_REMOVED"));
    assert!(imported.root.child(0).unwrap().child(0).unwrap().marks().is_empty());
    assert_eq!(imported.root.child(0).unwrap().child(1).unwrap().kind(), "mention");
    assert_eq!(imported.root.child(0).unwrap().child(2).unwrap().marks()[0].kind, "language");
}
