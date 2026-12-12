#![forbid(unsafe_code)]

use std::{cell::Cell, rc::Rc};
use wasm_editor_core::{EditorError, Result};
use wasm_editor_core::history::History;
use wasm_editor_core::interchange::{import_html, import_markdown, export_html, export_snapshot, import_snapshot};
use wasm_editor_core::limits::Limits;
use wasm_editor_core::model::{Attributes, Node};
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::schema::Schema;
use wasm_editor_core::transaction::{EditKind, State, Step, Transaction};

thread_local! {
    static SCHEMA: Schema = Schema::basic();
    static COUNTS: Cell<(u64, u64, u64)> = const { Cell::new((0, 0, 0)) };
    static EXPECTED_RUNS: Option<u64> = std::env::var("WASM_EDITOR_FUZZ_RUNS").ok().map(|value| value.parse().expect("positive fuzz run count"));
}

pub fn oracle_counts() -> (u64, u64, u64) { COUNTS.with(Cell::get) }

fn entered() {
    COUNTS.with(|counts| {
        let (executions, errors, rejected) = counts.get();
        counts.set((executions, errors, rejected.checked_add(1).expect("rejected counter overflow")));
    });
}

fn verified(expected_error: bool) {
    COUNTS.with(|counts| {
        let (executions, errors, rejected) = counts.get();
        let executions = executions.checked_add(1).expect("oracle counter overflow");
        let errors = errors + u64::from(expected_error);
        let rejected = rejected.checked_sub(1).expect("oracle must enter before verification");
        counts.set((executions, errors, rejected));
        EXPECTED_RUNS.with(|expected| {
            if executions % 100_000 == 0 { eprintln!("ORACLE_PROGRESS executions={executions} expected_errors={errors}"); }
            if Some(executions) == *expected {
                eprintln!("EXPECTED_ERROR_EXECUTIONS={errors}");
                eprintln!("ORACLE_EXECUTIONS={executions} REJECTED_EXECUTIONS={rejected}");
            }
        });
    });
}

fn first_position(node: &Node, schema: &Schema, path: &mut Vec<u32>) -> Option<Position> {
    if node.text_buffer().is_some() || schema.node_spec(node.kind()).ok()?.atom { return Some(Position { path: path.clone(), offset: 0 }); }
    for (index, child) in node.children().enumerate() { path.push(index as u32); if let Some(position) = first_position(child, schema, path) { return Some(position); } path.pop(); }
    None
}
fn state(root: Rc<Node>, schema: Schema, limits: Limits) -> Result<State> {
    let anchor = first_position(&root, &schema, &mut Vec::new()).expect("import must produce a selectable document");
    State::new(root, Selection::Text { head: anchor.clone(), anchor }, schema, limits)
}
fn initial_state(schema: &Schema, limits: &Limits) -> State {
    let root = Node::branch("doc", Attributes::new(), vec![Node::branch("paragraph", Attributes::new(), vec![Node::text("a🌍é", vec![]).unwrap()]).unwrap()]).unwrap();
    state(root, schema.clone(), limits.clone()).unwrap()
}

/// 成功と拒否の両方を検証し、未検証の早期 return を実行数に含めない。
/// Kiểm cả thành công lẫn từ chối, không tính lượt thoát sớm chưa được kiểm chứng.
pub fn codec(data: &[u8], markdown: bool) {
    entered();
    SCHEMA.with(|schema| {
        let input = String::from_utf8_lossy(data);
        let limits = Limits::default();
        let import = || if markdown { import_markdown(schema, &input, &limits) } else { import_html(schema, &input, &limits) };
        let expected_error = match import() {
            Ok(imported) => {
                let root = imported.root;
                let original = match state(root.clone(), schema.clone(), limits.clone()) {
                    Ok(state) => state,
                    Err(EditorError::QuotaExceeded) => {
                        let mut expanded = limits.clone();
                        expanded.max_snapshot_bytes = usize::MAX;
                        let expanded = state(root, schema.clone(), expanded).expect("only snapshot quota may reject an imported tree");
                        assert!(export_snapshot(&expanded).unwrap().len() > limits.max_snapshot_bytes);
                        verified(true);
                        return;
                    }
                    Err(error) => panic!("import produced invalid model: {error}"),
                };
                let html = export_html(&original).expect("accepted model must export").content;
                let imported = import_html(schema, &html, &limits).expect("canonical HTML must reload");
                let reloaded = state(imported.root, schema.clone(), limits.clone()).expect("canonical HTML must reload into State");
                assert_eq!(export_html(&reloaded).unwrap().content, html);
                let snapshot = export_snapshot(&original).expect("accepted model must snapshot");
                let reloaded = import_snapshot(schema.clone(), &snapshot, limits).expect("snapshot must reload");
                assert_eq!(export_html(&reloaded).unwrap().content, html);
                assert_eq!(reloaded.selection(), original.selection());
                false
            }
            Err(error) => {
                assert!(matches!(error, EditorError::InvalidEncoding | EditorError::InvalidNode | EditorError::InvalidAttribute | EditorError::InvalidMarkdown | EditorError::QuotaExceeded), "unexpected parser error: {error}");
                if !markdown && input.as_bytes().contains(&0) { assert_eq!(error, EditorError::InvalidEncoding); }
                else if input.len() > limits.max_input_bytes { assert_eq!(error, EditorError::QuotaExceeded); }
                assert_eq!(import().expect_err("rejected input must reject deterministically"), error);
                let sentinel = initial_state(schema, &limits);
                let before = export_snapshot(&sentinel).unwrap();
                let recovery = import_html(schema, "<p>a🌍é</p>", &limits).expect("rejection must not corrupt the shared schema or parser");
                let recovery = state(recovery.root, schema.clone(), limits).unwrap();
                assert_eq!(export_html(&sentinel).unwrap().content, export_html(&recovery).unwrap().content);
                assert_eq!(export_snapshot(&sentinel).unwrap(), before);
                true
            }
        };
        verified(expected_error);
    });
}

/// 任意の byte 命令でも失敗の atomic 性と Undo/Redo を比較するため data を受ける。
/// Nhận data để so sánh tính atomic khi lỗi và Undo/Redo với mọi lệnh byte.
pub fn transactions(data: &[u8]) {
    entered();
    SCHEMA.with(|schema| {
        let limits = Limits::default();
        let mut state = initial_state(schema, &limits);
        let mut history = History::new();
        let initial = data.is_empty().then(|| export_snapshot(&state).unwrap());
        let mut expected_error = false;
        for (index, instruction) in data.chunks(4).enumerate() {
            let before = export_snapshot(&state).unwrap();
            let before_undo = history.undo_len();
            let before_redo = history.redo_len();
            let op = instruction[0] % 5;
            let result = match op {
                0 => history.undo(&mut state),
                1 => history.redo(&mut state),
                _ => {
                    let from = u32::from(*instruction.get(1).unwrap_or(&0));
                    let to = u32::from(*instruction.get(2).unwrap_or(&0));
                    let insert = match instruction.get(3).copied().unwrap_or(0) % 4 { 0 => "", 1 => "🌍", 2 => "é", _ => "<&\"" };
                    let revision = state.revision().saturating_sub(u64::from(op == 4));
                    history.apply(&mut state, Transaction { revision, steps: vec![Step::ReplaceText { path: vec![0,0], from, to, insert: insert.into() }], selection: None, kind: EditKind::Command, timestamp_ms: index as u64 })
                }
            };
            if let Err(error) = result {
                assert!(matches!(error, EditorError::HistoryEmpty | EditorError::InvalidPosition | EditorError::InvalidTransaction | EditorError::StaleRevision | EditorError::QuotaExceeded), "unexpected transaction error: {error}");
                if op == 0 && before_undo == 0 || op == 1 && before_redo == 0 { assert_eq!(error, EditorError::HistoryEmpty); }
                assert_eq!(export_snapshot(&state).unwrap(), before);
                assert_eq!(history.undo_len(), before_undo);
                assert_eq!(history.redo_len(), before_redo);
                expected_error = true;
            } else if op >= 2 && result.as_ref().is_ok_and(|applied| !applied.inverse.is_empty()) {
                let after = export_html(&state).unwrap().content;
                let after_selection = state.selection().clone();
                history.undo(&mut state).expect("committed transaction must undo");
                let restored = import_snapshot(schema.clone(), &before, limits.clone()).unwrap();
                assert_eq!(export_html(&state).unwrap().content, export_html(&restored).unwrap().content);
                assert_eq!(state.selection(), restored.selection());
                history.redo(&mut state).expect("undone transaction must redo");
                assert_eq!(export_html(&state).unwrap().content, after);
                assert_eq!(state.selection(), &after_selection);
            }
        }
        if data.is_empty() {
            assert_eq!(history.undo(&mut state).unwrap_err(), EditorError::HistoryEmpty);
            assert_eq!(history.redo(&mut state).unwrap_err(), EditorError::HistoryEmpty);
            assert_eq!(&export_snapshot(&state).unwrap(), initial.as_ref().unwrap());
            expected_error = true;
        }
        let snapshot = export_snapshot(&state).unwrap();
        let restored = import_snapshot(schema.clone(), &snapshot, limits).unwrap();
        assert_eq!(export_html(&state).unwrap().content, export_html(&restored).unwrap().content);
        assert_eq!(state.selection(), restored.selection());
        verified(expected_error);
    });
}
