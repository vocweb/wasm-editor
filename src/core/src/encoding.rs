use std::{io::{self, Write}, rc::Rc};
use serde::Serialize;
use crate::{error::{EditorError,Result}, model::{AttributeValue,Attributes,Node}, policy::{HtmlAttribute,HtmlRule,HtmlTag}, schema::Schema};
#[derive(Clone,Debug,Default,PartialEq,Eq)]
pub(crate) struct Envelope { pub prefix:String,pub suffix:String }
#[derive(Default)]
struct Counter(u64);
impl Write for Counter { fn write(&mut self,bytes:&[u8])->io::Result<usize> {self.0=self.0.checked_add(bytes.len() as u64).ok_or_else(||io::Error::other("encoding overflow"))?;Ok(bytes.len())} fn flush(&mut self)->io::Result<()> {Ok(())} }
pub(crate) fn json_size(value:&impl Serialize)->Result<u64> {let mut counter=Counter::default();serde_json::to_writer(&mut counter,value).map_err(|_|EditorError::Overflow)?;Ok(counter.0)}
pub(crate) fn text_sizes(text:&str)->(u64,u64) {
    text.bytes().fold((0u64,0u64),|(html,json),byte| {
        let html_width=match byte {b'&'=>5,b'<'|b'>'=>4,b'\r'=>5,_=>1};
        let json_width=match byte {b'"'|b'\\'|b'\x08'|b'\x0c'|b'\n'|b'\r'|b'\t'=>2,0..=31=>6,_=>1};
        (html.saturating_add(html_width),json.saturating_add(json_width))
    })
}
pub(crate) fn escape_text(text:&str,out:&mut String) { for ch in text.chars() { match ch {'&'=>out.push_str("&amp;"),'<'=>out.push_str("&lt;"),'>'=>out.push_str("&gt;"),'\r'=>out.push_str("&#13;"),_=>out.push(ch)} } }
fn escape_attribute(text:&str,out:&mut String) {for ch in text.chars() {match ch {'&'=>out.push_str("&amp;"),'<'=>out.push_str("&lt;"),'>'=>out.push_str("&gt;"),'"'=>out.push_str("&quot;"),'\r'=>out.push_str("&#13;"),'\n'=>out.push_str("&#10;"),'\t'=>out.push_str("&#9;"),_=>out.push(ch)}}}
fn value(value:&AttributeValue)->String {match value {AttributeValue::Text(value)=>value.clone(),AttributeValue::Integer(value)=>value.to_string(),AttributeValue::Bool(value)=>value.to_string()}}
fn rule_envelope(rule:&HtmlRule,attributes:&Attributes)->Envelope {
    if matches!(rule.tag,HtmlTag::Document|HtmlTag::Text) {return Envelope::default();}
    let mut prefix=String::from("<");prefix.push_str(rule.tag.name());
    for (key,mapping) in &rule.attributes {if let Some(attribute)=attributes.get(key) {
        if *mapping==HtmlAttribute::Reversed && attribute==&AttributeValue::Bool(false) {continue;}
        if rule.tag==HtmlTag::Img && matches!(mapping,HtmlAttribute::Href|HtmlAttribute::Target) {continue;}
        prefix.push(' ');prefix.push_str(mapping.name());prefix.push_str("=\"");escape_attribute(&value(attribute),&mut prefix);prefix.push('"');
    }}
    if rule.tag==HtmlTag::A && !rule.attributes.values().any(|mapping|*mapping==HtmlAttribute::Rel) {prefix.push_str(" rel=\"noopener noreferrer\"");}
    let mut styles=String::new();for (key,property) in &rule.styles {if let Some(attribute)=attributes.get(key) {if !styles.is_empty() {styles.push(';');}styles.push_str(property.name());styles.push(':');styles.push_str(&value(attribute));}}
    if !styles.is_empty() {prefix.push_str(" style=\"");escape_attribute(&styles,&mut prefix);prefix.push('"');}
    prefix.push('>');
    let mut suffix=if rule.tag.void() {String::new()} else {format!("</{}>",rule.tag.name())};
    if rule.tag==HtmlTag::Pre {prefix.push_str("<code>");suffix.insert_str(0,"</code>");}
    Envelope {prefix,suffix}
}
pub(crate) fn envelope(schema:&Schema,node:&Node)->Result<Envelope> {
    let spec=schema.node_spec(node.kind())?;
    if spec.html.tag==HtmlTag::Document && !node.attributes().is_empty() {
        let mut prefix=format!("<div data-node-type=\"{}\"",node.kind());
        for (key,mapping) in &spec.html.attributes {if let Some(attribute)=node.attributes().get(key) {prefix.push(' ');prefix.push_str(mapping.name());prefix.push_str("=\"");escape_attribute(&value(attribute),&mut prefix);prefix.push('"');}}
        prefix.push('>');return Ok(Envelope {prefix,suffix:"</div>".into()});
    }
    let mut envelope=rule_envelope(&spec.html,node.attributes());
    if !matches!(spec.html.tag,HtmlTag::Document|HtmlTag::Text) && (matches!(node.kind(),"document_title"|"page_break") || schema.nodes().iter().filter(|(kind,candidate)|!matches!(kind.as_str(),"document_title"|"page_break") && candidate.html.tag==spec.html.tag).count()>1) {
        let marker=format!(" data-node-type=\"{}\"",node.kind());envelope.prefix.insert_str(envelope.prefix.find('>').ok_or(EditorError::InvalidNode)?,&marker);
    }
    if spec.html.tag==HtmlTag::Img && let Some(href)=mapped_text(&spec.html,node.attributes(),HtmlAttribute::Href) {
        let mut prefix=String::from("<a href=\"");escape_attribute(href,&mut prefix);prefix.push('"');
        if let Some(target)=mapped_text(&spec.html,node.attributes(),HtmlAttribute::Target) {prefix.push_str(" target=\"");escape_attribute(target,&mut prefix);prefix.push('"');}
        prefix.push_str(" rel=\"noopener noreferrer\">");prefix.push_str(&envelope.prefix);envelope.prefix=prefix;envelope.suffix.push_str("</a>");
    }
    if spec.html.tag==HtmlTag::Figure && spec.atom {
        let src=mapped_text(&spec.html,node.attributes(),HtmlAttribute::MediaSrc).ok_or(EditorError::InvalidAttribute)?;
        envelope.prefix.push_str("<a href=\"");escape_attribute(src,&mut envelope.prefix);envelope.prefix.push_str("\" rel=\"noopener noreferrer\">");
        escape_text(mapped_text(&spec.html,node.attributes(),HtmlAttribute::Title).filter(|title|!title.is_empty()).unwrap_or(src),&mut envelope.prefix);envelope.prefix.push_str("</a>");
    }
    if spec.atom && spec.html.attributes.values().any(|mapping|*mapping==HtmlAttribute::MergeKey) {
        if let Some(value)=mapped_text(&spec.html,node.attributes(),HtmlAttribute::MergeValue) {escape_text(value,&mut envelope.prefix);}
        else {envelope.prefix.push_str("{{");escape_text(mapped_text(&spec.html,node.attributes(),HtmlAttribute::MergeKey).ok_or(EditorError::InvalidAttribute)?,&mut envelope.prefix);envelope.prefix.push_str("}}");}
    }
    if spec.atom && spec.html.attributes.values().any(|mapping|*mapping==HtmlAttribute::MentionId) {
        envelope.prefix.push('@');escape_text(mapped_text(&spec.html,node.attributes(),HtmlAttribute::MentionLabel).ok_or(EditorError::InvalidAttribute)?,&mut envelope.prefix);
    }
    if let Some((key,_))=spec.html.attributes.iter().find(|(_,mapping)|**mapping==HtmlAttribute::FootnoteNumber) {
        let target=mapped_text(&spec.html,node.attributes(),HtmlAttribute::Reference).ok_or(EditorError::InvalidAttribute)?;
        let mut link=String::from("<a href=\"#");escape_attribute(target,&mut link);link.push_str("\">");
        if spec.atom {link.push_str(&value(node.attributes().get(key).ok_or(EditorError::InvalidAttribute)?));link.push_str("</a>");envelope.prefix.push_str("<sup>");envelope.prefix.push_str(&link);envelope.prefix.push_str("</sup>");}
        else {link.insert_str(link.find('>').ok_or(EditorError::InvalidNode)?," data-footnote-backlink=\"true\"");link.push_str(&value(node.attributes().get(key).ok_or(EditorError::InvalidAttribute)?));link.push_str(" ↩</a>");envelope.suffix.insert_str(0,&link);}
    }
    if node.text_buffer().is_some() {for mark in node.marks() {let rule=&schema.marks().get(&mark.kind).ok_or(EditorError::InvalidSchema)?.html;let mut mark_envelope=rule_envelope(rule,&mark.attributes);if schema.marks().values().filter(|spec|spec.html.tag==rule.tag).count()>1 {let marker=format!(" data-mark-type=\"{}\"",mark.kind);mark_envelope.prefix.insert_str(mark_envelope.prefix.find('>').ok_or(EditorError::InvalidNode)?,&marker);}envelope.prefix.push_str(&mark_envelope.prefix);envelope.suffix.insert_str(0,&mark_envelope.suffix);}}
    Ok(envelope)
}
fn mapped_text<'a>(rule:&HtmlRule,attributes:&'a Attributes,mapping:HtmlAttribute)->Option<&'a str> {rule.attributes.iter().find(|(_,value)|**value==mapping).and_then(|(key,_)|attributes.get(key)).and_then(|value|match value {AttributeValue::Text(value)=>Some(value.as_str()),_=>None})}
pub(crate) fn prepare_local(schema:&Schema,node:Rc<Node>)->Result<Rc<Node>> {schema.validate_local(&node)?;let envelope=envelope(schema,&node)?;node.with_envelope(envelope)}
pub(crate) fn prepare_tree(schema:&Schema,node:&Rc<Node>)->Result<Rc<Node>> {
    let children=node.children().map(|child|prepare_tree(schema,child)).collect::<Result<Vec<_>>>()?;
    let rebuilt=if children.is_empty() {node.clone()} else {node.with_children(children.into_iter().collect())?};
    prepare_local(schema,rebuilt)
}
pub(crate) fn write_html(node:&Node,out:&mut String)->Result<()> {let envelope=node.envelope().ok_or(EditorError::InvalidNode)?;out.push_str(&envelope.prefix);if let Some(text)=node.text_buffer() {for chunk in text.chunks() {escape_text(chunk,out);}}for child in node.children() {write_html(child,out)?;}out.push_str(&envelope.suffix);Ok(())}
