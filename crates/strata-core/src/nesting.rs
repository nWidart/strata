//! Nested relationships, as Archi offers them when an element is put inside another element's
//! box (`CreateNestedArchimateConnectionsWithDialogCommand`, with the default preferences under
//! Connections > ARM).
//!
//! - Archi offers a new relationship from the parent to the child unless one of the offered
//!   types already joins them (or the child already specializes the parent). The offer is
//!   `NEW_RELATIONS_TYPES`: Composition, Aggregation, Access, Assignment, Realization and
//!   Specialization, in `ConnectionPreferences.RELATION_KEYMAP` order, each only when
//!   ArchiMate allows it from the parent to the child. A Specialization goes the other way, from
//!   the child to the parent (`NestedConnectionInfo`). Reverse relationships are off by default
//!   and not offered.
//! - Junctions are never offered one, and only elements' boxes hold others (groups do too, but
//!   with no relationship).
//! - Putting objects inside also draws the relationships already joining them to the parent
//!   ([`Model::nested_connections`]).

use serde::Serialize;

use std::collections::HashMap;

use crate::metamodel::{RelationshipType, relationship_type};
use crate::model::{Model, ObjectKind, RefKind, Relationship};
use crate::rules::is_junction;
use crate::xml::NodeId;

/// The types Archi offers, in its order (`NEW_RELATIONS_TYPES`).
const OFFERED: [&str; 6] = [
    "CompositionRelationship",
    "AggregationRelationship",
    "AccessRelationship",
    "AssignmentRelationship",
    "RealizationRelationship",
    "SpecializationRelationship",
];

const SPECIALIZATION: &str = "SpecializationRelationship";

/// A child put inside an element's box and the relationships it may get to it (`NestedChoice`
/// in `web/src/model.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NestedChoice {
    pub child: String,
    pub types: Vec<NestedType>,
}

/// An offered relationship type, and whether it goes from the child to the parent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NestedType {
    pub name: &'static str,
    pub child_first: bool,
}

/// Whether a relationship of this type, offered from a parent to a child, goes from the child
/// to the parent instead.
pub fn child_first(rel: &RelationshipType) -> bool {
    rel.name == SPECIALIZATION
}

impl Model {
    /// The element a diagram object shows.
    pub fn shown_element(&self, object: NodeId) -> Option<NodeId> {
        self.connectable_concept(object)
            .filter(|&e| self.element(e).is_some())
    }

    /// Whether a diagram object can hold others: a group, or the box of an element that is a
    /// container ([`crate::metamodel::ElementType::container`]).
    pub fn holds_others(&self, object: NodeId) -> bool {
        match self.object(object).map(|o| o.kind) {
            Some(ObjectKind::Group) => true,
            Some(ObjectKind::Element) => self
                .shown_element(object)
                .and_then(|e| self.element(e))
                .is_none_or(|e| e.ty.container),
            _ => false,
        }
    }

    /// The relationships Archi offers when the diagram object `child` is put inside `parent`,
    /// in Archi's order; empty when it offers none.
    pub fn nested_types(&self, parent: NodeId, child: NodeId) -> Vec<&'static RelationshipType> {
        let (Some(p), Some(c)) = (self.shown_element(parent), self.shown_element(child)) else {
            return Vec::new();
        };
        // Only a child put in a new parent is offered one.
        if is_junction(self, c) || self.object(child).is_some_and(|o| o.parent == parent) {
            return Vec::new();
        }
        for rel in self.relationships_of(p) {
            let (Some(r), Some(ty)) = (self.relationship(rel), self.concept_type(rel)) else {
                continue;
            };
            let forward = r.source == Some(p) && r.target == Some(c);
            let back = r.source == Some(c) && r.target == Some(p);
            if (forward && OFFERED.contains(&ty)) || (back && ty == SPECIALIZATION) {
                return Vec::new();
            }
        }
        OFFERED
            .iter()
            .filter_map(|name| relationship_type(name))
            .filter(|rt| self.relationship_verdict(p, c, rt).is_ok())
            .collect()
    }

    /// The connections Archi adds when the diagram objects `added` are put inside `parent`
    /// (`createNewConnectionCommands`), as `(source, target, relationship)`:
    ///
    /// - for each child, the relationships joining its element and the parent's, when no
    ///   connection of theirs joins the two boxes that way yet (each way apart; every type
    ///   counts, as Archi hides them all when nested, `HIDDEN_RELATIONS_TYPES`);
    /// - for each relationship between the parent's element and a relationship drawn on a
    ///   connection of one of the parent's children (`added` included), one to that connection
    ///   when there is none. Archi starts these at the parent even when the relationship ends
    ///   there; strata draws them the way the relationship goes.
    pub fn nested_connections(
        &self,
        parent: NodeId,
        added: &[NodeId],
    ) -> Vec<(NodeId, NodeId, NodeId)> {
        let Some(pe) = self.shown_element(parent) else {
            return Vec::new();
        };
        let rels: Vec<(NodeId, Relationship)> = self
            .relationships_of(pe)
            .into_iter()
            .filter_map(|r| self.relationship(r).map(|x| (r, *x)))
            .collect();
        let mut out = Vec::new();
        for &child in added {
            let Some(ce) = self.shown_element(child) else {
                continue;
            };
            for (from, to, s, t) in [(pe, ce, parent, child), (ce, pe, child, parent)] {
                let joining: Vec<NodeId> = rels
                    .iter()
                    .filter(|(_, r)| r.source == Some(from) && r.target == Some(to))
                    .map(|&(r, _)| r)
                    .collect();
                if !joining.iter().any(|&r| self.has_connection(s, t, r)) {
                    out.extend(joining.into_iter().map(|r| (s, t, r)));
                }
            }
        }
        // The relationships drawn on the children's connections, first drawing of each.
        let doc = self.doc();
        let mut drawn: HashMap<NodeId, NodeId> = HashMap::new();
        for c in doc
            .elements(parent)
            .filter(|&c| doc.name(c) == "child")
            .chain(added.iter().copied())
        {
            for x in self.referrers(c) {
                if matches!(
                    x.kind,
                    RefKind::ConnectionSource | RefKind::ConnectionTarget
                ) && let Some(rel) = self.connection(x.from).and_then(|k| k.relationship)
                {
                    drawn.entry(rel).or_insert(x.from);
                }
            }
        }
        for (rel, r) in &rels {
            let outgoing = r.source == Some(pe);
            let Some(&conn) =
                (if outgoing { r.target } else { r.source }).and_then(|o| drawn.get(&o))
            else {
                continue;
            };
            let (s, t) = if outgoing {
                (parent, conn)
            } else {
                (conn, parent)
            };
            if !self.has_connection(s, t, *rel) {
                out.push((s, t, *rel));
            }
        }
        out
    }

    /// Whether a connection for `rel` goes from `source` to `target`
    /// (`DiagramModelUtils.hasDiagramModelArchimateConnection`).
    fn has_connection(&self, source: NodeId, target: NodeId, rel: NodeId) -> bool {
        let doc = self.doc();
        doc.elements(source)
            .filter(|&c| doc.name(c) == "sourceConnection")
            .filter_map(|c| self.connection(c))
            .any(|c| c.target == Some(target) && c.relationship == Some(rel))
    }

    /// [`Model::nested_types`] for objects put inside `parent`, by id: only the children that
    /// are offered a relationship. Empty when `parent` is not an element's box.
    pub fn nested_choices(&self, parent: &str, children: &[String]) -> Vec<NestedChoice> {
        let Some(parent) = self.by_id(parent) else {
            return Vec::new();
        };
        children
            .iter()
            .filter_map(|id| {
                let child = self.by_id(id)?;
                let types: Vec<NestedType> = self
                    .nested_types(parent, child)
                    .into_iter()
                    .map(|t| NestedType {
                        name: t.name,
                        child_first: child_first(t),
                    })
                    .collect();
                (!types.is_empty()).then(|| NestedChoice {
                    child: id.clone(),
                    types,
                })
            })
            .collect()
    }
}
