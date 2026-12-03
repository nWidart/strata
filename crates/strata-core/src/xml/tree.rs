//! The span arena: nodes hold spans into the source (or the added buffer), never copies.
//!
//! Node 0 is the document itself; its children are the top-level nodes (byte-order mark, XML
//! declaration, whitespace, the root element, trailing comments). Element data (attributes,
//! open-tag tail, children, close tag) lives in side tables so text nodes stay small.

use std::borrow::Cow;

use super::lexer::{Lexer, Token};
use super::{ParseError, Span, decode};

/// A node in a [`Document`]. Ids are stable: nodes are never freed, so an edit that removes a
/// node and its undo that puts it back use the same id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct NodeId(pub u32);

impl NodeId {
    /// The document node, parent of the top-level nodes.
    pub const DOCUMENT: NodeId = NodeId(0);

    pub fn index(self) -> usize {
        self.0 as usize
    }
}

const NONE: u32 = u32::MAX;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum NodeKind {
    Document,
    Element,
    Text,
    Comment,
    /// A processing instruction other than the XML declaration.
    Pi,
    XmlDecl,
    CData,
    /// A UTF-8 byte-order mark at the start of the file.
    Bom,
}

/// One attribute: its full span (leading whitespace through the closing quote) and the offsets
/// of its name and raw value inside that span.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Attr {
    pub(crate) full: Span,
    pub(crate) name_off: u16,
    pub(crate) name_len: u16,
    pub(crate) value_off: u16,
}

impl Attr {
    pub(crate) fn name_span(self) -> Span {
        Span {
            start: self.full.start + self.name_off as u32,
            len: self.name_len as u32,
        }
    }

    pub(crate) fn value_span(self) -> Span {
        let start = self.full.start + self.value_off as u32;
        Span {
            start,
            len: self.full.end() - 1 - start,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct NodeData {
    pub(crate) kind: NodeKind,
    pub(crate) parent: u32,
    /// The whole node for text and other markup; `<name` for an element.
    pub(crate) span: Span,
    /// Index into `elems` for elements and the document.
    pub(crate) ext: u32,
}

/// A run in one of the pools (`attrs` or `kids`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Run {
    pub(crate) start: u32,
    pub(crate) len: u32,
}

impl Run {
    pub(crate) fn range(self) -> std::ops::Range<usize> {
        self.start as usize..(self.start + self.len) as usize
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ElemData {
    /// Whitespace after the last attribute, then `>` or `/>`.
    pub(crate) tail: Span,
    /// `</name>`; empty when the element is self-closing.
    pub(crate) close: Span,
    pub(crate) attrs: Run,
    pub(crate) kids: Run,
}

#[derive(Debug, Default)]
pub(crate) struct Arena {
    pub(crate) nodes: Vec<NodeData>,
    pub(crate) elems: Vec<ElemData>,
    pub(crate) attrs: Vec<Attr>,
    pub(crate) kids: Vec<NodeId>,
}

/// A parsed XML document that saves back to its exact bytes.
#[derive(Debug)]
pub struct Document {
    pub(crate) src: String,
    /// Bytes created by edits, addressed after the source (offset `src.len()` is `added[0]`).
    pub(crate) added: String,
    pub(crate) arena: Arena,
}

/// Files are addressed with 32-bit offsets, shared by the source and the added buffer.
const MAX_SOURCE: usize = (u32::MAX / 2) as usize;

impl Document {
    /// Parses a whole document. Fails with a line and column on anything that is not
    /// well-formed UTF-8 XML, and on a DOCTYPE.
    pub fn parse(bytes: impl Into<Vec<u8>>) -> Result<Document, ParseError> {
        let bytes = bytes.into();
        if bytes.len() > MAX_SOURCE {
            return Err(ParseError::at(&[], 0, "file is larger than 2 GB"));
        }
        let src = String::from_utf8(bytes).map_err(|e| {
            let at = e.utf8_error().valid_up_to();
            ParseError::at(
                e.as_bytes(),
                at,
                "invalid UTF-8 (only UTF-8 files are supported)",
            )
        })?;
        // One pass to size the pools: each `<` starts at most one node, and text runs sit
        // between them. Avoids repeated growth (and its 2x peak) on large files.
        let tags = src.bytes().filter(|&b| b == b'<').count();
        let eqs = src.bytes().filter(|&b| b == b'=').count();
        let mut arena = Arena {
            nodes: Vec::with_capacity(2 * tags + 2),
            elems: Vec::with_capacity(tags + 1),
            attrs: Vec::with_capacity(eqs),
            kids: Vec::with_capacity(2 * tags + 2),
        };
        arena.nodes.push(NodeData {
            kind: NodeKind::Document,
            parent: NONE,
            span: Span::default(),
            ext: 0,
        });
        arena.elems.push(ElemData::default());
        let top = build(&mut arena, src.as_bytes(), 0, true)?;
        let start = arena.kids.len() as u32;
        for &id in &top {
            arena.nodes[id.index()].parent = 0;
        }
        arena.kids.extend_from_slice(&top);
        arena.elems[0].kids = Run {
            start,
            len: top.len() as u32,
        };
        Ok(Document {
            src,
            added: String::new(),
            arena,
        })
    }

    /// The original bytes, as loaded.
    pub fn source(&self) -> &str {
        &self.src
    }

    /// The text of a span, in the source or the added buffer.
    pub(crate) fn str(&self, s: Span) -> &str {
        let (start, end) = (s.start as usize, s.end() as usize);
        let n = self.src.len();
        if start < n || (start == n && s.len == 0) {
            &self.src[start..end]
        } else {
            &self.added[start - n..end - n]
        }
    }

    pub fn node_count(&self) -> usize {
        self.arena.nodes.len()
    }

    pub fn kind(&self, id: NodeId) -> NodeKind {
        self.arena.nodes[id.index()].kind
    }

    pub fn is_element(&self, id: NodeId) -> bool {
        self.kind(id) == NodeKind::Element
    }

    pub fn parent(&self, id: NodeId) -> Option<NodeId> {
        match self.arena.nodes[id.index()].parent {
            NONE => None,
            p => Some(NodeId(p)),
        }
    }

    pub(crate) fn elem(&self, id: NodeId) -> Option<&ElemData> {
        let n = &self.arena.nodes[id.index()];
        matches!(n.kind, NodeKind::Element | NodeKind::Document)
            .then(|| &self.arena.elems[n.ext as usize])
    }

    /// The root element.
    pub fn root(&self) -> NodeId {
        self.elements(NodeId::DOCUMENT)
            .next()
            .expect("a parsed document has a root element")
    }

    /// All child nodes (elements, text and other markup), in order.
    pub fn children(&self, id: NodeId) -> &[NodeId] {
        self.elem(id)
            .map_or(&[], |e| &self.arena.kids[e.kids.range()])
    }

    /// The child elements, in order.
    pub fn elements(&self, id: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.children(id)
            .iter()
            .copied()
            .filter(|&c| self.is_element(c))
    }

    /// The first child element with this (qualified) name.
    pub fn child_named(&self, id: NodeId, name: &str) -> Option<NodeId> {
        self.elements(id).find(|&c| self.name(c) == name)
    }

    /// An element's qualified name (`archimate:model`); empty for other nodes.
    pub fn name(&self, id: NodeId) -> &str {
        let n = &self.arena.nodes[id.index()];
        if n.kind != NodeKind::Element {
            return "";
        }
        &self.str(n.span)[1..]
    }

    /// The name without its namespace prefix (`model`).
    pub fn local_name(&self, id: NodeId) -> &str {
        local(self.name(id))
    }

    pub fn attrs(&self, id: NodeId) -> &[Attr] {
        self.elem(id)
            .map_or(&[], |e| &self.arena.attrs[e.attrs.range()])
    }

    pub fn attr_name(&self, a: &Attr) -> &str {
        self.str(a.name_span())
    }

    /// The value as written, entities undecoded.
    pub fn attr_raw_value(&self, a: &Attr) -> &str {
        self.str(a.value_span())
    }

    pub fn attr_value(&self, a: &Attr) -> Cow<'_, str> {
        decode(self.attr_raw_value(a), true)
    }

    /// The position of an attribute among the element's attributes.
    pub fn attr_index(&self, id: NodeId, name: &str) -> Option<usize> {
        self.attrs(id)
            .iter()
            .position(|a| self.attr_name(a) == name)
    }

    /// The raw value of a named attribute (entities undecoded). Ids and numbers never need
    /// decoding, so this is the cheap read for them.
    pub fn attr_raw(&self, id: NodeId, name: &str) -> Option<&str> {
        self.attrs(id)
            .iter()
            .find(|a| self.attr_name(a) == name)
            .map(|a| self.attr_raw_value(a))
    }

    /// The decoded value of a named attribute.
    pub fn attr(&self, id: NodeId, name: &str) -> Option<Cow<'_, str>> {
        self.attr_raw(id, name).map(|v| decode(v, true))
    }

    /// Decoded character data: of a text or CDATA node, or the text and CDATA children of an
    /// element joined.
    pub fn text(&self, id: NodeId) -> Cow<'_, str> {
        let n = &self.arena.nodes[id.index()];
        match n.kind {
            NodeKind::Text => decode(self.str(n.span), false),
            NodeKind::CData => {
                let s = self.str(n.span);
                Cow::Borrowed(&s[9..s.len() - 3])
            }
            NodeKind::Element => {
                let parts: Vec<_> = self
                    .children(id)
                    .iter()
                    .filter(|&&c| matches!(self.kind(c), NodeKind::Text | NodeKind::CData))
                    .collect();
                match parts.as_slice() {
                    [] => Cow::Borrowed(""),
                    [one] => self.text(**one),
                    many => Cow::Owned(many.iter().map(|&&c| self.text(c)).collect()),
                }
            }
            _ => Cow::Borrowed(""),
        }
    }

    /// The raw bytes of a text, comment or other non-element node.
    pub fn raw(&self, id: NodeId) -> &str {
        let n = &self.arena.nodes[id.index()];
        match n.kind {
            NodeKind::Element | NodeKind::Document => "",
            _ => self.str(n.span),
        }
    }

    /// The source byte offset where a node starts (for messages), if it came from the source.
    pub fn offset(&self, id: NodeId) -> Option<usize> {
        let s = self.arena.nodes[id.index()].span.start as usize;
        (s < self.src.len()).then_some(s)
    }

    /// The file's line ending: that of its first line, LF when it has none.
    pub fn line_ending(&self) -> &'static str {
        match self.src.find('\n') {
            Some(i) if i > 0 && self.src.as_bytes()[i - 1] == b'\r' => "\r\n",
            _ => "\n",
        }
    }

    /// Ancestors of a node, nearest first (not including the document node).
    pub fn ancestors(&self, id: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        std::iter::successors(self.parent(id), |&p| self.parent(p))
            .filter(|&p| p != NodeId::DOCUMENT)
    }

    /// Every element under `id`, depth first in document order (not including `id`).
    pub fn descendants(&self, id: NodeId) -> Descendants<'_> {
        Descendants {
            doc: self,
            stack: vec![(id, 0)],
        }
    }
}

/// See [`Document::descendants`]. Iterative, so deep nesting cannot overflow the stack.
pub struct Descendants<'a> {
    doc: &'a Document,
    stack: Vec<(NodeId, usize)>,
}

impl Iterator for Descendants<'_> {
    type Item = NodeId;

    fn next(&mut self) -> Option<NodeId> {
        loop {
            let (node, i) = self.stack.last_mut()?;
            let kids = self.doc.children(*node);
            if *i >= kids.len() {
                self.stack.pop();
                continue;
            }
            let child = kids[*i];
            *i += 1;
            if self.doc.is_element(child) {
                self.stack.push((child, 0));
                return Some(child);
            }
        }
    }
}

pub fn local(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, l)| l)
}

/// Parses `bytes` (at document offset `base`) into the arena. Returns the top-level nodes,
/// whose parent the caller sets. In document mode it also enforces one root element and
/// nothing but whitespace, comments and processing instructions around it.
pub(crate) fn build(
    a: &mut Arena,
    bytes: &[u8],
    base: u32,
    document: bool,
) -> Result<Vec<NodeId>, ParseError> {
    let mut lexer = Lexer::new(bytes, base);
    // Open elements, each with the length of `pending` when it opened.
    let mut open: Vec<(NodeId, usize)> = Vec::new();
    // Nodes whose parent has not closed yet; on close they move into the `kids` pool.
    let mut pending: Vec<NodeId> = Vec::new();
    let mut roots = 0;
    let rel = |s: Span| (s.start - base) as usize..(s.end() - base) as usize;
    while let Some(token) = lexer.next(&mut a.attrs)? {
        let parent = open.last().map_or(NONE, |&(p, _)| p.0);
        let id = NodeId(a.nodes.len() as u32);
        let top = open.is_empty();
        match token {
            Token::Start {
                head,
                attrs,
                tail,
                empty,
                ..
            } => {
                if document && top {
                    roots += 1;
                    if roots > 1 {
                        return Err(lexer.error(rel(head).start, "a second root element"));
                    }
                }
                a.nodes.push(NodeData {
                    kind: NodeKind::Element,
                    parent,
                    span: head,
                    ext: a.elems.len() as u32,
                });
                a.elems.push(ElemData {
                    tail,
                    close: Span {
                        start: tail.end(),
                        len: 0,
                    },
                    attrs: Run {
                        start: a.attrs.len() as u32 - attrs,
                        len: attrs,
                    },
                    kids: Run::default(),
                });
                pending.push(id);
                if !empty {
                    open.push((id, pending.len()));
                }
            }
            Token::End { span, name } => {
                let Some((el, first)) = open.pop() else {
                    return Err(lexer.error(rel(span).start, "end tag without a start tag"));
                };
                let head = a.nodes[el.index()].span;
                let open_name = &bytes[rel(head).start + 1..rel(head).end];
                if open_name != &bytes[rel(name)] {
                    let opened = ParseError::at(bytes, rel(head).start, "");
                    return Err(lexer.error(
                        rel(span).start,
                        format!(
                            "`</{}>` does not match `<{}>` opened at line {}, column {}",
                            String::from_utf8_lossy(&bytes[rel(name)]),
                            String::from_utf8_lossy(open_name),
                            opened.line,
                            opened.column
                        ),
                    ));
                }
                let start = a.kids.len() as u32;
                a.kids.extend(pending.drain(first..));
                let e = &mut a.elems[a.nodes[el.index()].ext as usize];
                e.kids = Run {
                    start,
                    len: a.kids.len() as u32 - start,
                };
                e.close = span;
            }
            Token::Text { span, blank } => {
                if document && top && !blank {
                    return Err(lexer.error(rel(span).start, "text outside the root element"));
                }
                a.nodes.push(NodeData {
                    kind: NodeKind::Text,
                    parent,
                    span,
                    ext: NONE,
                });
                pending.push(id);
            }
            Token::Other { kind, span } => {
                let at = rel(span).start;
                if kind == NodeKind::CData && document && top {
                    return Err(lexer.error(at, "CDATA outside the root element"));
                }
                if kind == NodeKind::XmlDecl
                    && !(document
                        && (at == 0
                            || pending.len() == 1
                                && a.nodes[pending[0].index()].kind == NodeKind::Bom))
                {
                    return Err(lexer.error(at, "the XML declaration must come first"));
                }
                a.nodes.push(NodeData {
                    kind,
                    parent,
                    span,
                    ext: NONE,
                });
                pending.push(id);
            }
        }
    }
    if let Some(&(el, _)) = open.last() {
        let head = a.nodes[el.index()].span;
        return Err(lexer.error(
            rel(head).start,
            format!(
                "`<{}>` is never closed",
                String::from_utf8_lossy(&bytes[rel(head).start + 1..rel(head).end])
            ),
        ));
    }
    if document && roots == 0 {
        return Err(lexer.error(bytes.len(), "no root element"));
    }
    Ok(pending)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_a_tree() {
        let src = "<?xml version=\"1.0\"?>\n<r a=\"1 &amp; 2\">\n  <c/>\n  <d>x &lt; y</d>\n</r>\n";
        let doc = Document::parse(src).unwrap();
        let r = doc.root();
        assert_eq!(doc.name(r), "r");
        assert_eq!(doc.attr(r, "a").as_deref(), Some("1 & 2"));
        assert_eq!(doc.attr_raw(r, "a"), Some("1 &amp; 2"));
        let kids: Vec<_> = doc.elements(r).map(|c| doc.name(c)).collect();
        assert_eq!(kids, ["c", "d"]);
        let d = doc.child_named(r, "d").unwrap();
        assert_eq!(doc.text(d), "x < y");
        assert_eq!(doc.parent(d), Some(r));
        assert_eq!(doc.parent(r), Some(NodeId::DOCUMENT));
        assert_eq!(doc.children(NodeId::DOCUMENT).len(), 4);
        assert_eq!(doc.descendants(NodeId::DOCUMENT).count(), 3);
        assert_eq!(doc.ancestors(d).collect::<Vec<_>>(), [r]);
    }

    #[test]
    fn refuses_malformed_documents() {
        for (src, want) in [
            ("", "no root element"),
            ("  \n", "no root element"),
            ("<a/><b/>", "second root"),
            ("x<a/>", "text outside"),
            ("<a></b>", "does not match `<a>` opened at line 1, column 1"),
            ("<a>\n<b>", "`<b>` is never closed"),
            ("</a>", "end tag without"),
            ("<a/>\n<?xml version=\"1.0\"?>", "must come first"),
            ("<a/><![CDATA[x]]>", "CDATA outside"),
        ] {
            let err = Document::parse(src).unwrap_err();
            assert!(err.message.contains(want), "{src:?}: {err}");
        }
        let err = Document::parse(b"<a>\xff</a>".to_vec()).unwrap_err();
        assert!(err.message.contains("UTF-8"));
        assert_eq!(err.column, 4);
    }
}
