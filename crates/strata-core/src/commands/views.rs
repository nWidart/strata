//! Diagram commands: move and resize objects, remove objects and connections from a view.

use std::collections::BTreeSet;

use super::{BoundsChange, CommandError, Tx, label_name, node_of, plural, refuse};
use crate::model::RefKind;
use crate::schema;
use crate::xml::NodeId;

/// Sets the bounds of diagram objects. Bounds are relative to the parent object, as stored.
/// Each value equal to EMF's default (0 for `x` and `y`, -1 "default size" for `width` and
/// `height`) is removed rather than written, so moving one object changes only its `bounds`
/// line, and an object keeps its default size until it is resized.
pub fn set_bounds(tx: &mut Tx, items: &[BoundsChange], nudge: bool) -> Result<(), CommandError> {
    if items.is_empty() {
        return Ok(());
    }
    let mut nodes = Vec::with_capacity(items.len());
    for item in items {
        let node = node_of(tx.m, &item.id)?;
        if tx.doc().name(node) != "child" {
            return refuse(format!("{} is not a diagram object", item.id));
        }
        nodes.push(node);
    }
    let resized = items
        .iter()
        .any(|i| i.width.is_some() || i.height.is_some());
    for (item, &node) in items.iter().zip(&nodes) {
        let bounds = match tx.doc().child_named(node, "bounds") {
            Some(b) => b,
            None => {
                let doc = tx.doc();
                let before = schema::class_of(doc, node)
                    .and_then(|c| schema::child_before(doc, node, c, "bounds"));
                tx.insert_xml(node, before, "<bounds/>")?
            }
        };
        let values = [
            ("x", item.x),
            ("y", item.y),
            ("width", item.width.map(|w| w.max(-1))),
            ("height", item.height.map(|h| h.max(-1))),
        ];
        for (name, value) in values {
            if let Some(v) = value {
                tx.put_attr(bounds, name, Some(&v.to_string()))?;
            }
        }
    }
    let verb = if resized { "Resize" } else { "Move" };
    let label = match nodes.as_slice() {
        [one] => format!("{verb} {}", label_name(tx.m, *one, false)),
        many => format!("{verb} {}", plural(many.len(), "element", "elements")),
    };
    tx.label(label);
    if nudge {
        let mut ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        ids.sort_unstable();
        tx.merge_key(format!("nudge:{}", ids.join(" ")));
    }
    Ok(())
}

/// Chooses the figure of diagram objects, as Archi's Figure Type section does: 0 is the box
/// with an icon, 1 the element's alternate figure. Every object must show an ArchiMate element
/// with an alternate figure ([`crate::metamodel::ElementType::alternate_figure`]). The default, 0, is written by removing `type`.
pub fn set_figure(tx: &mut Tx, ids: &[String], figure: i32) -> Result<(), CommandError> {
    if !(0..=1).contains(&figure) {
        return refuse(format!(
            "{figure} is not a figure: use 0 (box) or 1 (alternate figure)"
        ));
    }
    let mut nodes = Vec::with_capacity(ids.len());
    for id in ids {
        let node = node_of(tx.m, id)?;
        let shows =
            tx.m.object(node)
                .and_then(|o| o.target)
                .and_then(|e| tx.m.element(e))
                .map(|e| e.ty);
        match shows {
            Some(t) if t.alternate_figure => nodes.push(node),
            Some(_) => return refuse("a junction has no other figure"),
            None => return refuse(format!("{id} does not show an ArchiMate element")),
        }
    }
    for &node in &nodes {
        tx.put_attr(node, "type", Some(&figure.to_string()))?;
    }
    let label = match nodes.as_slice() {
        [one] => format!("Change the figure of {}", label_name(tx.m, *one, false)),
        many => format!(
            "Change the figure of {}",
            plural(many.len(), "element", "elements")
        ),
    };
    tx.label(label);
    Ok(())
}

/// What removing `ids` from their views takes away: the objects with everything nested in
/// them, and every connection attached to a removed object or connection (connections can end
/// on connections), transitively.
pub fn removal_set(tx: &Tx, nodes: &[NodeId]) -> BTreeSet<NodeId> {
    let doc = tx.doc();
    let mut removed: BTreeSet<NodeId> = BTreeSet::new();
    let mut work: Vec<NodeId> = Vec::new();
    for &n in nodes {
        for d in std::iter::once(n).chain(doc.descendants(n)) {
            if matches!(doc.name(d), "child" | "sourceConnection") && removed.insert(d) {
                work.push(d);
            }
        }
    }
    while let Some(n) = work.pop() {
        for r in tx.m.referrers(n) {
            if matches!(
                r.kind,
                RefKind::ConnectionSource | RefKind::ConnectionTarget
            ) {
                for d in std::iter::once(r.from).chain(doc.descendants(r.from)) {
                    if matches!(doc.name(d), "child" | "sourceConnection") && removed.insert(d) {
                        work.push(d);
                    }
                }
            }
        }
    }
    removed
}

/// Removes a set of diagram objects and connections (closed under [`removal_set`]): connections
/// leave the `targetConnections` list of a target that stays, then the outermost removed
/// elements are detached (their contents go with them).
pub fn remove_parts(tx: &mut Tx, removed: &BTreeSet<NodeId>) -> Result<(), CommandError> {
    // targetConnections of targets that stay: drop the removed connections' ids.
    let mut targets: Vec<(NodeId, Vec<String>)> = Vec::new();
    for &c in removed {
        let doc = tx.doc();
        if doc.name(c) != "sourceConnection" {
            continue;
        }
        let Some(target) = doc.attr_raw(c, "target").and_then(|id| tx.m.by_id(id)) else {
            continue;
        };
        if removed.contains(&target) {
            continue;
        }
        let Some(id) = doc.attr_raw(c, "id") else {
            continue;
        };
        match targets.iter_mut().find(|(t, _)| *t == target) {
            Some((_, ids)) => ids.push(id.to_string()),
            None => targets.push((target, vec![id.to_string()])),
        }
    }
    for (target, gone) in targets {
        let list = tx.doc().attr_raw(target, "targetConnections").unwrap_or("");
        let kept: Vec<&str> = list
            .split_whitespace()
            .filter(|id| !gone.iter().any(|g| g == id))
            .collect();
        let value = (!kept.is_empty()).then(|| kept.join(" "));
        // Ids are written raw (they never need escaping), so compare and write them as is.
        tx.put_attr(target, "targetConnections", value.as_deref())?;
    }
    let doc = tx.doc();
    let outermost: Vec<NodeId> = removed
        .iter()
        .copied()
        .filter(|&n| !doc.ancestors(n).any(|a| removed.contains(&a)))
        .collect();
    for n in outermost {
        tx.detach(n)?;
    }
    Ok(())
}

/// Removes diagram objects and connections from their views (not from the model).
pub fn remove_from_view(tx: &mut Tx, ids: &[String]) -> Result<(), CommandError> {
    let mut nodes = Vec::new();
    for id in ids {
        let node = node_of(tx.m, id)?;
        if !matches!(tx.doc().name(node), "child" | "sourceConnection") {
            return refuse(format!("{id} is not in a view"));
        }
        nodes.push(node);
    }
    if nodes.is_empty() {
        return Ok(());
    }
    let label = match nodes.as_slice() {
        [one] => format!("Remove {} from view", label_name(tx.m, *one, false)),
        many => format!(
            "Remove {} from view",
            plural(many.len(), "element", "elements")
        ),
    };
    let removed = removal_set(tx, &nodes);
    remove_parts(tx, &removed)?;
    tx.label(label);
    Ok(())
}
