use std::rc::Rc;
use serde::Deserialize;
#[path = "engine_output.rs"]
mod output;
use wasm_editor_core::{EditorError, Result};
use wasm_editor_core::history::History;
use wasm_editor_core::interchange::{self, Diagnostic};
use wasm_editor_core::limits::Limits;
use wasm_editor_core::model::{Attributes, Mark, Node};
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::schema::Schema;
use wasm_editor_core::text::grapheme_boundary;
use wasm_editor_core::transaction::{AppliedTransaction, EditKind, State, Step, Transaction};

const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireMark { kind: String, attributes: Attributes }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireNode {
    kind: String,
    attributes: Attributes,
    marks: Vec<WireMark>,
    text: Option<String>,
    children: u32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WirePosition { path: Vec<u32>, offset: u32 }
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum WireSelection {
    Text { anchor: WirePosition, head: WirePosition },
    Cells { table: Vec<u32>, anchor: [u32; 2], head: [u32; 2] },
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum WireStep {
    ReplaceText { path: Vec<u32>, from: u32, to: u32, insert: String },
    ReplaceChildren { path: Vec<u32>, from: u32, to: u32, insert: Vec<WireNode> },
    SetMarks { path: Vec<u32>, marks: Vec<WireMark> },
    SetAttributes { path: Vec<u32>, attributes: Attributes },
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WireTransaction { version: u32, revision: u64, steps: Vec<WireStep>, selection: Option<WireSelection>, kind: String, timestamp_ms: u64 }

fn position(value: WirePosition, limits: &Limits) -> Result<Position> {
    if value.path.len() > limits.max_depth as usize { return Err(EditorError::QuotaExceeded); }
    Ok(Position { path: value.path, offset: value.offset })
}
fn selection(value: WireSelection, limits: &Limits) -> Result<Selection> {
    Ok(match value {
        WireSelection::Text { anchor, head } => Selection::Text { anchor: position(anchor, limits)?, head: position(head, limits)? },
        WireSelection::Cells { table, anchor, head } => {
            if table.len() > limits.max_depth as usize { return Err(EditorError::QuotaExceeded); }
            Selection::Cells { table, anchor, head }
        }
    })
}
fn marks(value: Vec<WireMark>) -> Vec<Mark> {
    value.into_iter().map(|value| Mark::new(value.kind, value.attributes)).collect()
}
fn forest(input: Vec<WireNode>, limits: &Limits) -> Result<Vec<Rc<Node>>> {
    if input.len() as u64 > limits.max_nodes { return Err(EditorError::QuotaExceeded); }
    let mut stack: Vec<(WireNode, Vec<Rc<Node>>)> = Vec::new();
    let mut roots = Vec::new();
    for wire in input {
        if stack.len() > limits.max_depth as usize { return Err(EditorError::QuotaExceeded); }
        if wire.children as u64 > limits.max_nodes || wire.text.is_some() && (wire.children != 0 || wire.kind != "text" || !wire.attributes.is_empty()) || wire.text.is_none() && !wire.marks.is_empty() {
            return Err(EditorError::InvalidNode);
        }
        stack.push((wire, Vec::new()));
        while stack.last().is_some_and(|(wire, children)| children.len() == wire.children as usize) {
            let (wire, children) = stack.pop().ok_or(EditorError::InvalidNode)?;
            let node = if let Some(text) = wire.text { Node::text(&text, marks(wire.marks))? } else { Node::branch(wire.kind, wire.attributes, children)? };
            if let Some((parent, children)) = stack.last_mut() {
                if children.len() >= parent.children as usize { return Err(EditorError::InvalidNode); }
                children.push(node);
            } else { roots.push(node); }
        }
    }
    if !stack.is_empty() { return Err(EditorError::InvalidNode); }
    Ok(roots)
}
fn caret(root: &Node, schema: &Schema, path: &mut Vec<u32>) -> Result<Position> {
    if root.text_buffer().is_some() || schema.node_spec(root.kind())?.atom { return Ok(Position { path: path.clone(), offset: 0 }); }
    for (index, child) in root.children().enumerate() {
        path.push(u32::try_from(index).map_err(|_| EditorError::Overflow)?);
        if let Ok(value) = caret(child, schema, path) { return Ok(value); }
        path.pop();
    }
    Err(EditorError::InvalidPosition)
}

// snapshot の文書内 revision が戻っても古い wire 操作を再利用させない。
// Không cho tái dùng thao tác wire cũ dù revision nội bộ tài liệu lùi khi nạp snapshot.
pub(crate) struct Engine { state: State, history: History, revision: u64, read_only: bool, diagnostics: Vec<Diagnostic> }
impl Engine {
    pub(crate) fn new(config: &str, html: &str) -> Result<Self> {
        let schema = if config.is_empty() { Schema::basic() } else { Schema::from_json_config(config)? };
        let limits = Limits::default();
        let imported = interchange::import_html(&schema, html, &limits)?;
        let anchor = caret(&imported.root, &schema, &mut Vec::new())?;
        let state = State::new(imported.root, Selection::Text { head: anchor.clone(), anchor }, schema, limits)?;
        Ok(Self { state, history: History::new(), revision: 0, read_only: false, diagnostics: imported.diagnostics })
    }
    pub(crate) fn html(&self) -> Result<String> {
        let output = interchange::export_html(&self.state)?;
        Ok(output::json(&output::Export { content: &output.content, diagnostics: output::Diagnostics(&output.diagnostics) }))
    }
    pub(crate) fn normalize_published_html(&self, html: &str) -> Result<String> {
        wasm_editor_core::publication::normalize(self.state.schema(), html, self.state.limits())
    }
    pub(crate) fn markdown(&self) -> Result<String> {
        let output = interchange::export_markdown(&self.state)?;
        Ok(output::json(&output::Export { content: &output.content, diagnostics: output::Diagnostics(&output.diagnostics) }))
    }
    pub(crate) fn snapshot(&self) -> Result<String> { interchange::export_snapshot(&self.state) }
    pub(crate) fn schema(&self) -> String { output::json(self.state.schema()) }
    pub(crate) fn restore(&mut self, snapshot: &str) -> Result<String> {
        if self.read_only { return Err(EditorError::ReadOnly); }
        let revision = self.next_revision()?;
        let candidate = interchange::import_snapshot(self.state.schema().clone(), snapshot, self.state.limits().clone())?;
        self.revision = revision;
        self.state = candidate;
        self.history = History::new();
        self.diagnostics.clear();
        Ok(self.view())
    }
    pub(crate) fn replace(&mut self, input: &str, markdown: bool) -> Result<String> {
        if self.read_only { return Err(EditorError::ReadOnly); }
        let revision = self.next_revision()?;
        let imported = if markdown { interchange::import_markdown(self.state.schema(), input, self.state.limits())? } else { interchange::import_html(self.state.schema(), input, self.state.limits())? };
        let anchor = caret(&imported.root, self.state.schema(), &mut Vec::new())?;
        let candidate = State::new(imported.root, Selection::Text { head: anchor.clone(), anchor }, self.state.schema().clone(), self.state.limits().clone())?;
        self.revision = revision;
        self.state = candidate;
        self.history = History::new();
        self.diagnostics = imported.diagnostics;
        Ok(self.view())
    }
    pub(crate) fn dispatch(&mut self, input: &str) -> Result<String> {
        if input.len() as u64 > self.state.limits().max_transaction_bytes { return Err(EditorError::QuotaExceeded); }
        let wire: WireTransaction = serde_json::from_str(input).map_err(|error| match error.classify() {
            serde_json::error::Category::Syntax | serde_json::error::Category::Eof | serde_json::error::Category::Io => EditorError::InvalidEncoding,
            serde_json::error::Category::Data => EditorError::InvalidTransaction,
        })?;
        if wire.version != 1 || wire.revision > MAX_SAFE_INTEGER || wire.timestamp_ms > MAX_SAFE_INTEGER { return Err(EditorError::InvalidTransaction); }
        if wire.revision != self.revision { return Err(EditorError::StaleRevision); }
        let revision = self.next_revision()?;
        let limits = self.state.limits();
        if wire.steps.len() > limits.max_steps as usize { return Err(EditorError::QuotaExceeded); }
        let kind = match wire.kind.as_str() { "typing" => EditKind::Typing, "delete" => EditKind::Delete, "composition" => EditKind::Composition, "paste" => EditKind::Paste, "import" => EditKind::Import, "command" => EditKind::Command, _ => return Err(EditorError::InvalidTransaction) };
        let steps = wire.steps.into_iter().map(|step| {
            let path = match &step {
                WireStep::ReplaceText { path, .. } | WireStep::ReplaceChildren { path, .. } | WireStep::SetMarks { path, .. } | WireStep::SetAttributes { path, .. } => path,
            };
            if path.len() > limits.max_depth as usize { return Err(EditorError::QuotaExceeded); }
            Ok(match step {
                WireStep::ReplaceText { path, from, to, insert } => Step::ReplaceText { path, from, to, insert },
                WireStep::ReplaceChildren { path, from, to, insert } => Step::ReplaceChildren { path, from, to, insert: forest(insert, limits)? },
                WireStep::SetMarks { path, marks: value } => Step::SetMarks { path, marks: marks(value) },
                WireStep::SetAttributes { path, attributes } => Step::SetAttributes { path, attributes },
            })
        }).collect::<Result<Vec<_>>>()?;
        let transaction = Transaction { revision: self.state.revision(), steps, selection: wire.selection.map(|value| selection(value, limits)).transpose()?, kind, timestamp_ms: wire.timestamp_ms };
        let applied = self.history.apply(&mut self.state, transaction)?;
        self.revision = revision;
        Ok(self.change(applied))
    }
    pub(crate) fn undo(&mut self) -> Result<String> { let revision = self.next_revision()?; let applied = self.history.undo(&mut self.state)?; self.revision = revision; Ok(self.change(applied)) }
    pub(crate) fn redo(&mut self) -> Result<String> { let revision = self.next_revision()?; let applied = self.history.redo(&mut self.state)?; self.revision = revision; Ok(self.change(applied)) }
    pub(crate) fn set_read_only(&mut self, value: bool) { self.read_only = value; self.state.set_read_only(value); }
    pub(crate) fn view(&self) -> String {
        output::json(&output::View {
            version: 1, revision: self.revision, document: output::Forest::Root(self.state.root()),
            selection: self.state.selection().into(), undo: self.history.undo_len(), redo: self.history.redo_len(),
            diagnostics: output::Diagnostics(&self.diagnostics),
        })
    }
    pub(crate) fn boundary(&self, input: &str) -> Result<u32> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Request { paths: Vec<Vec<u32>>, offset: u32, forward: bool }
        if input.len() > 64 * 1024 { return Err(EditorError::QuotaExceeded); }
        let request: Request = serde_json::from_str(input).map_err(|_| EditorError::InvalidPosition)?;
        if request.paths.is_empty() || request.paths.len() > 4096 { return Err(EditorError::InvalidPosition); }
        let mut previous: Option<&[u32]> = None;
        let mut buffers = Vec::new();
        for path in &request.paths {
            if path.len() > self.state.limits().max_depth as usize { return Err(EditorError::QuotaExceeded); }
            if let Some(previous) = previous {
                let (last, parent) = path.split_last().ok_or(EditorError::InvalidPosition)?;
                let (old, old_parent) = previous.split_last().ok_or(EditorError::InvalidPosition)?;
                if parent != old_parent || old.checked_add(1) != Some(*last) { return Err(EditorError::InvalidPosition); }
            }
            let node = self.state.root().at(path)?;
            buffers.push(node.text_buffer().ok_or(EditorError::InvalidPosition)?);
            previous = Some(path);
        }
        grapheme_boundary(&buffers, request.offset, request.forward)
    }
    fn next_revision(&self) -> Result<u64> { self.revision.checked_add(1).filter(|value| *value <= MAX_SAFE_INTEGER).ok_or(EditorError::Overflow) }
    fn change(&self, applied: AppliedTransaction) -> String {
        output::json(&output::Change {
            version: 1, revision: self.revision, deltas: output::Deltas(&applied.deltas),
            selection: self.state.selection().into(), undo: self.history.undo_len(), redo: self.history.redo_len(),
        })
    }
}
