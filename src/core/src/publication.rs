use std::collections::BTreeMap;

use url::Url;

use crate::{
    error::{EditorError, Result},
    interchange,
    limits::{Limits, MAX_APPLIED_MARKS},
    model::AttributeValue,
    parser_sink::{self, ParsedDom, RawKind},
    policy::{HtmlAttribute, HtmlRule, HtmlTag, UrlKind, css_value},
    schema::{AttributeDomain, AttributeSpec, Schema},
};

const HTML_NAMESPACE: &str = "http://www.w3.org/1999/xhtml";

/// 公開用の閉じた文法を再直列化し、交換形式の許可範囲を広げない。
/// Tuần tự hóa lại ngữ pháp xuất bản đóng để không nới miền cho phép của định dạng trao đổi.
pub fn normalize(schema: &Schema, input: &str, limits: &Limits) -> Result<String> {
    let marks = schema.node_spec("text")?.marks.len().min(MAX_APPLIED_MARKS) as u64;
    let raw_nodes = limits.max_nodes.checked_mul(marks + 8).and_then(|count| count.checked_add(16)).ok_or(EditorError::Overflow)?;
    let raw_depth = limits.max_depth.checked_mul(3).and_then(|depth| depth.checked_add(marks as u32 + 16)).ok_or(EditorError::Overflow)?;
    let dom = parser_sink::parse_fragment(input, limits.max_input_bytes, raw_nodes, raw_depth).map_err(publication_error)?;
    for node in &dom.nodes {
        if let RawKind::Element { name, .. } = &node.kind
            && (name.ns.as_ref() != HTML_NAMESPACE || matches!(name.local.as_ref(), "script" | "style" | "iframe" | "object" | "embed" | "svg" | "math" | "template" | "slot" | "head" | "noscript" | "noembed" | "noframes" | "xmp" | "plaintext" | "textarea" | "title" | "base" | "link" | "meta" | "audio" | "video" | "source")) {
            return Err(EditorError::PublishUnsafeHtml);
        }
    }
    let container = dom.nodes[dom.root].children.first().copied().filter(|index| {
        dom.nodes[dom.root].children.len() == 1 && matches!(&dom.nodes[*index].kind, RawKind::Element { name, .. } if name.local.as_ref() == "html")
    }).unwrap_or(dom.root);
    let mut roots = dom.nodes[container].children.iter().copied().filter(|index| !matches!(&dom.nodes[*index].kind, RawKind::Text(text) if text.trim().is_empty()));
    let root = roots.next().ok_or(EditorError::PublishUnsafeHtml)?;
    if roots.next().is_some() { return Err(EditorError::PublishUnsafeHtml); }
    let mut normalizer = Normalizer { schema, dom: &dom, maximum: limits.max_input_bytes, canonical: String::new(), semantic: String::new() };
    normalizer.visit(root, None, Context::default(), true, true)?;
    let imported = interchange::import_html(schema, &normalizer.semantic, limits).map_err(publication_error)?;
    if !imported.diagnostics.is_empty() { return Err(EditorError::PublishUnsafeHtml); }
    Ok(normalizer.canonical)
}

fn publication_error(error: EditorError) -> EditorError {
    match error {
        EditorError::QuotaExceeded | EditorError::Overflow | EditorError::PublishBaseUrlRequired => error,
        _ => EditorError::PublishUnsafeHtml,
    }
}

#[derive(Clone, Copy, Default)]
struct Context { code: bool, footnote: Option<usize>, atom: bool }

struct Normalizer<'a> {
    schema: &'a Schema,
    dom: &'a ParsedDom,
    maximum: usize,
    canonical: String,
    semantic: String,
}
impl Normalizer<'_> {
    fn visit(&mut self, index: usize, parent: Option<usize>, context: Context, root: bool, semantic: bool) -> Result<()> {
        let dom = self.dom;
        let raw = &dom.nodes[index];
        let RawKind::Element { name, attrs } = &raw.kind else {
            return match &raw.kind {
                RawKind::Text(text) => {
                    escaped(text, &mut self.canonical, false, self.maximum)?;
                    if semantic { escaped(text, &mut self.semantic, false, self.maximum)?; }
                    Ok(())
                },
                _ => Err(EditorError::PublishUnsafeHtml),
            };
        };
        let tag = name.local.as_ref();
        let mut attributes = BTreeMap::new();
        for attribute in attrs {
            if !attribute.name.ns.as_ref().is_empty() { return Err(EditorError::PublishUnsafeHtml); }
            attributes.insert(attribute.name.local.to_string(), attribute.value.to_string());
        }
        let node_kind = attributes.get("data-node-type").map(String::as_str);
        let mark_kind = attributes.get("data-mark-type").map(String::as_str);
        if node_kind.is_some() && mark_kind.is_some() || context.atom && (node_kind.is_some() || mark_kind.is_some()) { return Err(EditorError::PublishUnsafeHtml); }
        let node_spec = node_kind.map(|kind| self.schema.node_spec(kind).map_err(publication_error)).transpose()?;
        let mark_spec = mark_kind.map(|kind| self.schema.marks().get(kind).ok_or(EditorError::PublishUnsafeHtml)).transpose()?;
        if let Some(spec) = node_spec {
            let expected = match spec.html.tag { HtmlTag::Document => "div", HtmlTag::Text => "span", tag => tag.name() };
            if tag != expected || (spec.html.tag == HtmlTag::Document) != root { return Err(EditorError::PublishUnsafeHtml); }
        }
        if let Some(spec) = mark_spec
            && (spec.html.tag.name() != tag || !self.schema.node_spec("text")?.marks.contains(mark_kind.unwrap_or_default())) { return Err(EditorError::PublishUnsafeHtml); }
        if context.code && (node_spec.is_some_and(|spec| spec.html.tag != HtmlTag::Text) || mark_spec.is_some()) { return Err(EditorError::PublishUnsafeHtml); }
        if root && (tag != "div" || node_kind != Some(self.schema.root_kind()) || attributes.get("class").map(String::as_str) != Some("wasme-content")) { return Err(EditorError::PublishUnsafeHtml); }
        let parent_tag = parent.and_then(|index| match &self.dom.nodes[index].kind { RawKind::Element { name, .. } => Some(name.local.as_ref()), _ => None });
        let parent_class = parent.and_then(|index| self.attribute(index, "class"));
        let parent_media = parent_class == Some("wasme-media");
        let backlink = attributes.get("data-footnote-backlink").map(String::as_str) == Some("true");
        let text_wrapper = tag == "span" && node_spec.is_none() && mark_spec.is_none() && !context.atom;
        let token = attributes.get("class").is_some_and(|class| matches!(class.as_str(), "wasme-code-plain" | "wasme-code-comment" | "wasme-code-string" | "wasme-code-number" | "wasme-code-keyword" | "wasme-code-punctuation" | "wasme-code-tag"));
        let image_wrapper = tag == "span" && attributes.get("class").map(String::as_str) == Some("wasme-image");
        let checkbox = tag == "input" && parent_tag == Some("li");
        let status = tag == "p" && parent_media && attributes.get("role").map(String::as_str) == Some("status");
        let button = tag == "button" && parent_media;
        let footnote_link = context.footnote.is_some() && (context.atom && parent_tag == Some("sup") || backlink && parent == context.footnote);
        let link = tag == "a" && mark_spec.is_none() && (parent_class == Some("wasme-image") || parent_media || footnote_link);
        let superscript = tag == "sup" && parent == context.footnote && context.atom && node_spec.is_none() && mark_spec.is_none();
        let code_wrapper = tag == "code" && parent_tag == Some("pre") && node_spec.is_none() && mark_spec.is_none();
        let table_wrapper = tag == "tbody" && parent_tag == Some("table");
        if node_spec.is_none() && mark_spec.is_none() && !(text_wrapper || checkbox || status || button || link || superscript || code_wrapper || table_wrapper) { return Err(EditorError::PublishUnsafeHtml); }
        if token && (!text_wrapper || !context.code) { return Err(EditorError::PublishUnsafeHtml); }
        if image_wrapper && !text_wrapper { return Err(EditorError::PublishUnsafeHtml); }
        if image_wrapper && (raw.children.len() != 1 || !matches!(&dom.nodes[raw.children[0]].kind, RawKind::Element { name, .. } if matches!(name.local.as_ref(), "a" | "img"))) { return Err(EditorError::PublishUnsafeHtml); }
        if token && raw.children.iter().any(|child| !matches!(&dom.nodes[*child].kind, RawKind::Text(_))) { return Err(EditorError::PublishUnsafeHtml); }
        if checkbox {
            if attributes.get("type").map(String::as_str) != Some("checkbox") || !attributes.contains_key("disabled") || attributes.get("aria-label").map(String::as_str) != Some("Completed task") { return Err(EditorError::PublishUnsafeHtml); }
            let checked = attributes.contains_key("checked");
            if parent.and_then(|index| self.attribute(index, "data-checked")) != Some(if checked { "true" } else { "false" }) { return Err(EditorError::PublishUnsafeHtml); }
        }
        if button && (attributes.get("type").map(String::as_str) != Some("button") || !attributes.contains_key("disabled")) { return Err(EditorError::PublishUnsafeHtml); }
        if backlink && !(link && parent == context.footnote) { return Err(EditorError::PublishUnsafeHtml); }
        if (status || button || footnote_link && tag == "a" || parent_media && tag == "a") && raw.children.iter().any(|child| !matches!(&dom.nodes[*child].kind, RawKind::Text(_))) { return Err(EditorError::PublishUnsafeHtml); }
        if link && !attributes.contains_key("href") { return Err(EditorError::PublishUnsafeHtml); }
        if superscript && (raw.children.len() != 1 || !matches!(&dom.nodes[raw.children[0]].kind, RawKind::Element { name, .. } if name.local.as_ref() == "a")) { return Err(EditorError::PublishUnsafeHtml); }
        if let Some(spec) = node_spec
            && spec.html.attributes.values().any(|mapping| *mapping == HtmlAttribute::FootnoteNumber) {
            let count = raw.children.iter().filter(|child| self.attribute(**child, "data-footnote-backlink") == Some("true")).count();
            if spec.atom {
                if raw.children.len() != 1 || !matches!(&dom.nodes[raw.children[0]].kind, RawKind::Element { name, .. } if name.local.as_ref() == "sup") { return Err(EditorError::PublishUnsafeHtml); }
            } else if count != 1 { return Err(EditorError::PublishUnsafeHtml); }
        }
        if footnote_link && tag == "a" {
            let owner = context.footnote.ok_or(EditorError::PublishUnsafeHtml)?;
            let reference = self.attribute(owner, "data-reference").ok_or(EditorError::PublishUnsafeHtml)?;
            let number = self.attribute(owner, "data-footnote-number").ok_or(EditorError::PublishUnsafeHtml)?;
            let label = attributes.get("aria-label").map(String::as_str).ok_or(EditorError::PublishUnsafeHtml)?;
            let text: &str = raw.children.first().and_then(|child| match &dom.nodes[*child].kind { RawKind::Text(text) => Some(text.as_ref()), _ => None }).ok_or(EditorError::PublishUnsafeHtml)?;
            if raw.children.len() != 1 || attributes.get("href").and_then(|href| href.strip_prefix('#')) != Some(reference)
                || if backlink { text.strip_prefix("↩ ") != Some(number) || label.strip_prefix("Back to footnote ") != Some(number) } else { text != number || label.strip_prefix("Footnote ") != Some(number) } {
                return Err(EditorError::PublishUnsafeHtml);
            }
        }
        let rule = node_spec.map(|spec| (&spec.html, &spec.attributes)).or_else(|| mark_spec.map(|spec| (&spec.html, &spec.attributes)));
        let link_rule = if link && parent_class == Some("wasme-image") { self.schema.marks().values().find(|spec| spec.html.tag == HtmlTag::A).map(|spec| (&spec.html, &spec.attributes)) } else { None };
        let rule = rule.or(link_rule);
        let mut canonical_attributes = BTreeMap::new();
        let mut semantic_attributes = BTreeMap::new();
        for (key, value) in &attributes {
            let presentation = match key.as_str() {
                "class" => {
                    if !(root && value == "wasme-content" || image_wrapper && value == "wasme-image" || token || tag == "figure" && node_spec.is_some_and(|spec| spec.atom) && value == "wasme-media") { return Err(EditorError::PublishUnsafeHtml); }
                    true
                },
                "data-wasme-theme" => { if !root || !identifier(value) { return Err(EditorError::PublishUnsafeHtml); } true },
                "aria-label" => {
                    if value.len() > 4096 || !(node_spec.is_some_and(|spec| spec.atom) || link && context.footnote.is_some() || checkbox || button || status) { return Err(EditorError::PublishUnsafeHtml); }
                    true
                },
                "data-footnote-backlink" => { if !backlink { return Err(EditorError::PublishUnsafeHtml); } true },
                "type" if checkbox || button => true,
                "disabled" if checkbox || button => { if !matches!(value.as_str(), "" | "disabled") { return Err(EditorError::PublishUnsafeHtml); } true },
                "checked" if checkbox => { if !matches!(value.as_str(), "" | "checked") { return Err(EditorError::PublishUnsafeHtml); } true },
                "role" if status => true,
                "data-node-type" | "data-mark-type" => false,
                "rel" => { if tag != "a" || value != "noopener noreferrer" { return Err(EditorError::PublishUnsafeHtml); } false },
                "style" => {
                    let (rule, specs) = rule.ok_or(EditorError::PublishUnsafeHtml)?;
                    let style = self.style(value, rule, specs)?;
                    canonical_attributes.insert(key.clone(), style.clone());
                    semantic_attributes.insert(key.clone(), style);
                    continue;
                },
                _ => false,
            };
            let normalized = if presentation || matches!(key.as_str(), "data-node-type" | "data-mark-type" | "rel") { value.clone() } else if key == "href" && link && (footnote_link || parent_media) {
                let href = self.url(value, UrlKind::Link)?;
                if footnote_link && !value.starts_with('#') { return Err(EditorError::PublishUnsafeHtml); }
                if parent_media {
                    let source = parent.and_then(|index| self.attribute(index, "data-media-src")).ok_or(EditorError::PublishUnsafeHtml)?;
                    if href != self.url(source, UrlKind::Media)? { return Err(EditorError::PublishUnsafeHtml); }
                }
                href
            } else {
                let (rule, specs) = rule.ok_or(EditorError::PublishUnsafeHtml)?;
                let (model_key, mapping) = rule.attributes.iter().find(|(_, mapping)| mapping.name() == key).ok_or(EditorError::PublishUnsafeHtml)?;
                self.value(value, &specs.get(model_key).ok_or(EditorError::InvalidSchema)?.domain, *mapping)?
            };
            canonical_attributes.insert(key.clone(), normalized.clone());
            if !presentation { semantic_attributes.insert(key.clone(), normalized); }
        }
        if let Some((rule, specs)) = rule {
            for (key, spec) in specs {
                if spec.required && !rule.attributes.get(key).is_some_and(|mapping| attributes.contains_key(mapping.name())) && !rule.styles.get(key).is_some_and(|property| semantic_attributes.get("style").is_some_and(|style| style.split(';').any(|declaration| declaration.split_once(':').is_some_and(|(name, _)| name == property.name())))) { return Err(EditorError::PublishUnsafeHtml); }
            }
        }
        let transparent = text_wrapper || node_spec.is_some_and(|spec| spec.html.tag == HtmlTag::Text) || table_wrapper;
        let decoration = checkbox || status || button || backlink;
        let semantic_element = semantic && !transparent && !decoration;
        let void = matches!(tag, "img" | "br" | "hr" | "input");
        if void && !raw.children.is_empty() { return Err(EditorError::PublishUnsafeHtml); }
        opening(tag, &canonical_attributes, &mut self.canonical, self.maximum)?;
        if semantic_element { opening(tag, &semantic_attributes, &mut self.semantic, self.maximum)?; }
        let child_context = Context {
            code: context.code || node_spec.is_some_and(|spec| spec.html.tag == HtmlTag::Pre),
            footnote: if node_spec.is_some_and(|spec| spec.html.attributes.values().any(|mapping| *mapping == HtmlAttribute::FootnoteNumber)) { Some(index) } else { context.footnote },
            atom: context.atom || node_spec.is_some_and(|spec| spec.atom),
        };
        for child in &raw.children { self.visit(*child, Some(index), child_context, false, semantic && !decoration)?; }
        if !void {
            closing(tag, &mut self.canonical, self.maximum)?;
            if semantic_element { closing(tag, &mut self.semantic, self.maximum)?; }
        }
        Ok(())
    }

    fn attribute(&self, index: usize, key: &str) -> Option<&str> {
        let RawKind::Element { attrs, .. } = &self.dom.nodes[index].kind else { return None; };
        attrs.iter().find(|attribute| attribute.name.ns.as_ref().is_empty() && attribute.name.local.as_ref() == key).map(|attribute| attribute.value.as_ref())
    }

    fn value(&self, value: &str, domain: &AttributeDomain, mapping: HtmlAttribute) -> Result<String> {
        let typed = match domain {
            AttributeDomain::Bool => AttributeValue::Bool(match mapping { HtmlAttribute::Reversed => true, _ => match value { "true" => true, "false" => false, _ => return Err(EditorError::PublishUnsafeHtml) } }),
            AttributeDomain::Integer { .. } => AttributeValue::Integer(value.parse().map_err(|_| EditorError::PublishUnsafeHtml)?),
            _ => AttributeValue::Text(value.into()),
        };
        if !domain.accepts(&typed, self.schema.policy()) { return Err(EditorError::PublishUnsafeHtml); }
        match domain {
            AttributeDomain::Url { kind } => self.url(value, *kind),
            AttributeDomain::ImageSources => {
                let mut output = String::new();
                for candidate in value.split(',') {
                    let mut parts = candidate.split_ascii_whitespace();
                    let source = parts.next().ok_or(EditorError::PublishUnsafeHtml)?;
                    let width = parts.next().ok_or(EditorError::PublishUnsafeHtml)?;
                    if !output.is_empty() { output.push_str(", "); }
                    output.push_str(&self.url(source, UrlKind::Image)?); output.push(' '); output.push_str(width);
                }
                if !self.schema.policy().validate_image_sources(&output) { return Err(EditorError::PublishUnsafeHtml); }
                Ok(output)
            },
            _ => Ok(match typed { AttributeValue::Text(value) => value, AttributeValue::Integer(value) => value.to_string(), AttributeValue::Bool(value) => value.to_string() }),
        }
    }

    fn url(&self, value: &str, kind: UrlKind) -> Result<String> {
        self.schema.policy().validate_url(value, kind).map_err(publication_error)?;
        if kind == UrlKind::Link && value.starts_with('#') { return Ok(value.into()); }
        let url = match Url::parse(value) {
            Ok(url) => url,
            Err(url::ParseError::RelativeUrlWithoutBase) => {
                let base = self.schema.policy().base_url.as_deref().ok_or(EditorError::PublishBaseUrlRequired)?;
                Url::parse(base).and_then(|base| base.join(value)).map_err(|_| EditorError::PublishUnsafeHtml)?
            },
            Err(_) => return Err(EditorError::PublishUnsafeHtml),
        };
        self.schema.policy().validate_url(url.as_str(), kind).map_err(publication_error)?;
        Ok(url.into())
    }

    fn style(&self, value: &str, rule: &HtmlRule, specs: &BTreeMap<String, AttributeSpec>) -> Result<String> {
        let mut declarations = BTreeMap::new();
        for declaration in value.split(';').filter(|declaration| !declaration.trim().is_empty()) {
            let (name, value) = declaration.split_once(':').ok_or(EditorError::PublishUnsafeHtml)?;
            let (name, value) = (name.trim(), value.trim());
            let (key, property) = rule.styles.iter().find(|(_, property)| property.name() == name).ok_or(EditorError::PublishUnsafeHtml)?;
            let domain = &specs.get(key).ok_or(EditorError::InvalidSchema)?.domain;
            let value = if matches!(domain, AttributeDomain::Css { values, .. } if values.contains(value)) { value.into() } else { cssom_color(value, domain).or_else(|| cssom_numeric(value, domain)).unwrap_or_else(|| value.into()) };
            if !css_value(*property, &value) || !domain.accepts(&AttributeValue::Text(value.clone()), self.schema.policy()) || declarations.insert(name, value).is_some() { return Err(EditorError::PublishUnsafeHtml); }
        }
        if declarations.is_empty() { return Err(EditorError::PublishUnsafeHtml); }
        let mut output = String::new();
        for (name, value) in declarations {
            if !output.is_empty() { output.push(';'); }
            output.push_str(name); output.push(':'); output.push_str(&value);
        }
        Ok(output)
    }
}

// CSSOM の色表現だけを宣言済みの値へ戻し、交換形式の色領域を広げない。
// Chỉ đổi biểu diễn màu CSSOM về giá trị đã khai báo để không nới miền màu của định dạng trao đổi.
fn cssom_color(value: &str, domain: &AttributeDomain) -> Option<String> {
    let AttributeDomain::Css { values, .. } = domain else { return None; };
    let (body, rgba) = value.strip_prefix("rgb(").map(|body| (body, false)).or_else(|| value.strip_prefix("rgba(").map(|body| (body, true)))?;
    let mut components = body.strip_suffix(')')?.split(',');
    let mut rgb = [0; 3];
    for channel in &mut rgb {
        let value = components.next()?.trim();
        if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) { return None; }
        *channel = value.parse::<u8>().ok()?;
    }
    let alpha = if rgba { components.next()?.trim().parse::<f64>().ok()? } else { 1.0 };
    if components.next().is_some() { return None; }
    values.iter().find(|candidate| color_bytes(candidate).is_some_and(|color| color[..3] == rgb && alpha == (f64::from(color[3]) / 255.0 * 1000.0).round() / 1000.0)).cloned()
}

// CSSOM の数値表現を有限候補へ戻し、大文字単位や小数表記だけの差を拒まない。
// Đổi biểu diễn số CSSOM về ứng viên hữu hạn để không từ chối khác biệt riêng ở chữ hoa đơn vị hay số thập phân.
fn cssom_numeric(value: &str, domain: &AttributeDomain) -> Option<String> {
    let AttributeDomain::Css { property, values } = domain else { return None; };
    if !matches!(property, crate::policy::CssProperty::LineHeight | crate::policy::CssProperty::FontSize | crate::policy::CssProperty::Width | crate::policy::CssProperty::Height | crate::policy::CssProperty::MarginLeft | crate::policy::CssProperty::BorderWidth) { return None; }
    values.iter().find(|candidate| {
        let mut left_input = cssparser::ParserInput::new(value);
        let mut right_input = cssparser::ParserInput::new(candidate);
        let mut left = cssparser::Parser::new(&mut left_input);
        let mut right = cssparser::Parser::new(&mut right_input);
        match (left.next().cloned(), right.next().cloned()) {
            (Ok(cssparser::Token::Number { value: a, .. }), Ok(cssparser::Token::Number { value: b, .. })) => a == b && left.is_exhausted() && right.is_exhausted(),
            (Ok(cssparser::Token::Dimension { value: a, unit: x, .. }), Ok(cssparser::Token::Dimension { value: b, unit: y, .. })) => a == b && x.eq_ignore_ascii_case(&y) && left.is_exhausted() && right.is_exhausted(),
            _ => false,
        }
    }).cloned()
}

fn color_bytes(value: &str) -> Option<[u8; 4]> {
    let Some(hex) = value.strip_prefix('#') else {
        return match value {
            "black" => Some([0, 0, 0, 255]), "white" => Some([255, 255, 255, 255]),
            "red" => Some([255, 0, 0, 255]), "green" => Some([0, 128, 0, 255]),
            "blue" => Some([0, 0, 255, 255]), "yellow" => Some([255, 255, 0, 255]),
            "gray" => Some([128, 128, 128, 255]), "transparent" => Some([0, 0, 0, 0]),
            _ => None,
        };
    };
    if !matches!(hex.len(), 3 | 4 | 6 | 8) || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    let mut color = [0, 0, 0, 255];
    if hex.len() <= 4 {
        for (index, byte) in hex.bytes().enumerate() {
            color[index] = (byte as char).to_digit(16)? as u8 * 17;
        }
    } else {
        for (index, start) in (0..hex.len()).step_by(2).enumerate() {
            color[index] = u8::from_str_radix(&hex[start..start + 2], 16).ok()?;
        }
    }
    Some(color)
}

fn identifier(value: &str) -> bool { !value.is_empty() && value.len() <= 64 && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')) }

fn append(output: &mut String, value: &str, maximum: usize) -> Result<()> {
    if output.len().checked_add(value.len()).is_none_or(|length| length > maximum) { return Err(EditorError::QuotaExceeded); }
    output.push_str(value); Ok(())
}

fn escaped(value: &str, output: &mut String, attribute: bool, maximum: usize) -> Result<()> {
    for character in value.chars() {
        let mut buffer = [0; 4];
        let value = match character {
            '&' => "&amp;", '<' => "&lt;", '>' => "&gt;", '"' if attribute => "&quot;", '\r' => "&#13;", '\n' if attribute => "&#10;", '\t' if attribute => "&#9;", _ => character.encode_utf8(&mut buffer),
        };
        append(output, value, maximum)?;
    }
    Ok(())
}

fn opening(tag: &str, attributes: &BTreeMap<String, String>, output: &mut String, maximum: usize) -> Result<()> {
    append(output, "<", maximum)?; append(output, tag, maximum)?;
    for (name, value) in attributes {
        append(output, " ", maximum)?; append(output, name, maximum)?; append(output, "=\"", maximum)?;
        escaped(value, output, true, maximum)?; append(output, "\"", maximum)?;
    }
    append(output, ">", maximum)
}

fn closing(tag: &str, output: &mut String, maximum: usize) -> Result<()> {
    append(output, "</", maximum)?; append(output, tag, maximum)?; append(output, ">", maximum)
}
