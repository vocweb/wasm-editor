use std::rc::Rc;
use std::io::Write;
use serde::{Deserialize,Serialize};
use crate::{error::{EditorError,Result},limits::Limits,model::{Attributes,Mark,Node},position::{Position,Selection},schema::Schema,transaction::State};
use super::encoding::json_size;
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {kind:String,attributes:Attributes,marks:Vec<Mark>,text:Option<String>,children:u32}
#[derive(Serialize)]
struct RecordRef<'a> {kind:&'a str,attributes:&'a Attributes,marks:&'a [Mark],text:Option<&'a str>,children:u32}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {version:u32,revision:u64,selection:WireSelection,document:Vec<Record>}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct WirePosition {path:Vec<u32>,offset:u32}
#[derive(Serialize,Deserialize)]
#[serde(tag="type",rename_all="snake_case",deny_unknown_fields)]
enum WireSelection {Text {anchor:WirePosition,head:WirePosition},Cells {table:Vec<u32>,anchor:[u32;2],head:[u32;2]}}
#[derive(Serialize)]
struct PositionRef<'a> {path:&'a [u32],offset:u32}
#[derive(Serialize)]
#[serde(tag="type",rename_all="snake_case")]
enum SelectionRef<'a> {Text {anchor:PositionRef<'a>,head:PositionRef<'a>},Cells {table:&'a [u32],anchor:[u32;2],head:[u32;2]}}
impl<'a> From<&'a Selection> for SelectionRef<'a> {fn from(selection:&'a Selection)->Self {match selection {Selection::Text {anchor,head}=>Self::Text {anchor:PositionRef {path:&anchor.path,offset:anchor.offset},head:PositionRef {path:&head.path,offset:head.offset}},Selection::Cells {table,anchor,head}=>Self::Cells {table,anchor:*anchor,head:*head}}}}
impl From<WireSelection> for Selection {fn from(selection:WireSelection)->Self {match selection {WireSelection::Text {anchor,head}=>Self::Text {anchor:Position {path:anchor.path,offset:anchor.offset},head:Position {path:head.path,offset:head.offset}},WireSelection::Cells {table,anchor,head}=>Self::Cells {table,anchor,head}}}}
// 木を平坦な前順序で記録し、有効な深さを JSON の再帰制限から独立させる。
// Lưu cây theo tiền thứ tự phẳng để độ sâu hợp lệ không phụ thuộc giới hạn đệ quy JSON.
pub(crate) fn own_size(node:&Node)->Result<u64> {
    let record=RecordRef {kind:node.kind(),attributes:node.attributes(),marks:node.marks(),text:node.text_buffer().map(|_|""),children:u32::try_from(node.child_count()).map_err(|_|EditorError::QuotaExceeded)?};
    json_size(&record)?.checked_add(node.text_buffer().map_or(0,|text|text.json_bytes())).and_then(|size|size.checked_add(1)).ok_or(EditorError::Overflow)
}
pub(crate) fn state_size(root:&Node,selection:&Selection,revision:u64)->Result<u64> {
    #[derive(Serialize)] struct Header<'a> {version:u32,revision:u64,selection:SelectionRef<'a>,document:[u8;0]}
    let overhead=json_size(&Header {version:1,revision,selection:selection.into(),document:[]})?;
    root.metrics().snapshot_bytes.checked_sub(1).and_then(|size|size.checked_add(overhead)).ok_or(EditorError::Overflow)
}
pub(crate) fn export(state:&State)->Result<String> {
    let expected=state_size(state.root(),state.selection(),state.revision())?;
    if expected>state.limits().max_snapshot_bytes as u64 {return Err(EditorError::QuotaExceeded);}
    let mut output=Vec::with_capacity(usize::try_from(expected).map_err(|_|EditorError::QuotaExceeded)?);
    output.extend_from_slice(b"{\"version\":1,\"revision\":");
    encode(&mut output,&state.revision())?;
    output.extend_from_slice(b",\"selection\":");encode(&mut output,&SelectionRef::from(state.selection()))?;
    output.extend_from_slice(b",\"document\":[");
    let mut pending=vec![state.root().as_ref()];let mut first=true;
    while let Some(node)=pending.pop() {
        if !first {output.push(b',');}first=false;
        output.extend_from_slice(b"{\"kind\":");encode(&mut output,&node.kind())?;
        output.extend_from_slice(b",\"attributes\":");encode(&mut output,node.attributes())?;
        output.extend_from_slice(b",\"marks\":");encode(&mut output,&node.marks())?;
        output.extend_from_slice(b",\"text\":");
        if let Some(text)=node.text_buffer() {output.push(b'"');for chunk in text.chunks() {json_text(chunk,&mut output)?;}output.push(b'"');} else {output.extend_from_slice(b"null");}
        output.extend_from_slice(b",\"children\":");encode(&mut output,&node.child_count())?;output.push(b'}');
        pending.extend(node.children().rev().map(|node|node.as_ref()));
    }
    output.extend_from_slice(b"]}");
    if output.len() as u64!=expected {return Err(EditorError::InvalidSnapshot);}
    String::from_utf8(output).map_err(|_|EditorError::InvalidEncoding)
}
fn encode(output:&mut Vec<u8>,value:&impl Serialize)->Result<()> {serde_json::to_writer(output,value).map_err(|_|EditorError::InvalidSnapshot)}
fn json_text(text:&str,output:&mut Vec<u8>)->Result<()> {
    for byte in text.bytes() {
        let escaped:&[u8]=match byte {b'"'=>b"\\\"",b'\\'=>b"\\\\",b'\n'=>b"\\n",b'\r'=>b"\\r",b'\t'=>b"\\t",8=>b"\\b",12=>b"\\f",0..=31=>{let hex=b"0123456789abcdef";output.extend_from_slice(&[b'\\',b'u',b'0',b'0',hex[(byte/16) as usize],hex[(byte%16) as usize]]);continue;},_=>{output.push(byte);continue;}};
        output.write_all(escaped).map_err(|_|EditorError::Overflow)?;
    }Ok(())
}
pub(crate) fn import(schema:Schema,input:&str,limits:Limits)->Result<State> {
    preflight(input,limits.max_snapshot_bytes,16,limits.max_nodes,Some(limits.max_depth as usize))?;
    let snapshot:Snapshot=serde_json::from_str(input).map_err(|_|EditorError::InvalidSnapshot)?;
    if snapshot.version!=1 || snapshot.revision>9_007_199_254_740_991 || snapshot.document.is_empty() {return Err(EditorError::InvalidSnapshot);}
    if snapshot.document.len() as u64>limits.max_nodes {return Err(EditorError::QuotaExceeded);}
    let mut built:Vec<Rc<Node>>=Vec::new();
    for record in snapshot.document.into_iter().rev() {
        let count=record.children as usize;if count>built.len() {return Err(EditorError::InvalidSnapshot);}
        let node=if let Some(text)=record.text {
            if record.kind!="text" || count!=0 || !record.attributes.is_empty() {return Err(EditorError::InvalidSnapshot);}Node::text(&text,record.marks)?
        } else {
            if !record.marks.is_empty() {return Err(EditorError::InvalidSnapshot);}
            let mut children=Vec::with_capacity(count);for _ in 0..count {children.push(built.pop().ok_or(EditorError::InvalidSnapshot)?);}Node::branch(record.kind,record.attributes,children)?
        };
        if node.metrics().depth>limits.max_depth {return Err(EditorError::QuotaExceeded);}built.push(node);
    }
    if built.len()!=1 {return Err(EditorError::InvalidSnapshot);}
    let mut state=State::new(built.pop().ok_or(EditorError::InvalidSnapshot)?,snapshot.selection.into(),schema,limits)?;
    state.restore_revision(snapshot.revision)?;Ok(state)
}
// serde の前に容器だけを数え、巨大な割当とスタック消費を先に拒む。
// Đếm cấu trúc chứa trước serde để từ chối cấp phát và dùng ngăn xếp quá lớn.
pub(crate) fn preflight(input:&str,max_bytes:usize,max_depth:usize,max_items:u64,max_scalar_items:Option<usize>)->Result<()> {
    if input.len()>max_bytes {return Err(EditorError::QuotaExceeded);}
    let mut stack:Vec<(u8,usize,bool)>=Vec::new();let mut string=false;let mut escaped=false;let mut items=0u64;
    for byte in input.bytes() {
        if string {if escaped {escaped=false;} else if byte==b'\\' {escaped=true;} else if byte==b'"' {string=false;} else if byte<32 {return Err(EditorError::InvalidSnapshot);}continue;}
        let depth=stack.len();
        if let Some((b'[',count,expecting))=stack.last_mut()
            && *expecting && !byte.is_ascii_whitespace() && !matches!(byte,b']'|b',') {
            *expecting=false;
            *count=count.checked_add(1).ok_or(EditorError::Overflow)?;
            let limit=if matches!(byte,b'{'|b'[') {
                if max_scalar_items.is_some() && depth==4 {Some(crate::limits::MAX_APPLIED_MARKS)} else {None}
            } else {max_scalar_items.map(|max|max.max(2))};
            if limit.is_some_and(|max|*count>max) {return Err(EditorError::QuotaExceeded);}
        }
        match byte {
            b'"'=>string=true,
            b'{'|b'['=>{
                if stack.len()==2 && stack.last().is_some_and(|entry|entry.0==b'[') && byte==b'{' {items=items.checked_add(1).ok_or(EditorError::Overflow)?;if items>max_items {return Err(EditorError::QuotaExceeded);}}
                if stack.len()>=max_depth {return Err(EditorError::QuotaExceeded);}stack.push((byte,0,true));
            },
            b'}'|b']'=>{if stack.pop().map(|entry|entry.0)!=Some(if byte==b'}' {b'{'} else {b'['}) {return Err(EditorError::InvalidSnapshot);}},
            b','=>{if let Some((b'[',_,expecting))=stack.last_mut() {*expecting=true;}},
            _=>{},
        }
    }
    if string || !stack.is_empty() {return Err(EditorError::InvalidSnapshot);}Ok(())
}
