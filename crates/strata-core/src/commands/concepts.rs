//! Concept and view commands: rename, documentation, and delete from the model with Archi's
//! cascade (relationships attached to what is deleted, transitively, and everything showing any
//! of it in any view), so no reference is left dangling.

use std::collections::{BTreeSet, HashSet};

use serde::Serialize;

use super::views::{removal_set, remove_parts};
use super::{CommandError, Tx, display_name, label_name, node_of, plural, refuse, subject_of};
use crate::find::FindQuery;
use crate::model::{Model, RefKind};
use crate::query::{ItemKind, ItemRef};
use crate::schema;
use crate::xml::NodeId;

/// Renames what `id` names: a concept, view, folder or group sets `name`; a note sets its text.
/// A diagram object or connection renames the concept it shows, a view reference its view.
pub fn rename(tx: &mut Tx, id: &str, name: &str) -> Result<(), CommandError> {
    let node = subject_of(tx.m, node_of(tx.m, id)?);
    let old = display_name(tx.m, node);
    let named = !tx.m.name_of(node).is_empty();
    let what = label_name(tx.m, node, false);
    let class = schema::class_of(tx.doc(), node);
    if class.is_some_and(|c| c.child("content").is_some()) {
        tx.put_text_child(node, "content", name)?;
        tx.label("Edit note text");
        return Ok(());
    }
    if !class.is_some_and(|c| c.attribute("name").is_some()) {
        return refuse(format!("{old} has no name"));
    }
    // Names are one line: Archi's name fields have no line breaks.
    let one_line: String = name
        .chars()
        .map(|c| if matches!(c, '\r' | '\n') { ' ' } else { c })
        .collect();
    tx.put_attr(node, "name", Some(&one_line))?;
    tx.label(if one_line.is_empty() {
        format!("Clear the name of {what}")
    } else if named {
        format!("Rename {what} to “{one_line}”")
    } else {
        format!("Name {what} “{one_line}”")
    });
    Ok(())
}

/// Replaces text in the names `query` finds, as Archi's Find/Replace does, in one step: every
/// hit, or only the hits `ids`.
pub fn replace(
    tx: &mut Tx,
    query: &FindQuery,
    with: &str,
    ids: Option<&[String]>,
) -> Result<(), CommandError> {
    // A concept shown more than once is renamed once.
    let mut seen = HashSet::new();
    let hits: Vec<_> =
        tx.m.find(query)
            .into_iter()
            .filter(|h| ids.is_none_or(|ids| ids.contains(&h.id)))
            .filter(|h| seen.insert(h.subject.clone()))
            .collect();
    let mut renamed = 0;
    for hit in hits {
        let new = query.replace(&hit.text, with);
        if new != hit.text {
            rename(tx, &hit.subject, &new)?;
            renamed += 1;
        }
    }
    if renamed > 0 {
        tx.label(format!(
            "Replace “{}” with “{with}” in {}",
            query.text,
            plural(renamed, "name", "names")
        ));
    }
    Ok(())
}

/// Sets the documentation of a concept, view, folder, group or connection (the model's
/// `purpose`). Empty text removes it.
pub fn set_documentation(tx: &mut Tx, id: &str, text: &str) -> Result<(), CommandError> {
    let node = subject_of(tx.m, node_of(tx.m, id)?);
    let tag = if node == tx.doc().root() {
        "purpose"
    } else {
        "documentation"
    };
    let what = display_name(tx.m, node);
    if !schema::class_of(tx.doc(), node).is_some_and(|c| c.child(tag).is_some()) {
        return refuse(format!("{what} has no documentation"));
    }
    tx.put_text_child(node, tag, text)?;
    tx.label(if node == tx.doc().root() {
        "Edit the model’s purpose".to_string()
    } else {
        format!(
            "Edit the documentation of {}",
            label_name(tx.m, node, false)
        )
    });
    Ok(())
}

/// The concepts and views deleting `nodes` takes with it: the nodes, every relationship whose
/// source or target is deleted (transitively: relationships can connect relationships), and
/// nothing else.
fn cascade(m: &Model, nodes: &[NodeId]) -> BTreeSet<NodeId> {
    let mut deleted: BTreeSet<NodeId> = nodes.iter().copied().collect();
    let mut work: Vec<NodeId> = nodes.to_vec();
    while let Some(n) = work.pop() {
        for r in m.referrers(n) {
            if matches!(r.kind, RefKind::Source | RefKind::Target) && deleted.insert(r.from) {
                work.push(r.from);
            }
        }
    }
    deleted
}

/// Diagram objects and connections showing any of `deleted` (concepts, or views through view
/// references), outside the views being deleted themselves.
fn appearances(m: &Model, deleted: &BTreeSet<NodeId>) -> Vec<NodeId> {
    let doc = m.doc();
    let mut parts = Vec::new();
    for &n in deleted {
        for r in m.referrers(n) {
            if !matches!(
                r.kind,
                RefKind::Element | RefKind::Relationship | RefKind::ViewReference
            ) {
                continue;
            }
            if doc.ancestors(r.from).any(|a| deleted.contains(&a)) {
                continue;
            }
            parts.push(r.from);
        }
    }
    parts
}

fn deletable(m: &Model, id: &str) -> Result<NodeId, CommandError> {
    let node = subject_of(m, node_of(m, id)?);
    match m.item_kind(node) {
        Some(ItemKind::Element | ItemKind::Relationship | ItemKind::View) => Ok(node),
        _ => refuse(format!(
            "{} cannot be deleted from the model here",
            display_name(m, node)
        )),
    }
}

/// Deletes concepts and views from the model, with their cascade.
pub fn delete_from_model(tx: &mut Tx, ids: &[String]) -> Result<(), CommandError> {
    let mut nodes = Vec::new();
    for id in ids {
        nodes.push(deletable(tx.m, id)?);
    }
    nodes.sort_unstable();
    nodes.dedup();
    if nodes.is_empty() {
        return Ok(());
    }
    let label = match nodes.as_slice() {
        [one] => format!("Delete {}", label_name(tx.m, *one, false)),
        many => format!("Delete {}", plural(many.len(), "item", "items")),
    };
    let deleted = cascade(tx.m, &nodes);
    let parts = appearances(tx.m, &deleted);
    let removed = removal_set(tx, &parts);
    remove_parts(tx, &removed)?;
    let ids: Vec<String> = deleted
        .iter()
        .filter_map(|&n| tx.m.doc().attr_raw(n, "id").map(str::to_string))
        .collect();
    for &n in &deleted {
        tx.detach(n)?;
    }
    // Nothing may still point at what was deleted (Archi refuses to open such a file).
    let left: Vec<String> =
        tx.m.dangling
            .iter()
            .filter(|(_, _, id)| ids.contains(id))
            .map(|(from, _, id)| format!("{} still refers to {id}", display_name(tx.m, *from)))
            .collect();
    for l in left {
        tx.note(l);
    }
    tx.label(label);
    Ok(())
}

/// What deleting some concepts or views from the model would take with it, for the
/// confirmation (`DeleteImpact` in `web/src/model.ts`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteImpact {
    /// What was asked for.
    pub items: Vec<ItemRef>,
    /// Relationships deleted along with them.
    pub relationships: usize,
    /// Views that lose objects or connections, with how many.
    pub views: Vec<ViewImpact>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewImpact {
    pub id: String,
    pub name: String,
    pub objects: usize,
    pub connections: usize,
}

impl Model {
    /// What deleting `ids` from the model would take with it. Errors like the command.
    pub fn delete_impact(&self, ids: &[String]) -> Result<DeleteImpact, CommandError> {
        let mut nodes = Vec::new();
        for id in ids {
            nodes.push(deletable(self, id)?);
        }
        nodes.sort_unstable();
        nodes.dedup();
        let deleted = cascade(self, &nodes);
        let doc = self.doc();
        // The same closure the command computes: objects, their contents and attached lines.
        let mut parts: BTreeSet<NodeId> = BTreeSet::new();
        let mut work = appearances(self, &deleted);
        while let Some(n) = work.pop() {
            for d in std::iter::once(n).chain(doc.descendants(n)) {
                if matches!(doc.name(d), "child" | "sourceConnection") && parts.insert(d) {
                    for r in self.referrers(d) {
                        if matches!(
                            r.kind,
                            RefKind::ConnectionSource | RefKind::ConnectionTarget
                        ) {
                            work.push(r.from);
                        }
                    }
                }
            }
        }
        let mut views: Vec<ViewImpact> = Vec::new();
        for &p in &parts {
            let Some(v) = doc.ancestors(p).find(|&a| doc.name(a) == "element") else {
                continue;
            };
            let id = self.id(v).map(|s| s.into_owned()).unwrap_or_default();
            let i = match views.iter().position(|x| x.id == id) {
                Some(i) => i,
                None => {
                    views.push(ViewImpact {
                        id,
                        name: self.name_of(v),
                        objects: 0,
                        connections: 0,
                    });
                    views.len() - 1
                }
            };
            if doc.name(p) == "child" {
                views[i].objects += 1;
            } else {
                views[i].connections += 1;
            }
        }
        views.sort_by_key(|v| v.name.to_lowercase());
        Ok(DeleteImpact {
            items: nodes.iter().filter_map(|&n| self.item_ref(n)).collect(),
            relationships: deleted.len() - nodes.len(),
            views,
        })
    }
}
