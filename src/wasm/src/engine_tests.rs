use crate::engine::Engine;
use serde_json::{Value, json};
use wasm_editor_core::EditorError;

fn value(input: &str) -> Value { serde_json::from_str(input).unwrap() }
fn edit(engine: &Engine, insert: &str) -> String {
    let view = value(&engine.view());
    json!({"version":1,"revision":view["revision"],"kind":"typing","timestampMs":10,"selection":null,"steps":[{"type":"replaceText","path":view["selection"]["anchor"]["path"],"from":0,"to":0,"insert":insert}]}).to_string()
}
#[test]
fn wire_edit_returns_replayable_local_delta_and_history_restores_html() {
    let mut engine = Engine::new("", "<p>Hello</p><p>Unchanged</p>").unwrap();
    let before = engine.html().unwrap();
    let delta = value(&engine.dispatch(&edit(&engine, "🌍")).unwrap());
    assert_eq!(delta["deltas"][0]["type"], "text");
    assert_eq!(delta["deltas"][0]["insert"], "🌍");
    assert!(delta.get("document").is_none());
    assert!(value(&engine.html().unwrap())["content"].as_str().unwrap().contains("🌍Hello"));
    let after = engine.html().unwrap();
    engine.undo().unwrap();
    assert_eq!(engine.html().unwrap(), before);
    engine.redo().unwrap();
    assert_eq!(engine.html().unwrap(), after);
}
#[test]
fn stale_and_malformed_wire_transactions_preserve_document_selection_and_history() {
    let mut engine = Engine::new("", "<p>Hello</p>").unwrap();
    let request = edit(&engine, "X");
    engine.dispatch(&request).unwrap();
    let before = engine.view();
    assert_eq!(engine.dispatch(&request), Err(EditorError::StaleRevision));
    assert_eq!(engine.view(), before);
    let mut malformed = value(&edit(&engine, "Y"));
    malformed["steps"][0]["unexpected"] = json!(true);
    assert_eq!(engine.dispatch(&malformed.to_string()), Err(EditorError::InvalidTransaction));
    assert_eq!(engine.view(), before);
    malformed = value(&edit(&engine, "Y"));
    malformed["timestampMs"] = json!(9_007_199_254_740_992u64);
    assert_eq!(engine.dispatch(&malformed.to_string()), Err(EditorError::InvalidTransaction));
    assert_eq!(engine.view(), before);
    engine.undo().unwrap();
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>Hello</p>");
}
#[test]
fn readonly_blocks_replacement_snapshot_and_history_without_losing_contents() {
    let mut engine = Engine::new("", "<p>Hello</p>").unwrap();
    engine.dispatch(&edit(&engine, "X")).unwrap();
    let saved = engine.snapshot().unwrap();
    let before = engine.view();
    engine.set_read_only(true);
    assert_eq!(engine.replace("<p>Other</p>", false), Err(EditorError::ReadOnly));
    assert_eq!(engine.replace("# Other", true), Err(EditorError::ReadOnly));
    assert_eq!(engine.restore(&saved), Err(EditorError::ReadOnly));
    assert_eq!(engine.dispatch(&edit(&engine, "Y")), Err(EditorError::ReadOnly));
    assert_eq!(engine.undo(), Err(EditorError::ReadOnly));
    assert_eq!(engine.view(), before);
    engine.set_read_only(false);
    engine.undo().unwrap();
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>Hello</p>");
}
#[test]
fn invalid_snapshot_and_incomplete_flat_forest_do_not_clear_history() {
    let mut engine = Engine::new("", "<p>Hello</p>").unwrap();
    engine.dispatch(&edit(&engine, "X")).unwrap();
    let before = engine.view();
    assert!(engine.restore("{\"version\":999}").is_err());
    let view = value(&before);
    let request = json!({"version":1,"revision":view["revision"],"kind":"command","timestampMs":20,"steps":[{"type":"replaceChildren","path":[],"from":0,"to":1,"insert":[{"kind":"paragraph","attributes":{},"marks":[],"text":null,"children":2},{"kind":"text","attributes":{},"marks":[],"text":"partial","children":0}]}],"selection":null});
    assert_eq!(engine.dispatch(&request.to_string()), Err(EditorError::InvalidNode));
    assert_eq!(engine.view(), before);
    engine.undo().unwrap();
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>Hello</p>");
}
#[test]
fn grapheme_wire_boundary_spans_marks_but_rejects_cross_block_paths() {
    let engine = Engine::new("", "<p>a<strong>́</strong>👩‍💻</p><p>other</p>").unwrap();
    let request = json!({"paths":[[0,0],[0,1],[0,2]],"offset":0,"forward":true});
    assert_eq!(engine.boundary(&request.to_string()).unwrap(), 2);
    let request = json!({"paths":[[0,2],[1,0]],"offset":0,"forward":true});
    assert_eq!(engine.boundary(&request.to_string()), Err(EditorError::InvalidPosition));
}
#[test]
fn markdown_replacement_and_snapshot_restore_use_real_codec_and_clear_history() {
    let mut engine = Engine::new("", "<p>old</p>").unwrap();
    let saved = engine.snapshot().unwrap();
    engine.dispatch(&edit(&engine, "X")).unwrap();
    engine.replace("**new**", true).unwrap();
    assert!(value(&engine.html().unwrap())["content"].as_str().unwrap().contains("<strong>new</strong>"));
    assert!(value(&engine.markdown().unwrap())["content"].as_str().unwrap().contains("new"));
    assert_eq!(engine.undo(), Err(EditorError::HistoryEmpty));
    engine.restore(&saved).unwrap();
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>old</p>");
}
#[test]
fn escaped_lone_surrogate_is_rejected_as_encoding_error_before_commit() {
    let mut engine = Engine::new("", "<p>Hello</p>").unwrap();
    let before = engine.view();
    let request = edit(&engine, "SURROGATE").replace("SURROGATE", "\\ud800");
    assert_eq!(engine.dispatch(&request), Err(EditorError::InvalidEncoding));
    assert_eq!(engine.view(), before);
}
#[test]
fn replacement_and_snapshot_restore_never_reuse_a_wire_revision() {
    let mut engine = Engine::new("", "<p>A</p>").unwrap();
    let stale = edit(&engine, "X");
    let snapshot = engine.snapshot().unwrap();
    engine.replace("<p>B</p>", false).unwrap();
    assert_eq!(engine.dispatch(&stale), Err(EditorError::StaleRevision));
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>B</p>");
    let stale = edit(&engine, "Y");
    engine.restore(&snapshot).unwrap();
    assert_eq!(engine.dispatch(&stale), Err(EditorError::StaleRevision));
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>A</p>");
    engine.dispatch(&edit(&engine, "Z")).unwrap();
    assert_eq!(value(&engine.html().unwrap())["content"], "<p>ZA</p>");
}

#[test]
fn streamed_forest_and_rope_deltas_preserve_wire_records_and_escaped_unicode() {
    let mut engine = Engine::new("", "<p>Before</p>").unwrap();
    let text = "é😀\\\"\n\t".repeat(1200);
    let fragment = json!([
        {"kind":"paragraph","attributes":{},"marks":[],"text":null,"children":2},
        {"kind":"text","attributes":{},"marks":[{"kind":"strong","attributes":{}}],"text":text,"children":0},
        {"kind":"text","attributes":{},"marks":[],"text":"tail","children":0}
    ]);
    let request = json!({
        "version":1,"revision":0,"kind":"command","timestampMs":0,
        "selection":{"type":"text","anchor":{"path":[0,0],"offset":0},"head":{"path":[0,0],"offset":0}},
        "steps":[{"type":"replaceChildren","path":[],"from":0,"to":1,"insert":fragment}]
    });
    let change = value(&engine.dispatch(&request.to_string()).unwrap());
    assert_eq!(change["version"], 1);
    assert_eq!(change["revision"], 1);
    assert_eq!(change["deltas"][0], json!({"type":"children","path":[],"from":0,"to":1,"insert":fragment}));
    assert_eq!(change["selection"], request["selection"]);
    let view = value(&engine.view());
    assert_eq!(view["document"][0]["children"], 1);
    assert_eq!(&view["document"].as_array().unwrap()[1..], fragment.as_array().unwrap());
    let inserted = "漢字😀\\\"\n".repeat(1200);
    let request = json!({
        "version":1,"revision":1,"kind":"command","timestampMs":1,"selection":null,
        "steps":[{"type":"replaceText","path":[0,0],"from":0,"to":0,"insert":inserted}]
    });
    let change = value(&engine.dispatch(&request.to_string()).unwrap());
    assert_eq!(change["deltas"][0]["insert"], inserted);
    let undone = value(&engine.undo().unwrap());
    assert_eq!(undone["deltas"][0]["insert"], "");
    let redone = value(&engine.redo().unwrap());
    assert_eq!(redone["deltas"][0]["insert"], inserted);
    assert_eq!(value(&engine.view())["document"][2]["text"], format!("{inserted}{text}"));
}
