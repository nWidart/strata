//! Copy, paste and duplicate, ported from Archi's `CopySnapshot` and the model tree's
//! `DuplicateCommandHandler`.
//!
//! - [`Model::copy_snapshot`] is `new CopySnapshot(selected)`: the selected objects that have no
//!   selected ancestor (with everything inside them), every connection between copied objects
//!   (Archi's automatic connections, whether selected or not), and the concepts they show. The
//!   [`Snapshot`] holds copies of all of them as XML, so it survives edits to the originals, a
//!   cut, and a paste into another model.
//! - [`paste`] is `getPasteCommand`: new objects and connections in the target view, showing
//!   the same concepts, or copies of them (`needsNewArchimateConcepts`) when the paste goes to
//!   another model, a concept was deleted, or one is already in the target view. Copies of
//!   elements pasted into their own model are named “… (copy)”. Top-level objects go to the top
//!   of the view at their absolute position moved by an offset, which the app keeps as Archi's
//!   `calculateXYOffset` does: from the snapshot's `origin` to the last pointer press, else
//!   10 px more for each paste.
//! - [`duplicate`] is the tree's Duplicate: a copy of an element, or of a view with everything
//!   in it (showing the same concepts), named “… (copy)”, last in the same folder.
//!
//! Departures, each leaving a file Archi reads: a paste into another model drops the
//! specialization (`profiles`) and image (`imagePath`) references the target does not have,
//! where Archi copies the profile and the image bytes; Archi's Paste Special is not offered.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::create::{folder, insert_concept};
use super::{CommandError, Tx, display_name, label_name, node_of, plan_put_attr, plural, refuse};
use crate::metamodel::{FolderType, element_type, relationship_type};
use crate::model::{Model, ObjectKind, ViewKind};
use crate::schema;
use crate::xml::{Document, EditError, NodeId};

/// What [`Model::copy_snapshot`] copied (`Snapshot` in `web/src/model.ts`); the app keeps it
/// as its clipboard and hands it back to [`paste`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// The id of the model copied from (its root's `id`): a paste into another model copies
    /// the concepts.
    pub model: String,
    /// `<snapshot>` with copies of the concepts shown, then of the top-level objects (with what
    /// they contain and the copied connections), their bounds made absolute.
    pub xml: String,
    /// The top-left of the copied objects in view coordinates (Archi's `getMinimumPoint`).
    pub origin: Point,
    /// How many objects and connections were copied, for the app to say so.
    pub objects: usize,
    pub connections: usize,
}

/// A point in view coordinates, or an offset.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

/// Archi's suffix for copied names (`CopySnapshot_1`, `DuplicateCommandHandler_3`).
const COPY: &str = " (copy)";

fn raw_id(doc: &Document, node: NodeId) -> String {
    doc.attr_raw(node, "id").unwrap_or_default().to_string()
}

/// A subtree's XML with the lines after the first moved left by the node's own indentation,
/// as [`Document::new_element`] takes fragments.
fn fragment(doc: &Document, node: NodeId) -> String {
    let xml = doc.node_xml(node);
    let indent = doc.indent_of(node).unwrap_or("");
    let mut out = String::with_capacity(xml.len());
    for (i, line) in xml.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
            out.push_str(line.strip_prefix(indent).unwrap_or(line.trim_start()));
        } else {
            out.push_str(line);
        }
    }
    out
}

/// Applies planned edits to a scratch document.
fn put(doc: &mut Document, node: NodeId, name: &str, value: Option<&str>) -> Result<(), EditError> {
    let edits = plan_put_attr(doc, node, name, value)?;
    doc.apply_all(edits).map(|_| ())
}

/// The diagram parts (`child`, `sourceConnection`) at and under `node`, in document order.
fn parts(doc: &Document, node: NodeId) -> Vec<NodeId> {
    std::iter::once(node)
        .chain(doc.descendants(node))
        .filter(|&n| matches!(doc.name(n), "child" | "sourceConnection"))
        .collect()
}

/// Gives every part under `roots` the id in `ids`, and points `source`, `target` and
/// `targetConnections` at the new ids. Ids not in `ids` are left out of `targetConnections`
/// (they were not copied).
fn renumber(
    doc: &mut Document,
    roots: &[NodeId],
    ids: &HashMap<String, String>,
) -> Result<(), EditError> {
    let all: Vec<NodeId> = roots.iter().flat_map(|&r| parts(doc, r)).collect();
    for n in all {
        if let Some(new) = ids.get(&raw_id(doc, n)) {
            put(doc, n, "id", Some(new))?;
        }
        for end in ["source", "target"] {
            if let Some(new) = doc.attr_raw(n, end).and_then(|id| ids.get(id)).cloned() {
                put(doc, n, end, Some(&new))?;
            }
        }
        if let Some(list) = doc.attr_raw(n, "targetConnections") {
            let kept: Vec<&str> = list
                .split_whitespace()
                .filter_map(|id| ids.get(id).map(String::as_str))
                .collect();
            let value = (!kept.is_empty()).then(|| kept.join(" "));
            put(doc, n, "targetConnections", value.as_deref())?;
        }
    }
    Ok(())
}

impl Model {
    /// The id of the model (its root's `id`); empty when it has none.
    pub fn model_id(&self) -> String {
        raw_id(self.doc(), self.root())
    }

    /// Archi's `CopySnapshot` of diagram objects and connections of one view (connections are
    /// copied when both their ends are, selected or not). `None` when no object of an ArchiMate
    /// view is among `ids`, or they are in different views.
    pub fn copy_snapshot(&self, ids: &[String]) -> Option<Snapshot> {
        let doc = self.doc();
        let selected: Vec<NodeId> = ids.iter().filter_map(|id| self.by_id(id)).collect();
        let objects: Vec<NodeId> = selected
            .iter()
            .copied()
            .filter(|&n| self.object(n).is_some())
            .collect();
        let view = self.object(*objects.first()?)?.view;
        if self.view_entry(view)?.kind != ViewKind::Archimate
            || selected.iter().any(|&n| {
                self.object(n)
                    .map(|o| o.view)
                    .or(self.connection(n).map(|c| c.view))
                    != Some(view)
            })
        {
            return None;
        }
        // Top-level objects (no selected ancestor), in document order.
        let tops: Vec<NodeId> = doc
            .descendants(view)
            .filter(|n| objects.contains(n))
            .filter(|&n| !doc.ancestors(n).any(|a| objects.contains(&a)))
            .collect();
        let copied: HashSet<NodeId> = tops
            .iter()
            .flat_map(|&t| std::iter::once(t).chain(doc.descendants(t)))
            .filter(|&n| self.object(n).is_some())
            .collect();
        // Connections with an end on a copied object, copied when each end is a copied object
        // or such a connection that is itself copyable (`isSelectedConnectionCopyable`).
        let candidates: HashSet<NodeId> = self
            .connections
            .iter()
            .filter(|c| c.view == view)
            .filter(|c| {
                [c.source, c.target]
                    .iter()
                    .flatten()
                    .any(|e| copied.contains(e))
            })
            .map(|c| c.node)
            .collect();
        fn copyable(
            m: &Model,
            c: NodeId,
            copied: &HashSet<NodeId>,
            candidates: &HashSet<NodeId>,
            depth: usize,
        ) -> bool {
            let Some(conn) = m.connection(c) else {
                return false;
            };
            depth < 64
                && [conn.source, conn.target].iter().all(|e| match *e {
                    Some(e) if copied.contains(&e) => true,
                    Some(e) if candidates.contains(&e) => {
                        copyable(m, e, copied, candidates, depth + 1)
                    }
                    _ => false,
                })
        }
        let connections: HashSet<NodeId> = candidates
            .iter()
            .copied()
            .filter(|&c| copyable(self, c, &copied, &candidates, 0))
            .collect();
        // The concepts shown, each once, in document order.
        let shown: HashSet<NodeId> = copied
            .iter()
            .filter_map(|&o| {
                self.object(o)
                    .filter(|o| o.kind == ObjectKind::Element)?
                    .target
            })
            .chain(
                connections
                    .iter()
                    .filter_map(|&c| self.connection(c)?.relationship),
            )
            .collect();
        let concepts: Vec<NodeId> = doc
            .descendants(self.root())
            .filter(|n| shown.contains(n))
            .collect();

        let mut xml = String::from("<snapshot>\n");
        for &n in concepts.iter().chain(&tops) {
            xml.push_str(&fragment(doc, n));
            xml.push('\n');
        }
        xml.push_str("</snapshot>");
        let mut s = Document::parse(xml).ok()?;
        // Keep only the copied connections; make top-level bounds absolute.
        let keep: HashMap<String, String> = copied
            .iter()
            .chain(&connections)
            .map(|&n| (raw_id(doc, n), raw_id(doc, n)))
            .collect();
        let roots: Vec<NodeId> = s
            .elements(s.root())
            .filter(|&n| s.name(n) == "child")
            .collect();
        let dropped: Vec<NodeId> = roots
            .iter()
            .flat_map(|&r| parts(&s, r))
            .filter(|&n| s.name(n) == "sourceConnection" && !keep.contains_key(&raw_id(&s, n)))
            .collect();
        for n in dropped.into_iter().rev() {
            if s.ancestors(n).any(|a| a == s.root()) {
                s.remove_element(n).ok()?;
            }
        }
        renumber(&mut s, &roots, &keep).ok()?;
        let mut origin = (i32::MAX, i32::MAX);
        for (&r, &top) in roots.iter().zip(&tops) {
            let (x, y) = self.absolute_origin(top);
            origin = (origin.0.min(x), origin.1.min(y));
            set_origin(&mut s, r, x, y).ok()?;
        }
        Some(Snapshot {
            model: self.model_id(),
            xml: s.source_text(),
            origin: Point {
                x: origin.0,
                y: origin.1,
            },
            objects: copied.len(),
            connections: connections.len(),
        })
    }

    /// An object's top-left corner in view coordinates.
    fn absolute_origin(&self, object: NodeId) -> (i32, i32) {
        std::iter::once(object)
            .chain(self.doc().ancestors(object))
            .filter_map(|n| self.object(n).and(self.bounds(n)))
            .fold((0, 0), |(x, y), b| (x + b.x, y + b.y))
    }
}

/// Sets an object's `bounds` x and y in a scratch document (EMF's default 0 left out).
fn set_origin(doc: &mut Document, object: NodeId, x: i32, y: i32) -> Result<(), EditError> {
    let Some(b) = doc.child_named(object, "bounds") else {
        return Ok(());
    };
    put(doc, b, "x", Some(&x.to_string()))?;
    put(doc, b, "y", Some(&y.to_string()))
}

impl Document {
    /// The document as text (a scratch document's whole source after its edits).
    fn source_text(&self) -> String {
        String::from_utf8(self.save()).expect("documents are UTF-8")
    }
}

/// Pastes a snapshot into an ArchiMate view, its top-level objects moved by `offset` from
/// where they were copied; see the module docs.
pub fn paste(
    tx: &mut Tx,
    view: &str,
    snapshot: &Snapshot,
    offset: Point,
) -> Result<(), CommandError> {
    let view = super::create::archimate_view(tx, view)?;
    let mut s = Document::parse(snapshot.xml.as_str())
        .map_err(|e| CommandError(format!("the copied objects cannot be read: {e}")))?;
    let same_model = snapshot.model == tx.m.model_id() && !snapshot.model.is_empty();
    let root = s.root();
    let concepts: HashMap<String, NodeId> = s
        .elements(root)
        .filter(|&n| s.name(n) == "element")
        .map(|n| (raw_id(&s, n), n))
        .collect();

    // A view reference to a view the target model does not have is not pasted
    // (`isValidPasteComponent`), nor are connections to it.
    let missing: Vec<NodeId> = s
        .descendants(root)
        .filter(|&n| {
            s.name(n) == "child"
                && s.attr_raw(n, "xsi:type") == Some("archimate:DiagramModelReference")
                && s.attr_raw(n, "model")
                    .and_then(|id| tx.m.by_id(id))
                    .and_then(|v| tx.m.view_entry(v))
                    .is_none()
        })
        .collect();
    for n in missing.into_iter().rev() {
        s.remove_element(n)?;
    }
    loop {
        let present: HashSet<String> = parts(&s, root).iter().map(|&n| raw_id(&s, n)).collect();
        let orphan = parts(&s, root).into_iter().find(|&n| {
            s.name(n) == "sourceConnection"
                && ["source", "target"]
                    .iter()
                    .any(|e| s.attr_raw(n, e).is_none_or(|id| !present.contains(id)))
        });
        match orphan {
            Some(n) => s.remove_element(n)?,
            None => break,
        };
    }
    let tops: Vec<NodeId> = s.elements(root).filter(|&n| s.name(n) == "child").collect();
    if tops.is_empty() {
        return refuse("Nothing copied can be pasted here");
    }
    let all: Vec<NodeId> = tops.iter().flat_map(|&t| parts(&s, t)).collect();
    let shows = |s: &Document, n: NodeId| {
        s.attr_raw(n, "archimateElement")
            .or(s.attr_raw(n, "archimateRelationship"))
            .map(str::to_string)
    };

    // `needsNewArchimateConcepts`.
    let new_concepts = !same_model
        || all.iter().filter_map(|&n| shows(&s, n)).any(|id| {
            let Some(c) = tx.m.by_id(&id) else {
                return true;
            };
            let same_type = concepts
                .get(&id)
                .and_then(|&sc| s.attr_raw(sc, "xsi:type"))
                .is_some_and(|t| tx.doc().attr_raw(c, "xsi:type") == Some(t));
            !same_type || !super::create::occurrences(tx, view, c).is_empty()
        });

    // New ids for every part (and, with new concepts, for each part's concept).
    let mut ids: HashMap<String, String> = HashMap::new();
    let mut part_concept: Vec<(NodeId, String, String)> = Vec::new();
    for &n in &all {
        ids.insert(raw_id(&s, n), tx.new_id());
    }
    if new_concepts {
        for &n in &all {
            if let Some(old) = shows(&s, n) {
                part_concept.push((n, old, tx.new_id()));
            }
        }
        for (n, _, new) in &part_concept {
            let attr = if s.name(*n) == "child" {
                "archimateElement"
            } else {
                "archimateRelationship"
            };
            put(&mut s, *n, attr, Some(new))?;
        }
    }
    renumber(&mut s, &tops, &ids)?;

    // Cross-model: drop references the target cannot resolve.
    if !same_model {
        let images: HashSet<String> = tx.m.image_paths().into_iter().collect();
        for &n in &all {
            if s.attr_raw(n, "imagePath")
                .is_some_and(|p| !images.contains(p))
            {
                put(&mut s, n, "imagePath", None)?;
            }
        }
    }

    // Place the top-level objects.
    for &t in &tops {
        let b = s.child_named(t, "bounds");
        let v = |a: &str| {
            b.and_then(|b| s.attr_raw(b, a))
                .and_then(|v| v.trim().parse::<i32>().ok())
                .unwrap_or(0)
        };
        let (x, y) = (v("x"), v("y"));
        set_origin(&mut s, t, x + offset.x, y + offset.y)?;
    }

    // Copies of the concepts: elements in the order of their objects, then relationships,
    // each in its default folder (`addArchimateConceptToModel`).
    if new_concepts {
        part_concept.sort_by_key(|(n, _, _)| s.name(*n) == "sourceConnection");
        let concept_of: HashMap<String, String> = part_concept
            .iter()
            .map(|(n, _, new)| {
                (
                    s.attr_raw(*n, "id").unwrap_or_default().to_string(),
                    new.clone(),
                )
            })
            .collect();
        let names: HashMap<NodeId, String> = concepts
            .values()
            .map(|&c| (c, s.attr(c, "name").unwrap_or_default().into_owned()))
            .collect();
        let profiles: HashSet<String> =
            tx.m.profiles
                .iter()
                .map(|p| raw_id(tx.doc(), p.node))
                .collect();
        for (n, old, new) in &part_concept {
            let Some(&c) = concepts.get(old) else {
                return refuse("the copied objects lack a concept they show");
            };
            put(&mut s, c, "id", Some(new))?;
            let ty = s.attr_raw(c, "xsi:type").unwrap_or_default();
            let ty = ty.strip_prefix("archimate:").unwrap_or(ty).to_string();
            let folder_type = if relationship_type(&ty).is_some() {
                let end = |e: &str| s.attr_raw(*n, e).and_then(|id| concept_of.get(id)).cloned();
                let (source, target) = (end("source"), end("target"));
                put(&mut s, c, "source", source.as_deref())?;
                put(&mut s, c, "target", target.as_deref())?;
                FolderType::Relations
            } else {
                if same_model {
                    put(&mut s, c, "name", Some(&format!("{}{COPY}", names[&c])))?;
                }
                element_type(&ty).map_or(FolderType::Other, |t| t.folder)
            };
            if !same_model && let Some(list) = s.attr_raw(c, "profiles") {
                let kept: Vec<&str> = list
                    .split_whitespace()
                    .filter(|p| profiles.contains(*p))
                    .collect();
                let value = (!kept.is_empty()).then(|| kept.join(" "));
                put(&mut s, c, "profiles", value.as_deref())?;
            }
            let xml = s.node_xml(c);
            let folder = folder(tx, folder_type)?;
            insert_concept(tx, folder, &xml)?;
        }
    }

    // The objects, last in the view (drawn on top), then what was made.
    let doc = tx.doc();
    let before =
        schema::class_of(doc, view).and_then(|c| schema::child_before(doc, view, c, "child"));
    for &t in &tops {
        let xml = s.node_xml(t);
        let node = tx.insert_xml(view, before, &xml)?;
        let id = raw_id(tx.doc(), node);
        tx.created().objects.push(id);
    }
    let connections: Vec<String> = all
        .iter()
        .filter(|&&n| s.name(n) == "sourceConnection")
        .map(|&n| raw_id(&s, n))
        .collect();
    let objects = all.len() - connections.len();
    tx.created().connections.extend(connections);
    tx.label(format!("Paste {}", plural(objects, "object", "objects")));
    Ok(())
}

/// The tree's Duplicate (`DuplicateCommandHandler`): copies of elements and views, named
/// “… (copy)”, each last in its folder. A view's copy shows the same concepts. Other ids are
/// refused; at least one must be an element or a view.
pub fn duplicate(tx: &mut Tx, ids: &[String]) -> Result<(), CommandError> {
    let mut nodes = Vec::new();
    for id in ids {
        let node = node_of(tx.m, id)?;
        if tx.m.element(node).is_none() && tx.m.view_entry(node).is_none() {
            return refuse(format!(
                "{} cannot be duplicated: only elements and views can",
                display_name(tx.m, node)
            ));
        }
        nodes.push(node);
    }
    if nodes.is_empty() {
        return refuse("Nothing to duplicate");
    }
    let label = match nodes.as_slice() {
        [one] => format!("Duplicate {}", label_name(tx.m, *one, false)),
        many => format!("Duplicate {}", plural(many.len(), "item", "items")),
    };
    for node in nodes {
        let doc = tx.doc();
        let parent = doc.parent(node).expect("a concept or view is in a folder");
        let mut s = Document::parse(fragment(doc, node)).map_err(|e| {
            CommandError(format!(
                "{} cannot be copied: {e}",
                display_name(tx.m, node)
            ))
        })?;
        let root = s.root();
        let mut ids: HashMap<String, String> = HashMap::new();
        for n in parts(&s, root) {
            ids.insert(raw_id(&s, n), tx.new_id());
        }
        let name = s.attr(root, "name").unwrap_or_default().into_owned();
        let id = tx.new_id();
        put(&mut s, root, "name", Some(&format!("{name}{COPY}")))?;
        put(&mut s, root, "id", Some(&id))?;
        let children: Vec<NodeId> = s.elements(root).collect();
        renumber(&mut s, &children, &ids)?;
        let doc = tx.doc();
        let before = schema::class_of(doc, parent)
            .and_then(|c| schema::child_before(doc, parent, c, "element"));
        let copy = tx.insert_xml(parent, before, &s.source_text())?;
        if tx.m.element(copy).is_some() {
            tx.created().concepts.push(id);
        } else {
            tx.created().views.push(id);
        }
    }
    tx.label(label);
    Ok(())
}
