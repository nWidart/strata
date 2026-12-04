//! Saving and editing. Save concatenates spans, so untouched bytes are copied verbatim and an
//! unmodified document saves byte-identical by construction.
//!
//! Every change is a sequence of six reversible primitives ([`Edit`]). New bytes go to an
//! append-only added buffer; nodes are never freed. Applying an edit returns its inverse, and
//! applying the inverses in order restores the exact previous bytes. New fragments copy their
//! siblings' indentation and the file's line ending, so a change touches only its own lines.

use std::fmt;

use super::tree::{Arena, Attr, Document, NodeData, NodeId, NodeKind, Run, build};
use super::{ParseError, Span, escape_attr, escape_text};

const NONE: u32 = u32::MAX;

/// An element's open-tag tail and close tag, swapped when an element gains its first child
/// (`<a/>` becomes `<a>…</a>`) or loses its last one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shape {
    pub(crate) tail: Span,
    pub(crate) close: Span,
}

/// A reversible tree primitive. Edits refer to spans, so an inverse restores the exact bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edit {
    /// Replace the attribute at `index`.
    SetAttr {
        node: NodeId,
        index: usize,
        attr: Attr,
    },
    /// Insert an attribute at `index`.
    AddAttr {
        node: NodeId,
        index: usize,
        attr: Attr,
    },
    RemoveAttr {
        node: NodeId,
        index: usize,
    },
    /// Attach a detached node as the `index`th child, optionally reshaping the parent's tags.
    InsertChild {
        parent: NodeId,
        index: usize,
        child: NodeId,
        shape: Option<Shape>,
    },
    /// Detach the `index`th child (it stays in the arena), optionally reshaping the parent.
    RemoveChild {
        parent: NodeId,
        index: usize,
        shape: Option<Shape>,
    },
    /// Replace a text node's bytes.
    SetText {
        node: NodeId,
        span: Span,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EditError {
    NotAnElement(NodeId),
    NotText(NodeId),
    NoSuchAttr(String),
    AttrExists(String),
    InvalidName(String),
    IndexOutOfRange,
    /// The node to insert already has a parent, or inserting it would make a cycle.
    NotDetached(NodeId),
    Fragment(ParseError),
    Unsupported(&'static str),
    TooLarge,
}

impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            EditError::NotAnElement(id) => write!(f, "node {} is not an element", id.0),
            EditError::NotText(id) => write!(f, "node {} is not a text node", id.0),
            EditError::NoSuchAttr(n) => write!(f, "no attribute `{n}`"),
            EditError::AttrExists(n) => write!(f, "attribute `{n}` already exists"),
            EditError::InvalidName(n) => write!(f, "`{n}` is not a valid XML name"),
            EditError::IndexOutOfRange => write!(f, "index out of range"),
            EditError::NotDetached(id) => write!(f, "node {} cannot be inserted there", id.0),
            EditError::Fragment(e) => write!(f, "invalid fragment: {e}"),
            EditError::Unsupported(why) => write!(f, "unsupported edit: {why}"),
            EditError::TooLarge => write!(f, "the document would exceed 4 GB"),
        }
    }
}

impl std::error::Error for EditError {}

/// Replaces a run of a pool by `f(items)`: in place when it does not grow, at the end of the
/// pool when it sits there, else copied to the end. Old runs are left as garbage (bounded by the
/// edits made). The pool never shrinks: an empty run may start at the pool's end, and must stay
/// in range.
fn rewrite<T: Copy>(pool: &mut Vec<T>, run: &mut Run, f: impl FnOnce(&mut Vec<T>)) {
    let mut items = pool[run.range()].to_vec();
    f(&mut items);
    let n = items.len() as u32;
    if n <= run.len {
        pool[run.start as usize..(run.start + n) as usize].copy_from_slice(&items);
    } else if run.start + run.len == pool.len() as u32 {
        pool.truncate(run.start as usize);
        pool.extend_from_slice(&items);
    } else {
        run.start = pool.len() as u32;
        pool.extend_from_slice(&items);
    }
    run.len = n;
}

fn is_name(s: &str) -> bool {
    let b = s.as_bytes();
    let start = |c: u8| c.is_ascii_alphabetic() || c == b'_' || c == b':' || c >= 0x80;
    !b.is_empty()
        && start(b[0])
        && b.iter()
            .all(|&c| start(c) || c.is_ascii_digit() || c == b'-' || c == b'.')
}

fn is_blank(s: &str) -> bool {
    s.bytes().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r'))
}

impl Document {
    /// The document's bytes: spans concatenated in tree order.
    pub fn save(&self) -> Vec<u8> {
        let mut out = String::with_capacity(self.src.len() + self.added.len());
        self.walk(NodeId::DOCUMENT, &mut |s| out.push_str(s));
        out.into_bytes()
    }

    /// Streams the document's bytes to `w`, span by span, without building a copy first.
    pub fn write_to(&self, w: &mut impl std::io::Write) -> std::io::Result<()> {
        let mut result = Ok(());
        self.walk(NodeId::DOCUMENT, &mut |s| {
            if result.is_ok() {
                result = w.write_all(s.as_bytes());
            }
        });
        result
    }

    /// The bytes of one node and its subtree.
    pub fn node_xml(&self, id: NodeId) -> String {
        let mut out = String::new();
        self.walk(id, &mut |s| out.push_str(s));
        out
    }

    /// The 1-based line where each of `nodes` starts in the document as it would be saved now
    /// (0 for a node that is not attached). One pass over the document.
    pub fn lines_of(&self, nodes: &[NodeId]) -> Vec<usize> {
        let mut wanted: Vec<(NodeId, usize)> = nodes.iter().copied().zip(0..).collect();
        wanted.sort_unstable();
        let mut out = vec![0; nodes.len()];
        let mut line = 1;
        let mut mark = |n: NodeId, line: usize| {
            let start = wanted.partition_point(|&(w, _)| w < n);
            for &(w, i) in &wanted[start..] {
                if w != n {
                    break;
                }
                out[i] = line;
            }
        };
        let newlines = |s: &str| s.bytes().filter(|&b| b == b'\n').count();
        self.write_open(NodeId::DOCUMENT, &mut |s| line += newlines(s));
        let mut stack = vec![(NodeId::DOCUMENT, 0usize)];
        while let Some((node, i)) = stack.last_mut() {
            let kids = self.children(*node);
            if *i < kids.len() {
                let child = kids[*i];
                *i += 1;
                mark(child, line);
                self.write_open(child, &mut |s| line += newlines(s));
                if self.elem(child).is_some() {
                    stack.push((child, 0));
                }
            } else {
                if let Some(e) = self.elem(*node) {
                    line += newlines(self.str(e.close));
                }
                stack.pop();
            }
        }
        out
    }

    fn write_open(&self, id: NodeId, out: &mut impl FnMut(&str)) {
        let n = &self.arena.nodes[id.index()];
        out(self.str(n.span));
        if let Some(e) = self.elem(id) {
            for a in &self.arena.attrs[e.attrs.range()] {
                out(self.str(a.full));
            }
            out(self.str(e.tail));
        }
    }

    /// Visits the spans of a node and its subtree in order. Iterative, so deep nesting cannot
    /// overflow the stack.
    fn walk(&self, id: NodeId, out: &mut impl FnMut(&str)) {
        self.write_open(id, out);
        let mut stack = vec![(id, 0usize)];
        while let Some((node, i)) = stack.last_mut() {
            let kids = self.children(*node);
            if *i < kids.len() {
                let child = kids[*i];
                *i += 1;
                self.write_open(child, out);
                if self.elem(child).is_some() {
                    stack.push((child, 0));
                }
            } else {
                if let Some(e) = self.elem(*node) {
                    out(self.str(e.close));
                }
                stack.pop();
            }
        }
    }

    // ---- primitives -----------------------------------------------------------------------

    fn elem_index(&self, id: NodeId) -> Result<usize, EditError> {
        match self.arena.nodes.get(id.index()) {
            Some(n) if matches!(n.kind, NodeKind::Element | NodeKind::Document) => {
                Ok(n.ext as usize)
            }
            _ => Err(EditError::NotAnElement(id)),
        }
    }

    fn swap_shape(&mut self, ext: usize, shape: Option<Shape>) -> Option<Shape> {
        let shape = shape?;
        let e = &mut self.arena.elems[ext];
        let old = Shape {
            tail: e.tail,
            close: e.close,
        };
        e.tail = shape.tail;
        e.close = shape.close;
        Some(old)
    }

    /// Applies one primitive and returns its inverse.
    pub fn apply(&mut self, edit: Edit) -> Result<Edit, EditError> {
        Ok(match edit {
            Edit::SetAttr { node, index, attr } => {
                let ext = self.elem_index(node)?;
                let run = self.arena.elems[ext].attrs;
                if index >= run.len as usize {
                    return Err(EditError::IndexOutOfRange);
                }
                let slot = &mut self.arena.attrs[run.start as usize + index];
                let old = std::mem::replace(slot, attr);
                Edit::SetAttr {
                    node,
                    index,
                    attr: old,
                }
            }
            Edit::AddAttr { node, index, attr } => {
                let ext = self.elem_index(node)?;
                let Arena { elems, attrs, .. } = &mut self.arena;
                if index > elems[ext].attrs.len as usize {
                    return Err(EditError::IndexOutOfRange);
                }
                rewrite(attrs, &mut elems[ext].attrs, |v| v.insert(index, attr));
                Edit::RemoveAttr { node, index }
            }
            Edit::RemoveAttr { node, index } => {
                let ext = self.elem_index(node)?;
                let Arena { elems, attrs, .. } = &mut self.arena;
                if index >= elems[ext].attrs.len as usize {
                    return Err(EditError::IndexOutOfRange);
                }
                let mut old = None;
                rewrite(attrs, &mut elems[ext].attrs, |v| {
                    old = Some(v.remove(index))
                });
                Edit::AddAttr {
                    node,
                    index,
                    attr: old.expect("removed"),
                }
            }
            Edit::InsertChild {
                parent,
                index,
                child,
                shape,
            } => {
                let ext = self.elem_index(parent)?;
                let ok = child != NodeId::DOCUMENT
                    && self
                        .arena
                        .nodes
                        .get(child.index())
                        .is_some_and(|n| n.parent == NONE)
                    && child != parent
                    && !self.ancestors(parent).any(|a| a == child);
                if !ok {
                    return Err(EditError::NotDetached(child));
                }
                if index > self.arena.elems[ext].kids.len as usize {
                    return Err(EditError::IndexOutOfRange);
                }
                let Arena { elems, kids, .. } = &mut self.arena;
                rewrite(kids, &mut elems[ext].kids, |v| v.insert(index, child));
                self.arena.nodes[child.index()].parent = parent.0;
                let shape = self.swap_shape(ext, shape);
                Edit::RemoveChild {
                    parent,
                    index,
                    shape,
                }
            }
            Edit::RemoveChild {
                parent,
                index,
                shape,
            } => {
                let ext = self.elem_index(parent)?;
                if index >= self.arena.elems[ext].kids.len as usize {
                    return Err(EditError::IndexOutOfRange);
                }
                let Arena { elems, kids, .. } = &mut self.arena;
                let mut child = NodeId::DOCUMENT;
                rewrite(kids, &mut elems[ext].kids, |v| child = v.remove(index));
                self.arena.nodes[child.index()].parent = NONE;
                let shape = self.swap_shape(ext, shape);
                Edit::InsertChild {
                    parent,
                    index,
                    child,
                    shape,
                }
            }
            Edit::SetText { node, span } => {
                let n = self
                    .arena
                    .nodes
                    .get_mut(node.index())
                    .filter(|n| n.kind == NodeKind::Text)
                    .ok_or(EditError::NotText(node))?;
                let old = std::mem::replace(&mut n.span, span);
                Edit::SetText { node, span: old }
            }
        })
    }

    /// Applies edits in order and returns the inverses in undo order (apply them in order to
    /// undo). If one fails, those already applied are undone and the error is returned.
    pub fn apply_all(
        &mut self,
        edits: impl IntoIterator<Item = Edit>,
    ) -> Result<Vec<Edit>, EditError> {
        let mut undo = Vec::new();
        for edit in edits {
            match self.apply(edit) {
                Ok(inverse) => undo.push(inverse),
                Err(e) => {
                    for inverse in undo.into_iter().rev() {
                        self.apply(inverse).expect("an inverse applies");
                    }
                    return Err(e);
                }
            }
        }
        undo.reverse();
        Ok(undo)
    }

    // ---- building blocks for edits ---------------------------------------------------------

    fn push_added(&mut self, s: &str) -> Result<Span, EditError> {
        let start = self.src.len() + self.added.len();
        if start + s.len() >= u32::MAX as usize {
            return Err(EditError::TooLarge);
        }
        self.added.push_str(s);
        Ok(Span::new(start, start + s.len()))
    }

    fn new_text(&mut self, s: &str) -> Result<NodeId, EditError> {
        let span = self.push_added(s)?;
        let id = NodeId(self.arena.nodes.len() as u32);
        self.arena.nodes.push(NodeData {
            kind: NodeKind::Text,
            parent: NONE,
            span,
            ext: NONE,
        });
        Ok(id)
    }

    fn index_of(&self, parent: NodeId, child: NodeId) -> Option<usize> {
        self.children(parent).iter().position(|&c| c == child)
    }

    /// The indentation of a node: the whitespace after the last newline of the blank text
    /// node just before it.
    pub(crate) fn indent_of(&self, id: NodeId) -> Option<&str> {
        let parent = self.parent(id)?;
        let i = self.index_of(parent, id)?;
        let prev = *self.children(parent).get(i.checked_sub(1)?)?;
        let text = self.raw(prev);
        (self.kind(prev) == NodeKind::Text && is_blank(text))
            .then(|| text.rfind('\n').map(|n| &text[n + 1..]))
            .flatten()
    }

    /// One level of indentation: that of the root's first indented child, else two spaces.
    fn indent_unit(&self) -> String {
        self.elements(self.root())
            .find_map(|c| self.indent_of(c).filter(|s| !s.is_empty()))
            .unwrap_or("  ")
            .to_string()
    }

    /// The indentation for a new child of `parent`: a sibling's, else the parent's plus a unit.
    fn child_indent(&self, parent: NodeId) -> String {
        if let Some(i) = self.elements(parent).find_map(|c| self.indent_of(c)) {
            return i.to_string();
        }
        if parent == NodeId::DOCUMENT {
            return String::new();
        }
        format!(
            "{}{}",
            self.indent_of(parent).unwrap_or(""),
            self.indent_unit()
        )
    }

    /// Shape for an element that gains children: `<a .../>` becomes `<a ...>` + `</a>`.
    fn opened_shape(&mut self, parent: NodeId) -> Result<Option<Shape>, EditError> {
        let e = *self.elem(parent).ok_or(EditError::NotAnElement(parent))?;
        if parent == NodeId::DOCUMENT || !e.close.is_empty() {
            return Ok(None);
        }
        let tail = self.str(e.tail);
        let tail = format!("{}>", tail.strip_suffix("/>").unwrap_or(tail));
        let close = format!("</{}>", self.name(parent));
        Ok(Some(Shape {
            tail: self.push_added(&tail)?,
            close: self.push_added(&close)?,
        }))
    }

    // ---- edits ------------------------------------------------------------------------------
    //
    // Each edit comes in two forms: `plan_*` writes the new bytes to the added buffer (and
    // builds any new, detached nodes) and returns the primitives without applying them, for a
    // caller that applies them itself (the model keeps its index up to date that way); the plain
    // form applies them and returns the undo edits.

    /// Sets an attribute's value, keeping its position, quote and spacing; adds it at the end
    /// when absent. Returns the undo edits.
    pub fn set_attr(
        &mut self,
        node: NodeId,
        name: &str,
        value: &str,
    ) -> Result<Vec<Edit>, EditError> {
        let edits = self.plan_set_attr(node, name, value)?;
        self.apply_all(edits)
    }

    /// See [`Document::set_attr`].
    pub fn plan_set_attr(
        &mut self,
        node: NodeId,
        name: &str,
        value: &str,
    ) -> Result<Vec<Edit>, EditError> {
        let Some(index) = self.attr_index(node, name) else {
            return self.plan_add_attr(node, None, name, value);
        };
        let old = self.attrs(node)[index];
        let prefix = &self.str(old.full)[..old.value_off as usize];
        let quote = prefix.as_bytes()[prefix.len() - 1];
        let text = format!("{prefix}{}{}", escape_attr(value, quote), quote as char);
        let full = self.push_added(&text)?;
        let attr = Attr { full, ..old };
        Ok(vec![Edit::SetAttr { node, index, attr }])
    }

    /// Adds `name="value"` at `index` (default: last). Fails if the attribute exists.
    pub fn add_attr(
        &mut self,
        node: NodeId,
        index: Option<usize>,
        name: &str,
        value: &str,
    ) -> Result<Vec<Edit>, EditError> {
        let edits = self.plan_add_attr(node, index, name, value)?;
        self.apply_all(edits)
    }

    /// See [`Document::add_attr`].
    pub fn plan_add_attr(
        &mut self,
        node: NodeId,
        index: Option<usize>,
        name: &str,
        value: &str,
    ) -> Result<Vec<Edit>, EditError> {
        if !self.is_element(node) {
            return Err(EditError::NotAnElement(node));
        }
        if !is_name(name) || name.len() > 1000 {
            return Err(EditError::InvalidName(name.to_string()));
        }
        if self.attr_index(node, name).is_some() {
            return Err(EditError::AttrExists(name.to_string()));
        }
        let index = index.unwrap_or(self.attrs(node).len());
        if index > self.attrs(node).len() {
            return Err(EditError::IndexOutOfRange);
        }
        let full = self.push_added(&format!(" {name}=\"{}\"", escape_attr(value, b'"')))?;
        let attr = Attr {
            full,
            name_off: 1,
            name_len: name.len() as u16,
            value_off: name.len() as u16 + 3,
        };
        Ok(vec![Edit::AddAttr { node, index, attr }])
    }

    pub fn remove_attr(&mut self, node: NodeId, name: &str) -> Result<Vec<Edit>, EditError> {
        let edits = self.plan_remove_attr(node, name)?;
        self.apply_all(edits)
    }

    /// See [`Document::remove_attr`].
    pub fn plan_remove_attr(&self, node: NodeId, name: &str) -> Result<Vec<Edit>, EditError> {
        let index = self
            .attr_index(node, name)
            .ok_or_else(|| EditError::NoSuchAttr(name.to_string()))?;
        Ok(vec![Edit::RemoveAttr { node, index }])
    }

    /// Sets an element's text content (escaped as EMF escapes text, newlines in the file's
    /// line ending). The element must hold only text, or nothing.
    pub fn set_text(&mut self, node: NodeId, text: &str) -> Result<Vec<Edit>, EditError> {
        let edits = self.plan_set_text(node, text)?;
        self.apply_all(edits)
    }

    /// See [`Document::set_text`].
    pub fn plan_set_text(&mut self, node: NodeId, text: &str) -> Result<Vec<Edit>, EditError> {
        if !self.is_element(node) {
            return Err(EditError::NotAnElement(node));
        }
        let escaped = escape_text(text, self.line_ending()).into_owned();
        match *self.children(node) {
            [only] if self.kind(only) == NodeKind::Text => {
                let span = self.push_added(&escaped)?;
                Ok(vec![Edit::SetText { node: only, span }])
            }
            [] => {
                let shape = self.opened_shape(node)?;
                let child = self.new_text(&escaped)?;
                Ok(vec![Edit::InsertChild {
                    parent: node,
                    index: 0,
                    child,
                    shape,
                }])
            }
            _ => Err(EditError::Unsupported("the element holds more than text")),
        }
    }

    /// Inserts an element, given as XML, as a child of `parent` before the element `before`
    /// (default: after the last child). `xml` uses `\n` line breaks and two-space indentation
    /// relative to its first line; it is re-indented to the sibling indentation and the file's
    /// line ending. Returns the new element and the undo edits.
    pub fn insert_element(
        &mut self,
        parent: NodeId,
        before: Option<NodeId>,
        xml: &str,
    ) -> Result<(NodeId, Vec<Edit>), EditError> {
        self.elem_index(parent)?;
        let element = self.new_element(parent, xml, true)?;
        let edits = self.plan_attach(parent, before, element)?;
        Ok((element, self.apply_all(edits)?))
    }

    /// Parses `xml` into a new, detached element. With `reindent`, lines after the first are
    /// re-indented for a child of `parent` (see [`Document::insert_element`]); without, the
    /// fragment is kept as given (for text content that spans lines).
    pub fn new_element(
        &mut self,
        parent: NodeId,
        xml: &str,
        reindent: bool,
    ) -> Result<NodeId, EditError> {
        let text = if reindent {
            let le = self.line_ending();
            let indent = self.child_indent(parent);
            let unit = self.indent_unit();
            let mut text = String::new();
            for (i, line) in xml.trim().lines().enumerate() {
                if i > 0 {
                    text.push_str(le);
                    text.push_str(&indent);
                    let body = line.trim_start_matches(' ');
                    let depth = (line.len() - body.len()) / 2;
                    text.push_str(&unit.repeat(depth));
                    text.push_str(body.trim_end_matches('\r'));
                } else {
                    text.push_str(line.trim_end_matches('\r'));
                }
            }
            text
        } else {
            xml.to_string()
        };
        let span = self.push_added(&text)?;
        let added = &self.added.as_bytes()[span.start as usize - self.src.len()..];
        let before = (
            self.arena.nodes.len(),
            self.arena.elems.len(),
            self.arena.attrs.len(),
            self.arena.kids.len(),
        );
        let built = build(&mut self.arena, added, span.start, false);
        let element = match built.as_deref() {
            Ok(&[one]) if self.is_element(one) => one,
            other => {
                // Drop what the failed fragment added, so the arena stays as it was.
                self.arena.nodes.truncate(before.0);
                self.arena.elems.truncate(before.1);
                self.arena.attrs.truncate(before.2);
                self.arena.kids.truncate(before.3);
                return Err(match other {
                    Err(e) => EditError::Fragment(e.clone()),
                    Ok(_) => EditError::Unsupported("the fragment must be one element"),
                });
            }
        };
        self.arena.nodes[element.index()].parent = NONE;
        Ok(element)
    }

    /// Plans attaching a detached element as a child of `parent`, on its own line before the
    /// element `before` (default: after the last child), indented like its siblings.
    pub fn plan_attach(
        &mut self,
        parent: NodeId,
        before: Option<NodeId>,
        element: NodeId,
    ) -> Result<Vec<Edit>, EditError> {
        self.elem_index(parent)?;
        let before_index = match before {
            Some(b) => Some(self.index_of(parent, b).ok_or(EditError::IndexOutOfRange)?),
            None => None,
        };
        let le = self.line_ending();
        let indent = self.child_indent(parent);
        let kids = self.children(parent).to_vec();
        let mut edits = Vec::new();
        if kids.is_empty() && parent != NodeId::DOCUMENT {
            // `<a/>` or `<a></a>`: the child goes on its own line, the close tag on the next.
            let shape = self.opened_shape(parent)?;
            let open_ws = self.new_text(&format!("{le}{indent}"))?;
            let parent_indent = self.indent_of(parent).unwrap_or("").to_string();
            let close_ws = self.new_text(&format!("{le}{parent_indent}"))?;
            for (index, child) in [open_ws, element, close_ws].into_iter().enumerate() {
                edits.push(Edit::InsertChild {
                    parent,
                    index,
                    child,
                    shape: if index == 0 { shape } else { None },
                });
            }
        } else {
            let ws = self.new_text(&format!("{le}{indent}"))?;
            let (at, order) = match before_index {
                // [.., ws_b, b] -> [.., ws_b, NEW, ws, b]
                Some(i) => (i, [element, ws]),
                // [.., last, ws_close] -> [.., last, ws, NEW, ws_close]
                None => {
                    let last_blank = kids
                        .last()
                        .is_some_and(|&k| self.kind(k) == NodeKind::Text && is_blank(self.raw(k)));
                    (kids.len() - usize::from(last_blank), [ws, element])
                }
            };
            for (k, child) in order.into_iter().enumerate() {
                edits.push(Edit::InsertChild {
                    parent,
                    index: at + k,
                    child,
                    shape: None,
                });
            }
        }
        Ok(edits)
    }

    /// Plans re-indenting the lines inside an element that was moved from a line indented with
    /// `from` to where it is now, so its children sit one level deeper than it, as a fresh save
    /// would put them. Only whitespace between elements changes; text content (such as a
    /// multi-line `documentation`) is kept as it is.
    pub fn plan_reindent(&mut self, node: NodeId, from: &str) -> Result<Vec<Edit>, EditError> {
        let to = self.indent_of(node).unwrap_or("").to_string();
        if to == from {
            return Ok(Vec::new());
        }
        let mut edits = Vec::new();
        let texts: Vec<NodeId> = std::iter::once(node)
            .chain(self.descendants(node))
            .filter(|&e| self.children(e).iter().any(|&c| self.is_element(c)))
            .flat_map(|e| self.children(e).iter().copied())
            .filter(|&n| self.kind(n) == NodeKind::Text && is_blank(self.raw(n)))
            .collect();
        for text in texts {
            let raw = self.raw(text);
            let mut out = String::with_capacity(raw.len());
            for (i, line) in raw.split('\n').enumerate() {
                if i > 0 {
                    out.push('\n');
                }
                match line.strip_prefix(from) {
                    Some(rest) if i > 0 => {
                        out.push_str(&to);
                        out.push_str(rest);
                    }
                    _ => out.push_str(line),
                }
            }
            if out != raw {
                let span = self.push_added(&out)?;
                edits.push(Edit::SetText { node: text, span });
            }
        }
        Ok(edits)
    }

    /// Removes an element with the whitespace that put it on its own line. A parent left with
    /// only whitespace collapses back to `<a .../>`, as EMF writes childless elements.
    pub fn remove_element(&mut self, node: NodeId) -> Result<Vec<Edit>, EditError> {
        let edits = self.plan_detach(node)?;
        self.apply_all(edits)
    }

    /// See [`Document::remove_element`]. The element stays in the arena, detached, so it can be
    /// attached again elsewhere (a reorder) or by undo.
    pub fn plan_detach(&mut self, node: NodeId) -> Result<Vec<Edit>, EditError> {
        if !self.is_element(node) {
            return Err(EditError::NotAnElement(node));
        }
        let parent = self.parent(node).ok_or(EditError::IndexOutOfRange)?;
        let kids = self.children(parent).to_vec();
        let i = self.index_of(parent, node).expect("child of its parent");
        let blank = |k: NodeId| self.kind(k) == NodeKind::Text && is_blank(self.raw(k));
        let mut remove = vec![i];
        if i > 0 && blank(kids[i - 1]) {
            remove.push(i - 1);
        } else if i + 1 < kids.len() && blank(kids[i + 1]) {
            remove.push(i + 1);
        }
        let rest_blank = kids
            .iter()
            .enumerate()
            .all(|(k, &c)| remove.contains(&k) || blank(c));
        let mut shape = None;
        if rest_blank && parent != NodeId::DOCUMENT {
            remove = (0..kids.len()).collect();
            let e = *self.elem(parent).expect("parent is an element");
            let tail = self.str(e.tail);
            let tail = format!("{}/>", tail.strip_suffix('>').unwrap_or(tail));
            let tail = self.push_added(&tail)?;
            shape = Some(Shape {
                tail,
                close: Span {
                    start: tail.end(),
                    len: 0,
                },
            });
        }
        remove.sort_unstable_by(|a, b| b.cmp(a));
        let last = remove.len() - 1;
        Ok(remove
            .into_iter()
            .enumerate()
            .map(|(k, index)| Edit::RemoveChild {
                parent,
                index,
                shape: if k == last { shape } else { None },
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(s: &str) -> Document {
        Document::parse(s).unwrap()
    }

    fn save(d: &Document) -> String {
        String::from_utf8(d.save()).unwrap()
    }

    fn undo(d: &mut Document, undo: Vec<Edit>) {
        d.apply_all(undo).unwrap();
    }

    #[test]
    fn saves_unmodified_documents_verbatim() {
        for s in [
            "<a/>",
            "\u{FEFF}<?xml version='1.0'?>\r\n<a  x = '1'\t>t &amp; <!--c--><![CDATA[<]]><?pi x?></a >\r\n",
            "<r>\n  <c a=\"&#xA;\"/>\n</r>",
        ] {
            assert_eq!(save(&doc(s)), s);
        }
    }

    #[test]
    fn attribute_edits_keep_quotes_and_order_and_undo() {
        let src = "<a x='1'  y = \"2\"/>";
        let mut d = doc(src);
        let a = d.root();
        let u1 = d.set_attr(a, "x", "it's <b>").unwrap();
        assert_eq!(save(&d), "<a x='it&apos;s &lt;b>'  y = \"2\"/>");
        assert_eq!(d.attr(a, "x").as_deref(), Some("it's <b>"));
        let u2 = d.add_attr(a, Some(1), "z", "a\"b").unwrap();
        assert_eq!(
            save(&d),
            "<a x='it&apos;s &lt;b>' z=\"a&quot;b\"  y = \"2\"/>"
        );
        let u3 = d.remove_attr(a, "y").unwrap();
        assert_eq!(save(&d), "<a x='it&apos;s &lt;b>' z=\"a&quot;b\"/>");
        assert_eq!(
            d.add_attr(a, None, "x", "1"),
            Err(EditError::AttrExists("x".into()))
        );
        assert_eq!(
            d.add_attr(a, None, "1x", "1"),
            Err(EditError::InvalidName("1x".into()))
        );
        assert_eq!(
            d.remove_attr(a, "nope"),
            Err(EditError::NoSuchAttr("nope".into()))
        );
        undo(&mut d, u3);
        undo(&mut d, u2);
        undo(&mut d, u1);
        assert_eq!(save(&d), src);
    }

    #[test]
    fn set_text_opens_self_closing_elements() {
        let src = "<r>\n  <d/>\n  <e>old</e>\n</r>\n";
        let mut d = doc(src);
        let r = d.root();
        let dd = d.child_named(r, "d").unwrap();
        let e = d.child_named(r, "e").unwrap();
        let u1 = d.set_text(dd, "a < b").unwrap();
        let u2 = d.set_text(e, "new\r\n").unwrap();
        assert_eq!(
            save(&d),
            "<r>\n  <d>a &lt; b</d>\n  <e>new&#xD;\n</e>\n</r>\n"
        );
        assert_eq!(d.text(e), "new\r\n");
        assert!(d.set_text(r, "x").is_err());
        undo(&mut d, u2);
        undo(&mut d, u1);
        assert_eq!(save(&d), src);
    }

    #[test]
    fn insert_and_remove_follow_indentation() {
        let src = "<r>\r\n  <f>\r\n    <a/>\r\n    <b/>\r\n  </f>\r\n  <g/>\r\n</r>\r\n";
        let mut d = doc(src);
        let r = d.root();
        let f = d.child_named(r, "f").unwrap();
        let b = d.child_named(f, "b").unwrap();
        let g = d.child_named(r, "g").unwrap();

        let (n1, u1) = d.insert_element(f, Some(b), "<n x=\"1\"/>").unwrap();
        let (_, u2) = d.insert_element(f, None, "<m>\n  <k/>\n</m>").unwrap();
        let (_, u3) = d.insert_element(g, None, "<c/>").unwrap();
        assert_eq!(
            save(&d),
            "<r>\r\n  <f>\r\n    <a/>\r\n    <n x=\"1\"/>\r\n    <b/>\r\n    <m>\r\n      <k/>\r\n    </m>\r\n  </f>\r\n  <g>\r\n    <c/>\r\n  </g>\r\n</r>\r\n"
        );
        assert_eq!(d.parent(n1), Some(f));
        let u4 = d.remove_element(b).unwrap();
        let u5 = d.remove_element(d.child_named(g, "c").unwrap()).unwrap();
        assert_eq!(
            save(&d),
            "<r>\r\n  <f>\r\n    <a/>\r\n    <n x=\"1\"/>\r\n    <m>\r\n      <k/>\r\n    </m>\r\n  </f>\r\n  <g/>\r\n</r>\r\n"
        );
        for u in [u5, u4, u3, u2, u1] {
            undo(&mut d, u);
        }
        assert_eq!(save(&d), src);
    }

    #[test]
    fn bad_fragments_change_nothing() {
        let src = "<r>\n  <a/>\n</r>";
        let mut d = doc(src);
        let r = d.root();
        let nodes = d.node_count();
        assert!(matches!(
            d.insert_element(r, None, "<x>"),
            Err(EditError::Fragment(_))
        ));
        assert!(matches!(
            d.insert_element(r, None, "<x/><y/>"),
            Err(EditError::Unsupported(_))
        ));
        assert_eq!(d.node_count(), nodes);
        assert_eq!(save(&d), src);
    }

    #[test]
    fn inserting_an_attached_node_or_a_cycle_fails() {
        let mut d = doc("<r><a><b/></a></r>");
        let r = d.root();
        let a = d.child_named(r, "a").unwrap();
        let b = d.child_named(a, "b").unwrap();
        let ins = |child, parent| Edit::InsertChild {
            parent,
            index: 0,
            child,
            shape: None,
        };
        assert_eq!(d.apply(ins(b, r)), Err(EditError::NotDetached(b)));
        let undo_a = d.remove_element(a).unwrap();
        assert_eq!(d.apply(ins(a, b)), Err(EditError::NotDetached(a)));
        undo(&mut d, undo_a);
        assert_eq!(save(&d), "<r><a><b/></a></r>");
    }
}
