use std::io::{self,Write};
use pulldown_cmark::{Options,Parser,html};
use crate::{error::{EditorError,Result},limits::Limits,model::{AttributeValue,Attributes,Mark,Node},policy::{HtmlAttribute,HtmlRule,HtmlTag},schema::Schema,transaction::State};
use super::{Diagnostic,ExportResult,ImportResult,diagnose};
struct BoundedHtml {content:Vec<u8>,max:usize,exceeded:bool}
impl Write for BoundedHtml {fn write(&mut self,bytes:&[u8])->io::Result<usize> {if self.content.len().checked_add(bytes.len()).is_none_or(|len|len>self.max) {self.exceeded=true;return Err(io::Error::other("markdown buffer quota"));}self.content.extend_from_slice(bytes);Ok(bytes.len())}fn flush(&mut self)->io::Result<()> {Ok(())}}
pub(crate) fn import(schema:&Schema,input:&str,limits:&Limits)->Result<ImportResult> {
    if input.len()>limits.max_input_bytes {return Err(EditorError::QuotaExceeded);}
    let options=Options::ENABLE_TABLES|Options::ENABLE_TASKLISTS|Options::ENABLE_STRIKETHROUGH;
    let mut output=BoundedHtml {content:vec![],max:limits.max_input_bytes,exceeded:false};
    if html::write_html_io(&mut output,Parser::new_ext(input,options)).is_err() {return Err(if output.exceeded {EditorError::QuotaExceeded}else {EditorError::InvalidMarkdown});}
    let html=String::from_utf8(output.content).map_err(|_|EditorError::InvalidEncoding)?;
    super::html::import(schema,&html,limits)
}
pub(crate) fn export(state:&State)->Result<ExportResult> {
    let mut writer=Markdown {schema:state.schema(),max:state.limits().max_input_bytes,diagnostics:vec![]};
    let content=writer.block(state.root())?;
    if content.len()>writer.max {return Err(EditorError::QuotaExceeded);}
    Ok(ExportResult {content,diagnostics:writer.diagnostics})
}
struct Markdown<'a> {schema:&'a Schema,max:usize,diagnostics:Vec<Diagnostic>}
impl Markdown<'_> {
    fn note(&mut self,code:&'static str,message:&'static str) {diagnose(&mut self.diagnostics,code,message);}
    fn check(&self,value:String)->Result<String> {if value.len()>self.max {Err(EditorError::QuotaExceeded)}else {Ok(value)}}
    fn push(&self,out:&mut String,value:&str)->Result<()> {if out.len().checked_add(value.len()).is_none_or(|len|len>self.max) {return Err(EditorError::QuotaExceeded);}out.push_str(value);Ok(())}
    fn attributes(&mut self,node:&Node,represented:&[HtmlAttribute]) {let rule=self.schema.node_spec(node.kind()).map(|spec|&spec.html);if node.attributes().keys().any(|key|!rule.as_ref().is_ok_and(|rule|rule.attributes.get(key).is_some_and(|attribute|represented.contains(attribute)))) {self.note("MARKDOWN_ATTRIBUTES_LOST","HTML attributes, style or layout metadata cannot be represented in Markdown.");}}
    fn blocks(&mut self,node:&Node)->Result<String> {let mut result=String::new();for child in node.children() {let child=self.block(child)?;self.push(&mut result,&child)?;}self.check(result)}
    fn raw_block(&self,node:&Node)->Result<String> {
        let size=usize::try_from(node.metrics().html_bytes).map_err(|_|EditorError::QuotaExceeded)?;
        if size>self.max {return Err(EditorError::QuotaExceeded);}
        let mut content=String::with_capacity(size);super::encoding::write_html(node,&mut content)?;
        let linefeeds=content.bytes().filter(|byte|*byte==b'\n').count();
        if content.len().checked_add(linefeeds.saturating_mul(4)).and_then(|size|size.checked_add(2)).is_none_or(|size|size>self.max) {return Err(EditorError::QuotaExceeded);}
        // HTML ブロック内の空行を文字参照にして同じ段落を保つ。
        // Mã hóa dòng trống trong khối HTML thành tham chiếu ký tự để giữ nguyên đoạn văn.
        if linefeeds>0 {content=content.replace('\n',"&#10;");}
        self.push(&mut content,"\n\n")?;Ok(content)
    }
    fn inline_needs_html(&self,node:&Node)->bool {
        let mut previous:Option<&Node>=None;
        for (index,child) in node.children().enumerate() {
            if self.schema.node_spec(child.kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Img) {previous=None;continue;}
            let Some(text)=child.text_buffer() else {return true;};
            let mut first=None;let mut last=None;
            for chunk in text.chunks() {
                if chunk.contains(['\r','\n']) {return true;}
                if first.is_none() {first=chunk.chars().next();}
                if let Some(ch)=chunk.chars().last() {last=Some(ch);}
            }
            if first.is_none() || (index==0 && first.is_some_and(char::is_whitespace)) || (index+1==node.child_count() && last.is_some_and(char::is_whitespace)) {return true;}
            let formatting=child.marks().iter().any(|mark|self.schema.marks().get(&mark.kind).is_some_and(|spec|matches!(spec.html.tag,HtmlTag::Strong|HtmlTag::Em|HtmlTag::S)));
            if formatting && (!first.is_some_and(char::is_alphanumeric) || !last.is_some_and(char::is_alphanumeric)) {return true;}
            if previous.is_some_and(|previous|previous.marks()!=child.marks() && !previous.marks().is_empty() && !child.marks().is_empty() && (formatting || previous.marks().iter().any(|mark|self.schema.marks().get(&mark.kind).is_some_and(|spec|matches!(spec.html.tag,HtmlTag::Strong|HtmlTag::Em|HtmlTag::S))))) {return true;}
            previous=Some(child);
        }
        false
    }
    fn table_needs_html(&self,node:&Node)->bool {
        node.children().filter(|row|self.schema.node_spec(row.kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Tr)).any(|row|row.children().any(|cell|cell.child_count()!=1 || cell.children().any(|block|self.schema.node_spec(block.kind()).is_ok_and(|spec|spec.html.tag!=HtmlTag::P) || self.inline_needs_html(block)))) || table_delimiter(node)
    }
    fn inline_children(&mut self,node:&Node)->Result<String> {
        let mut result=String::new();let mut children=node.children().peekable();
        while let Some(child)=children.next() {
            let part=if let Some(text)=child.text_buffer() {
                let mut raw=text.to_text();
                while let Some(next)=children.peek() {
                    if next.marks()!=child.marks() || next.text_buffer().is_none() {break;}
                    for chunk in next.text_buffer().ok_or(EditorError::InvalidNode)?.chunks() {self.push(&mut raw,chunk)?;}children.next();
                }
                self.marked_text(&raw,child.marks())?
            } else {self.inline(child)?};
            self.push(&mut result,&part)?;
        }self.check(result)
    }
    fn block(&mut self,node:&Node)->Result<String> {
        let tag=self.schema.node_spec(node.kind())?.html.tag;
        if tag==HtmlTag::Document && !node.attributes().is_empty() {return self.raw_block(node);}
        if matches!(node.kind(),"document_title"|"table_of_contents"|"footnote_definition"|"page_break") || matches!(tag,HtmlTag::Nav|HtmlTag::Section|HtmlTag::Details|HtmlTag::Summary) {return self.raw_block(node);}
        if matches!(tag,HtmlTag::P|HtmlTag::H1|HtmlTag::H2|HtmlTag::H3|HtmlTag::H4|HtmlTag::H5|HtmlTag::H6) && self.inline_needs_html(node) {return self.raw_block(node);}
        let output=match tag {
            HtmlTag::Document=>{self.attributes(node,&[]);self.blocks(node)?},
            HtmlTag::P|HtmlTag::Caption=>{self.attributes(node,&[]);let mut text=self.inline_children(node)?;self.push(&mut text,"\n\n")?;text},
            HtmlTag::H1|HtmlTag::H2|HtmlTag::H3|HtmlTag::H4|HtmlTag::H5|HtmlTag::H6=>{self.attributes(node,&[]);let level=match tag {HtmlTag::H1=>1,HtmlTag::H2=>2,HtmlTag::H3=>3,HtmlTag::H4=>4,HtmlTag::H5=>5,_=>6};let text=self.inline_children(node)?;format!("{} {}\n\n","#".repeat(level),text)},
            HtmlTag::Blockquote=>{self.attributes(node,&[]);let content=self.blocks(node)?;let mut result=String::new();for line in content.trim_end_matches('\n').split('\n') {self.push(&mut result,"> ")?;self.push(&mut result,line)?;self.push(&mut result,"\n")?;}self.push(&mut result,"\n")?;result},
            HtmlTag::Ul|HtmlTag::Ol=>self.list(node,tag==HtmlTag::Ol)?,
            HtmlTag::Li=>{self.attributes(node,&[HtmlAttribute::Checked]);self.blocks(node)?},
            HtmlTag::Pre=>{
                self.attributes(node,&[HtmlAttribute::Language]);let mut code=String::new();for child in node.children() {if let Some(text)=child.text_buffer() {for chunk in text.chunks() {self.push(&mut code,chunk)?;}}}
                let fence="`".repeat(longest_run(&code,'`').saturating_add(1).max(3));let language=mapped_text(node.attributes(),&self.schema.node_spec(node.kind())?.html,HtmlAttribute::Language).unwrap_or("");let mut result=format!("{fence}{language}\n");self.push(&mut result,&code)?;if !code.ends_with('\n') {self.push(&mut result,"\n")?;self.note("MARKDOWN_CODE_NEWLINE","A final newline was added to a fenced code block.");}self.push(&mut result,&fence)?;self.push(&mut result,"\n\n")?;result
            },
            HtmlTag::Table=>self.table(node)?,
            HtmlTag::Figure=>{
                self.attributes(node,&[]);
                if self.schema.node_spec(node.kind())?.atom {
                    self.note("MARKDOWN_MEDIA_LOST","Media playback and provider metadata were reduced to a safe link.");
                    let rule=&self.schema.node_spec(node.kind())?.html;
                    let src=mapped_text(node.attributes(),rule,HtmlAttribute::MediaSrc).ok_or(EditorError::InvalidAttribute)?;
                    format!("[{}](<{}>)\n\n",escape(mapped_text(node.attributes(),rule,HtmlAttribute::Title).filter(|title|!title.is_empty()).unwrap_or(src)),destination(src))
                } else {
                    let mut image=self.inline(node.child(0).ok_or(EditorError::InvalidNode)?)?;self.push(&mut image,"\n\n")?;
                    if node.child_count()>1 {self.note("MARKDOWN_IMAGE_CAPTION_LOST","Image caption association cannot be represented in Markdown.");let caption=self.inline_children(node.child(1).ok_or(EditorError::InvalidNode)?)?;self.push(&mut image,&caption)?;self.push(&mut image,"\n\n")?;}image
                }
            },
            HtmlTag::Hr=>{self.attributes(node,&[]);"---\n\n".into()},
            _=>{let mut result=self.inline(node)?;self.push(&mut result,"\n\n")?;result},
        };
        self.check(output)
    }
    fn list(&mut self,node:&Node,ordered:bool)->Result<String> {
        self.attributes(node,&[HtmlAttribute::Start]);let mut number=match mapped(node.attributes(),&self.schema.node_spec(node.kind())?.html,HtmlAttribute::Start) {Some(AttributeValue::Integer(value))=>*value,_=>1};let mut result=String::new();
        for item in node.children() {
            let mut marker=if ordered {format!("{number}. ")}else {"- ".into()};number=number.checked_add(1).ok_or(EditorError::Overflow)?;
            let indent=" ".repeat(marker.len());
            if let Some(AttributeValue::Bool(checked))=mapped(item.attributes(),&self.schema.node_spec(item.kind())?.html,HtmlAttribute::Checked) {marker.push_str(if *checked {"[x] "}else {"[ ] "});}
            self.attributes(item,&[HtmlAttribute::Checked]);let body=self.blocks(item)?;let mut lines=body.trim_end_matches('\n').split('\n');
            self.push(&mut result,&marker)?;if let Some(first)=lines.next() {self.push(&mut result,first)?;}self.push(&mut result,"\n")?;
            for line in lines {self.push(&mut result,&indent)?;self.push(&mut result,line)?;self.push(&mut result,"\n")?;}
            self.push(&mut result,"\n")?;
        }
        self.check(result)
    }
    fn table(&mut self,node:&Node)->Result<String> {
        self.attributes(node,&[]);
        if mapped_text(node.attributes(), &self.schema.node_spec(node.kind())?.html, HtmlAttribute::Role) == Some("presentation") {self.note("MARKDOWN_TABLE_LAYOUT_LOST", "Layout table semantics cannot be represented by a Markdown table.");}
        let caption = node.child(0).filter(|child|self.schema.node_spec(child.kind()).is_ok_and(|spec|spec.html.tag==HtmlTag::Caption));
        if caption.is_some() {self.note("MARKDOWN_TABLE_CAPTION_LOST", "A table caption was preserved without Markdown caption semantics.");}
        if self.table_needs_html(node) {return self.raw_block(node);}
        let mut prefix = match caption {Some(caption)=>self.block(caption)?,None=>String::new()};
        let mut rows=Vec::new();let mut width=0;
        for row in node.children().skip(usize::from(caption.is_some())) {self.attributes(row,&[]);let mut cells=Vec::new();for cell in row.children() {
            self.attributes(cell,&[]);if self.schema.html_span(cell,HtmlAttribute::Rowspan)?!=1 || self.schema.html_span(cell,HtmlAttribute::Colspan)?!=1 {self.note("MARKDOWN_TABLE_SPAN_LOST","Merged table cells were simplified to ordinary cells.");}
            let block=cell.child(0).ok_or(EditorError::InvalidNode)?;self.attributes(block,&[]);cells.push(self.inline_children(block)?);
        }width=width.max(cells.len());rows.push(cells);}
        if rows.is_empty() {return Err(EditorError::InvalidNode);}
        if node.child(usize::from(caption.is_some())).is_some_and(|row|row.children().any(|cell|self.schema.node_spec(cell.kind()).is_ok_and(|spec|spec.html.tag!=HtmlTag::Th))) {self.note("MARKDOWN_TABLE_HEADER_CHANGED","The first table row became a Markdown header row.");}
        let mut result=String::new();for (index,cells) in rows.iter().enumerate() {self.push(&mut result,"| ")?;for column in 0..width {if column>0 {self.push(&mut result," | ")?;}self.push(&mut result,cells.get(column).map(String::as_str).unwrap_or(""))?;}self.push(&mut result," |\n")?;if index==0 {self.push(&mut result,"| ")?;for column in 0..width {if column>0 {self.push(&mut result," | ")?;}self.push(&mut result,"---")?;}self.push(&mut result," |\n")?;}}
        self.push(&mut result,"\n")?;self.push(&mut prefix,&result)?;self.check(prefix)
    }
    fn marked_text(&mut self,raw:&str,marks:&[Mark])->Result<String> {
        let schema=self.schema;
        let code=marks.iter().any(|mark|schema.marks().get(&mark.kind).is_some_and(|spec|spec.html.tag==HtmlTag::Code));
        let mut content=if code {
            if raw.is_empty() {self.note("MARKDOWN_EMPTY_MARK_LOST","Formatting on empty text cannot be represented in Markdown.");String::new()} else {
                let fence_len=longest_run(raw,'`').saturating_add(1);
                if raw.len().checked_add(fence_len.saturating_mul(2)).and_then(|size|size.checked_add(2)).is_none_or(|size|size>self.max) {return Err(EditorError::QuotaExceeded);}
                let fence="`".repeat(fence_len);let normalized=raw.replace(['\r','\n']," ");
                if normalized!=raw {self.note("MARKDOWN_INLINE_CODE_NEWLINE","Line breaks in inline code became spaces.");}
                let pad=normalized.starts_with('`') || normalized.ends_with('`') || (normalized.starts_with(' ') && normalized.ends_with(' ') && !normalized.chars().all(|ch|ch==' '));
                if pad {format!("{fence} {normalized} {fence}")}else {format!("{fence}{normalized}{fence}")}
            }
        }else {escape(raw)};
        if !marks.is_empty() && raw.trim()!=raw {self.note("MARKDOWN_WHITESPACE_MARK_LOST","Formatting on boundary whitespace was simplified.");}
        if !marks.is_empty() && raw.is_empty() {self.note("MARKDOWN_EMPTY_MARK_LOST","Formatting on empty text cannot be represented in Markdown.");}
        let mut formatting=std::collections::BTreeSet::new();
        for mark in marks.iter().rev() {
            let spec=schema.marks().get(&mark.kind).ok_or(EditorError::InvalidSchema)?;
            if matches!(spec.html.tag,HtmlTag::Strong|HtmlTag::Em|HtmlTag::S) && !formatting.insert(spec.html.tag) {self.note("MARKDOWN_MARK_IDENTITY_LOST","Multiple schema marks with the same Markdown representation were combined.");continue;}
            match spec.html.tag {
                HtmlTag::Code=>{},
                HtmlTag::Strong|HtmlTag::Em|HtmlTag::S=>{
                    let delimiter=match spec.html.tag {HtmlTag::Strong=>"**",HtmlTag::Em=>"*",_=>"~~"};
                    if content.len().checked_add(delimiter.len()*2).is_none_or(|size|size>self.max) {return Err(EditorError::QuotaExceeded);}content=delimited(&content,delimiter);
                },
                HtmlTag::A=>{
                    if let Some(href)=mapped_text(&mark.attributes,&spec.html,HtmlAttribute::Href) {
                        let title=mapped_text(&mark.attributes,&spec.html,HtmlAttribute::Title);
                        let mut link=String::new();self.push(&mut link,"[")?;self.push(&mut link,&content)?;self.push(&mut link,"](<")?;self.push(&mut link,&destination(href))?;self.push(&mut link,">")?;
                        if let Some(title)=title {self.push(&mut link," \"")?;self.push(&mut link,&title.replace('\\',"\\\\").replace('"',"\\\""))?;self.push(&mut link,"\"")?;}
                        self.push(&mut link,")")?;content=link;
                    } else {self.note("MARKDOWN_LINK_DESTINATION_LOST","A link without a destination became ordinary text.");}
                    if mark.attributes.keys().any(|key|!spec.html.attributes.get(key).is_some_and(|mapping|matches!(mapping,HtmlAttribute::Href|HtmlAttribute::Title))) {self.note("MARKDOWN_LINK_ATTRIBUTES_LOST","Additional link attributes were omitted.");}
                },
                _=>self.note("MARKDOWN_MARK_LOST","A text style or mark cannot be represented in Markdown."),
            }
            if !mark.attributes.is_empty() && spec.html.tag!=HtmlTag::A {self.note("MARKDOWN_MARK_ATTRIBUTES_LOST","Text style attributes were omitted.");}
        }
        self.check(content)
    }
    fn inline(&mut self,node:&Node)->Result<String> {
        let schema=self.schema;let tag=schema.node_spec(node.kind())?.html.tag;
        if let Some(text)=node.text_buffer() {return self.marked_text(&text.to_text(),node.marks());}
        self.attributes(node,if tag==HtmlTag::Img {&[HtmlAttribute::Src,HtmlAttribute::Alt,HtmlAttribute::Title,HtmlAttribute::Href,HtmlAttribute::Target]}else {&[]});
        let content=match tag {
            HtmlTag::Br=>"  \n".into(),
            HtmlTag::Img=>{
                let rule=&schema.node_spec(node.kind())?.html;let src=mapped_text(node.attributes(),rule,HtmlAttribute::Src).ok_or(EditorError::InvalidAttribute)?;
                let alt=escape(mapped_text(node.attributes(),rule,HtmlAttribute::Alt).unwrap_or(""));let mut image=String::new();self.push(&mut image,"![")?;self.push(&mut image,&alt)?;self.push(&mut image,"](<")?;self.push(&mut image,&destination(src))?;self.push(&mut image,">")?;
                if let Some(title)=mapped_text(node.attributes(),rule,HtmlAttribute::Title) {self.push(&mut image," \"")?;self.push(&mut image,&title.replace('\\',"\\\\").replace('"',"\\\""))?;self.push(&mut image,"\"")?;}
                self.push(&mut image,")")?;
                if let Some(href)=mapped_text(node.attributes(),rule,HtmlAttribute::Href) {image=format!("[{image}](<{}>)",destination(href));}
                if mapped_text(node.attributes(),rule,HtmlAttribute::Target).is_some() {self.note("MARKDOWN_ATTRIBUTES_LOST","HTML attributes, style or layout metadata cannot be represented in Markdown.");}
                image
            },
            _=>{self.note("MARKDOWN_NODE_SIMPLIFIED","An unsupported inline node was reduced to its text content.");self.inline_children(node)?},
        };self.check(content)
    }
}
fn mapped<'a>(attributes:&'a Attributes,rule:&HtmlRule,mapping:HtmlAttribute)->Option<&'a AttributeValue> {rule.attributes.iter().find(|(_,value)|**value==mapping).and_then(|(key,_)|attributes.get(key))}
fn mapped_text<'a>(attributes:&'a Attributes,rule:&HtmlRule,mapping:HtmlAttribute)->Option<&'a str> {match mapped(attributes,rule,mapping) {Some(AttributeValue::Text(value))=>Some(value),_=>None}}
fn longest_run(value:&str,target:char)->usize {let mut longest=0;let mut run=0;for ch in value.chars() {if ch==target {run+=1;longest=longest.max(run);}else {run=0;}}longest}
fn escape(value:&str)->String {let mut output=String::new();for ch in value.chars() {if ch.is_ascii_punctuation() {output.push('\\');}output.push(ch);}output}
fn destination(value:&str)->String {let mut output=String::new();for ch in value.chars() {match ch {'<'=>output.push_str("%3C"),'>'=>output.push_str("%3E"),' '=>output.push_str("%20"),'"'=>output.push_str("%22"),'\n'=>output.push_str("%0A"),'\r'=>output.push_str("%0D"),_=>output.push(ch)}}output}
fn delimited(content:&str,delimiter:&str)->String {let trimmed=content.trim();if trimmed.is_empty() {return content.into();}let start=content.len()-content.trim_start().len();let end=content.trim_end().len();format!("{}{delimiter}{}{delimiter}{}",&content[..start],&content[start..end],&content[end..])}
fn table_delimiter(node:&Node)->bool {
    let unsafe_value=|value:&AttributeValue|matches!(value,AttributeValue::Text(value) if value.contains(['|','\r','\n']));
    node.attributes().values().any(unsafe_value) || node.marks().iter().any(|mark|mark.attributes.values().any(unsafe_value)) || node.text_buffer().is_some_and(|text|text.chunks().any(|chunk|chunk.contains(['|','\r','\n']))) || node.children().any(|child|table_delimiter(child))
}
