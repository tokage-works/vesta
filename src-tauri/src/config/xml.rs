//! Tolerant reader for Avesta's `usr/*.xml` files: encoding detection and parsing.
//! Spec: docs/spec/config.md「XML の共通ルール」

use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};

use super::{KeyBinding, MenuItem};

/// How a file's bytes were turned into text, to write it back the same way.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Encoding {
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Utf8,
    ShiftJis,
}

/// Decodes file bytes. The XML declaration is not trusted: BOM first, then valid UTF-8,
/// then Shift_JIS.
pub fn decode(bytes: &[u8]) -> String {
    decode_as(bytes).0
}

/// `decode`, and the encoding it found.
pub fn decode_as(bytes: &[u8]) -> (String, Encoding) {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return (String::from_utf8_lossy(rest).into_owned(), Encoding::Utf8Bom);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let text = encoding_rs::UTF_16LE.decode_without_bom_handling(rest).0.into_owned();
        return (text, Encoding::Utf16Le);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let text = encoding_rs::UTF_16BE.decode_without_bom_handling(rest).0.into_owned();
        return (text, Encoding::Utf16Be);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => (s.to_string(), Encoding::Utf8),
        Err(_) => {
            let text = encoding_rs::SHIFT_JIS.decode_without_bom_handling(bytes).0.into_owned();
            (text, Encoding::ShiftJis)
        }
    }
}

/// Turns text back into bytes of `enc` (with its BOM). None when Shift_JIS cannot hold a character.
pub fn encode(text: &str, enc: Encoding) -> Option<Vec<u8>> {
    match enc {
        Encoding::Utf8 => Some(text.as_bytes().to_vec()),
        Encoding::Utf8Bom => Some([&[0xEF, 0xBB, 0xBF], text.as_bytes()].concat()),
        Encoding::Utf16Le => Some(
            [0xFF, 0xFE]
                .into_iter()
                .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
                .collect(),
        ),
        Encoding::Utf16Be => Some(
            [0xFE, 0xFF]
                .into_iter()
                .chain(text.encode_utf16().flat_map(u16::to_be_bytes))
                .collect(),
        ),
        Encoding::ShiftJis => {
            let (bytes, _, unmappable) = encoding_rs::SHIFT_JIS.encode(text);
            (!unmappable).then(|| bytes.into_owned())
        }
    }
}

/// An element, with where it sits in the text (byte offsets).
pub struct Node {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Node>,
    /// Its `<`.
    pub start: usize,
    /// Just after its last `>`.
    pub end: usize,
    /// Where its end tag starts (`end` for an empty element).
    pub inner_end: usize,
}

impl Node {
    pub fn attr(&self, key: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
}

fn start_node(e: &BytesStart<'_>, start: usize) -> Result<Node, String> {
    let name = e.name().as_ref().to_string();
    let mut attrs = Vec::new();
    for a in e.attributes().with_checks(false) {
        let a = a.map_err(|e| e.to_string())?;
        let key = a.key.as_ref().to_string();
        let value = a
            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
            .map_err(|e| e.to_string())?
            .into_owned();
        attrs.push((key, value));
    }
    Ok(Node {
        name,
        attrs,
        children: Vec::new(),
        start,
        end: start,
        inner_end: start,
    })
}

/// Builds an element tree; comments, PIs, doctype and text are ignored.
pub fn parse_tree(text: &str) -> Result<Node, String> {
    let mut reader = Reader::from_str(text);
    let mut stack: Vec<Node> = Vec::new();
    let mut root: Option<Node> = None;
    loop {
        let pos = reader.buffer_position() as usize;
        let ev = reader
            .read_event()
            .map_err(|e| format!("XML error at byte {pos}: {e}"))?;
        let after = reader.buffer_position() as usize;
        match ev {
            Event::Start(e) => stack.push(start_node(&e, pos)?),
            Event::Empty(e) => {
                let mut node = start_node(&e, pos)?;
                node.end = after;
                node.inner_end = after;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(node),
                    None if root.is_none() => root = Some(node),
                    None => return Err("ルート要素が 2 つ以上あります".into()),
                }
            }
            Event::End(_) => {
                let mut node = stack.pop().ok_or("unexpected end tag")?;
                node.inner_end = pos;
                node.end = after;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(node),
                    None if root.is_none() => root = Some(node),
                    None => return Err("ルート要素が 2 つ以上あります".into()),
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    if !stack.is_empty() {
        return Err("要素が閉じられないまま終わっています".into());
    }
    root.ok_or_else(|| "no root element".into())
}

fn parse_bool(s: &str) -> Option<bool> {
    let s = s.trim().to_ascii_lowercase();
    match s.as_str() {
        "true" | "yes" => Some(true),
        "false" | "no" => Some(false),
        _ => s.parse::<i64>().ok().map(|n| n != 0),
    }
}

fn item_of(n: &Node, allow_separator: bool) -> MenuItem {
    let s = |k: &str| n.attr(k).map(str::to_string);
    let children: Vec<MenuItem> = n
        .children
        .iter()
        .filter(|c| c.name == "menu")
        .map(|c| item_of(c, true))
        .collect();
    let separator = allow_separator && n.attrs.is_empty() && children.is_empty();
    MenuItem {
        text: s("text").filter(|t| !t.is_empty()),
        command: s("command"),
        navigate: s("navigate"),
        execute: s("execute"),
        args: s("args"),
        image: n.attr("image").and_then(|v| v.trim().parse().ok()),
        path: s("path"),
        depth: n.attr("depth").and_then(|v| v.trim().parse().ok()),
        include_files: n.attr("include-files").and_then(parse_bool),
        separator: separator.then_some(true),
        children: (!children.is_empty()).then_some(children),
    }
}

/// Parses a `<menu>` file (menu / tool / status / link).
pub fn parse_menu(text: &str) -> Result<Vec<MenuItem>, String> {
    let root = parse_tree(text)?;
    if root.name != "menu" {
        return Err(format!("root element is <{}>, expected <menu>", root.name));
    }
    Ok(root
        .children
        .iter()
        .filter(|c| c.name == "menu")
        .map(|c| item_of(c, true))
        .collect())
}

/// Parses a `<keyboard>` file (keyboard-form / keyboard-folder).
pub fn parse_keyboard(text: &str) -> Result<Vec<KeyBinding>, String> {
    let root = parse_tree(text)?;
    if root.name != "keyboard" {
        return Err(format!("root element is <{}>, expected <keyboard>", root.name));
    }
    Ok(root
        .children
        .iter()
        .filter(|c| c.name == "bind")
        .filter_map(|b| {
            let key = b.attr("key")?.to_string();
            let modifier = b.attr("modifier").unwrap_or("").to_string();
            Some(KeyBinding {
                modifier,
                key,
                item: item_of(b, false),
            })
        })
        .collect())
}
