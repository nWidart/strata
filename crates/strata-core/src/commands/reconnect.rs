//! Reconnecting: moving one end of a connection onto another object or connection of its view,
//! ported from Archi's `ArchimateDiagramConnectionPolicy.getReconnectCommand` and
//! `ReconnectDiagramConnectionCommand`.
//!
//! - What may be reconnected is `isValidConnection`: a relationship's connection joins elements'
//!   objects and relationships' connections (never two connections) where ArchiMate 3.2 allows
//!   the relationship ([`crate::rules`]); a plain connection needs a note, group or view
//!   reference at one end.
//! - Reconnecting a relationship's connection changes the relationship itself, so its other
//!   connections follow, as `createArchimateReconnectCommand` has them: in this view, every
//!   connection of the relationship moves to the new end (only the one dragged when the new
//!   object shows the concept already at that end); in another view, a connection moves to the
//!   first object or connection showing the new concept, or is removed, with what ends on it,
//!   where nothing shows it. Archi asks afterwards whether to keep a change that reached other
//!   views; strata says what it did in a note, and undo takes it back.
//! - A connection reconnected onto one object at both ends gets Archi's three bendpoints
//!   (`createBendPointsForCircularConnectionCommand`) when it has none.
//!
//! Two departures, both producing files Archi reads and re-saves unchanged:
//!
//! - Archi's `connect` takes the connection out of both ends' lists and appends it to both
//!   again, so the end that did not change moves too (to the end of its list). strata changes
//!   only the end that moved: the `sourceConnection` goes last under its new source, or the id
//!   last in the new target's `targetConnections`.
//! - Archi lets a connection end on a connection that ends on it (a relationship on a
//!   relationship that is on it), a loop it can neither route nor draw. strata refuses it.

use std::collections::{BTreeSet, HashSet};

use serde::Deserialize;

use super::{CommandError, Tx, create, label_name, node_of, plural, refuse, views};
use crate::model::{Model, ObjectKind};
use crate::schema;
use crate::xml::NodeId;

/// Which end of a connection moves.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum End {
    Source,
    Target,
}

impl End {
    fn attr(self) -> &'static str {
        self.pick("source", "target")
    }

    /// The value for this end: `source` or `target`.
    fn pick<T>(self, source: T, target: T) -> T {
        match self {
            End::Source => source,
            End::Target => target,
        }
    }
}

/// Archi's bendpoints for a connection from an object to itself, as `(width, height)` of the
/// loop: 60% of the object's size, at least 100 x 60 (`-1`, a default size, counts as 100 x 60).
fn loop_size(width: i32, height: i32) -> (i32, i32) {
    let w = if width == -1 { 100 } else { width };
    let h = if height == -1 { 60 } else { height };
    (
        ((w as f64 * 0.6) as i32).max(100),
        ((h as f64 * 0.6) as i32).max(60),
    )
}

/// Does `from`, or what its ends lead to (`ends` of a node, followed while it has any), reach
/// `goal`?
fn reaches(
    from: NodeId,
    goal: NodeId,
    ends: impl Fn(NodeId) -> Option<(Option<NodeId>, Option<NodeId>)>,
) -> bool {
    let mut seen = HashSet::new();
    let mut work = vec![from];
    while let Some(n) = work.pop() {
        if n == goal {
            return true;
        }
        if seen.insert(n)
            && let Some((s, t)) = ends(n)
        {
            work.extend(s.into_iter().chain(t));
        }
    }
    false
}

impl Model {
    /// Why `end` of `connection` may not move to `part` (`isValidConnection` and `canExecute`),
    /// in words; `None` when it may.
    pub fn reconnect_refusal(&self, connection: NodeId, end: End, part: NodeId) -> Option<String> {
        let Some(c) = self.connection(connection) else {
            return Some("This is not a connection".into());
        };
        let (current, other) = end.pick((c.source, c.target), (c.target, c.source));
        let object = self.object(part).filter(|o| o.view == c.view);
        let on_connection = self.connection(part).is_some_and(|p| p.view == c.view);
        if object.is_none() && !on_connection {
            return Some("That is not in this view".into());
        }
        if Some(part) == current {
            return Some(format!(
                "The connection already {} there",
                end.pick("starts", "ends")
            ));
        }
        let Some(other) = other else {
            return Some("The connection is missing its other end".into());
        };
        let Some(rel) = c.relationship else {
            // Plain connections: from or to a note, group or view reference.
            let plain_end = |n: NodeId| {
                self.object(n).is_some_and(|o| {
                    matches!(
                        o.kind,
                        ObjectKind::Note | ObjectKind::Group | ObjectKind::Reference
                    )
                })
            };
            if object.is_some_and(|o| o.kind == ObjectKind::Other) {
                return Some("This object cannot be connected".into());
            }
            if !plain_end(part) && !plain_end(other) {
                return Some(
                    "A plain connection joins a note, group or view reference to something".into(),
                );
            }
            return self.loops(part, connection);
        };
        let Some(r) = self.relationship(rel) else {
            return Some("The connection shows a missing relationship".into());
        };
        let concept = match self.relationship_end(part) {
            Ok(concept) => concept,
            Err(why) => return Some(why),
        };
        let Ok(other_concept) = self.relationship_end(other) else {
            return Some("The connection's other end shows no concept".into());
        };
        if self.joins_two_relationships(concept, other_concept) {
            return Some("A relationship cannot join two relationships".into());
        }
        if let Some(why) = self.loops(part, connection) {
            return Some(why);
        }
        if reaches(concept, rel, |n| {
            self.relationship(n).map(|r| (r.source, r.target))
        }) {
            return Some("A relationship cannot end on a relationship that is on it".into());
        }
        let (s, t) = end.pick((concept, other_concept), (other_concept, concept));
        self.relationship_verdict(s, t, r.ty)
            .err()
            .map(|refusal| self.explain(refusal, r.ty, s, t))
    }

    /// Refuses ending `connection` on `part` when `part` is a connection leading back to it.
    fn loops(&self, part: NodeId, connection: NodeId) -> Option<String> {
        (self.connection(part).is_some()
            && reaches(part, connection, |n| {
                self.connection(n).map(|c| (c.source, c.target))
            }))
        .then(|| "A connection cannot end on itself, or on a connection that ends on it".into())
    }

    /// The objects and connections of its view that `end` of `connection` may move to (ids);
    /// `None` when `connection` is not a connection.
    pub fn reconnect_options(&self, connection: &str, end: End) -> Option<Vec<String>> {
        let node = self.by_id(connection)?;
        let view = self.connection(node)?.view;
        Some(
            self.view_parts(view)
                .filter(|&p| self.reconnect_refusal(node, end, p).is_none())
                .filter_map(|p| self.id(p).map(|id| id.into_owned()))
                .collect(),
        )
    }
}

/// Moves `end` of `connection` to `part` (`DiagramModelConnection.connect`): a new source takes
/// the `sourceConnection` element (last among its connections), a new target the id (last in
/// its `targetConnections`). Then the loop's bendpoints, if it is one.
fn move_end(tx: &mut Tx, connection: NodeId, end: End, part: NodeId) -> Result<(), CommandError> {
    let part_id = tx
        .doc()
        .attr_raw(part, "id")
        .unwrap_or_default()
        .to_string();
    match end {
        End::Source => {
            let before = tx.source_connection_slot(part);
            tx.relocate(connection, part, before)?;
        }
        End::Target => {
            let id = tx
                .doc()
                .attr_raw(connection, "id")
                .unwrap_or_default()
                .to_string();
            if let Some(old) = tx.m.connection(connection).and_then(|c| c.target) {
                tx.unlist_targets(old, &[&id])?;
            }
            tx.list_target(part, &id)?;
        }
    }
    tx.put_attr(connection, end.attr(), Some(&part_id))?;
    circular_bendpoints(tx, connection)
}

/// `createBendPointsForCircularConnectionCommand`: three bendpoints making a loop beside an
/// object that a connection starts and ends on, if it has no bendpoints.
fn circular_bendpoints(tx: &mut Tx, connection: NodeId) -> Result<(), CommandError> {
    let Some(c) = tx.m.connection(connection).copied() else {
        return Ok(());
    };
    let (Some(s), Some(t)) = (c.source, c.target) else {
        return Ok(());
    };
    if s != t || tx.m.object(s).is_none() || !tx.m.bendpoints(connection).is_empty() {
        return Ok(());
    }
    let (w, h) =
        tx.m.bounds(s)
            .map_or((100, 60), |b| loop_size(b.width, b.height));
    let doc = tx.doc();
    let before = schema::class_of(doc, connection)
        .and_then(|cl| schema::child_before(doc, connection, cl, "bendpoint"));
    for (x, y) in [(w, 0), (w, h), (0, h)] {
        tx.insert_xml(connection, before, &views::bendpoint_xml((x, y, x, y)))?;
    }
    Ok(())
}

pub fn reconnect(tx: &mut Tx, id: &str, end: End, to: &str) -> Result<(), CommandError> {
    let connection = node_of(tx.m, id)?;
    let part = node_of(tx.m, to)?;
    if let Some(why) = tx.m.reconnect_refusal(connection, end, part) {
        return refuse(why);
    }
    let c = *tx.m.connection(connection).expect("a connection");
    tx.label(format!(
        "Change the {} of {}",
        end.attr(),
        label_name(tx.m, connection, false)
    ));
    let Some(rel) = c.relationship else {
        return move_end(tx, connection, end, part);
    };
    // A relationship's connection: plan every connection of the relationship first, as Archi
    // builds its commands before running them.
    let r = *tx.m.relationship(rel).expect("a relationship");
    let concept = tx.m.connectable_concept(part).expect("checked");
    let changes_concept = end.pick(r.source, r.target) != Some(concept);
    let mut moves = vec![];
    let mut removed = vec![];
    let mut other_views = BTreeSet::new();
    let mut removed_views = BTreeSet::new();
    for m in tx.m.appearances(rel).collect::<Vec<_>>() {
        let Some(mc) = tx.m.connection(m).copied() else {
            continue;
        };
        let current = end.pick(mc.source, mc.target);
        if mc.view == c.view {
            if (changes_concept || m == connection) && current != Some(part) {
                moves.push((m, part));
            }
            continue;
        }
        if !changes_concept {
            continue;
        }
        match create::occurrences(tx, mc.view, concept).first() {
            Some(&p) => {
                if current != Some(p) {
                    moves.push((m, p));
                    other_views.insert(mc.view);
                }
            }
            None => {
                removed.push(m);
                removed_views.insert(mc.view);
            }
        }
    }
    for (m, p) in moves {
        move_end(tx, m, end, p)?;
    }
    if !removed.is_empty() {
        let set = views::removal_set(tx, &removed);
        views::remove_parts(tx, &set)?;
    }
    if changes_concept {
        let concept_id = tx
            .doc()
            .attr_raw(concept, "id")
            .unwrap_or_default()
            .to_string();
        tx.put_attr(rel, end.attr(), Some(&concept_id))?;
    }
    let name = label_name(tx.m, rel, false);
    let mut said = vec![];
    if !other_views.is_empty() {
        said.push(format!(
            "reconnected in {}",
            plural(other_views.len(), "other view", "other views")
        ));
    }
    if !removed_views.is_empty() {
        said.push(format!(
            "removed from {} that {} not show {}",
            plural(removed_views.len(), "view", "views"),
            if removed_views.len() == 1 {
                "does"
            } else {
                "do"
            },
            label_name(tx.m, concept, false)
        ));
    }
    if !said.is_empty() {
        tx.note(format!(
            "{name} changed in the model: {}",
            said.join(", and ")
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loops_are_sixty_percent_of_the_object_at_least_100_by_60() {
        assert_eq!(loop_size(-1, -1), (100, 60));
        assert_eq!(loop_size(120, 55), (100, 60));
        assert_eq!(loop_size(400, 140), (240, 84));
    }
}
