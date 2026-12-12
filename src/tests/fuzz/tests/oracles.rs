use wasm_editor_fuzz::{codec, oracle_counts, transactions};

#[test]
fn rejected_html_checks_expected_encoding_and_counts_once() {
    let before = oracle_counts();
    codec(b"<p>before\0after</p>", false);
    assert_eq!(oracle_counts(), (before.0 + 1, before.1 + 1, 0));
    codec(b"<p>valid</p>", false);
    assert_eq!(oracle_counts(), (before.0 + 2, before.1 + 1, 0));
}

#[test]
fn oversized_markdown_checks_real_input_quota_without_truncation() {
    let before = oracle_counts();
    let input = vec![b'a'; 10 * 1024 * 1024 + 1];
    codec(&input, true);
    assert_eq!(oracle_counts(), (before.0 + 1, before.1 + 1, 0));
}

#[test]
fn empty_and_rejected_transactions_verify_atomicity_before_counting() {
    let before = oracle_counts();
    transactions(&[]);
    transactions(&[0, 0, 0, 0, 2, 255, 255, 1]);
    assert_eq!(oracle_counts(), (before.0 + 2, before.1 + 2, 0));
}

#[test]
fn lossy_utf8_and_successful_history_are_checked_not_filtered() {
    let before = oracle_counts();
    codec(&[0xff, b'a'], false);
    codec(&[0xff, b'a'], true);
    transactions(&[2, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0]);
    assert_eq!(oracle_counts().0, before.0 + 3);
    assert_eq!(oracle_counts().2, 0);
}
