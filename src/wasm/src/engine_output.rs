use std::rc::Rc;
use serde::{Serialize, Serializer, ser::SerializeSeq};
use wasm_editor_core::interchange::Diagnostic;
use wasm_editor_core::model::{Attributes, Mark, Node};
use wasm_editor_core::position::{Position, Selection};
use wasm_editor_core::text::TextBuffer;
use wasm_editor_core::transaction::Delta;

pub(super) fn json(value: &impl Serialize) -> String {
    serde_json::to_string(value).expect("wire output contains only valid JSON values")
}

struct Text<'a>(&'a TextBuffer);
impl Serialize for Text<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> { serializer.collect_str(self.0) }
}

#[derive(Serialize)]
struct NodeRecord<'a> {
    kind: &'a str,
    attributes: &'a Attributes,
    marks: &'a [Mark],
    text: Option<Text<'a>>,
    children: usize,
}
fn node_records<S: SerializeSeq>(node: &Node, sequence: &mut S) -> Result<(), S::Error> {
    sequence.serialize_element(&NodeRecord {
        kind: node.kind(), attributes: node.attributes(), marks: node.marks(),
        text: node.text_buffer().map(Text), children: node.child_count(),
    })?;
    for child in node.children() { node_records(child, sequence)?; }
    Ok(())
}
pub(super) enum Forest<'a> { Root(&'a Node), Fragment(&'a [Rc<Node>]) }
impl Serialize for Forest<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut sequence = serializer.serialize_seq(None)?;
        match self {
            Self::Root(node) => node_records(node, &mut sequence)?,
            Self::Fragment(nodes) => for node in *nodes { node_records(node, &mut sequence)?; },
        }
        sequence.end()
    }
}

#[derive(Serialize)]
pub(super) struct WirePosition<'a> { path: &'a [u32], offset: u32 }
impl<'a> From<&'a Position> for WirePosition<'a> {
    fn from(value: &'a Position) -> Self { Self { path: &value.path, offset: value.offset } }
}
#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub(super) enum WireSelection<'a> {
    Text { anchor: WirePosition<'a>, head: WirePosition<'a> },
    Cells { table: &'a [u32], anchor: &'a [u32; 2], head: &'a [u32; 2] },
}
impl<'a> From<&'a Selection> for WireSelection<'a> {
    fn from(value: &'a Selection) -> Self {
        match value {
            Selection::Text { anchor, head } => Self::Text { anchor: anchor.into(), head: head.into() },
            Selection::Cells { table, anchor, head } => Self::Cells { table, anchor, head },
        }
    }
}

pub(super) struct Diagnostics<'a>(pub &'a [Diagnostic]);
impl Serialize for Diagnostics<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Entry<'a> { code: &'a str, message: &'a str }
        let mut sequence = serializer.serialize_seq(Some(self.0.len()))?;
        for diagnostic in self.0 { sequence.serialize_element(&Entry { code: diagnostic.code, message: diagnostic.message })?; }
        sequence.end()
    }
}
#[derive(Serialize)]
pub(super) struct Export<'a> { pub content: &'a str, pub diagnostics: Diagnostics<'a> }
#[derive(Serialize)]
pub(super) struct View<'a> {
    pub version: u32, pub revision: u64, pub document: Forest<'a>, pub selection: WireSelection<'a>,
    pub undo: usize, pub redo: usize, pub diagnostics: Diagnostics<'a>,
}
#[derive(Serialize)]
pub(super) struct Change<'a> {
    pub version: u32, pub revision: u64, pub deltas: Deltas<'a>, pub selection: WireSelection<'a>,
    pub undo: usize, pub redo: usize,
}
pub(super) struct Deltas<'a>(pub &'a [Delta]);
impl Serialize for Deltas<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        #[serde(tag = "type", rename_all = "camelCase")]
        enum Entry<'a> {
            Text { path: &'a [u32], from: u32, to: u32, insert: Text<'a> },
            Children { path: &'a [u32], from: u32, to: u32, insert: Forest<'a> },
            Marks { path: &'a [u32], marks: &'a [Mark] },
            Attributes { path: &'a [u32], attributes: &'a Attributes },
            Selection,
        }
        let mut sequence = serializer.serialize_seq(Some(self.0.len()))?;
        for delta in self.0 {
            let entry = match delta {
                Delta::Text { path, from, to, insert, .. } => Entry::Text { path, from: *from, to: *to, insert: Text(insert) },
                Delta::Children { path, from, to, fragment, .. } => Entry::Children { path, from: *from, to: *to, insert: Forest::Fragment(fragment) },
                Delta::Marks { path, marks } => Entry::Marks { path, marks },
                Delta::Attributes { path, attributes } => Entry::Attributes { path, attributes },
                Delta::Selection => Entry::Selection,
            };
            sequence.serialize_element(&entry)?;
        }
        sequence.end()
    }
}
