use std::rc::Rc;
use wasm_editor_core::error::EditorError;
use wasm_editor_core::history::History;
use wasm_editor_core::limits::Limits;
use wasm_editor_core::model::{Attributes, Mark, Node};
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::schema::Schema;
use wasm_editor_core::transaction::{EditKind, State, Step, Transaction};

fn caret(offset: u32) -> Selection {
    Selection::Text { anchor: Position { path: vec![0, 0], offset }, head: Position { path: vec![0, 0], offset } }
}
fn state(text: &str) -> State {
    let root = Node::branch("doc", Attributes::new(), vec![Node::branch("paragraph", Attributes::new(), vec![Node::text(text, vec![]).unwrap()]).unwrap()]).unwrap();
    State::new(root, caret(0), Schema::basic(), Limits::default()).unwrap()
}
fn edit(revision: u64, from: u32, to: u32, text: &str, time: u64) -> Transaction {
    Transaction { revision, steps: vec![Step::ReplaceText { path: vec![0, 0], from, to, insert: text.into() }], selection: None, kind: EditKind::Typing, timestamp_ms: time }
}
fn text(state: &State) -> String { state.root().at(&[0, 0]).unwrap().text_buffer().unwrap().to_text() }

#[test]
fn atomic_middle_failure_preserves_tree_selection_revision_and_history() {
    let mut state = state("abc");
    let old = state.root().clone();
    let mut history = History::new();
    let mut tx = edit(0, 1, 1, "x", 1);
    tx.steps.push(Step::ReplaceText { path: vec![9], from: 0, to: 0, insert: "bad".into() });
    assert_eq!(history.apply(&mut state, tx).unwrap_err(), EditorError::InvalidPosition);
    assert!(Rc::ptr_eq(&old, state.root()));
    assert_eq!(state.selection(), &caret(0));
    assert_eq!(state.revision(), 0);
    assert_eq!(history.undo_len(), 0);
}

#[test]
fn stale_readonly_and_quota_fail_without_commit() {
    let mut state = state("abc");
    assert_eq!(state.apply(edit(1, 0, 0, "x", 0)).unwrap_err(), EditorError::StaleRevision);
    state.set_read_only(true);
    assert_eq!(state.apply(edit(0, 0, 0, "x", 0)).unwrap_err(), EditorError::ReadOnly);
    state.set_read_only(false);
    let limits = Limits { max_transaction_bytes: 2, ..Limits::default() };
    let mut constrained = State::new(state.root().clone(), caret(0), Schema::basic(), limits).unwrap();
    assert_eq!(constrained.apply(edit(0, 0, 0, "long", 0)).unwrap_err(), EditorError::QuotaExceeded);
    assert_eq!(text(&constrained), "abc");
}

#[test]
fn text_mapping_preserves_orientation_and_unmodified_sibling_identity() {
    let mut state = state("a😀b");
    let mut tx = edit(0, 1, 3, "XYZ", 1);
    tx.selection = Some(Selection::Text { anchor: Position { path: vec![0, 0], offset: 4 }, head: Position { path: vec![0, 0], offset: 1 } });
    let applied = state.apply(tx).unwrap();
    assert_eq!(text(&state), "aXYZb");
    assert_eq!(applied.mapping.map_position(&Position { path: vec![0, 0], offset: 4 }).unwrap().offset, 5);
    assert_eq!(state.selection(), &Selection::Text { anchor: Position { path: vec![0, 0], offset: 4 }, head: Position { path: vec![0, 0], offset: 1 } });
    state.apply(Transaction { revision: 1, steps: applied.inverse, selection: Some(caret(0)), kind: EditKind::Command, timestamp_ms: 2 }).unwrap();
    assert_eq!(text(&state), "a😀b");
}

#[test]
fn typing_groups_and_undo_redo_restore_selection_and_clear_redo() {
    let mut state = state("");
    let mut history = History::new();
    history.apply(&mut state, edit(0, 0, 0, "a", 10)).unwrap();
    history.apply(&mut state, edit(1, 1, 1, "b", 510)).unwrap();
    assert_eq!(history.undo_len(), 1);
    history.undo(&mut state).unwrap();
    assert_eq!(text(&state), "");
    assert_eq!(state.selection(), &caret(0));
    history.redo(&mut state).unwrap();
    assert_eq!(text(&state), "ab");
    history.undo(&mut state).unwrap();
    history.apply(&mut state, edit(5, 0, 0, "z", 1000)).unwrap();
    assert_eq!(history.redo_len(), 0);
}

#[test]
fn marks_attributes_split_join_and_sharing_are_reversible() {
    let mut state = state("abc");
    let original = state.root().clone();
    let split = Step::ReplaceChildren { path: vec![0], from: 0, to: 1, insert: vec![Node::text("a", vec![Mark::new("strong", Attributes::new())]).unwrap(), Node::text("bc", vec![]).unwrap()] };
    let applied = state.apply(Transaction { revision: 0, steps: vec![split], selection: None, kind: EditKind::Command, timestamp_ms: 0 }).unwrap();
    assert_eq!(state.root().at(&[0]).unwrap().children().len(), 2);
    state.apply(Transaction { revision: 1, steps: applied.inverse, selection: Some(caret(0)), kind: EditKind::Command, timestamp_ms: 1 }).unwrap();
    assert_eq!(state.root(), &original);
    let mut attrs = Attributes::new();
    attrs.insert("protected".into(), wasm_editor_core::model::AttributeValue::Bool(true));
    state.apply(Transaction { revision: 2, steps: vec![Step::SetAttributes { path: vec![0], attributes: attrs }], selection: None, kind: EditKind::Command, timestamp_ms: 2 }).unwrap();
    assert_eq!(state.apply(edit(3, 0, 0, "x", 3)).unwrap_err(), EditorError::ReadOnly);
}

#[test]
fn invalid_mark_and_scalar_boundary_are_rejected() {
    let mut state = state("😀");
    assert_eq!(state.apply(edit(0, 1, 1, "x", 0)).unwrap_err(), EditorError::InvalidPosition);
    let tx = Transaction { revision: 0, steps: vec![Step::SetMarks { path: vec![0, 0], marks: vec![Mark::new("unknown", Attributes::new())] }], selection: None, kind: EditKind::Command, timestamp_ms: 0 };
    assert_eq!(state.apply(tx).unwrap_err(), EditorError::InvalidSchema);
    assert_eq!(state.revision(), 0);
}

fn paragraph(value: &str) -> Rc<Node> { Node::branch("paragraph", Attributes::new(), vec![Node::text(value, vec![]).unwrap()]).unwrap() }
fn cell(value: &str) -> Rc<Node> { Node::branch("cell", Attributes::new(), vec![paragraph(value)]).unwrap() }
fn row(values: &[&str]) -> Rc<Node> { Node::branch("row", Attributes::new(), values.iter().map(|value| cell(value)).collect()).unwrap() }
fn command(state: &State, steps: Vec<Step>, selection: Option<Selection>) -> Transaction { Transaction { revision: state.revision(), steps, selection, kind: EditKind::Command, timestamp_ms: 0 } }

#[test]
fn local_text_delta_shares_untouched_branches_and_updates_metrics() {
    let untouched = paragraph("stable");
    let root = Node::branch("doc", Attributes::new(), vec![paragraph("a"), untouched.clone()]).unwrap();
    let mut state = State::new(root.clone(), caret(0), Schema::basic(), Limits::default()).unwrap();
    let untouched = state.root().at(&[1]).unwrap().clone();
    let applied = state.apply(edit(0, 1, 1, "😀", 1)).unwrap();
    assert!(Rc::ptr_eq(state.root().at(&[1]).unwrap(), &untouched));
    assert_eq!(root.at(&[0, 0]).unwrap().text_buffer().unwrap().to_text(), "a");
    assert_eq!(state.root().metrics().utf8, root.metrics().utf8 + 4);
    assert_eq!(state.root().metrics().utf16, root.metrics().utf16 + 2);
    assert_eq!(state.root().metrics().nodes, 5);
    assert!(matches!(&applied.deltas[0], wasm_editor_core::transaction::Delta::Text { path, from: 1, to: 1, inserted_utf16: 2, insert } if path == &[0, 0] && insert.to_text() == "😀"));
}

#[test]
fn invalid_final_selection_is_atomic() {
    let mut state = state("abc");
    let root = state.root().clone();
    let mut tx = edit(0, 0, 0, "x", 0);
    tx.selection = Some(caret(99));
    assert_eq!(state.apply(tx).unwrap_err(), EditorError::InvalidPosition);
    assert!(Rc::ptr_eq(state.root(), &root));
    assert_eq!(state.revision(), 0);
}

#[test]
fn id_reference_and_attribute_domains_are_validated_atomically() {
    use wasm_editor_core::model::AttributeValue;
    let mut state = state("a");
    let mut id = Attributes::new();
    id.insert("id".into(), AttributeValue::Text("target".into()));
    state.apply(command(&state, vec![Step::SetAttributes { path: vec![0], attributes: id.clone() }], None)).unwrap();
    let with_reference = Node::branch("paragraph", Attributes::from([("reference".into(), AttributeValue::Text("target".into()))]), vec![Node::text("ref", vec![]).unwrap()]).unwrap();
    state.apply(command(&state, vec![Step::ReplaceChildren { path: vec![], from: 1, to: 1, insert: vec![with_reference] }], None)).unwrap();
    let root = state.root().clone();
    assert_eq!(state.apply(command(&state, vec![Step::SetAttributes { path: vec![1], attributes: id }], None)).unwrap_err(), EditorError::InvalidNode);
    assert_eq!(state.apply(command(&state, vec![Step::SetAttributes { path: vec![0], attributes: Attributes::new() }], None)).unwrap_err(), EditorError::InvalidNode);
    let invalid = Attributes::from([("protected".into(), AttributeValue::Text("yes".into()))]);
    assert_eq!(state.apply(command(&state, vec![Step::SetAttributes { path: vec![0], attributes: invalid }], None)).unwrap_err(), EditorError::InvalidAttribute);
    assert!(Rc::ptr_eq(state.root(), &root));
}

#[test]
fn grid_column_transaction_and_cells_selection_have_finite_coordinates() {
    let table = Node::branch("table", Attributes::new(), vec![row(&["a"]), row(&["b"])]).unwrap();
    let root = Node::branch("doc", Attributes::new(), vec![table]).unwrap();
    let cells = Selection::Cells { table: vec![0], anchor: [1, 0], head: [0, 0] };
    let mut state = State::new(root, cells.clone(), Schema::basic(), Limits::default()).unwrap();
    let steps = vec![Step::ReplaceChildren { path: vec![0, 0], from: 1, to: 1, insert: vec![cell("x")] }, Step::ReplaceChildren { path: vec![0, 1], from: 1, to: 1, insert: vec![cell("y")] }];
    let applied = state.apply(command(&state, steps, None)).unwrap();
    assert_eq!(state.selection(), &cells);
    assert_eq!(Schema::basic().grid(state.root().at(&[0]).unwrap(), &Limits::default()).unwrap(), vec![vec![[0, 0], [0, 1]], vec![[1, 0], [1, 1]]]);
    let bad = Selection::Cells { table: vec![0], anchor: [0, 2], head: [0, 0] };
    assert_eq!(state.apply(command(&state, vec![], Some(bad))).unwrap_err(), EditorError::InvalidPosition);
    state.apply(command(&state, applied.inverse, Some(cells))).unwrap();
    assert_eq!(state.root().at(&[0, 0]).unwrap().children().len(), 1);
}

#[test]
fn grid_spans_reject_holes_overlap_and_limits() {
    use wasm_editor_core::model::AttributeValue;
    let wide = Node::branch("cell", Attributes::from([("colspan".into(), AttributeValue::Integer(2))]), vec![paragraph("wide")]).unwrap();
    let table = Node::branch("table", Attributes::new(), vec![Node::branch("row", Attributes::new(), vec![wide]).unwrap(), row(&["x", "y"])]).unwrap();
    assert_eq!(Schema::basic().grid(&table, &Limits::default()).unwrap()[0], vec![[0, 0], [0, 0]]);
    let holes = Node::branch("table", Attributes::new(), vec![row(&["x", "y"]), row(&["z"])]).unwrap();
    assert_eq!(Schema::basic().grid(&holes, &Limits::default()).unwrap_err(), EditorError::InvalidNode);
    let limits = Limits { max_table_columns: 1, ..Limits::default() };
    assert_eq!(Schema::basic().grid(&table, &limits).unwrap_err(), EditorError::QuotaExceeded);
}

#[test]
fn history_selection_boundaries_and_whole_group_eviction() {
    let initial = state("");
    let limits = Limits { max_history_groups: 2, ..Limits::default() };
    let mut state = State::new(initial.root().clone(), caret(0), Schema::basic(), limits).unwrap();
    let mut history = History::new();
    history.apply(&mut state, edit(0, 0, 0, "a", 0)).unwrap();
    let selection_change = command(&state, vec![], Some(caret(0)));
    history.apply(&mut state, selection_change).unwrap();
    history.apply(&mut state, edit(2, 0, 0, "b", 1)).unwrap();
    history.break_group();
    history.apply(&mut state, edit(3, 0, 0, "c", 2)).unwrap();
    assert_eq!(history.undo_len(), 2);
    history.undo(&mut state).unwrap();
    assert_eq!(text(&state), "ba");
    history.undo(&mut state).unwrap();
    assert_eq!(text(&state), "a");
    assert_eq!(history.undo(&mut state).unwrap_err(), EditorError::HistoryEmpty);
}

#[test]
fn protected_descendants_cannot_be_removed_and_history_quota_is_atomic() {
    use wasm_editor_core::model::AttributeValue;
    let protected = Node::branch("paragraph", Attributes::from([("protected".into(), AttributeValue::Bool(true))]), vec![Node::text("locked", vec![]).unwrap()]).unwrap();
    let root = Node::branch("doc", Attributes::new(), vec![paragraph("open"), protected]).unwrap();
    let mut state = State::new(root, caret(0), Schema::basic(), Limits::default()).unwrap();
    let root = state.root().clone();
    assert_eq!(state.apply(command(&state, vec![Step::ReplaceChildren { path: vec![], from: 1, to: 2, insert: vec![] }], None)).unwrap_err(), EditorError::ReadOnly);
    assert!(Rc::ptr_eq(state.root(), &root));
    let initial = state;
    let limits = Limits { max_history_bytes: 31, ..Limits::default() };
    let mut state = State::new(initial.root().clone(), caret(0), Schema::basic(), limits).unwrap();
    let mut history = History::new();
    assert_eq!(history.apply(&mut state, edit(0, 0, 0, "x", 0)).unwrap_err(), EditorError::QuotaExceeded);
    assert_eq!(history.undo_len(), 0);
    assert_eq!(state.revision(), 0);
}

#[test]
fn marks_and_attributes_inverse_restore_exact_values() {
    use wasm_editor_core::model::AttributeValue;
    let mut state = state("abc");
    let original = state.root().clone();
    let applied = state.apply(command(&state, vec![Step::SetMarks { path: vec![0, 0], marks: vec![Mark::new("em", Attributes::new())] }, Step::SetAttributes { path: vec![0], attributes: Attributes::from([("id".into(), AttributeValue::Text("anchor".into()))]) }], None)).unwrap();
    assert_eq!(state.root().at(&[0, 0]).unwrap().marks()[0].kind, "em");
    assert_eq!(state.root().at(&[0]).unwrap().attributes().get("id"), Some(&AttributeValue::Text("anchor".into())));
    state.apply(command(&state, applied.inverse, Some(caret(0)))).unwrap();
    assert_eq!(state.root(), &original);
}

#[test]
fn deleting_a_selected_branch_moves_caret_to_existing_text() {
    let root = Node::branch("doc", Attributes::new(), vec![paragraph("one"), paragraph("two")]).unwrap();
    let selected = Selection::Text { anchor: Position { path: vec![1, 0], offset: 2 }, head: Position { path: vec![1, 0], offset: 1 } };
    let mut state = State::new(root, selected, Schema::basic(), Limits::default()).unwrap();
    state.apply(command(&state, vec![Step::ReplaceChildren { path: vec![], from: 1, to: 2, insert: vec![] }], None)).unwrap();
    assert_eq!(state.selection(), &caret(0));
    assert_eq!(text(&state), "one");
}

#[test]
fn composition_is_isolated_and_a_failed_merge_keeps_both_histories() {
    let initial = state("");
    let limits = Limits { max_steps: 1, ..Limits::default() };
    let mut state = State::new(initial.root().clone(), caret(0), Schema::basic(), limits).unwrap();
    let mut history = History::new();
    history.apply(&mut state, edit(0, 0, 0, "a", 1)).unwrap();
    let before = state.root().clone();
    assert_eq!(history.apply(&mut state, edit(1, 1, 1, "b", 2)).unwrap_err(), EditorError::QuotaExceeded);
    assert!(Rc::ptr_eq(state.root(), &before));
    assert_eq!(history.undo_len(), 1);
    let mut composition = edit(1, 1, 1, "語", 3);
    composition.kind = EditKind::Composition;
    history.apply(&mut state, composition).unwrap();
    assert_eq!(history.undo_len(), 2);
    history.undo(&mut state).unwrap();
    assert_eq!(text(&state), "a");
}

#[test]
fn readonly_allows_selection_only_but_denies_undo_without_history_loss() {
    let mut state = state("a");
    let mut history = History::new();
    history.apply(&mut state, edit(0, 1, 1, "b", 1)).unwrap();
    state.set_read_only(true);
    assert_eq!(history.undo(&mut state).unwrap_err(), EditorError::ReadOnly);
    assert_eq!(history.undo_len(), 1);
    let selection_only = command(&state, vec![], Some(caret(0)));
    history.apply(&mut state, selection_only).unwrap();
    assert_eq!(state.selection(), &caret(0));
    state.set_read_only(false);
    history.undo(&mut state).unwrap();
    assert_eq!(text(&state), "a");
}

#[test]
fn node_depth_and_step_quotas_reject_candidates() {
    let initial = state("a");
    assert_eq!(State::new(initial.root().clone(), caret(0), Schema::basic(), Limits { max_nodes: 2, ..Limits::default() }).unwrap_err(), EditorError::QuotaExceeded);
    assert_eq!(State::new(initial.root().clone(), caret(0), Schema::basic(), Limits { max_depth: 1, ..Limits::default() }).unwrap_err(), EditorError::QuotaExceeded);
    let mut constrained = State::new(initial.root().clone(), caret(0), Schema::basic(), Limits { max_steps: 0, ..Limits::default() }).unwrap();
    assert_eq!(constrained.apply(edit(0, 0, 0, "b", 1)).unwrap_err(), EditorError::QuotaExceeded);
}

#[test]
fn history_rejects_an_edit_whose_redo_payload_cannot_fit() {
    let initial = state("");
    let limits = Limits { max_history_bytes: 120, ..Limits::default() };
    let mut state = State::new(initial.root().clone(), caret(0), Schema::basic(), limits).unwrap();
    let mut history = History::new();
    assert_eq!(history.apply(&mut state, edit(0, 0, 0, &"x".repeat(80), 0)).unwrap_err(), EditorError::QuotaExceeded);
    assert_eq!(state.revision(), 0);
    assert_eq!(text(&state), "");
    assert_eq!(history.undo_len(), 0);
}

#[test]
fn ordered_deltas_capture_each_intermediate_payload() {
    use wasm_editor_core::model::AttributeValue;
    use wasm_editor_core::transaction::Delta;
    let mut state = state("a");
    let applied = state.apply(command(&state, vec![
        Step::ReplaceText { path: vec![0, 0], from: 1, to: 1, insert: "x".into() },
        Step::ReplaceText { path: vec![0, 0], from: 1, to: 2, insert: "".into() },
        Step::SetMarks { path: vec![0, 0], marks: vec![Mark::new("strong", Attributes::new())] },
        Step::SetMarks { path: vec![0, 0], marks: vec![] },
        Step::SetAttributes { path: vec![0], attributes: Attributes::from([("id".into(), AttributeValue::Text("first".into()))]) },
        Step::SetAttributes { path: vec![0], attributes: Attributes::from([("id".into(), AttributeValue::Text("last".into()))]) },
    ], None)).unwrap();
    assert_eq!(text(&state), "a");
    assert!(matches!(&applied.deltas[0], Delta::Text { insert, .. } if insert.to_text() == "x"));
    assert!(matches!(&applied.deltas[1], Delta::Text { insert, .. } if insert.is_empty()));
    assert!(matches!(&applied.deltas[2], Delta::Marks { marks, .. } if marks[0].kind == "strong"));
    assert!(matches!(&applied.deltas[3], Delta::Marks { marks, .. } if marks.is_empty()));
    assert!(matches!(&applied.deltas[4], Delta::Attributes { attributes, .. } if attributes.get("id") == Some(&AttributeValue::Text("first".into()))));
    assert!(matches!(&applied.deltas[5], Delta::Attributes { attributes, .. } if attributes.get("id") == Some(&AttributeValue::Text("last".into()))));
}

#[test]
fn trusted_history_replays_protected_creation_without_public_bypass() {
    use wasm_editor_core::model::AttributeValue;
    let mut state = state("open");
    let mut history = History::new();
    let protected = Node::branch("paragraph", Attributes::from([("protected".into(), AttributeValue::Bool(true))]), vec![Node::text("field", vec![]).unwrap()]).unwrap();
    let insert = command(&state, vec![Step::ReplaceChildren { path: vec![], from: 1, to: 1, insert: vec![protected] }], None);
    history.apply(&mut state, insert).unwrap();
    assert_eq!(state.apply(command(&state, vec![Step::ReplaceChildren { path: vec![], from: 1, to: 2, insert: vec![] }], None)).unwrap_err(), EditorError::ReadOnly);
    history.undo(&mut state).unwrap();
    assert_eq!(state.root().children().len(), 1);
    history.redo(&mut state).unwrap();
    assert!(state.root().at(&[1]).unwrap().is_protected());
    let protect = command(&state, vec![Step::SetAttributes { path: vec![0], attributes: Attributes::from([("protected".into(), AttributeValue::Bool(true))]) }], None);
    history.apply(&mut state, protect).unwrap();
    history.undo(&mut state).unwrap();
    assert!(!state.root().at(&[0]).unwrap().is_protected());
    history.redo(&mut state).unwrap();
    assert!(state.root().at(&[0]).unwrap().is_protected());
}

#[test]
fn cell_selection_must_include_whole_merged_cells() {
    use wasm_editor_core::model::AttributeValue;
    let merged = Node::branch("cell", Attributes::from([("rowspan".into(), AttributeValue::Integer(2)), ("colspan".into(), AttributeValue::Integer(2))]), vec![paragraph("merged")]).unwrap();
    let table = Node::branch("table", Attributes::new(), vec![Node::branch("row", Attributes::new(), vec![merged]).unwrap(), Node::branch("row", Attributes::new(), vec![]).unwrap()]).unwrap();
    let root = Node::branch("doc", Attributes::new(), vec![table]).unwrap();
    let closed = Selection::Cells { table: vec![0], anchor: [1, 1], head: [0, 0] };
    let mut state = State::new(root, closed.clone(), Schema::basic(), Limits::default()).unwrap();
    let partial = Selection::Cells { table: vec![0], anchor: [0, 0], head: [0, 0] };
    assert_eq!(state.apply(command(&state, vec![], Some(partial))).unwrap_err(), EditorError::InvalidPosition);
    assert_eq!(state.selection(), &closed);
}

#[test]
fn undo_payload_growth_evicts_only_complete_old_groups() {
    let initial = state("");
    let limits = Limits { max_history_bytes: 300, ..Limits::default() };
    let mut state = State::new(initial.root().clone(), caret(0), Schema::basic(), limits).unwrap();
    let mut history = History::new();
    for index in 0..3 {
        history.break_group();
        history.apply(&mut state, edit(index, (index * 40) as u32, (index * 40) as u32, &"x".repeat(40), index)).unwrap();
    }
    assert_eq!(history.undo_len(), 3);
    history.undo(&mut state).unwrap();
    assert_eq!(text(&state), "x".repeat(80));
    assert_eq!(history.undo_len(), 1);
    assert_eq!(history.redo_len(), 1);
    assert!(history.payload_bytes() <= 300);
}

#[test]
fn deleting_selected_table_does_not_retarget_cells_to_another_table() {
    let first = Node::branch("table", Attributes::new(), vec![row(&["first"])]).unwrap();
    let second = Node::branch("table", Attributes::new(), vec![row(&["second"])]).unwrap();
    let root = Node::branch("doc", Attributes::new(), vec![first, second]).unwrap();
    let mut state = State::new(root, Selection::Cells { table: vec![0], anchor: [0, 0], head: [0, 0] }, Schema::basic(), Limits::default()).unwrap();
    state.apply(command(&state, vec![Step::ReplaceChildren { path: vec![], from: 0, to: 1, insert: vec![] }], None)).unwrap();
    assert_eq!(state.selection(), &Selection::Text { anchor: Position { path: vec![0, 0, 0, 0, 0], offset: 0 }, head: Position { path: vec![0, 0, 0, 0, 0], offset: 0 } });
}
