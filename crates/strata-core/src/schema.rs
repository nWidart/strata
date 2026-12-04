//! Archi's metamodel as EMF serializes it: for each class, the attributes in the order EMF
//! writes them with their defaults, and the child elements in order. New attributes and child
//! elements are inserted where EMF would write them, so Archi's next save does not move them.
//!
//! The tables are generated from the vendored `fixtures/archi/archimate.ecore` by
//! `scripts/gen-schema`; `tests/schema.rs` explains the ordering rules, fails when the tables are
//! stale and checks every Archi-written fixture against them.

#[rustfmt::skip]
mod generated;

use crate::xml::tree::local;
use crate::xml::{Document, NodeId};

pub use generated::CLASSES;

/// An XML attribute of a class. `default` is the value EMF does not write (`None`: written
/// whenever set).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Attribute {
    pub name: &'static str,
    pub default: Option<&'static str>,
}

/// A child element of a class. `ty` is its class when the element has no `xsi:type` (`bounds`
/// is always a `Bounds`); `None` when the child names its type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Child {
    pub name: &'static str,
    pub ty: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Class {
    /// The XML type name: `BusinessActor`, `DiagramObject`, `Bounds`, `model`, ...
    pub name: &'static str,
    pub attributes: &'static [Attribute],
    pub children: &'static [Child],
}

impl Class {
    /// The position of an attribute in write order.
    pub fn attribute(&self, name: &str) -> Option<usize> {
        self.attributes.iter().position(|a| a.name == name)
    }

    /// The position of a child element in write order.
    pub fn child(&self, name: &str) -> Option<usize> {
        self.children.iter().position(|c| c.name == name)
    }

    /// The default of an attribute (`None` when it has none or is unknown).
    pub fn default(&self, name: &str) -> Option<&'static str> {
        self.attribute(name)
            .and_then(|i| self.attributes[i].default)
    }
}

/// A class by XML type name.
pub fn class(name: &str) -> Option<&'static Class> {
    CLASSES
        .binary_search_by(|c| c.name.cmp(name))
        .ok()
        .map(|i| &CLASSES[i])
}

/// The class of an element in a model: from its `xsi:type`, as the root `model`, or from the
/// child slot of its parent's class (`bounds`, `property`, `bendpoint`, `folder`, ...).
pub fn class_of(doc: &Document, node: NodeId) -> Option<&'static Class> {
    if !doc.is_element(node) {
        return None;
    }
    if let Some(ty) = doc.attr_raw(node, "xsi:type") {
        return class(local(ty));
    }
    if node == doc.root() {
        return class(doc.local_name(node));
    }
    let parent = class_of(doc, doc.parent(node)?)?;
    parent
        .child(doc.name(node))
        .and_then(|i| parent.children[i].ty)
        .and_then(class)
}

/// Where a new attribute `name` goes among `node`'s attributes: after the namespace
/// declarations, the `xsi:type` and every attribute the schema writes before it.
pub fn attribute_index(doc: &Document, node: NodeId, class: &Class, name: &str) -> usize {
    let Some(want) = class.attribute(name) else {
        return doc.attrs(node).len();
    };
    let mut at = 0;
    for (i, a) in doc.attrs(node).iter().enumerate() {
        let n = doc.attr_name(a);
        let before = n == "xsi:type"
            || n == "xmlns"
            || n.starts_with("xmlns:")
            || class.attribute(n).is_some_and(|k| k < want);
        if before {
            at = i + 1;
        }
    }
    at
}

/// The existing child element a new `name` child goes before (`None`: at the end): the one
/// after the last child of the same name, so it joins its kind even in a file whose order is
/// not EMF's; with none, the first one the schema writes after it.
pub fn child_before(doc: &Document, node: NodeId, class: &Class, name: &str) -> Option<NodeId> {
    let want = class.child(name)?;
    let (mut same, mut after_same, mut later) = (false, None, None);
    for c in doc.elements(node) {
        let n = doc.name(c);
        if n == name {
            (same, after_same) = (true, None);
        } else if same && after_same.is_none() {
            after_same = Some(c);
        }
        if later.is_none() && class.child(n).is_some_and(|k| k > want) {
            later = Some(c);
        }
    }
    if same { after_same } else { later }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classes_are_sorted_for_lookup() {
        assert!(CLASSES.windows(2).all(|w| w[0].name < w[1].name));
        assert!(class("BusinessActor").is_some());
        assert!(class("ArchimateElement").is_none(), "abstract");
    }

    #[test]
    fn new_attributes_and_children_go_where_emf_writes_them() {
        let doc = Document::parse(
            "<archimate:model xmlns:archimate=\"a\" name=\"m\" id=\"1\" version=\"5.0.0\">\n  \
             <folder name=\"f\" id=\"2\" type=\"business\">\n    \
             <element xsi:type=\"archimate:ServingRelationship\" id=\"3\" source=\"4\" target=\"5\">\n      \
             <property key=\"k\"/>\n    </element>\n  </folder>\n</archimate:model>",
        )
        .unwrap();
        let root = doc.root();
        let folder = doc.child_named(root, "folder").unwrap();
        let rel = doc.child_named(folder, "element").unwrap();
        let c = class_of(&doc, rel).unwrap();
        assert_eq!(c.name, "ServingRelationship");
        // `name` goes before `id`, right after `xsi:type`.
        assert_eq!(attribute_index(&doc, rel, c, "name"), 1);
        // `documentation` goes before the properties.
        let prop = doc.child_named(rel, "property").unwrap();
        assert_eq!(child_before(&doc, rel, c, "documentation"), Some(prop));
        assert_eq!(class_of(&doc, prop).unwrap().name, "Property");
        assert_eq!(class_of(&doc, root).unwrap().name, "model");
        let f = class_of(&doc, folder).unwrap();
        assert_eq!(f.name, "Folder");
        assert_eq!(
            attribute_index(&doc, root, class_of(&doc, root).unwrap(), "name"),
            1
        );
    }

    #[test]
    fn a_new_child_joins_the_last_of_its_kind_in_any_order() {
        // A group written with its documentation first, where EMF writes it after the children.
        let doc = Document::parse(
            "<archimate:model xmlns:archimate=\"a\" xmlns:xsi=\"x\" name=\"m\" id=\"1\" version=\"5.0.0\">\n  \
             <child xsi:type=\"archimate:Group\" id=\"g\">\n    <documentation>d</documentation>\n    \
             <bounds/>\n    <child xsi:type=\"archimate:Note\" id=\"n\"/>\n    \
             <property key=\"k\"/>\n  </child>\n</archimate:model>",
        )
        .unwrap();
        let group = doc.child_named(doc.root(), "child").unwrap();
        let c = class_of(&doc, group).unwrap();
        assert_eq!(c.name, "Group");
        let property = doc.child_named(group, "property").unwrap();
        assert_eq!(child_before(&doc, group, c, "child"), Some(property));
        // The last of its kind: at the end.
        assert_eq!(child_before(&doc, group, c, "property"), None);
    }
}
