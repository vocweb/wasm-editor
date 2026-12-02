use std::borrow::Cow;
use std::cell::RefCell;

use html5ever::tendril::{StrTendril, TendrilSink};
use html5ever::tree_builder::{ElementFlags, NodeOrText, QuirksMode, TreeSink};
use html5ever::{Attribute, QualName, local_name, ns};

use crate::error::EditorError;

const INPUT_CHUNK_BYTES: usize = 256;

#[derive(Debug)]
pub(crate) enum RawKind {
    Document,
    Element { name: QualName, attrs: Vec<Attribute> },
    Text(StrTendril),
    Other,
}

#[derive(Debug)]
pub(crate) struct RawNode {
    pub kind: RawKind,
    pub children: Vec<usize>,
}

#[derive(Debug)]
pub(crate) struct ParsedDom {
    pub nodes: Vec<RawNode>,
    pub root: usize,
}

// 名前をハンドル自身に保持し、一時的な可変借用をパーサーへ返さない。
// Giữ tên ngay trong handle để không trả mượn tạm từ vùng dữ liệu khả biến cho parser.
#[derive(Clone)]
struct Handle {
    index: usize,
    name: QualName,
}

struct Entry {
    kind: RawKind,
    parent: Option<usize>,
    previous: Option<usize>,
    next: Option<usize>,
    first: Option<usize>,
    last: Option<usize>,
    template: Option<Handle>,
    template_owner: Option<usize>,
    mathml_integration: bool,
}

struct Arena {
    nodes: Vec<Entry>,
    max_nodes: u64,
    max_depth: u32,
    max_bytes: usize,
    payload_bytes: usize,
    error: Option<EditorError>,
}

impl Arena {
    fn fail(&mut self, error: EditorError) {
        self.error.get_or_insert(error);
    }

    fn charge(&mut self, bytes: usize) -> bool {
        if self.error.is_some() {
            return false;
        }
        match self.payload_bytes.checked_add(bytes) {
            Some(total) if total <= self.max_bytes => {
                self.payload_bytes = total;
                true
            }
            Some(_) => {
                self.fail(EditorError::QuotaExceeded);
                false
            }
            None => {
                self.fail(EditorError::Overflow);
                false
            }
        }
    }

    fn allocate(&mut self, kind: RawKind) -> Handle {
        let index = self.nodes.len();
        match u64::try_from(index) {
            Ok(count) if count < self.max_nodes => {}
            Ok(_) => self.fail(EditorError::QuotaExceeded),
            Err(_) => self.fail(EditorError::Overflow),
        }
        let name = match &kind {
            RawKind::Element { name, .. } => name.clone(),
            _ => QualName::new(None, ns!(html), local_name!("html")),
        };
        self.nodes.push(Entry {
            kind,
            parent: None,
            previous: None,
            next: None,
            first: None,
            last: None,
            template: None,
            template_owner: None,
            mathml_integration: false,
        });
        Handle { index, name }
    }

    fn charge_attributes(&mut self, attrs: &[Attribute]) -> bool {
        for attr in attrs {
            for bytes in [
                attr.name.local.len(),
                attr.name.prefix.as_ref().map_or(0, |prefix| prefix.len()),
                attr.value.len(),
            ] {
                if !self.charge(bytes) {
                    return false;
                }
            }
        }
        self.error.is_none()
    }

    fn detach(&mut self, index: usize) {
        let parent = self.nodes[index].parent;
        let previous = self.nodes[index].previous;
        let next = self.nodes[index].next;
        if let Some(previous) = previous {
            self.nodes[previous].next = next;
        } else if let Some(parent) = parent {
            self.nodes[parent].first = next;
        }
        if let Some(next) = next {
            self.nodes[next].previous = previous;
        } else if let Some(parent) = parent {
            self.nodes[parent].last = previous;
        }
        let entry = &mut self.nodes[index];
        entry.parent = None;
        entry.previous = None;
        entry.next = None;
    }

    fn check_attachment_depth(&mut self, parent: usize, child: usize) {
        if self.error.is_some() {
            return;
        }
        let mut depth = 1_u32;
        let mut ancestor = Some(parent);
        while let Some(index) = ancestor {
            let entry = &self.nodes[index];
            ancestor = entry.parent.or(entry.template_owner);
            if ancestor.is_some() {
                let Some(next_depth) = depth.checked_add(1) else {
                    self.fail(EditorError::Overflow);
                    return;
                };
                depth = next_depth;
            }
            if depth > self.max_depth {
                self.fail(EditorError::QuotaExceeded);
                return;
            }
        }
        if depth > self.max_depth {
            self.fail(EditorError::QuotaExceeded);
            return;
        }
        // 移動された部分木をリンクだけで走査し、幅に比例する一時領域を避ける。
        // Duyệt cây con được chuyển bằng liên kết để tránh bộ nhớ tạm tăng theo chiều rộng.
        let mut index = child;
        loop {
            if depth > self.max_depth {
                self.fail(EditorError::QuotaExceeded);
                return;
            }
            let entry = &self.nodes[index];
            if let Some(first) = entry.first.or_else(|| entry.template.as_ref().map(|handle| handle.index)) {
                let Some(next_depth) = depth.checked_add(1) else {
                    self.fail(EditorError::Overflow);
                    return;
                };
                depth = next_depth;
                index = first;
                continue;
            }
            loop {
                if index == child {
                    return;
                }
                let entry = &self.nodes[index];
                let Some(owner) = entry.parent.or(entry.template_owner) else {
                    self.fail(EditorError::InvalidNode);
                    return;
                };
                let next = entry.next.or_else(|| {
                    self.nodes[owner].template.as_ref()
                        .filter(|handle| handle.index != index)
                        .map(|handle| handle.index)
                });
                if let Some(next) = next {
                    index = next;
                    break;
                }
                index = owner;
                let Some(parent_depth) = depth.checked_sub(1) else {
                    self.fail(EditorError::Overflow);
                    return;
                };
                depth = parent_depth;
            }
        }
    }

    fn insert_node(&mut self, parent: usize, before: Option<usize>, child: usize) {
        if before == Some(child) || parent == child {
            self.fail(EditorError::InvalidNode);
            return;
        }
        self.check_attachment_depth(parent, child);
        self.detach(child);
        let previous = before.map_or(self.nodes[parent].last, |index| self.nodes[index].previous);
        {
            let entry = &mut self.nodes[child];
            entry.parent = Some(parent);
            entry.previous = previous;
            entry.next = before;
        }
        if let Some(previous) = previous {
            self.nodes[previous].next = Some(child);
        } else {
            self.nodes[parent].first = Some(child);
        }
        if let Some(before) = before {
            self.nodes[before].previous = Some(child);
        } else {
            self.nodes[parent].last = Some(child);
        }
    }

    fn insert(&mut self, parent: usize, before: Option<usize>, child: NodeOrText<Handle>) {
        match child {
            NodeOrText::AppendNode(child) => self.insert_node(parent, before, child.index),
            NodeOrText::AppendText(text) => {
                if text.is_empty() || !self.charge(text.len()) {
                    return;
                }
                let previous = before.map_or(self.nodes[parent].last, |index| self.nodes[index].previous);
                if let Some(previous) = previous
                    && let RawKind::Text(existing) = &mut self.nodes[previous].kind {
                    existing.push_tendril(&text);
                    return;
                }
                let child = self.allocate(RawKind::Text(text));
                self.insert_node(parent, before, child.index);
            }
        }
    }

    fn into_dom(mut self) -> crate::Result<ParsedDom> {
        if let Some(error) = self.error {
            return Err(error);
        }
        let mut nodes = Vec::with_capacity(self.nodes.len());
        for index in 0..self.nodes.len() {
            let mut children = Vec::new();
            let mut child = self.nodes[index].first;
            while let Some(index) = child {
                children.push(index);
                child = self.nodes[index].next;
            }
            nodes.push(RawNode {
                kind: std::mem::replace(&mut self.nodes[index].kind, RawKind::Other),
                children,
            });
        }
        Ok(ParsedDom { nodes, root: 0 })
    }
}

struct BoundedSink {
    arena: RefCell<Arena>,
    document: Handle,
}

impl BoundedSink {
    fn new(max_bytes: usize, max_nodes: u64, max_depth: u32) -> Self {
        let mut arena = Arena {
            nodes: Vec::new(),
            max_nodes,
            max_depth,
            max_bytes,
            payload_bytes: 0,
            error: None,
        };
        let document = arena.allocate(RawKind::Document);
        Self { arena: RefCell::new(arena), document }
    }

    fn error(&self) -> Option<EditorError> {
        self.arena.borrow().error
    }
}

impl TreeSink for BoundedSink {
    type Handle = Handle;
    type Output = crate::Result<ParsedDom>;
    type ElemName<'a> = &'a QualName;

    fn finish(self) -> Self::Output {
        self.arena.into_inner().into_dom()
    }

    fn parse_error(&self, _message: Cow<'static, str>) {}

    fn get_document(&self) -> Handle {
        self.document.clone()
    }

    fn elem_name<'a>(&'a self, target: &'a Handle) -> Self::ElemName<'a> {
        &target.name
    }

    fn create_element(&self, name: QualName, mut attrs: Vec<Attribute>, flags: ElementFlags) -> Handle {
        let mut arena = self.arena.borrow_mut();
        if !arena.charge_attributes(&attrs) {
            attrs.clear();
        }
        let element = arena.allocate(RawKind::Element { name, attrs });
        arena.nodes[element.index].mathml_integration = flags.mathml_annotation_xml_integration_point;
        if flags.template {
            let contents = arena.allocate(RawKind::Document);
            arena.nodes[contents.index].template_owner = Some(element.index);
            arena.nodes[element.index].template = Some(contents);
        }
        element
    }

    fn create_comment(&self, _text: StrTendril) -> Handle {
        self.arena.borrow_mut().allocate(RawKind::Other)
    }

    fn create_pi(&self, _target: StrTendril, _data: StrTendril) -> Handle {
        self.arena.borrow_mut().allocate(RawKind::Other)
    }

    fn append(&self, parent: &Handle, child: NodeOrText<Handle>) {
        self.arena.borrow_mut().insert(parent.index, None, child);
    }

    fn append_based_on_parent_node(&self, element: &Handle, previous: &Handle, child: NodeOrText<Handle>) {
        let mut arena = self.arena.borrow_mut();
        if let Some(parent) = arena.nodes[element.index].parent {
            arena.insert(parent, Some(element.index), child);
        } else {
            arena.insert(previous.index, None, child);
        }
    }

    fn append_doctype_to_document(&self, _name: StrTendril, _public_id: StrTendril, _system_id: StrTendril) {
        let mut arena = self.arena.borrow_mut();
        let doctype = arena.allocate(RawKind::Other);
        arena.insert_node(self.document.index, None, doctype.index);
    }

    fn get_template_contents(&self, target: &Handle) -> Handle {
        let mut arena = self.arena.borrow_mut();
        if let Some(contents) = &arena.nodes[target.index].template {
            return contents.clone();
        }
        arena.fail(EditorError::InvalidNode);
        let contents = arena.allocate(RawKind::Document);
        arena.nodes[contents.index].template_owner = Some(target.index);
        arena.nodes[target.index].template = Some(contents.clone());
        contents
    }

    fn same_node(&self, left: &Handle, right: &Handle) -> bool {
        left.index == right.index
    }

    fn set_quirks_mode(&self, _mode: QuirksMode) {}

    fn append_before_sibling(&self, sibling: &Handle, child: NodeOrText<Handle>) {
        let mut arena = self.arena.borrow_mut();
        if let Some(parent) = arena.nodes[sibling.index].parent {
            arena.insert(parent, Some(sibling.index), child);
        } else {
            arena.fail(EditorError::InvalidNode);
        }
    }

    fn add_attrs_if_missing(&self, target: &Handle, attrs: Vec<Attribute>) {
        let mut arena = self.arena.borrow_mut();
        if !arena.charge_attributes(&attrs) {
            return;
        }
        if let RawKind::Element { attrs: existing, .. } = &mut arena.nodes[target.index].kind {
            for attr in attrs {
                if !existing.iter().any(|existing| existing.name == attr.name) {
                    existing.push(attr);
                }
            }
        } else {
            arena.fail(EditorError::InvalidNode);
        }
    }

    fn remove_from_parent(&self, target: &Handle) {
        self.arena.borrow_mut().detach(target.index);
    }

    fn reparent_children(&self, node: &Handle, new_parent: &Handle) {
        let mut arena = self.arena.borrow_mut();
        let mut child = arena.nodes[node.index].first;
        while let Some(index) = child {
            child = arena.nodes[index].next;
            arena.insert_node(new_parent.index, None, index);
        }
    }

    fn is_mathml_annotation_xml_integration_point(&self, handle: &Handle) -> bool {
        self.arena.borrow().nodes[handle.index].mathml_integration
    }

    fn allow_declarative_shadow_roots(&self, _parent: &Handle) -> bool {
        false
    }
}

pub(crate) fn parse_fragment(input: &str, max_bytes: usize, max_nodes: u64, max_depth: u32) -> crate::Result<ParsedDom> {
    if input.as_bytes().contains(&0) {
        return Err(EditorError::InvalidEncoding);
    }
    if input.len() > max_bytes || max_nodes < 3 || max_depth == 0 {
        return Err(EditorError::QuotaExceeded);
    }
    // 置換文字で最大三倍に膨らむ入力でも、依存先の u32 長さを溢れさせない。
    // Ngăn tràn độ dài u32 của thư viện kể cả khi ký tự thay thế làm đầu vào nở tối đa ba lần.
    if input.len().checked_mul(3).is_none_or(|bytes| u32::try_from(bytes).is_err()) {
        return Err(EditorError::Overflow);
    }
    let sink = BoundedSink::new(max_bytes, max_nodes, max_depth);
    let mut parser = html5ever::parse_fragment(
        sink,
        html5ever::ParseOpts {
            tokenizer: html5ever::tokenizer::TokenizerOpts {
                max_attributes: Some(128),
                ..Default::default()
            },
            ..Default::default()
        },
        QualName::new(None, ns!(html), local_name!("body")),
        Vec::new(),
        false,
    );
    if let Some(error) = parser.tokenizer.sink.sink.error() {
        return Err(error);
    }
    let mut remaining = input;
    while !remaining.is_empty() {
        let mut end = remaining.len().min(INPUT_CHUNK_BYTES);
        while !remaining.is_char_boundary(end) {
            end -= 1;
        }
        // コールバックは中断できないため、小片ごとに失敗を確認して EOF 処理も省く。
        // Callback không thể dừng trực tiếp nên kiểm tra lỗi sau từng mảnh nhỏ và bỏ cả xử lý EOF khi lỗi.
        parser.process(StrTendril::from_slice(&remaining[..end]));
        if parser.tokenizer.attribute_limit_exceeded() {
            return Err(EditorError::QuotaExceeded);
        }
        if let Some(error) = parser.tokenizer.sink.sink.error() {
            return Err(error);
        }
        remaining = &remaining[end..];
    }
    // finish はパーサーを消費するため、EOF を直接処理して違反を確認してから所有権を渡す。
    // Vì finish tiêu thụ parser, xử lý EOF trực tiếp rồi kiểm tra vi phạm trước khi chuyển quyền sở hữu.
    parser.tokenizer.end();
    if parser.tokenizer.attribute_limit_exceeded() {
        return Err(EditorError::QuotaExceeded);
    }
    parser.tokenizer.sink.sink.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(input: &str) -> ParsedDom {
        parse_fragment(input, input.len().max(1), 10_000, 128).expect("bounded fragment")
    }

    fn elements(dom: &ParsedDom, local: &str) -> Vec<usize> {
        dom.nodes.iter().enumerate().filter_map(|(index, node)| match &node.kind {
            RawKind::Element { name, .. } if name.local.as_ref() == local => Some(index),
            _ => None,
        }).collect()
    }

    fn text(dom: &ParsedDom, index: usize) -> String {
        match &dom.nodes[index].kind {
            RawKind::Text(value) => value.to_string(),
            _ => dom.nodes[index].children.iter().map(|child| text(dom, *child)).collect(),
        }
    }

    #[test]
    fn html5_repairs_blocks_and_decodes_character_references() {
        let dom = parsed("<p>one<div>two</div>three &amp; &#x1f600;");
        let html = elements(&dom, "html")[0];
        let paragraph = elements(&dom, "p")[0];
        let block = elements(&dom, "div")[0];
        assert_eq!(dom.nodes[dom.root].children, [html]);
        assert_eq!(dom.nodes[html].children[..2], [paragraph, block]);
        assert_eq!(text(&dom, paragraph), "one");
        assert_eq!(text(&dom, html), "onetwothree & 😀");
    }

    #[test]
    fn foster_parenting_preserves_order_and_merges_text() {
        let dom = parsed("start<table>one<tr><td>cell</td></tr>two</table>end");
        let html = elements(&dom, "html")[0];
        let table = elements(&dom, "table")[0];
        assert_eq!(dom.nodes[html].children[1], table);
        assert_eq!(text(&dom, dom.nodes[html].children[0]), "startonetwo");
        assert_eq!(text(&dom, table), "cell");
        assert_eq!(elements(&dom, "tbody").len(), 1);
        assert_eq!(text(&dom, html), "startonetwocellend");
    }

    #[test]
    fn adoption_agency_reparents_existing_children() {
        let dom = parsed("<b>one<p>two</b>three</p>");
        let paragraph = elements(&dom, "p")[0];
        assert_eq!(text(&dom, paragraph), "twothree");
        assert_eq!(elements(&dom, "b").len(), 2);
        let first = dom.nodes[paragraph].children[0];
        assert!(matches!(&dom.nodes[first].kind, RawKind::Element { name, .. } if name.local == local_name!("b")));
        assert_eq!(text(&dom, first), "two");
        assert_eq!(text(&dom, dom.root), "onetwothree");
    }

    #[test]
    fn namespaces_and_mathml_integration_follow_html5_rules() {
        let dom = parsed("<svg><foreignObject><p>x</p></foreignObject></svg><math><annotation-xml encoding='text/html'><p>y</p></annotation-xml></math>");
        for (tag, expected) in [("svg", ns!(svg)), ("foreignObject", ns!(svg)), ("math", ns!(mathml)), ("annotation-xml", ns!(mathml))] {
            let node = elements(&dom, tag)[0];
            assert!(matches!(&dom.nodes[node].kind, RawKind::Element { name, .. } if name.ns == expected));
        }
        for node in elements(&dom, "p") {
            assert!(matches!(&dom.nodes[node].kind, RawKind::Element { name, .. } if name.ns == ns!(html)));
        }
    }

    #[test]
    fn template_contents_are_isolated_even_when_nested() {
        let dom = parsed("before<template><p>hidden</p><template>nested</template></template>after");
        assert_eq!(text(&dom, dom.root), "beforeafter");
        for template in elements(&dom, "template") {
            assert!(dom.nodes[template].children.is_empty());
        }
        let hidden = elements(&dom, "p")[0];
        assert_eq!(text(&dom, hidden), "hidden");
        assert!(dom.nodes.iter().any(|node| matches!(node.kind, RawKind::Document) && node.children.contains(&hidden)));
    }

    #[test]
    fn comments_remain_inert_and_attributes_are_decoded_once() {
        let dom = parsed("<!--secret--><a title='a&amp;b' title='ignored'>ok</a>");
        let link = elements(&dom, "a")[0];
        let RawKind::Element { attrs, .. } = &dom.nodes[link].kind else { panic!("element") };
        assert_eq!(attrs.len(), 1);
        assert_eq!(attrs[0].value.as_ref(), "a&b");
        assert_eq!(text(&dom, dom.root), "ok");
        assert!(dom.nodes.iter().any(|node| matches!(node.kind, RawKind::Other)));
    }

    #[test]
    fn input_and_raw_node_quotas_reject_without_partial_trees() {
        assert!(matches!(parse_fragment("é", 1, 100, 10), Err(EditorError::QuotaExceeded)));
        assert!(matches!(parse_fragment("", 0, 2, 1), Err(EditorError::QuotaExceeded)));
        assert_eq!(parse_fragment("", 0, 3, 1).expect("empty fragment").nodes.len(), 3);
        assert!(matches!(parse_fragment("<p>x</p>", 8, 4, 10), Err(EditorError::QuotaExceeded)));
        assert_eq!(parse_fragment("<p>x</p>", 8, 5, 10).expect("exact quota").nodes.len(), 5);
    }

    #[test]
    fn depth_quota_includes_text_and_template_fragments() {
        assert!(parse_fragment("<div><span>x", 12, 100, 4).is_ok());
        assert!(matches!(parse_fragment("<div><span>x", 12, 100, 3), Err(EditorError::QuotaExceeded)));
        assert!(matches!(parse_fragment("<template><template>x", 21, 100, 4), Err(EditorError::QuotaExceeded)));
    }

    #[test]
    fn text_merging_across_utf8_chunks_is_lossless() {
        let input = format!("<p>{}</p>", "Việt😀&amp;".repeat(200));
        let dom = parsed(&input);
        let paragraph = elements(&dom, "p")[0];
        assert_eq!(dom.nodes[paragraph].children.len(), 1);
        assert_eq!(text(&dom, paragraph), "Việt😀&".repeat(200));
    }

    #[test]
    fn nul_in_foreign_content_rejects_before_parser_replacement() {
        assert!(matches!(parse_fragment("<svg>\0\0\0\0\0", 10, 100, 10), Err(EditorError::InvalidEncoding)));
    }

    #[test]
    fn quota_failure_keeps_unique_handles_until_current_chunk_finishes() {
        let sink = BoundedSink::new(10_000, 4, 128);
        let mut parser = html5ever::parse_fragment(sink, Default::default(), QualName::new(None, ns!(html), local_name!("body")), Vec::new(), false);
        parser.process(StrTendril::from_slice("<i></i><b></b><u></u>"));
        let arena = parser.tokenizer.sink.sink.arena.borrow();
        assert_eq!(arena.error, Some(EditorError::QuotaExceeded));
        let names: Vec<_> = arena.nodes.iter().filter_map(|node| match &node.kind {
            RawKind::Element { name, .. } => Some(name.local.as_ref()),
            _ => None,
        }).collect();
        assert_eq!(names, ["body", "html", "i", "b", "u"]);
        drop(arena);
        assert!(matches!(parse_fragment(&format!("{}{}", "<i></i>".repeat(100), "<table>".repeat(1_000)), 20_000, 4, 128), Err(EditorError::QuotaExceeded)));
    }

    #[test]
    fn detached_handles_keep_unique_identity_and_borrowed_names() {
        let sink = BoundedSink::new(100, 3, 10);
        let one = sink.create_element(QualName::new(None, ns!(html), local_name!("b")), Vec::new(), ElementFlags::default());
        let two = sink.create_element(QualName::new(None, ns!(html), local_name!("i")), Vec::new(), ElementFlags::default());
        let three = sink.create_element(QualName::new(None, ns!(html), local_name!("u")), Vec::new(), ElementFlags::default());
        assert!(!sink.same_node(&one, &two));
        assert!(!sink.same_node(&two, &three));
        assert_eq!(sink.elem_name(&one).local, local_name!("b"));
        assert_eq!(sink.elem_name(&three).local, local_name!("u"));
        assert_eq!(sink.error(), Some(EditorError::QuotaExceeded));
    }

    #[test]
    fn reparenting_a_subtree_cannot_bypass_depth_quota() {
        let sink = BoundedSink::new(100, 100, 3);
        let make = || sink.create_element(QualName::new(None, ns!(html), local_name!("div")), Vec::new(), ElementFlags::default());
        let first = make();
        let second = make();
        let nested = make();
        let leaf = make();
        sink.append(&sink.document, NodeOrText::AppendNode(first.clone()));
        sink.append(&first, NodeOrText::AppendNode(second.clone()));
        sink.append(&nested, NodeOrText::AppendNode(leaf));
        assert_eq!(sink.error(), None);
        sink.append(&second, NodeOrText::AppendNode(nested));
        assert_eq!(sink.error(), Some(EditorError::QuotaExceeded));
    }

    #[test]
    fn repeated_foster_insertions_preserve_all_sibling_positions() {
        let children: String = (0..128).map(|index| format!("<div>{index}</div>")).collect();
        let dom = parsed(&format!("<table>{children}</table>"));
        let html = elements(&dom, "html")[0];
        let siblings = &dom.nodes[html].children;
        assert_eq!(siblings.len(), 129);
        assert_eq!(siblings[128], elements(&dom, "table")[0]);
        for (index, child) in siblings[..128].iter().enumerate() {
            assert_eq!(text(&dom, *child), index.to_string());
        }
    }

    #[test]
    fn eof_generated_text_still_checks_the_node_quota() {
        assert!(matches!(parse_fragment("&", 1, 3, 10), Err(EditorError::QuotaExceeded)));
        let dom = parse_fragment("&", 1, 4, 10).expect("EOF text fits");
        assert_eq!(text(&dom, dom.root), "&");
    }

    #[test]
    fn merged_text_cannot_grow_after_payload_failure() {
        let sink = BoundedSink::new(3, 100, 10);
        sink.append(&sink.document, NodeOrText::AppendText(StrTendril::from_slice("ab")));
        sink.append(&sink.document, NodeOrText::AppendText(StrTendril::from_slice("cd")));
        sink.append(&sink.document, NodeOrText::AppendText(StrTendril::from_slice("ef")));
        let arena = sink.arena.borrow();
        assert_eq!(arena.error, Some(EditorError::QuotaExceeded));
        assert_eq!(arena.payload_bytes, 2);
        assert_eq!(arena.nodes.len(), 2);
        assert!(matches!(&arena.nodes[1].kind, RawKind::Text(value) if value.as_ref() == "ab"));
    }
}
