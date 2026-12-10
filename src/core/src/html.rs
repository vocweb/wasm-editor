use std::{collections::BTreeMap,rc::Rc};
use crate::{error::{EditorError,Result},limits::Limits,model::{AttributeValue,Attributes,Mark,Node},parser_sink::{self,ParsedDom,RawKind},policy::{HtmlAttribute,HtmlRule,HtmlTag},schema::{AttributeDomain,AttributeSpec,Schema,html_child},transaction::State};
use super::{Diagnostic,ExportResult,ImportResult,diagnose,encoding};
const HTML_NAMESPACE:&str="http://www.w3.org/1999/xhtml";
pub(crate) fn import(schema:&Schema,input:&str,limits:&Limits)->Result<ImportResult> {
    let max_marks=u32::try_from(schema.node_spec("text")?.marks.len().min(crate::limits::MAX_APPLIED_MARKS)).map_err(|_|EditorError::Overflow)?;
    let raw_nodes=limits.max_nodes.checked_mul(u64::from(max_marks)+2).and_then(|value|value.checked_add(16)).ok_or(EditorError::Overflow)?;
    let raw_depth=limits.max_depth.checked_mul(2).and_then(|value|value.checked_add(max_marks)).and_then(|value|value.checked_add(16)).ok_or(EditorError::Overflow)?;
    let dom=parser_sink::parse_fragment(input,limits.max_input_bytes,raw_nodes,raw_depth)?;
    let mut importer=Importer {schema,dom:&dom,limits,diagnostics:vec![],created:0,raw_depth};
    let mut root_attributes=Attributes::new();
    // fragment parser の合成 html 要素の内側を調べ、文書 metadata を失わない。
    // Xét bên trong phần tử html tổng hợp của fragment parser để không mất metadata tài liệu.
    let container=dom.nodes[dom.root].children.first().copied().filter(|index|dom.nodes[dom.root].children.len()==1 && matches!(&dom.nodes[*index].kind,RawKind::Element {name,..} if name.ns.as_ref()==HTML_NAMESPACE && name.local.as_ref()=="html")).unwrap_or(dom.root);
    let mut significant=dom.nodes[container].children.iter().copied().filter(|index|!matches!(&dom.nodes[*index].kind,RawKind::Text(text) if text.trim().is_empty()));
    let first=significant.next();
    let wrapper=if significant.next().is_none() {first.filter(|index|matches!(&dom.nodes[*index].kind,RawKind::Element {name,attrs} if name.ns.as_ref()==HTML_NAMESPACE && name.local.as_ref()=="div" && attrs.iter().any(|attribute|attribute.name.ns.as_ref().is_empty() && attribute.name.local.as_ref()=="data-node-type" && attribute.value.as_ref()==schema.root_kind())))} else {None};
    let children=if let Some(index)=wrapper {
        let RawKind::Element {attrs,..}=&dom.nodes[index].kind else {return Err(EditorError::InvalidNode);};
        let attributes=attrs.iter().filter(|attribute|attribute.name.ns.as_ref().is_empty()).map(|attribute|(attribute.name.local.to_string(),attribute.value.to_string())).collect();
        let spec=schema.node_spec(schema.root_kind())?;
        root_attributes=importer.attributes(&spec.html,&spec.attributes,&attributes,&[])?.ok_or(EditorError::InvalidAttribute)?;
        if attributes.get("style").is_some_and(|value|!value.trim().is_empty()) {importer.note("HTML_STYLE_REMOVED","Unsupported document styles were removed.");}
        importer.children(index,&[],0)?
    } else {importer.visit(dom.root,&[],0)?};
    let root_spec=schema.node_spec(schema.root_kind())?;
    let mut children=importer.normalize(root_spec.html.tag,children)?;
    if children.is_empty() {let text=importer.text("",vec![])?;children.push(importer.paragraph(vec![text])?);}
    let root=importer.branch(schema.root_kind(),root_attributes,children)?;
    schema.validate_root(&root,limits)?;
    let root=encoding::prepare_tree(schema,&root)?;
    if root.metrics().html_bytes>limits.max_input_bytes as u64 {return Err(EditorError::QuotaExceeded);}
    Ok(ImportResult {root,diagnostics:importer.diagnostics})
}
pub(crate) fn export(state:&State)->Result<ExportResult> {
    if state.root().metrics().html_bytes>state.limits().max_input_bytes as u64 {return Err(EditorError::QuotaExceeded);}
    let capacity=usize::try_from(state.root().metrics().html_bytes).map_err(|_|EditorError::QuotaExceeded)?;
    let mut content=String::with_capacity(capacity);encoding::write_html(state.root(),&mut content)?;
    if content.len()!=capacity {return Err(EditorError::InvalidNode);}Ok(ExportResult {content,diagnostics:vec![]})
}
struct Importer<'a> {schema:&'a Schema,dom:&'a ParsedDom,limits:&'a Limits,diagnostics:Vec<Diagnostic>,created:u64,raw_depth:u32}
impl Importer<'_> {
    fn note(&mut self,code:&'static str,message:&'static str) {diagnose(&mut self.diagnostics,code,message);}
    fn count(&mut self)->Result<()> {self.created=self.created.checked_add(1).ok_or(EditorError::Overflow)?;if self.created>self.limits.max_nodes.saturating_mul(3).saturating_add(16) {return Err(EditorError::QuotaExceeded);}Ok(())}
    fn text(&mut self,text:&str,marks:Vec<Mark>)->Result<Rc<Node>> {self.count()?;Node::text(text,marks)}
    fn branch(&mut self,kind:&str,attributes:Attributes,children:Vec<Rc<Node>>)->Result<Rc<Node>> {self.count()?;let node=Node::branch(kind,attributes,children)?;if node.metrics().nodes>self.limits.max_nodes || node.metrics().depth>self.limits.max_depth {return Err(EditorError::QuotaExceeded);}self.schema.validate_local(&node)?;Ok(node)}
    fn visit(&mut self,index:usize,marks:&[Mark],depth:u32)->Result<Vec<Rc<Node>>> {
        if depth>self.raw_depth {return Err(EditorError::QuotaExceeded);}
        let schema=self.schema;
        let dom=self.dom;
        let raw=dom.nodes.get(index).ok_or(EditorError::InvalidNode)?;
        match &raw.kind {
            RawKind::Text(text)=>{if text.is_empty() {Ok(vec![])} else {Ok(vec![self.text(text,marks.to_vec())?])}},
            RawKind::Other=>{self.note("HTML_INERT_REMOVED","Comments and declarations were removed.");Ok(vec![])},
            RawKind::Document=>self.children(index,marks,depth),
            RawKind::Element {name,attrs}=>{
                let tag=name.local.as_ref();
                if name.ns.as_ref()!=HTML_NAMESPACE || active(tag) {self.note("HTML_ACTIVE_REMOVED","Active or foreign content was removed with its subtree.");return Ok(vec![]);}
                if tag=="input" {self.note("HTML_CONTROL_REMOVED","An interactive control was converted or removed.");return Ok(vec![]);}
                let attributes:BTreeMap<String,String>=attrs.iter().filter(|attribute|attribute.name.ns.as_ref().is_empty()).map(|attribute|(attribute.name.local.to_string(),attribute.value.to_string())).collect();
                if tag=="a" && attributes.get("data-footnote-backlink").is_some_and(|value|value=="true") {return Ok(vec![]);}
                if attrs.iter().any(|attribute|!attribute.name.ns.as_ref().is_empty() || attribute.name.local.as_ref().starts_with("on")) {self.note("HTML_ATTRIBUTE_REMOVED","An attribute outside the schema was removed.");}
                let styles=attributes.get("style").map(|style|crate::policy::parse_style(style)).unwrap_or_default();
                if attributes.get("style").is_some_and(|style|!style.trim().is_empty()) && styles.is_empty() {self.note("HTML_STYLE_REMOVED","An unsupported CSS declaration was removed.");}
                let mut inherited=marks.to_vec();
                let alias=match tag {"b"=>"strong","i"=>"em","del"|"strike"=>"s",_=>tag};
                for (kind,spec) in schema.marks() {
                    if attributes.get("data-mark-type").is_some_and(|name|name!=kind) {continue;}
                    let tag_matches=spec.html.tag.name()==alias && (spec.html.tag!=HtmlTag::Span || spec.html.styles.is_empty() && (attributes.get("data-mark-type").is_some_and(|name|name==kind) || spec.html.attributes.values().any(|mapping|attributes.contains_key(mapping.name()))));
                    let style_matches=spec.html.tag==HtmlTag::Span && spec.html.styles.values().any(|property|styles.iter().any(|(name,_)|name==property.name()) && !schema.nodes().values().any(|node|node.html.tag.name()==tag && node.html.styles.values().any(|declared|declared==property)));
                    if !tag_matches && !style_matches {continue;}
                    if !schema.node_spec("text")?.marks.contains(kind) {self.note("HTML_MARK_REMOVED","A mark not allowed on text was removed.");continue;}
                    if let Some(attributes)=self.attributes(&spec.html,&spec.attributes,&attributes,&styles)? {
                        let mark=Mark::new(kind,attributes);
                        if let Some(existing)=inherited.iter_mut().find(|existing|existing.kind==mark.kind) {*existing=mark;}else {inherited.push(mark);}
                    }
                }
                let mut matched=None;
                let preferred=if tag=="span" && attributes.contains_key("data-mention-id") {"mention"} else if tag=="span" && attributes.contains_key("data-footnote-number") {"footnote_ref"} else {default_kind(tag)};
                for (kind,spec) in schema.nodes().get_key_value(preferred).into_iter().chain(schema.nodes().iter().filter(|(kind,_)|kind.as_str()!=preferred)) {
                    if attributes.get("data-node-type").is_some_and(|name|name!=kind) {continue;}
                    if spec.html.tag.name()!=tag || matches!(spec.html.tag,HtmlTag::Document|HtmlTag::Text) {continue;}
                    // 表示用 span を atom の欠損と誤診しないよう、semantic marker の存在を確認する。
                    // Kiểm sự hiện diện của marker semantic để không chẩn đoán nhầm span trình bày là atom thiếu thuộc tính.
                    if spec.html.tag==HtmlTag::Span && spec.atom && (!raw.children.is_empty() || inherited!=marks) && !spec.html.attributes.values().any(|mapping|matches!(mapping,HtmlAttribute::MergeKey|HtmlAttribute::MentionId|HtmlAttribute::FootnoteNumber) && attributes.contains_key(mapping.name())) {continue;}
                    if let Some(mut values)=self.attributes(&spec.html,&spec.attributes,&attributes,&styles)? {
                        if spec.html.tag==HtmlTag::Img {
                            for mapping in [HtmlAttribute::Href,HtmlAttribute::Target] {
                                if let Some((key,_))=spec.html.attributes.iter().find(|(_,value)|**value==mapping)
                                    && let Some(value)=inherited.iter().rev().filter_map(|mark|schema.marks().get(&mark.kind).map(|spec|(mark,spec))).filter(|(_,spec)|spec.html.tag==HtmlTag::A).find_map(|(mark,spec)|spec.html.attributes.iter().find(|(_,value)|**value==mapping).and_then(|(key,_)|mark.attributes.get(key)))
                                    && valid_value(&spec.attributes[key].domain,value,schema) {values.insert(key.clone(),value.clone());}
                            }
                            if !spec.html.attributes.iter().any(|(key,mapping)|*mapping==HtmlAttribute::Href && values.contains_key(key))
                                && let Some((key,_))=spec.html.attributes.iter().find(|(_,mapping)|**mapping==HtmlAttribute::Target) {values.remove(key);}
                        }
                        if spec.html.tag==HtmlTag::Li && spec.attributes.contains_key("checked")
                            && let Some(checked)=self.checkbox(index) {values.insert("checked".into(),AttributeValue::Bool(checked));}
                        if spec.html.tag==HtmlTag::Pre
                            && let Some((key,_))=spec.html.attributes.iter().find(|(_,mapping)|**mapping==HtmlAttribute::Language)
                            && !values.contains_key(key)
                            && let Some(language)=self.code_language(index) {
                            let value=AttributeValue::Text(language);
                            if valid_value(&spec.attributes[key].domain,&value,self.schema) {values.insert(key.clone(),value);}
                            else {self.note("HTML_ATTRIBUTE_REMOVED","An attribute outside the schema was removed.");}
                        }
                        matched=Some((kind.clone(),spec.html.tag,values));break;
                    }
                }
                let Some((kind,html_tag,values))=matched else {
                    if !matches!(tag,"html"|"body"|"tbody"|"thead"|"tfoot"|"code") && !self.schema.marks().values().any(|spec|spec.html.tag.name()==alias) {self.note("HTML_WRAPPER_REMOVED","An unsupported wrapper was removed while preserving safe children.");}
                    let children=self.children(index,&inherited,depth)?;
                    if children.is_empty() && inherited!=marks {return Ok(vec![self.text("",inherited)?]);}
                    return Ok(children);
                };
                let children=if html_tag==HtmlTag::Pre {let mut text=String::new();self.raw_text(index,&mut text)?;vec![self.text(&text,vec![])?]} else if schema.node_spec(&kind)?.atom {vec![]} else {let children=self.children(index,&inherited,depth)?;self.normalize(html_tag,children)?};
                if html_tag == HtmlTag::Table && schema.node_spec(&kind)?.html.attributes.iter().any(|(key, mapping)| *mapping == HtmlAttribute::Role && matches!(values.get(key), Some(AttributeValue::Text(value)) if value == "presentation")) {
                    let mut preceding = Vec::new();
                    let mut rows = Vec::with_capacity(children.len());
                    for child in children {
                        if schema.node_spec(child.kind())?.html.tag == HtmlTag::Caption {
                            preceding.push(self.convert_tag(&child, HtmlTag::P)?);
                            self.note("HTML_LAYOUT_CAPTION_MOVED", "A layout table caption was preserved as a preceding paragraph.");
                        } else {
                            let mut cells = Vec::with_capacity(child.child_count());
                            for cell in child.children() {
                                if schema.node_spec(cell.kind())?.html.tag == HtmlTag::Th {
                                    cells.push(self.convert_tag(cell, HtmlTag::Td)?);
                                    self.note("HTML_LAYOUT_HEADER_CHANGED", "A layout table header was converted to an ordinary cell.");
                                } else { cells.push(cell.clone()); }
                            }
                            rows.push(self.branch(child.kind(), child.attributes().clone(), cells)?);
                        }
                    }
                    preceding.push(self.branch(&kind, values, rows)?);
                    return Ok(preceding);
                }
                Ok(vec![self.branch(&kind,values,children)?])
            },
        }
    }
    fn children(&mut self,index:usize,marks:&[Mark],depth:u32)->Result<Vec<Rc<Node>>> {let dom=self.dom;let mut children=vec![];for child in &dom.nodes[index].children {children.extend(self.visit(*child,marks,depth+1)?);}Ok(children)}
    fn convert_tag(&mut self, node: &Node, tag: HtmlTag) -> Result<Rc<Node>> {
        let schema = self.schema;
        let preferred = default_kind(tag.name());
        let (kind, spec) = schema.nodes().get_key_value(preferred).into_iter().chain(schema.nodes().iter().filter(|(kind, _)| kind.as_str() != preferred)).find(|(_, spec)| spec.html.tag == tag).ok_or(EditorError::InvalidSchema)?;
        let source = &schema.node_spec(node.kind())?.html;
        let mut attributes = Attributes::new();
        for (key, value) in node.attributes() {
            let target = source.attributes.get(key).and_then(|mapping| spec.html.attributes.iter().find(|(_, target)| *target == mapping).map(|(key, _)| key))
                .or_else(|| source.styles.get(key).and_then(|mapping| spec.html.styles.iter().find(|(_, target)| *target == mapping).map(|(key, _)| key)));
            if let Some(key) = target.filter(|key| spec.attributes[*key].domain.accepts(value, schema.policy())) { attributes.insert(key.clone(), value.clone()); }
        }
        self.branch(kind, attributes, node.children().cloned().collect())
    }
    fn attributes(&mut self,rule:&HtmlRule,specs:&BTreeMap<String,AttributeSpec>,attributes:&BTreeMap<String,String>,styles:&[(String,String)])->Result<Option<Attributes>> {
        let mut result=Attributes::new();
        for (key,mapping) in &rule.attributes {if let Some(value)=attributes.get(mapping.name()) {
            let domain=&specs.get(key).ok_or(EditorError::InvalidSchema)?.domain;
            let value=match domain {AttributeDomain::Bool=>match *mapping {HtmlAttribute::Reversed=>Some(AttributeValue::Bool(true)),_=>match value.as_str() {"true"=>Some(AttributeValue::Bool(true)),"false"=>Some(AttributeValue::Bool(false)),_=>None}},AttributeDomain::Integer {..}=>value.parse().ok().map(AttributeValue::Integer),_=>Some(AttributeValue::Text(value.clone()))};
            if let Some(value)=value.filter(|value|valid_value(domain,value,self.schema)) {result.insert(key.clone(),value);}else {self.note("HTML_ATTRIBUTE_REMOVED","An attribute outside the schema was removed.");}
        }}
        for (key,property) in &rule.styles {if let Some((_,value))=styles.iter().rev().find(|(name,_)|name==property.name()) {let value=AttributeValue::Text(value.clone());if valid_value(&specs.get(key).ok_or(EditorError::InvalidSchema)?.domain,&value,self.schema) {result.insert(key.clone(),value);}else {self.note("HTML_STYLE_REMOVED","An unsupported CSS declaration was removed.");}}}
        for (name,_) in styles {if !rule.styles.values().any(|property|property.name()==name) && !self.schema.marks().values().any(|spec|spec.html.styles.values().any(|property|property.name()==name)) && !self.schema.nodes().values().any(|spec|spec.html.styles.values().any(|property|property.name()==name)) {self.note("HTML_STYLE_REMOVED","An unsupported CSS declaration was removed.");}}
        for name in attributes.keys() {if !matches!(name.as_str(),"style"|"data-node-type"|"data-mark-type"|"rel") && !rule.attributes.values().any(|mapping|mapping.name()==name) && !self.schema.marks().values().any(|spec|spec.html.attributes.values().any(|mapping|mapping.name()==name)) && !self.schema.nodes().values().any(|spec|spec.html.attributes.values().any(|mapping|mapping.name()==name)) {self.note("HTML_ATTRIBUTE_REMOVED","An attribute outside the schema was removed.");}}
        if specs.iter().any(|(key,spec)|spec.required && !result.contains_key(key)) {self.note("HTML_REQUIRED_ATTRIBUTE_REMOVED","An element or mark with invalid required attributes was removed.");return Ok(None);}Ok(Some(result))
    }
    fn normalize(&mut self,parent:HtmlTag,children:Vec<Rc<Node>>)->Result<Vec<Rc<Node>>> {
        let mut output=Vec::new();let mut inline=Vec::new();
        for child in children {
            let tag=self.schema.node_spec(child.kind())?.html.tag;
            if html_child(parent,tag) {if !inline.is_empty() {self.flush_inline(&mut inline,&mut output)?;}output.push(child);}
            else if parent==HtmlTag::Figure && child.text_buffer().is_some_and(|text|text.chunks().all(|chunk|chunk.trim().is_empty())) {continue;}
            else if tag.inline() && !parent.phrasing() && !matches!(parent,HtmlTag::Figure|HtmlTag::Ul|HtmlTag::Ol|HtmlTag::Table|HtmlTag::Tr) {inline.push(child);}
            else if child.text_buffer().is_some_and(|text|text.chunks().all(|chunk|chunk.trim().is_empty())) {continue;}
            else {return Err(EditorError::InvalidNode);}
        }
        if !inline.is_empty() {self.flush_inline(&mut inline,&mut output)?;}
        if output.is_empty() {
            if parent.phrasing() || parent==HtmlTag::Pre {output.push(self.text("",vec![])?);}
            else if !matches!(parent,HtmlTag::Figure|HtmlTag::Table|HtmlTag::Tr|HtmlTag::Ul|HtmlTag::Ol) {let text=self.text("",vec![])?;let paragraph=self.paragraph(vec![text])?;output.push(paragraph);}
        }
        if parent==HtmlTag::Details {
            let summary_kind=self.schema.nodes().iter().find(|(_,spec)|spec.html.tag==HtmlTag::Summary).map(|(kind,_)|kind.clone()).ok_or(EditorError::InvalidSchema)?;
            if let Some(index)=output.iter().position(|child|self.schema.node_spec(child.kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Summary)) {
                if index!=0 {let summary=output.remove(index);output.insert(0,summary);self.note("HTML_SUMMARY_MOVED","A details summary was moved to the first position.");}
                let mut extra=1;
                while extra<output.len() {
                    if self.schema.node_spec(output[extra].kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Summary) {
                        let children=output[extra].children().cloned().collect::<Vec<_>>();
                        output[extra]=self.paragraph(children)?;
                        self.note("HTML_SUMMARY_REMOVED","An extra details summary became a paragraph.");
                    }
                    extra+=1;
                }
            } else {
                let text=self.text("Details",vec![])?;
                let summary=self.branch(&summary_kind,Attributes::new(),vec![text])?;
                output.insert(0,summary);
                self.note("HTML_SUMMARY_ADDED","A missing details summary was added.");
            }
        }
        Ok(output)
    }
    fn flush_inline(&mut self,inline:&mut Vec<Rc<Node>>,output:&mut Vec<Rc<Node>>)->Result<()> {if inline.iter().all(|node|node.text_buffer().is_some_and(|text|text.chunks().all(|chunk|chunk.trim().is_empty()))) {inline.clear();return Ok(());}output.push(self.paragraph(std::mem::take(inline))?);Ok(())}
    fn paragraph(&mut self,children:Vec<Rc<Node>>)->Result<Rc<Node>> {let kind=self.schema.nodes().iter().find(|(_,spec)|spec.html.tag==HtmlTag::P && spec.attributes.values().all(|spec|!spec.required)).map(|(kind,_)|kind.clone()).ok_or(EditorError::InvalidSchema)?;self.branch(&kind,Attributes::new(),children)}
    fn raw_text(&mut self,index:usize,text:&mut String)->Result<()> {let dom=self.dom;let raw=&dom.nodes[index];match &raw.kind {RawKind::Text(value)=>{if text.len().checked_add(value.len()).is_none_or(|len|len>self.limits.max_input_bytes) {return Err(EditorError::QuotaExceeded);}text.push_str(value);},RawKind::Element {name,..} if name.ns.as_ref()!=HTML_NAMESPACE || active(name.local.as_ref())=>{self.note("HTML_ACTIVE_REMOVED","Active or foreign content was removed with its subtree.");return Ok(());},_=>{}}for child in &raw.children {self.raw_text(*child,text)?;}Ok(())}
    fn checkbox(&self,index:usize)->Option<bool> {
        for child in &self.dom.nodes[index].children {
            if let RawKind::Element {name,attrs}=&self.dom.nodes[*child].kind
                && name.ns.as_ref()==HTML_NAMESPACE && name.local.as_ref()=="input"
                && attrs.iter().any(|attr|attr.name.local.as_ref()=="type" && attr.value.eq_ignore_ascii_case("checkbox")) {
                return Some(attrs.iter().any(|attr|attr.name.local.as_ref()=="checked"));
            }
        }
        None
    }
    fn code_language(&self,index:usize)->Option<String> {
        for child in &self.dom.nodes[index].children {
            if let RawKind::Element {name,attrs}=&self.dom.nodes[*child].kind
                && name.local.as_ref()=="code" {
                for attr in attrs {
                    if attr.name.local.as_ref()=="class" {
                        for class in attr.value.split_ascii_whitespace() {
                            if let Some(language)=class.strip_prefix("language-") {return Some(language.into());}
                        }
                    }
                }
            }
        }
        None
    }
}
fn active(tag:&str)->bool {matches!(tag,"script"|"style"|"iframe"|"object"|"embed"|"svg"|"math"|"template"|"head"|"noscript"|"noembed"|"noframes"|"xmp"|"plaintext"|"textarea"|"title"|"base"|"link"|"meta")}
fn valid_value(domain:&AttributeDomain,value:&AttributeValue,schema:&Schema)->bool {domain.accepts(value,schema.policy())}
fn default_kind(tag:&str)->&str {match tag {"p"=>"paragraph","h1"=>"heading1","h2"=>"heading2","h3"=>"heading3","h4"=>"heading4","h5"=>"heading5","h6"=>"heading6","blockquote"=>"blockquote","details"=>"spoiler","summary"=>"spoiler_title","ul"=>"bullet_list","ol"=>"ordered_list","li"=>"list_item","pre"=>"code_block","table"=>"table","caption"=>"table_caption","tr"=>"row","td"=>"cell","th"=>"header_cell","figure"=>"image_block","figcaption"=>"image_caption","span"=>"atom","br"=>"hard_break","hr"=>"horizontal_rule","img"=>"image",_=>""}}
