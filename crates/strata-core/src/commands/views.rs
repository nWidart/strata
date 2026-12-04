//! Diagram commands: move and resize objects, move them into and out of others, choose their figure, edit connections'
//! bendpoints, remove objects and connections from a view.

use std::collections::BTreeSet;

use super::{
    BoundsChange, CommandError, NestedRelationship, Placement, Tx, create, display_name,
    label_name, node_of, plural, refuse,
};
use crate::geometry::{self, Point};
use crate::metamodel::RelationshipType;
use crate::model::RefKind;
use crate::nesting;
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
        put_bounds(tx, node, [item.x, item.y, item.width, item.height])?;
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

/// Writes an object's bounds: `[x, y, width, height]`, each left as it is when `None`.
fn put_bounds(tx: &mut Tx, node: NodeId, values: [Option<i32>; 4]) -> Result<(), CommandError> {
    let bounds = match tx.doc().child_named(node, "bounds") {
        Some(b) => b,
        None => {
            let doc = tx.doc();
            let before = schema::class_of(doc, node)
                .and_then(|c| schema::child_before(doc, node, c, "bounds"));
            tx.insert_xml(node, before, "<bounds/>")?
        }
    };
    let [x, y, w, h] = values;
    let values = [
        ("x", x),
        ("y", y),
        ("width", w.map(|w| w.max(-1))),
        ("height", h.map(|h| h.max(-1))),
    ];
    for (name, value) in values {
        if let Some(v) = value {
            tx.put_attr(bounds, name, Some(&v.to_string()))?;
        }
    }
    Ok(())
}

/// Moves diagram objects into a container, as Archi's drop on one does
/// (`DiagramLayoutPolicy.getAddCommand`, `ArchimateContainerLayoutPolicy`): an object from
/// elsewhere goes last among the container's children (drawn on top), its lines re-indented,
/// at a position clamped to the container's top-left corner (`createAddCommand`); one already
/// there only moves. Put inside an element's box, new children get the chosen nested
/// relationships, and connections for the relationships already joining them to the parent
/// (`CreateNestedArchimateConnectionsWithDialogCommand`), in the same step.
pub fn reparent(
    tx: &mut Tx,
    view: &str,
    parent: Option<&str>,
    items: &[Placement],
    relationships: &[NestedRelationship],
) -> Result<(), CommandError> {
    if items.is_empty() {
        return refuse("nothing to move");
    }
    let view = create::archimate_view(tx, view)?;
    let target = create::container(tx, view, parent)?;
    let mut nodes = Vec::with_capacity(items.len());
    for item in items {
        let node = node_of(tx.m, &item.id)?;
        if tx.m.object(node).is_none_or(|o| o.view != view) {
            return refuse(format!("{} is not an object of this view", item.id));
        }
        if node == target || tx.doc().ancestors(target).any(|a| a == node) {
            return refuse(format!(
                "{} cannot go inside itself",
                display_name(tx.m, node)
            ));
        }
        nodes.push(node);
    }
    let moving: BTreeSet<NodeId> = nodes.iter().copied().collect();
    for &node in &nodes {
        if tx.doc().ancestors(node).any(|a| moving.contains(&a)) {
            return refuse(format!(
                "{} moves with what holds it",
                display_name(tx.m, node)
            ));
        }
    }
    let added: Vec<NodeId> = nodes
        .iter()
        .copied()
        .filter(|&n| tx.m.object(n).is_some_and(|o| o.parent != target))
        .collect();
    let nested = nested_plan(tx, target, &added, relationships)?;
    let old_parents: BTreeSet<NodeId> = added
        .iter()
        .filter_map(|&n| tx.m.object(n).map(|o| o.parent))
        .collect();
    // Each new child goes last among the children: before the same element every time.
    let doc = tx.doc();
    let before =
        schema::class_of(doc, target).and_then(|c| schema::child_before(doc, target, c, "child"));
    for (item, &node) in items.iter().zip(&nodes) {
        let (mut x, mut y) = (item.x, item.y);
        if added.contains(&node) {
            if target != view {
                (x, y) = (x.max(0), y.max(0));
            }
            tx.relocate(node, target, before)?;
        }
        put_bounds(tx, node, [Some(x), Some(y), None, None])?;
    }
    for (source, target, rel) in nested.connections {
        create::add_connection(tx, source, target, rel)?;
    }
    for (rt, source, target) in nested.relationships {
        let (sc, tc) = (
            tx.m.shown_element(source).expect("an element's box"),
            tx.m.shown_element(target).expect("an element's box"),
        );
        let rel = create::new_relationship(tx, rt, sc, tc, None)?;
        create::add_connection(tx, source, target, rel)?;
    }
    let what = match nodes.as_slice() {
        [one] => label_name(tx.m, *one, false),
        many => plural(many.len(), "object", "objects"),
    };
    let label = if target != view {
        format!("Move {what} into {}", label_name(tx.m, target, false))
    } else if let (1, Some(&from)) = (old_parents.len(), old_parents.first()) {
        format!("Move {what} out of {}", label_name(tx.m, from, false))
    } else {
        format!("Move {what}")
    };
    tx.label(label);
    Ok(())
}

/// What putting objects inside `parent` adds: connections for existing relationships, then new
/// relationships with their connections, each as `(source object, target object, ...)`.
struct NestedPlan {
    connections: Vec<(NodeId, NodeId, NodeId)>,
    relationships: Vec<(&'static RelationshipType, NodeId, NodeId)>,
}

/// Plans [`reparent`]'s nested relationships and connections before anything moves, as Archi
/// builds its sub-commands first. The chosen relationships must be among those
/// [`crate::model::Model::nested_types`] offers, at most one for each new child.
fn nested_plan(
    tx: &Tx,
    parent: NodeId,
    added: &[NodeId],
    chosen: &[NestedRelationship],
) -> Result<NestedPlan, CommandError> {
    let m = &*tx.m;
    let mut relationships = Vec::with_capacity(chosen.len());
    let mut seen = BTreeSet::new();
    for choice in chosen {
        let child = node_of(m, &choice.child)?;
        if !added.contains(&child) {
            return refuse(format!(
                "{} is not being put inside {}",
                display_name(m, child),
                display_name(m, parent)
            ));
        }
        if !seen.insert(child) {
            return refuse(format!(
                "choose one relationship for {}",
                display_name(m, child)
            ));
        }
        let Some(rt) = m
            .nested_types(parent, child)
            .into_iter()
            .find(|t| t.name == choice.relationship_type)
        else {
            return refuse(format!(
                "a {} relationship is not offered from {} to {}",
                choice.relationship_type,
                display_name(m, parent),
                display_name(m, child)
            ));
        };
        let (s, t) = if nesting::child_first(rt) {
            (child, parent)
        } else {
            (parent, child)
        };
        relationships.push((rt, s, t));
    }
    Ok(NestedPlan {
        connections: m.nested_connections(parent, added),
        relationships,
    })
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

/// A connection by id, with its bendpoints in file order.
fn bent_connection(tx: &Tx, id: &str) -> Result<(NodeId, Vec<NodeId>), CommandError> {
    let node = node_of(tx.m, id)?;
    let doc = tx.doc();
    if doc.name(node) != "sourceConnection" {
        return refuse(format!("{id} is not a connection"));
    }
    let bendpoints = doc
        .elements(node)
        .filter(|&b| doc.name(b) == "bendpoint")
        .collect();
    Ok((node, bendpoints))
}

/// The stored form of a bendpoint at `x`, `y` on `connection` (see [`geometry::offsets`]).
/// Refused in a view drawn with the Manhattan router, where Archi offers no bendpoint handles.
fn offsets_at(
    tx: &Tx,
    connection: NodeId,
    x: i32,
    y: i32,
) -> Result<(i32, i32, i32, i32), CommandError> {
    let manhattan =
        tx.m.connection(connection)
            .is_some_and(|c| tx.m.router(c.view) == 2);
    if manhattan {
        return refuse("this view routes its connections automatically (Manhattan router)");
    }
    let Some((source, target)) = tx.m.connection_references(connection) else {
        return refuse("the connection is missing an end");
    };
    Ok(geometry::offsets(
        Point::new(x as f64, y as f64),
        source,
        target,
    ))
}

const BENDPOINT_ATTRS: [&str; 4] = ["startX", "startY", "endX", "endY"];

/// Adds a bendpoint at `index` (Archi's `CreateBendpointCommand`).
pub fn create_bendpoint(
    tx: &mut Tx,
    id: &str,
    index: usize,
    x: i32,
    y: i32,
) -> Result<(), CommandError> {
    let (node, bendpoints) = bent_connection(tx, id)?;
    if index > bendpoints.len() {
        return refuse(format!(
            "the connection has {} bendpoints",
            bendpoints.len()
        ));
    }
    let (sx, sy, ex, ey) = offsets_at(tx, node, x, y)?;
    // Values of 0 are EMF's default and are not written.
    let attrs: String = BENDPOINT_ATTRS
        .iter()
        .zip([sx, sy, ex, ey])
        .filter(|&(_, v)| v != 0)
        .map(|(name, v)| format!(" {name}=\"{v}\""))
        .collect();
    let before = match bendpoints.get(index) {
        Some(&b) => Some(b),
        None => {
            let doc = tx.doc();
            schema::class_of(doc, node)
                .and_then(|c| schema::child_before(doc, node, c, "bendpoint"))
        }
    };
    tx.insert_xml(node, before, &format!("<bendpoint{attrs}/>"))?;
    tx.label(format!(
        "Add a bendpoint to {}",
        label_name(tx.m, node, false)
    ));
    Ok(())
}

/// Moves bendpoint `index` (Archi's `MoveBendpointCommand`).
pub fn move_bendpoint(
    tx: &mut Tx,
    id: &str,
    index: usize,
    x: i32,
    y: i32,
) -> Result<(), CommandError> {
    let (node, bendpoints) = bent_connection(tx, id)?;
    let Some(&b) = bendpoints.get(index) else {
        return refuse(format!("the connection has no bendpoint {index}"));
    };
    let (sx, sy, ex, ey) = offsets_at(tx, node, x, y)?;
    for (name, v) in BENDPOINT_ATTRS.iter().zip([sx, sy, ex, ey]) {
        tx.put_attr(b, name, Some(&v.to_string()))?;
    }
    tx.label(format!(
        "Move a bendpoint of {}",
        label_name(tx.m, node, false)
    ));
    Ok(())
}

/// Removes bendpoint `index` (Archi's `DeleteBendpointCommand`).
pub fn delete_bendpoint(tx: &mut Tx, id: &str, index: usize) -> Result<(), CommandError> {
    let (node, bendpoints) = bent_connection(tx, id)?;
    let Some(&b) = bendpoints.get(index) else {
        return refuse(format!("the connection has no bendpoint {index}"));
    };
    tx.detach(b)?;
    tx.label(format!(
        "Remove a bendpoint from {}",
        label_name(tx.m, node, false)
    ));
    Ok(())
}

/// Removes every bendpoint of the connections (Archi's `DeleteBendpointsAction`). Connections
/// without bendpoints are skipped; refused when none has any.
pub fn delete_bendpoints(tx: &mut Tx, ids: &[String]) -> Result<(), CommandError> {
    let mut bent = Vec::new();
    for id in ids {
        let (node, bendpoints) = bent_connection(tx, id)?;
        if !bendpoints.is_empty() {
            bent.push((node, bendpoints));
        }
    }
    if bent.is_empty() {
        return refuse("no bendpoints to remove");
    }
    for (_, bendpoints) in &bent {
        for &b in bendpoints {
            tx.detach(b)?;
        }
    }
    let label = match bent.as_slice() {
        [(one, _)] => format!("Remove the bendpoints of {}", label_name(tx.m, *one, false)),
        many => format!(
            "Remove the bendpoints of {}",
            plural(many.len(), "connection", "connections")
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
