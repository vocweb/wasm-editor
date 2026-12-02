#[test]
fn html_regressions_round_trip_through_real_policy() {
    wasm_editor_fuzz::codec(include_bytes!("../corpus/parser_html/mixed-content.html"), false);
}
#[test]
fn markdown_regressions_round_trip_through_real_policy() {
    wasm_editor_fuzz::codec(include_bytes!("../corpus/parser_markdown/mixed-content.md"), true);
}
#[test]
fn transaction_regressions_keep_atomicity_and_exact_history() {
    wasm_editor_fuzz::transactions(include_bytes!("../corpus/transaction/edits"));
    wasm_editor_fuzz::transactions(include_bytes!("../corpus/transaction/insert-undo-redo"));
}
