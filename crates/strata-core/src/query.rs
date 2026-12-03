//! Read-only queries the app makes: the model tree folder by folder, a concept for the
//! inspector, search, where an item sits in the tree, and the problems found on open. Each
//! returns a value that serializes to the JSON in `web/src/model.ts`.

use std::cmp::Reverse;

use serde::Serialize;

use crate::metamodel::{element_type, relationship_type};
use crate::model::{Model, RefKind, ViewKind};
use crate::xml::NodeId;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Property {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemKind {
    Folder,
    Element,
    Relationship,
    View,
    /// An `<element>` with an unknown `xsi:type`: listed, kept, not interpreted.
    Other,
}

/// One row of the model tree.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeItem {
    pub id: String,
    pub kind: ItemKind,
    pub name: String,
    /// Element or relationship type (`BusinessActor`), the folder's `type` for top-level
    /// folders (`business`, `diagrams`), the view type (`ArchimateDiagramModel`).
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub ty: Option<String>,
    /// Folders: concepts and views anywhere below.
    pub count: usize,
    /// Folders: anything directly inside.
    pub has_children: bool,
    /// Concepts: shown in at least one view. Always true for folders and views.
    pub used: bool,
    /// Relationships: the names of their ends, for a label when they have no name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

/// A concept or view named in the inspector.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemRef {
    pub id: String,
    pub kind: ItemKind,
    pub name: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub ty: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Relation {
    pub id: String,
    #[serde(rename = "type")]
    pub ty: String,
    pub name: String,
    /// `out` when the concept is the source, `in` when it is the target.
    pub direction: &'static str,
    /// The concept at the other end (`None` when dangling).
    pub other: Option<ItemRef>,
}

/// A concept for the inspector.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConceptData {
    pub id: String,
    pub kind: ItemKind,
    #[serde(rename = "type")]
    pub ty: String,
    pub name: String,
    pub documentation: String,
    pub properties: Vec<Property>,
    /// Relationships: their ends.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<ItemRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<ItemRef>,
    /// Access relationships: 0 write (default), 1 read, 2 access, 3 read/write.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access_type: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strength: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directed: Option<bool>,
    /// Junctions: `and` or `or`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub junction: Option<&'static str>,
    /// Relationships from and to this concept.
    pub relations: Vec<Relation>,
    /// Views showing it, each once, in document order.
    pub views: Vec<ItemRef>,
    /// Top-level folder down to the folder holding it.
    pub folders: Vec<ItemRef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub id: String,
    pub kind: ItemKind,
    pub name: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub ty: Option<String>,
    /// The folder holding it, for telling namesakes apart.
    pub folder: String,
    pub score: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProblemKind {
    DanglingReference,
    DuplicateId,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub kind: ProblemKind,
    pub message: String,
    /// The item to reveal: the referring concept, view, object or connection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// The view the item is in, for objects and connections.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// Line in the file, 1-based.
    pub line: usize,
}

impl Model {
    /// A node's `name`, decoded; empty when it has none.
    pub fn name_of(&self, node: NodeId) -> String {
        self.doc()
            .attr(node, "name")
            .map(|n| n.into_owned())
            .unwrap_or_default()
    }

    pub fn property_list(&self, node: NodeId) -> Vec<Property> {
        self.properties(node)
            .into_iter()
            .map(|(k, v)| Property {
                key: k.into_owned(),
                value: v.into_owned(),
            })
            .collect()
    }

    /// What an `<element>` or `<folder>` is.
    pub fn item_kind(&self, node: NodeId) -> Option<ItemKind> {
        match self.doc().name(node) {
            "folder" => Some(ItemKind::Folder),
            "element" => {
                let t = self.type_name(node).unwrap_or("");
                Some(if element_type(t).is_some() {
                    ItemKind::Element
                } else if relationship_type(t).is_some() {
                    ItemKind::Relationship
                } else if matches!(t, "ArchimateDiagramModel" | "SketchModel" | "CanvasModel") {
                    ItemKind::View
                } else {
                    ItemKind::Other
                })
            }
            _ => None,
        }
    }

    pub fn view_kind(&self, node: NodeId) -> Option<ViewKind> {
        match self.type_name(node)? {
            "ArchimateDiagramModel" => Some(ViewKind::Archimate),
            "SketchModel" => Some(ViewKind::Sketch),
            "CanvasModel" => Some(ViewKind::Canvas),
            _ => None,
        }
    }

    pub(crate) fn item_ref(&self, node: NodeId) -> Option<ItemRef> {
        let kind = self.item_kind(node)?;
        Some(ItemRef {
            id: self.id(node)?.into_owned(),
            kind,
            name: self.name_of(node),
            ty: self.type_name(node).map(str::to_string),
        })
    }

    fn used(&self, node: NodeId) -> bool {
        self.appearances(node).next().is_some()
    }

    /// Concepts and views anywhere under a folder.
    fn folder_count(&self, folder: NodeId) -> usize {
        let doc = self.doc();
        doc.descendants(folder)
            .filter(|&n| {
                doc.name(n) == "element" && doc.parent(n).is_some_and(|p| doc.name(p) == "folder")
            })
            .count()
    }

    fn tree_item(&self, node: NodeId) -> Option<TreeItem> {
        let doc = self.doc();
        let kind = self.item_kind(node)?;
        let mut item = TreeItem {
            id: self.id(node)?.into_owned(),
            kind,
            name: self.name_of(node),
            ty: None,
            count: 0,
            has_children: false,
            used: true,
            source: None,
            target: None,
        };
        match kind {
            ItemKind::Folder => {
                item.ty = doc.attr(node, "type").map(|t| t.into_owned());
                item.count = self.folder_count(node);
                item.has_children = doc
                    .elements(node)
                    .any(|c| matches!(doc.name(c), "folder" | "element"));
            }
            ItemKind::Element | ItemKind::Relationship | ItemKind::Other => {
                item.ty = self.type_name(node).map(str::to_string);
                item.used = self.used(node);
                if kind == ItemKind::Relationship {
                    let end = |a| {
                        doc.attr_raw(node, a)
                            .and_then(|id| self.by_id(id))
                            .map(|n| self.name_of(n))
                    };
                    item.source = end("source");
                    item.target = end("target");
                }
            }
            ItemKind::View => item.ty = self.type_name(node).map(str::to_string),
        }
        Some(item)
    }

    /// The rows inside a folder: subfolders first, then concepts and views, each by name as
    /// Archi's tree sorts them. With `None`, the top-level folders in file order. `None` when
    /// `folder` is not a folder.
    pub fn folder_children(&self, folder: Option<&str>) -> Option<Vec<TreeItem>> {
        let doc = self.doc();
        let Some(id) = folder else {
            return Some(
                doc.elements(self.root())
                    .filter(|&c| doc.name(c) == "folder")
                    .filter_map(|c| self.tree_item(c))
                    .collect(),
            );
        };
        let node = self.by_id(id).filter(|&n| doc.name(n) == "folder")?;
        let mut items: Vec<TreeItem> = doc
            .elements(node)
            .filter_map(|c| self.tree_item(c))
            .collect();
        items.sort_by_cached_key(|i| {
            (
                i.kind != ItemKind::Folder,
                i.name.to_lowercase(),
                i.ty.clone(),
            )
        });
        Some(items)
    }

    /// The folders from the top level down to the one holding `id` (an item or folder).
    pub fn locate(&self, id: &str) -> Option<Vec<String>> {
        let node = self.by_id(id)?;
        let doc = self.doc();
        let mut path: Vec<String> = doc
            .ancestors(node)
            .filter(|&a| doc.name(a) == "folder")
            .filter_map(|a| self.id(a).map(|s| s.into_owned()))
            .collect();
        path.reverse();
        Some(path)
    }

    /// An element or relationship for the inspector.
    pub fn concept(&self, id: &str) -> Option<ConceptData> {
        let node = self.by_id(id)?;
        let kind = self.item_kind(node)?;
        if !matches!(kind, ItemKind::Element | ItemKind::Relationship) {
            return None;
        }
        let doc = self.doc();
        let ty = self.type_name(node).unwrap_or("").to_string();
        let end = |a| {
            doc.attr_raw(node, a)
                .and_then(|id| self.by_id(id))
                .and_then(|n| self.item_ref(n))
        };
        let mut relations = Vec::new();
        for r in self.referrers(node) {
            let direction = match r.kind {
                RefKind::Source => "out",
                RefKind::Target => "in",
                _ => continue,
            };
            let rel = r.from;
            let other = doc
                .attr_raw(
                    rel,
                    if direction == "out" {
                        "target"
                    } else {
                        "source"
                    },
                )
                .and_then(|id| self.by_id(id))
                .and_then(|n| self.item_ref(n));
            relations.push(Relation {
                id: self.id(rel).map(|s| s.into_owned()).unwrap_or_default(),
                ty: self.type_name(rel).unwrap_or("").to_string(),
                name: self.name_of(rel),
                direction,
                other,
            });
        }
        relations.sort_by(|a, b| b.direction.cmp(a.direction).then(a.ty.cmp(&b.ty)));
        let mut views: Vec<NodeId> = self
            .appearances(node)
            .filter_map(|o| doc.ancestors(o).find(|&a| doc.name(a) == "element"))
            .collect();
        views.sort();
        views.dedup();
        let int = |a| doc.attr_raw(node, a).and_then(|v| v.trim().parse().ok());
        let folders = self
            .locate(id)
            .unwrap_or_default()
            .iter()
            .filter_map(|f| self.by_id(f).and_then(|n| self.item_ref(n)))
            .collect();
        Some(ConceptData {
            id: id.to_string(),
            kind,
            name: self.name_of(node),
            documentation: self
                .documentation(node)
                .map(|d| d.into_owned())
                .unwrap_or_default(),
            properties: self.property_list(node),
            source: (kind == ItemKind::Relationship)
                .then(|| end("source"))
                .flatten(),
            target: (kind == ItemKind::Relationship)
                .then(|| end("target"))
                .flatten(),
            access_type: (ty == "AccessRelationship").then(|| int("accessType").unwrap_or(0)),
            strength: (ty == "InfluenceRelationship")
                .then(|| doc.attr(node, "strength").map(|s| s.into_owned()))
                .flatten()
                .filter(|s| !s.is_empty()),
            directed: (ty == "AssociationRelationship")
                .then(|| doc.attr_raw(node, "directed") == Some("true")),
            junction: (ty == "Junction").then(|| {
                if doc.attr_raw(node, "type") == Some("or") {
                    "or"
                } else {
                    "and"
                }
            }),
            ty,
            relations,
            views: views.into_iter().filter_map(|v| self.item_ref(v)).collect(),
            folders,
        })
    }

    /// Concepts and views whose name matches `query`, best first: an exact name, then a prefix,
    /// a word start, a substring and finally the letters in order ("bp" finds "Business
    /// Process"). Unnamed relationships are not listed.
    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        let q: Vec<char> = query
            .chars()
            .filter(|c| !c.is_whitespace())
            .flat_map(char::to_lowercase)
            .collect();
        let doc = self.doc();
        let mut hits: Vec<(i32, NodeId, String)> = Vec::new();
        let nodes = self
            .elements
            .iter()
            .map(|e| e.node)
            .chain(self.relationships.iter().map(|r| r.node))
            .chain(self.views.iter().map(|v| v.node));
        for node in nodes {
            let Some(name) = doc.attr(node, "name") else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            if let Some(score) = score(&q, &name) {
                hits.push((score, node, name.into_owned()));
            }
        }
        hits.sort_by_key(|(s, _, name)| (Reverse(*s), name.len(), name.to_lowercase()));
        hits.truncate(limit);
        hits.into_iter()
            .filter_map(|(score, node, name)| {
                Some(SearchHit {
                    id: self.id(node)?.into_owned(),
                    kind: self.item_kind(node)?,
                    name,
                    ty: self.type_name(node).map(str::to_string),
                    folder: doc
                        .parent(node)
                        .filter(|&p| doc.name(p) == "folder")
                        .map(|p| self.name_of(p))
                        .unwrap_or_default(),
                    score,
                })
            })
            .collect()
    }

    /// What is wrong with the file as loaded: references to missing ids and ids used twice.
    /// Relationship rules come later (M4).
    pub fn problems(&self) -> Vec<Problem> {
        let doc = self.doc();
        let src = doc.source();
        let line = |node: NodeId| {
            doc.offset(node).map_or(0, |o| {
                src.as_bytes()[..o].iter().filter(|&&b| b == b'\n').count() + 1
            })
        };
        let view_of = |node: NodeId| {
            doc.ancestors(node)
                .find(|&a| doc.name(a) == "element")
                .filter(|&a| a != node)
                .and_then(|v| self.id(v).map(|s| s.into_owned()))
        };
        let mut out = Vec::new();
        for (from, kind, missing) in &self.dangling {
            let what = match kind {
                RefKind::Source => "source",
                RefKind::Target => "target",
                RefKind::Element => "element",
                RefKind::Relationship => "relationship",
                RefKind::ViewReference => "referenced view",
                RefKind::ConnectionSource => "connection source",
                RefKind::ConnectionTarget => "connection target",
                RefKind::Profile => "specialization",
            };
            let holder = match doc.name(*from) {
                "child" => "Diagram object",
                "sourceConnection" => "Connection",
                _ => match self.item_kind(*from) {
                    Some(ItemKind::Relationship) => "Relationship",
                    Some(ItemKind::View) => "View",
                    _ => "Element",
                },
            };
            let name = self.name_of(*from);
            let label = if name.is_empty() {
                self.id(*from)
                    .map(|i| format!("{holder} {i}"))
                    .unwrap_or_else(|| holder.to_string())
            } else {
                format!("{holder} “{name}”")
            };
            out.push(Problem {
                kind: ProblemKind::DanglingReference,
                message: format!("{label} refers to a missing {what} ({missing})"),
                id: self.id(*from).map(|s| s.into_owned()),
                view: matches!(doc.name(*from), "child" | "sourceConnection")
                    .then(|| view_of(*from))
                    .flatten(),
                line: line(*from),
            });
        }
        for (id, nodes) in &self.duplicates() {
            out.push(Problem {
                kind: ProblemKind::DuplicateId,
                message: format!(
                    "The id {id} is used {} times (lines {})",
                    nodes.len(),
                    nodes
                        .iter()
                        .map(|&n| line(n).to_string())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
                id: Some(crate::xml::decode(id, true).into_owned()),
                view: None,
                line: line(nodes[0]),
            });
        }
        out.sort_by_key(|p| p.line);
        out
    }
}

/// How well `name` matches the lowercased query `q` (whitespace removed); `None` when it does
/// not.
fn score(q: &[char], name: &str) -> Option<i32> {
    if q.is_empty() {
        return Some(0);
    }
    let lower: Vec<char> = name.chars().flat_map(char::to_lowercase).collect();
    let compact: Vec<char> = lower
        .iter()
        .copied()
        .filter(|c| !c.is_whitespace())
        .collect();
    let len = lower.len() as i32;
    if compact == q {
        return Some(1000);
    }
    if compact.starts_with(q) {
        return Some(800 - len.min(200));
    }
    // A word start, or anywhere.
    let starts: Vec<usize> = (0..lower.len())
        .filter(|&i| i == 0 || !lower[i - 1].is_alphanumeric())
        .collect();
    let at = |i: usize| lower.len() >= i + q.len() && lower[i..i + q.len()] == *q;
    if starts.iter().any(|&i| at(i)) {
        return Some(600 - len.min(200));
    }
    if let Some(i) = (0..lower.len()).find(|&i| at(i)) {
        return Some(400 - (i as i32).min(100) - len.min(100));
    }
    // Letters in order, preferring word starts ("bp" for "Business Process").
    let mut qi = 0;
    let mut s = 100;
    let mut prev: Option<usize> = None;
    for (i, &c) in lower.iter().enumerate() {
        if qi < q.len() && c == q[qi] {
            if starts.contains(&i) {
                s += 20;
            }
            if prev == Some(i.wrapping_sub(1)) {
                s += 10;
            }
            prev = Some(i);
            qi += 1;
        }
    }
    (qi == q.len()).then_some(s - len.min(100))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(s: &str) -> Vec<char> {
        s.chars().flat_map(char::to_lowercase).collect()
    }

    #[test]
    fn search_ranks_exact_prefix_word_substring_letters() {
        let exact = score(&q("claim"), "Claim").unwrap();
        let prefix = score(&q("claim"), "Claim Form").unwrap();
        let word = score(&q("claim"), "Handle Claim").unwrap();
        let sub = score(&q("laim"), "Handle Claim").unwrap();
        let letters = score(&q("hc"), "Handle Claim").unwrap();
        assert!(exact > prefix && prefix > word && word > sub && sub > letters);
        assert_eq!(score(&q("xyz"), "Handle Claim"), None);
        assert!(score(&q("bp"), "Business Process").is_some());
    }
}
