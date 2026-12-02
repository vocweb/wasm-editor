use std::collections::VecDeque;
use imbl::{GenericVector, shared_ptr::RcK};
use crate::error::{EditorError, Result};
use crate::position::Selection;
use crate::transaction::{AppliedTransaction, EditKind, State, Step, Transaction};

#[derive(Clone, Debug)]
struct Group { inverse: GenericVector<Step, RcK>, before: Selection, after: Selection, bytes: u64, forward_bytes: u64, kind: EditKind, timestamp: u64, context: Option<Vec<u32>> }
/// 完全な逆操作群だけを保持し State の複製を避ける。例: `History::new()`。
/// Chỉ giữ nhóm thao tác đảo trọn vẹn để tránh sao chép State. Ví dụ: `History::new()`.
#[derive(Clone, Debug, Default)]
pub struct History { undo: VecDeque<Group>, redo: Vec<Group>, bytes: u64, expected_revision: Option<u64>, boundary: bool }
impl History {
    /// 空のセッション履歴を返す。例: `History::new()`。
    /// Trả lịch sử phiên rỗng. Ví dụ: `History::new()`.
    pub fn new() -> Self { Self::default() }
    /// Undo 群数を返し UI の可否判定に使う。例: `history.undo_len()`。
    /// Trả số nhóm Undo để UI kiểm khả năng thao tác. Ví dụ: `history.undo_len()`.
    pub fn undo_len(&self) -> usize { self.undo.len() }
    /// Redo 群数を返し UI の可否判定に使う。例: `history.redo_len()`。
    /// Trả số nhóm Redo để UI kiểm khả năng thao tác. Ví dụ: `history.redo_len()`.
    pub fn redo_len(&self) -> usize { self.redo.len() }
    /// 保持 payload を返し全プロセスメモリとは区別する。例: `history.payload_bytes()`。
    /// Trả payload giữ lại, phân biệt với bộ nhớ toàn tiến trình. Ví dụ: `history.payload_bytes()`.
    pub fn payload_bytes(&self) -> u64 { self.bytes }
    /// 次の操作との結合を明示的に止める。例: `history.break_group()`。
    /// Chủ động ngăn gộp với thao tác kế tiếp. Ví dụ: `history.break_group()`.
    pub fn break_group(&mut self) { self.boundary = true; }
    /// state と transaction を受け履歴予算も満たす場合だけ確定する。例: `history.apply(&mut state, transaction)`。
    /// Nhận state và transaction, chỉ chốt khi cả ngân sách lịch sử hợp lệ. Ví dụ: `history.apply(&mut state, transaction)`.
    /// 成功時は AppliedTransaction を返す。追跡中の revision と異なれば StaleRevision とし、失敗時は state と履歴を保つ。
    /// Trả AppliedTransaction khi thành công. Trả StaleRevision nếu khác revision đang theo dõi, giữ state và lịch sử khi thất bại.
    pub fn apply(&mut self, state: &mut State, transaction: Transaction) -> Result<AppliedTransaction> {
        self.check_revision(state)?;
        let forward_bytes = transaction.steps.iter().try_fold(0u64, |total, step| total.checked_add(step.payload_bytes()?).ok_or(EditorError::Overflow))?;
        let context = text_context(&transaction.steps);
        let kind = transaction.kind;
        let timestamp = transaction.timestamp_ms;
        let explicit_selection = transaction.selection.is_some();
        let mut candidate = state.clone();
        let applied = candidate.apply(transaction)?;
        if applied.inverse.is_empty() {
            self.boundary = true;
            self.expected_revision = Some(candidate.revision());
            *state = candidate;
            return Ok(applied);
        }
        // revision の桁が増えても Undo/Redo の両端を再生できる余白を確保する。
        // Dự phòng số chữ số revision để cả hai đầu Undo/Redo vẫn phát lại được khi revision tăng.
        for endpoint in [&*state, &candidate] {
            let maximum = crate::interchange::snapshot::state_size(endpoint.root(), endpoint.selection(), 9_007_199_254_740_991)?;
            if maximum > endpoint.limits().max_snapshot_bytes as u64 { return Err(EditorError::QuotaExceeded); }
        }
        let selection_break = explicit_selection && applied.mapping.map_selection(&applied.before_selection)? != applied.after_selection;
        let merge = !self.boundary && !selection_break && context.is_some() && matches!(kind, EditKind::Typing | EditKind::Delete) && self.undo.back().is_some_and(|group| group.kind == kind && group.context == context && timestamp.checked_sub(group.timestamp).is_some_and(|elapsed| elapsed <= 500) && group.after == applied.before_selection);
        let mut group = Group { inverse: applied.inverse.iter().cloned().collect(), before: applied.before_selection.clone(), after: applied.after_selection.clone(), bytes: retained_bytes(applied.inverse_bytes, &applied.before_selection, &applied.after_selection)?, forward_bytes, kind, timestamp, context };
        if merge {
            let previous = self.undo.back().ok_or(EditorError::HistoryEmpty)?;
            group.bytes = previous.bytes.checked_add(applied.inverse_bytes).and_then(|bytes| bytes.checked_sub(selection_bytes(&previous.after))).and_then(|bytes| bytes.checked_add(selection_bytes(&applied.after_selection))).ok_or(EditorError::Overflow)?;
            group.forward_bytes = previous.forward_bytes.checked_add(group.forward_bytes).ok_or(EditorError::Overflow)?;
            if group.bytes > candidate.limits().max_history_bytes || group.bytes > candidate.limits().max_transaction_bytes || group.inverse.len().checked_add(previous.inverse.len()).is_none_or(|length| length > candidate.limits().max_steps as usize) { return Err(EditorError::QuotaExceeded); }
            group.inverse.append(previous.inverse.clone());
            group.before = previous.before.clone();
        }
        let replay_bytes = retained_bytes(group.forward_bytes, &group.before, &group.after)?;
        if group.bytes > candidate.limits().max_history_bytes || replay_bytes > candidate.limits().max_history_bytes || group.forward_bytes > candidate.limits().max_transaction_bytes || candidate.limits().max_history_groups == 0 { return Err(EditorError::QuotaExceeded); }
        let removed_redo = self.redo.iter().try_fold(0u64, |total, group| total.checked_add(group.bytes).ok_or(EditorError::Overflow))?;
        let merged_bytes = if merge { self.undo.back().map_or(0, |group| group.bytes) } else { 0 };
        let bytes = self.bytes.checked_sub(removed_redo).and_then(|bytes| bytes.checked_sub(merged_bytes)).and_then(|bytes| bytes.checked_add(group.bytes)).ok_or(EditorError::Overflow)?;
        if merge { self.undo.pop_back(); }
        self.redo.clear();
        self.bytes = bytes;
        self.undo.push_back(group);
        while self.undo.len() > candidate.limits().max_history_groups as usize || self.bytes > candidate.limits().max_history_bytes {
            let previous = self.undo.pop_front().ok_or(EditorError::HistoryEmpty)?;
            self.bytes -= previous.bytes;
        }
        self.boundary = selection_break || context_is_structural(&applied);
        self.expected_revision = Some(candidate.revision());
        *state = candidate;
        Ok(applied)
    }
    /// state の直近群を逆適用し Selection を復元する。例: `history.undo(&mut state)`。
    /// Áp đảo nhóm gần nhất của state và phục hồi Selection. Ví dụ: `history.undo(&mut state)`.
    /// 成功時は AppliedTransaction、対象なしなら HistoryEmpty を返し、失敗時は state と履歴を保つ。
    /// Trả AppliedTransaction khi thành công, HistoryEmpty khi không có nhóm đích, giữ state và lịch sử khi thất bại.
    pub fn undo(&mut self, state: &mut State) -> Result<AppliedTransaction> {
        self.check_revision(state)?;
        let group = self.undo.back().ok_or(EditorError::HistoryEmpty)?;
        let mut candidate = state.clone();
        let applied = candidate.apply_history(Transaction { revision: state.revision(), steps: group.inverse.iter().cloned().collect(), selection: Some(group.before.clone()), kind: EditKind::Command, timestamp_ms: group.timestamp })?;
        let retained = retained_bytes(applied.inverse_bytes, &group.before, &group.after)?;
        let bytes = self.bytes.checked_sub(group.bytes).and_then(|bytes| bytes.checked_add(retained)).ok_or(EditorError::Overflow)?;
        if retained > candidate.limits().max_history_bytes { return Err(EditorError::QuotaExceeded); }
        let (bytes, undo_evicted, redo_evicted) = self.replay_budget(bytes, candidate.limits().max_history_bytes, true)?;
        let redo = Group { inverse: applied.inverse.iter().cloned().collect(), before: group.after.clone(), after: group.before.clone(), bytes: retained, forward_bytes: group.bytes - selection_bytes(&group.before) - selection_bytes(&group.after), kind: group.kind, timestamp: group.timestamp, context: None };
        self.undo.pop_back();
        for _ in 0..undo_evicted { self.undo.pop_front(); }
        self.redo.drain(..redo_evicted);
        self.redo.push(redo);
        self.bytes = bytes;
        self.boundary = true;
        self.expected_revision = Some(candidate.revision());
        *state = candidate;
        Ok(applied)
    }
    /// state に Redo 群を適用し Selection を復元する。例: `history.redo(&mut state)`。
    /// Áp nhóm Redo lên state và phục hồi Selection. Ví dụ: `history.redo(&mut state)`.
    /// 成功時は AppliedTransaction、対象なしなら HistoryEmpty を返し、失敗時は state と履歴を保つ。
    /// Trả AppliedTransaction khi thành công, HistoryEmpty khi không có nhóm đích, giữ state và lịch sử khi thất bại.
    pub fn redo(&mut self, state: &mut State) -> Result<AppliedTransaction> {
        self.check_revision(state)?;
        let group = self.redo.last().ok_or(EditorError::HistoryEmpty)?;
        let mut candidate = state.clone();
        let applied = candidate.apply_history(Transaction { revision: state.revision(), steps: group.inverse.iter().cloned().collect(), selection: Some(group.before.clone()), kind: EditKind::Command, timestamp_ms: group.timestamp })?;
        let retained = retained_bytes(applied.inverse_bytes, &group.before, &group.after)?;
        let bytes = self.bytes.checked_sub(group.bytes).and_then(|bytes| bytes.checked_add(retained)).ok_or(EditorError::Overflow)?;
        if retained > candidate.limits().max_history_bytes { return Err(EditorError::QuotaExceeded); }
        let (bytes, undo_evicted, redo_evicted) = self.replay_budget(bytes, candidate.limits().max_history_bytes, false)?;
        let undo = Group { inverse: applied.inverse.iter().cloned().collect(), before: group.after.clone(), after: group.before.clone(), bytes: retained, forward_bytes: group.bytes - selection_bytes(&group.before) - selection_bytes(&group.after), kind: group.kind, timestamp: group.timestamp, context: None };
        self.redo.pop();
        for _ in 0..undo_evicted { self.undo.pop_front(); }
        self.redo.drain(..redo_evicted);
        self.undo.push_back(undo);
        self.bytes = bytes;
        self.boundary = true;
        self.expected_revision = Some(candidate.revision());
        *state = candidate;
        Ok(applied)
    }
    fn replay_budget(&self, mut bytes: u64, limit: u64, undo: bool) -> Result<(u64, usize, usize)> {
        let mut undo_evicted = 0;
        let mut redo_evicted = 0;
        for group in self.undo.iter().take(self.undo.len().saturating_sub(usize::from(undo))) {
            if bytes <= limit { break; }
            bytes = bytes.checked_sub(group.bytes).ok_or(EditorError::Overflow)?;
            undo_evicted += 1;
        }
        for group in self.redo.iter().take(self.redo.len().saturating_sub(usize::from(!undo))) {
            if bytes <= limit { break; }
            bytes = bytes.checked_sub(group.bytes).ok_or(EditorError::Overflow)?;
            redo_evicted += 1;
        }
        if bytes > limit { return Err(EditorError::QuotaExceeded); }
        Ok((bytes, undo_evicted, redo_evicted))
    }
    fn check_revision(&self, state: &State) -> Result<()> { if self.expected_revision.is_some_and(|revision| revision != state.revision()) { Err(EditorError::StaleRevision) } else { Ok(()) } }
}
fn text_context(steps: &[Step]) -> Option<Vec<u32>> {
    let path = steps.first()?.path();
    if steps.iter().all(|step| matches!(step, Step::ReplaceText { .. } | Step::RestoreText { .. }) && step.path() == path) { Some(path.to_vec()) } else { None }
}
fn context_is_structural(applied: &AppliedTransaction) -> bool {
    applied.inverse.iter().any(|step| !matches!(step, Step::ReplaceText { .. } | Step::RestoreText { .. }))
}
fn selection_bytes(selection: &Selection) -> u64 {
    match selection {
        Selection::Text { anchor, head } => 16 + (anchor.path.len() as u64 + head.path.len() as u64) * 4,
        Selection::Cells { table, .. } => 24 + table.len() as u64 * 4,
    }
}
fn retained_bytes(inverse: u64, before: &Selection, after: &Selection) -> Result<u64> {
    inverse.checked_add(selection_bytes(before)).and_then(|bytes| bytes.checked_add(selection_bytes(after))).ok_or(EditorError::Overflow)
}
